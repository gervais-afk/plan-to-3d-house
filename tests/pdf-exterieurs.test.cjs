// Vérandas, terrasses, poteaux jumelés et marches lus sur les traits fins d'un plan de CAO.
// Principe : seul ce qui est dessiné est lu ; une ligne de cote ou un bord ouvert n'est jamais pris pour un mur.
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../js/pdfVectorExtract.js'), EditorAI = require('../js/editorAI.js'), PlanGeometry = require('../js/planGeometry.js');
const OPS = X.DEFAULT_OPS;

/** Maison de 6 × 4 m, véranda de 2 m devant (z 4 → 6), poteau jumelé à l'angle gauche, mur plein à droite. */
function plan({ marches = 2, nom = 'Veranda', passage = false, vitrage = false } = {}) {
  const k = X.ptsPerMeterForDenominator(50), H = 842, at = (x, z) => [60 + x * k, H - (60 + z * k)], fnArray = [], argsArray = [], items = [];
  const push = (f, a) => { fnArray.push(f); argsArray.push(a); };
  const line = (x1, z1, x2, z2) => { push(OPS.moveTo, at(x1, z1)); push(OPS.lineTo, at(x2, z2)); push(OPS.stroke, []); };
  const box = (x1, z1, x2, z2) => { push(OPS.setLineWidth, [1.7]); line(x1, z1, x2, z1); line(x2, z1, x2, z2); line(x2, z2, x1, z2); line(x1, z2, x1, z1); };
  const text = (str, x, z) => { const [px, py] = at(x, z); items.push({ str, transform: [8, 0, 0, 8, px, py], width: 0, height: 0 }); };
  box(-0.075, -0.075, 6.075, 0.075); for (const [a, b] of passage ? [[-0.075, 1.2], [2.4, 6.075]] : [[-0.075, 6.075]]) box(a, 3.925, b, 4.075); box(-0.075, 0.075, 0.075, 3.925); box(5.925, 0.075, 6.075, 6.075);
  box(-0.075, 5.775, 0.025, 6.075); box(0.075, 5.775, 0.175, 6.075);
  push(OPS.setLineWidth, [0.24]);
  if (vitrage) for (const z of [3.925, 4.075]) line(1.2, z, 2.4, z);
  line(-0.075, 4.075, -0.075, 6.075 + 0.3 * marches); // côté gauche, ouvert
  for (let i = 0; i <= marches; i++) line(-0.075, 6.075 + 0.3 * i, 6.075, 6.075 + 0.3 * i); // bord du sol, puis marches
  line(4, 4.26, 4, 5.9); text('2,00', 3.85, 5.05); // ligne de cote entre le nom et le mur de droite
  for (let i = 0; i < 4; i++) line(1, 0.6 + i * 0.1, 3, 0.6 + i * 0.1); // meuble au trait fin
  text('Sejour', 3, 2); text(nom, 2, 5);
  return X.extract({ operatorList: { fnArray, argsArray }, textContent: { items }, pageHeightPt: H, ops: OPS, ptsPerMeter: k });
}
const near = (a, b, tol = 0.06) => Math.abs(a - b) <= tol;

test('la véranda est fermée par ses bords dessinés, pas par la ligne de cote', () => {
  const r = plan(), v = r.rooms.find(o => o.name === 'Veranda');
  assert.ok(v?.polygon, 'contour trouvé');
  const xs = v.polygon.map(p => p[0] - 60 / r.ptsPerMeter), zs = v.polygon.map(p => p[1] - 60 / r.ptsPerMeter);
  assert.ok(near(Math.min(...xs), 0) && near(Math.max(...xs), 6) && near(Math.min(...zs), 4) && near(Math.max(...zs), 6), JSON.stringify([xs, zs]));
  assert.equal(r.walls.length, 4, 'aucun mur ajouté sur un bord ouvert');
});

test('deux montants côte à côte donnent un poteau jumelé à sa vraie section', () => {
  const r = plan();
  assert.equal(r.columns.length, 1);
  assert.deepEqual(r.columns[0].parts.map(p => [p.w, p.d]), [[0.1, 0.3], [0.1, 0.3]]);
  const { out } = EditorAI.vectorToProposal(r);
  const parts = PlanGeometry.columnParts(out.columns[0]);
  assert.equal(parts.length, 2);
  assert.ok(near(Math.abs(parts[0].x - parts[1].x), 0.15, 0.01));
  assert.equal(PlanGeometry.columnParts({ ...out.columns[0], size: 0.4 }).length, 1, 'une taille retouchée à la main l’emporte');
});

test('les marches devant le sol fini sont comptées et mesurées', () => {
  const { out } = EditorAI.vectorToProposal(plan());
  assert.equal(out.steps.length, 1);
  assert.deepEqual([out.steps[0].count, out.steps[0].depth, out.steps[0].out], [2, 0.3, [0, 1]]);
  const treads = PlanGeometry.stepTreads(out.steps[0]);
  assert.ok(near(treads[1].zMin - treads[0].zMin, 0.3, 0.001));
});

test('un passage entre le séjour et la véranda devient une porte, à confirmer', () => {
  const r = plan({ passage: true }), doors = r.walls.flatMap(w => w.openings).filter(o => o.type === 'door');
  assert.equal(doors.length, 1);
  assert.ok(near(doors[0].w, 1.2));
  assert.ok(r.toVerify.some(v => /porte retenue/.test(v.reason)));
  const types = plan({ passage: true, vitrage: true }).walls.flatMap(w => w.openings).map(o => o.type);
  assert.deepEqual(types, ['window'], 'deux traits dans le mur : une fenêtre');
});

test('sans marches ni nom d’espace extérieur, rien n’est inventé', () => {
  assert.equal(plan({ marches: 0 }).steps, undefined);
  const r = plan({ nom: 'Texte' });
  assert.equal(r.steps, undefined);
  assert.deepEqual(r.rooms.map(o => o.name), ['Sejour']);
});
