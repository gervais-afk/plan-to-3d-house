// Import assisté : confiance par élément, corrections réelles et double cote (js/planCorrection.js, js/planProposalReview.js).
const test = require('node:test');
const assert = require('node:assert/strict');

// js/houseDataCore.js s'attache à `window` : on lui prête l'objet global le temps du chargement.
globalThis.window = globalThis;
require('../js/houseDataCore.js');
delete globalThis.window;
const Correction = require('../js/planCorrection.js');
const Review = require('../js/planProposalReview.js');
const EditorAI = require('../js/editorAI.js');
const PlanHomography = require('../js/planHomography.js');

// Plan fictif de 10 × 8 m à 100 px/m, origine au coin haut-gauche.
const IMG = { W: 1200, H: 1000, factor: 1 };
const env = () => ({ S: { p: { config: { planImage: { calibrated: true, pxPerMeter: 100, originPx: [0, 0] } }, rooms: [] }, planImg: { width: 1200, height: 1000 } } });
const wall = (x1, y1, x2, y2, kind = 'exterior') => ({ x1, y1, x2, y2, kind });
const rect = (name, x0, y0, x1, y1) => ({ name, polygon: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const plan = () => ({
  walls: [wall(0, 0, 1000, 0), wall(1000, 0, 1000, 800), wall(1000, 800, 0, 800), wall(0, 800, 0, 0), wall(500, 0, 500, 800, 'interior')],
  openings: [{ kind: 'door', x: 250, y: 800, width: 90 }],
  rooms: [rect('Séjour', 0, 0, 500, 800), rect('Chambre', 500, 0, 1000, 800)]
});
function open(ai) {
  const out = EditorAI.convert(ai, IMG, {}, env());
  return { out, session: Review.createReviewSession(Review.assessProposal(ai, out, {}), out) };
}
const byCode = (session, code) => session.getItems().find(it => it.code === code);
const near = (a, b, tol = 0.011) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);

test('Plan cohérent : tous les éléments sont fiables, rien ne bloque et rien ne s’ajoute au projet', () => {
  const { session } = open(plan());
  const { summary } = session.getConfidence();
  assert.deepEqual(summary, { reliable: 8, check: 0, doubtful: 0, total: 8 });
  assert.equal(session.getItems().length, 0);
  assert.equal(session.canApply(), true);
  const applied = session.applyDecisions();
  assert.ok(![...applied.walls, ...applied.rooms, ...applied.walls.flatMap(w => w.openings)].some(el => 'review' in el));
});

test('Confiance : un mur flottant et incertain passe sous le seuil, avec ses motifs', () => {
  const ai = plan();
  ai.walls.push({ ...wall(200, 300, 350, 300, 'interior'), uncertain: true });
  const { session } = open(ai);
  const rating = session.getConfidence().ratings.find(r => r.kind === 'mur' && r.score < 75);
  assert.equal(rating.score, 20);
  assert.equal(rating.level, 'douteux');
  assert.equal(rating.reasons.length, 2);
  assert.equal(session.getItems().length, 1, 'un doute déjà signalé n’est pas listé deux fois');
  assert.equal(session.nextPending().key, rating.key);
});

test('Encre : murs plein, hachuré et à double trait retrouvés ; mur inventé sur papier blanc rejeté', () => {
  const gray = { width: 400, height: 200, data: new Uint8Array(400 * 200).fill(250) };
  const put = (x, y) => { gray.data[y * 400 + x] = 20; };
  for (let x = 20; x < 380; x++) {
    for (let y = 26; y < 34; y++) put(x, y);                              // plein
    put(x, 74); put(x, 86); if (x % 8 === 0) for (let k = 0; k < 12; k++) put(Math.min(379, x + k), 74 + k); // hachuré
    put(x, 120);                                                         // double trait fin
    put(x, 130);
  }
  const at = (y, skips) => Correction.inkCoverage(gray, [20, y], [380, y], 9, skips);
  assert.ok(at(30) > 0.95 && at(80) > 0.95 && at(125) > 0.95);
  assert.equal(at(170), 0);
  const blank = { width: 50, height: 50, data: new Uint8Array(2500).fill(240) };
  assert.equal(Correction.inkCoverage(blank, [5, 25], [45, 25], 4), null, 'image sans encre : aucune conclusion');
  // Le vide d'une baie n'est pas compté comme un trait manquant.
  for (let x = 100; x < 300; x++) for (let y = 20; y < 40; y++) gray.data[y * 400 + x] = 250;
  assert.ok(at(30) < 0.6);
  assert.ok(at(30, [[70, 290]]) > 0.95);

  const out = EditorAI.convert(plan(), IMG, {}, env());
  EditorAI.measureInk(out, { width: 1200, height: 1000, data: (() => {
    const d = new Uint8Array(1200 * 1000).fill(255);
    for (const w of plan().walls.slice(0, 4)) for (let t = 0; t <= 1000; t++) {
      const x = Math.round(w.x1 + (w.x2 - w.x1) * t / 1000), y = Math.round(w.y1 + (w.y2 - w.y1) * t / 1000);
      for (let k = -4; k <= 4; k++) for (let l = -4; l <= 4; l++) if (x + k >= 0 && y + l >= 0) d[(y + l) * 1200 + x + k] = 0;
    }
    return d;
  })() }, p => [p[0] * 100, p[1] * 100]);
  assert.ok(out.walls.slice(0, 4).every(w => w.review.ink > 0.95));
  assert.ok(out.walls[4].review.ink < 0.1, 'cloison absente de l’image');
});

test('Plan incliné : un vrai mur en biais garde son angle, un scan de travers est remis d’équerre', () => {
  const ai = plan();
  ai.walls[1] = wall(1000, 0, 1080, 800); // 5,7° : redressé d'office auparavant
  const oblique = open(ai).out.walls[1];
  near(oblique.to[0] - oblique.from[0], 0.8, 0.051);

  const a = 3 * Math.PI / 180, turn = ([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + 60, x * Math.sin(a) + y * Math.cos(a)];
  const tilted = plan();
  tilted.walls = tilted.walls.map(w => { const p = turn([w.x1, w.y1]), q = turn([w.x2, w.y2]); return wall(p[0], p[1], q[0], q[1], w.kind); });
  tilted.rooms = [];
  tilted.openings = [];
  const walls = EditorAI.convert(tilted, IMG, {}, env()).walls;
  assert.equal(walls.length, 5);
  assert.ok(walls.every(w => w.from[0] === w.to[0] || w.from[1] === w.to[1]));
});

test('Erreur rouge : « Accepter » sans motif ne débloque rien, un motif écrit la garde et le consigne', () => {
  const ai = plan();
  ai.rooms = [rect('Séjour', 0, 0, 500, 800)];
  const { session } = open(ai);
  const item = byCode(session, 'coverage-low');
  assert.equal(item.severity, 'error');
  for (const action of ['accepted', 'corrected', 'ignored']) {
    assert.equal(session.resolveItem(item.id, action).needsReason, true);
    assert.equal(session.canApply(), false);
  }
  assert.equal(session.resolveItem(item.id, 'accepted', 'ok').needsReason, true, 'motif trop court');
  session.resolveItem(item.id, 'accepted', 'Le patio central n’est pas une pièce.');
  assert.equal(session.canApply(), true);
  const decision = session.applyDecisions().reviewDecisions.find(d => d.id === item.id);
  assert.equal(decision.kept, true);
  assert.match(decision.correction, /patio/);
  session.resetItem(item.id);
  assert.equal(session.canApply(), false);
});

test('Pièces manquantes : la correction les crée d’après les murs, et le contrôle rejoué lève l’erreur', () => {
  const ai = plan();
  ai.rooms = [];
  const { session } = open(ai);
  assert.equal(session.canApply(), false, 'aucune pièce');
  ai.rooms = [rect('Séjour', 0, 0, 500, 800)];
  const two = open(ai).session;
  const item = byCode(two, 'coverage-low');
  assert.deepEqual(item.fixes.map(f => f.id), ['add-rooms']);
  assert.equal(two.applyFix(item.id, 'add-rooms').ok, true);
  assert.equal(two.canApply(), true);
  const rooms = two.applyDecisions().rooms;
  assert.equal(rooms.length, 2);
  assert.deepEqual(rooms[1].bounds, { xMin: 5, xMax: 10, zMin: 0, zMax: 8 });
  // La pièce créée doit être nommée : le doute reste affiché, sans bloquer.
  const named = two.getItems().find(it => it.source === 'confidence' && it.type === 'pièce');
  assert.ok(named);
  two.applyFix(named.id, 'rename', 'Chambre parents');
  assert.equal(two.applyDecisions().rooms[1].name, 'CHAMBRE PARENTS');
  assert.equal(two.applyDecisions().rooms[1].id, 'chambre-parents');
  // Annuler la création remet l'erreur.
  two.resetItem(item.id);
  assert.equal(two.applyDecisions().rooms.length, 1);
  assert.equal(two.canApply(), false);
});

test('Pièce au contour croisé : signalée une seule fois, retracée d’après les murs ou laissée de côté', () => {
  const ai = plan();
  ai.rooms[1] = { name: 'Chambre', polygon: [[500, 0], [1000, 800], [1000, 0], [500, 800]] };
  const { session } = open(ai);
  const items = session.getItems().filter(it => it.label === 'Chambre');
  assert.equal(items.length, 1);
  assert.equal(items[0].code, 'room-polygon');
  assert.equal(session.applyFix(items[0].id, 'reclose').ok, true);
  assert.equal(session.canApply(), true);
  const room = session.applyDecisions().rooms.find(r => r.name === 'CHAMBRE');
  assert.deepEqual(room.bounds, { xMin: 5, xMax: 10, zMin: 0, zMax: 8 });

  const other = open(ai).session;
  other.resolveItem(items[0].id, 'ignored');
  assert.equal(other.getItems().find(it => it.id === items[0].id).status, 'ignored');
  assert.equal(other.canApply(), false, 'sans cette pièce, la couverture reste insuffisante');
});

test('Pièces en double et murs isolés : retirés, puis contrôlés de nouveau', () => {
  const ai = plan();
  ai.rooms.push(rect('Salon', 10, 10, 490, 790));
  const { session } = open(ai);
  const twin = byCode(session, 'coverage-high');
  assert.equal(session.applyFix(twin.id, 'drop-duplicates').ok, true);
  assert.deepEqual(session.applyDecisions().rooms.map(r => r.name), ['SÉJOUR', 'CHAMBRE']);
  assert.equal(session.canApply(), true);

  const far = plan(); // trois lignes de cote prises pour des murs extérieurs
  far.walls.push(wall(0, 900, 1000, 900), wall(0, 930, 500, 930), wall(1100, 0, 1100, 800));
  far.rooms = [rect('Séjour', 0, 0, 500, 800), rect('Chambre', 500, 0, 1000, 800)];
  const s = open(far).session, iso = byCode(s, 'walls-isolated');
  assert.ok(iso && iso.position);
  s.applyFix(iso.id, 'drop-isolated');
  assert.equal(s.applyDecisions().walls.length, 5);
  assert.equal(s.canApply(), true);
});

test('Une correction qui crée une nouvelle erreur est elle-même bloquée', () => {
  const ai = plan();
  ai.rooms[1].uncertain = true;
  const { session } = open(ai);
  const item = session.getItems().find(it => it.label === 'Chambre');
  assert.equal(session.canApply(), true);
  session.resolveItem(item.id, 'ignored');
  assert.equal(session.applyDecisions().rooms.length, 1);
  assert.ok(byCode(session, 'coverage-low'));
  assert.equal(session.canApply(), false);
});

test('Mur trop court : prolongé jusqu’au voisin, ses ouvertures restent en place', () => {
  const walls = [
    { from: [0, 0], to: [6, 0], thick: 0.25, type: 'ext', openings: [] },
    { from: [3, 0.6], to: [3, 4], thick: 0.15, type: 'int', uncertain: true, openings: [{ type: 'door', at: 1, w: 0.8 }] },
    { from: [0, 4], to: [6, 4], thick: 0.25, type: 'ext', openings: [] }
  ];
  const out = { walls, rooms: [{ id: 'a', name: 'A', bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 4 } }], columns: [], furniture: [],
    toVerify: [{ type: 'mur', label: 'Cloison', reason: 'Trait flou', position: { x: 3, z: 2.3 }, uncertain: true }] };
  const session = Review.createReviewSession(Review.assessProposal({}, out, {}), out);
  const item = session.getItems()[0];
  assert.ok(item.fixes.some(f => f.id === 'join'));
  session.applyFix(item.id, 'join');
  const fixed = session.applyDecisions().walls[1];
  assert.deepEqual(fixed.from, [3, 0]);
  near(fixed.from[1] + fixed.openings[0].at, 1.6);
  assert.deepEqual(walls[1].from, [3, 0.6], 'la proposition de départ reste intacte');
});

test('Ouverture écartée : posée sur le mur voisin avec sa largeur lue', () => {
  const ai = plan();
  ai.openings.push({ kind: 'window', x: 750, y: 90, width: 140 });
  const { session } = open(ai);
  const item = session.getItems().find(it => it.type === 'ouverture');
  assert.equal(session.applyFix(item.id, 'attach').ok, true);
  const o = session.applyDecisions().walls[0].openings[0];
  assert.equal(o.type, 'window');
  assert.equal(o.w, 1.4);
  near(o.at, 7.5);
});

test('Surface inscrite contredite : levée seulement quand le contour la retrouve', () => {
  const vec = polygon => EditorAI.vectorToProposal({
    walls: [[0, 0, 5, 0], [5, 0, 5, 4], [5, 4, 0, 4], [0, 4, 0, 0]].map(([a, b, c, d]) => ({ from: [a, b], to: [c, d], thick: 0.2, type: 'ext', openings: [] })),
    rooms: [{ name: 'Séjour', polygon }],
    toVerify: [{ kind: 'area', blocking: true, reason: 'surface du contour ≠ surface inscrite', declaredArea: 20, roomName: 'Séjour', coords: { at: [2.5, 2] } }]
  }, {});
  const { out, assessment } = vec([[0, 0], [3, 0], [3, 4], [0, 4]]);
  const session = Review.createReviewSession(assessment, out);
  const item = byCode(session, 'area');
  assert.equal(session.canApply(), false);
  session.applyFix(item.id, 'rename', 'Salon');
  assert.equal(session.canApply(), false, 'renommer ne corrige pas une surface');
  session.applyFix(item.id, 'reclose');
  assert.equal(session.canApply(), true);
});

test('Double cote : moyenne pondérée si elles concordent, étirement signalé sinon', () => {
  const h = { p1: [0, 0], p2: [1000, 0], meters: 10 };
  const ok = PlanHomography.combineDimensions([h, { p1: [0, 0], p2: [0, 402], meters: 4 }]);
  assert.equal(ok.ok, true);
  near(ok.pxPerMeter, 100.07, 0.01);
  const stretched = PlanHomography.combineDimensions([h, { p1: [0, 0], p2: [0, 440], meters: 4 }]);
  assert.equal(stretched.ok, false);
  assert.equal(stretched.stretched, true);
  assert.equal(PlanHomography.combineDimensions([h, { p1: [0, 50], p2: [440, 50], meters: 4 }]).stretched, false);

  const pi = { calibrated: true, pxPerMeter: 100 };
  assert.equal(EditorAI.scaleTrust({}), 'none');
  assert.equal(EditorAI.scaleTrust(pi), 'single');
  assert.equal(EditorAI.scaleTrust({ ...pi, controlCheck: { ok: true, alert: false } }), 'double');
  assert.equal(EditorAI.scaleTrust({ ...pi, controlCheck: { ok: false, alert: true } }), 'conflict');
});

test('Pièce retracée là où une pièce sans nom vient d’être créée : elle lui donne son nom', () => {
  const ai = plan();
  ai.rooms = [rect('Séjour', 0, 0, 500, 800), { name: 'Chambre', polygon: [[500, 0], [1000, 800], [1000, 0], [500, 800]] }];
  const { session } = open(ai);
  session.applyFix(byCode(session, 'coverage-low').id, 'add-rooms');
  assert.equal(session.applyFix(byCode(session, 'room-polygon').id, 'reclose').ok, true);
  assert.deepEqual(session.applyDecisions().rooms.map(r => r.name), ['SÉJOUR', 'CHAMBRE']);
  assert.equal(session.canApply(), true);
});

test('Mur ouvert entre deux pièces : signalé, et le contour ne déborde jamais sur la voisine', () => {
  const ai = plan();
  ai.walls[4] = wall(500, 60, 500, 800, 'interior'); // s'arrête à 0,60 m du mur nord
  ai.rooms[1] = { name: 'Chambre', polygon: [[500, 0], [1000, 800], [1000, 0], [500, 800]] };
  const { session } = open(ai);
  const room = byCode(session, 'room-polygon');
  const res = session.applyFix(room.id, 'reclose');
  assert.equal(res.ok, false);
  assert.match(res.message, /déborde sur « SÉJOUR »/);
  assert.equal(session.canApply(), false);
  const gap = session.getItems().find(it => it.type === 'mur' && /s’arrête à 0,60 m/.test(it.reason));
  assert.ok(gap, 'le jour est proposé à la correction');
  assert.equal(session.applyFix(gap.id, 'join').ok, true);
  assert.equal(session.applyFix(room.id, 'reclose').ok, true);
  assert.equal(session.canApply(), true);
  assert.equal(session.applyDecisions().rooms.find(r => r.name === 'CHAMBRE').bounds.xMin, 5);
});

test('Espace fermé oublié : signalé même quand la couverture globale paraît bonne', () => {
  const ai = plan();
  ai.walls.push(wall(0, 500, 500, 500, 'interior'));
  ai.rooms[0] = rect('Séjour', 0, 0, 500, 500); // l'espace 0–5 × 5–8 m n'a pas de pièce
  const { session } = open(ai);
  assert.equal(session.canApply(), true);
  const item = byCode(session, 'space-empty');
  assert.equal(item.severity, 'warning');
  assert.deepEqual(item.position, { x: 2.5, z: 6.5 });
  assert.equal(session.applyFix(item.id, 'add-rooms').ok, true);
  assert.equal(session.applyDecisions().rooms.length, 3);
  assert.equal(byCode(session, 'space-empty').status, 'corrected');
});
