/** Bordereau complété : murs classés par rôle, lots métrés avec leur règle, aucun prix inventé. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const C = require('../js/costEstimate.js');
const QuantityLots = require('../js/quantityLots.js');
const ClientFinishes = require('../js/clientFinishes.js');
const XlsxExport = require('../js/xlsxExport.js');
const EstimateDecisionSupport = require('../js/estimateDecisionSupport.js');
const verandas = require('../projects/residence-verandas/project.json');
const serena = require('../projects/villa-serena/project.json');

const clone = value => JSON.parse(JSON.stringify(value));
const near = (actual, expected, tolerance = 0.051) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`);
const find = (estimate, id) => estimate.materials.find(m => m.id === id);
const quantity = (estimate, id) => find(estimate, id)?.quantity;
const wall = (from, to, type, thick, openings = [], level = 0) => ({ from, to, type, thick, openings, level });

// Maison de 10 × 8 m sur deux niveaux, hauteur 3 m : façades de 15 cm, une cloison, une trémie de 2 × 3 m, une terrasse d'étage.
const level = l => [
  wall([0, 0], [10, 0], 'ext', 0.15, l ? [] : [{ type: 'door', w: 1, h: 2, sill: 0 }], l),
  wall([10, 0], [10, 8], 'ext', 0.15, [{ type: 'window', w: 1.2, h: 1, sill: 1 }], l),
  wall([10, 8], [0, 8], 'ext', 0.15, [{ type: 'window', w: 2, h: 2.1, sill: 0.05 }], l),
  wall([0, 8], [0, 0], 'ext', 0.15, [], l),
  wall([5, 0], [5, 8], 'int', 0.15, [{ type: 'door', w: 0.8, h: 2, sill: 0 }], l)
];
const house = {
  config: { wallHeight: 3, floorHeight: 3 },
  walls: [...level(0), ...level(1)],
  rooms: [
    { id: 'a', name: 'Séjour', level: 0, bounds: { xMin: 0, xMax: 5, zMin: 0, zMax: 8 }, habitable: true, floorType: 'parquet' },
    { id: 'b', name: 'Salle d’eau', level: 0, bounds: { xMin: 5, xMax: 10, zMin: 0, zMax: 8 }, habitable: true, floorType: 'tiles' },
    { id: 'c', name: 'Chambre', level: 1, bounds: { xMin: 0, xMax: 5, zMin: 0, zMax: 8 }, habitable: true, floorType: 'parquet' },
    { id: 'd', name: 'Bureau', level: 1, bounds: { xMin: 5, xMax: 10, zMin: 0, zMax: 8 }, habitable: true, floorType: 'stone' },
    { id: 'e', name: 'Terrasse', level: 1, bounds: { xMin: 0, xMax: 10, zMin: 8, zMax: 10 }, habitable: false, floorType: 'stone' }
  ],
  stairwells: [{ level: 1, xMin: 1, xMax: 3, zMin: 1, zMax: 4 }],
  furniture: [{ level: 0, name: 'WC', model: 'toilet' }, { level: 0, name: 'Lavabo', model: 'vanity' }, { level: 0, name: 'Évier inox' }, { level: 0, name: 'Réservoir' }, { level: 0, name: 'Canapé', model: 'sofa' }]
};
const roofed = { roofType: 'aluzinc' };

test('Murs : le rôle vient du type, le parpaing de l’épaisseur réelle', () => {
  const e = C.estimate(house, roofed), q = e.quantities;
  const facade = 2 * 36 * 3 - 2 - 2 * 1.2 - 2 * 4.2, partition = 2 * (8 * 3 - 1.6);
  near(q.extArea, facade); near(q.intArea, partition);
  const outer = find(e, 'parpaing-15-ext'), inner = find(e, 'parpaing-15');
  assert.equal(outer.label, 'Murs extérieurs de 15 cm — parpaings de 15');
  assert.equal(inner.label, 'Cloisons de 15 cm — parpaings de 15');
  assert.equal(outer.quantity, Math.ceil(facade * 12.5 * 1.05));
  assert.equal(inner.quantity, Math.ceil(partition * 12.5 * 1.05));
  assert.deepEqual([outer.unitPrice, inner.unitPrice], [365, 365], 'même parpaing, même prix publié');
  assert.equal(find(e, 'parpaing-20'), undefined);

  const mixed = clone(house);
  mixed.walls[4].thick = 0.2; mixed.walls[0].thick = 0.25; mixed.walls[9].thick = 0.1;
  const m = C.estimate(mixed, roofed);
  assert.match(find(m, 'parpaing-20').label, /^Murs extérieurs de 25 cm — parpaings creux de 20$/);
  assert.match(find(m, 'parpaing-20-int').label, /^Cloisons de 20 cm/);
  assert.equal(find(m, 'parpaing-10-int').cost, null, 'aucun prix publié pour le parpaing de 10');
  near(m.quantities.extArea, q.extArea);

  assert.equal(C.isExterior({ thick: 0.2 }), true, 'sans type, l’épaisseur sert de repère');
  assert.equal(C.isExterior({ thick: 0.2, type: 'int' }), false);
});

test('Vérandas et Serena : façades classées comme façades, enveloppe au m² inchangée', () => {
  const v = C.estimate(verandas, verandas.estimate), s = C.estimate(serena, serena.estimate);
  assert.equal(quantity(v, 'parpaing-15-ext'), 2812);
  assert.equal(quantity(v, 'parpaing-15'), 2516);
  assert.equal(quantity(s, 'parpaing-20'), 1395);
  assert.equal(quantity(s, 'parpaing-15'), 1245);
  assert.deepEqual([v.total.low, v.total.high, s.total.low, s.total.high].map(Math.round), [80232377, 102326755, 33204450, 42348286]);
  assert.ok(ClientFinishes.estimateDelta(verandas, { facade: 'stone', floor: '' }).facadeArea > 200, 'la façade de 15 cm compte dans le choix des finitions');
});

test('Quantités des lots ajoutés, vérifiées à la main', () => {
  const e = C.estimate(house, roofed), at = id => quantity(e, id);
  near(at('decapage'), 80); near(at('dallage'), 80); near(at('fouilles'), 36);
  near(at('planchers'), 80 + 20 - 6);
  assert.equal(at('escalier'), 1);
  near(at('linteaux'), (1 + 1.2 * 2 + 2 * 2 + 0.8 * 2) + 7 * 0.4);
  near(at('appuis'), 2.4);
  near(at('enduit-facade'), e.quantities.extArea);
  near(at('enduit-interieur'), 2 * e.quantities.intArea + e.quantities.extArea);
  near(at('plafond-dalle'), 80); near(at('faux-plafond'), 80);
  near(at('etancheite-terrasses'), 20); near(at('etancheite-eau'), 40); near(at('faience'), 26);
  near(at('garde-corps'), 14, 0.5);
  near(at('sol-parquet'), 80 - 6); near(at('sol-pierre-ou-dallage'), 60);
  near(at('plinthes'), 2 * 16 + 72 - (1 + 2 * 2 + 2 * 0.8 * 2));
  assert.deepEqual(['wc', 'lavabo', 'evier', 'douche'].map(id => at(`sanitaire-${id}`)), [1, 1, 1, undefined]);
  assert.equal(at('points-eau'), 3);
  assert.equal(at('points-lumineux'), 5);
  near(at('distribution'), 160); near(at('peinture-plafonds'), 160);
  const joinery = e.materials.filter(m => m.id.startsWith('menuiserie-')).map(m => [m.label, m.quantity]);
  assert.deepEqual(joinery, [['Porte extérieure 1,00 × 2,00 m', 1], ['Porte intérieure 0,80 × 2,00 m', 2], ['Baie ou porte-fenêtre 2,00 × 2,10 m', 2], ['Fenêtre 1,20 × 1,00 m', 2]]);

  const slab = C.estimate(house, { roofType: 'dalle' });
  assert.equal(quantity(slab, 'faux-plafond'), undefined);
  assert.equal(quantity(slab, 'etancheite-terrasses'), undefined, 'déjà comprise dans la toiture-terrasse étanchée');
});

test('Menuiseries : chaque porte et fenêtre du plan est comptée une seule fois', () => {
  for (const project of [verandas, serena, house]) {
    const e = C.estimate(project, project.estimate), q = e.quantities;
    assert.equal(e.materials.filter(m => m.id.startsWith('menuiserie-')).reduce((n, m) => n + m.quantity, 0), q.doors + q.windows + q.bays);
  }
});

test('Prix : aucun inventé, postes sans prix exclus des totaux, règle et lot toujours donnés', () => {
  for (const project of [verandas, serena, house, {}]) {
    const e = C.estimate(project, project.estimate), lots = Object.values(QuantityLots.LOTS);
    const priced = e.materials.filter(C.isPriced), open = e.materials.filter(m => !C.isPriced(m));
    open.forEach(m => assert.deepEqual([m.unitPrice, m.cost, m.priceOrigin, m.sourced], [null, null, 'a-completer', false], m.id));
    e.materials.forEach(m => {
      assert.ok(m.rule && lots.includes(m.lot) && m.quantity > 0, m.id);
      assert.equal(m.count, m.quantity);
    });
    assert.equal(new Set(e.materials.map(m => m.id)).size, e.materials.length, 'identifiants uniques');
    const total = priced.reduce((sum, m) => sum + m.cost, 0);
    assert.equal(e.coverage.total, total);
    assert.equal(e.coverage.missingCount, open.length);
    ['low', 'mid', 'high'].forEach(k => near(e.coverage.gap[k] + total, e.total[k]));
    near(EstimateDecisionSupport.confidence(e).reduce((sum, p) => sum + p.cost, 0), total);
  }
  const e = C.estimate(verandas, verandas.estimate);
  assert.ok(Object.values(QuantityLots.LOTS).every(lot => e.materials.some(m => m.lot === lot)), 'les dix lots sont présents');
});

test('CSV et Excel : case à compléter, montant vide, totaux et écart cohérents', () => {
  const e = C.estimate(verandas, verandas.estimate), csv = C.bordereauCSV(e, 'Test');
  assert.match(csv, /Porte extérieure 1,50 × 2,10 m;3;pièce;prix à compléter;;/);
  assert.ok(csv.includes(`Total des postes chiffrés;;;;${Math.round(e.coverage.total)}`));
  const rows = XlsxExport.buildWorkbookData(verandas, e).sheets.find(s => s.name === 'Bordereau BQE').rows;
  const door = rows.find(r => r.cells[0]?.v === 'Porte extérieure 1,50 × 2,10 m').cells;
  assert.deepEqual([door[3].v, door[4].v], ['à compléter', '']);
  assert.match(door[4].f, /^IF\(ISNUMBER\(D\d+\),ROUND/, 'un prix saisi dans le tableur calcule le montant');
  const total = rows.find(r => r.cells[0]?.v === 'TOTAL DES POSTES CHIFFRÉS').cells[4].v;
  near(total, e.coverage.total, 2); // au franc près par ligne arrondie
  near(rows.find(r => r.cells[0]?.v === 'Écart non détaillé au bordereau').cells[4].v, e.coverage.gap.mid, 3);
});
