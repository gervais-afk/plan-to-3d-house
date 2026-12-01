// Utilitaires HTTP : types MIME, lecture bornée des corps JSON, réponses JSON, écriture atomique.
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');

const TYPES = {
  '.pdf': 'application/pdf',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.md': 'text/markdown; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2',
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
      console.error('Erreur de traitement de la requête', error);
      sendJson(res, 500, { error: 'Le serveur n’a pas pu terminer la demande.' });
    }
  });
}

function atomicFile(file, data) {
  const temp = path.join(path.dirname(file), `.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, data, { flag: 'wx' });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function sendJson(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

module.exports = { TYPES, readOptionalJsonBody, readBody, atomicFile, sendJson };
