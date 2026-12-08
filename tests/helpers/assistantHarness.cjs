// Harnais de l'assistant : exécute le vrai js/aiAssistant.js (et ses modules) sous Node (node:vm) avec un mini DOM
// et un serveur simulé, pour tester son comportement par window.__archicamAssistant sans navigateur ni appel payant.
// Prérequis de l'étape 3 de docs/feuille-de-route.md (découpage de aiAssistant.js).
//
//   const h = createAssistantHarness({ page: 'editor.html', project: 'villa-serena', routes: { … } });
//   await h.ask('Analyse la circulation');          // ouvre la fenêtre, envoie, attend la fin du flux
//   h.messages()                                     // [{ role, text }] tels qu'affichés
//   h.requests                                       // appels réseau [{ url, method, body }]
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMiniDocument } = require('./miniDom.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
/** Scripts de l'assistant, dans l'ordre du manifeste (groupe editorDeferred, sans la palette de commandes). */
const SCRIPTS = require('../../js/scriptManifest.js').groups.editorDeferred.filter(src => !/commandPalette/.test(src));

/** Corps SSE tel que l'émet server/routes/assistant.js : événements meta, chunk…, done. */
function sse(chunks, { meta = { project: 'projet' } } = {}) {
  const events = [['meta', meta], ...chunks.map(text => ['chunk', { text }]), ['done', {}]];
  return events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    clear: () => map.clear()
  };
}

/**
 * @param {object} o
 * @param {string} o.page        editor.html | index.html | accueil.html | studio.html
 * @param {string} o.project     slug passé en ?project=
 * @param {object} o.portal      window.PORTAL_CONTEXT (ex. { role: 'client', project }) pour simuler un invité
 * @param {object} o.routes      { 'POST api/ai/assistant': (body, req) => réponse } ; une réponse est
 *                               { status, json } | { status, sse: [morceaux] } | { status, text, type }
 * @param {string} o.query       paramètres ajoutés à l'adresse (ex. « autoAction=view_split »)
 * @param {object} o.globals     globaux supplémentaires (EditorAPI, CostEstimate…)
 */
function createAssistantHarness({ page = 'editor.html', project = 'villa-serena', query = '', portal = null, routes = {}, globals = {} } = {}) {
  const document = createMiniDocument();
  const requests = [];
  const timers = new Set();
  const errors = [];

  const defaultRoutes = {
    'GET api/ai/status': () => ({ json: { configured: true } }),
    [`GET api/projects/${project}/assistant-history`]: () => ({ json: { messages: [] } }),
    [`PUT api/projects/${project}/assistant-history`]: () => ({ json: { ok: true } }),
    [`POST api/projects/${project}/assistant-history`]: () => ({ json: { ok: true } }),
    'POST api/ai/assistant': () => ({ sse: ['Réponse de test.'] }),
    'POST api/ai/assistant-tts': () => ({ status: 401, json: { error: 'Clé absente' } })
  };
  const table = { ...defaultRoutes, ...routes };

  async function fetch(input, init = {}) {
    const url = String(input).replace(/^\.?\//, '').replace(/^https?:\/\/[^/]+\//, '');
    const method = (init.method || 'GET').toUpperCase();
    const pathOnly = url.split('?')[0];
    let body = init.body;
    try { body = typeof body === 'string' ? JSON.parse(body) : body; } catch { /* corps brut */ }
    const req = { url, method, path: pathOnly, body };
    requests.push(req);
    const handler = table[`${method} ${pathOnly}`] || table[pathOnly];
    const res = handler ? await handler(body, req) : { status: 404, json: { error: `route simulée absente : ${method} ${pathOnly}` } };
    const status = res.status || 200;
    if (res.sse) return new Response(sse(res.sse, res), { status, headers: { 'content-type': 'text/event-stream' } });
    if (res.json !== undefined) return new Response(JSON.stringify(res.json), { status, headers: { 'content-type': 'application/json' } });
    return new Response(res.text || '', { status, headers: { 'content-type': res.type || 'text/plain' } });
  }

  const search = `?project=${project}${query ? `&${query}` : ''}`;
  const location = { pathname: `/${page}`, search, hash: '', href: `http://localhost/${page}${search}`, assign() {}, reload() {} };
  const window = {
    document, location, fetch, console,
    navigator: { platform: 'Win32', userAgent: 'Node harness', clipboard: { writeText: async () => {} }, mediaDevices: undefined },
    localStorage: memoryStorage(), sessionStorage: memoryStorage(),
    history: { replaceState(_, __, url) { const [p, q = ''] = String(url).split('?'); location.pathname = p; location.search = q ? `?${q.split('#')[0]}` : ''; } },
    setTimeout: (fn, ms, ...a) => { const t = setTimeout(() => { timers.delete(t); fn(...a); }, Math.min(ms || 0, 20)); timers.add(t); return t; },
    clearTimeout: t => { clearTimeout(t); timers.delete(t); },
    setInterval: () => 0, clearInterval: () => {},
    requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 0),
    cancelAnimationFrame: () => {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    addEventListener: (type, fn) => document.addEventListener(type, fn),
    removeEventListener: (type, fn) => document.removeEventListener(type, fn),
    dispatchEvent: e => document.dispatchEvent(e),
    URL, URLSearchParams, TextEncoder, TextDecoder, Response, Headers, AbortController, Blob, ReadableStream,
    Image: function Image() { return document.createElement('img'); },
    CustomEvent: function CustomEvent(type, init = {}) { return document.createEvent(type, init); },
    Event: function Event(type, init = {}) { return document.createEvent(type, init); },
    KeyboardEvent: function KeyboardEvent(type, init = {}) { return document.createEvent(type, init); },
    confirm: () => true, alert: () => {}, prompt: () => null,
    PORTAL_CONTEXT: portal || undefined,
    ...globals
  };
  window.window = window;
  window.self = window;
  window.globalThis = window;

  const context = vm.createContext(window);
  for (const src of SCRIPTS) {
    try { vm.runInContext(fs.readFileSync(path.join(ROOT, src), 'utf8'), context, { filename: src }); }
    catch (error) { errors.push(`${src} : ${error.message}`); throw error; }
  }

  const api = window.__archicamAssistant;
  const settle = async (rounds = 6) => { for (let i = 0; i < rounds; i++) await new Promise(r => setTimeout(r, 25)); };

  /** Messages affichés dans la fenêtre : rôle (user / model / error), texte de la bulle, actions proposées. */
  function messages() {
    return document.querySelectorAll('.ai-chat-msg').map(el => ({
      role: ['user', 'model', 'error'].find(r => el.classList.contains(`ai-chat-msg--${r}`)) || 'model',
      text: (el.querySelector('.ai-chat-bubble') || el).textContent.trim(),
      actions: el.querySelectorAll('.ai-chat-agent-btn').map(btn => btn.textContent.trim()),
      el
    }));
  }

  return {
    window, document, api, requests, errors,
    settle,
    /** Ouvre la fenêtre avec un message et attend la fin de la réponse. */
    async ask(prompt) { api.ask(prompt); await settle(); return messages(); },
    messages,
    find: selector => document.querySelector(selector),
    findAll: selector => document.querySelectorAll(selector),
    buttonsByText: re => document.querySelectorAll('button').filter(b => re.test(b.textContent)),
    dispose() { timers.forEach(t => clearTimeout(t)); timers.clear(); }
  };
}

module.exports = { createAssistantHarness, sse };
