/**
 * Fabrique les polices intégrées aux PDF (assets/fonts/pdf/*.ttf) à partir des polices variables de
 * l'interface (assets/fonts/*.woff2). jsPDF n'accepte que du TTF statique : chaque graisse est figée,
 * et les chiffres sont remplacés par leurs dessins tabulaires pour que les colonnes de prix s'alignent.
 *
 * Outil d'atelier, à relancer seulement si les polices changent. Il n'est pas une dépendance de l'application :
 *   npm install --prefix <dossier-temporaire> subset-font fontkit
 *   node tools/build-pdf-fonts.cjs <dossier-temporaire>
 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'fonts', 'pdf');

// Nom interne neutre : la licence OFL réserve « Source » aux fichiers non modifiés.
const FACES = [
  { source: 'manrope', out: 'archicam-sans-400', name: 'ArchiCamSans-Regular', wght: 430 },
  { source: 'manrope', out: 'archicam-sans-700', name: 'ArchiCamSans-Bold', wght: 700 },
  { source: 'source-serif-4', out: 'archicam-serif-400', name: 'ArchiCamSerif-Regular', wght: 400 },
  { source: 'source-serif-4', out: 'archicam-serif-600', name: 'ArchiCamSerif-Semibold', wght: 600 }
];

function readTables(font) {
  const tables = new Map();
  for (let i = 0; i < font.readUInt16BE(4); i++) {
    const at = 12 + i * 16;
    const offset = font.readUInt32BE(at + 8);
    tables.set(font.toString('latin1', at, at + 4), Buffer.from(font.subarray(offset, offset + font.readUInt32BE(at + 12))));
  }
  return tables;
}

function checksum(buffer) {
  let sum = 0;
  for (let i = 0; i < buffer.length; i += 4) {
    sum = (sum + (((buffer[i] || 0) << 24 | (buffer[i + 1] || 0) << 16 | (buffer[i + 2] || 0) << 8 | (buffer[i + 3] || 0)) >>> 0)) >>> 0;
  }
  return sum;
}

function writeTables(tables) {
  const names = [...tables.keys()].sort();
  const power = Math.floor(Math.log2(names.length));
  const header = Buffer.alloc(12 + names.length * 16);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(names.length, 4);
  header.writeUInt16BE(2 ** power * 16, 6);
  header.writeUInt16BE(power, 8);
  header.writeUInt16BE(names.length * 16 - 2 ** power * 16, 10);
  tables.get('head').writeUInt32BE(0, 8);
  const parts = [header];
  let offset = header.length;
  names.forEach((name, i) => {
    const data = tables.get(name);
    const at = 12 + i * 16;
    header.write(name, at, 'latin1');
    header.writeUInt32BE(checksum(data), at + 4);
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(data.length, at + 12);
    const padded = Buffer.concat([data, Buffer.alloc((4 - data.length % 4) % 4)]);
    parts.push(padded);
    offset += padded.length;
  });
  const file = Buffer.concat(parts);
  const headAt = file.readUInt32BE(12 + names.indexOf('head') * 16 + 8);
  file.writeUInt32BE((0xB1B0AFBA - checksum(file)) >>> 0, headAt + 8);
  return file;
}

/** Table cmap (Windows Unicode, format 4) pour des couples [code, glyphe]. */
function buildCmap(pairs) {
  const sorted = [...pairs].filter(([code]) => code < 0xffff).sort((a, b) => a[0] - b[0]);
  const segments = [];
  for (const [code, glyph] of sorted) {
    const last = segments.at(-1);
    if (last && code === last.end + 1 && glyph - code === last.delta) last.end = code;
    else segments.push({ start: code, end: code, delta: glyph - code });
  }
  segments.push({ start: 0xffff, end: 0xffff, delta: 1 });
  const n = segments.length, power = Math.floor(Math.log2(n));
  const sub = Buffer.alloc(16 + n * 8);
  [4, sub.length, 0, n * 2, 2 ** power * 2, power, n * 2 - 2 ** power * 2].forEach((v, i) => sub.writeUInt16BE(v, i * 2));
  segments.forEach((s, i) => {
    sub.writeUInt16BE(s.end, 14 + i * 2);
    sub.writeUInt16BE(s.start, 16 + n * 2 + i * 2);
    sub.writeUInt16BE(s.delta & 0xffff, 16 + n * 4 + i * 2);
  });
  const head = Buffer.alloc(12);
  [0, 1, 3, 1].forEach((v, i) => head.writeUInt16BE(v, i * 2));
  head.writeUInt32BE(12, 8);
  return Buffer.concat([head, sub]);
}

function buildName(postscript) {
  const [family, style] = postscript.split('-');
  const records = [[1, family], [2, style], [4, `${family} ${style}`], [6, postscript], [13, 'SIL Open Font License 1.1']];
  const strings = records.map(([, value]) => Buffer.from(value, 'utf16le').swap16());
  const head = Buffer.alloc(6 + records.length * 12);
  head.writeUInt16BE(records.length, 2);
  head.writeUInt16BE(head.length, 4);
  let offset = 0;
  records.forEach(([id], i) => {
    [3, 1, 0x409, id, strings[i].length, offset].forEach((v, k) => head.writeUInt16BE(v, 6 + i * 12 + k * 2));
    offset += strings[i].length;
  });
  return Buffer.concat([head, ...strings]);
}

async function main() {
  const base = process.argv[2];
  if (!base) throw new Error('Indiquez le dossier où subset-font et fontkit sont installés.');
  const load = createRequire(path.join(path.resolve(base), 'package.json'));
  const subsetFont = load('subset-font');
  const fontkit = load('fontkit');
  fs.mkdirSync(OUT, { recursive: true });
  for (const face of FACES) {
    const woff2 = fs.readFileSync(path.join(ROOT, 'assets', 'fonts', `${face.source}.woff2`));
    const font = fontkit.create(woff2);
    const digits = font.layout('0123456789', ['tnum']).glyphs.map(glyph => glyph.id);
    const pairs = font.characterSet.map(code => [code, code >= 0x30 && code <= 0x39 ? digits[code - 0x30] : font.glyphForCodePoint(code).id]);
    // Même ordre de glyphes que l'original : on repart du sfnt complet, dont seul le cmap change.
    const full = await load('fontverter').convert(woff2, 'sfnt');
    const patched = readTables(Buffer.from(full));
    patched.set('cmap', buildCmap(pairs));
    ['GSUB', 'GPOS', 'GDEF', 'DSIG'].forEach(tag => patched.delete(tag));
    const instance = await subsetFont(writeTables(patched), String.fromCodePoint(...font.characterSet.filter(c => c < 0xffff)), { targetFormat: 'sfnt', variationAxes: { wght: face.wght } });
    const out = readTables(Buffer.from(instance));
    ['STAT', 'GSUB', 'GPOS', 'GDEF', 'gasp', 'fpgm', 'prep', 'cvt '].forEach(tag => out.delete(tag));
    out.set('name', buildName(face.name));
    const file = writeTables(out);
    fs.writeFileSync(path.join(OUT, `${face.out}.ttf`), file);
    console.log(`${face.out}.ttf ${(file.length / 1024).toFixed(0)} Ko`);
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
