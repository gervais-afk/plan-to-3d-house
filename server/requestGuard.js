// Contrôles communs, appliqués une seule fois avant les routes de l'API : origine des écritures,
// identifiant de projet et débit des appels IA. Les routes gardent leurs validations métier.
const { sendJson } = require('./http');

const PROJECT = /^[a-z0-9-]{1,60}$/i;
const MAX_URL = 4096;
const AI_WINDOW = 60000;
// Routes qui déclenchent un appel IA facturé (les lectures d'état et de devis restent libres).
const AI_ROUTES = /^\/api\/(?:ai\/|sequence-depth-video$|projects\/[^/]+\/(?:compliance-autofix|editorial-brief|generate-ab-variants)$)/;

/** Fenêtre fixe d'une minute par client. `max` à 0 désactive la limite. */
function createRateLimiter({ max, windowMs = AI_WINDOW, now = Date.now }) {
  const clients = new Map();
  /** @returns {number} 0 si l'appel est accepté, sinon le nombre de secondes à attendre. */
  return key => {
    if (!max) return 0;
    const time = now();
    if (clients.size > 1000) for (const [id, entry] of clients) if (entry.until <= time) clients.delete(id);
    let entry = clients.get(key);
    if (!entry || entry.until <= time) clients.set(key, entry = { until: time + windowMs, count: 0 });
    if (entry.count >= max) return Math.max(1, Math.ceil((entry.until - time) / 1000));
    entry.count++;
    return 0;
  };
}

const configured = Number(process.env.AI_RATE_LIMIT);
const aiLimiter = createRateLimiter({ max: Number.isInteger(configured) && configured >= 0 ? configured : 30 });

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return req.headers['sec-fetch-site'] !== 'cross-site';
  try { return new URL(origin).host === req.headers.host; } catch { return false; } // « null » compris
}

/** Répond et renvoie false si la requête d'API est refusée. */
function guardApi({ req, res, url, urlPath, access }, limiter = aiLimiter) {
  if (!urlPath.startsWith('/api/')) return true;
  const refuse = (status, error) => { sendJson(res, status, { error }); return false; };
  if (req.url.length > MAX_URL) return refuse(414, 'Adresse trop longue.');
  const writing = !['GET', 'HEAD'].includes(req.method);
  // Sans portail, l'atelier n'a pas de session : une page web quelconque ne doit pas pouvoir écrire dans les projets.
  if (writing && !sameOrigin(req)) return refuse(403, 'Origine de la requête non autorisée.');
  const project = url.searchParams.get('project');
  if (project && !PROJECT.test(project.trim())) return refuse(400, 'projet invalide');
  if (req.method === 'POST' && AI_ROUTES.test(urlPath)) {
    const session = access?.session;
    const wait = limiter(session ? `session:${session.inviteId || session.role}` : `ip:${req.socket.remoteAddress}`);
    if (wait) {
      res.setHeader('Retry-After', wait);
      return refuse(429, `Trop de demandes à l’IA en une minute. Réessayez dans ${wait} s.`);
    }
  }
  return true;
}

module.exports = { guardApi, createRateLimiter };
