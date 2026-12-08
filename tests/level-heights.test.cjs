// Hauteur sous plafond propre à chaque niveau (js/levelHeights.js) et ses lecteurs : éditeur, métré,
// coupes, escaliers, contrôles.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const LH = require('../js/levelHeights.js');
const CostEstimate = require('../js/costEstimate.js');
const TechnicalDrawings = require('../js/technicalDrawings.js');
const Habitability = require('../js/habitability.js');
const PlateOverlay = require('../js/plateOverlay.js');
const EditorAI = require('../js/editorAI.js');
const { openEditor, demoProject } = require('./helpers/editorHarness.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const DUPLEX = { wallHeight: 3.3, floorHeight: 3.5, levelHeights: { 1: 2.7 } };
const box = level => [[[0, 0], [6, 0]], [[6, 0], [6, 4]], [[6, 4], [0, 4]], [[0, 4], [0, 0]]]
  .map(([from, to]) => ({ from, to, thick: 0.2, type: 'ext', level, openings: [] }));
const duplex = (config = DUPLEX) => ({
  meta: { name: 'DUPLEX', slug: 'duplex' }, config: plain(config),
  walls: [...box(0), ...box(1)],
  rooms: [0, 1].map(level => ({ id: `p${level}`, name: 'Séjour', level, bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 4 }, floorType: 'tiles', habitable: true })),
  columns: [], canopies: [], furniture: [], stairwells: []
});

test('Sans hauteur par niveau : HSP unique et altitude = niveau × hauteur d’étage', () => {
  for (const config of [{ wallHeight: 2.9, floorHeight: 3.1 }, {}, undefined, { wallHeight: 3.3, floorHeight: 3 }]) {
    const wall = config?.wallHeight || 2.8, floor = config?.floorHeight || 3;
    for (const level of [0, 1, 2, 5]) {
      assert.equal(LH.wallHeight(config, level), wall);
      assert.equal(LH.floorElevation(config, level), level * floor);
      assert.equal(LH.storeyHeight(config, level), floor);
    }
    assert.equal(LH.levelAt(config, floor + 0.5), 1);
    assert.equal(LH.levelAt(config, -1), 0);
  }
  assert.equal(LH.label({ config: { wallHeight: 2.8 } }), '2,80 m');
});

test('Hauteur propre à l’étage : elle remplace celle du projet pour ce niveau, dalle conservée', () => {
  assert.equal(LH.wallHeight(DUPLEX, 0), 3.3);
  assert.equal(LH.wallHeight(DUPLEX, 1), 2.7);
  assert.equal(LH.wallHeight(DUPLEX, 2), 3.3, 'niveau sans valeur : repli');
  assert.equal(LH.floorElevation(DUPLEX, 1), 3.5);
  assert.equal(LH.floorElevation(DUPLEX, 2), 6.4, '3,50 + 2,70 + 0,20 de dalle');
  assert.equal(LH.levelAt(DUPLEX, 3.49), 0);
  assert.equal(LH.levelAt(DUPLEX, 3.51), 1);
  assert.equal(LH.lowest(duplex()), 2.7);
  assert.equal(LH.label(duplex()), 'RDC 3,30 m · R+1 2,70 m');
});

test('Valeurs aberrantes ignorées ; setLevel ajoute et retire sans laisser de table vide', () => {
  assert.equal(LH.normalize({ a: 3, '-1': 3, 1: 0, 2: 'x', 3: -2, 4: true }), null);
  assert.equal(LH.normalize([3, 2]), null);
  assert.deepEqual(LH.normalize({ 1: '2.7', toString: 3 }), { 1: 2.7 });
  assert.equal(LH.slabThickness({ wallHeight: 3.3, floorHeight: 3 }), 0.2, 'hauteurs incohérentes : 20 cm');
  const config = { wallHeight: 3 };
  LH.setLevel(config, 1, 2.6);
  assert.deepEqual(config.levelHeights, { 1: 2.6 });
  LH.setLevel(config, 1, null);
  assert.deepEqual(config, { wallHeight: 3 });
});

test('Métré : murs, poteaux et sous-escalier à la hauteur de leur niveau', () => {
  const flat = duplex({ wallHeight: 3.3, floorHeight: 3.5 });
  assert.ok(Math.abs(CostEstimate.quantities(flat).wallGross - 40 * 3.3) < 1e-9);
  assert.ok(Math.abs(CostEstimate.quantities(duplex()).wallGross - (20 * 3.3 + 20 * 2.7)) < 1e-9);
  const columns = p => CostEstimate.reinforcedConcrete(p).volumes.columns;
  assert.ok(Math.abs(columns(duplex()) / columns(flat) - (3.3 + 2.7) / (2 * 3.3)) < 1e-9);
  // L'escalier RDC → étage (trémie de niveau 1) occupe le RDC : sa hauteur ne dépend pas de l'étage.
  const well = [{ level: 1, xMin: 0, xMax: 2, zMin: 0, zMax: 3 }];
  assert.equal(CostEstimate.quantities({ ...duplex(), stairwells: well }).stairwellExclusion,
    CostEstimate.quantities({ ...flat, stairwells: well }).stairwellExclusion);
});

test('Coupe : plafond, égout et étiquette HSP suivent chaque niveau', () => {
  const sec = TechnicalDrawings.computeSection(duplex(), { axis: 'x' });
  const walls = level => sec.cutWalls.find(w => w.level === level);
  assert.deepEqual([walls(0).y0, walls(0).y1], [0, 3.3]);
  assert.deepEqual([walls(1).y0, walls(1).y1], [3.5, 6.2]);
  assert.equal(TechnicalDrawings.computeRoofPlan(duplex()).eaveY, 6.4);
  assert.match(TechnicalDrawings.renderSectionSVG(duplex(), { axis: 'x' }), /HSP RDC 3,30 m · R\+1 2,70 m/);
  assert.match(TechnicalDrawings.renderSectionSVG(duplex({ wallHeight: 2.8, floorHeight: 3 }), { axis: 'x' }), /HSP 2,80 m/);
  const altitudes = PlateOverlay.specFromProject(duplex()).altitudes.map(a => a.meters);
  assert.ok(altitudes.includes(3.5) && altitudes.includes(6.4));
});

test('Habitabilité : un étage trop bas est signalé sur son niveau', () => {
  const heights = p => Habitability.check(p).filter(w => w.code === 'hauteur').map(w => w.level);
  assert.deepEqual(heights(duplex()), []);
  assert.deepEqual(heights(duplex({ ...DUPLEX, levelHeights: { 1: 2.2 } })), [1]);
  assert.deepEqual(heights(duplex({ wallHeight: 2.2, floorHeight: 2.4 })), [0], 'projet ancien : un seul avertissement');
});

test('Éditeur : aller-retour conservé, altitude de l’étage calculée ; projet ancien inchangé', () => {
  const ed = openEditor(null, { realHouseAuto: true });
  ed.api.loadProject(duplex(), { keepExtras: true });
  let out = plain(ed.api.toProjectJson('x'));
  assert.deepEqual(out.config.levelHeights, { 1: 2.7 });
  assert.equal(out.levels[1].elevation, 3.5);

  ed.api.loadProject(demoProject('residence-verandas'), { keepExtras: true });
  out = plain(ed.api.toProjectJson('x'));
  assert.equal('levelHeights' in out.config, false);
  assert.equal(out.levels[1].elevation, out.config.floorHeight);
});

test('Éditeur : champ de hauteur présent à l’étage seulement', () => {
  const ed = openEditor(duplex(), { realHouseAuto: true });
  const panel = () => [...ed.byId.values()].map(el => String(el.innerHTML || '')).join('');
  ed.api.refreshPanel();
  assert.doesNotMatch(panel(), /num-level-height/);
  ed.api.switchLevel(1);
  assert.match(panel(), /data-proj="num-level-height"[^>]*value="2.7"/);
});

test('Import CAO : la HSP lue est enregistrée sur son niveau, dans n’importe quel ordre', () => {
  const run = plans => {
    const config = { wallHeight: 2.8, floorHeight: 3 };
    const noop = () => {};
    const toasts = [];
    for (const [level, hsp, source = 'pdf-vector'] of plans) {
      const env = { S: { p: { config, walls: [], rooms: [], columns: [], furniture: [] }, activeLevel: level },
        commit: noop, fitView: noop, refreshPanel: noop, draw: noop, toast: (...args) => toasts.push(args) };
      EditorAI.applyResult({ source, detectedWallHeight: hsp, walls: [{ level, openings: [] }], rooms: [], columns: [], furniture: [] }, { mode: 'merge' }, env);
    }
    return { config, toasts };
  };
  for (const order of [[[0, 3.3], [1, 2.7]], [[1, 2.7], [0, 3.3]]]) {
    assert.deepEqual(run(order).config, DUPLEX);
  }
  assert.equal(run([[0, 3.3], [1, 2.7]]).toasts.some(([, isError]) => isError), false, 'plus d’avertissement « non reportée »');
  assert.equal(run([[1, 9]]).config.levelHeights, undefined, 'valeur hors plage ignorée');
  assert.equal(run([[1, 2.7, 'ia']]).config.levelHeights, undefined, 'seule la lecture vectorielle est reportée');
});

test('Visite : escaliers, toiture automatique, empreinte du parcours', () => {
  const context = { THREE: {}, console, Math, JSON };
  context.window = context;
  vm.createContext(context);
  for (const file of ['levelHeights.js', 'houseDataCore.js', 'projectLoader.js', 'walkController.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), context, { filename: file });
  }
  const { HouseAuto } = context;
  const well = { level: 2, xMin: 0, xMax: 4.4, zMin: 0, zMax: 2.2 };
  const data = { ...duplex(), stairwells: [well] };
  data.walls.push(...box(2));
  context.HOUSE_DATA = data;
  // Escalier étage 1 → 2 : part de 3,50 et monte de 2,90.
  const ctl = Object.assign(Object.create(context.WalkController.prototype), { playerRadius: 0.25 });
  const top = HouseAuto.stairGeometry(well, 2.9);
  const last = top.flights.at(-1).treads.at(-1);
  const hit = ctl.stairFloorAt((last.xMin + last.xMax) / 2, (last.zMin + last.zMax) / 2);
  assert.ok(Math.abs(hit.y - (3.5 + last.y)) < 1e-9, `${hit.y}`);
  assert.equal(HouseAuto.autoRoof(context.normalizeHouseData(duplex()))[0].y, 2.7);

  const flat = duplex({ wallHeight: 3.3, floorHeight: 3.5 });
  assert.equal(HouseAuto.geometryVersion(flat), HouseAuto.geometryVersion({ ...flat, config: { ...flat.config, wallHeight: 9 } }), 'empreinte des anciens projets inchangée');
  assert.notEqual(HouseAuto.geometryVersion(data), HouseAuto.geometryVersion({ ...data, config: { ...DUPLEX, levelHeights: { 1: 2.5 } } }));
});

test('Enregistrement : le serveur refuse une table de hauteurs invalide', () => {
  const { projectProblem } = require('../server/context.js');
  if (typeof projectProblem !== 'function') return;
  assert.equal(projectProblem(duplex()), projectProblem(duplex({ wallHeight: 2.8 })));
  for (const bad of [{ 1: 0 }, { a: 3 }, { 1: '3' }, [3], 'x']) assert.match(projectProblem(duplex({ wallHeight: 2.8, levelHeights: bad })) || '', /hauteurs/);
});
