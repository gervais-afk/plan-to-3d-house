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
  const context = { console, Math, JSON, setTimeout, performance };
  context.window = context; context.self = context;
  vm.createContext(context);
  for (const file of ['assets/vendor/three/three.min.js', 'js/levelHeights.js', 'js/houseDataCore.js', 'js/projectLoader.js', 'js/planGeometry.js', 'js/scene.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  }
  const { THREE } = context;
  context.HOUSE_DATA = context.normalizeHouseData(JSON.parse(JSON.stringify(project)));
  const scene = Object.create(context.HouseScene.prototype);
  Object.assign(scene, { scene: new THREE.Scene(), slabMeshes: [], finishFloorMeshes: [], foundationMeshes: [], dimensionLines: [], wallMeshes: [], wallEdges: [], elevationProgress: 1,
    getFloorTextureBase: () => ({ tex: new THREE.Texture(), meters: 1 }), getPbrMaps: () => ({ normalMap: new THREE.Texture(), roughnessMap: new THREE.Texture() }),
    getWallTexture: () => new THREE.Texture(), applyWallContactAO: m => m });
  return { THREE, scene };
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
