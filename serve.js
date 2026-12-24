// Serveur de l'atelier : point d'entrée. Lancement : node serve.js (ou start.bat).
// Routes de l'API : server/router.js · modules : server/routes/ · fichiers statiques : server/static.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const { ROOT, PROJECTS, portal, safePath } = require('./server/context');
const { sendJson } = require('./server/http');
const { log, logRequest } = require('./server/log');
const { guardApi } = require('./server/requestGuard');
const { handleSignals } = require('./server/lifecycle');
const { dispatch } = require('./server/router');
const { serveStatic } = require('./server/static');

const PORT = Number(process.env.PORT) || 8000;

const server = http.createServer((req, res) => {
  logRequest(req, res);
  let requestUrl, requestedPath;
  try {
    requestUrl = new URL(req.url, 'http://localhost');
    requestedPath = decodeURIComponent(requestUrl.pathname);
    if (/[\u0000-\u001f\u007f]/.test(requestedPath)) throw new Error('Chemin invalide');
  } catch { res.writeHead(400); return res.end('URL invalide'); }
  // Les anciens liens racine avec ?project= et l’entrée privée restent des liens de visite.
  // Sans projet désigné, l'atelier s'ouvre sur son entrée de marque (studio.html), sans aucun projet affiché.
  const entry = portal.enabled || requestUrl.searchParams.has('project') ? '/index.html' : '/studio.html';
  const file = path.resolve(ROOT, '.' + (requestedPath === '/' ? entry : requestedPath));
  const nativeRelative = path.relative(ROOT, file);
  if (!nativeRelative || nativeRelative.startsWith('..' + path.sep) || nativeRelative === '..' || path.isAbsolute(nativeRelative)) { res.writeHead(403); return res.end(); }
  const relative = nativeRelative.split(path.sep).join('/');
  if (!safePath(relative)) { res.writeHead(404); return res.end(); }
  // Le code serveur (serve.js, server/) n'est jamais servi comme fichier statique.
  if (relative === 'serve.js' || relative === 'server' || relative.startsWith('server/')) { res.writeHead(404); return res.end(); }
  const urlPath = '/' + relative;
  // Sonde de surveillance : avant le portail, sans rien révéler de l'installation.
  if (urlPath === '/api/health' && ['GET', 'HEAD'].includes(req.method)) {
    return fs.access(PROJECTS, fs.constants.R_OK, error => sendJson(res, error ? 503 : 200, { status: error ? 'unavailable' : 'ok' }));
  }
  const access = portal.enabled ? portal.guard(req, res, requestUrl, relative) : {};
  if (!access) return;
  const context = { req, res, url: requestUrl, urlPath, access };
  if (!guardApi(context) || dispatch(context)) return;
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }
  serveStatic(req, res, file, relative, access, { root: ROOT, portalEnabled: portal.enabled, url: requestUrl });
});
server.on('clientError', (error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); });
server.on('error', error => { log('error', 'server', { message: error.message }); process.exit(1); });
handleSignals(server);
server.listen(PORT, process.env.HOST || '127.0.0.1', () => console.log("ArchiCam Studio : http://localhost:" + PORT + "/"));
