// Graphe du plan (js/planGraph.js) : contrôle avant métré et réponses de l'assistant lues dans le plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createAssistantHarness } = require('./helpers/assistantHarness.cjs');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ctx = { console, document: { addEventListener() {} }, addEventListener() {}, location: { search: '' }, URLSearchParams, localStorage: { getItem() {}, setItem() {} } };
ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
for (const file of ['levelHeights', 'houseDataCore', 'data', 'projectLoader', 'quantityLots', 'costEstimate', 'furniture2d', 'doorGeometry', 'architectCopilot', 'planGraph']) {
  vm.runInContext(read(`js/${file}.js`), ctx, { filename: file });
}
const G = ctx.PlanGraph;
const villa = () => JSON.parse(read('projects/villa-serena/project.json'));

const wall = (from, to, openings = [], level = 0) => ({ from, to, thick: 0.2, type: 'ext', level, openings });
const room = (id, name, xMin, xMax, zMin, zMax, level = 0) => ({ id, name, level, habitable: true, bounds: { xMin, xMax, zMin, zMax } });
const door = at => ({ type: 'door', at, w: 0.9, h: 2.1 });
const windowAt = at => ({ type: 'window', at, w: 1.2, h: 1.2, sill: 0.9 });
/** Salon (entrée, fenêtre) → chambre (sans fenêtre). */
const small = () => ({
  meta: {}, config: { floorHeight: 3, wallHeight: 2.8, doorHeight: 2.1, windowHeight: 1.2, windowSill: 0.9 },
  walls: [wall([0, 0], [8, 0]), wall([8, 0], [8, 4]), wall([8, 4], [0, 4], [Object.assign(door(6), { entry: true })]), wall([0, 4], [0, 0], [windowAt(2)]), wall([4, 0], [4, 4], [door(2)])],
  rooms: [room('salon', 'Salon', 0, 4, 0, 4), room('ch-1', 'Ch. 1', 4, 8, 0, 4)], columns: [], canopies: [], furniture: [], stairwells: []
});
const codes = p => Array.from(G.precheck(p).points, x => x.code);

test('Contrôle avant métré : plan sain sans alerte, plan vide sans contrôle', () => {
  assert.deepEqual(codes(small()), []);
  assert.equal(G.precheck({ walls: [], rooms: [], config: {} }), null);
});

test('Contrôle avant métré : un mur en double gonfle le métré et il est signalé avec sa place', () => {
  const C = vm.runInContext('CostEstimate', ctx), p = small(), before = C.quantities(p).wallGross;
  p.walls.push(wall([4, 0], [4, 4]));
  assert.ok(C.quantities(p).wallGross > before, 'le défaut change bien une quantité');
  const point = G.precheck(p).points.find(x => x.code === 'walls.overlap');
  assert.deepEqual([point.level, point.x, point.z], [0, 4, 2]);
});

test('Contrôle avant métré : ouverture hors du mur, pièces qui se chevauchent, pièce sans porte', () => {
  const outside = small(); outside.walls[4].openings[0].at = 3.8;
  assert.ok(codes(outside).includes('openings.outside_wall'));
  const overlap = small(); overlap.rooms[0].bounds.xMax = 4.5;
  assert.match(G.precheck(overlap).points.find(x => x.code === 'rooms.overlap').texte, /sur 2,0 m²/);
  const closed = small(); closed.walls[4].openings = [];
  assert.ok(codes(closed).includes('acces'));
});

test('Pièces de même nom sur deux niveaux : l’étage sans escalier est signalé une seule fois', () => {
  const p = small();
  p.walls.push(...small().walls.map(w => ({ ...w, level: 1, openings: w.openings.filter(o => !o.entry) })));
  p.rooms.push(...small().rooms.map(r => ({ ...r, level: 1 }))); // mêmes identifiants qu'au rez-de-chaussée
  assert.deepEqual(codes(p), ['etage']);
  assert.equal(ctx.HouseAuto.diagnose(p).unreachable.length, 2);
  assert.match(G.ask(p, 'Par où aller à la chambre 1 à l’étage ?').text, /On ne peut pas aller/);
  assert.match(G.ask(p, 'Par où aller à la chambre 1 ?').text, /Précisez l’étage/);
});

test('Le contrôle et les réponses ne modifient jamais le plan', () => {
  const p = villa(), before = JSON.stringify(p);
  G.precheck(p); G.build(p); G.facts(p);
  ['Quelles pièces n’ont pas de fenêtre ?', 'Quels éléments n’ont pas encore de prix ?'].forEach(q => G.ask(p, q));
  assert.equal(JSON.stringify(p), before);
});

test('Questions : fenêtres, chemin, voisins, accès, prix', () => {
  const dark = G.ask(small(), 'Quelles pièces n’ont pas de fenêtre ?').text;
  assert.match(dark, /1 pièce sans fenêtre/); assert.match(dark, /- Ch\. 1/); assert.doesNotMatch(dark, /- Salon/);
  assert.match(G.ask(villa(), 'Par où passe-t-on pour aller à la chambre 2 ?').text, /SÉJOUR → HALL → CHAMBRE 2/);
  assert.match(G.ask(villa(), 'Comment aller de la cuisine à la chambre 1 ?').text, /CUISINE → HALL → CHAMBRE 1/);
  assert.match(G.ask(villa(), 'Avec quoi communique le hall ?').text, /- CUISINE/);
  assert.match(G.ask(villa(), 'Quelles pièces sont sans accès ?').text, /Toutes les pièces habitables/);
  assert.match(G.ask(villa(), 'Quels éléments n’ont pas encore de prix ?').text, /postes sans prix validé/);
});

test('Supprimer un mur : ce qui en dépend, jamais une autorisation', () => {
  const question = 'Si j’enlève ce mur, qu’est-ce qui repose dessus ?';
  assert.match(G.ask(small(), question).text, /Cliquez d’abord sur le mur/);
  const text = G.ask(small(), question, { selectedWall: 4 }).text;
  assert.match(text, /il sépare/); assert.match(text, /1 porte/); assert.match(text, /Seul l’ingénieur/);
});

test('Une demande de conseil reste à l’IA', () => {
  for (const q of ['Comment améliorer les pièces sans fenêtre ?', 'Analyse la circulation, les surfaces et propose des actions d’optimisation.', 'Bonjour', 'Ajoute une fenêtre à la chambre 1', 'Quel est le prix de la maison ?']) assert.equal(G.ask(villa(), q), null, q);
});

test('Assistant : réponse du plan sans appel à l’IA dans l’éditeur, IA pour le reste et pour un client', async () => {
  const EditorAPI = { S: { sel: null }, allLevelItems: () => [], toProjectJson: villa };
  const asked = h => h.requests.filter(r => r.path === 'api/ai/assistant');
  const h = createAssistantHarness({ page: 'editor.html', globals: { PlanGraph: G, EditorAPI } });
  await h.ask('Quelles pièces n’ont pas de fenêtre ?');
  assert.equal(asked(h).length, 0);
  assert.match(h.messages().at(-1).text, /HALL/);
  await h.ask('Analyse la circulation');
  assert.equal(asked(h).length, 1);
  assert.match(asked(h)[0].body.liveContext.planGraph, /HALL : ouvre sur/);
  const client = createAssistantHarness({ page: 'index.html', portal: { role: 'client', project: 'villa-serena' }, globals: { PlanGraph: G, EditorAPI } });
  await client.ask('Quels éléments n’ont pas encore de prix ?');
  assert.equal(asked(client).length, 1);
  assert.equal(asked(client)[0].body.liveContext.planGraph, undefined);
});

test('Visite et vues : deux pièces de même identifiant sur deux niveaux restent deux pièces', () => {
  const p = small();
  p.config = { ...vm.runInContext('HOUSE_DEFAULT_CONFIG', ctx), ...p.config };
  p.walls.push(...small().walls.map(w => ({ ...w, level: 1, openings: w.openings.filter(o => !o.entry) })));
  p.rooms.push(...small().rooms.map(r => ({ ...r, level: 1 })));
  p.furniture = [{ type: 'bed', room: 'ch-1', level: 1, x: 6, z: 2 }, { type: 'bed', room: 'ch-1', level: 0, x: 6, z: 2 }];
  const raw = JSON.parse(JSON.stringify(p.rooms));
  ctx.normalizeHouseData(p); ctx.HouseAuto.complete(p);
  assert.deepEqual(Array.from(p.rooms, r => r.id), ['salon', 'ch-1', 'salon-n1', 'ch-1-n1']);
  assert.deepEqual(p.furniture.map(f => f.room), ['ch-1-n1', 'ch-1'], 'chaque meuble suit la pièce de son niveau');
  const shots = Array.from(p.renderShots, s => s.id);
  assert.equal(new Set(shots).size, shots.length, 'une image par pièce, sans écrasement');
  const levels = Array.from(p.tourWaypoints).filter(w => w.room).map(w => (w.pos[1] > 3 ? 1 : 0));
  assert.deepEqual(levels, [0, 0, 1, 1], 'le rez-de-chaussée en entier, puis l’étage');
  for (const w of Array.from(p.tourWaypoints).filter(x => x.room)) assert.equal(p.rooms.find(r => r.id === w.room).level, w.pos[1] > 3 ? 1 : 0);
  assert.equal(ctx.roomById(raw, 'ch-1-n1').level, 1, 'retrouvée aussi dans le plan enregistré, non modifié');
  assert.equal(ctx.roomById(raw, 'inconnue'), null);
});

test('Identifiants : sans doublon rien ne change, et un nom déjà pris n’est pas réutilisé', () => {
  assert.deepEqual(Array.from(ctx.uniqueRoomIds(villa().rooms)), villa().rooms.map(r => r.id));
  assert.deepEqual(Array.from(ctx.uniqueRoomIds([{ id: 'a', level: 1 }, { id: 'a', level: 0 }, { id: 'a-n1', level: 1 }])), ['a-n1-2', 'a', 'a-n1']);
});
