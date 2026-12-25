// Pont Archicad : route du serveur avec un faux pont (aucun Archicad requis), garde-fous et lecture des bilans.
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { copyTree } = require('./helpers/copyTree.cjs');
const { readSending, readControl, readSheets, readDrawing } = require('../server/routes/archicad');

const repo = path.join(__dirname, '..');
let root, bridge, proc, port;
const freePort = () => new Promise(resolve => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
const setState = state => fs.writeFileSync(path.join(bridge, 'etat.json'), JSON.stringify(state));
const calls = () => (fs.existsSync(path.join(bridge, 'appels.txt')) ? fs.readFileSync(path.join(bridge, 'appels.txt'), 'utf8').trim().split('\n') : []);
const ready = { connecte: true, fichier: 'Chantier', elementsDuPont: 5, projets: ['essai'], cabinets: [{ slug: 'archicam', nom: 'ArchiCam' }], envoi: null };
async function call(slug, payload, headers = {}) {
  const r = await fetch(`http://127.0.0.1:${port}/api/projects/${slug}/archicad`, payload
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload) } : {});
  return { status: r.status, body: await r.json() };
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-pont-'));
  bridge = path.join(root, 'pont');
  for (const dir of ['server', 'js']) copyTree(path.join(repo, dir), path.join(root, 'app', dir));
  fs.copyFileSync(path.join(repo, 'serve.js'), path.join(root, 'app', 'serve.js'));
  for (const slug of ['essai', 'autre']) {
    fs.mkdirSync(path.join(root, 'app', 'projects', slug), { recursive: true });
    fs.writeFileSync(path.join(root, 'app', 'projects', slug, 'project.json'), JSON.stringify({ meta: { name: slug }, walls: [] }));
  }
  for (const dir of ['tools', 'livraison/controle', 'ifc']) fs.mkdirSync(path.join(bridge, dir), { recursive: true });
  const tool = (name, code) => fs.writeFileSync(path.join(bridge, 'tools', name),
    `const fs = require('fs'), path = require('path'), at = f => path.join(__dirname, '..', f);\n${code}`);
  tool('suivi.cjs', "console.log(fs.readFileSync(at('etat.json'), 'utf8'));");
  tool('archicam-to-archicad.cjs', `fs.appendFileSync(at('appels.txt'), process.argv.slice(2).join(' ') + '\\n');
setTimeout(() => { console.log('  [OK] Murs créés      : 3 / 3\\n  [ÉCHEC] Portes percées  : 1 / 2\\n          -> mur trop court'); process.exitCode = 1; }, 400);`);
  tool('archicad-vers-ia.cjs', `fs.writeFileSync(at('livraison/controle/essai.json'), JSON.stringify({ elements_controles: 5, pieces_sans_acces: [{ nom: 'Bureau' }] }));
fs.writeFileSync(at('ifc/essai.liens.json'), JSON.stringify({ metre: [{ article: 'MACONNERIE_AGGLO15', unite: 'm2', quantite: 12.5, elements: 3 }] }));`);
  tool('dossier-architecture.cjs', `fs.appendFileSync(at('dossiers.txt'), process.argv.slice(2).join(' ') + '\\n');
fs.mkdirSync(at('livraison/dossiers/essai'), { recursive: true }); fs.writeFileSync(at('livraison/dossiers/essai/essai-dossier-architecture.pdf'), '%PDF-essai');
console.log('  [OK] Feuilles A3     : 3 (1/100 pour les plans)\\n  [OK] PDF             : x.pdf');`);
  tool('de-zero.cjs', `fs.appendFileSync(at('dessins.txt'), process.argv.slice(2).join(' ') + '\\n');
const say = (t, ms) => new Promise(r => { console.log(t); setTimeout(r, ms); });
(async () => {
  await say('\\n== Ancien dossier de plans (essai)\\n== Maquette dans Archicad\\n  [OK] Murs créés      : 3 / 3', 700);
  if (fs.existsSync(at('panne.txt'))) { console.error('[ERREUR] Stylo manquant.'); process.exitCode = 1; return; }
  await say('\\n== Meubles, escalier et sols\\n  [OK] Meubles         : 6/7\\n  [ATTENTION] Lit : refusé', 50);
  await say('\\n== Plans, coupes, façades et PDF\\n  [OK] Feuilles A3     : 4 (1/100)\\n  [OK] PDF             : C:/x/essai-dossier-architecture.pdf', 50);
  fs.mkdirSync(at('livraison/dossiers/essai'), { recursive: true }); fs.writeFileSync(at('livraison/dossiers/essai/essai-presentation.pdf'), '%PDF-planches');
  await say('\\n== Planches de présentation\\n  [OK] PDF             : C:/x/essai-presentation.pdf', 0);
})();`);
  setState(ready);
  port = await freePort();
  proc = spawn(process.execPath, ['serve.js'], { cwd: path.join(root, 'app'), stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', PRIVATE_PORTAL: '', PORTAL_PASSWORD: '', OPENROUTER_API_KEY: '', GEMINI_API_KEY: '', OPENROUTER_ENV_FILE: '', ARCHICAM_PONT_ARCHICAD: bridge } });
  await new Promise((resolve, reject) => {
    let out = '';
    proc.once('exit', () => reject(new Error('serveur arrêté')));
    proc.stdout.on('data', chunk => { out += chunk; if (out.includes(`localhost:${port}`)) resolve(); });
  });
});
after(async () => {
  if (proc && proc.exitCode === null) { const done = new Promise(r => proc.once('exit', r)); proc.kill(); await done; }
  fs.rmSync(root, { recursive: true, force: true });
});

test('Envoi : refusé si la destination confirmée n’est plus celle ouverte, sans toucher à Archicad', async () => {
  for (const wrong of [{}, { fichier: 'Autre', elementsDuPont: 5 }, { fichier: 'Chantier', elementsDuPont: 4 }]) {
    assert.equal((await call('essai', { action: 'envoyer', ...wrong })).status, 409);
  }
  assert.equal((await call('essai', { action: 'envoyer', fichier: 'Chantier', elementsDuPont: 5, cabinet: '../x' })).status, 422);
  assert.equal((await call('--clean', { action: 'envoyer', fichier: 'Chantier', elementsDuPont: 5 })).status, 400);
  assert.equal((await call('essai', { action: 'envoyer', fichier: 'Chantier', elementsDuPont: 5 }, { Origin: 'http://ailleurs.test' })).status, 403);
  assert.deepEqual(calls(), []);
});

test('Envoi : une seule action à la fois, et chaque refus d’Archicad est rapporté', async () => {
  const order = { action: 'envoyer', fichier: 'Chantier', elementsDuPont: 5 };
  const both = await Promise.all([call('essai', order), call('essai', order)]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  const { body } = both.find(r => r.status === 200);
  assert.equal(body.refuses, 1);
  assert.deepEqual(body.etapes[1], { nom: 'Portes percées', crees: 1, prevus: 2, raisons: ['mur trop court'] });
  assert.equal(calls().length, 1);
  assert.match(calls()[0], /^essai --clean --cabinet archicam --port \d+$/);
});

test('Contrôle : refusé pour un autre projet, sinon constats et quantités en clair', async () => {
  const other = await call('autre', { action: 'controler' });
  assert.equal(other.status, 409);
  assert.match(other.body.error, /« essai »/);
  const { status, body } = await call('essai', { action: 'controler' });
  assert.equal(status, 200);
  assert.deepEqual(body.constats, [{ texte: 'Pièce sans porte ni passage : Bureau.', murs: [], fois: 1 }]);
  assert.deepEqual(body.metre, [{ nom: 'Murs en agglos de 15', unite: 'm²', quantite: 12.5, elements: 3 }]);
});

test('Dossier de plans : refusé sans la bonne maquette ni confirmation, sinon feuilles et PDF', async () => {
  const pdf = slug => fetch(`http://127.0.0.1:${port}/api/projects/${slug}/archicad/dossier.pdf`);
  const order = { action: 'dossier', fichier: 'Chantier', dossier: false };
  assert.equal((await pdf('essai')).status, 404);
  assert.equal((await call('autre', order)).status, 409);
  for (const wrong of [{ fichier: 'Autre' }, { dossier: true }, { dossier: undefined }]) assert.equal((await call('essai', { ...order, ...wrong })).status, 409);
  setState({ ...ready, envoi: { cabinet: 'archicam', planModifie: true } });
  assert.match((await call('essai', order)).body.error, /a changé depuis/);
  setState(ready);
  assert.equal(fs.existsSync(path.join(bridge, 'dossiers.txt')), false);
  const { status, body } = await call('essai', order);
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, feuilles: 3, echelles: '1/100 pour les plans', pdf: true, alertes: [] });
  assert.match(fs.readFileSync(path.join(bridge, 'dossiers.txt'), 'utf8'), /^essai --cabinet archicam --port \d+\n$/);
  const file = await pdf('essai');
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.equal(await file.text(), '%PDF-essai');
  assert.equal(readSheets(['[OK] Feuilles A3 : 3', '[ATTENTION] Pas de PDF.']).pdf, false);
});

test('Dessin complet : confirmé, suivi étape par étape, seul dans Archicad, puis bilan et deux PDF', async () => {
  const styled = { ...ready, aRemplacer: ['essai'], styles: [{ slug: 'mon-cabinet', nom: 'Mon cabinet' }] };
  setState(styled);
  const url = part => `http://127.0.0.1:${port}/api/projects/essai/archicad/${part}`, progress = async () => (await fetch(url('avancement'))).json();
  const finished = async () => { for (;;) { const p = await progress(); if (!p.enCours) return p; await new Promise(r => { setTimeout(r, 60); }); } };
  const order = { action: 'dessiner', fichier: 'Chantier', elementsDuPont: 5, aRemplacer: ['essai'], style: 'mon-cabinet' }, log = path.join(bridge, 'dessins.txt');
  assert.equal((await progress()).enCours, false);
  for (const wrong of [{ fichier: 'Autre' }, { elementsDuPont: 4 }, { aRemplacer: [] }, { aRemplacer: undefined }]) assert.equal((await call('essai', { ...order, ...wrong })).status, 409);
  assert.equal((await call('essai', { ...order, style: '../x' })).status, 422);
  setState({ ...styled, bibliotheque: false });
  assert.match((await call('essai', order)).body.error, /bibliothèque d’objets/);
  assert.match((await call('essai')).body.empeche, /nouveau projet Archicad/);
  setState({ ...styled, bibliotheque: true });
  assert.equal(fs.existsSync(log), false, 'rien n’est lancé sans confirmation exacte');

  const started = await call('essai', order);
  assert.equal(started.status, 202);
  assert.equal(started.body.enCours, true);
  assert.equal((await call('essai', { action: 'envoyer', fichier: 'Chantier', elementsDuPont: 5 })).status, 409, 'Archicad reste réservé au dessin');
  let seen = 0; for (let i = 0; i < 40 && !seen; i++) { seen = (await progress()).etape; if (!seen) await new Promise(r => { setTimeout(r, 30); }); }
  assert.equal(seen, 1, 'le retrait des anciennes feuilles ne compte pas comme une étape');
  const done = await finished();
  assert.equal(done.etape, 4);
  assert.deepEqual([done.resultat.refuses, done.resultat.feuilles, done.resultat.dossier, done.resultat.presentation], [1, 4, true, true]);
  assert.match(fs.readFileSync(log, 'utf8'), /^essai --cabinet archicam --style mon-cabinet --port \d+\n$/);
  assert.equal(await (await fetch(url('presentation.pdf'))).text(), '%PDF-planches');

  fs.writeFileSync(path.join(bridge, 'panne.txt'), '');
  assert.equal((await call('essai', { ...order, style: '' })).status, 202);
  assert.equal((await finished()).erreur, 'Le dessin s’est arrêté à l’étape « Maquette » : Stylo manquant.');
  assert.equal((await call('essai')).status, 200, 'Archicad est de nouveau libre après une panne');
  assert.equal(readDrawing([]).dossier, false);
  setState(ready);
});

test('Archicad fermé ou occupé : message utile, aucune action lancée', async () => {
  const count = calls().length;
  for (const [raison, message] of [['ferme', /Ouvrez Archicad/], ['occupe', /occupé/]]) {
    setState({ connecte: false, raison, cabinets: [], envoi: null });
    assert.match((await call('essai')).body.message, message);
    const sent = await call('essai', { action: 'envoyer', fichier: '', elementsDuPont: 0 });
    assert.equal(sent.status, 503);
    assert.match(sent.body.error, message);
  }
  assert.equal(calls().length, count);
  setState(ready);
});

test('Lecture des bilans : murs retrouvés sur le plan, constats identiques regroupés, avertissements gardés', () => {
  const wall = n => ({ classe: 'IfcWall', nom: 'SW', origine: `essai/murs/${n}` });
  const pipe = { classe: 'IfcPipeSegment', nom: 'T1', libelle: 'Évacuation' };
  const r = readControl({ elements_controles: 9, chevauchements: [{ garder: wall(4), a_reduire: wall(16), volume_m3: 0.077 }], articles_proposes: [pipe, pipe],
    articles_a_choisir: [{ classe: 'IfcDoor', classe_ontologie: 'ac:PorteExterieure' }] }, {}, ['[ATTENTION] Plusieurs projets.']);
  assert.deepEqual(r.constats[0], { texte: 'Deux murs se recouvrent : 0,077 m³ comptés deux fois.', murs: [4, 16], fois: 1 });
  assert.equal(r.constats[1].fois, 2);
  assert.deepEqual(r.sansArticle, [{ nom: 'Porte extérieure', nombre: 1 }]);
  assert.deepEqual(r.alertes, ['Plusieurs projets.']);
  assert.deepEqual(readSending(['ATTENTION            : étages conservés']).alertes, ['étages conservés']);
});
