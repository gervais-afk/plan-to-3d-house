// Plans de fondation et de coffrage : chaque élément lu, chaque oubli signalé.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../server/structureSheet.js'), Report = require('../server/structureReport.js');
const K = 40, X0 = 100, Y0 = 150, INK = [0, 0, 0], GREY = [127, 127, 127];

/** Trame de 2 × 2 axes (4 m × 3 m), quatre poteaux 20 × 20, éléments porteurs de 20 cm. */
function sheet(type, change = {}) {
  const segments = [], curves = [], filledPolys = [], texts = [];
  const p = (x, y) => [X0 + x * K, Y0 + y * K];
  const line = (x1, y1, x2, y2, rgb = INK, lw = 0.24) => { const [a, b] = [p(x1, y1), p(x2, y2)]; segments.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroked: true, lw, rgb }); };
  const text = (str, x, y, a = 0) => { const [px, py] = p(x, y); const w = str.length * 4; texts.push({ str, x: px - (a ? 0 : w / 2), y: py - (a ? w / 2 : 2.8), w, h: 8, a }); };
  const circle = (x, y, r) => { const [cx, cy] = p(x, y), R = r * K, c = R * 0.5523, q = [[cx + R, cy], [cx, cy + R], [cx - R, cy], [cx, cy - R]], t = [[0, c], [-c, 0], [0, -c], [c, 0]];
    for (let i = 0; i < 4; i++) { const n = (i + 1) % 4; curves.push({ p0: q[i], p1: [q[i][0] + t[i][0], q[i][1] + t[i][1]], p2: [q[n][0] - t[n][0], q[n][1] - t[n][1]], p3: q[n] }); } };
  // Axe exporté en petits traits : un long, un court…
  const axis = (dir, at, from, to, name) => { let v = from, long = true; while (v < to) { const e = Math.min(to, v + (long ? 0.45 : 0.12)); dir === 'V' ? line(at, v, at, e, GREY) : line(v, at, e, at, GREY); v = e + 0.15; long = !long; }
    const [x, y] = dir === 'V' ? [at, from - 0.4] : [from - 0.4, at]; circle(x, y, 0.3); text(name, x, y); };
  const names = change.names || ['1', '2', 'a', 'b'];
  axis('V', 0, -1.2, 4, names[0]); axis('V', 4, -1.2, 4, names[1]); axis('H', 0, -1.2, 5, names[2]); axis('H', 3, -1.2, 5, names[3]);
  const posts = [[0, 0], [4, 0], [0, 3], [4, 3]];
  posts.forEach(([x, y]) => filledPolys.push({ pts: [p(x - 0.1, y - 0.1), p(x + 0.1, y - 0.1), p(x + 0.1, y + 0.1), p(x - 0.1, y + 0.1)], rgb: [200, 60, 50] }));
  for (const d of [-0.1, 0.1]) { line(0.1, d, 3.9, d); line(0.1, 3 + d, 3.9, 3 + d); line(d, 0.1, d, 2.9); line(4 + d, 0.1, 4 + d, 2.9); }
  if (type === 'fondation') posts.forEach(([x, y], i) => {
    if (change.sansSemelle === i) return;
    const r = change.grande === i ? 0.6 : 0.4;
    line(x - r, y - r, x + r, y - r); line(x + r, y - r, x + r, y + r); line(x + r, y + r, x - r, y + r); line(x - r, y + r, x - r, y - r);
    if (change.sansRepere !== i) text('S1', x + 0.6, y - 0.6);
  }); else {
    text(change.section || '(20 x 40)', 2, 0.35); text('(20 x 40)', 2, 3.35); text('(20 x 40)', -0.35, 1.5, 90); text('(20 x 40)', 4.35, 1.5, 90);
    if (!change.dalleMuette) { circle(2, 1.5, 0.3); text('d', 2, 1.5); line(0.1, 0.1, 1.76, 1.32); line(2.24, 1.68, 3.9, 2.9); circle(3, 1, 0.3); text('16+4', 3, 1);
      line(1, 1, 1, 2, INK, 0.7); line(1, 1, 1.15, 1.2, INK, 0.7); line(1, 2, 0.85, 1.8, INK, 0.7); }
  }
  circle(3, 2.2, 0.3); text('+3.00', 3, 2.2);
  if (change.oubli) line(1.2, 2.2, 2.6, 2.6);
  return S.analyze({ w: 400, h: 400, segments, curves, filledPolys, texts, ptsPerMeter: K, type });
}
const ids = (r, niveau) => r.controles.filter(c => !niveau || c.niveau === niveau).map(c => c.id);

test('Une fondation complète : axes, poteaux, semelles et longrines, rien d’inexpliqué', () => {
  const r = sheet('fondation');
  assert.deepEqual([r.axes.length, r.poteaux.length, r.semelles.length, r.porteurs.length], [4, 4, 4, 4]);
  assert.ok(r.semelles.every(s => s.repere === 'S1' && s.w === 0.8 && s.poteaux === 1));
  assert.ok(r.porteurs.every(b => b.largeur === 0.2));
  assert.deepEqual(r.inexpliques, []);
  assert.equal(r.pret, true);
});

test('Des petits traits alignés redeviennent un axe, pas des dizaines d’éléments', () => {
  const r = sheet('fondation');
  assert.equal(r.tirets.mixtes, 4);
  assert.deepEqual(r.axes.map(a => a.label).sort(), ['1', '2', 'a', 'b']);
});

test('Un poteau sans semelle bloque', () => {
  const r = sheet('fondation', { sansSemelle: 2 });
  assert.ok(ids(r, 'bloquant').includes('poteau-semelle'));
  assert.equal(r.pret, false);
});

test('Une semelle sans repère reçoit une proposition, jamais un repère inventé', () => {
  const r = sheet('fondation', { sansRepere: 1 }), s = r.semelles.find(x => !x.repere);
  assert.equal(s.propose, 'S1');
  assert.ok(ids(r, 'alerte').includes('semelle-reperee'));
});

test('Un même repère pour deux tailles de semelle bloque', () => {
  assert.ok(ids(sheet('fondation', { grande: 3 }), 'bloquant').includes('type-semelle'));
});

test('Un trait que personne n’explique est montré et bloque', () => {
  for (const type of ['fondation', 'coffrage']) {
    const r = sheet(type, { oubli: true });
    assert.equal(r.inexpliques.length, 1);
    assert.ok(ids(r, 'bloquant').includes('rien-oublie'));
  }
});

test('Un coffrage complet : poutres avec section, dalle avec épaisseur et sens', () => {
  const r = sheet('coffrage'), d = r.dalles[0];
  assert.equal(r.porteurs.length, 4);
  assert.ok(r.porteurs.every(b => b.section === '20 × 40'));
  assert.deepEqual([r.dalles.length, d.repere, d.epaisseur, d.sens], [1, 'd', '16+4', 'vertical']);
  assert.deepEqual(r.inexpliques, []);
  assert.equal(r.pret, true);
});

test('Largeur écrite différente du dessin, et zone sans indication', () => {
  assert.ok(ids(sheet('coffrage', { section: '(30 x 40)' }), 'bloquant').includes('largeur-poutre'));
  assert.ok(ids(sheet('coffrage', { dalleMuette: true })).includes('dalle-repere'));
});

test('Comparaison : plans concordants, puis axe renommé', () => {
  const f = sheet('fondation');
  const ok = S.compare(f, sheet('coffrage'));
  assert.equal(ok.superposes, 4);
  assert.deepEqual(ok.controles, []);
  const bad = S.compare(f, sheet('coffrage', { names: ['1', '2', 'b', 'c'] }));
  assert.deepEqual(bad.controles.map(c => c.id), ['axes-meme-nom']);
});

test('Le compte rendu échappe les textes du plan', () => {
  const lecture = sheet('fondation');
  lecture.controles.push({ id: 'x', niveau: 'alerte', message: '<img src=x>', points: [] });
  const html = Report.html([{ input: { w: 400, h: 400, segments: [], curves: [] }, lecture }]);
  assert.ok(html.includes('&lt;img') && !html.includes('<img'));
});
