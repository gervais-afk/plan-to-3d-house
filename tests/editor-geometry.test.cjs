// Géométrie pure de l'éditeur (js/editorGeometry.js), extraite de editor.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../js/editorGeometry.js');

const walls = [
  { from: [0, 0], to: [4, 0] },
  { from: [4, 0], to: [4, 3] }
];

test('Arrondis, longueur de mur et identifiant de projet', () => {
  assert.equal(G.round(1.234567), 1.23);
  assert.equal(G.round(1.27, 0.05), 1.25);
  assert.equal(G.r2(2.005), 2.01);
  assert.equal(G.wallLen({ from: [0, 0], to: [3, 4] }), 5);
  assert.equal(G.slugify('Villa Sérena — R+1'), 'villa-serena-r-1');
  assert.equal(G.slugify(''), 'projet');
  assert.equal(G.slugify('x'.repeat(80)).length, 60);
});

test('Projection sur un mur : bornée aux extrémités', () => {
  const pr = G.projectOnWall(walls[0], { x: 1, z: 0.5 });
  assert.deepEqual({ t: pr.t, at: pr.at, dist: pr.dist, x: pr.x, z: pr.z }, { t: 0.25, at: 1, dist: 0.5, x: 1, z: 0 });
  assert.equal(G.projectOnWall(walls[0], { x: -2, z: 0 }).t, 0);
  assert.equal(G.projectOnWall(walls[0], { x: 9, z: 0 }).t, 1);
  // Mur dégénéré : pas de division par zéro
  assert.ok(Number.isFinite(G.projectOnWall({ from: [1, 1], to: [1, 1] }, { x: 2, z: 2 }).dist));
});

test('Mur le plus proche dans le rayon donné', () => {
  assert.equal(G.nearestWall(walls, { x: 3.9, z: 1.5 }, 0.5).w, walls[1]);
  assert.equal(G.nearestWall(walls, { x: 2, z: 2 }, 0.5), null);
  assert.equal(G.nearestWall([], { x: 0, z: 0 }, 10), null);
});

test('Emprise d’un polygone', () => {
  assert.deepEqual(G.polyBounds([[1, 2], [5, -1], [3, 4]]), { xMin: 1, xMax: 5, zMin: -1, zMax: 4 });
});

test('Aimantation : extrémité, grille 5 cm, alignements et murs orthogonaux', () => {
  // Accroche à une extrémité de mur dans la tolérance
  assert.deepEqual(G.snapPoint({ x: 4.04, z: 2.97 }, null, { walls, tolerance: 0.1 }).point, { x: 4, z: 3 });
  // Sinon grille de 5 cm
  assert.deepEqual(G.snapPoint({ x: 1.12, z: 1.73 }, null, { walls, tolerance: 0.05 }).point, { x: 1.1, z: 1.75 });
  // Alignement sur une extrémité existante, avec guide
  const aligned = G.snapPoint({ x: 3.97, z: 1.62 }, null, { walls, tolerance: 0.1 });
  assert.equal(aligned.point.x, 4);
  assert.ok(aligned.guides.some(g => g.axis === 'x' && g.v === 4));
  // Mur orthogonal depuis le point de départ, sauf en diagonale
  assert.deepEqual(G.snapPoint({ x: 2.5, z: 1.1 }, { x: 0, z: 1 }, { walls: [], tolerance: 0.05 }).point, { x: 2.5, z: 1 });
  assert.deepEqual(G.snapPoint({ x: 2.5, z: 1.1 }, { x: 0, z: 1 }, { walls: [], tolerance: 0.05, diagonal: true }).point, { x: 2.5, z: 1.1 });
  // Mode libre : simple arrondi au centimètre, sans guide
  assert.deepEqual(G.snapPoint({ x: 4.04, z: 2.973 }, null, { walls, tolerance: 0.1, free: true }), { point: { x: 4.04, z: 2.97 }, guides: [] });
});
