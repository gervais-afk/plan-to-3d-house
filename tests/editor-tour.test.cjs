// Caméras du parcours (js/editorTour.js), testées seules avec de fausses dépendances.
const test = require('node:test');
const assert = require('node:assert/strict');
const EditorTour = require('../js/editorTour.js');

function setup({ waypoints, version = 'abcd1234', rooms = [] } = {}) {
  const S = { p: { walls: [{ from: [0, 0], to: [4, 0] }], rooms, tourWaypoints: waypoints, tourPlanVersion: version }, view: { scale: 50 }, sel: null };
  const calls = { commit: 0 };
  const tour = EditorTour.create({
    S,
    ctx: null,
    toScreen: (x, z) => ({ x: x * 50, y: z * 50 }),
    isSel: (kind, obj) => S.sel?.kind === kind && S.sel.obj === obj,
    label() {},
    toProjectJson: () => ({ walls: S.p.walls }),
    commit: () => { calls.commit++; },
    select: sel => { S.sel = sel; },
    roomAt: (x, z) => rooms.find(r => x >= r.bounds.xMin && x <= r.bounds.xMax && z >= r.bounds.zMin && z <= r.bounds.zMax)?.id,
    r2: v => Math.round(v * 100) / 100,
    HouseAuto: { geometryVersion: () => 'abcd1234', complete: p => { p.tourWaypoints = [{ pos: [1, 1.65, 1], look: [2, 1.3, 1], fov: 60 }]; } },
    normalizeHouseData: () => {}
  });
  return { S, tour, calls };
}

const eye = (x, z, lx, lz, label = 'ÉTAPE') => ({ pos: [x, 1.65, z], look: [lx, 1.3, lz], fov: 60, label });
const aerial = { pos: [-9, 9, 10], look: [0, 0.8, 0], fov: 42, label: 'ENVOL FINAL' };

test('Hauteur d’œil et poignées : position, visée bornée entre 0,9 et 1,6 m', () => {
  const { tour } = setup();
  assert.equal(tour.isEye(eye(0, 0, 1, 0)), true);
  assert.equal(tour.isEye(aerial), false);
  const near = tour.cameraHandles(eye(0, 0, 0.2, 0));
  assert.deepEqual(near.look, { x: 0.9, z: 0 }, 'visée trop proche ramenée à 0,9 m');
  const far = tour.cameraHandles(eye(0, 0, 0, 10));
  assert.deepEqual(far.look, { x: 0, z: 1.6 }, 'visée lointaine ramenée à 1,6 m');
  assert.deepEqual(far.dir, { x: 0, z: 1 });
});

test('Clic sur une caméra : la visée l’emporte, puis la position, sinon rien', () => {
  const wp = eye(2, 2, 4, 2);
  const { tour } = setup({ waypoints: [wp] });
  assert.deepEqual(tour.cameraHit({ x: 3.6, z: 2 }), { wp, part: 'look' });
  assert.deepEqual(tour.cameraHit({ x: 2.05, z: 2 }), { wp, part: 'pos' });
  assert.equal(tour.cameraHit({ x: 8, z: 8 }), null);
});

test('Fraîcheur du parcours par rapport au plan', () => {
  assert.equal(setup({ waypoints: [] }).tour.tourState(), 'none');
  assert.equal(setup({ waypoints: [eye(0, 0, 1, 0)], version: '' }).tour.tourState(), 'unknown');
  assert.equal(setup({ waypoints: [eye(0, 0, 1, 0)], version: 'abcd1234' }).tour.tourState(), 'fresh');
  assert.equal(setup({ waypoints: [eye(0, 0, 1, 0)], version: '00000000' }).tour.tourState(), 'stale');
});

test('Parcours généré automatiquement s’il manque, et daté', () => {
  const { S, tour } = setup({ waypoints: undefined, version: undefined });
  tour.ensureCameras();
  assert.equal(S.p.tourWaypoints.length, 1);
  assert.equal(S.p.tourPlanVersion, 'abcd1234');
});

test('Ajout d’un point de vue : avant l’envol final, orienté depuis l’étape précédente, nommé d’après la pièce', () => {
  const rooms = [{ id: 'sejour', name: 'SÉJOUR', bounds: { xMin: 4, xMax: 8, zMin: 0, zMax: 4 } }];
  const first = eye(0, 2, 1, 2);
  const { S, tour, calls } = setup({ waypoints: [first, aerial], rooms });
  tour.addCamera({ x: 6, z: 2 });
  assert.equal(calls.commit, 1, 'annulable');
  assert.equal(S.p.tourWaypoints.length, 3);
  const added = S.p.tourWaypoints[1];
  assert.equal(S.p.tourWaypoints[2], aerial, 'l’envol final reste en dernier');
  assert.deepEqual(added.pos, [6, 1.65, 2]);
  assert.deepEqual(added.look, [9, 1.3, 2], 'regarde dans le prolongement du trajet');
  assert.equal(added.label, 'SÉJOUR');
  assert.equal(added.room, 'sejour');
  assert.equal(S.sel.obj, added, 'le nouveau point de vue est sélectionné');
});
