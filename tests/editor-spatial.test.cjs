// Géométrie de sélection et de détection de pièce (js/editorSpatial.js), testée seule.
const test = require('node:test');
const assert = require('node:assert/strict');

// js/houseDataCore.js s'attache à `window` : on lui prête l'objet global le temps du chargement.
globalThis.window = globalThis;
require('../js/houseDataCore.js');
delete globalThis.window;
const S = require('../js/editorSpatial.js');

const wall = (from, to, thick = 0.25) => ({ from, to, thick, openings: [] });
const box = [wall([0, 0], [4, 0]), wall([4, 0], [4, 3]), wall([4, 3], [0, 3]), wall([0, 3], [0, 0])];

test('Détection de pièce : rectangle calé sur les axes, espace ouvert ou point dans un mur → null', () => {
  const poly = S.detectRoomAt(box, { x: 1, z: 1 });
  assert.equal(poly.length, 4);
  for (const corner of [[0, 0], [4, 0], [4, 3], [0, 3]]) assert.ok(poly.some(p => p[0] === corner[0] && p[1] === corner[1]), `coin ${corner}`);
  assert.equal(S.detectRoomAt(box.slice(0, 3), { x: 2, z: 1.5 }), null, 'mur manquant : ouvert');
  assert.equal(S.detectRoomAt(box, { x: 0, z: 1.5 }), null, 'clic dans un mur');
  assert.equal(S.detectRoomAt([], { x: 0, z: 0 }), null);
  assert.equal(S.detectRoomAt(box, { x: 50, z: 50 }), null, 'loin du plan');
});

test('Détection de pièce : deux pièces séparées par une cloison', () => {
  const walls = [...box, wall([2, 0], [2, 3], 0.15)];
  const left = S.detectRoomAt(walls, { x: 1, z: 1 });
  const right = S.detectRoomAt(walls, { x: 3, z: 1 });
  assert.deepEqual(Math.max(...left.map(p => p[0])), 2, 'la pièce de gauche s’arrête à l’axe de la cloison');
  assert.deepEqual(Math.min(...right.map(p => p[0])), 2);
});

test('Simplification : doublons et sommets alignés retirés', () => {
  assert.deepEqual(S.simplifyPoly([[0, 0], [0, 0], [2, 0], [4, 0], [4, 3], [0, 3]]), [[0, 0], [4, 0], [4, 3], [0, 3]]);
  assert.deepEqual(S.simplifyPoly([[0, 0], [1, 0], [0, 1]]), [[0, 0], [1, 0], [0, 1]], 'un triangle reste un triangle');
});

test('Test de clic : priorités et tolérance', () => {
  const door = { type: 'door', at: 2, w: 0.9 };
  const project = {
    walls: [{ ...box[0], openings: [door] }, ...box.slice(1)],
    columns: [{ x: 3.5, z: 2.5, base: 0.3 }],
    furniture: [{ x: 2, z: 1.5, w: 2, d: 0.6, rotY: Math.PI / 2 }],
    stairwells: [{ xMin: 0.2, xMax: 0.8, zMin: 2, zMax: 2.8 }],
    canopies: [{ xMin: 5, xMax: 6, zMin: 0, zMax: 1 }],
    rooms: [{ id: 'r', bounds: { xMin: 0, xMax: 4, zMin: 0, zMax: 3 } }]
  };
  const kind = (x, z, tol = 0.1) => S.hitTest(project, { x, z }, tol)?.kind || null;
  assert.equal(kind(2, 0), 'opening');
  assert.equal(S.hitTest(project, { x: 2, z: 0 }, 0.1).wall, project.walls[0]);
  assert.equal(kind(1, 0.05), 'wall');
  assert.equal(kind(1, 0.3), 'room', 'hors de l’épaisseur + tolérance : la pièce');
  assert.equal(kind(1, 0.3, 0.2), 'wall', 'avec une tolérance plus large : le mur');
  assert.equal(kind(3.5, 2.5), 'column');
  assert.equal(kind(2, 2.3), 'furniture', 'meuble tourné : 2 m dans l’axe z');
  assert.equal(kind(0.5, 2.5), 'stairwell');
  assert.equal(kind(5.5, 0.5), 'canopy');
  assert.equal(kind(9, 9), null);
});

test('Extrémité de mur sous le pointeur', () => {
  assert.deepEqual(S.endpointAt(box, { x: 4.05, z: 0.02 }, 0.1), { x: 4, z: 0 });
  assert.equal(S.endpointAt(box, { x: 2, z: 0 }, 0.1), null);
});
