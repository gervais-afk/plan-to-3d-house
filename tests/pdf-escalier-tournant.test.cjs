// Escalier en U à marches tournantes, cloison fine entre ses volées et pièces ouvertes sur son pied.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const X = require('../js/pdfVectorExtract.js'), EditorAI = require('../js/editorAI.js');
const OPS = X.DEFAULT_OPS;

/** Hall (x < 1,5), cage de 2 m, magasin (x > 3,65) ; la cloison de 5 cm partage l'espace devant l'escalier. */
function plan({ cloison = true, tournant = true, miroir = false } = {}) {
  const k = X.ptsPerMeterForDenominator(50), H = 842, at = (x, z) => [60 + (miroir ? 5 - x : x) * k, H - (60 + z * k)], fnArray = [], argsArray = [], items = [];
  const push = (f, a) => { fnArray.push(f); argsArray.push(a); };
  const line = (x1, z1, x2, z2) => { push(OPS.moveTo, at(x1, z1)); push(OPS.lineTo, at(x2, z2)); push(OPS.stroke, []); };
  const box = (x1, z1, x2, z2) => { line(x1, z1, x2, z1); line(x2, z1, x2, z2); line(x2, z2, x1, z2); line(x1, z2, x1, z1); };
  const text = (str, x, z) => { const [px, py] = at(x, z); items.push({ str, transform: [8, 0, 0, 8, px, py], width: 0, height: 0 }); };
  push(OPS.setLineWidth, [1.7]);
  box(-0.075, -0.075, 5.075, 0.075); box(-0.075, 3.05, 5.075, 3.2); box(-0.075, 0.075, 0.075, 3.05); box(4.925, 0.075, 5.075, 3.05);
  box(1.425, 0.075, 1.575, 2); box(3.575, 0.075, 3.725, 2);
  if (cloison) { line(2.55, 1, 2.55, 3.05); line(2.6, 1, 2.6, 3.05); }
  push(OPS.setLineWidth, [0.24]);
  const z = i => 1.875 - i * 0.25;
  const numeros = tournant
    ? [[1.7, z(0)], [1.7, z(1)], [1.7, z(2)], [1.7, z(3)], [1.7, 0.6], [1.75, 0.25], [2.3, 0.2], [2.8, 0.2], [3.35, 0.25], [3.45, 0.6], [3.45, z(3)], [3.45, z(2)], [3.45, z(1)], [3.45, z(0)]]
    : [...Array.from({ length: 6 }, (_, i) => [1.7, z(i)]), ...Array.from({ length: 6 }, (_, i) => [3.45, z(5 - i)])];
  if (!tournant) numeros.splice(6, 0, [2.55, 0.3]);
  numeros.forEach(([x, zz], i) => text(String(i + 1), x, zz));
  for (let i = 0; i < 4; i++) { line(1.575, 2 - i * 0.25, 2.45, 2 - i * 0.25); line(2.65, 2 - i * 0.25, 3.575, 2 - i * 0.25); }
  for (let i = 0; i < 4; i++) line(0.3, 2.4 + i * 0.1, 1.1, 2.4 + i * 0.1); // meuble au trait fin
  text('Hall', 0.7, 1.5); text('Magasin', 4.3, 1.5);
  const r = X.extract({ operatorList: { fnArray, argsArray }, textContent: { items }, pageHeightPt: H, ops: OPS, ptsPerMeter: k });
  const x = v => (miroir ? 5 - (v - 60 / k) : v - 60 / k);
  return { r, x };
}
const near = (a, b, tol = 0.06) => Math.abs(a - b) <= tol;
const aire = p => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);
const HouseAuto = (() => {
  const c = { console, Math, JSON }; c.window = c; vm.createContext(c);
  for (const f of ['levelHeights.js', 'houseDataCore.js', 'projectLoader.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), c);
  return c.HouseAuto;
})();

test('la cloison fine entre les volées est lue à sa vraie épaisseur et signalée', () => {
  const { r, x } = plan(), fines = r.walls.filter(w => w.thick < 0.08);
  assert.equal(fines.length, 1);
  assert.ok(near(fines[0].thick, 0.05, 0.005) && near(x(fines[0].from[0]), 2.575, 0.01));
  assert.ok(r.toVerify.some(v => /Cloison fine de 5 cm/.test(v.reason)));
  assert.equal(plan({ cloison: false }).r.walls.filter(w => w.thick < 0.08).length, 0);
});

test('le hall et le magasin comprennent chacun leur côté du pied de l’escalier, jamais les marches', () => {
  for (const miroir of [false, true]) {
    const { r, x } = plan({ miroir }), piece = n => r.rooms.find(o => o.name === n).polygon;
    // 1,5 × 3,125 + 1,125 × 1,075 (axes des murs)
    assert.ok(near(aire(piece('Hall')), 5.9, 0.12), `hall ${aire(piece('Hall'))}`);
    assert.ok(near(aire(piece('Magasin')), 5.43, 0.12), `magasin ${aire(piece('Magasin'))}`);
    assert.ok(piece('Magasin').some(p => near(x(p[0]), 2.575)), 'le magasin s’arrête à la cloison');
  }
});

test('marches tournantes ou palier : la forme suit les numéros, du bon côté, avec le nombre de marches du plan', () => {
  for (const miroir of [false, true]) {
    const { r } = plan({ miroir }), s = r.stairs[0];
    assert.deepEqual([s.stairType, s.dir, !!s.mirror, s.steps], ['returnWinder', '-z', miroir, 14]);
    const [well] = EditorAI.vectorToProposal(r, { level: 1 }).out.stairwells;
    assert.deepEqual([well.stairType, well.dir, !!well.mirror], ['returnWinder', '-z', miroir]);
    assert.ok(HouseAuto.stairFits(well));
    const g = HouseAuto.stairGeometry(well, 3), treads = g.flights.flatMap(f => f.treads);
    assert.equal(treads.length, 14);
    assert.ok(treads.filter(t => t.poly).length >= 3, 'des marches tournent');
    const milieu = (well.xMin + well.xMax) / 2, premiere = (treads[0].xMin + treads[0].xMax) / 2;
    assert.equal(premiere < milieu, well.path[0][0] < milieu, 'la montée part du côté de la marche 1');
  }
  assert.equal(plan({ tournant: false }).r.stairs[0].stairType, 'return');
});

test('sous un escalier sans pièce nommée, la 3D pose un sol ; dans une pièce, rien n’est doublé', () => {
  const { unnamedStairFloors } = require('../js/planGeometry.js');
  const room = (xMin, xMax) => ({ level: 0, bounds: { xMin, xMax, zMin: 0, zMax: 4 } }), stairwells = [{ level: 1, xMin: 3, xMax: 5, zMin: 0, zMax: 2 }];
  const [sol] = unnamedStairFloors({ rooms: [room(0, 3)], stairwells });
  assert.deepEqual([sol.level, sol.bounds.xMin, sol.bounds.xMax, sol.habitable], [0, 3, 5, false]);
  assert.equal(unnamedStairFloors({ rooms: [room(0, 6)], stairwells }).length, 0);
  assert.equal(unnamedStairFloors({ rooms: [], stairwells }).length, 0);
});
