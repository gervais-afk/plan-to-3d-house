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
