// Mode « Présenter au client » : montants montrés et maquette de chantier.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
global.LevelHeights = require('../js/levelHeights.js');
global.PlanGeometry = require('../js/planGeometry.js');
global.FacadeElements = require('../js/facadeElements.js');
const THREE = require('../assets/vendor/three/three.min.js');
const C = require('../js/costEstimate.js');
const PdfIdentity = require('../js/pdfIdentity.js');
const BuildShow = require('../js/buildShow.js');
const BuildShowModel = require('../js/buildShowModel.js');

const load = slug => JSON.parse(fs.readFileSync(path.join(root, 'projects', slug, 'project.json'), 'utf8'));
const estimate = project => C.estimate(project, C.projectSettings(project, project.estimate));
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 1, `${message} : ${a} au lieu de ${b}`);

for (const slug of ['residence-verandas', 'villa-serena']) {
  test(`${slug} : le montant final est celui du devis, et le détail tombe juste`, () => {
    const e = estimate(load(slug)), tax = PdfIdentity.vatAmounts(e), steps = BuildShow.timeline(e, tax), last = steps[steps.length - 1];
    assert.equal(steps.length, 6);
    const expected = tax ? tax.works.ttc : e.total;
    for (const key of ['low', 'mid', 'high']) near(last.total[key], expected[key], key);
    near(last.rows.reduce((sum, [, value]) => sum + value, 0), last.total.mid, 'somme des lignes');
    if (e.overall) near(last.overall.mid, (tax ? tax.overall.ttc : e.overall).mid, 'budget global');
  });

  test(`${slug} : la maquette part du terrain nu et finit complète, dans l'ordre du chantier`, () => {
    const project = load(slug), before = JSON.stringify(project), model = BuildShowModel.build(THREE, project);
    assert.equal(JSON.stringify(project), before, 'le projet ne doit pas être modifié');
    model.apply(0);
    assert.ok(model.parts.every(p => !p.object.visible), 'rien de construit au départ');
    model.apply(6);
    assert.ok(model.parts.every(p => p.object.visible), 'tout est construit à la fin');
    model.parts.forEach(p => assert.ok(p.from >= 0 && p.to <= 1 + 1e-9 && p.to > p.from, `étape ${p.stage} : ${p.from} à ${p.to}`));
    // Retour en arrière avec le curseur : pas de toit sans murs
    model.apply(1.5);
    assert.ok(model.parts.filter(p => p.stage >= BuildShowModel.STAGE.roof).every(p => !p.object.visible));
    model.root.traverse(o => { if (o.isMesh) assert.ok([...o.geometry.attributes.position.array].every(Number.isFinite)); });
    model.dispose();
  });
}

test('Montant à l’instant t : part de zéro, monte sans reculer, juste à chaque arrêt', () => {
  const e = estimate(load('residence-verandas')), steps = BuildShow.timeline(e, PdfIdentity.vatAmounts(e));
  assert.equal(BuildShow.amountAt(steps, 0), 0);
  steps.forEach((s, i) => near(BuildShow.amountAt(steps, i + 1), s.total.mid, s.id));
  for (let t = 0.05, last = 0; t <= 6; t += 0.05) { const v = BuildShow.amountAt(steps, t); assert.ok(v >= last); last = v; }
  assert.deepEqual([0, 0.5, 1, 1.01, 6].map(t => BuildShow.stepAt(steps, t)), [0, 0, 0, 1, 5]);
});

test('TVA déjà comprise : aucune ligne de TVA ajoutée', () => {
  const project = load('villa-serena'), e = C.estimate(project, C.projectSettings(project, { ...project.estimate, profile: 'specifications', vat: true }));
  const steps = BuildShow.timeline(e, null), last = steps[steps.length - 1];
  assert.ok(!last.rows.some(([label]) => /TVA/.test(label)));
  near(last.total.mid, e.total.mid, 'total');
});

test('Les prix internes du cabinet ne sont jamais lus par la présentation', () => {
  const src = fs.readFileSync(path.join(root, 'js/buildShow.js'), 'utf8');
  assert.doesNotMatch(src, /materials\b|coverage|unitPrice|crossCheck|CabinetPrices/);
});

test('Plan incomplet : murs vides, ouvertures partielles et toit simple sont acceptés', () => {
  const model = BuildShowModel.build(THREE, {
    config: {}, rooms: [{ level: 0, bounds: { xMin: 0, xMax: 4, zMin: 0, zMax: 3 } }],
    walls: [{ from: [0, 0], to: [4, 0], type: 'ext', openings: [{ type: 'window', at: 1 }, { type: 'passage', at: 3, w: 0.9 }] }, { from: [1, 1], to: [1, 1] }, {}],
    canopies: [{ type: 'hip', xMin: -0.5, xMax: 4.5, zMin: -0.5, zMax: 3.5, y: 2.8 }]
  });
  assert.equal(model.apply(6), true);
  assert.equal(model.apply(6), false, 'rien ne bouge si le temps ne change pas');
});
