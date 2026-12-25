'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const G = require('../tools/dossier-geometrie.cjs'), { sensPorte } = require('../tools/archicam-to-archicad.cjs');
const P = (x, y) => ({ x, y }), mur = (a, b, c, d) => ({ a: P(a, b), b: P(c, d), ep: 0.15 });

test('surface entre murs : 3,15 m aux axes font 3,00 m ; un côté sans mur ne recule pas', () => {
  const carre = [P(0, 0), P(3.15, 0), P(3.15, 3.15), P(0, 3.15)], murs = [mur(0, 0, 3.15, 0), mur(3.15, 0, 3.15, 5), mur(6, 3.15, 0, 3.15), mur(0, 3.15, 0, 0)];
  assert.equal(G.surfaceNette(carre, murs).toFixed(3), '9.000');
  assert.equal(G.surfaceNette([...carre].reverse(), murs).toFixed(3), '9.000');
  assert.equal(G.surfaceNette(carre, murs.slice(1)).toFixed(3), (3 * 3.075).toFixed(3));
});

// relevé dans Archicad 30 : oSide faux ouvre à droite du mur, reflected échange les gonds
test('une porte garde son côté et ses gonds, même sur un mur envoyé à l’envers', () => {
  assert.deepEqual(sensPorte({ side: 1, hinge: 'start' }, false), { oSide: false, reflected: false });
  assert.deepEqual(sensPorte({ side: 1, hinge: 'end' }, false), { oSide: false, reflected: true });
  assert.deepEqual(sensPorte({ side: -1, hinge: 'end' }, false), { oSide: true, reflected: false });
  assert.deepEqual(sensPorte({ side: 1, hinge: 'start' }, true), { oSide: true, reflected: false });
});

test('hauteur de pose : la même avant et après un enregistrement dans l’éditeur', () => {
  const { hauteurPose } = require('../tools/meubler.cjs');
  assert.equal(hauteurPose({ elev: 0.9, h: 0.05 }), 0.9);
  assert.equal(hauteurPose({ y: 0.425, h: 0.85 }), 0);
  assert.ok(Math.abs(hauteurPose({ y: 1.5, h: 0.6 }) - 1.2) < 1e-9);
  assert.equal(hauteurPose({ h: 0.85 }), 0);
});

test('favori absent du modèle Archicad : réglages par défaut, et une vraie porte', () => {
  const { sansFavori } = require('../tools/archicam-to-archicad.cjs');
  assert.deepEqual(sansFavori('Wall', { favoriteName: 'Generic Interior Wall', height: 2.8 }), { height: 2.8 });
  assert.deepEqual(sansFavori('Door', { favoriteName: 'Internal Door', width: 0.9 }), { width: 0.9, libraryPartName: 'Door' });
  assert.deepEqual(sansFavori('Door', { favoriteName: 'Entrance Door', libraryPartName: 'Double Door' }), { libraryPartName: 'Double Door' });
});

test('escalier en U : le vide central demandé rétrécit les volées sans sortir de la cage', () => {
  const { ligneEscalier } = require('../tools/meubler.cjs');
  const cage = { xMin: 0, xMax: 2, zMin: 0, zMax: 2, steps: 15, path: [[0.2, 1.9], [0.2, 1.65]] };
  for (const vide of [0.05, 0.3]) {
    const l = ligneEscalier(cage, 3, vide);
    assert.ok(Math.abs(l.largeur - (2 - vide) / 2) < 1e-9);
    assert.ok(Math.abs(l.points[0].x - l.largeur / 2) < 1e-9 && Math.abs(l.points[3].x - (2 - l.largeur / 2)) < 1e-9);
  }
});
