// Serveur : cache et compression des fichiers, sonde, garde de l'API, limite des appels IA, arrêt propre.
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const { copyTree } = require('./helpers/copyTree.cjs');
const { createRateLimiter, guardApi } = require('../server/requestGuard');
const { createShutdown } = require('../server/lifecycle');
const { cacheControl, acceptedEncoding } = require('../server/static');

const repo = path.join(__dirname, '..');
let root, proc, port;

// http.request plutôt que fetch : fetch décompresse et cache les en-têtes utiles ici.
const request = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: url, method, headers }, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.on('error', reject);
  req.end(body);
});

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-http-'));
  for (const dir of ['server', 'js']) copyTree(path.join(repo, dir), path.join(root, dir));
  for (const file of ['serve.js', 'index.html', 'studio.html']) fs.copyFileSync(path.join(repo, file), path.join(root, file));
  fs.mkdirSync(path.join(root, 'pont-archicad', 'ifc'), { recursive: true });
  fs.writeFileSync(path.join(root, 'pont-archicad', 'ifc', 'maison.ifc'), 'maquette privée');
  fs.mkdirSync(path.join(root, 'projects', 'essai'), { recursive: true });
  fs.writeFileSync(path.join(root, 'projects', 'essai', 'project.json'), JSON.stringify({ meta: { name: 'Essai', client: 'Mme X' }, estimate: { perM2: 1 }, walls: [] }));
  port = await new Promise(resolve => { const s = http.createServer().listen(0, '127.0.0.1', () => { const free = s.address().port; s.close(() => resolve(free)); }); });
  proc = spawn(process.execPath, ['serve.js'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', AI_RATE_LIMIT: '2', LOG_LEVEL: 'info', PRIVATE_PORTAL: '', PORTAL_PASSWORD: '', OPENROUTER_API_KEY: '', GEMINI_API_KEY: '', OPENROUTER_ENV_FILE: '' } });
  proc.lines = '';
  await new Promise((resolve, reject) => {
    proc.once('exit', () => reject(new Error('serveur arrêté')));
    proc.stdout.on('data', chunk => {
      proc.lines += chunk;
      if (proc.lines.includes(`localhost:${port}`)) resolve();
    });
  });
});
after(async () => {
  if (proc && proc.exitCode === null) { const done = new Promise(r => proc.once('exit', r)); proc.kill(); await done; }
  fs.rmSync(root, { recursive: true, force: true });
});

test('ETag : 304 sans corps, puis nouveau contenu dès que le fichier change', async () => {
  const file = path.join(root, 'js', 'motion.js');
  const first = await request('/js/motion.js');
  assert.equal(first.status, 200);
  assert.equal(first.headers['cache-control'], 'no-cache');
  const again = await request('/js/motion.js', { headers: { 'If-None-Match': first.headers.etag } });
  assert.deepEqual([again.status, again.body.length], [304, 0]);
  fs.appendFileSync(file, '\n// modifié');
  const changed = await request('/js/motion.js', { headers: { 'If-None-Match': first.headers.etag, 'Accept-Encoding': 'br' } });
  assert.equal(changed.status, 200);
  assert.match(zlib.brotliDecompressSync(changed.body).toString(), /modifié$/);
});

test('Compression : brotli, gzip ou rien selon le navigateur, contenu identique', async () => {
  const plain = await request('/js/app.js');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.headers.vary, 'Accept-Encoding');
  for (const [accept, name, decode] of [['gzip, deflate, br', 'br', zlib.brotliDecompressSync], ['gzip', 'gzip', zlib.gunzipSync]]) {
    const r = await request('/js/app.js', { headers: { 'Accept-Encoding': accept } });
    assert.equal(r.headers['content-encoding'], name);
    assert.notEqual(r.headers.etag, plain.headers.etag);
    assert.ok(decode(r.body).equals(plain.body));
    assert.ok(r.body.length < plain.body.length / 3, 'au moins trois fois plus léger');
  }
  const head = await request('/js/app.js', { method: 'HEAD', headers: { 'Accept-Encoding': 'br' } });
  assert.equal(head.body.length, 0);
  assert.equal(acceptedEncoding({ headers: { 'accept-encoding': 'br;q=0, gzip;q=0.5' } }), 'gzip');
});

test('Plages d’octets : début, fin, dépassement borné, plage impossible et If-Range périmé', async () => {
  const whole = await request('/js/motion.js');
  const range = (value, extra = {}) => request('/js/motion.js', { headers: { Range: value, 'Accept-Encoding': 'br', ...extra } });
  assert.ok((await range('bytes=0-9')).body.equals(whole.body.subarray(0, 10)));
  assert.ok((await range('bytes=-10')).body.equals(whole.body.subarray(-10)));
  const long = await range(`bytes=5-${whole.body.length + 500}`);
  assert.deepEqual([long.status, long.body.length], [206, whole.body.length - 5]);
  assert.equal((await range(`bytes=${whole.body.length}-`)).status, 416);
  assert.equal((await range('bytes=0-9', { 'If-Range': '"ancien"' })).status, 200);
});

test('Conservation : versionné figé, projets revalidés, portail jamais conservé hors bibliothèques', () => {
  assert.match(cacheControl('assets/vendor/jspdf-4.2.1.umd.min.js', false), /immutable/);
  assert.equal(cacheControl('projects/essai/generated/renders/a.jpg', false), 'no-cache');
  for (const file of ['projects/essai/generated/renders/a.jpg', 'js/app.js', 'assets/models/a.glb']) assert.equal(cacheControl(file, true), 'private, no-store');
  assert.match(cacheControl('assets/fonts/manrope.woff2', true), /^private, max-age/);
});

test('project.json reste filtré et jamais conservé, même compressé', async () => {
  const r = await request('/projects/essai/project.json', { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(r.headers['cache-control'], 'private, no-store');
  const project = JSON.parse(r.body.toString());
  assert.equal(project.estimate, undefined);
  assert.equal(project.meta.client, undefined);
});

test('Le code du serveur reste inaccessible, quelle que soit la casse', async () => {
  for (const url of ['/serve.js', '/server/context.js', '/SERVE.js', '/Server/context.js', '/pont-archicad/ifc/maison.ifc', '/Pont-Archicad/ifc/maison.ifc', '/.env', '/openrouter.key']) {
    assert.equal((await request(url)).status, 404, url);
  }
});

test('Sonde /api/health : état minimal, sans donnée de l’installation', async () => {
  const r = await request('/api/health');
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.body), { status: 'ok' });
});

test('Garde de l’API : une autre origine ne peut pas écrire, un projet mal formé est refusé', async () => {
  const post = headers => request('/api/save-project', { method: 'POST', headers, body: '{}' });
  assert.equal((await post({ Origin: 'https://exemple.test' })).status, 403);
  assert.equal((await post({ Origin: 'null' })).status, 403);
  assert.equal((await post({ 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.notEqual((await post({ Origin: `http://127.0.0.1:${port}` })).status, 403);
  assert.equal((await request('/api/panoramas?project=../secret')).status, 400);
});

test('Limite IA : au-delà du quota, 429 avec délai ; les lectures d’état restent libres', async () => {
  const ask = () => request('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const first = [await ask(), await ask()];
  for (const r of first) assert.notEqual(r.status, 429);
  const refused = await ask();
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers['retry-after']) > 0);
  assert.equal((await request('/api/ai/status')).status, 200);
});

test('Limiteur : clients séparés, fenêtre renouvelée, 0 désactive', () => {
  let now = 0;
  const limit = createRateLimiter({ max: 1, windowMs: 1000, now: () => now });
  assert.equal(limit('a'), 0);
  assert.equal(limit('a'), 1);
  assert.equal(limit('b'), 0);
  now = 1000;
  assert.equal(limit('a'), 0);
  const off = createRateLimiter({ max: 0 });
  for (let i = 0; i < 50; i++) assert.equal(off('a'), 0);
  // Portail : deux invités derrière le même relais ne partagent pas leur quota.
  const keys = [];
  const call = inviteId => guardApi({ req: { url: '/x', method: 'POST', headers: {}, socket: { remoteAddress: '10.0.0.1' } }, res: {},
    url: new URL('http://x/'), urlPath: '/api/ai/assistant', access: { session: { role: 'read', inviteId } } }, key => { keys.push(key); return 0; });
  call('i1'); call('i2');
  assert.deepEqual(keys, ['session:i1', 'session:i2']);
});

test('Journal : une ligne JSON par requête, sans les paramètres de l’URL', async () => {
  await request('/api/projects?secret=abc');
  await new Promise(r => setTimeout(r, 100));
  const entry = proc.lines.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)).findLast(l => l.path === '/api/projects');
  assert.deepEqual([entry.event, entry.method, entry.status], ['request', 'GET', 200]);
  assert.doesNotMatch(proc.lines, /secret=abc/);
});

test('Arrêt propre : la réponse en cours se termine avant la sortie', async () => {
  const server = http.createServer((req, res) => { setTimeout(() => res.end('fini'), 150); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const exited = new Promise(resolve => {
    const pending = fetch(`http://127.0.0.1:${server.address().port}/`).then(r => r.text());
    server.once('request', () => createShutdown(server, { exit: async code => resolve([code, await pending]) })('SIGTERM'));
  });
  assert.deepEqual(await exited, [0, 'fini']);
});

test('Un projet dont l’estimation a été réglée s’enregistre (réglages BA/HA compris)', async () => {
  const project = JSON.parse(fs.readFileSync(path.join(repo, 'projects', 'test-l', 'project.json'), 'utf8'));
  project.estimate = require('../js/costEstimate.js').settings({ city: 'kribi', standing: 'haut' });
  assert.ok(project.estimate.structure, 'le réglage qui était refusé est bien présent');
  const send = p => request('/api/save-project', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: 'essai-estimation', project: p }) });
  const saved = await send(project);
  assert.equal(saved.status, 200, saved.body.toString());
  const file = path.join(root, 'projects', 'essai-estimation', 'project.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).estimate.structure, project.estimate.structure);
  const [key] = Object.keys(project.estimate.structure);
  assert.equal((await send({ ...project, estimate: { ...project.estimate, structure: { [key]: '=1+1' } } })).status, 422);
});
