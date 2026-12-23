const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const SharePack = require('../js/sharePack');
const { serveStatic } = require('../server/static');

const ROOT = path.resolve(__dirname, '..');

test('WhatsApp pack respecte budgetShared et formate les infos architecturales + ?eco=1', () => {
  const secretProject = {
    meta: { name: 'Résidence Test', subtitle: 'Villa bioclimatique', budgetShared: false },
    walls: [{ level: 0 }, { level: 1 }, { level: 2 }],
    rooms: [
      { id: 'r1', name: 'Séjour', area: 42, habitable: true, level: 0 },
      { id: 'r2', name: 'Suite', area: 28, habitable: true, level: 1 },
      { id: 'r3', name: 'Bureau', area: 18, habitable: true, level: 2 }
    ]
  };
  const hiddenBudgetMsg = SharePack.buildWhatsAppMessage({
    project: secretProject,
    url: 'https://atelier.test/?project=residence-test',
    estimate: { total: 48500000, standingLabel: 'Haut standing' },
    eco: true
  });
  assert.match(hiddenBudgetMsg, /Résidence Test/);
  assert.match(hiddenBudgetMsg, /R\+2/);
  assert.match(hiddenBudgetMsg, /88 m² habitables/);
  assert.match(hiddenBudgetMsg, /3 pièces/);
  assert.match(hiddenBudgetMsg, /\?eco=1/);
  assert.doesNotMatch(hiddenBudgetMsg, /48.*500.*000/);
  assert.doesNotMatch(hiddenBudgetMsg, /FCFA/);

  const sharedProject = {
    ...secretProject,
    meta: { ...secretProject.meta, budgetShared: true }
  };
  const sharedBudgetMsg = SharePack.buildWhatsAppMessage({
    project: sharedProject,
    portalUrl: 'https://atelier.test/portal.html#invite=abc',
    variantName: 'Façade bois',
    ref: 'REF123',
    estimate: { total: 48500000, standingLabel: 'Haut standing' },
    eco: true
  });
  assert.match(sharedBudgetMsg, /48[\s\u00a0\u202f]500[\s\u00a0\u202f]000 FCFA/);
  assert.match(sharedBudgetMsg, /Façade bois \(réf\. REF123\)/);
  assert.ok(sharedBudgetMsg.includes('https://atelier.test/portal.html?eco=1#invite=abc'));

  const waUrl = SharePack.buildWhatsAppUrl(sharedBudgetMsg);
  assert.ok(waUrl.startsWith('https://wa.me/?text='));
});

test('Mode 4G léger : détection query/sessionStorage et manipulation du paramètre ?eco=1', () => {
  assert.equal(SharePack.isEcoModeEnabled({ location: { search: '?project=villa&eco=1' } }), true);
  assert.equal(SharePack.isEcoModeEnabled({ location: { search: '?light=true' } }), true);
  assert.equal(SharePack.isEcoModeEnabled({ location: { search: '?eco=0' } }), false);
  const store = new Map();
  const fakeWin = {
    location: { search: '?project=villa' },
    sessionStorage: {
      getItem: k => store.get(k) || null,
      setItem: (k, v) => store.set(k, v),
      removeItem: k => store.delete(k)
    }
  };
  assert.equal(SharePack.isEcoModeEnabled(fakeWin), false);
  SharePack.setEcoModePreference(true, fakeWin);
  assert.equal(SharePack.isEcoModeEnabled(fakeWin), true);
  SharePack.setEcoModePreference(false, fakeWin);
  assert.equal(SharePack.isEcoModeEnabled(fakeWin), false);
});

test('OpenGraph dynamique : filtre Porte E et ne divulgue jamais un dossier privé sans session', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-og-'));
  try {
    fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(tmp, 'index.html'));
    const projDir = path.join(tmp, 'projects', 'secret-villa');
    fs.mkdirSync(path.join(projDir, 'generated'), { recursive: true });
    fs.writeFileSync(path.join(projDir, 'project.json'), JSON.stringify({
      meta: { name: 'Villa Privée Yaoundé', subtitle: 'Résidence R+1 avec patio', client: 'M. Confidentiel', clientVisible: false, budgetShared: false },
      walls: [{ level: 0 }, { level: 1 }],
      rooms: [{ id: 's1', name: 'Séjour', area: 45, habitable: true, level: 0 }],
      estimate: { total: 65000000 }
    }));
    fs.writeFileSync(path.join(projDir, 'generated', 'manifest.json'), JSON.stringify({
      items: [
        { id: 'photor-bad', kind: 'image', ai: true, file: 'projects/secret-villa/generated/images/bad.jpg', catalog: true, fidelity: { version: 2, verdict: 'unfaithful' } },
        { id: 'cap-1', kind: 'image', ai: false, file: 'projects/secret-villa/generated/images/facade.jpg', catalog: true }
      ]
    }));

    const fetchHtml = (urlPath, opts) => new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        serveStatic(req, res, path.join(tmp, 'index.html'), 'index.html', opts.access, {
          root: tmp,
          portalEnabled: opts.portalEnabled,
          url: new URL(req.url, 'http://localhost')
        });
      });
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        http.get(`http://127.0.0.1:${port}${urlPath}`, { headers: { Host: 'atelier.example' } }, res => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', chunk => { body += chunk; });
          res.on('end', () => server.close(() => resolve({ status: res.statusCode, body })));
        }).on('error', err => server.close(() => reject(err)));
      });
    });

    // Sans session en portail privé : aucune donnée du projet ne fuit
    const blocked = await fetchHtml('/index.html?project=secret-villa', { portalEnabled: true, access: {} });
    assert.equal(blocked.status, 200);
    assert.match(blocked.body, /ArchiCam Studio — Visite privée/);
    assert.doesNotMatch(blocked.body, /Villa Privée Yaoundé/);
    assert.doesNotMatch(blocked.body, /Confidentiel/);
    assert.doesNotMatch(blocked.body, /facade\.jpg/);

    // Avec session (ou mode démo public) : titre, description sans budget ni client, image éligible Porte E uniquement
    const ok = await fetchHtml('/index.html?project=secret-villa', { portalEnabled: true, access: { session: { role: 'guest', project: 'secret-villa' } } });
    assert.equal(ok.status, 200);
    assert.match(ok.body, /og:title" content="Villa Privée Yaoundé — ArchiCam Studio"/);
    assert.match(ok.body, /R\+1 · 45 m² habitables · Résidence R\+1 avec patio/);
    assert.match(ok.body, /og:image" content="http:\/\/atelier\.example\/projects\/secret-villa\/generated\/images\/facade\.jpg"/);
    assert.doesNotMatch(ok.body, /bad\.jpg/);
    assert.doesNotMatch(ok.body, /Confidentiel/);
    assert.doesNotMatch(ok.body, /65000000/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Le dossier temporaire de Windows peut être un nom court (RUNNER~1) : la racine n'est alors pas son
// propre chemin réel. Une jonction reproduit ce cas partout, sans dépendre des noms courts.
test('Racine atteinte par un autre nom : ses fichiers sont servis, un lien placé dedans reste refusé', async () => {
  const real = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-root-')));
  const alias = `${real}-alias`;
  const outside = `${real}-dehors`;
  try {
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    fs.writeFileSync(path.join(real, 'page.txt'), 'bonjour');
    fs.symlinkSync(real, alias, 'junction');
    fs.symlinkSync(outside, path.join(real, 'lien'), 'junction');
    const get = relative => new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => serveStatic(req, res, path.join(alias, relative), relative, {}, { root: alias, url: new URL(req.url, 'http://localhost') }));
      server.listen(0, '127.0.0.1', () => http.get(`http://127.0.0.1:${server.address().port}/`, res => {
        res.resume();
        res.on('end', () => server.close(() => resolve(res.statusCode)));
      }).on('error', err => server.close(() => reject(err))));
    });
    assert.equal(await get('page.txt'), 200);
    assert.equal(await get('lien/secret.txt'), 404);
    if (process.platform === 'win32') assert.equal(await get('PAGE.txt'), 404, 'casse différente refusée');
  } finally {
    for (const link of [alias, path.join(real, 'lien')]) try { fs.unlinkSync(link); } catch { /* lien non créé */ }
    fs.rmSync(real, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('Présence des contrôles WhatsApp / 4G léger dans les pages et liste blanche portail', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const portalHtml = fs.readFileSync(path.join(ROOT, 'portal.html'), 'utf8');
  const accueilHtml = fs.readFileSync(path.join(ROOT, 'accueil.html'), 'utf8');
  const portalJs = fs.readFileSync(path.join(ROOT, 'server/privatePortal.js'), 'utf8');

  assert.match(indexHtml, /id="btn-eco-mode"/);
  assert.match(indexHtml, /id="variant-whatsapp"/);
  assert.match(portalHtml, /id="portal-whatsapp"/);
  assert.match(portalHtml, /id="portal-eco-mode"/);
  assert.match(portalHtml, /js\/sharePack\.js/);
  assert.match(accueilHtml, /id="sheet-share-whatsapp"/);
  assert.match(portalJs, /'js\/sharePack\.js'/);
});
