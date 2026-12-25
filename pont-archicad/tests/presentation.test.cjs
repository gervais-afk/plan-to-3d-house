'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const G = require('../tools/presentation-geometrie.cjs'), D = require('../tools/dossier-geometrie.cjs');
const carre = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 10 }, { x: 0, y: 10 }];
// toit à deux pans, faîtage à x = 4, pente 45°, égouts à x = -1 et x = 9
const deuxPans = [
  { polygonOutline: [{ x: -1, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 10 }, { x: -1, y: 10 }], pivotLine: { begin: { x: 0, y: 0 }, end: { x: 0, y: 10 } }, angle: Math.PI / 4, zCoordinate: 3 },
  { polygonOutline: [{ x: 9, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 10 }, { x: 9, y: 10 }], pivotLine: { begin: { x: 8, y: 0 }, end: { x: 8, y: 10 } }, angle: Math.PI / 4, zCoordinate: 3 }
].map(G.pan);

test('le toit monte de l’égout vers le faîtage', () => {
  assert.ok(Math.abs(G.hauteurToit(deuxPans, 0, 5) - 3) < 1e-9);
  assert.ok(Math.abs(G.hauteurToit(deuxPans, 3.9, 5) - 6.9) < 1e-9);
  assert.equal(G.hauteurToit(deuxPans, 20, 5), null);
});
test('pannes et chevrons suivent la pente et restent sous le toit', () => {
  const c = G.charpente(deuxPans);
  assert.ok(c.pannes.length >= 10 && c.chevrons.length >= 14 && c.egouts.length === 2);
  for (const p of c.pannes) assert.ok(Math.abs(p.z - G.hauteurToit(deuxPans, (p.a.x + p.b.x) / 2, 5)) < 0.01);
  for (const r of c.chevrons) assert.ok(r.zb > r.za);
});
test('les fermes portent d’un mur à l’autre, poinçon au faîtage', () => {
  const f = G.fermes(deuxPans, carre);
  assert.ok(f.length >= 6);
  for (const t of f) { assert.ok(Math.abs(Math.abs(t.b.x - t.a.x) - 8) < 1e-9); assert.ok(Math.abs(t.poincon.x - 4) < 0.1); }
});
test('le trottoir entoure la maison à largeur constante, quel que soit le sens du contour', () => {
  for (const p of [carre, [...carre].reverse()]) assert.ok(Math.abs(Math.abs(G.aire(G.elargir(p, 1))) - 120) < 1e-9);
});
test('un garde-corps seulement où le plancher est ouvert', () => {
  const murs = [[0, 0, 0, 10], [0, 10, 8, 10], [8, 0, 8, 10]].map(([x, y, X, Y]) => ({ a: { x, y }, b: { x: X, y: Y }, ep: 0.15 }));
  const b = G.bordsLibres(carre, murs);
  assert.equal(b.length, 1);
  assert.ok(Math.abs(b[0].b.x - b[0].a.x) > 7 && Math.abs(b[0].a.y) < 0.1);
});
test('la coupe passe dans une volée de l’escalier et regarde le plus grand côté', () => {
  const c = G.coupeEscalier({ xMin: 5, xMax: 7, zMin: -5, zMax: -3, path: [[5.2, -3.1], [5.2, -3.4]] }, { xMin: 0, xMax: 8, yMin: 0, yMax: 10 });
  assert.deepEqual(c, { u: 'y', c: 6.5, versBas: true });
});
test('la dalle couvre la cage d’escalier jusqu’aux murs', () => {
  const murs = [{ from: [1, 0], to: [1, 6] }, { from: [3.1, 0], to: [3.1, 6] }, { from: [1, 6], to: [3.1, 6] }, { from: [1, 0], to: [3.1, 0] }];
  assert.deepEqual(D.cageEscalier({ xMin: 1.1, xMax: 3, zMin: 0.1, zMax: 4 }, murs), { xMin: 1, xMax: 3.1, zMin: 0, zMax: 6 });
});
test('les niveaux s’écrivent comme sur un plan', () => assert.deepEqual([0, 3, -0.45].map(G.cote), ['±0,00', '+3,00', '−0,45']));
test('le décor est le même à chaque lancement', () => assert.deepEqual(G.houppier(0, 5, 2, 2, G.hasard(7)), G.houppier(0, 5, 2, 2, G.hasard(7))));
