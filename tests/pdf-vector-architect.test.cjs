// Plans d'architecte exportés de CAO (ArchiCAD et équivalents) : stylo de coupe des murs, enduits en
// traits fins, pièces en aplats de couleur étiquetés « Nom / A: 14,59 m² / hsp: 2,80 m ».
// Principe vérifié : tout ce qui est extrait vient du tracé ; ce qui n'y est pas est signalé, jamais inventé.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PdfVectorExtract = require('../js/pdfVectorExtract.js');
const EditorAI = require('../js/editorAI.js');
const PlanProposalReview = require('../js/planProposalReview.js');

const OPS = PdfVectorExtract.DEFAULT_OPS;

/**
 * Plan synthétique au 1/50 : deux pièces séparées par une cloison avec porte, une fenêtre cotée 120/120
 * en façade nord. Murs = cœur 15 cm au stylo de coupe (0,709 pt) + enduits fins à ±9 cm (18 cm finis).
 */
function buildArchitectPlan({ sejourArea = '14,59', crossing = false } = {}) {
  const ppm = PdfVectorExtract.ptsPerMeterForDenominator(50);
  const pageH = 842;
  const toPdf = (x, z) => [60 + x * ppm, pageH - (60 + z * ppm)];
  const fnArray = [];
  const argsArray = [];
  const push = (fn, args) => { fnArray.push(fn); argsArray.push(args); };

  const line = (x1, z1, x2, z2) => {
    push(OPS.moveTo, toPdf(x1, z1));
    push(OPS.lineTo, toPdf(x2, z2));
    push(OPS.stroke, []);
  };
  // Tronçon de mur : cœur au stylo de coupe, enduits en trait fin.
  const wallPiece = (x1, z1, x2, z2) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const nx = -(z2 - z1) / len, nz = (x2 - x1) / len;
    push(OPS.setLineWidth, [0.709]);
    for (const o of [-0.075, 0.075]) line(x1 + nx * o, z1 + nz * o, x2 + nx * o, z2 + nz * o);
    push(OPS.setLineWidth, [0.05]);
    for (const o of [-0.09, 0.09]) line(x1 + nx * o, z1 + nz * o, x2 + nx * o, z2 + nz * o);
  };
  const zone = (rgb, poly) => {
    push(OPS.setFillRGBColor, rgb);
    poly.forEach((p, i) => push(i ? OPS.lineTo : OPS.moveTo, toPdf(p[0], p[1])));
    push(OPS.closePath, []);
    push(OPS.eoFill, []);
  };

  // Aplats des pièces (sous les murs, comme dans l'export CAO).
  zone([186, 208, 243], [[0.09, 0.09], [3.91, 0.09], [3.91, 3.91], [0.09, 3.91]]);
  zone([255, 225, 250], [[4.09, 0.09], [6.91, 0.09], [6.91, 3.91], [4.09, 3.91]]);

  // Façade nord interrompue par la fenêtre (x 1,5 → 2,7), autres murs continus.
  wallPiece(0, 0, 1.5, 0);
  wallPiece(2.7, 0, 7, 0);
  wallPiece(7, 0, 7, 4);
  wallPiece(7, 4, 0, 4);
  wallPiece(0, 4, 0, 0);
  // Cloison x = 4 interrompue par la porte (z 1,0 → 1,8).
  wallPiece(4, 0, 4, 1.0);
  if (crossing) {
    // Interruption de 1,00 m dont 18 cm sont l'épaisseur d'un mur qui bute dessus (z 1,82 → 2,00).
    wallPiece(4, 2.0, 4, 4);
    wallPiece(4.09, 1.91, 7, 1.91);
  } else {
    wallPiece(4, 1.8, 4, 4);
  }

  // Vitrage : deux traits fins dans l'épaisseur, sur toute la largeur de l'interruption.
  push(OPS.setLineWidth, [0.05]);
  line(1.5, -0.02, 2.7, -0.02);
  line(1.5, 0.02, 2.7, 0.02);

  // Battement de porte : pivot sur la face de la cloison, vantail fermé dans le plan du mur.
  const k = 0.55228475, r = 0.8, hx = 4.075, hz = 1.0;
  push(OPS.moveTo, toPdf(hx, hz + r));
  push(OPS.curveTo, [...toPdf(hx + k * r, hz + r), ...toPdf(hx + r, hz + k * r), ...toPdf(hx + r, hz)]);
  push(OPS.stroke, []);
  line(hx, hz, hx + r, hz);

  const items = [];
  const text = (str, x, z) => {
    const [px, py] = toPdf(x, z);
    items.push({ str, transform: [8, 0, 0, 8, px, py], width: str.length * 4, height: 8 });
  };
  // Étiquettes de pièces, tokens séparés comme dans l'export CAO.
  [['Séjour', 2.0, 1.6], ['A:', 1.6, 1.9], [sejourArea, 2.0, 1.9], ['m', 2.4, 1.9], ['2', 2.5, 1.85], ['hsp:', 1.6, 2.1], ['2,80', 2.0, 2.1], ['m', 2.4, 2.1]]
    .forEach(([s, x, z]) => text(s, x, z));
  [['Chambre', 5.5, 1.6], ['A:', 5.1, 1.9], ['10,77', 5.5, 1.9], ['m', 5.9, 1.9], ['2', 6.0, 1.85], ['hsp:', 5.1, 2.1], ['2,80', 5.5, 2.1], ['m', 5.9, 2.1]]
    .forEach(([s, x, z]) => text(s, x, z));
  // Cote empilée de la fenêtre : largeur puis hauteur, à l'aplomb de l'ouverture.
  text('120', 2.1, -0.8);
  text('120', 2.1, -0.6);

  return { operatorList: { fnArray, argsArray }, textContent: { items }, pageHeightPt: pageH, ppm };
}

function extractPlan(opts) {
  const plan = buildArchitectPlan(opts);
  return PdfVectorExtract.extract({
    operatorList: plan.operatorList,
    textContent: plan.textContent,
    pageHeightPt: plan.pageHeightPt,
    ptsPerMeter: plan.ppm
  });
}

test('Plan CAO : murs pris au stylo de coupe, épaisseur finie mesurée sur les enduits (18 cm)', () => {
  const res = extractPlan();
  assert.equal(res.ok, true);
  assert.match(res.stats.wallSource, /stylo de coupe/);
  const xs = res.walls.flatMap(w => [w.from[0], w.to[0]]);
  const zs = res.walls.flatMap(w => [w.from[1], w.to[1]]);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - 7) <= 0.02, 'emprise 7 m entre axes');
  assert.ok(Math.abs(Math.max(...zs) - Math.min(...zs) - 4) <= 0.02, 'emprise 4 m entre axes');
  for (const w of res.walls) assert.ok(Math.abs(w.thick - 0.18) <= 0.005, `mur de ${w.thick} m au lieu de 0,18`);
  assert.equal(res.columns.length, 0, 'aucun poteau inventé');
});

test('Plan CAO : pièces lues sur les aplats colorés, surfaces et hauteur sous plafond de l’architecte', () => {
  const res = extractPlan();
  assert.equal(res.stats.roomSource, 'zones colorées du PDF');
  const names = res.rooms.map(r => r.name).sort();
  assert.deepEqual(names, ['Chambre', 'Séjour']);
  const sejour = res.rooms.find(r => r.name === 'Séjour');
  assert.ok(Math.abs(sejour.area - 14.59) <= 0.05, `Séjour ${sejour.area} m²`);
  assert.equal(res.detectedWallHeight, 2.8);
  assert.ok(!res.toVerify.some(t => t.blocking), 'aucune anomalie bloquante sur un plan cohérent');
});

test('Plan CAO : porte sur l’arc de battement, fenêtre sur le vitrage avec sa hauteur cotée 120/120', () => {
  const res = extractPlan();
  const cloison = res.walls.find(w => Math.abs(w.from[0] - w.to[0]) < 0.01 && w.type === 'int');
  assert.ok(cloison, 'cloison intérieure entre les deux pièces');
  const door = cloison.openings.find(o => o.type === 'door');
  assert.ok(door, 'porte détectée dans la cloison');
  assert.ok(Math.abs(door.w - 0.8) <= 0.02);
  const nord = res.walls.find(w => w.type === 'ext' && w.openings.some(o => o.type === 'window'));
  assert.ok(nord, 'fenêtre en façade');
  const win = nord.openings.find(o => o.type === 'window');
  assert.ok(Math.abs(win.w - 1.2) <= 0.02);
  assert.equal(win.h, 1.2);
  assert.equal(win.heightSource, 'plan');
  // L'allège n'est pas cotée : elle est déduite et signalée, pas présentée comme lue.
  assert.ok(res.toVerify.some(t => t.kind === 'opening' && /Allège/.test(t.reason)));
});

test('Plan CAO : un mur qui bute dans l’interruption n’élargit pas la porte', () => {
  const doors = extractPlan({ crossing: true }).doors;
  assert.equal(doors.length, 1);
  assert.ok(Math.abs(doors[0].w - 0.82) <= 0.03, `porte de ${doors[0].w} m, l’interruption de 1,00 m contient un mur`);
});

test('Plan CAO : une surface d’étiquette contredite par le tracé bloque la validation de la revue', () => {
  const res = extractPlan({ sejourArea: '18,00' });
  const areaIssue = res.toVerify.find(t => t.kind === 'area');
  assert.ok(areaIssue && areaIssue.blocking === true, 'écart de surface signalé comme bloquant');
  const { out, assessment } = EditorAI.vectorToProposal(res, { level: 0 });
  assert.ok(out.toVerify.some(t => t.blocking === true && t.severity === 'error'));
  const session = PlanProposalReview.createReviewSession(assessment, out);
  assert.equal(session.canApply(), false, '« Valider et appliquer » reste désactivé');
  assert.ok(session.getBlockingPending().length >= 1);
});

test('vectorToProposal : un passage libre reste un passage, jamais converti en porte', () => {
  const { out } = EditorAI.vectorToProposal({
    scaleConfirmed: true,
    walls: [{ from: [0, 0], to: [5, 0], thick: 0.18, type: 'int', openings: [{ type: 'open', at: 2, w: 1.5, h: 2.2, sill: 0 }] }],
    rooms: [],
    toVerify: []
  }, { level: 0 });
  assert.equal(out.walls[0].openings[0].type, 'open');
  assert.equal(out.walls[0].openings[0].w, 1.5);
});

// Plans réels (données client, jamais versionnées) : chaque dossier de documents-locaux/ peut porter un
// attendu-extraction.json ; sans lui, rien à contrôler.
const LOCAL_ROOT = path.join(__dirname, '..', 'documents-locaux');
const REAL_PLANS = !fs.existsSync(LOCAL_ROOT) ? [] : fs.readdirSync(LOCAL_ROOT).flatMap(dir => {
  const manifest = path.join(LOCAL_ROOT, dir, 'attendu-extraction.json');
  return fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')).map(p => ({ ...p, dir: path.join(LOCAL_ROOT, dir) })) : [];
});

for (const plan of REAL_PLANS) {
  const pdfPath = path.join(plan.dir, plan.file);
  test(`Plan d'architecte réel ${plan.file} : fidèle au tableau des surfaces`, { skip: !fs.existsSync(pdfPath) && 'plan client absent (documents-locaux)' }, async () => {
    const pdfjs = require('../assets/vendor/pdf.min.js');
    pdfjs.GlobalWorkerOptions.workerSrc = path.join(__dirname, '..', 'assets', 'vendor', 'pdf.worker.min.js');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(pdfPath)), isEvalSupported: false }).promise;
    const page = await doc.getPage(1);
    const tc = await page.getTextContent();
    const scale = PdfVectorExtract.detectScaleProposal(tc.items);
    assert.equal(scale.denominator, plan.denominator, 'échelle lue dans le cartouche');
    const res = await PdfVectorExtract.extractFromPdfPage(page, { ptsPerMeter: scale.ptsPerMeter, ops: pdfjs.OPS });

    assert.equal(res.rooms.length, plan.rooms);
    const total = res.rooms.reduce((s, r) => s + r.area, 0);
    assert.ok(Math.abs(total - plan.total) <= 0.1, `surface totale ${total.toFixed(2)} m² au lieu de ${plan.total}`);
    assert.ok(!res.toVerify.some(t => t.blocking), 'aucune anomalie bloquante');
    assert.equal(res.detectedWallHeight, plan.hsp);

    const xs = res.walls.flatMap(w => [w.from[0], w.to[0]]);
    const zs = res.walls.flatMap(w => [w.from[1], w.to[1]]);
    assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - plan.axes[0]) <= 0.03, 'largeur entre axes');
    assert.ok(Math.abs(Math.max(...zs) - Math.min(...zs) - plan.axes[1]) <= 0.03, 'profondeur entre axes');
    const at18 = res.walls.filter(w => Math.abs(w.thick - plan.thick) <= 0.005).length;
    assert.ok(at18 >= res.walls.length - 2, 'épaisseur de mur cotée');
    assert.equal(res.columns.length, 0, 'aucun poteau inventé');
    assert.ok(res.doors.length >= plan.minDoors, `${res.doors.length} portes`);
    // Chaque ouverture, avec sa largeur en cm, contre le relevé fait sur la planche.
    const cm = list => list.map(o => Math.round(o.w * 100)).sort((a, b) => a - b);
    assert.deepEqual(cm(res.doors), plan.doorWidths, 'largeurs des portes');
    const glazing = res.windows.map(o => `${Math.round(o.w * 100)}/${Math.round(o.h * 100)}`).sort();
    assert.deepEqual(glazing, [...plan.windows].sort(), 'fenêtres et hauteurs cotées');
    // Hauteurs cotées lues sur le plan (ex. 80/220 de la porte d'entrée).
    assert.ok(res.doors.some(d => d.heightSource === 'plan' && d.h === plan.doorHeight));
  });
}
