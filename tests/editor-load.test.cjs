// Chargement d'un projet dans l'éditeur : formats anciens ou incomplets normalisés sans perte.
// Écrit avant l'extraction de loadProject (js/editorLoad.js) et vert à chaque étape.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openEditor } = require('./helpers/editorHarness.cjs');

const STAMP = '2026-12-02T00:00:00.000Z';
const plain = value => JSON.parse(JSON.stringify(value));

/** Charge un projet et renvoie l'état normalisé de l'éditeur et l'export. */
function load(project, options = { keepExtras: true }) {
  const ed = openEditor(null, { realHouseAuto: true });
  ed.api.loadProject(project, options);
  return { ed, S: ed.api.S, out: plain(ed.api.toProjectJson(STAMP)) };
}

const legacy = () => ({
  meta: { name: 'Ancien projet' },
  config: {},
  walls: [
    // Ancien format : une seule ouverture `opening` avec `pos` (fraction du mur), sans épaisseur ni type
    { from: [0, 0], to: [4, 0], opening: { type: 'door', pos: 0.25, w: 0.9, h: 2.1 } },
    { from: [4, 0], to: [4, 3], type: 'ext', level: '1' }
  ],
  rooms: [
    { id: 'a', name: 'A', bounds: { xMin: 0, xMax: 4, zMin: 0, zMax: 3 } },
    { id: 'b', name: 'B', level: 1, poly: [[0, 0], [2, 0], [2, 2], [0, 2]], habitable: false }
  ],
  columns: [{ x: 1, z: 1 }],
  stairwells: [{ x: 1, z: 1, w: 1, d: 3 }],
  furniture: [
    // Ancien repère « monde » : un quart de tour échangeait largeur et profondeur
    { name: 'Lit', x: 1, z: 1, w: 2, d: 1.4, h: 0.5, rotY: Math.PI / 2 },
    { name: 'Étagère', x: 2, z: 1, w: 1, d: 0.3, h: 1.8, y: 1.2, dims: 'local' }
  ],
  totals: { habitable: 12 },
  garden: { trees: 3 },
  tourPlanVersion: 'pas-hexa'
});

test('Murs anciens : ouverture unique convertie, épaisseur et type par défaut, niveau numérique', () => {
  const { out } = load(legacy());
  const [first, second] = out.walls;
  assert.equal(first.type, 'int');
  assert.equal(first.thick, 0.15);
  assert.equal(first.openings.length, 1);
  assert.equal(first.openings[0].at, 1, 'pos 0,25 sur 4 m → 1 m');
  assert.equal(first.openings[0].pos, undefined);
  assert.equal(first.openings[0].hinge, 'start');
  assert.equal(second.thick, 0.25, 'mur extérieur : 25 cm');
  assert.equal(second.level, 1);
});

test('Pièces, poteaux et trémies : valeurs par défaut et niveaux', () => {
  const { out } = load(legacy());
  const [a, b] = out.rooms;
  assert.equal(a.floorType, 'parquet');
  assert.equal(a.habitable, true);
  assert.equal(a.level, 0);
  assert.deepEqual(b.bounds, { xMin: 0, xMax: 2, zMin: 0, zMax: 2 }, 'emprise recalculée depuis le polygone');
  assert.equal(b.habitable, false);
  assert.equal(out.columns[0].level, 0);
  assert.equal(out.stairwells[0].level, 1, 'une trémie est au moins à l’étage 1');
});

test('Mobilier ancien : dimensions ramenées au repère local, hauteur conservée', () => {
  const { out } = load(legacy());
  const bed = out.furniture.find(f => f.name === 'Lit');
  assert.deepEqual([bed.w, bed.d], [1.4, 2], 'quart de tour en repère monde : largeur et profondeur échangées');
  assert.equal(bed.dims, 'local');
  assert.equal(bed.y, 0.25, 'sans y : posé au sol (h / 2)');
  const shelf = out.furniture.find(f => f.name === 'Étagère');
  assert.deepEqual([shelf.w, shelf.d], [1, 0.3], 'déjà local : inchangé');
  assert.equal(shelf.y, 1.2);
});

test('Niveaux : chaque élément rangé à son étage, étage 0 actif', () => {
  const { S } = load(legacy());
  assert.equal(S.activeLevel, 0);
  assert.deepEqual(plain(S.p.walls.map(w => w.level)), [0]);
  assert.equal(S.levelData[1].walls.length, 1);
  assert.equal(S.levelData[1].rooms.length, 1);
  assert.equal(S.levelData[1].stairwells.length, 1);
  assert.equal(S.dirty, false);
  assert.deepEqual(plain([S.undo.length, S.redo.length]), [0, 0], 'historique remis à zéro');
});

test('Métadonnées et réglages : booléens forcés, valeurs par défaut, toiture filtrée', () => {
  const p = legacy();
  p.meta.clientVisible = 'oui';
  p.config.roofStyle = 'coupole';
  const { out } = load(p);
  assert.equal(out.meta.clientVisible, false);
  assert.equal(out.config.wallHeight, 2.8);
  assert.equal(out.config.floorHeight, 3);
  assert.equal(out.config.roofStyle, undefined, 'style de toiture inconnu ignoré');
  p.config.roofStyle = 'hip';
  assert.equal(load(p).out.config.roofStyle, 'hip');
});

test('Éléments hors éditeur : conservés avec keepExtras, totaux recalculés jamais recopiés', () => {
  const kept = load(legacy(), { keepExtras: true }).out;
  assert.deepEqual(kept.garden, { trees: 3 });
  assert.equal(kept.totals, undefined);
  const dropped = load(legacy(), { keepExtras: false }).out;
  assert.equal(dropped.garden, undefined, 'sans keepExtras, les éléments hors éditeur ne sont pas réécrits');
});

test('Parcours : version du plan acceptée seulement au format attendu', () => {
  const p = legacy();
  p.tourWaypoints = [{ pos: [0, 1.65, 0], look: [1, 1.3, 0], fov: 60 }, { pos: [2, 1.65, 0], look: [3, 1.3, 0], fov: 60 }];
  assert.equal(load(p).out.tourPlanVersion, undefined, '« pas-hexa » rejeté');
  p.tourPlanVersion = 'abcd1234';
  assert.equal(load(p).out.tourPlanVersion, 'abcd1234');
});

test('Le projet fourni n’est jamais modifié par le chargement', () => {
  const p = legacy();
  const before = JSON.stringify(p);
  load(p);
  assert.equal(JSON.stringify(p), before);
});

test('normalizeProject seul : fonction pure, étages au-delà de 1 rangés, architecte du cabinet par défaut', () => {
  const EditorLoad = require('../js/editorLoad.js');
  const G = require('../js/editorGeometry.js');
  const LEVEL_ARRAYS = ['walls', 'rooms', 'columns', 'canopies', 'furniture', 'stairwells'];
  const deps = {
    emptyProject: () => ({ meta: { name: 'NOUVEAU PROJET' }, config: { wallHeight: 2.8, floorHeight: 3, planImage: null }, walls: [], rooms: [], columns: [], canopies: [], furniture: [], stairwells: [] }),
    levelMeta: level => ({ id: level, elevation: level * 3 }),
    wallLen: G.wallLen, polyBounds: G.polyBounds, LEVEL_ARRAYS, cabinetArchitect: 'Atelier Nkoa'
  };
  const input = { meta: { name: 'Tour' }, walls: [{ from: [0, 0], to: [1, 0], level: 2 }], levels: [{ id: 0 }, { id: 1 }, { id: 2 }], extra: 1 };
  const before = JSON.stringify(input);
  const { project, levelData, extras } = EditorLoad.normalizeProject(input, deps);
  assert.equal(JSON.stringify(input), before, 'entrée intacte');
  assert.equal(levelData[2].walls.length, 1, 'un étage 2 est créé à la demande');
  assert.equal(levelData[0].walls.length, 0);
  assert.equal(project.meta.architect, 'Atelier Nkoa');
  assert.deepEqual(project.levels.map(l => l.id), [0, 1, 2], 'niveaux fournis conservés');
  assert.deepEqual(extras, { extra: 1 });
  assert.ok(EditorLoad.EDITABLE.includes('furniture'));
});

test('Image du plan arrivée en retard : ignorée si un autre projet a été ouvert entre-temps', () => {
  const ed = openEditor(null, { realHouseAuto: true });
  const images = [];
  ed.sandbox.Image = class { constructor() { images.push(this); this.width = 1000; this.height = 800; } set src(value) { this._src = value; } };
  const withPlan = { meta: { name: 'A' }, config: { planImage: { url: 'projects/a/plan.jpg', pxPerMeter: 40 } }, walls: [{ from: [0, 0], to: [4, 0] }], rooms: [] };
  const withoutPlan = { meta: { name: 'B' }, config: {}, walls: [{ from: [0, 0], to: [4, 0] }], rooms: [] };

  ed.api.loadProject(withPlan);
  assert.equal(images.length, 1, 'chargement de l’image du plan de A demandé');
  ed.api.loadProject(withoutPlan); // ouvert avant que l'image de A n'arrive
  assert.doesNotThrow(() => images[0].onload(), 'l’image de A arrive en retard sans planter');
  assert.equal(ed.api.S.planImg, null, 'B n’hérite pas du plan de A');

  // Cas normal : l'image du projet courant s'installe et complète son calage.
  ed.api.loadProject(withPlan);
  images.at(-1).onload();
  assert.equal(ed.api.S.planImg, images.at(-1));
  assert.deepEqual(JSON.parse(JSON.stringify(ed.api.S.p.config.planImage.originPx)), [500, 400]);
});

test('Réglages non gérés par l’éditeur : conservés à l’enregistrement', () => {
  const project = legacy();
  project.config = { wallHeight: 2.8, openingHour: 17, northDegrees: 35, extWallThickness: 0.2, aiStyling: 'sober',
    walkStart: { x: 1, z: 1, yaw: 0 }, walkBounds: { xMin: -4, xMax: 8, zMin: -4, zMax: 7 } };
  const { ed, S, out } = load(project);
  for (const key of ['openingHour', 'northDegrees', 'extWallThickness', 'aiStyling', 'walkStart', 'walkBounds']) assert.deepEqual(out.config[key], project.config[key], key);
  // Maison agrandie au-delà des limites de marche : limites périmées écartées, recalculées par HouseAuto
  S.p.walls[0].to = [12, 0];
  const grown = plain(ed.api.toProjectJson(STAMP));
  assert.equal(grown.config.walkBounds, undefined);
  assert.equal(grown.config.walkStart, undefined);
  assert.equal(grown.config.openingHour, 17);
});
