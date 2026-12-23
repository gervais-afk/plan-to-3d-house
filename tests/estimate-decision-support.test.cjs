const assert = require('node:assert/strict');
const { test } = require('node:test');
const CostEstimate = require('../js/costEstimate.js');
const EstimateDecisionSupport = require('../js/estimateDecisionSupport.js');

const box = {
  config: { wallHeight: 3 },
  walls: [
    { from: [0, 0], to: [10, 0], type: 'ext', thick: 0.25, openings: [{ type: 'window', w: 1.5, h: 1 }] },
    { from: [10, 0], to: [10, 8], type: 'ext', thick: 0.25 },
    { from: [10, 8], to: [0, 8], type: 'ext', thick: 0.25 },
    { from: [0, 8], to: [0, 0], type: 'ext', thick: 0.25 }
  ],
  rooms: [{ id: 'sejour', name: 'Séjour', bounds: { xMin: 0, xMax: 10, zMin: 0, zMax: 8 }, habitable: true }]
};

test('Decision support compares adjacent standings with a fixed geometry and reports ranked cost drivers', () => {
  const report = EstimateDecisionSupport.analyze(box, { profile: 'lefisk', standing: 'moyen', city: 'douala' });
  const expected = CostEstimate.estimate(box, { standing: 'moyen', city: 'douala' });

  assert.equal(report.comparison.available, true);
  assert.equal(report.comparison.currentLabel, 'Moyen standing');
  assert.equal(report.comparison.lower.id, 'ordinaire');
  assert.equal(report.comparison.higher.id, 'haut');
  assert.equal(report.comparison.current.mid, expected.total.mid);
  assert.ok(report.comparison.lower.deltaMid < 0);
  assert.ok(report.comparison.higher.deltaMid > 0);
  assert.ok(report.drivers.length > 0 && report.drivers.length <= 3);
  assert.deepEqual(report.drivers.map(driver => driver.mid), [...report.drivers.map(driver => driver.mid)].sort((a, b) => b - a));
  assert.ok(report.drivers.every(driver => driver.sharePct >= 0 && driver.sharePct <= 100));
  assert.equal(typeof report.disclaimer, 'string');
});

test('Un prix personnalisé désactive les scénarios de standing sans masquer les autres analyses', () => {
  const report = EstimateDecisionSupport.analyze(box, { profile: 'lefisk', standing: 'moyen', perM2: 310000 });
  assert.equal(report.comparison.available, false);
  assert.match(report.comparison.reason, /personnalisé/);
  assert.ok(report.estimate.total.mid > 0);
  assert.ok(report.drivers.length > 0);
  assert.deepEqual(report.settings.perM2, 310000);
});

test('Les contrôles de métré remontent les chambres sous 7 m² et les pièces de vie sans baie', () => {
  const project = {
    config: { wallHeight: 2.8 },
    walls: [],
    rooms: [{ id: 'small-room', name: 'Chambre 1', bounds: { xMin: 0, xMax: 2, zMin: 0, zMax: 3 }, habitable: true }]
  };
  const report = EstimateDecisionSupport.analyze(project, { standing: 'moyen' });
  assert.ok(report.checks.warnings.some(message => /6\.0 m² < 7 m²/.test(message)));
  assert.ok(report.checks.warnings.some(message => /aucune ouverture vitrée/.test(message)));
  assert.equal(report.checks.errors.length, 0);
  assert.equal(report.checks.details.roomIssues.length, 2);
});

test('Un projet vide reste analysable sans inventer de budget ni de point de contrôle', () => {
  const report = EstimateDecisionSupport.analyze({}, {});
  assert.equal(report.estimate.reference, 0);
  assert.equal(report.estimate.total.mid, 0);
  assert.deepEqual(report.drivers, []);
  assert.equal(report.checks.warnings.length, 0);
});

const PromoterAnalysis = require('../js/promoterAnalysis.js');
const Public = require('./fixtures/public-calculator/moteur.js');
const close = (a, b) => assert.ok(Math.abs(a - b) < 1, `${a} ≠ ${b}`);

test('Courbe en S : croissante, permis au démarrage, dernier point égal à l’enveloppe', () => {
  for (const settings of [{ city: 'douala' }, { city: 'yaounde', standing: 'haut' }, { profile: 'spec', vat: true }]) {
    const e = CostEstimate.estimate(box, settings);
    const flow = EstimateDecisionSupport.cashflow(e);
    assert.equal(flow.points.length, flow.months + 1);
    close(flow.points[0].mid, e.lots.find(l => l.id === 'permis').mid);
    for (const key of ['low', 'mid', 'high']) {
      close(flow.points.at(-1)[key], e.total[key]);
      flow.points.slice(1).forEach((p, i) => assert.ok(p[key] >= flow.points[i][key]));
    }
    close(flow.points.reduce((sum, p) => sum + p.spend, 0), e.total.mid);
  }
  const e = CostEstimate.estimate(box, {});
  assert.equal(EstimateDecisionSupport.cashflow(e, { months: 10 }).months, 10);
  assert.equal(EstimateDecisionSupport.cashflow(e, { months: 999 }).months, 60);
  for (const s of [60, 80, 81, 150, 250, 400, 401]) assert.deepEqual(EstimateDecisionSupport.durationRange(s), Public.durationOf(s));
});

test('Comparateur Éco / Standard / Premium : écarts exacts, aucune gamme inventée', () => {
  const [eco, standard, premium] = EstimateDecisionSupport.compareTiers(box, { standing: 'haut' });
  assert.deepEqual([eco.standing, standard.standing, premium.standing], ['ordinaire', 'moyen', 'haut']);
  close(eco.delta, eco.total.mid - standard.total.mid);
  assert.ok(eco.delta < 0 && premium.delta > 0 && standard.delta === 0);
  close(premium.deltaPct * 100, premium.delta / standard.total.mid * 10000);
  assert.deepEqual([eco.selected, standard.selected, premium.selected], [false, false, true]);
  const spec = EstimateDecisionSupport.compareTiers(box, { profile: 'spec' });
  assert.equal(spec[0].available, false);
  assert.equal(spec[2].available, true);
});

test('Indice de confiance : chaque prix garde son origine et les parts font 100 %', () => {
  const part = (list, id) => list.find(p => p.id === id);
  const base = EstimateDecisionSupport.confidence(CostEstimate.estimate(box, {}));
  close(base.reduce((sum, p) => sum + p.sharePct, 0), 100);
  assert.ok(part(base, 'reference').count > 0 && part(base, 'hypothese').count > 0);
  assert.equal(part(base, 'cabinet').count + part(base, 'saisi').count, 0);
  const typed = CostEstimate.estimate(box, { blockPrice20: 600 });
  assert.equal(typed.materials.find(m => m.id === 'parpaing-20').source, 'Prix saisi dans le projet');
  const cabinet = CostEstimate.estimate(box, { mercuriale: { prices: { concretePrice: 88000 } } });
  const semelles = cabinet.materials.find(m => m.id === 'ba-semelles');
  assert.deepEqual([semelles.priceOrigin, semelles.sourced], ['cabinet', true]);
});

test('Sensibilité ±10 % : sens, symétrie et facteurs sans objet écartés', () => {
  const s = PromoterAnalysis.sensitivity(box, { CostEstimate, promoter: { landCostTotal: 20000000, occupancyRate: 0.95 } });
  const f = id => s.factors.find(x => x.id === id);
  assert.deepEqual(s.factors.map(x => x.id).sort(), ['acier', 'beton', 'foncier', 'occupation', 'vente']);
  for (const id of ['beton', 'acier', 'foncier']) assert.ok(f(id).up.deltaMargin < 0 && f(id).down.deltaMargin > 0, id);
  assert.ok(f('vente').up.deltaMargin > 0 && f('vente').up.deltaYield === 0);
  assert.ok(f('occupation').up.deltaYield > 0 && f('occupation').up.deltaMargin === 0);
  assert.match(f('occupation').note, /100 %/);
  // Terrain +10 % : 2 M, majorés des frais financiers de 4 %.
  assert.ok(Math.abs(f('foncier').up.deltaMargin + 2000000 * 1.04) <= 2000);
  assert.deepEqual(PromoterAnalysis.sensitivity(box, { CostEstimate, promoter: {} }).skipped.map(x => x.id), ['foncier']);
});

test('Graphe structurel : gardé par empreinte géométrique, recalculé si un mur bouge', () => {
  const copy = () => JSON.parse(JSON.stringify(box));
  const first = CostEstimate.structuralGeometry(copy());
  assert.equal(CostEstimate.structuralGeometry({ ...copy(), meta: { name: 'autre' } }), first);
  const moved = copy(); moved.walls[0].to = [11, 0];
  assert.notEqual(CostEstimate.structuralGeometry(moved), first);
  assert.ok(Object.isFrozen(first.spans));
});

test('Bordereau CSV : un nom de projet ne devient jamais une formule', () => {
  const csv = CostEstimate.bordereauCSV(CostEstimate.estimate(box, {}), '=HYPERLINK("http://x","y")');
  assert.match(csv, /"'=HYPERLINK/);
  assert.doesNotMatch(csv, /(^|;|\n)"?[=+@]/);
});
