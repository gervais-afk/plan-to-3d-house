// Fichiers statiques : project.json filtré pour les invités (client, budget), plages d'octets pour les médias,
// ETag/304, compression brotli ou gzip gardée en mémoire tant que le fichier ne change pas.
const fs = require('fs');
const path = require('path');
const { createHash } = require('node:crypto');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { TYPES } = require('./http');
const { log } = require('./log');
let SharePack = null;
try { SharePack = require('../js/sharePack'); } catch { SharePack = null; }
let DeliverableGate = null;
try { DeliverableGate = require('../js/deliverableGate'); } catch { DeliverableGate = null; }

const brotli = promisify(zlib.brotliCompress), gzip = promisify(zlib.gzip);
const COMPRESSIBLE = /^(?:text\/|application\/json|image\/svg|model\/gltf\+json)/;
const MAX_CACHED_FILE = 4 * 1024 * 1024, MAX_CACHE = 64 * 1024 * 1024;

/** Contenu des fichiers (brut ou compressé) gardé en mémoire ; date ou taille différente : le fichier est relu. */
const cache = new Map(); // clé → { stamp, body: Promise<Buffer>, size } ; l'ordre d'insertion sert d'ancienneté
let cacheSize = 0;
const stampOf = stat => `${stat.size.toString(16)}-${Math.round(stat.mtimeMs * 1000).toString(16)}`;
function drop(key) { cacheSize -= cache.get(key)?.size || 0; cache.delete(key); }
function cached(key, stamp, produce) {
  const hit = cache.get(key);
  if (hit?.stamp === stamp) { cache.delete(key); cache.set(key, hit); return hit.body; }
  drop(key);
  const entry = { stamp, size: 0, body: produce() };
  cache.set(key, entry);
  entry.body.then(body => {
    if (cache.get(key) !== entry) return;
    entry.size = body.length; cacheSize += body.length;
    for (const oldest of cache.keys()) { if (cacheSize <= MAX_CACHE || oldest === key) break; drop(oldest); }
  }, () => { if (cache.get(key) === entry) drop(key); });
  return entry.body;
}
const readRaw = (file, stat) => (stat.size > MAX_CACHED_FILE ? fs.promises.readFile(file) : cached(file, stampOf(stat), () => fs.promises.readFile(file)));
const readText = async file => (await readRaw(file, await fs.promises.stat(file))).toString('utf8');
const readEncoded = (file, stat, encoding) => cached(`${encoding}:${file}`, stampOf(stat), async () => compress(await readRaw(file, stat), encoding));
const compress = (body, encoding) => (encoding === 'br'
  ? brotli(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : gzip(body));

function acceptedEncoding(req) {
  const accepted = new Set(String(req.headers['accept-encoding'] || '').toLowerCase().split(',')
    .map(part => part.trim().split(/\s*;\s*/)).filter(([, q]) => !/^q=0(?:\.0*)?$/.test(q || '')).map(([name]) => name));
  return ['br', 'gzip'].find(name => accepted.has(name)) || null;
}

/**
 * Durée de conservation côté navigateur. Une bibliothèque dont le nom porte la version ne change jamais ;
 * le code et les projets sont revalidés à chaque fois (réponse 304 vide si rien n'a changé).
 * Avec le portail, seuls polices et bibliothèques, communes à tous, échappent à l'interdiction de conserver.
 */
function cacheControl(relative, portalEnabled) {
  const scope = portalEnabled ? 'private' : 'public';
  if (/^assets\/vendor\/.*\d+\.\d+\.\d+/.test(relative)) return `${scope}, max-age=31536000, immutable`;
  if (/^assets\/(?:vendor|fonts)\//.test(relative)) return `${scope}, max-age=86400`;
  if (portalEnabled) return 'private, no-store';
  return relative.startsWith('assets/models/') ? 'public, max-age=86400' : 'no-cache';
}

const sameTag = (header, etag) => String(header || '').split(',').some(tag => ['*', etag].includes(tag.trim().replace(/^W\//, '')));

/** Réponse construite en mémoire (page enrichie, projet filtré) : compressée si le navigateur l'accepte. */
async function sendBody(req, res, body, headers) {
  const encoding = body.length > 1024 ? acceptedEncoding(req) : null;
  const sent = encoding ? await compress(body, encoding) : body;
  res.writeHead(200, { ...headers, Vary: 'Accept-Encoding', ...(encoding && { 'Content-Encoding': encoding }), 'Content-Length': sent.length });
  res.end(req.method === 'HEAD' ? undefined : sent);
}

function safeHostOrigin(req) {
  const host = String(req?.headers?.host || '').trim();
  if (!host || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return '';
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

async function readDynamicOpenGraph(req, file, access, options = {}) {
  if (!SharePack) return null;
  let reqUrl = options.url;
  if (!reqUrl) {
    try { reqUrl = new URL(String(req?.url || '/'), 'http://localhost'); }
    catch { return null; }
  }
  const rawSlug = String(reqUrl.searchParams.get('project') || '').trim().toLowerCase();
  if (!rawSlug || !/^[a-z0-9-]{1,60}$/.test(rawSlug)) return null;
  const origin = safeHostOrigin(req);
  if (options.portalEnabled && !access?.session) {
    return SharePack.buildOpenGraphMeta({ slug: rawSlug, origin, portalEnabled: true, hasSession: false });
  }
  const rootDir = options.root || path.dirname(file);
  const projectFile = path.join(rootDir, 'projects', rawSlug, 'project.json');
  const manifestFile = path.join(rootDir, 'projects', rawSlug, 'generated', 'manifest.json');
  try {
    const project = JSON.parse(await readText(projectFile));
    let media = null;
    try {
      const manifest = JSON.parse(await readText(manifestFile));
      const items = Array.isArray(manifest?.items) ? manifest.items : [];
      media = {
        images: items.filter(it => it && it.kind !== 'video' && it.kind !== 'render'),
        renders: items.filter(it => it && it.kind === 'render'),
        presentation: manifest?.presentation || null
      };
    } catch { /* manifeste facultatif */ }
    return SharePack.buildOpenGraphMeta({
      slug: rawSlug,
      project,
      media,
      origin,
      portalEnabled: Boolean(options.portalEnabled),
      hasSession: Boolean(access?.session),
      isAiEligible: DeliverableGate ? (item => DeliverableGate.isEligible(item)) : null
    });
  } catch {
    return null;
  }
}

// `file` est le chemin absolu déjà confiné à la racine ; `relative` son chemin en « / ».
async function serveStatic(req, res, file, relative, access, options = {}) {
  const notFound = () => { res.writeHead(404); res.end('Not found'); };
  try {
    let stat;
    try {
      // Lien symbolique ou casse différente sous la racine : refusé. La racine, elle, peut être donnée
      // sous un autre nom (nom court de Windows, dossier temporaire lié) : on la résout d'abord.
      const root = options.root || path.resolve(file, ...relative.split('/').map(() => '..'));
      const [realRoot, realFile] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(file)]);
      if (realFile !== path.join(realRoot, path.relative(root, file))) return notFound();
      stat = await fs.promises.stat(file);
    } catch { return notFound(); }
    if (!stat.isFile()) return notFound();
    if (['index.html', 'accueil.html'].includes(relative)) {
      const og = await readDynamicOpenGraph(req, file, access, options);
      if (og) {
        const html = (await readRaw(file, stat)).toString('utf8');
        return await sendBody(req, res, Buffer.from(SharePack.injectOpenGraphHtml(html, og), 'utf8'),
          { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' });
      }
    }
    if (/^projects\/[^/]+\/project\.json$/.test(relative) && access.session?.role !== 'architect') return await sendFilteredProject(req, res, file, stat, access);
    await sendFile(req, res, file, relative, stat, options);
  } catch (error) {
    log('error', 'static', { path: relative, message: error.message });
    if (res.headersSent) return res.destroy();
    res.writeHead(500); res.end('Lecture impossible');
  }
}

async function sendFilteredProject(req, res, file, stat, access) {
  let raw, project;
  try { raw = (await readRaw(file, stat)).toString('utf8'); project = JSON.parse(raw); }
  catch { res.writeHead(500); return res.end('Project data unavailable'); }
  if (project.meta && project.meta.clientVisible !== true) delete project.meta.client;
  // Budget : les réglages de prix de l'agence ne quittent le serveur que si le partage est explicitement activé.
  if (project.meta && project.meta.budgetShared !== true) delete project.estimate;
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
  if (access.session?.role) headers['X-Project-Model-Hash'] = createHash('sha256').update(raw).digest('hex');
  await sendBody(req, res, Buffer.from(JSON.stringify(project)), headers);
}

async function sendFile(req, res, file, relative, stat, options) {
  const mime = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const control = cacheControl(relative, options.portalEnabled);
  const headers = { 'Content-Type': mime, 'Cache-Control': control, 'Last-Modified': stat.mtime.toUTCString() };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  const compressible = COMPRESSIBLE.test(mime) && stat.size > 1024 && stat.size <= MAX_CACHED_FILE;
  if (compressible) headers.Vary = 'Accept-Encoding';
  const encoding = compressible && !range ? acceptedEncoding(req) : null;
  const etag = `"${stampOf(stat)}${encoding ? '-' + encoding : ''}"`;
  if (!control.includes('no-store')) {
    headers.ETag = etag;
    if (sameTag(req.headers['if-none-match'], etag)) { res.writeHead(304, headers); return res.end(); }
  }
  if (encoding) {
    const body = await readEncoded(file, stat, encoding);
    res.writeHead(200, { ...headers, 'Content-Encoding': encoding, 'Content-Length': body.length });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  headers['Accept-Ranges'] = 'bytes';
  // If-Range : la plage n'est servie que si le fichier n'a pas changé depuis le début du téléchargement.
  const resumable = !req.headers['if-range'] || [etag, headers['Last-Modified']].includes(req.headers['if-range']);
  if (range && (range[1] || range[2]) && resumable && stat.size > 0) {
    const start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2])); // « -500 » : les 500 derniers octets
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

module.exports = { serveStatic, acceptedEncoding, cacheControl };
