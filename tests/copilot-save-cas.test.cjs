// Compare-et-swap de baseRevision côté serveur pour l’application hors éditeur.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { copyServerModules } = require('./helpers/copyTree.cjs');
const AssistantActions = require('../js/assistantActions.js');

const SOURCE = path.resolve(__dirname, '..');

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startSandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-copilot-cas-'));
  copyServerModules(SOURCE, root);
  fs.copyFileSync(path.join(SOURCE, 'serve.js'), path.join(root, 'serve.js'));
  const project = {
    meta: { name: 'Maison CAS', slug: 'maison-cas', revision: 'A', updated: '2026-12-01T00:00:00Z' },
    config: { wallHeight: 2.8, floorHeight: 3 },
    walls: [{ from: [0, 0], to: [5, 0], level: 0, openings: [] }],
    rooms: [{ id: 'salon', name: 'Séjour', level: 0, bounds: { xMin: 0, xMax: 5, zMin: 0, zMax: 5 } }],
    furniture: [], columns: [], canopies: [], stairwells: []
  };
  const projectDir = path.join(root, 'projects', 'maison-cas');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'project.json'), JSON.stringify(project));
  const port = await freePort();
  const proc = spawn(process.execPath, ['serve.js'], {
    cwd: root,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), PRIVATE_PORTAL: '', PORTAL_PASSWORD: '', PORTAL_INSECURE_LOCAL: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  proc.stdout.on('data', chunk => { log += chunk.toString(); });
  proc.stderr.on('data', chunk => { log += chunk.toString(); });
  const origin = `http://127.0.0.1:${port}`;
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`serve.js non démarré: ${log}`)), 15000);
      const check = async () => {
        if (proc.exitCode !== null) { clearTimeout(timer); reject(new Error(`serve.js arrêté: ${log}`)); return; }
        try { const response = await fetch(`${origin}/api/ai/status`); if (response.ok) { clearTimeout(timer); resolve(); return; } } catch {}
        setTimeout(check, 50);
      };
      check();
    });
  } catch (error) {
    proc.kill(); fs.rmSync(root, { recursive: true, force: true }); throw error;
  }
  t.after(async () => {
    if (proc.exitCode === null) { proc.kill(); await new Promise(resolve => proc.once('exit', resolve)); }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return { origin, root, project };
}

async function save(origin, body) {
  return fetch(`${origin}/api/save-project`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test('save-project refuse une baseRevision périmée sans écrire, puis accepte la révision courante', async t => {
  const { origin, root, project } = await startSandbox(t);
  const file = path.join(root, 'projects', 'maison-cas', 'project.json');
  const staleBaseRevision = await AssistantActions.computeBaseRevision(project);
  const changed = structuredClone(project);
  changed.meta.revision = 'B';
  fs.writeFileSync(file, JSON.stringify(changed));

  const candidate = structuredClone(changed);
  candidate.meta.name = 'Ne doit pas écraser';
  const staleResponse = await save(origin, { slug: 'maison-cas', project: candidate, expectedBaseRevision: staleBaseRevision });
  assert.equal(staleResponse.status, 409);
  const staleBody = await staleResponse.json();
  assert.match(staleBody.message, /proposal\.stale/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), changed, 'aucune écriture ne survient avec un jeton périmé');

  const currentRevision = await AssistantActions.computeBaseRevision(changed);
  const success = await save(origin, { slug: 'maison-cas', project: candidate, expectedBaseRevision: currentRevision });
  assert.equal(success.status, 200);
  assert.equal((await success.json()).ok, true);
  const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(persisted.meta.name, 'Ne doit pas écraser');
});
