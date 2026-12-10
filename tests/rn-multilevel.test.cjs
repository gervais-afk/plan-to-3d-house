const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const { openEditor, demoProject } = require('./helpers/editorHarness.cjs');
const BIMExport = require('../js/bimExport.js');
const CostEstimate = require('../js/costEstimate.js');

const villa = demoProject('villa-serena');

test('R+N : ajouter un étage (R+2) et dupliquer un étage dans l’éditeur conservent l’alignement et l’export', () => {
  const ed = openEditor(villa, { realHouseAuto: true });
  const api = ed.api;
  const rdcWalls = api.S.p.walls.length;
  const rdcRooms = api.S.p.rooms.length;
  assert.ok(rdcWalls > 0 && rdcRooms > 0);

  // Duplication RDC → Étage 1
  const lvl1 = api.duplicateActiveLevel();
  assert.equal(lvl1, 1);
  assert.equal(api.S.activeLevel, 1);
  assert.equal(api.S.p.walls.length, rdcWalls);
  assert.equal(api.S.p.rooms.length, rdcRooms);
  assert.ok(api.S.p.walls.every(w => w.level === 1));

  // Poser une trémie à Étage 1 puis dupliquer Étage 1 → Étage 2 (R+2)
  api.S.p.stairwells.push({ name: 'Trémie', level: 1, xMin: 0, xMax: 3, zMin: 0, zMax: 2.2 });
  const lvl2 = api.duplicateActiveLevel();
  assert.equal(lvl2, 2);
  assert.equal(api.S.activeLevel, 2);
  assert.equal(api.S.p.walls.length, rdcWalls);
  assert.equal(api.S.p.stairwells.length, 1);
  assert.equal(api.S.p.stairwells[0].level, 2);

  // Ajouter R+3 via addNextLevel et vérifier switchLevel(2)
  const lvl3 = api.addNextLevel();
  assert.equal(lvl3, 3);
  assert.equal(api.S.activeLevel, 3);
  api.switchLevel(2);
  assert.equal(api.S.activeLevel, 2);

  // Export complet : niveaux 0, 1, 2 peuplés, élévations cohérentes et BIMExport/CostEstimate compatibles R+2
  const exported = JSON.parse(JSON.stringify(api.toProjectJson('2026-12-10T10:00:00Z')));
  assert.equal(exported.levels.length, 3, `levels=${exported.levels.length}`);
  assert.equal(exported.levels[2].id, 2);
  assert.equal(exported.levels[2].elevation, 6);

  const ifc = BIMExport.exportToIFC(exported);
  assert.equal((ifc.match(/IFCBUILDINGSTOREY/g) || []).length, 3); // niveaux 0, 1, 2 porteurs d'éléments

  const est = CostEstimate.estimate(exported, {});
  assert.equal(est.quantities.levels, 3);
  assert.ok(est.quantities.habitable > CostEstimate.estimate(villa, {}).quantities.habitable * 2.5);
});
