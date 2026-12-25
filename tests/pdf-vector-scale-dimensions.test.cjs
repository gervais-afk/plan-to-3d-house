// Plans d'architecte imprimés « ajustés à la page » : le cartouche garde « 1/50 » alors que le dessin est réduit.
// L'échelle réelle se lit sur les cotes ; sans zones de pièces, l'intérieur se déduit des murs.
const test = require('node:test');
const assert = require('node:assert/strict');

const PdfVectorExtract = require('../js/pdfVectorExtract.js');

const OPS = PdfVectorExtract.DEFAULT_OPS;

/**
 * Maison carrée de 10 × 10 m, cloison au milieu, dessinée au 1/80 réel mais annoncée « ECH : 1/50 ».
 * Murs au stylo de coupe (cœur 15 cm), cotes en mètres le long de lignes de cote fines.
 */
function buildShrunkPlan({ withZone = false } = {}) {
  const ppm = PdfVectorExtract.ptsPerMeterForDenominator(80);
  const pageH = 842;
  const toPdf = (x, z) => [60 + x * ppm, pageH - (60 + z * ppm)];
  const fnArray = [], argsArray = [];
  const push = (fn, args) => { fnArray.push(fn); argsArray.push(args); };
  const line = (x1, z1, x2, z2) => { push(OPS.moveTo, toPdf(x1, z1)); push(OPS.lineTo, toPdf(x2, z2)); push(OPS.stroke, []); };
  const wall = (x1, z1, x2, z2) => {
    const len = Math.hypot(x2 - x1, z2 - z1), nx = -(z2 - z1) / len, nz = (x2 - x1) / len;
    push(OPS.setLineWidth, [1.44]);
    for (const o of [-0.075, 0.075]) line(x1 + nx * o, z1 + nz * o, x2 + nx * o, z2 + nz * o);
  };
  wall(0, 0, 10, 0); wall(10, 0, 10, 10); wall(10, 10, 0, 10); wall(0, 10, 0, 0); wall(5, 0, 5, 10);
  const items = [{ str: 'TITRE DU PLAN : RDC   ECH : 1/50', transform: [8, 0, 0, 8, 60, 40], width: 160, height: 8 }];
  // Cotes : ligne fine sous la maison, texte centré juste au-dessus.
  push(OPS.setLineWidth, [0.1]);
  const cotes = [[0, 2.5], [2.5, 5], [5, 7.5], [7.5, 10], [0, 5], [5, 10], [0, 10]];
  cotes.forEach(([a, b], i) => {
    const z = 11 + i * 0.6;
    line(a, z, b, z);
    const [cx, cy] = toPdf((a + b) / 2, z - 0.15);
    const str = (b - a).toFixed(2).replace('.', ',');
    items.push({ str, transform: [6, 0, 0, 6, cx - 9, cy], width: 18, height: 6 });
  });
  // Noms de pièces, sans zones colorées.
  for (const [name, x] of [['Séjour', 2.5], ['Chambre', 7.5]]) {
    const [px, py] = toPdf(x, 5);
    items.push({ str: name, transform: [7, 0, 0, 7, px - 15, py], width: 30, height: 7 });
  }
  if (withZone) {
    // Une seule petite zone colorée (des toilettes de 1 × 1 m) : elle ne décrit pas le logement.
    push(OPS.setFillRGBColor, [0.8, 0.9, 1]);
    push(OPS.constructPath, [[OPS.rectangle], [...toPdf(1, 2), ppm, ppm]]);
    push(OPS.fill, []);
    const [tx, ty] = toPdf(1.5, 1.5);
    items.push({ str: 'wc', transform: [6, 0, 0, 6, tx - 4, ty], width: 8, height: 6 });
    items.push({ str: 'A: 1,00 m²', transform: [5, 0, 0, 5, tx - 12, ty - 7], width: 24, height: 5 });
  }
  return { operatorList: { fnArray, argsArray }, textContent: { items }, pageHeightPt: pageH, ops: OPS };
}

test('Échelle mesurée sur les cotes : 1/80 retrouvé malgré « 1/50 » au cartouche', () => {
  const plan = buildShrunkPlan();
  const parsed = PdfVectorExtract.parseOperatorList(plan.operatorList, OPS);
  const m = PdfVectorExtract.measureScaleFromDimensions(parsed.segments, plan.textContent.items);
  assert.ok(m, 'échelle mesurée');
  assert.equal(m.denominator, 80);
  assert.ok(m.votes >= 5);
});

test('Une échelle saisie contredite par les cotes est remplacée, et signalée à vérifier', () => {
  const plan = buildShrunkPlan();
  const res = PdfVectorExtract.extract({ ...plan, ptsPerMeter: PdfVectorExtract.ptsPerMeterForDenominator(50) });
  assert.equal(res.scaleSource, 'cotes');
  assert.equal(res.scaleConfirmed, false);
  const xs = res.walls.flatMap(w => [w.from[0], w.to[0]]);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 10) < 0.05, 'maison de 10 m de large');
  assert.ok(res.toVerify.some(t => t.kind === 'scale' && /1\/80, au lieu de 1\/50/.test(t.reason)));
});

test('Une cote témoin de l’architecte n’est jamais remplacée : le désaccord est seulement signalé', () => {
  const plan = buildShrunkPlan();
  const ppm50 = PdfVectorExtract.ptsPerMeterForDenominator(50);
  const confirmedScale = PdfVectorExtract.confirmScale({ witnessPdfPoints: ppm50, witnessRealMeters: 1 });
  const res = PdfVectorExtract.extract({ ...plan, confirmedScale });
  assert.equal(res.scaleSource, 'confirmée');
  assert.ok(Math.abs(res.ptsPerMeter - ppm50) < 1e-6);
  assert.ok(res.toVerify.some(t => t.kind === 'scale' && /ne concorde pas/.test(t.reason)));
});

test('Sans zones de pièces, les murs du pourtour sont extérieurs et la cloison intérieure', () => {
  const res = PdfVectorExtract.extract({ ...buildShrunkPlan(), ptsPerMeter: PdfVectorExtract.ptsPerMeterForDenominator(80) });
  const cloison = res.walls.find(w => Math.abs(w.from[0] - w.to[0]) < 0.05 && Math.abs((w.from[0] + w.to[0]) / 2 - res.walls.reduce((a, x) => a + (x.from[0] + x.to[0]) / 2, 0) / res.walls.length) < 1.5);
  assert.ok(cloison, 'cloison trouvée');
  assert.equal(cloison.type, 'int');
  assert.equal(res.walls.filter(w => w.type === 'ext').length, 4);
});

test('Une seule petite zone colorée ne remplace pas les pièces lues dans les textes', () => {
  const res = PdfVectorExtract.extract({ ...buildShrunkPlan({ withZone: true }), ptsPerMeter: PdfVectorExtract.ptsPerMeterForDenominator(80) });
  assert.equal(res.stats.roomSource, 'textes de pièces');
  const noms = res.rooms.map(r => r.name.toLowerCase());
  assert.ok(noms.includes('séjour') && noms.includes('chambre'), noms.join(', '));
  assert.ok(res.toVerify.some(t => t.kind === 'zone' && /zone\(s\) colorée\(s\) seulement/.test(t.reason)));
});

test('Flèches creuses : la ligne de cote raccourcie de ses deux pointes ne fausse pas l’échelle', () => {
  const ppm = PdfVectorExtract.ptsPerMeterForDenominator(68), segments = [], items = [];
  [1, 1.3, 1.5, 2, 2.55, 3, 3.3, 4, 4.7].forEach((v, i) => {
    const len = v * ppm - 16, y = 100 + i * 40;
    segments.push({ x1: 50, y1: y, x2: 50 + len, y2: y });
    items.push({ str: v.toFixed(2).replace('.', ','), transform: [6, 0, 0, 6, 50 + len / 2 - 9, y + 2], width: 18, height: 6 });
  });
  const m = PdfVectorExtract.measureScaleFromDimensions(segments, items);
  assert.equal(m.denominator, 68);
  assert.ok(Math.abs(m.ptsPerMeter / ppm - 1) < 0.001);
  assert.equal(m.votes, 9);
});

/** Deux étages côte à côte, comme sur une feuille A4 : titres dans les cartouches, portes entrouvertes à 30°. */
function buildTwoFloorSheet({ titles = ['Titre du plan: RDC', 'Titre du plan: Etage'] } = {}) {
  const ppm = 50, pageH = 842, fnArray = [], argsArray = [], items = [];
  const toPdf = (x, z) => [60 + x * ppm, pageH - (60 + z * ppm)];
  const push = (fn, args) => { fnArray.push(fn); argsArray.push(args); };
  const line = (x1, z1, x2, z2) => { push(OPS.moveTo, toPdf(x1, z1)); push(OPS.lineTo, toPdf(x2, z2)); push(OPS.stroke, []); };
  const text = (str, x, z, size = 7) => { const [px, py] = toPdf(x, z); items.push({ str, transform: [size, 0, 0, size, px, py], width: str.length * size * 0.5, height: size }); };
  [0, 9.4].forEach((X, n) => {
    push(OPS.setLineWidth, [1.44]);
    // Enveloppe de 8 × 6 m : la face intérieure du haut est coupée par la cloison, la face extérieure est d'un trait.
    line(X, 0, X + 8, 0); line(X + 0.15, 0.15, X + 3.925, 0.15); line(X + 4.075, 0.15, X + 7.85, 0.15);
    line(X, 6, X + 8, 6); line(X + 0.15, 5.85, X + 3.925, 5.85); line(X + 4.075, 5.85, X + 7.85, 5.85);
    line(X, 0, X, 6); line(X + 0.15, 0.15, X + 0.15, 5.85); line(X + 8, 0, X + 8, 6); line(X + 7.85, 0.15, X + 7.85, 5.85);
    for (const [a, b] of [[0.15, 2.5], [3.4, 5.85]]) { line(X + 3.925, a, X + 3.925, b); line(X + 4.075, a, X + 4.075, b); }
    // Porte de 90 cm dans la cloison : pivot en haut, arc de 30° seulement.
    push(OPS.setLineWidth, [0.1]);
    for (let i = 0; i < 6; i++) line(X + 0.5, 6.6 + i * 0.7, X + 7.5, 6.6 + i * 0.7); // lignes de cote et cartouche
    const r = 0.9, k = r * 4 / 3 * Math.tan(Math.PI / 24), at = a => [X + 4 + r * Math.sin(a), 2.5 + r * Math.cos(a)];
    const [x0, z0] = at(0), a1 = Math.PI / 6, [x3, z3] = at(a1);
    push(OPS.moveTo, toPdf(x0, z0));
    push(OPS.curveTo, [...toPdf(x0 + k, z0), ...toPdf(x3 - k * Math.cos(a1), z3 + k * Math.sin(a1)), ...toPdf(x3, z3)]);
    push(OPS.stroke, []);
    text(n ? 'CHAM 1' : 'SEJOUR', X + 1.5, 3); text('Hall', X + 5.8, 3);
    text('22,00 m', X + 1.4, 3.4); text('2', X + 2, 3.3, 5);
    text(titles[n], X + 1, 8);
  });
  return { operatorList: { fnArray, argsArray }, textContent: { items }, pageHeightPt: pageH, ops: OPS, ptsPerMeter: ppm };
}

test('Deux plans sur une feuille : deux étages superposés, portes entrouvertes et surfaces en exposant reconnues', () => {
  const r = PdfVectorExtract.extract(buildTwoFloorSheet());
  assert.equal(r.floors.length, 2);
  assert.match(r.toVerify[0].reason, /2 étages superposés \(d’après leurs titres\)/);
  const box = level => { const xs = r.walls.filter(w => w.level === level).flatMap(w => [w.from[0], w.to[0]]); return [Math.min(...xs), Math.max(...xs)]; };
  box(0).forEach((x, i) => assert.ok(Math.abs(x - box(1)[i]) < 0.02, 'étages alignés'));
  assert.equal(r.doors.length, 2, 'une porte par étage');
  r.doors.forEach(d => assert.ok(Math.abs(d.w - 0.9) < 0.06));
  assert.deepEqual(r.rooms.map(o => `${o.level} ${o.name}`).sort(), ['0 Hall', '0 SEJOUR', '1 CHAM 1', '1 Hall']);
  assert.equal(r.rooms.find(o => o.name === 'SEJOUR').declaredArea, 22);
  // Le mur du haut est entier malgré sa face intérieure coupée par la cloison.
  assert.ok(r.walls.some(w => w.level === 0 && Math.abs(w.from[1] - 1.275) < 0.02 && Math.abs(Math.abs(w.to[0] - w.from[0]) - 7.85) < 0.1));

  const floors = PdfVectorExtract.splitFloors(r);
  assert.deepEqual(floors.map(f => f.level), [0, 1]);
  floors.forEach(f => f.result.doors.forEach(d => assert.ok(f.result.walls[d.wallIndex].openings.some(o => o.type === 'door'))));
});

test('Titres inversés ou absents : l’ordre suit les titres, sinon la feuille, avec un signalement', () => {
  const swapped = PdfVectorExtract.extract(buildTwoFloorSheet({ titles: ['Titre du plan: Etage', 'Titre du plan: RDC'] }));
  assert.equal(swapped.rooms.find(o => o.name === 'SEJOUR').level, 1);
  const none = PdfVectorExtract.extract(buildTwoFloorSheet({ titles: ['A', 'B'] }));
  assert.equal(none.rooms.find(o => o.name === 'SEJOUR').level, 0);
  assert.match(none.toVerify[0].reason, /sans titre reconnu/);
});

test('Escalier : la suite des marches numérotées donne la cage, le nombre de marches et le sens de montée', () => {
  const sheet = buildTwoFloorSheet(), at = (n, x, z) => sheet.textContent.items.push({ str: String(n), transform: [6, 0, 0, 6, 60 + x * 50 - 3, 842 - (60 + z * 50) - 3], width: 6, height: 6 });
  for (const X of [0, 9.4]) for (let n = 1; n <= 10; n++) at(n, X + 7.4, 5.4 - n * 0.27);
  const stairs = PdfVectorExtract.extract(sheet).stairs;
  assert.deepEqual(stairs.map(s => [s.level, s.steps]), [[0, 10], [1, 10]]);
  assert.ok(stairs[0].path[0][1] > stairs[0].path[9][1], 'on monte vers le haut du plan');
  assert.ok(Math.abs(stairs[0].xMax - (1.2 + 7.85)) < 0.02, 'jusqu’à la face du mur');
  assert.equal(PdfVectorExtract.extract(buildTwoFloorSheet()).stairs.length, 0);
});
