'use strict';
// node --test tests/*.test.cjs   (calcul pur, Archicad n'a pas besoin d'être ouvert)
const test = require('node:test'), assert = require('node:assert/strict');
const G = require('../tools/dossier-geometrie.cjs');
const mur = (x1, y1, x2, y2, ext, baies = []) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, ep: 0.2, ext, baies });
const piece = (nom, x1, y1, x2, y2) => ({ nom, poly: [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }] });
// 8 × 6 m aux axes, une cloison à x = 5, une porte d'entrée de 1 m en bas
const murs = [mur(0, 0, 8, 0, true, [{ centre: 2, largeur: 1, porte: true }]), mur(8, 0, 8, 6, true), mur(8, 6, 0, 6, true), mur(0, 6, 0, 0, true), mur(5, 0, 5, 6, false)];
const pieces = [piece('SÉJOUR', 0, 0, 5, 6), piece('CHAMBRE', 5, 0, 8, 6)];

test('cotes extérieures : ouvertures, puis total de nu à nu', () => {
  assert.deepEqual(G.chainesExterieures(murs, 'bas'), [[-0.1, 1.5, 2.5, 8.1], [-0.1, 8.1]]);
  assert.deepEqual(G.chainesExterieures(murs, 'gauche'), [[-0.1, 6.1]]);
});
test('cotes intérieures : la largeur de chaque pièce entre faces de murs', () => {
  const x = G.chainesInterieures(murs, pieces).find(l => l.u === 'x');
  assert.deepEqual(x.points, [0.1, 4.9, 5.1, 7.9]);
});
test("l'entrée donne la façade principale", () => assert.equal(G.coteEntree(murs), 'bas'));
test('la coupe ne longe aucun mur', () => {
  const y = G.ligneDeCoupe(murs, pieces, 'y');
  assert.ok(Math.abs(y - 5) > 0.3, String(y));
});
test("l'étiquette reste dans la pièce et évite les chiffres", () => {
  const chiffre = { x: 2.5, y: 3, l: 0.7, h: 0.3 }, p = G.placeEtiquette(pieces[0].poly, [], [chiffre], 1.5, 0.6);
  assert.ok(p.note < 3 && Math.abs(p.y - 3) >= 0.45 || Math.abs(p.x - 2.5) >= 1.1);
  assert.ok(p.x > 0.75 && p.x < 4.25 && p.y > 0.3 && p.y < 5.7);
  assert.ok(G.placeEtiquette(piece('WC', 0, 0, 1, 1).poly, [], [], 1.5, 0.6).note >= 3, 'trop grande : il faut réduire');
});
test('échelle : la plus grande qui tient dans la feuille', () => { assert.equal(G.echelle(11, 11, 300, 153), 75); assert.equal(G.echelle(12, 12, 300, 153), 100); });

test('cotes accrochées : face du bon côté du mur, bord de porte, poteau, et point fixe sinon', () => {
  const liés = murs.map((m, i) => ({ ...m, id: `m${i}`, baies: m.baies.map(b => ({ ...b, id: 'porte' })) }));
  assert.deepEqual(G.accroches(liés, [], 'x', [-0.1, 1.5, 2.5, 8.1], -0.1), [
    { id: 'm3', line: true, inIndex: 11 }, { id: 'porte', line: false, inIndex: 3 }, { id: 'porte', line: false, inIndex: 2 }, { id: 'm1', line: true, inIndex: 11 }]);
  assert.deepEqual(G.accroches(liés, [{ id: 'p', x: 1, y: -2 }], 'x', [1, 3.3], -2), [{ id: 'p', line: false, inIndex: 0 }, null]);
  assert.deepEqual(G.accroches(liés, [], 'y', [0.1, 5.9], 2).map(a => a.inIndex), [21, 21]);
});
