// Contrôles des plans d'architecture et du dossier : les erreurs glissées sont trouvées, un dossier juste passe.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../server/sheetChecks.js');
const T = (str, x = 0, y = 0, a = 0) => ({ str, x, y, w: 10, h: 8, a });
const cartouche = [T('Date: 2026'), T('Dessin: X')];
const sheet = (type, texts, extra = {}) => ({ type, name: type, title: type, scale: '1/50', file: `${type}.pdf`, level: 0, texts: [...cartouche, ...texts], ...extra });
const ids = list => list.map(c => c.id).sort();
const room = (name, x0, area, declaredArea) => ({ name, polygon: [[x0, 0], [x0 + 4, 0], [x0 + 4, 4], [x0, 4]], area, declaredArea });

test('Escalier : produit faux et marche trop haute', () => {
  assert.deepEqual(ids(C.checkSheet(sheet('distribution', [T('±0.00'), T('15 x 19 = 2,80')]))), ['escalier-calcul', 'escalier-confort']);
  assert.deepEqual(C.checkSheet(sheet('distribution', [T('±0.00'), T('17 x 17,5 = 2,98')])), []);
});

test('Pièces : fenêtre, porte et surface manquantes', () => {
  const plan = { rooms: [room('chambre 1', 0, 16, 14.8), room('chambre 2', 4, 16, 9), room('dressing', 8, 16)], windows: [{ center: [2, 0] }], doors: [{ type: 'door', center: [2, 4] }, { type: 'door', center: [6, 4] }] };
  const r = C.checkSheet(sheet('distribution', [T('+0,00')], { plan }));
  assert.deepEqual(ids(r), ['piece-fenetre', 'piece-porte', 'piece-surface', 'surface-ecrite']);
  assert.match(r.find(c => c.id === 'piece-fenetre').message, /: chambre 2\./);
  assert.match(r.find(c => c.id === 'surface-ecrite').message, /chambre 2/);
  assert.doesNotMatch(r.find(c => c.id === 'surface-ecrite').message, /chambre 1/); // écart d'enduit et de demi-mur
});

test('Chaîne de cotes fausse de 5 cm', () => {
  const total = T('10,00', 50, 200), row = (last) => [T('4,00', 0, 180), T('3,00', 40, 180), T(last, 80, 180)];
  assert.deepEqual(C.checkSheet(sheet('distribution', [T('±0.00'), total, ...row('3,00')])), []);
  assert.deepEqual(ids(C.checkSheet(sheet('distribution', [T('±0.00'), total, ...row('3,05')]))), ['chaine-cotes']);
});

test('Coupe : seul le niveau mal placé est désigné', () => {
  const mats = T('béton, tôle, semelle'), at = (v, y = v) => T(`${v < 0 ? '-' : v ? '+' : ''}${Math.abs(v).toFixed(2).replace('.', ',')}`, 0, 100 + y * 30);
  assert.deepEqual(C.checkSheet(sheet('coupe', [mats, at(-0.6), at(0), at(3), at(6), at(8.6)])), []);
  const r = C.checkSheet(sheet('coupe', [mats, at(-0.6), at(0), at(3), at(6), at(8.6, 8.9)]));
  assert.deepEqual(ids(r), ['niveau-dessine']);
  assert.match(r[0].message, /^Niveau écrit différent du dessin : \+8,60 est placé vers \+8,90\.$/);
});

test('Façade, toiture et masse muettes : tout ce qui manque est listé', () => {
  assert.deepEqual(ids(C.checkSheet(sheet('facade', []))), ['facade-materiaux', 'facade-niveaux', 'facade-nom']);
  assert.deepEqual(ids(C.checkSheet(sheet('toiture', []))), ['toit-eau', 'toit-materiau', 'toit-pente']);
  assert.deepEqual(ids(C.checkSheet(sheet('masse', []))), ['masse-acces', 'masse-assainissement', 'masse-nord', 'masse-reculs', 'masse-terrain']);
});

test('Masse : emprise au sol et largeur de voie', () => {
  const seen = (...t) => C.checkSheet(sheet('masse', t.map((s, i) => typeof s === 'string' ? T(s, 0, 500 - 20 * i) : s))).filter(c => /emprise|voie/.test(c.id));
  assert.deepEqual(seen('Terrain : 500 m²', 'Emprise au sol du bâtiment 171,56 m²', 'Route de 8 m'), []);
  assert.deepEqual(ids(seen('Terrain : 250 m²', 'Emprise au sol du bâtiment 171,56 m²', 'Voie de 6 m')), ['masse-emprise', 'masse-voie']);
  assert.match(seen('Emprise au sol du batiment 171,56 m²', 'ROUTE')[0].message, /au moins 286 m² de terrain/);
  const recul = s => ids(C.checkSheet(sheet('masse', [T(s)]))).includes('masse-recul-rue');
  assert.ok(recul('Recul sur rue : 3,50 m')); assert.ok(!recul('Recul sur rue : 5,00 m')); assert.ok(!recul('Recul voisin : 3 m'));
  assert.deepEqual(seen('Terrain : 1 200,50 m²', 'Emprise au sol 600 m2'), []);
  // Ordre réel d'un PDF : nombre, unité et exposant avant le libellé
  assert.match(seen(T('171,56', 40, 100), T('m', 90, 100), T('2', 100, 106), T('Emprise au sol du', 0, 150), T('batiment', 0, 130))[0].message, /286 m²/);
});

const dossier = (change = {}) => [
  sheet('situation', []), sheet('masse', []), sheet('toiture', [T('B')]),
  sheet('distribution', [T('±0.00'), T(change.rdc || '+0.60'), T(change.escalier || '17 x 17,6 = 3,00'), T('B')]),
  sheet('fondation', [T('+0.60'), T('B')]), sheet('coupe', [T('-0,60'), T('0,00'), T('+3,00')], { name: 'Coupe B-B', title: 'Coupe B-B' }),
  ...['avant', 'arrière', 'gauche', 'droite'].map(n => sheet('facade', [], { name: `Façade ${n}`, title: `Façade ${n}` }))
];

test('Un dossier cohérent ne déclenche rien', () => assert.deepEqual(C.checkSet(dossier()), []));

test('Sol fini, escalier et repère de coupe sont comparés entre plans', () => {
  assert.deepEqual(ids(C.checkSet(dossier({ rdc: '+0.45' }))), ['sol-fini']);
  assert.deepEqual(ids(C.checkSet(dossier({ escalier: '15 x 18,7 = 2,80' }))), ['escalier-etage']);
  const d = dossier(); d[2].texts = d[2].texts.filter(t => t.str !== 'B');
  assert.deepEqual(ids(C.checkSet(d)), ['coupe-reperee']);
  assert.match(C.checkSet(dossier().filter(s => s.title !== 'Façade droite' && s.type !== 'masse'))[0].message, /plan de masse, 1 façade sur 4/);
});
