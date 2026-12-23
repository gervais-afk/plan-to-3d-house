// Clip vidéo IA (server/routes/aiVideo.js) : un double clic ne déclenche qu'un envoi payant. Réseau simulé, bac à sable.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { copyServerModules } = require('./helpers/copyTree.cjs');

test('double clic sur un clip IA : un seul appel facturé, relance possible après un échec', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-clip-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  copyServerModules(path.join(__dirname, '..'), root);
  const images = path.join(root, 'projects', 'demo', 'generated', 'images');
  fs.mkdirSync(images, { recursive: true });
  fs.writeFileSync(path.join(root, 'projects', 'demo', 'project.json'), '{"meta":{"name":"Démo"}}');
  fs.writeFileSync(path.join(images, 'facade.jpg'), 'x');

  const savedFetch = globalThis.fetch, savedKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'cle-de-test';
  t.after(() => { globalThis.fetch = savedFetch; if (savedKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = savedKey; });
  let sent = 0, ok = false;
  globalThis.fetch = async () => {
    sent++;
    await new Promise(r => setTimeout(r, 20));
    return { ok, status: ok ? 200 : 500, json: async () => ok ? { id: 'job1', polling_url: 'https://openrouter.ai/x' } : { error: 'panne' } };
  };
  const { submitVideo } = require(path.join(root, 'server', 'routes', 'aiVideo.js'));
  const submit = async () => {
    const res = { status: 0, writeHead(status) { this.status = status; }, end(text) { this.text = text; } };
    await submitVideo({}, res, { project: 'demo', clipId: 'anim-arrivee' });
    return res.status;
  };
  assert.deepEqual((await Promise.all([submit(), submit()])).sort(), [409, 500]);
  assert.equal(sent, 1);
  ok = true;
  assert.deepEqual((await Promise.all([submit(), submit()])).sort(), [202, 409]);
  assert.equal(sent, 2);
});
