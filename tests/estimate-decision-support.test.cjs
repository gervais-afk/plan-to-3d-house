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
