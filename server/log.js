// Journal structuré : une ligne JSON par événement. LOG_LEVEL : error (défaut), warn, info (toutes les requêtes).
// Jamais de paramètres d'URL, de cookies ni de corps : un lien d'invitation ou un nom de client n'a rien à faire ici.
const LEVELS = { error: 0, warn: 1, info: 2 };

function log(level, event, fields = {}) {
  const threshold = LEVELS[process.env.LOG_LEVEL] ?? LEVELS.error;
  if (LEVELS[level] > threshold) return;
  const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...fields });
  (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
}

/** Consigne la fin de la requête : méthode, chemin sans paramètres, statut et durée. */
function logRequest(req, res) {
  const start = process.hrtime.bigint();
  const urlPath = String(req.url || '').split('?')[0].slice(0, 300);
  res.once('finish', () => {
    const level = res.statusCode >= 500 ? 'error' : [413, 429].includes(res.statusCode) ? 'warn' : 'info';
    log(level, 'request', { method: req.method, path: urlPath, status: res.statusCode, ms: Math.round(Number(process.hrtime.bigint() - start) / 1e6) });
  });
}

module.exports = { log, logRequest };
