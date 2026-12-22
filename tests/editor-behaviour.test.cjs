// Comportement de l'éditeur de plan, piloté comme un utilisateur (souris, clavier) sur le vrai js/editor.js.
// Filet de sécurité avant de découper editor.js : ces tests doivent rester verts à chaque extraction.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, openEditor, demoProject } = require('./helpers/editorHarness.cjs');

const STAMP = '2026-12-01T00:00:00.000Z';
// Les objets créés dans le bac à sable viennent d'un autre contexte : copie JSON avant de comparer.
const plain = value => JSON.parse(JSON.stringify(value));
const lastWall = ed => plain(ed.walls().at(-1));

test('Tracé de murs à la souris : aimantation, orthogonalité, fin par Échap', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  const before = ed.walls().length;
  ed.api.setTool('wall-ext');
  ed.click(20.02, 20.01);
  ed.click(24.03, 20.3); // 30 cm d'écart vertical : le mur est redressé à l'horizontale
  ed.click(24.03, 23.98);
  ed.key('Escape');
  assert.equal(ed.walls().length, before + 2, 'deux murs pour trois clics');
  const [a, b] = plain(ed.walls().slice(-2));
  assert.deepEqual([a.from, a.to], [[20, 20], [24.05, 20]], 'grille de 5 cm et horizontale');
  assert.deepEqual([b.from, b.to], [[24.05, 20], [24.05, 24]], 'le mur suivant part de la fin du précédent');
  assert.equal(a.type, 'ext');
  assert.equal(ed.api.S.draft, null, 'Échap termine le tracé');
});

test('Aimantation sur l’extrémité d’un mur existant', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  const anchor = plain(ed.api.S.p.walls[0].from);
  ed.api.setTool('wall-int');
  ed.click(anchor[0] + 0.06, anchor[1] - 0.05);
  ed.click(anchor[0] + 0.06, anchor[1] + 3);
  ed.key('Escape');
  assert.deepEqual(lastWall(ed).from, anchor, 'le nouveau mur se raccorde exactement à l’extrémité existante');
  assert.equal(lastWall(ed).type, 'int');
});

test('Longueur saisie au clavier pendant le tracé', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  ed.api.setTool('wall-ext');
  ed.click(30, 30);
  for (const k of ['4', ',', '5']) ed.key('Digit', { key: k });
  ed.key('Enter');
  ed.key('Escape');
  assert.deepEqual([lastWall(ed).from, lastWall(ed).to], [[30, 30], [34.5, 30]], '« 4,5 » puis Entrée trace 4,50 m');
});

test('Annuler / rétablir au clavier', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  const before = ed.walls().length;
  ed.api.setTool('wall-ext');
  ed.click(20, 20); ed.click(24, 20); ed.key('Escape');
  assert.equal(ed.walls().length, before + 1);
  ed.key('KeyZ', { ctrlKey: true });
  assert.equal(ed.walls().length, before, 'Ctrl+Z');
  ed.key('KeyZ', { ctrlKey: true, shiftKey: true });
  assert.equal(ed.walls().length, before + 1, 'Ctrl+Maj+Z');
  ed.key('KeyZ', { ctrlKey: true });
  ed.key('KeyY', { ctrlKey: true });
  assert.equal(ed.walls().length, before + 1, 'Ctrl+Y');
});

test('Porte posée sur un mur', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  const wall = ed.api.S.p.walls[0];
  const count = wall.openings.length;
  const mid = [(wall.from[0] + wall.to[0]) / 2, (wall.from[1] + wall.to[1]) / 2];
  ed.api.setTool('door');
  ed.click(mid[0], mid[1]);
  assert.equal(wall.openings.length, count + 1, 'une ouverture de plus sur ce mur');
  const door = wall.openings.at(-1);
  assert.equal(door.type, 'door');
  assert.ok(door.at > 0 && door.at < ed.api.wallLen(wall), 'positionnée le long du mur');
  assert.ok(door.w > 0 && door.h > 0);
});

test('Sélection puis suppression d’un mur, et annulation', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  ed.api.setTool('wall-ext');
  ed.click(30, 30); ed.click(34, 30); ed.key('Escape');
  const before = ed.walls().length;
  ed.api.setTool('select');
  ed.click(32, 30);
  assert.equal(ed.api.S.sel?.kind, 'wall');
  ed.key('Delete');
  assert.equal(ed.walls().length, before - 1);
  ed.key('KeyZ', { ctrlKey: true });
  assert.equal(ed.walls().length, before, 'la suppression s’annule');
});

test('Niveaux : chaque étage s’édite seul, l’export les réunit', () => {
  const project = demoProject('residence-verandas');
  const ed = openEditor(project, { realHouseAuto: true });
  const total = project.walls.length;
  const perLevel = level => project.walls.filter(w => (w.level || 0) === level).length;
  assert.equal(ed.api.S.activeLevel, 0);
  assert.equal(ed.api.S.p.walls.length, perLevel(0));
  ed.api.switchLevel(1);
  assert.equal(ed.api.S.activeLevel, 1);
  assert.equal(ed.api.S.p.walls.length, perLevel(1));
  assert.ok(ed.api.S.p.walls.every(w => w.level === 1));
  assert.equal(ed.walls().length, total);
  const out = ed.api.toProjectJson(STAMP);
  assert.equal(out.walls.length, total);
  assert.deepEqual(plain(out.levels.map(l => l.id)), project.levels.map(l => l.id));
});

test('Undo/Redo reste disponible après changement d’étage et restaure R+1/R+2 ensemble', () => {
  const ed = openEditor(demoProject('residence-verandas'), { realHouseAuto: true });
  ed.api.switchLevel(1);
  const beforeR1 = ed.api.S.p.walls.length;
  ed.api.commit();
  ed.api.S.p.walls.push({ from: [40, 40], to: [44, 40], thick: 0.15, type: 'int', level: 1, openings: [] });
  ed.api.S.dirty = true;
  assert.equal(ed.api.S.p.walls.length, beforeR1 + 1);
  ed.api.switchLevel(2);
  assert.ok(ed.api.S.undo.length > 0, 'le changement d’étage ne vide plus l’historique multiniveau');

  ed.key('KeyZ', { ctrlKey: true });
  assert.equal(ed.api.S.activeLevel, 1, 'Undo restaure aussi l’étage actif de l’instantané');
  assert.equal(ed.api.S.p.walls.length, beforeR1, 'Undo retire la modification faite au R+1');
  assert.equal(ed.api.allLevelItems('walls').filter(wall => wall.level === 2).length,
    demoProject('residence-verandas').walls.filter(wall => wall.level === 2).length, 'le R+2 reste intact');

  ed.key('KeyZ', { ctrlKey: true, shiftKey: true });
  assert.equal(ed.api.S.activeLevel, 2, 'Redo restitue l’étage actif courant');
  assert.equal(ed.api.allLevelItems('walls').filter(wall => wall.level === 1).length, beforeR1 + 1, 'Redo restitue le mur R+1');
  assert.equal(ed.api.allLevelItems('walls').filter(wall => wall.level === 2).length,
    demoProject('residence-verandas').walls.filter(wall => wall.level === 2).length, 'Redo conserve aussi le R+2');
});

test('Export : aller-retour stable sur chaque projet de démonstration', () => {
  const projects = path.join(ROOT, 'projects');
  const slugs = fs.readdirSync(projects).filter(slug => fs.existsSync(path.join(projects, slug, 'project.json')));
  assert.ok(slugs.length >= 3);
  for (const slug of slugs) {
    const ed = openEditor(demoProject(slug), { realHouseAuto: true });
    const first = plain(ed.api.toProjectJson(STAMP));
    ed.api.loadProject(plain(first), { keepExtras: true });
    const second = plain(ed.api.toProjectJson(STAMP));
    assert.deepEqual(second, first, `${slug} : le second export est identique au premier`);
    assert.equal(first.walls.length, demoProject(slug).walls.length, `${slug} : aucun mur perdu`);
    assert.equal(first.rooms.length, demoProject(slug).rooms.length, `${slug} : aucune pièce perdue`);
    // Hauteur des meubles : un enregistrement ne la modifie pas (elle montait d'1 cm à chaque fois).
    const original = demoProject(slug).furniture || [];
    // L'export regroupe le mobilier par niveau : on retrouve chaque meuble par nom, niveau et position.
    const key = item => [item.name, item.level || 0, item.x, item.z].join('|');
    const exported = new Map(first.furniture.map(item => [key(item), item]));
    original.forEach(item => {
      if (item.y === undefined || item.y < item.h / 2) return; // posé plus bas que le sol : ramené au sol, cas à part
      const y = exported.get(key(item))?.y;
      // L'export écrit au centimètre : seul cet arrondi est admis (± 5 mm), jamais une dérive.
      assert.ok(Math.abs(y - item.y) <= 0.005 + 1e-9, `${slug} : hauteur du meuble « ${item.name} » conservée (${item.y} → ${y})`);
    });
  }
});

test('Diagnostic : circulation reliée, puis pièces isolées quand les portes disparaissent', () => {
  const panel = project => {
    const ed = openEditor(project, { realHouseAuto: true });
    ed.api.setPanelTab('project');
    return ed.byId.get('ed-props').innerHTML;
  };
  const ok = panel(demoProject('villa-serena'));
  assert.match(ok, /Diagnostic du projet/);
  assert.match(ok, /Aucune anomalie déterministe de liaison des pièces détectée/);

  const closed = demoProject('villa-serena');
  closed.walls.forEach(w => { w.openings = (w.openings || []).filter(o => o.type === 'window'); });
  const ko = panel(closed);
  assert.match(ko, /Pièces non reliées à l’entrée<\/strong> : [^.]*SÉJOUR/);
  assert.doesNotMatch(ko, /✓ Circulation/);

  // Sans la pièce « Dégagement », ses portes ouvrent sur un couloir non dessiné : signalé, avec l'ajout en un clic.
  const noCorridor = demoProject('villa-serena');
  noCorridor.rooms = noCorridor.rooms.filter(room => room.id !== 'vestibule');
  const corridor = panel(noCorridor);
  assert.match(corridor, /Couloir non dessiné \(RDC, ≈ 2,32 m²\)/);
  assert.match(corridor, /data-add-void="0">Ajouter la pièce « Dégagement »/);
});

test('Caméras du parcours : ajout d’un point de vue au clic, annulable', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  const count = ed.api.S.p.tourWaypoints.length;
  ed.api.setTool('camera');
  ed.click(25, 25);
  const waypoints = ed.api.S.p.tourWaypoints;
  assert.equal(waypoints.length, count + 1);
  assert.ok(waypoints.some(wp => Math.abs(wp.pos[0] - 25) < 0.01 && Math.abs(wp.pos[2] - 25) < 0.01), 'un point de vue à l’endroit cliqué');
  ed.key('KeyZ', { ctrlKey: true });
  assert.equal(ed.api.S.p.tourWaypoints.length, count);
});

test('Enregistrement (Ctrl+S) : envoi au serveur, état « enregistré », puis refus de session signalé', async () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  const requests = [];
  let reply = { status: 200, body: { ok: true, slug: 'villa-serena' } };
  ed.sandbox.fetch = async (url, options = {}) => {
    requests.push({ url, options });
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
  };
  const state = ed.byId.get('ed-save-state');
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  ed.api.setTool('wall-ext');
  ed.click(30, 30); ed.click(34, 30); ed.key('Escape');
  ed.key('KeyS', { ctrlKey: true });
  await settle(); await settle();
  const saveCall = requests.find(r => r.url === 'api/save-project');
  assert.ok(saveCall, 'POST api/save-project');
  const sent = JSON.parse(saveCall.options.body);
  assert.equal(sent.slug, 'villa-serena');
  assert.equal(sent.project.walls.length, demoProject('villa-serena').walls.length + 1, 'le mur ajouté est envoyé');
  assert.equal(state.dataset.state, 'saved');
  assert.equal(ed.api.S.dirty, false);

  reply = { status: 403, body: { error: 'refusé' } };
  ed.click(30, 32); // sélection vide : rien ne change, on force simplement un nouvel envoi
  ed.key('KeyS', { ctrlKey: true });
  await settle(); await settle();
  assert.equal(state.dataset.state, 'error');
  assert.match(state.textContent, /Session non autorisée/);
  assert.equal(ed.api.S.dirty, true, 'un échec garde le projet marqué modifié');
});

test('Brouillon automatique : programmé après une modification, effacé par l’enregistrement officiel', async () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  const requests = [];
  const stored = new Map();
  ed.sandbox.fetch = async (url, options = {}) => {
    requests.push({ url, method: options.method || 'GET', body: options.body });
    return { ok: true, status: 200, json: async () => ({ ok: true, slug: 'villa-serena' }) };
  };
  ed.sandbox.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k) };
  const timers = [];
  ed.sandbox.setTimeout = (fn, delay) => { timers.push({ fn, delay }); return timers.length; };
  ed.sandbox.clearTimeout = () => {};
  const settle = () => new Promise(resolve => setImmediate(resolve));

  ed.api.setTool('wall-ext');
  ed.click(30, 30); ed.click(34, 30); ed.key('Escape');
  const draftTimer = timers.filter(t => t.delay === 4000).at(-1);
  assert.ok(draftTimer, 'brouillon programmé à 4 s');
  draftTimer.fn();
  await settle(); await settle();
  const post = requests.find(r => r.url === 'api/projects/villa-serena/draft' && r.method === 'POST');
  assert.ok(post, 'brouillon envoyé au serveur');
  assert.equal(JSON.parse(post.body).project.walls.length, demoProject('villa-serena').walls.length + 1);
  assert.ok(stored.has('archicam_draft_villa-serena'), 'copie locale');

  ed.key('KeyS', { ctrlKey: true });
  await settle(); await settle(); await settle();
  assert.ok(requests.some(r => r.url === 'api/projects/villa-serena/draft' && r.method === 'DELETE'), 'brouillon serveur effacé');
  assert.ok(!stored.has('archicam_draft_villa-serena'), 'copie locale effacée');
});
