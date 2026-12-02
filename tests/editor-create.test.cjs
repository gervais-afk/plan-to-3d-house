// Création d'éléments dans l'éditeur (pièces, rectangles, ouvertures) et test de clic.
// Filet écrit avant l'extraction de la géométrie de sélection et de détection de pièce.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openEditor } = require('./helpers/editorHarness.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const wall = (from, to, type = 'ext') => ({ from, to, type, thick: type === 'ext' ? 0.25 : 0.15, openings: [] });

/** Rectangle fermé 4 × 3 m. */
const box = () => ({
  meta: { name: 'Boîte' }, config: {}, rooms: [],
  walls: [wall([0, 0], [4, 0]), wall([4, 0], [4, 3]), wall([4, 3], [0, 3]), wall([0, 3], [0, 0])]
});
/** Plan en L : 6 × 4 m privé du quart 3–6 × 2–4. */
const ell = () => ({
  meta: { name: 'L' }, config: {}, rooms: [],
  walls: [wall([0, 0], [6, 0]), wall([6, 0], [6, 2]), wall([6, 2], [3, 2]), wall([3, 2], [3, 4]), wall([3, 4], [0, 4]), wall([0, 4], [0, 0])]
});

function drag(ed, a, b) {
  ed.pointer('mousedown', a[0], a[1]);
  ed.pointer('mousemove', b[0], b[1]);
  ed.pointer('mouseup', b[0], b[1]);
}

test('Pièce automatique : un clic dans un espace fermé crée la pièce calée sur les axes des murs', () => {
  const ed = openEditor(box(), { realHouseAuto: true });
  ed.api.setTool('room-auto');
  ed.click(1.3, 1.1);
  const room = plain(ed.api.S.p.rooms.at(-1));
  assert.ok(room, 'pièce créée');
  assert.deepEqual(room.bounds, { xMin: 0, xMax: 4, zMin: 0, zMax: 3 });
  assert.equal(room.poly, undefined, 'rectangle : pas de polygone');
  assert.equal(room.habitable, true);
  assert.equal(ed.api.S.sel.kind, 'room');
});

test('Pièce automatique : forme en L détectée en polygone ; clic à l’extérieur sans effet', () => {
  const ed = openEditor(ell(), { realHouseAuto: true });
  ed.api.setTool('room-auto');
  ed.click(10, 10);
  assert.equal(ed.api.S.p.rooms.length, 0, 'hors du plan : rien');
  ed.click(1, 1);
  const room = plain(ed.api.S.p.rooms.at(-1));
  assert.equal(room.poly.length, 6, 'six sommets');
  assert.deepEqual(room.bounds, { xMin: 0, xMax: 6, zMin: 0, zMax: 4 });
  const area = room.poly.reduce((s, p, i) => { const q = room.poly[(i + 1) % room.poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  assert.equal(Math.abs(area) / 2, 18, '24 m² moins le quart de 6 m²');
});

test('Pièce automatique : un espace ouvert n’est pas une pièce', () => {
  const p = box();
  p.walls.pop(); // mur ouest retiré
  const ed = openEditor(p, { realHouseAuto: true });
  ed.api.setTool('room-auto');
  ed.click(2, 1.5);
  assert.equal(ed.api.S.p.rooms.length, 0);
});

test('Pièce polygonale : points posés puis refermés sur le premier, ou par double-clic', () => {
  const ed = openEditor(box(), { realHouseAuto: true });
  ed.api.setTool('room-poly');
  for (const [x, z] of [[0, 0], [2, 0], [2, 2], [0, 2]]) ed.click(x, z);
  ed.click(0.01, 0.01); // clic sur le premier point : fermeture
  let room = plain(ed.api.S.p.rooms.at(-1));
  assert.deepEqual(room.bounds, { xMin: 0, xMax: 2, zMin: 0, zMax: 2 });
  assert.equal(room.poly, undefined, 'carré : enregistré comme rectangle');

  ed.click(2.5, 0.5); ed.click(3.5, 0.5); ed.click(3.5, 2.5);
  ed.pointer('dblclick', 3.5, 2.5);
  room = plain(ed.api.S.p.rooms.at(-1));
  assert.equal(room.poly.length, 3, 'triangle fermé au double-clic');
  assert.equal(ed.api.S.p.rooms.length, 2);
});

test('Rectangles : pièce, dalle, pergola ; trop petits ignorés', () => {
  const ed = openEditor(box(), { realHouseAuto: true });
  ed.api.setTool('room');
  drag(ed, [0.5, 0.5], [2.5, 2]);
  assert.deepEqual(plain(ed.api.S.p.rooms.at(-1).bounds), { xMin: 0.5, xMax: 2.5, zMin: 0.5, zMax: 2 });
  ed.api.setTool('slab');
  drag(ed, [4, 0], [6, 3]);
  const slab = plain(ed.api.S.p.canopies.at(-1));
  assert.equal(slab.type, 'slab');
  assert.equal(slab.y, 2.8, 'posée à la hauteur des murs');
  ed.api.setTool('pergola');
  drag(ed, [-2, 0], [0, 2]);
  assert.equal(ed.api.S.p.canopies.at(-1).type, 'pergola');
  const count = ed.api.S.p.canopies.length;
  drag(ed, [-2, 0], [-1.9, 2]);
  assert.equal(ed.api.S.p.canopies.length, count, 'moins de 30 cm de côté : ignoré');
});

test('Trémie d’escalier : refusée au rez-de-chaussée, créée à l’étage', () => {
  const ed = openEditor(box(), { realHouseAuto: true });
  ed.api.setTool('stairwell');
  drag(ed, [0.5, 0.5], [1.5, 3]);
  assert.equal(ed.walls().length, 4);
  assert.equal(ed.api.allLevelItems('stairwells').length, 0);
  ed.api.switchLevel(1);
  ed.api.setTool('stairwell');
  drag(ed, [0.5, 0.5], [1.5, 2.5]);
  const stair = plain(ed.api.allLevelItems('stairwells').at(-1));
  assert.equal(stair.level, 1);
  assert.deepEqual([stair.xMin, stair.xMax, stair.zMin, stair.zMax], [0.5, 1.5, 0.5, 2.5]);
});

test('Ouvertures : la première porte extérieure devient l’entrée ; mur trop court refusé', () => {
  const p = box();
  p.walls.push(wall([1, 1], [1, 1.6], 'int')); // cloison de 60 cm
  const ed = openEditor(p, { realHouseAuto: true });
  ed.api.setTool('door');
  ed.click(2, 0);
  const entry = plain(ed.api.S.p.walls[0].openings[0]);
  assert.equal(entry.entry, true);
  assert.equal(entry.w, 1, 'entrée principale : 1 m');
  assert.equal(entry.at, 2);
  ed.click(4, 1.5);
  const second = plain(ed.api.S.p.walls[1].openings[0]);
  assert.equal(second.entry, undefined, 'une seule entrée');
  ed.api.setTool('window');
  ed.click(2, 3);
  assert.equal(ed.api.S.p.walls[2].openings[0].type, 'window');
  ed.api.setTool('door');
  ed.click(1, 1.3);
  assert.equal(ed.api.S.p.walls[4].openings.length, 0, 'cloison de 60 cm : porte refusée');
  ed.click(2, 1.5);
  assert.equal(ed.api.S.p.walls.reduce((n, w) => n + w.openings.length, 0), 3, 'clic loin de tout mur : rien');
});

test('Sélection : ouverture avant mur, meuble tourné, pièce en dernier recours', () => {
  const p = box();
  p.walls[0].openings.push({ type: 'door', at: 2, w: 0.9, h: 2.1 });
  p.rooms.push({ id: 'r', name: 'R', bounds: { xMin: 0, xMax: 4, zMin: 0, zMax: 3 } });
  p.furniture = [{ name: 'Table', x: 2, z: 1.5, w: 2, d: 0.6, h: 0.75, rotY: Math.PI / 2, dims: 'local' }];
  const ed = openEditor(p, { realHouseAuto: true });
  ed.api.setTool('select');
  const pick = (x, z) => { ed.click(x, z); return ed.api.S.sel?.kind || null; };
  assert.equal(pick(2, 0), 'opening', 'sur la porte : l’ouverture');
  assert.equal(pick(1, 0), 'wall', 'sur le mur hors porte : le mur');
  assert.equal(pick(2, 2.3), 'furniture', 'table tournée d’un quart de tour : 2 m dans l’axe z');
  assert.equal(pick(2.9, 1.5), 'room', 'hors de la table tournée : la pièce');
  assert.equal(pick(9, 9), null, 'hors de tout : rien');
});
