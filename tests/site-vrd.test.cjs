const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const SiteVrd = require('../js/siteVrd.js');
const CostEstimate = require('../js/costEstimate.js');
const CodeCompliance = require('../js/codeCompliance.js');
const ApdDossier = require('../js/apdDossier.js');
const EditorLoad = require('../js/editorLoad.js');
const EditorExport = require('../js/editorExport.js');

const villa = JSON.parse(fs.readFileSync(path.join(__dirname, '../projects/villa-serena/project.json'), 'utf8'));

test('SiteVrd.suggestSite et computeSetbacks calculent parcelle, CES et retraits réels', () => {
  const site = SiteVrd.suggestSite(villa);
  assert.ok(site.parcel.xMax > site.parcel.xMin);
  assert.ok(site.fence.enabled);
  assert.ok(site.paving.length >= 1);
  assert.ok(site.sanitation.septicTank && site.sanitation.soakaway);

  const sb = SiteVrd.computeSetbacks(site, villa);
  assert.ok(sb.plotArea > 200);
  assert.ok(sb.ces > 0 && sb.ces < 1);
  assert.equal(sb.setbacks.front, 5);
  assert.equal(sb.setbacks.minSide, 3);
});

test('SiteVrd.computeQuantities chiffre clôture (hors largeur portail), pavés et fosse en FCFA', () => {
  const site = {
    parcel: { xMin: 0, xMax: 20, zMin: 0, zMax: 25 },
    fence: { enabled: true, height: 2.0, thick: 0.2, gateSide: 'south', gateWidth: 4.0, gateAt: 0.5 },
    paving: [{ name: 'Cour', xMin: 6, xMax: 14, zMin: 20, zMax: 25 }],
    sanitation: { septicTank: true, soakaway: true, x: 18, z: 22, users: 6 }
  };
  const q = SiteVrd.computeQuantities(site);
  assert.equal(q.plotArea, 500);
  // Périmètre 90 m - portail 4 m = 86 ml ; × 2 m = 172 m²
  assert.equal(q.fenceLength, 86);
  assert.equal(q.fenceArea, 172);
  assert.equal(q.pavingArea, 40);
  assert.ok(q.totalCost > 0);
  assert.equal(q.items.length, 5);
});

test('CostEstimate, CodeCompliance et ApdDossier exploitent project.site sans régresser sans site', () => {
  const withoutSite = CostEstimate.estimate(villa, villa.estimate);
  assert.equal(withoutSite.vrd, null);

  const site = SiteVrd.suggestSite(villa);
  const withSite = { ...villa, site };
  const est = CostEstimate.estimate(withSite, withSite.estimate);
  assert.ok(est.vrd && est.vrd.totalCost > 0);
  const extAnnex = est.annexes.find(a => a.id === 'exterieurs');
  assert.ok(extAnnex && extAnnex.label.includes('VRD métrés sur parcelle'));
  assert.equal(extAnnex.low, est.vrd.lowCost);

  const permit = CodeCompliance.checkCameroonPermit(withSite);
  assert.ok(!permit.warnings.some(w => w.rule === 'Parcelle'), 'parcelle renseignée');

  const apd = ApdDossier.evaluate({ project: withSite });
  const pc02 = apd.pieces.find(p => p.code === 'PC-02');
  assert.equal(pc02.status, 'ready');
  assert.ok(pc02.detail.includes('Parcelle'));
});

test('EditorLoad et EditorExport préservent project.site en aller-retour', () => {
  const site = SiteVrd.suggestSite(villa);
  const loaded = EditorLoad.normalizeProject({ ...villa, site }, {
    emptyProject: () => ({ meta: { name: 'P', slug: 'p' }, config: { wallHeight: 2.8, floorHeight: 3 }, walls: [], rooms: [], columns: [], canopies: [], furniture: [], stairwells: [] }),
    levelMeta: lvl => ({ id: lvl, name: lvl ? `Étage ${lvl}` : 'RDC', elevation: lvl * 3 }),
    wallLen: w => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]),
    polyBounds: poly => ({ xMin: 0, xMax: 1, zMin: 0, zMax: 1 }),
    LEVEL_ARRAYS: ['walls', 'rooms', 'columns', 'canopies', 'furniture', 'stairwells']
  });
  assert.ok(loaded.project.site && loaded.project.site.parcel);
  const exported = EditorExport.create({
    S: { p: loaded.project, levelData: loaded.levelData, extras: null, keepExtras: false },
    allLevelItems: k => loaded.project[k] || [],
    levelMeta: lvl => ({ id: lvl, name: lvl ? `Étage ${lvl}` : 'RDC', elevation: lvl * 3 }),
    polyBounds: () => ({ xMin: 0, xMax: 1, zMin: 0, zMax: 1 }),
    r2: v => Math.round(v * 100) / 100
  }).toProjectJson('2026-12-10T10:00:00Z');
  assert.deepEqual(exported.site, loaded.project.site);
});
