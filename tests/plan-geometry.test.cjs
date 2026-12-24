// Géométrie 3D partagée (js/planGeometry.js) et sa mise en volume (js/scene.js), avec le vrai three.js sans affichage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const G = require('../js/planGeometry.js');

const ROOT = path.join(__dirname, '..');
const near = (a, b, eps = 1e-6, message) => assert.ok(Math.abs(a - b) < eps, `${message || ''} ${a} ≠ ${b}`);
const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const wall = (from, to, thick = 0.2, more = {}) => ({ from, to, thick, level: 0, type: 'int', openings: [], length: Math.hypot(to[0] - from[0], to[1] - from[1]), ...more });
const footprints = walls => { const pieces = G.wallPieces(walls); return walls.flatMap((w, i) => G.wallSpans(pieces[i]).map(s => G.spanFootprint(w, s))); };
const sum = polys => polys.reduce((s, p) => s + Math.abs(G.signedArea(p)), 0);
const union = polys => G.area(G.region(polys));

test('Union de pièces : recouvrements comptés une fois, trémies percées même au bord', () => {
  near(union([rect(0, 0, 4, 3), rect(4, 0, 8, 3)]), 24);
  assert.equal(G.region([rect(0, 0, 4, 3), rect(4, 0, 8, 3)])[0].outer.length, 4, 'pièces voisines : un seul rectangle');
  near(union([rect(0, 0, 4, 3), rect(2, 1, 6, 5)]), 12 + 16 - 4);
  const inner = G.region([rect(0, 0, 6, 6)], [rect(2, 2, 4, 5)]);
  assert.equal(inner[0].holes.length, 1);
  near(G.area(inner), 30);
  const edge = G.region([rect(0, 0, 6, 6)], [rect(0, 2, 2, 4)]);
  assert.equal(edge[0].holes.length, 0, 'trémie contre un mur : échancrure du contour');
  near(G.area(edge), 32);
  assert.equal(G.region([rect(0, 0, 6, 6)], [rect(2, -1, 4, 7)]).length, 2, 'trémie traversante : deux morceaux');
  assert.deepEqual(G.region([rect(0, 0, 2, 2)], [rect(-1, -1, 3, 3)]), []);
  // Contours obliques, dans les deux sens de saisie
  near(union([[[0, 0], [4, 0], [0, 4]], [[4, 4], [0, 4], [4, 0]].reverse()]), 16, 1e-4);
  near(union([[[0, 0], [4, 4], [0, 4]], [[4, 0], [4, 4], [0, 4]]]), 8 + 8 - 4, 1e-4);
  near(G.area(G.region([rect(0, 0, 6, 6)], [[[3, 1], [5, 3], [3, 5], [1, 3]]])), 28, 1e-4);
});

test('Angles de murs L, T, X, Y et obliques : aucun volume en double', () => {
  const cases = {
    L: [[wall([0, 0], [4, 0]), wall([4, 0], [4, 3])], 4.1 * 0.2 + 2.9 * 0.2 + 0.2 * 0.1 - 0.1 * 0.2 + 0.1 * 0.4],
    T: [[wall([0, 0], [4, 0]), wall([2, 0], [2, 3])], 4.2 * 0.2 + 3 * 0.2],
    X: [[wall([-2, 0], [2, 0]), wall([0, -2], [0, 2])], 4.2 * 0.2 * 2 - 0.04],
    'X au nœud': [[wall([-2, 0], [0, 0]), wall([0, 0], [2, 0]), wall([0, -2], [0, 0]), wall([0, 0], [0, 2])], 4.2 * 0.2 * 2 - 0.04],
    'T au nœud': [[wall([-2, 0], [0, 0]), wall([0, 0], [2, 0]), wall([0, 0], [0, 2])], 4.2 * 0.2 + 2 * 0.2],
    aligné: [[wall([0, 0], [2, 0]), wall([2, 0], [4, 0])], 4.2 * 0.2]
  };
  cases.L[1] = 4.2 * 0.2 + 3 * 0.2; // carré d'angle compté une fois, extrémités libres prolongées de 10 cm
  for (const [name, [walls, expected]] of Object.entries(cases)) for (const flip of [false, true]) {
    const set = flip ? walls.map(w => ({ ...w, from: w.to, to: w.from })) : walls;
    const prints = footprints(set);
    near(union(prints), expected, 1e-4, `${name} : emprise`);
    near(sum(prints), expected, 1e-4, `${name} : somme des volumes`);
  }
  for (const angle of [35, 60, 120, 150]) {
    const a = angle * Math.PI / 180, prints = footprints([wall([0, 0], [4, 0], 0.25), wall([0, 0], [4 * Math.cos(a), 4 * Math.sin(a)], 0.15)]);
    near(sum(prints), union(prints), 5e-3, `angle de ${angle}°`);
  }
  const star = footprints([0, 120, 240].map(d => wall([0, 0], [3 * Math.cos(d * Math.PI / 180), 3 * Math.sin(d * Math.PI / 180)])));
  near(sum(star), union(star), 5e-3, 'Y');
});

test('Murs : étages séparés, baie au croisement respectée, entrée non modifiée', () => {
  const upstairs = [wall([0, 0], [4, 0]), wall([4, 0], [4, 3], 0.2, { level: 1 })];
  assert.ok(G.wallPieces(upstairs).every(([p]) => !p.start.joined && !p.end.joined));
  const opening = { type: 'passage', at: 2, w: 1, h: 2.1, sill: 0 };
  const crossing = [wall([-2, 0], [2, 0], 0.1, { openings: [opening] }), wall([0, -2], [0, 2])];
  const before = JSON.stringify(crossing), pieces = G.wallPieces(crossing);
  assert.deepEqual(pieces.map(p => p.length), [1, 2], 'le mur sans baie s’interrompt');
  assert.equal(JSON.stringify(crossing), before);
});

// ------------------------------------------------------------------------------------------------ volumes
function engine(project) {
  const clock = { now: 0 };
  const context = { console, Math, JSON, Map, Set, setTimeout, performance: { now: () => clock.now }, addEventListener() {}, document: { addEventListener() {} } };
  context.window = context; context.self = context;
  vm.createContext(context);
  for (const file of ['assets/vendor/three/three.min.js', 'js/levelHeights.js', 'js/houseDataCore.js', 'js/projectLoader.js', 'js/planGeometry.js', 'js/scene.js', 'js/realism.js', 'js/walkController.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  }
  const { THREE } = context;
  context.HOUSE_DATA = context.normalizeHouseData(JSON.parse(JSON.stringify(project)));
  const scene = Object.create(context.HouseScene.prototype);
  Object.assign(scene, { scene: new THREE.Scene(), slabMeshes: [], finishFloorMeshes: [], foundationMeshes: [], dimensionLines: [], wallMeshes: [], wallEdges: [], elevationProgress: 1,
    getFloorTextureBase: () => ({ tex: new THREE.Texture(), meters: 1 }), getPbrMaps: () => ({ normalMap: new THREE.Texture(), roughnessMap: new THREE.Texture() }),
    getWallTexture: () => new THREE.Texture(), applyWallContactAO: m => m });
  return { THREE, scene, context, clock };
}
const volume = geometry => {
  const p = geometry.attributes.position, index = geometry.index, n = index ? index.count : p.count, at = k => { const i = index ? index.getX(k) : k; return [p.getX(i), p.getY(i), p.getZ(i)]; };
  let v = 0;
  for (let i = 0; i < n; i += 3) { const [a, b, c] = [at(i), at(i + 1), at(i + 2)]; v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }
  return v;
};
const house = {
  meta: { name: 'Essai' }, config: { wallHeight: 2.8, floorHeight: 3 },
  rooms: [
    { id: 'a', name: 'Séjour', level: 0, bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 5 } },
    { id: 'b', name: 'Palier', level: 1, poly: [[0, 0], [6, 0], [6, 3], [3, 3], [3, 5], [0, 5]], bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 5 } },
    { id: 'c', name: 'Chambre', level: 1, bounds: { xMin: 3, xMax: 6, zMin: 3, zMax: 5 } }],
  walls: [], furniture: [], stairwells: [{ level: 1, xMin: 0, xMax: 3, zMin: 0, zMax: 2 }]
};

test('Dalle d’étage : un seul volume par niveau, percé, et sol fini percé dans une pièce en L', () => {
  const { scene } = engine(house);
  scene.createFloors();
  assert.equal(scene.slabMeshes.length, 1);
  near(volume(scene.slabMeshes[0].geometry), (30 - 6) * 0.18, 1e-4);
  assert.equal(scene.foundationMeshes.length, 1);
  const landing = scene.finishFloorMeshes.find(m => m.userData.room.id === 'b').geometry;
  landing.computeBoundingBox();
  const p = landing.attributes.position, index = landing.index;
  let area = 0;
  for (let i = 0; i < index.count; i += 3) { const [a, b, c] = [0, 1, 2].map(k => index.getX(i + k)); area += Math.abs((p.getX(b) - p.getX(a)) * (p.getY(c) - p.getY(a)) - (p.getX(c) - p.getX(a)) * (p.getY(b) - p.getY(a))) / 2; }
  near(area, 24 - 6, 1e-4, 'sol en L moins la trémie');
});

test('Dalle : même position pendant le chantier et à chaque image rendue', () => {
  const { scene } = engine(house);
  scene.createFloors();
  Object.assign(scene, { canopyGroup: { children: [], position: {} }, canopyMaterials: [], furnitureMeshes: [], annotationGroup: {}, labelMaterials: [] });
  const top = () => { const [slab] = scene.slabMeshes; return slab.position.y + slab.scale.z * 0.18; };
  for (const e of [0.4, 0.55, 0.6, 0.7, 1]) {
    scene.setElevation(e);
    const y = scene.slabMeshes[0].position.y;
    scene.updateTechnicalAnimations(1 / 60);
    near(scene.slabMeshes[0].position.y, y, 1e-9, `élévation ${e}`);
    if (scene.slabMeshes[0].visible) near(top(), 3, 1e-9, 'dessus au niveau de l’étage');
  }
});

test('Murs en volume : angle, baie et façade, sans matière perdue ni doublée', () => {
  const walls = [[[0, 0], [5, 0]], [[5, 0], [5, 4]], [[5, 4], [0, 4]], [[0, 4], [0, 0]]].map(([from, to]) => ({ from, to, thick: 0.2, type: 'ext', level: 0, openings: [] }));
  walls[0].openings.push({ type: 'window', at: 2.5, w: 1.2, h: 1.2, sill: 0.9 });
  const { scene } = engine({ ...house, stairwells: [], rooms: [{ id: 'a', name: 'Séjour', level: 0, bounds: { xMin: 0.1, xMax: 4.9, zMin: 0.1, zMax: 3.9 } }], walls });
  scene.createWalls();
  // Le parement extérieur est une peau détachée du volume : on les réunit pour mesurer
  const total = scene.wallMeshes.filter(m => [scene.wallPBRMaterial, scene.facadeMaterial].includes(m.material)).reduce((s, m) => { const g = m.geometry.clone(); m.updateMatrixWorld(true); g.applyMatrix4(m.matrixWorld); return s + volume(g); }, 0);
  near(total, (5.2 * 4.2 - 4.8 * 3.8) * 2.8 - 1.2 * 1.2 * 0.2, 1e-4);
  for (const m of scene.wallMeshes.filter(o => o.userData.section)) assert.ok([...m.geometry.attributes.position.array].every(Number.isFinite));
});

test('Projets enregistrés : dalles uniques et murs sans recouvrement, hors baie posée sur un croisement', () => {
  for (const slug of ['villa-serena', 'residence-verandas', 'maison-croquis', 'duplex-nkolmefou', 'test-l']) {
    const file = path.join(ROOT, 'projects', slug, 'project.json');
    if (!fs.existsSync(file)) continue;
    const project = JSON.parse(fs.readFileSync(file, 'utf8')), { scene } = engine(project);
    scene.createFloors(); scene.createWalls();
    assert.equal(scene.slabMeshes.length, new Set(project.rooms.map(r => Number(r.level) || 0).filter(l => l > 0)).size, slug);
    for (const level of new Set(project.walls.map(w => Number(w.level) || 0))) {
      const prints = footprints(project.walls.map(w => ({ ...w, openings: w.openings || [] })).filter(w => (Number(w.level) || 0) === level));
      assert.ok(sum(prints) - union(prints) < 0.04, `${slug} niveau ${level} : ${sum(prints) - union(prints)} m²`);
    }
  }
});

// ------------------------------------------------------------------------------------------------ visite libre
const tower = {
  meta: { name: 'R+2' }, config: { wallHeight: 2.8, floorHeight: 3, walkStart: { x: 1, z: 5, yaw: 0 }, walkBounds: { xMin: -9, xMax: 20, zMin: -9, zMax: 20 } },
  rooms: [0, 1, 2].map(level => ({ id: `n${level}`, name: `Palier ${level}`, level, bounds: { xMin: 0, xMax: 8, zMin: 0, zMax: 6 } }))
    .concat({ id: 't', name: 'Terrasse', level: 2, bounds: { xMin: 8, xMax: 10, zMin: 0, zMax: 6 } }),
  walls: [], furniture: [], stairwells: [1, 2].map(level => ({ level, xMin: 0.5, xMax: 3.6, zMin: 0.5, zMax: 2.7, dir: '-x' }))
};
function visitor(project) {
  const { THREE, scene, context, clock } = engine(project);
  Object.assign(scene, { camera: new THREE.PerspectiveCamera(), renderer: { domElement: { addEventListener() {} } }, setElevation() {} });
  const walk = new context.WalkController(scene, () => {});
  const go = (x, z, seconds = 6) => { // marche tout droit vers un point, à 60 images par seconde
    walk.moveForward = true;
    for (let i = 0; i < seconds * 60; i++) {
      const p = walk.camera.position;
      if (Math.hypot(x - p.x, z - p.z) < 0.08) break;
      walk.yaw = Math.atan2(p.x - x, p.z - z); clock.now += 1000 / 60; walk.update();
    }
    walk.clearMovement(); walk.velocity.set(0, 0, 0);
    for (let i = 0; i < 40; i++) { clock.now += 1000 / 60; walk.update(); }
    return walk.camera.position;
  };
  return { walk, go, context };
}

test('Visite libre : montée à pied jusqu’au R+2, puis redescente, sans retomber à l’étage 1', () => {
  const { walk, go, context } = visitor(tower);
  walk.start({ x: 5, z: 4 }, 0);
  const climb = level => context.HouseAuto.stairGeometry(tower.stairwells[level], 3).path;
  for (const level of [0, 1]) { climb(level).forEach(p => go(p.x, p.z, 3)); assert.equal(walk.walkLevel, level + 1); }
  go(6, 4);
  assert.equal(walk.walkLevel, 2);
  near(walk.currentFloorY, 6, 0.01, 'sol du R+2');
  for (const level of [1, 0]) climb(level).reverse().forEach(p => go(p.x, p.z, 3));
  go(5, 4);
  assert.equal(walk.walkLevel, 0);
  near(walk.currentFloorY, 0, 0.01);
});

test('Visite libre : le vide arrête le visiteur (trémie, volée, bord de terrasse)', () => {
  const { walk, go } = visitor(tower);
  walk.start({ x: 2, z: 5 }, 2);
  assert.ok(go(2, 1).z >= 2.7 - 1e-6, 'bord de la trémie'); near(walk.currentFloorY, 6, 0.01);
  walk.start({ x: 9, z: 3 }, 2);
  assert.ok(go(14, 3).x <= 10.07, 'bord de la terrasse'); near(walk.currentFloorY, 6, 0.01);
  walk.start({ x: 5, z: 3 }, 1);
  assert.ok(go(14, 3).x <= 8.07, 'pas de terrasse à ce niveau');
  walk.start({ x: 2, z: 1.2 }, 1);
  assert.ok(walk.groundAt(walk.camera.position.x, walk.camera.position.z), 'départ dans le vide : replacé sur la dalle');
});

test('Visite libre : mur oblique longé au plus près, linteau franchi, allège et poteau bloquants', () => {
  const s = Math.SQRT1_2;
  const walls = [
    { from: [0, 0], to: [6, 6], thick: 0.2, type: 'int', level: 0, openings: [] },
    { from: [10, 0], to: [10, 6], thick: 0.2, type: 'ext', level: 0, openings: [{ type: 'passage', at: 1.5, w: 1, h: 2.1, sill: 0 }, { type: 'window', at: 4.5, w: 1.2, h: 1.2, sill: 0.9 }] }];
  const { walk, go } = visitor({ ...tower, stairwells: [], walls, rooms: [{ id: 'a', name: 'Séjour', level: 0, bounds: { xMin: 0, xMax: 20, zMin: 0, zMax: 8 } }], columns: [{ x: 14, z: 3, size: 0.3, base: 0.4, capital: 0.4 }] });
  walk.start({ x: 7, z: 1 }, 0);
  // À 40 cm de l'axe : libre désormais, alors que la boîte alignée du mur couvrait tout le carré 6 × 6
  assert.equal(walk.checkWallCollision({ x: 3 + 0.4 * s, z: 3 - 0.4 * s }), false);
  assert.equal(walk.checkWallCollision({ x: 3 + 0.3 * s, z: 3 - 0.3 * s }), true);
  const from = walk.camera.position.clone(), end = go(2, 4.5, 3);
  assert.ok((end.x - end.z) * s > 0.34, 'mur jamais traversé');
  assert.ok(Math.hypot(end.x - from.x, end.z - from.z) > 1, 'glisse le long du mur');
  walk.start({ x: 8, z: 1.5 }, 0); assert.ok(go(12, 1.5).x > 11.8, 'passage sous linteau');
  walk.start({ x: 8, z: 4.5 }, 0); assert.ok(go(12, 4.5).x < 9.7, 'fenêtre');
  walk.start({ x: 12, z: 3 }, 0); assert.ok(go(13.9, 3, 2).x < 13.6, 'poteau');
});

// ------------------------------------------------------------------------------------------------ éclaté et coupe
test('Vue éclatée : chaque étage monte d’un bloc et revient exactement à sa place', () => {
  const { THREE, scene } = engine(tower);
  scene.createFloors();
  const mesh = (y, level) => { const m = new THREE.Mesh(); m.position.y = y; m.userData.level = level; return m; };
  scene.elevatedGroup = new THREE.Group().add(mesh(0, 0), mesh(0, 1), mesh(0, 2));
  scene.canopyGroup = new THREE.Group();
  scene.ceilings = [mesh(2.8), mesh(5.8)];
  const all = [...scene.elevatedGroup.children, ...scene.finishFloorMeshes, ...scene.dimensionLines, ...scene.ceilings, ...scene.slabMeshes];
  scene.updateTechnicalAnimations(0.1);
  const rest = all.map(m => m.position.y);
  scene.setExploded(true);
  for (let i = 0; i < 200; i++) scene.updateTechnicalAnimations(0.1);
  const walls = scene.elevatedGroup.children.map(m => m.position.y);
  assert.equal(walls[0], 0); near(walls[2], 2 * walls[1]);
  scene.slabMeshes.forEach(m => near(m.position.y - m.userData.baseY, walls[m.userData.room.level], 1e-9, 'dalle solidaire des murs'));
  scene.finishFloorMeshes.forEach(m => near(m.position.y - m.userData.restY, walls[Number(m.userData.room.level) || 0], 1e-9, 'sol solidaire'));
  assert.deepEqual(scene.ceilings.map(m => +(m.position.y - m.userData.restY).toFixed(6)), [0, +walls[1].toFixed(6)]);
  scene.setExploded(false);
  for (let i = 0; i < 200; i++) scene.updateTechnicalAnimations(0.1);
  all.forEach((m, i) => near(m.position.y, rest[i], 1e-9));
});

test('Coupe : 1,20 m au-dessus du niveau choisi, murs et poteaux pochés, baies ouvertes', () => {
  const walls = [{ from: [0, 0], to: [5, 0], thick: 0.2, type: 'ext', level: 1, openings: [{ type: 'window', at: 1.5, w: 1, h: 1.2, sill: 0.9 }, { type: 'window', at: 3.5, w: 0.6, h: 0.5, sill: 1.6 }] }];
  const { scene } = engine({ ...tower, walls, columns: [{ x: 3, z: 3, size: 0.3, base: 0.4, capital: 0.4, level: 1 }] });
  scene.exploded = 0; scene.buildingProgress = 1;
  assert.equal(scene.toggleSectionCut(1), true);
  near(scene.sectionPlane.constant, 4.2);
  assert.equal(scene.sectionCap.parent, scene.scene);
  assert.ok(scene.sectionCap.position.y < 4.2 && scene.sectionCap.position.y > 4.19);
  const p = scene.sectionCap.geometry.attributes.position, index = scene.sectionCap.geometry.index;
  let area = 0;
  for (let i = 0; i < index.count; i += 3) { const [a, b, c] = [0, 1, 2].map(k => index.getX(i + k)); area += Math.abs((p.getX(b) - p.getX(a)) * (p.getY(c) - p.getY(a)) - (p.getX(c) - p.getX(a)) * (p.getY(b) - p.getY(a))) / 2; }
  near(area, (5.2 - 1) * 0.2 + 0.09, 1e-4, 'allège haute pochée, baie coupée laissée vide');
  assert.equal(scene.toggleSectionCut(), false);
  assert.equal(scene.sectionCap, null);
  scene.toggleSectionCut();
  assert.equal(scene.sectionLevel, 1, 'réactivée au même niveau');
});

// ------------------------------------------------------------------------------------------------ coût du rendu
test('Lampes : aucune de jour dehors, les 8 plus proches en intérieur, toutes de nuit vues de dehors', () => {
  const { THREE, scene } = engine(tower);
  const lamp = (x, y = 2.5) => { const l = new THREE.PointLight(); l.position.set(x, y, 0); l.userData = { base: 1, lit: 0 }; return l; };
  scene.roomLights = Array.from({ length: 12 }, (_, i) => lamp(i * 2));
  scene.windowBounceLights = [lamp(1), lamp(3)];
  const camera = new THREE.PerspectiveCamera(), all = [...scene.roomLights, ...scene.windowBounceLights], on = () => all.filter(l => l.visible);
  const pick = (x, y, inside) => { camera.position.set(x, y, 0); scene.ceilingsVisible = inside; scene.selectLights(camera); return on(); };
  assert.equal(pick(0, 9, false).length, 0);
  all.forEach(l => { l.userData.lit = 0.8; });
  // Traversée : nombre constant (pas de recompilation) et aucune saute d'intensité
  let before = null;
  for (let x = 0; x <= 22; x += 0.02) {
    assert.equal(pick(x, 1.6, true).length, 8);
    const now = all.map(l => (l.visible ? l.intensity : 0));
    if (before) now.forEach((v, i) => assert.ok(Math.abs(v - before[i]) < 0.05, 'fondu continu'));
    before = now;
  }
  scene.windowBounceLights.forEach(l => { l.userData.lit = 0; });
  const outside = pick(0, 9, false);
  assert.equal(outside.length, 12);
  assert.ok(outside.every(l => l.intensity === 0.8));
});

test('Ombres : recalculées si la maison, le soleil ou la coupe change, et à cadence réduite pour les feuillages', () => {
  const { THREE, scene } = engine(tower);
  const box = () => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()); m.castShadow = true; scene.scene.add(m); return m; };
  const wall = box(), tree = box(), lost = box();
  scene.sunLight = new THREE.DirectionalLight(); scene.sunLight.castShadow = true;
  scene.windGroups = [tree]; scene.animatedPeople = []; scene._windTime = 0;
  scene.renderer = { shadowMap: { enabled: true, needsUpdate: false } };
  const updated = () => { scene.scene.updateMatrixWorld(); scene.renderer.shadowMap.needsUpdate = false; scene.refreshShadows(); return scene.renderer.shadowMap.needsUpdate; };
  assert.equal(updated(), true, 'première image');
  assert.equal(updated(), false, 'rien ne bouge');
  wall.position.y = 0.01; assert.equal(updated(), true, 'mur déplacé');
  scene.sunLight.position.x += 0.01; assert.equal(updated(), true, 'soleil');
  lost.visible = false; assert.equal(updated(), true, 'objet masqué');
  wall.material.clipShadows = true; wall.material.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.2)]; assert.equal(updated(), true, 'coupe');
  wall.material.clippingPlanes[0].constant = 4.2; assert.equal(updated(), true, 'coupe déplacée');
  tree.rotation.z = 0.01; scene._windTime = 0.017; assert.equal(updated(), false, 'feuillage : attend la prochaine échéance');
  scene._windTime = 0.034; assert.equal(updated(), true, 'feuillage');
  scene._shadowState = null; assert.equal(updated(), true, 'contexte rétabli');
});

test('Contexte graphique perdu : état signalé, environnement et ombres refaits au retour', () => {
  const { scene } = engine(tower);
  const on = {}, seen = [];
  let environments = 0, prevented = false;
  Object.assign(scene, { renderer: { domElement: { addEventListener: (name, fn) => { on[name] = fn; } } }, _envReady: true, _shadowState: {},
    setupEnvironment() { environments++; }, onContextChange: lost => seen.push(lost) });
  scene.watchContext();
  on.webglcontextlost({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true, 'sans preventDefault, le navigateur ne rend jamais le contexte');
  assert.equal(scene.contextLost, true);
  on.webglcontextrestored();
  assert.equal(scene.contextLost, false);
  assert.equal(environments, 1); assert.equal(scene._shadowState, null); assert.equal(scene._atmoDirty, true);
  assert.deepEqual(seen, [true, false]);
});

test('Modèles glTF : textures de couleur gardées en sRGB', () => {
  const { THREE, scene, context } = engine(tower);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/assets.js'), 'utf8') + '\nthis.AssetLibrary = AssetLibrary;', context);
  const map = new THREE.Texture(); map.encoding = THREE.sRGBEncoding;
  const src = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map })));
  const old = new THREE.Group(); old.userData.item = { x: 0, z: 0, w: 1, d: 1, h: 1 };
  scene.furnitureMeshes = [old];
  assert.equal(new context.AssetLibrary(scene).replace(old, src, {}), true);
  let seen; scene.furnitureMeshes[0].traverse(o => { if (o.isMesh) seen = o.material.map; });
  assert.equal(seen.encoding, THREE.sRGBEncoding);
});
