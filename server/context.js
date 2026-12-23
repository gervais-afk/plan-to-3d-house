// Contexte partagé : racine, dossier projects/, portail privé, résolution et validation des projets, clé OpenRouter.
const fs = require('fs');
const path = require('path');
const cabinetStore = require('./cabinetStore');
const DeliverableGate = require('../js/deliverableGate');
const { createPortal, safePath } = require('./privatePortal');
const { sendJson, readBody, writeJsonAtomic } = require('./http');
const { migrateProject } = require('./projectSchema');
const { STRUCTURE_DEFAULTS } = require('../js/costEstimate');

// Forme native (casse réelle, noms longs) : c'est celle que server/static.js compare à chaque lecture.
const ROOT = fs.realpathSync.native(path.join(__dirname, '..'));
const PROJECTS = path.join(ROOT, 'projects');
const portal = createPortal({ root: ROOT, projects: PROJECTS, send: sendJson, read: readBody });

function availableProjectSlugs() {
  if (!fs.existsSync(PROJECTS)) return [];
  return fs.readdirSync(PROJECTS, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^[a-z0-9-]{1,60}$/i.test(d.name) && fs.existsSync(path.join(PROJECTS, d.name, 'project.json')))
    .map(d => ({ slug: d.name.toLowerCase(), updated: fs.statSync(path.join(PROJECTS, d.name, 'project.json')).mtimeMs }))
    .sort((a, b) => b.updated - a.updated)
    .map(item => item.slug);
}

function defaultProjectSlug() {
  const slugs = availableProjectSlugs();
  const configured = process.env.PORTAL_DEFAULT_PROJECT;
  if (configured && /^[a-z0-9-]{1,60}$/i.test(configured) && slugs.includes(configured.toLowerCase())) {
    return configured.toLowerCase();
  }
  if (slugs.length) return slugs[0];
  throw new Error('Aucun projet disponible dans le dossier projects/.');
}

function projectSlug(value) {
  const raw = value === undefined || value === null ? '' : String(value).trim();
  const slug = raw || defaultProjectSlug();
  if (!/^[a-z0-9-]{1,60}$/i.test(slug)) throw new Error('projet invalide');
  return slug.toLowerCase();
}

function projectMedia(slug) {
  const generated = path.join(PROJECTS, projectSlug(slug), 'generated');
  return {
    generated,
    renders: path.join(generated, 'renders'),
    images: path.join(generated, 'images'),
    videos: path.join(generated, 'videos'),
    manifest: path.join(generated, 'manifest.json'),
    prefix: `projects/${projectSlug(slug)}/generated/`
  };
}

function copyTree(source, destination) {
  if (!fs.existsSync(source)) return;
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name), to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else if (entry.isFile() && !fs.existsSync(to)) fs.copyFileSync(from, to);
  }
}

function ensureProjectMedia(slug) {
  const media = projectMedia(slug);
  fs.mkdirSync(media.generated, { recursive: true });
  if (!fs.existsSync(media.manifest) && projectSlug(slug) === 'villa-serena') {
    const legacyManifest = path.join(ROOT, 'assets', 'generated', 'manifest.json');
    if (fs.existsSync(legacyManifest)) {
      copyTree(path.join(ROOT, 'assets', 'generated', 'images'), media.images);
      copyTree(path.join(ROOT, 'assets', 'generated', 'videos'), media.videos);
      copyTree(path.join(ROOT, 'assets', 'renders'), media.renders);
      const manifest = JSON.parse(fs.readFileSync(legacyManifest, 'utf8'));
      for (const item of manifest.items || []) {
        for (const key of ['file', 'reference', 'sourceImage', 'poster']) {
          if (typeof item[key] !== 'string') continue;
          item[key] = item[key].replace(/^assets\/generated\//, media.prefix).replace(/^assets\/renders\//, `${media.prefix}renders/`);
        }
      }
      writeJsonAtomic(media.manifest, manifest);
    }
  }
  if (!fs.existsSync(media.manifest)) writeJsonAtomic(media.manifest, { version: 1, items: [] });
  return media;
}

function isAiItem(item) {
  if (DeliverableGate) return DeliverableGate.isAiRender(item);
  return Boolean(item && (item.ai === true || /^photor-/i.test(String(item.id || '')) || /openrouter/i.test(String(item.generator || ''))));
}

function isDeliverableEligible(item) {
  if (DeliverableGate) return DeliverableGate.isEligible(item);
  if (!isAiItem(item)) return true;
  return item.fidelity?.version >= 2 && item.fidelity?.verdict === 'faithful';
}

// Résout un fichier média relatif en le confinant strictement au dossier du projet demandé.
function resolveProjectAsset(slug, relPath, allowedSubdir = '') {
  const cleanRel = String(relPath || '').trim().replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('\0')) return null;
  const projectDir = path.resolve(PROJECTS, slug);
  const baseDir = allowedSubdir ? path.resolve(projectDir, allowedSubdir) : projectDir;
  const abs = path.resolve(ROOT, cleanRel);
  if (!abs.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  return { abs, rel: path.relative(ROOT, abs).split(path.sep).join('/') };
}

/** Vignette d'un projet pour l'index de l'atelier : couverture éligible, sinon façade, vue aérienne ou plan. */
function projectCover(slug) {
  const base = path.join(PROJECTS, slug);
  const prefix = `projects/${slug}/`;
  const validFile = file => typeof file === 'string' && file.startsWith(prefix)
    && /\.(?:jpe?g|png|webp)$/i.test(file) && !file.includes('..') && fs.existsSync(path.join(ROOT, file));
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(base, 'generated', 'manifest.json'), 'utf8'));
    const items = (manifest.items || []).filter(item => item && item.type === 'image' && item.status !== 'draft'
      && item.published !== false && validFile(item.file) && isDeliverableEligible(item));
    const chosen = DeliverableGate ? DeliverableGate.pickCover({ images: items, renders: [] }) : null;
    if (chosen?.file && validFile(chosen.file)) return chosen.file;
    const explicit = items.find(item => item.cover === true) || items.find(item => item.catalog !== false);
    if (explicit) return explicit.file;
  } catch { /* pas de manifeste : on cherche une capture */ }
  const fallback = ['generated/renders/facade.jpg', 'generated/renders/vue-aerienne.jpg', 'plan.jpg', 'plan.png']
    .find(file => fs.existsSync(path.join(base, file)));
  if (fallback) return prefix + fallback;
  try {
    const project = JSON.parse(fs.readFileSync(path.join(base, 'project.json'), 'utf8'));
    const planUrl = project?.config?.planImage?.url;
    if (validFile(planUrl)) return planUrl;
  } catch { /* project.json illisible */ }
  return null;
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const coordinate = value => Number.isFinite(value) && Math.abs(value) <= 10000;
const point2D = p => Array.isArray(p) && p.length === 2 && p.every(coordinate);

function projectProblem(project) {
  if (!isRecord(project) || !isRecord(project.meta) || typeof project.meta.name !== 'string' || !project.meta.name.trim() || !isRecord(project.config)) {
    return 'Le projet doit avoir un nom et une configuration.';
  }
  if ((project.meta.clientVisible !== undefined && typeof project.meta.clientVisible !== 'boolean') ||
      (project.meta.budgetShared !== undefined && typeof project.meta.budgetShared !== 'boolean') ||
      !cabinetStore.projectSheetsValid(project.meta.sheets)) return 'Vérifiez la visibilité client, le partage du budget et les métadonnées des feuilles.';
  const { elevationEnd, wallHeight, floorHeight, levelHeights } = project.config;
  if ((elevationEnd !== undefined && (!Number.isFinite(elevationEnd) || elevationEnd <= 0 || elevationEnd > 1)) ||
      [wallHeight, floorHeight].some(value => value !== undefined && (!Number.isFinite(value) || value <= 0)) ||
      (levelHeights !== undefined && (!isRecord(levelHeights) || !Object.entries(levelHeights).every(([level, value]) => /^\d{1,2}$/.test(level) && Number.isFinite(value) && value > 0)))) {
    return 'Vérifiez les hauteurs et le seuil d’élévation du projet.';
  }
  if (project.tourWaypoints !== undefined && (!Array.isArray(project.tourWaypoints) || project.tourWaypoints.length < 2 ||
    !project.tourWaypoints.every(waypoint => isRecord(waypoint) && [waypoint.pos, waypoint.look].every(v => Array.isArray(v) && v.length === 3 && v.every(coordinate)) &&
      Number.isFinite(waypoint.fov) && waypoint.fov > 0 && waypoint.fov < 180))) return 'Vérifiez les étapes de caméra du projet.';
  if (!Array.isArray(project.walls) || !project.walls.length || !project.walls.every(w => isRecord(w) && point2D(w.from) && point2D(w.to) &&
      (w.from[0] !== w.to[0] || w.from[1] !== w.to[1]) && (w.openings === undefined || (Array.isArray(w.openings) && w.openings.every(isRecord))))) {
    return 'Tracez au moins un mur et vérifiez les extrémités de chaque mur.';
  }
  if (!Array.isArray(project.rooms) || !project.rooms.every(room => {
    if (!isRecord(room)) return false;
    if (Array.isArray(room.poly) && room.poly.length >= 3) return room.poly.every(point2D);
    const bounds = room.bounds;
    return isRecord(bounds) && [bounds.xMin, bounds.xMax, bounds.zMin, bounds.zMax].every(coordinate) && bounds.xMin < bounds.xMax && bounds.zMin < bounds.zMax;
  })) return 'Vérifiez les contours des pièces du projet.';
  for (const key of ['furniture', 'columns', 'canopies', 'stairwells', 'facade']) {
    if (project[key] !== undefined && (!Array.isArray(project[key]) || !project[key].every(isRecord))) return `La liste « ${key} » est invalide.`;
  }
  if (project.estimate !== undefined && !estimateSettingsValid(project.estimate)) return 'Les réglages de l’estimation sont invalides.';
  return null;
}

// Réglages d’estimation (js/costEstimate.js) : clés connues, nombres finis positifs ou libellés courts.
const ESTIMATE_TEXT = new Set(['standing', 'city', 'currency', 'profile', 'tileFormat', 'roofType', 'landZone']);
const ESTIMATE_BOOLEANS = new Set(['vat', 'studies', 'exterior', 'land']);
const ESTIMATE_NUMBERS = new Set(['version', 'perM2', 'annexWeight', 'grossShare', 'contingency', 'rangeLow', 'rangeHigh',
  'permitOther', 'blockPrice15', 'blockPrice20', 'blocksPerM2', 'blockWaste', 'tileWaste',
  'studiesLow', 'studiesHigh', 'exteriorLow', 'exteriorHigh', 'plotArea']);
// Lot béton armé : mêmes clés que CostEstimate.STRUCTURE_DEFAULTS. L'éditeur les enregistre avec les autres
// réglages ; les refuser bloquait tout enregistrement du projet après une modification de l'estimation.
const structureSettingsValid = value => isRecord(value) && Object.entries(value).every(([key, item]) =>
  Object.hasOwn(STRUCTURE_DEFAULTS, key) && (key === 'enabled' ? typeof item === 'boolean'
    : Number.isFinite(item) && item >= (key === 'foundationLevel' ? -20 : 0) && item <= 1e9));
function estimateSettingsValid(value) {
  return isRecord(value) && Object.entries(value).every(([key, item]) =>
    (key === 'structure' && structureSettingsValid(item)) ||
    (ESTIMATE_TEXT.has(key) && typeof item === 'string' && /^[a-zA-Z0-9-]{1,20}$/.test(item)) ||
    (ESTIMATE_BOOLEANS.has(key) && typeof item === 'boolean') ||
    (ESTIMATE_NUMBERS.has(key) && ((key === 'perM2' && item === null) || (Number.isFinite(item) && item >= 0 && item <= 1e9))));
}

// --- IA via OpenRouter : la clé reste côté serveur (variable, fichier .env externe ou
// fichier local openrouter.key à la racine — ne jamais l'inclure dans le projet partagé) ---
function openRouterKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim();
  const f = path.join(ROOT, 'openrouter.key');
  if (fs.existsSync(f)) {
    const val = fs.readFileSync(f, 'utf8').trim();
    if (val) return val;
  }
  const localEnv = path.join(ROOT, '.env');
  if (fs.existsSync(localEnv)) {
    try {
      const raw = fs.readFileSync(localEnv, 'utf8');
      const match = raw.match(/^\s*(?:export\s+)?OPENROUTER_API_KEY\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\r\n#]*))/m);
      const value = match && (match[1] ?? match[2] ?? match[3]);
      if (value && value.trim()) return value.trim();
    } catch (e) { /* fichier local illisible */ }
  }
  // Optional pointer to a private .env outside this project; the secret is never copied here.
  const envFile = process.env.OPENROUTER_ENV_FILE;
  if (envFile) {
    try {
      const raw = fs.readFileSync(envFile, 'utf8');
      const match = raw.match(/^\s*(?:export\s+)?OPENROUTER_API_KEY\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\r\n#]*))/m);
      const value = match && (match[1] ?? match[2] ?? match[3]);
      if (value && value.trim()) return value.trim();
    } catch (e) { /* fichier externe absent ou illisible : essayer les autres sources */ }
  }
  return '';
}

function readProjectJsonSafe(rawSlug) {
  const slug = projectSlug(rawSlug);
  const projectFile = path.resolve(PROJECTS, slug, 'project.json');
  if (!projectFile.startsWith(path.resolve(PROJECTS) + path.sep) || !fs.existsSync(projectFile)) {
    throw Object.assign(new Error('Dossier projet introuvable.'), { status: 404 });
  }
  const project = migrateProject(JSON.parse(fs.readFileSync(projectFile, 'utf8')));
  return { slug, projectFile, project };
}

module.exports = { ROOT, PROJECTS, portal, safePath, availableProjectSlugs, defaultProjectSlug, projectSlug, projectMedia, copyTree, ensureProjectMedia, isAiItem, isDeliverableEligible, resolveProjectAsset, projectCover, isRecord, coordinate, point2D, projectProblem, ESTIMATE_TEXT, ESTIMATE_BOOLEANS, ESTIMATE_NUMBERS, estimateSettingsValid, openRouterKey, readProjectJsonSafe };
