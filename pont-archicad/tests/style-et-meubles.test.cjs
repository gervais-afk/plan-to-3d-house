'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const S = require('../tools/style.cjs'), M = require('../tools/meubler.cjs');

test('les noms de pièces, même abrégés, retrouvent leur famille', () => {
  assert.deepEqual(['CHAM 1', 'S A M', 'toil visit', 'Hall', 'SEJOUR', 'Salle à manger', 'veranda'].map(S.famille), ['chambre', 'salle-a-manger', 'eau', 'hall', 'sejour', 'salle-a-manger', 'exterieur']);
  assert.equal(S.estPiece('Projet de construction'), false);
});
test('un meuble tourné garde ses côtés ; les anciens projets les notent selon les axes du monde', () => {
  assert.deepEqual(M.emprise({ x: 1, z: 2, w: 1.6, d: 0.6, rotY: Math.PI / 2, dims: 'local' }), { x: 1, y: -2, w: 1.6, d: 0.6, angle: Math.PI / 2 });
  assert.equal(M.emprise({ x: 1, z: 2, w: 0.6, d: 1.6, rotY: Math.PI / 2 }).w, 1.6);
});
test("l'escalier en U suit les marches numérotées et reste dans sa cage", () => {
  const well = { xMin: 1, xMax: 3, zMin: -5, zMax: -3, steps: 15, path: [[1.2, -3.1], [1.2, -3.35]] };
  const l = M.ligneEscalier(well, 3);
  assert.equal(l.marches, 15);
  assert.deepEqual(l.points.map(p => [+p.x.toFixed(2), +p.y.toFixed(2)]), [[1.49, 3], [1.49, 4.51], [2.51, 4.51], [2.51, 3]]);
});
test("une cage étroite donne une volée droite", () => {
  const l = M.ligneEscalier({ xMin: 0, xMax: 1, zMin: 0, zMax: 4 }, 3);
  assert.equal(l.points.length, 2); assert.equal(l.largeur, 1);
});
