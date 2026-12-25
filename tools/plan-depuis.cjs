#!/usr/bin/env node
/**
 * PARTIR DE ZÉRO : un PDF dessiné sur ordinateur, ou une simple description, devient un projet ArchiCam meublé.
 *
 *   node tools/plan-depuis.cjs plan.pdf --nom "Maison X" [--page 1] [--remplacer]
 *   node tools/plan-depuis.cjs --texte "Villa R+1 de 120 m², 3 chambres…" --nom "Maison X"
 *
 * Tout se calcule sur ce poste, sans service payant. Une photo ou un croquis passe par l'éditeur (« Lecture IA »),
 * qui enregistre le même projet : la suite de la chaîne est identique.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const ROOT = path.join(__dirname, '..');
const PdfVectorExtract = require('../js/pdfVectorExtract.js'), EditorAI = require('../js/editorAI.js');

const slugOf = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

/** Projet complet à partir d'une page de PDF : tous les étages de la feuille, posés sur la même origine. */
async function fromPdf(file, pageNumber = 1) {
  const pdfjs = require('../assets/vendor/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = path.join(ROOT, 'assets/vendor/pdf.worker.min.js');
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const page = await pdf.getPage(pageNumber);
  // Un plan de structure lu comme un plan d'étage donnerait de fausses cloisons (longrines, poutres).
  const sheet = require('../js/sheetClassifier.js').classify({ text: (await page.getTextContent()).items.map(t => t.str).join('\n'), fileName: path.basename(file) });
  if (['fondation', 'coffrage', 'ferraillage'].includes(sheet.type) && sheet.confidence === 'title') throw new Error(`Cette page est un plan de ${sheet.type}, pas un plan d’étage.${sheet.type === 'ferraillage' ? '' : ' Lisez-la avec : node tools/lire-structure.cjs plan.pdf'}`);
  const read = await PdfVectorExtract.extractFromPdfPage(page, { ops: pdfjs.OPS });
  if (!read.walls?.length) throw new Error('Aucun mur lisible : ce PDF est sans doute une image. Ouvrez-le dans l’éditeur, « Lecture IA ».');
  const project = { config: { wallHeight: 2.8, floorHeight: 3 }, levels: [], walls: [], rooms: [], columns: [], stairwells: [], steps: [], canopies: [], furniture: [] };
  const toVerify = [];
  let originOffset;
  for (const { level, result } of PdfVectorExtract.splitFloors(read)) {
    const { out } = EditorAI.vectorToProposal(result, { level, originOffset });
    originOffset ||= out.originOffset;
    for (const r of out.rooms) while (project.rooms.some(o => o.id === r.id)) {
      const old = r.id; r.id += `-n${level}`;
      for (const f of out.furniture) if (f.room === old) f.room = r.id;
    }
    for (const key of ['walls', 'rooms', 'columns', 'stairwells', 'steps', 'furniture']) project[key].push(...(out[key] || []));
    if (level === 0 && out.detectedWallHeight) Object.assign(project.config, { wallHeight: out.detectedWallHeight, floorHeight: Math.max(3, out.detectedWallHeight + 0.2) });
    project.levels.push({ id: level, name: level ? `Étage ${level}` : 'RDC', elevation: +(level * project.config.floorHeight).toFixed(2) });
    toVerify.push(...result.toVerify.filter(v => ['floors', 'scale', 'area'].includes(v.kind)).map(v => v.reason));
  }
  return { project, toVerify: [...new Set(toVerify)], scale: read.measuredScale?.label || read.scaleProposal?.label };
}

async function fromText(brief) {
  const { project } = await require('../server/aiDesignEngine.js').generatePlanFromBrief(brief, { rootDir: ROOT });
  project.furniture = []; // mobilier schématique du générateur : les règles de l'éditeur meublent toutes les pièces
  project.levels = [...new Set(project.rooms.map(r => r.level || 0))].sort((a, b) => a - b).map(id => ({ id, name: id ? `Étage ${id}` : 'RDC', elevation: +(id * project.config.floorHeight).toFixed(2) }));
  return { project, toVerify: ['Plan composé à partir d’une description : surfaces et distribution à valider par l’architecte.'] };
}

/** Meuble chaque pièce vide avec les règles de circulation de l'éditeur. */
function furnish(project) {
  const { computeSmartRoomFurniture } = require('../server/routes/ai.js');
  const empty = [];
  // Un plan déjà meublé par l'architecte est gardé tel quel : une pièce qu'il laisse vide reste vide.
  if (project.furniture.filter(f => f.source === 'pdf-vector').length >= 5) return project.rooms.filter(r => !project.furniture.some(f => f.room === r.id)).map(r => r.name);
  for (const room of project.rooms) {
    if (project.furniture.some(f => f.room === room.id)) continue;
    const items = computeSmartRoomFurniture(room, project.walls, project.furniture, project);
    project.furniture.push(...items.map(i => ({ ...i, room: room.id, level: room.level || 0, dims: 'local' })));
    if (!items.length) empty.push(room.name);
  }
  return empty;
}

async function main() {
  const args = process.argv.slice(2), value = (flag, d) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  const file = args.find((a, i) => !a.startsWith('--') && !['--nom', '--page', '--texte'].includes(args[i - 1])), text = value('--texte'), nom = value('--nom'), slug = slugOf(nom || '');
  if (!slug || (!file && !text)) throw new Error('Exemple : node tools/plan-depuis.cjs plan.pdf --nom "Maison X"');
  if (file && !/\.pdf$/i.test(file)) throw new Error('Image ou croquis : ouvrez-le dans l’éditeur, « Lecture IA », puis enregistrez le projet. La suite de la chaîne est la même.');
  const target = path.join(ROOT, 'projects', slug, 'project.json');
  if (fs.existsSync(target) && !args.includes('--remplacer')) throw new Error(`Le projet « ${slug} » existe déjà. Choisissez un autre nom, ou ajoutez --remplacer (l’ancien est gardé en copie).`);
  const { project, toVerify, scale } = file ? await fromPdf(file, Number(value('--page', 1))) : await fromText(text);
  project.meta = { ...project.meta, name: nom, slug, clientVisible: false };
  const empty = furnish(project);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target)) fs.copyFileSync(target, target.replace(/\.json$/, `.avant-${Date.now()}.json`));
  fs.writeFileSync(target, JSON.stringify(project, null, 2));
  const count = type => project.walls.reduce((n, w) => n + (w.openings || []).filter(o => o.type === type).length, 0);
  console.log(`  [OK] ${nom} : ${project.levels?.length || 1} niveau(x), ${project.walls.length} murs, ${count('door')} portes, ${count('window') + count('bay')} fenêtres, ${project.rooms.length} pièces, ${project.furniture.length} meubles${scale ? ` (échelle ${scale})` : ''}`);
  if (empty.length) console.log(`  Pièces laissées vides : ${empty.join(', ')}`);
  for (const v of toVerify) console.log(`  [À VÉRIFIER] ${v}`);
  console.log(`  Projet : projects/${slug}/project.json`);
}
module.exports = { fromPdf, fromText, furnish };
if (require.main === module) main().then(() => process.exit()).catch(e => { console.error(`[ERREUR] ${e.message}`); process.exit(1); });
