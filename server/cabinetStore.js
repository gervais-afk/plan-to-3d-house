const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const slugPattern = /^[a-z0-9-]{1,60}$/;

function paths(root) {
  return {
    profile: path.join(root, '.cabinet', 'profile.json'),
    mercuriale: path.join(root, '.cabinet', 'mercuriale.json'),
    logo: path.join(root, '.cabinet', 'logo.png'),
    legacyLogo: path.join(root, 'assets', 'cabinet', 'logo.png')
  };
}

function migrateLegacyLogo(root) {
  const files = paths(root);
  if (fs.existsSync(files.logo) || !fs.existsSync(files.legacyLogo)) return;
  try {
    const buf = fs.readFileSync(files.legacyLogo);
    if (!buf.length) return;
    fs.mkdirSync(path.dirname(files.logo), { recursive: true, mode: 0o700 });
    const tmp = `${files.logo}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, buf, { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, files.logo);
    } finally { fs.rmSync(tmp, { force: true }); }
    fs.rmSync(files.legacyLogo, { force: true });
  } catch { /* la migration réessaiera à la prochaine lecture */ }
}

function readLogo(root) {
  migrateLegacyLogo(root);
  const files = paths(root);
  if (!fs.existsSync(files.logo)) return null;
  try { return fs.readFileSync(files.logo); }
  catch { return null; }
}

function read(root) {
  migrateLegacyLogo(root);
  const files = paths(root);
  let profile = {};
  try {
    const value = JSON.parse(fs.readFileSync(files.profile, 'utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) profile = value;
  } catch { /* profil par défaut */ }
  return {
    name: typeof profile.name === 'string' ? profile.name.slice(0, 120) : '',
    architect: typeof profile.architect === 'string' ? profile.architect.slice(0, 120) : '',
    logoUrl: fs.existsSync(files.logo) ? '/api/cabinet/logo' : ''
  };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parseLogo(value) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(value));
  if (!match) throw Object.assign(new Error('Le logo doit être un fichier PNG.'), { status: 422 });
  const image = Buffer.from(match[1], 'base64');
  const signature = Buffer.from('89504e470d0a1a0a', 'hex');
  if (image.length < 45 || !image.subarray(0, 8).equals(signature)) throw Object.assign(new Error('Le fichier ne contient pas un PNG valide.'), { status: 422 });
  let offset = 8, first = true, hasHeader = false, hasImageData = false, hasEnd = false, transparent = false;
  let width = 0, height = 0;
  while (offset + 12 <= image.length) {
    const length = image.readUInt32BE(offset), end = offset + 12 + length;
    if (length > 10 * 1024 * 1024 || end > image.length) break;
    const type = image.toString('ascii', offset + 4, offset + 8);
    const chunkData = image.subarray(offset + 8, offset + 8 + length);
    const chunkCrc = image.readUInt32BE(offset + 8 + length);
    if (crc32(image.subarray(offset + 4, offset + 8 + length)) !== chunkCrc) break;
    if (first) {
      if (type !== 'IHDR' || length !== 13) break;
      hasHeader = true; first = false;
      width = chunkData.readUInt32BE(0); height = chunkData.readUInt32BE(4);
      const bitDepth = chunkData[8], colorType = chunkData[9];
      if (![1, 2, 4, 8, 16].includes(bitDepth) || ![0, 2, 3, 4, 6].includes(colorType)) break;
      transparent = colorType === 4 || colorType === 6;
    } else if (type === 'IDAT') hasImageData = true;
    else if (type === 'tRNS' && length) transparent = true;
    else if (type === 'IEND' && length === 0) { hasEnd = true; offset = end; break; }
    offset = end;
  }
  if (!hasHeader || !hasImageData || !hasEnd || offset !== image.length || !width || !height || width > 4000 || height > 4000) {
    throw Object.assign(new Error('Le fichier ne contient pas un PNG valide.'), { status: 422 });
  }
  if (!transparent) throw Object.assign(new Error('Le PNG doit comporter une transparence.'), { status: 422 });
  return image;
}

function save(root, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Object.assign(new Error('Profil invalide.'), { status: 422 });
  const name = String(input.name || '').trim().slice(0, 120);
  const architect = String(input.architect || '').trim().slice(0, 120);
  if (!name) throw Object.assign(new Error('Indiquez le nom du cabinet.'), { status: 422 });
  const logoImage = input.logo && input.logo !== '' ? parseLogo(input.logo) : null;
  const files = paths(root);
  fs.mkdirSync(path.dirname(files.profile), { recursive: true });
  const tmp = `${files.profile}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ name, architect }, null, 2), { flag: 'wx' });
    fs.renameSync(tmp, files.profile);
  } finally { fs.rmSync(tmp, { force: true }); }

  if (input.logo !== undefined) {
    if (!logoImage) {
      fs.rmSync(files.logo, { force: true });
      fs.rmSync(files.legacyLogo, { force: true });
    } else {
      fs.mkdirSync(path.dirname(files.logo), { recursive: true, mode: 0o700 });
      const logoTmp = `${files.logo}.${randomUUID()}.tmp`;
      try { fs.writeFileSync(logoTmp, logoImage, { flag: 'wx', mode: 0o600 }); fs.renameSync(logoTmp, files.logo); }
      finally { fs.rmSync(logoTmp, { force: true }); }
      fs.rmSync(files.legacyLogo, { force: true });
    }
  }
  return read(root);
}

function projectSheetsValid(sheets) {
  if (sheets === undefined) return true;
  if (!Array.isArray(sheets) || sheets.length > 100) return false;
  return sheets.every(sheet => sheet === null || (sheet && typeof sheet === 'object' && !Array.isArray(sheet) &&
    ['title', 'number', 'level', 'revision', 'date', 'status', 'scale'].every(key => sheet[key] === undefined ||
      (typeof sheet[key] === 'string' && sheet[key].length <= (key === 'title' ? 160 : 80)))));
}

const MERCURIALE_FIELDS = {
  blockPrice15: [0, 1e5],
  blockPrice20: [0, 1e5],
  tile40Price: [0, 1e6],
  tile60Price: [0, 1e6],
  roofDallePrice: [0, 1e6],
  roofAluzincPrice: [0, 1e6],
  roofGalvaPrice: [0, 1e6],
  roofPrelaqueePrice: [0, 1e6],
  concretePrice: [0, 1e7],
  ha12Price: [0, 1e6],
  ha10Price: [0, 1e6],
  stirrupPrice: [0, 1e6],
  fenceWallPrice: [0, 1e6],
  gatePrice: [0, 5e7],
  pavingPrice: [0, 1e6],
  septicTankPrice: [0, 5e7],
  soakawayPrice: [0, 5e7]
};

function sanitizeMercuriale(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('Mercuriale invalide.'), { status: 422 });
  }
  const prices = {};
  for (const [key, [min, max]] of Object.entries(MERCURIALE_FIELDS)) {
    if (input[key] === undefined || input[key] === null || input[key] === '') continue;
    const v = Number(input[key]);
    if (!Number.isFinite(v) || v < min || v > max) {
      throw Object.assign(new Error(`Tarif invalide pour ${key}.`), { status: 422 });
    }
    prices[key] = Math.round(v);
  }
  const city = typeof input.city === 'string' && /^[a-z0-9-]{2,32}$/.test(input.city) ? input.city : undefined;
  return { prices, ...(city ? { city } : {}) };
}

const ITEM_ID = /^[a-z][a-zA-Z0-9.-]{0,79}$/;
const ITEM_UNITS = new Set(['u', 'm²', 'm³', 'ml', 'barre', 'ens.']);
const ITEM_LIMIT = 400;
const invalidItem = (id, reason) => Object.assign(new Error(`Prix « ${id} » : ${reason}`), { status: 422 });
const isoDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

/** Fiche d'un prix du cabinet : montant, unité, statut et provenance. Un prix validé a toujours une source et une date. */
function sanitizeItem(id, item) {
  if (!ITEM_ID.test(id)) throw invalidItem(String(id).slice(0, 80), 'identifiant invalide.');
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalidItem(id, 'fiche invalide.');
  const [min, max] = Object.hasOwn(MERCURIALE_FIELDS, id) ? MERCURIALE_FIELDS[id] : [0, 5e7];
  const price = Math.round(Number(item.price));
  if (typeof item.price !== 'number' || !Number.isFinite(price) || price <= min || price > max) throw invalidItem(id, 'montant invalide.');
  if (!ITEM_UNITS.has(item.unit)) throw invalidItem(id, 'unité invalide.');
  if (!['valide', 'a-valider'].includes(item.status)) throw invalidItem(id, 'statut invalide.');
  const text = (key, limit) => {
    const value = item[key] ?? '';
    if (typeof value !== 'string' || value.length > limit) throw invalidItem(id, `${key === 'label' ? 'libellé' : 'source'} invalide.`);
    return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  };
  const source = text('source', 120), label = text('label', 160);
  if (item.date && !isoDate(item.date)) throw invalidItem(id, 'date invalide.');
  if (item.city && !(typeof item.city === 'string' && /^[a-z0-9-]{2,32}$/.test(item.city))) throw invalidItem(id, 'ville invalide.');
  if (item.labour && !['sans', 'comprise'].includes(item.labour)) throw invalidItem(id, 'main-d’œuvre invalide.');
  if (item.status === 'valide' && (!source || !item.date)) throw invalidItem(id, 'indiquez la source et la date avant de valider.');
  return { price, unit: item.unit, status: item.status, source, date: item.date || '', city: item.city || '', labour: item.labour || '', label };
}

function sanitizeItems(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Object.assign(new Error('Liste de prix invalide.'), { status: 422 });
  const entries = Object.entries(input);
  if (entries.length > ITEM_LIMIT) throw Object.assign(new Error(`Liste de prix trop longue (${ITEM_LIMIT} au maximum).`), { status: 422 });
  return Object.fromEntries(entries.map(([id, item]) => [id, sanitizeItem(id, item)]));
}

/** Relecture tolérante : une fiche abîmée à la main n'efface pas les autres. */
const readableItems = input => Object.fromEntries(Object.entries(input && typeof input === 'object' && !Array.isArray(input) ? input : {})
  .flatMap(([id, item]) => { try { return [[id, sanitizeItem(id, item)]]; } catch { return []; } }));

function readMercuriale(root) {
  const file = paths(root).mercuriale;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const clean = sanitizeMercuriale({ ...(raw.prices || raw), ...(raw.city ? { city: raw.city } : {}) });
      return {
        custom: Object.keys(clean.prices).length > 0 || Boolean(clean.city) || Object.keys(raw.items || {}).length > 0,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
        city: clean.city || null,
        prices: clean.prices,
        items: readableItems(raw.items)
      };
    }
  } catch { /* aucune mercuriale enregistrée */ }
  return { custom: false, updatedAt: null, city: null, prices: {}, items: {} };
}

function saveMercuriale(root, input) {
  const file = paths(root).mercuriale;
  if (input && input.reset === true) {
    fs.rmSync(file, { force: true });
    return { custom: false, updatedAt: null, city: null, prices: {}, items: {} };
  }
  const src = input?.prices && typeof input.prices === 'object' ? { ...input.prices, ...(input.city ? { city: input.city } : {}) } : input;
  const clean = sanitizeMercuriale(src);
  // Sans `items`, les fiches enregistrées sont gardées, sauf celles que les nouveaux tarifs contredisent.
  const items = input?.items !== undefined ? sanitizeItems(input.items)
    : Object.fromEntries(Object.entries(readMercuriale(root).items).filter(([id, item]) =>
      !Object.hasOwn(MERCURIALE_FIELDS, id) || (item.status === 'valide' ? clean.prices[id] === item.price : clean.prices[id] === undefined)));
  // La fiche fait foi : son prix n'est un tarif du cabinet qu'une fois validé.
  for (const [id, item] of Object.entries(items)) {
    if (!Object.hasOwn(MERCURIALE_FIELDS, id)) continue;
    if (item.status === 'valide') clean.prices[id] = item.price; else delete clean.prices[id];
  }
  const payload = {
    updatedAt: new Date().toISOString(),
    ...(clean.city ? { city: clean.city } : {}),
    prices: clean.prices,
    ...(Object.keys(items).length ? { items } : {})
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
  return readMercuriale(root);
}

module.exports = { read, save, readLogo, migrateLegacyLogo, slugPattern, projectSheetsValid, readMercuriale, saveMercuriale, MERCURIALE_FIELDS };
