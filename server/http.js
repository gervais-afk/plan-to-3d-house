// Utilitaires HTTP : types MIME, lecture bornée des corps JSON, réponses JSON, écriture atomique.
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const { log } = require('./log');

const TYPES = {
  '.pdf': 'application/pdf',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.md': 'text/markdown; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream'
};

function readOptionalJsonBody(req, maxBytes, cb) {
  let raw = '';
  let bytes = 0;
  let aborted = false;
  req.on('data', chunk => {
    if (aborted) return;
    bytes += chunk.length;
    if (bytes > maxBytes) { aborted = true; cb(new Error('Corps de requête trop volumineux.')); return; }
    raw += chunk.toString('utf8');
  });
  req.on('end', () => {
    if (aborted) return;
    if (!raw.trim()) return cb(null, {});
    try { cb(null, JSON.parse(raw)); } catch { cb(new Error('JSON invalide.')); }
  });
  req.on('error', err => { if (!aborted) cb(err); });
}

function readBody(req, res, limit, cb) {
  let size = 0;
  let overloaded = false;
  const chunks = [];
  function rejectSize() {
    overloaded = true;
    chunks.length = 0;
    res.setHeader('Connection', 'close');
    sendJson(res, 413, { error: 'Le contenu envoyé dépasse la taille autorisée.' });
  }
  if (Number(req.headers['content-length']) > limit) rejectSize();
  req.on('data', chunk => {
    if (overloaded) return;
    size += chunk.length;
    if (size > limit) rejectSize();
    else chunks.push(chunk);
  });
  req.on('end', async () => {
    if (overloaded) return;
    let value;
    try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return sendJson(res, 400, { error: 'Le corps de la requête doit être un JSON valide.' }); }
    try { await cb(value); }
    catch (error) {
      log('error', 'body-handler', { path: String(req.url || '').split('?')[0], message: error?.message, stack: error?.stack });
      sendJson(res, 500, { error: 'Le serveur n’a pas pu terminer la demande.' });
    }
  });
}

// Écrit dans un fichier temporaire voisin puis renomme : un arrêt brutal ne laisse jamais un fichier à moitié écrit.
function atomicFile(file, data) {
  const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, data, { flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function writeJsonAtomic(file, value) {
  atomicFile(file, JSON.stringify(value, null, 2));
}

/**
 * Lit, modifie puis réécrit un manifeste de médias ({ version, items }) d'un seul tenant.
 * Tout est synchrone : aucune autre requête ne peut s'intercaler entre la lecture et l'écriture.
 * À appeler APRÈS toute attente (IA, FFmpeg…), jamais avec un manifeste lu avant.
 */
function updateManifest(file, change) {
  let manifest = { version: 1, items: [] };
  if (fs.existsSync(file)) manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!manifest || !Array.isArray(manifest.items)) throw new Error('Manifeste invalide.');
  const result = change(manifest);
  writeJsonAtomic(file, manifest);
  return result;
}

function sendJson(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

module.exports = { TYPES, readOptionalJsonBody, readBody, atomicFile, writeJsonAtomic, updateManifest, sendJson };
