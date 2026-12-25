// Meubles et battants lus tels que dessinés sur un plan de CAO.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/planSymbols.js'), PlanGeometry = require('../js/planGeometry.js'), EditorAI = require('../js/editorAI.js'), DoorGeometry = (() => { const m = require('node:fs').readFileSync(require('node:path').join(__dirname, '../js/doorGeometry.js'), 'utf8'); return new Function(`${m}; return DoorGeometry;`)(); })();

const wall = (from, to, openings = []) => ({ from, to, thick: 0.15, type: 'int', openings });
const walls = () => [wall([0, 0], [6, 0]), wall([6, 0], [6, 4]), wall([6, 4], [0, 4]), wall([0, 4], [0, 0])];
const rect = (x, z, w, d, rgb = [200, 120, 90]) => Object.assign([[x, z], [x + w, z], [x + w, z + d], [x, z + d]], { rgb });
/** Chaise de CAO : dossier arrondi, tournée de `a` autour de son centre ; à 0 le dossier est en haut (−z). */
const chair = (x, z, a) => Object.assign([[-0.22, 0.24], [0.22, 0.24], ...Array.from({ length: 12 }, (_, i) => [0.22 * Math.cos(Math.PI * i / 11), -0.02 - 0.22 * Math.sin(Math.PI * i / 11)])].map(([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), z + u * Math.sin(a) + v * Math.cos(a)]), { rgb: [241, 214, 150] });
const room = name => [{ name, polygon: [[0, 0], [6, 0], [6, 4], [0, 4]] }];
const read = (name, fills, more = {}) => S.readFurniture({ walls: walls(), rooms: room(name), fills, ...more });
const near = (a, b, t = 0.03) => Math.abs(a - b) <= t;

test('un lit garde sa place, sa taille, la couleur de la couverture et sa tête côté oreiller', () => {
  const { furniture: [f, ...rest] } = read('CHAM 1', [rect(0.1, 1, 2, 1.6, [128, 255, 223]), rect(0.15, 1.05, 0.4, 1.5, [255, 180, 120]), rect(0.55, 1.05, 1.5, 1.5, [250, 130, 120])]);
  assert.equal(rest.length, 0, 'sommier, oreiller et couverture : un seul meuble');
  assert.deepEqual([f.symbol, f.w, f.d, f.color], ['bed', 1.6, 2, '#fa8278']);
  assert.ok(near(f.x, 1.1) && near(f.z, 1.8));
  assert.ok(near(f.rotY, Math.PI / 2), 'pied du lit vers +x');
});

test('trois modules accolés font un canapé, dos au mur', () => {
  const { furniture } = read('SEJOUR', [0, 1, 2].map(i => rect(1 + i * 0.8, 3.1, 0.8, 0.8)));
  assert.equal(furniture.length, 1);
  assert.deepEqual([furniture[0].symbol, furniture[0].w, furniture[0].d], ['sofa', 2.4, 0.8]);
  assert.ok(near(Math.abs(furniture[0].rotY), Math.PI), 'regarde vers le centre');
});

test('une chaise de biais garde son angle et regarde la table', () => {
  const a = Math.PI / 4, { furniture: [f] } = read('SAM', [chair(3, 2, a)]);
  assert.equal(f.symbol, 'chair');
  assert.ok(near(f.x, 3) && near(f.z, 2));
  // avant de la chaise : +z tourné de a dans le plan (x, z)
  assert.ok(near(Math.sin(f.rotY), -Math.sin(a), 0.05) && near(Math.cos(f.rotY), Math.cos(a), 0.05), `angle ${f.rotY}`);
});

test('placard contre le mur, WC dos à son réservoir, réfrigérateur à sa lettre', () => {
  const p = read('CHAM 2', [rect(1, 0.08, 1.5, 0.3)]).furniture[0];
  assert.deepEqual([p.symbol, p.w, p.d, p.rotY], ['wardrobe', 1.5, 0.3, 0]);
  const wc = read('Toil', [rect(0.08, 1, 0.64, 0.35, [255, 255, 255]), rect(0.08, 0.96, 0.18, 0.43, [255, 255, 255])]).furniture[0];
  assert.equal(wc.symbol, 'toilet'); assert.ok(near(wc.rotY, Math.PI / 2));
  assert.equal(read('cuisine', [rect(0.1, 1, 0.75, 0.9, [255, 255, 255])], { texts: [{ str: 'R', x: 0.45, z: 1.4 }] }).furniture[0].symbol, 'fridge');
});

test('mur, poteau et sol colorié ne sont pas des meubles ; un symbole inconnu est signalé, pas inventé', () => {
  const grey = [178, 178, 178];
  const r = read('SEJOUR', [rect(0, -0.075, 6, 0.15, grey), rect(2, 2, 0.1, 0.3), rect(0.1, 0.1, 5.8, 3.8, [230, 230, 200]), rect(3, 1, 3.4, 0.5, [10, 90, 200])], { columns: [{ x: 2.05, z: 2.15 }] });
  assert.equal(r.furniture.length, 0);
  assert.equal(r.unknown.length, 1);
});

test('la cuve arrondie est l’évier, les feux ronds font la plaque', () => {
  const white = [255, 255, 255], cuve = Object.assign(Array.from({ length: 18 }, (_, i) => [0.38 + 0.25 * Math.sign(Math.cos(i / 18 * 6.28)) * Math.abs(Math.cos(i / 18 * 6.28)) ** 0.3, 1.23 + 0.21 * Math.sign(Math.sin(i / 18 * 6.28)) * Math.abs(Math.sin(i / 18 * 6.28)) ** 0.3]), { rgb: white });
  const curves = [[0.25, 2.3], [0.5, 2.3], [0.25, 2.55], [0.5, 2.55]].flatMap(([x, z]) => Array.from({ length: 5 }, () => ({ p0: [x, z], p1: [x, z], p2: [x, z], p3: [x, z] })));
  const { furniture } = read('cuisine', [rect(0.08, 1, 0.6, 0.45, white), cuve, rect(0.08, 2.15, 0.6, 0.55, white)], { curves });
  const at = s => furniture.find(f => f.symbol === s)?.z;
  assert.ok(at('sink') < 1.5 && at('cooktop') > 2, `${at('sink')} / ${at('cooktop')}`);
});

const seg = (a, b) => ({ x1: a[0], z1: a[1], x2: b[0], z2: b[1] });
const door = (w, type = 'open') => { const o = { type, at: 3, w, h: 2.1 }; return { o, walls: [wall([0, 0], [6, 0], [o])] }; };

test('deux vantaux qui se rejoignent : porte double du bon côté', () => {
  const { o, walls } = door(1.2);
  S.readLeaves({ walls, segments: [seg([2.42, -0.07], [2.9, -0.35]), seg([3.58, -0.07], [3.1, -0.35])] });
  assert.deepEqual([o.type, o.leaves, o.side], ['door', 2, -1]);
  const placard = door(1.2);
  S.readLeaves({ walls: placard.walls, segments: [seg([2.41, 0.07], [2.41, 0.7]), seg([3.59, 0.07], [3.59, 0.7])] });
  assert.equal(placard.o.type, 'open', 'deux côtés de placard parallèles ne sont pas des vantaux');
});

test('un vantail court qui revient vers le mur : porte pliante', () => {
  const { o, walls } = door(1.5);
  S.readLeaves({ walls, segments: [seg([2.27, -0.07], [2.46, -0.3]), seg([2.46, -0.3], [2.65, -0.07]), seg([3.74, -0.07], [3.54, -0.3]), seg([3.54, -0.3], [3.34, -0.07])] });
  assert.deepEqual([o.type, o.fold, o.side], ['door', true, -1]);
});

test('un trait seul (nez de marche) ne transforme pas un passage en porte ; avec son arc, si', () => {
  const alone = door(1), leaf = seg([2.5, 0.07], [2.5, 0.97]);
  S.readLeaves({ walls: alone.walls, segments: [leaf] });
  assert.equal(alone.o.type, 'open');
  const swung = door(1);
  S.readLeaves({ walls: swung.walls, segments: [leaf], curves: [{ p0: [2.5, 0.97], p1: [3, 0.97], p2: [3.4, 0.5], p3: [3.4, 0.07] }] });
  assert.deepEqual([swung.o.type, swung.o.hinge, swung.o.side], ['door', 'start', 1]);
});

test('une cloison pliante entre deux murs est rendue à part, sans mur plein', () => {
  const z = [0.08, 0.38, 0.68, 0.98, 1.28].map((v, i) => [i % 2 ? 2.8 : 3, v]);
  const { partitions: [p] } = S.readLeaves({ walls: [wall([0, 0], [6, 0]), wall([0, 1.4], [6, 1.4])], segments: z.slice(1).map((q, i) => seg(z[i], q)) });
  assert.deepEqual([p.from, p.to, p.w], [[3, 0], [3, 1.4], 1.25]);
});

test('une porte pliante en deux moitiés dans un passage sans mur est lue ; deux flèches de cotes, non', () => {
  const w = [wall([0, 0], [0, 4]), wall([2, 0], [2, 4])], zig = (x, s, n) => Array.from({ length: n }, (_, i) => seg([x + s * 0.18 * i, i % 2 ? 1.78 : 2], [x + s * 0.18 * (i + 1), i % 2 ? 2 : 1.78]));
  const { partitions } = S.readLeaves({ walls: w, segments: [...zig(0.12, 1, 3), ...zig(1.88, -1, 2)] });
  assert.equal(partitions.length, 1);
  assert.deepEqual([partitions[0].from, partitions[0].to, partitions[0].w, partitions[0].side], [[0, 2], [2, 2], 1.85, -1]);
  const arrow = (x, s) => [seg([x, 2], [x + s * 0.2, 1.9]), seg([x + s * 0.2, 1.9], [x + s * 0.2, 2.1]), seg([x + s * 0.2, 2.1], [x, 2])];
  assert.equal(S.readLeaves({ walls: w, segments: [...arrow(0.1, 1), ...arrow(1.9, -1)] }).partitions.length, 0);
});

test('porte double ou pliante : deux vantaux aux montants, et le type survit jusqu’au projet', () => {
  const op = { type: 'door', at: 3, w: 1.2, leaves: 2, side: 1 }, [a, b] = PlanGeometry.doorPanels(op);
  assert.ok(near(a.at, 2.7) && near(b.at, 3.3) && near(a.w, 0.6));
  assert.deepEqual([a.hinge, b.hinge], ['start', 'end']);
  const w = wall([0, 0], [6, 0]), [p, q] = [a, b].map(l => DoorGeometry.leafPose(w, l));
  assert.ok(near(p.hinge.x, 2.4) && near(q.hinge.x, 3.6));
  assert.deepEqual(PlanGeometry.doorPanels({ type: 'door', at: 1, w: 0.9 }), [{ type: 'door', at: 1, w: 0.9 }]);
  assert.ok(PlanGeometry.foldLines({ w: 1.6, side: -1 }).flat().every(([, v]) => v <= 0));
  const { out } = EditorAI.vectorToProposal({ walls: [wall([0, 0], [6, 0], [{ ...op, hinge: 'start' }, { type: 'door', at: 5, w: 1, fold: true }])], rooms: room('SEJOUR'), furniture: [{ name: 'Canapé', symbol: 'sofa', x: 1, z: 1, w: 2, d: 0.9 }] });
  assert.deepEqual(out.walls[0].openings.map(o => [o.leaves, o.fold]), [[2, undefined], [undefined, true]]);
  assert.equal(out.furniture[0].room, out.rooms[0].id);
});
