// Fichiers statiques : project.json filtré pour les invités (client, budget), plages d'octets pour les médias.
const fs = require('fs');
const path = require('path');
const { createHash } = require('node:crypto');
const { TYPES } = require('./http');

// `file` est le chemin absolu déjà confiné à la racine ; `relative` son chemin en « / ».
function serveStatic(req, res, file, relative, access) {
  fs.realpath(file, (realErr, realFile) => {
    if (realErr || realFile !== file) { res.writeHead(404); return res.end('Not found'); }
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
