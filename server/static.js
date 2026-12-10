// Fichiers statiques : project.json filtré pour les invités (client, budget), plages d'octets pour les médias.
const fs = require('fs');
const path = require('path');
const { createHash } = require('node:crypto');
const { TYPES } = require('./http');
let SharePack = null;
try { SharePack = require('../js/sharePack'); } catch { SharePack = null; }
let DeliverableGate = null;
try { DeliverableGate = require('../js/deliverableGate'); } catch { DeliverableGate = null; }

function safeHostOrigin(req) {
  const host = String(req?.headers?.host || '').trim();
  if (!host || !/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) return '';
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

function readDynamicOpenGraph(req, file, access, options = {}) {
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
    const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
    let media = null;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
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
function serveStatic(req, res, file, relative, access, options = {}) {
  fs.realpath(file, (realErr, realFile) => {
    if (realErr || realFile !== file) { res.writeHead(404); return res.end('Not found'); }
    if (['index.html', 'accueil.html'].includes(relative) && (req.method === 'GET' || req.method === 'HEAD')) {
      const og = readDynamicOpenGraph(req, file, access, options);
      if (og) {
        try {
          const html = fs.readFileSync(file, 'utf8');
          const body = Buffer.from(SharePack.injectOpenGraphHtml(html, og), 'utf8');
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': body.length,
            'Cache-Control': 'private, no-store'
          });
          return req.method === 'HEAD' ? res.end() : res.end(body);
        } catch { /* repli statique standard */ }
      }
    }
    if (/^projects\/[^/]+\/project\.json$/.test(relative) && access.session?.role !== 'architect') {
      try {
        const raw = fs.readFileSync(file, 'utf8');
        const project = JSON.parse(raw);
        if (project.meta && project.meta.clientVisible !== true) delete project.meta.client;
        // Budget : les réglages de prix de l'agence ne quittent le serveur que si le partage est explicitement activé.
        if (project.meta && project.meta.budgetShared !== true) delete project.estimate;
        const body = Buffer.from(JSON.stringify(project));
        const headers = { 'Content-Type': 'application/json', 'Content-Length': body.length, 'Cache-Control': 'private, no-store' };
        if (access.session?.role) headers['X-Project-Model-Hash'] = createHash('sha256').update(raw).digest('hex');
        res.writeHead(200, headers);
        return req.method === 'HEAD' ? res.end() : res.end(body);
      } catch { res.writeHead(500); return res.end('Project data unavailable'); }
    }
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) { res.writeHead(404); return res.end('Not found'); }
      const ext = path.extname(file).toLowerCase();
      const mime = TYPES[ext] || 'application/octet-stream';
      const range = req.headers.range;
      if (range && stat.size > 0) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start >= stat.size || end >= stat.size || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          return res.end();
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': mime
        });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
      } else {
        res.writeHead(200, {
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
          'Content-Type': mime
        });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
      }
    });
  });
}

module.exports = { serveStatic };
