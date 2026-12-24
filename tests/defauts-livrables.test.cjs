// Défauts trouvés en filmant l'application : chacun a son garde-fou ici.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { openEditor } = require('./helpers/editorHarness.cjs');
const BIMExport = require('../js/bimExport.js');
const CostEstimate = require('../js/costEstimate.js');
const verandas = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../projects/residence-verandas/project.json'), 'utf8'));
const wall = (from, to, type = 'ext') => ({ from, to, type, thick: type === 'ext' ? 0.25 : 0.15, openings: [] });

test('Déplacer une cloison déplace le bord des deux pièces qui la touchent', () => {
  const ed = openEditor({
    meta: { name: 'A', slug: 'a' }, config: { wallHeight: 2.8, floorHeight: 3 },
    walls: [wall([0, 0], [6, 0]), wall([6, 0], [6, 3]), wall([6, 3], [0, 3]), wall([0, 3], [0, 0]), wall([3, 0], [3, 3], 'int')],
    rooms: [
      { id: 'a', name: 'A', level: 0, bounds: { xMin: 0, xMax: 3, zMin: 0, zMax: 3 }, habitable: true },
      { id: 'b', name: 'B', level: 0, bounds: { xMin: 3, xMax: 6, zMin: 0, zMax: 3 }, habitable: true }
    ], columns: [], canopies: [], furniture: [], stairwells: []
  }, { realHouseAuto: true });
  ed.pointer('mousedown', 3, 1.5); ed.pointer('mousemove', 4, 1.5); ed.pointer('mouseup', 4, 1.5);
  assert.equal(ed.api.S.p.walls[4].from[0], 4);
  assert.equal(ed.api.S.p.rooms[0].bounds.xMax, 4);
  assert.equal(ed.api.S.p.rooms[1].bounds.xMin, 4);
  assert.equal(ed.api.S.p.rooms[0].bounds.xMin, 0);
});

test('Estimation : une toiture en pente dessinée n’est pas chiffrée en dalle', () => {
  assert.equal(CostEstimate.projectSettings(verandas()).roofType, 'aluzinc');
  assert.equal(CostEstimate.projectSettings({ canopies: [{ type: 'slab' }] }).roofType, 'dalle');
  assert.equal(CostEstimate.projectSettings(verandas(), { roofType: 'galva' }).roofType, 'galva', 'le choix de l’utilisateur prime');
});

test('Modules lexicaux (navigateur) : devis, permis et livrables trouvent leurs dépendances', () => {
  for (const [file, dep] of [['devisPdf', 'CostEstimate'], ['apdDossier', 'TechnicalDrawings'], ['deliverableChecklist', 'PdfIdentity'], ['deliverableChecklist', 'FacadeElements'], ['validationPvPdf', 'CostEstimate']]) {
    const src = fs.readFileSync(path.join(__dirname, `../js/${file}.js`), 'utf8');
    const start = src.indexOf('  function resolveDep('), end = src.indexOf('\n  }', start) + 4;
    const got = vm.runInNewContext(`const ${dep} = { ok: true }; (function (root) { ${src.slice(start, end)}; return resolveDep(null, '${dep}', '${dep}', null); })({})`);
    assert.equal(got?.ok, true, `${file} → ${dep}`);
  }
});

test('PDF : « œ » devient « oe » au lieu de disparaître', () => {
  // Devis et livrables à la charte : police embarquée, « œ » s'imprime tel quel (tests/livrables-pdf.test.cjs).
  for (const file of ['apdDossier', 'promoterAnalysis', 'validationPvPdf']) {
    assert.match(fs.readFileSync(path.join(__dirname, `../js/${file}.js`), 'utf8'), /replace\(\/œ\/g, 'oe'\)/, file);
  }
});

test('IFC : références résolues, deux niveaux, murs, dalles et trémie des Vérandas', () => {
  const p = verandas(), ifc = BIMExport.exportToIFC(p);
  const ids = new Set([...ifc.matchAll(/^#(\d+)=/gm)].map(m => m[1]));
  const lost = [...ifc.matchAll(/#(\d+)/g)].filter(m => !ids.has(m[1]));
  assert.equal(lost.length, 0);
  const count = name => (ifc.match(new RegExp(`=${name}\\(`, 'g')) || []).length;
  assert.equal(count('IFCBUILDINGSTOREY'), 2);
  assert.equal(count('IFCWALLSTANDARDCASE'), p.walls.length);
  assert.equal(count('IFCSLAB'), p.rooms.length);
  assert.equal(count('IFCRELVOIDSELEMENT'), count('IFCOPENINGELEMENT'));
  assert.match(ifc, /Tr\\X2\\00E9\\X0\\mie/);
  assert.ok([...ifc.matchAll(/\('([0-9A-Za-z_$]{22})'/g)].every(m => m[1].length === 22));
});
