// Historique atomique : projet complet, R+1/R+2 et métadonnées.
const test = require('node:test');
const assert = require('node:assert/strict');
const EditorHistory = require('../js/editorHistory.js');

const LEVEL_ARRAYS = ['walls', 'rooms', 'columns', 'canopies', 'furniture', 'stairwells'];
const clone = value => JSON.parse(JSON.stringify(value));

function projectFixture(suffix = 'avant') {
  const byLevel = level => ({ level, id: `${suffix}-l${level}` });
  return {
    meta: { name: `Villa ${suffix}`, slug: 'villa-historique', architect: 'A. Test', client: 'Famille', revision: suffix, sheets: [{ number: 'A-01', level: 'R+2' }] },
    config: { wallHeight: 2.8, floorHeight: 3, levelHeights: { 1: 2.9, 2: 3.0 }, roofStyle: 'flat', projectCode: `C-${suffix}` },
    levels: [{ id: 0, name: 'RDC' }, { id: 1, name: 'R+1' }, { id: 2, name: 'R+2' }],
    walls: [byLevel(0), byLevel(1), byLevel(2)],
    rooms: [byLevel(0), byLevel(1), byLevel(2)],
    columns: [byLevel(0), byLevel(1), byLevel(2)],
    canopies: [byLevel(0), byLevel(1), byLevel(2)],
    furniture: [byLevel(0), byLevel(1), byLevel(2)],
    stairwells: [byLevel(1), byLevel(2)],
    facade: [{ id: `facade-${suffix}`, material: 'stone' }],
    site: { terrain: { area: 840, reference: suffix } },
    estimate: { currency: 'XAF', marker: suffix },
    customRoot: { audit: { marker: suffix, nested: ['kept', suffix] } }
  };
}

function makeHarness(initialProject, activeLevel = 1) {
  const S = { p: null, levelData: {}, activeLevel, extras: { opaque: { marker: 'extra-before', nested: [1, 2, 3] } }, keepExtras: true,
    undo: [], redo: [], dirty: false, planDataUrl: 'data:image/png;base64,AA==', levelPlanDataUrls: { 1: 'data:image/png;base64,AQ==' }, lastSavedUpdated: '2026-12-01T00:00:00Z' };
  const calls = { panel: 0, draw: 0, tabs: 0, image: [] };
  function putProject(project, selectedLevel = 0) {
    S.p = clone(project);
    S.activeLevel = selectedLevel;
    S.levelData = {};
    for (const key of LEVEL_ARRAYS) {
      for (const item of S.p[key] || []) {
        const level = String(Number(item.level) || 0);
        if (!S.levelData[level]) S.levelData[level] = Object.fromEntries(LEVEL_ARRAYS.map(name => [name, []]));
        S.levelData[level][key].push(item);
      }
    }
    if (!S.levelData[selectedLevel]) S.levelData[selectedLevel] = Object.fromEntries(LEVEL_ARRAYS.map(key => [key, []]));
    for (const key of LEVEL_ARRAYS) S.p[key] = S.levelData[selectedLevel][key];
    S.extras = { opaque: { marker: `extra-${project.meta.revision}`, nested: [1, 2, 3] }, projectRoot: clone(project.customRoot) };
    S.keepExtras = true;
  }
  putProject(initialProject, activeLevel);
  const history = EditorHistory.create({
    S, $: () => null, allLevelItems: key => Object.values(S.levelData).flatMap(data => data[key] || []),
    slugify: value => String(value || ''), toProjectJson: () => clone(S.p),
    setSaveState: message => { S.saveMessage = message; }, refreshPanel: () => { calls.panel++; }, draw: () => { calls.draw++; },
    toast: message => { S.toastMessage = message; }, LEVEL_ARRAYS,
    syncLevelTabs: () => { calls.tabs++; }, loadPlanImage: url => { calls.image.push(url); },
    loadProject: (project) => { putProject(project, 0); S.undo = []; S.redo = []; S.dirty = false; }
  });
  return { S, history, calls };
}

test('Undo/Redo restaure atomiquement R+1/R+2, métadonnées, niveaux et extras', () => {
  const harness = makeHarness(projectFixture('avant'), 1);
  const { S, history } = harness;
  const before = JSON.parse(history.snapshot());
  const next = projectFixture('apres');
  next.meta.client = 'Nouveau client';
  next.furniture.find(item => item.level === 2).id = 'meuble-R2-modifie';
  next.stairwells.push({ level: 2, id: 'trémie-R2-ajoutée' });
  next.customRoot.audit.nested.push('nouvelle valeur');

  assert.equal(history.applyProjectToEditorWithUndo(next, 'Patch testé'), true);
  assert.equal(S.activeLevel, 0, 'le nouveau projet est chargé depuis son RDC');
  assert.equal(S.levelData[2].furniture[0].id, 'meuble-R2-modifie');
  assert.equal(S.levelData[2].stairwells.at(-1).id, 'trémie-R2-ajoutée');
  assert.equal(S.p.meta.client, 'Nouveau client');
  assert.equal(S.p.config.projectCode, 'C-apres');
  assert.equal(S.undo.length, 1);
  const after = JSON.parse(history.snapshot());

  assert.equal(history.undo(), true);
  assert.deepEqual(JSON.parse(history.snapshot()), before, 'Undo restitue chaque niveau et toutes les métadonnées, y compris extras');
  assert.equal(S.activeLevel, 1);
  assert.equal(S.levelData[1].rooms[0].id, 'avant-l1');
  assert.equal(S.levelData[2].furniture[0].id, 'avant-l2');
  assert.equal(S.p.meta.client, 'Famille');
  assert.equal(S.extras.opaque.marker, 'extra-avant');
  assert.equal(S.undo.length, 0);
  assert.equal(S.redo.length, 1);

  assert.equal(history.redo(), true);
  assert.deepEqual(JSON.parse(history.snapshot()), after, 'Redo restitue fidèlement le projet R+1/R+2 après patch');
  assert.equal(S.activeLevel, 0);
  assert.equal(S.levelData[2].furniture[0].id, 'meuble-R2-modifie');
  assert.equal(S.p.meta.client, 'Nouveau client');
  assert.equal(S.extras.projectRoot.audit.nested.at(-1), 'nouvelle valeur');
});

test('restauration invalide ne modifie pas l’état courant', () => {
  const { history } = makeHarness(projectFixture('stable'), 2);
  const before = history.snapshot();
  assert.throws(() => history.restore(JSON.stringify({ editorHistoryVersion: 1, project: {}, levelData: {}, activeLevel: 2 })), /incomplet|absentes/i);
  assert.deepEqual(JSON.parse(history.snapshot()), JSON.parse(before));
});

test('instantané historique mono-niveau reste lisible pour compatibilité', () => {
  const { S, history } = makeHarness(projectFixture('legacy'), 1);
  const legacy = clone(S.p);
  legacy.meta.name = 'Instantané ancien';
  legacy.rooms = [{ id: 'ancien-R1', level: 1 }];
  history.restore(JSON.stringify(legacy));
  assert.equal(S.p.meta.name, 'Instantané ancien');
  assert.equal(S.levelData[1].rooms[0].id, 'ancien-R1');
  assert.equal(S.levelData[2].rooms[0].id, 'legacy-l2', 'les anciens snapshots ne détruisent pas les autres niveaux');
});
