/** Qualité des quatre livrables PDF : polices, montants, échelle des plans, toiture, catalogue, champs inconnus. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { jsPDF } = require('../assets/vendor/jspdf-4.2.1.umd.min.js');
const PdfIdentity = require('../js/pdfIdentity.js');
const PlanBook = require('../js/planBook.js');
const DevisPdf = require('../js/devisPdf.js');
const APSGenerator = require('../js/apsGenerator.js');
const CostEstimate = require('../js/costEstimate.js');
const TechnicalDrawings = require('../js/technicalDrawings.js');

const ROOT = path.join(__dirname, '..');
const PROJECTS = ['residence-verandas', 'villa-serena'].map(slug => [slug, require(`../projects/${slug}/project.json`)]);
const digits = value => String(value).replace(/\D/g, '');

/** jsPDF réel dont on relève les textes (page, position), les rectangles et les images. */
function spy() {
  const log = { texts: [], rects: [], images: [] };
  class SpyPDF extends jsPDF {
    constructor(...args) {
      super(...args);
      const wrap = (name, record) => {
        const original = this[name].bind(this);
        this[name] = (...params) => { record(this.getCurrentPageInfo().pageNumber, params); return original(...params); };
      };
      wrap('text', (page, [value, x, y]) => [].concat(value).forEach(line => log.texts.push({ page, value: String(line), x, y })));
      wrap('rect', (page, [x, y, w, h]) => log.rects.push({ page, x, y, w, h }));
      wrap('addImage', (page, [, , x, y, w, h]) => log.images.push({ page, x, y, w, h }));
    }
  }
  return { SpyPDF, log, has: value => log.texts.some(t => t.value.includes(value)) };
}

test('Polices : intégrées au PDF, accents, « œ » et « ’ » compris, et réduites aux seuls caractères employés', async () => {
  const { doc } = await DevisPdf.exportPDF(PROJECTS[0][1], null, { JsPDF: jsPDF, save: false });
  const raw = Buffer.from(doc.output('arraybuffer')).toString('latin1');
  assert.match(raw, /\/FontFile2/, 'une police TrueType est embarquée');
  assert.match(raw, /\/Identity-H/, 'texte Unicode');
  assert.ok(raw.length < 400000, `${raw.length} octets : seules les polices utilisées doivent être jointes`);
  assert.equal(PdfIdentity.pdfSafe('Maître d’œuvre — 12 m²'), 'Maître d’œuvre — 12 m²');
});

test('Polices : servies par le portail privé et copiées dans l’image de préproduction', () => {
  const portal = fs.readFileSync(path.join(ROOT, 'server/privatePortal.js'), 'utf8');
  const files = fs.readdirSync(path.join(ROOT, 'assets/fonts/pdf')).filter(f => f.endsWith('.ttf'));
  assert.equal(files.length, 4);
  files.forEach(file => assert.ok(portal.includes(file), `${file} absent de la liste du portail`));
  assert.match(fs.readFileSync(path.join(ROOT, 'deploy/staging/Dockerfile.dockerignore'), 'utf8'), /!assets\/fonts\/pdf\//);
});

for (const [slug, project] of PROJECTS) {
  test(`Devis client ${slug} : enveloppe et phasage au franc près, aucun prix à compléter ni détail du bordereau`, async () => {
    const { SpyPDF, log, has } = spy();
    const estimate = CostEstimate.estimate(project, project.estimate);
    const out = await DevisPdf.exportPDF(project, estimate, { JsPDF: SpyPDF, save: false });
    const printed = new Set(log.texts.map(t => digits(t.value)));
    const amounts = [...estimate.lots, ...estimate.phases, ...estimate.annexes, estimate.total, estimate.overall].flatMap(l => [l.low, l.high]).map(v => String(Math.round(v)));
    amounts.forEach(v => assert.ok(printed.has(v), `${v} absent du devis`));
    const all = log.texts.map(t => t.value).join(' ');
    assert.doesNotMatch(all, /compléter|postes? chiffrés?|bordereau|écart/i);
    assert.ok(!printed.has(String(Math.round(estimate.coverage.total))), 'le total partiel du bordereau n’est pas un prix de la maison');
    const finishes = estimate.lots.find(lot => lot.id === 'finitions'), late = estimate.phases.filter(p => p.step > 3);
    ['low', 'high'].forEach(k => assert.ok(Math.abs(late.reduce((s, p) => s + p[k], 0) - finishes[k]) < 1, 'étapes 4 et 5 = second œuvre'));
    assert.match(all, /Le second œuvre, de [\s\S]*déjà compris/);
    assert.match(all, /métré remis aux entreprises/);
    assert.equal(out.pages, 4);
    assert.ok(has('Montants hors taxes') && has('Enveloppe globale TTC'), 'hors taxes, puis TTC');
    assert.match(all, /par convention du cabinet/);
    [out.model.vat.works.ttc.low, out.model.vat.works.ttc.high].forEach(v => assert.ok(digits(all).includes(String(Math.round(v))), 'enveloppe TTC'));
    assert.ok(!log.texts.some(t => t.value === '0'));
    log.texts.forEach(t => assert.ok(t.y <= 297, `« ${t.value} » sort de la page ${t.page}`));
  });

  test(`Métré entreprises ${slug} : toutes les quantités, des cases vides et aucun montant du cabinet`, async () => {
    const { SpyPDF, log, has } = spy();
    const estimate = CostEstimate.estimate(project, project.estimate);
    const out = await DevisPdf.exportMetrePDF(project, estimate, { JsPDF: SpyPDF, save: false });
    const values = log.texts.map(t => t.value), all = values.join(' ').replace(/\s+/g, ' ');
    assert.equal(out.filename, `${slug}-metre-entreprises.pdf`);
    assert.equal(out.model.count, estimate.materials.length);
    const quantities = values.filter(v => v !== '');
    estimate.materials.forEach(m => assert.ok(quantities.includes(PdfIdentity.pdfSafe(DevisPdf.qty(m.quantity))), `${m.label} : ${m.quantity}`));
    out.model.notQuantified.forEach(line => assert.ok(all.includes(line), line));
    assert.match(all, /étude de sol/); assert.match(all, /étude de structure/);
    // Le modèle ne porte que des quantités : ni prix, ni source, ni fourchette.
    assert.deepEqual(Object.keys(out.model.lots[0].items[0]).sort(), ['label', 'lot', 'quantity', 'rule', 'unit']);
    assert.doesNotMatch(JSON.stringify(out.model), /price|cost|"low"|"mid"|"high"|FCFA|LeFisk|standing/i);
    // Aucun montant imprimé : ni enveloppe, ni lot, ni étape, ni annexe, ni prix repère, ni écart.
    const ranges = [...estimate.lots, ...estimate.phases, ...estimate.annexes, estimate.total, estimate.overall, estimate.coverage.gap];
    const secret = [...ranges.flatMap(r => [r.low, r.mid, r.high]), estimate.coverage.total,
      ...estimate.materials.filter(CostEstimate.isPriced).flatMap(m => [m.unitPrice, m.cost])].map(v => String(Math.round(v)));
    const known = new Set(estimate.materials.map(m => digits(DevisPdf.qty(m.quantity))));
    const printed = new Set(values.map(digits));
    secret.filter(v => !known.has(v)).forEach(v => assert.ok(!printed.has(v), `montant du cabinet imprimé : ${v}`));
    assert.doesNotMatch(all, /enveloppe|budget|LeFisk|standing|\d FCFA|écart|prix repère/i);
    // Une case de montant et une case de prix unitaire par poste, au moins.
    assert.ok(has('Sous-total du lot') && has('Total de l’offre') && has('Signature'));
    const boxes = log.rects.filter(r => r.h > 4 && r.h < 30 && r.x > 100 && r.w < 45);
    assert.ok(boxes.length >= 2 * out.model.count, `${boxes.length} cases à remplir`);
    [...log.texts, ...log.rects].forEach(t => assert.ok(t.y <= 297));
  });

  test(`APS ${slug} : plans cotés à l’échelle, aucune page vide, champs inconnus laissés à compléter`, async () => {
    const { SpyPDF, log, has } = spy();
    const doc = await APSGenerator.generateAPS(project, null, null, { JsPDF: SpyPDF, save: false });
    assert.ok(log.texts.some(t => /^Échelle 1:\d+$/.test(t.value)));
    for (let page = 1; page <= doc.getNumberOfPages(); page++) {
      const lines = log.texts.filter(t => t.page === page);
      assert.ok(lines.length > 12, `page ${page} presque vide`);
    }
    assert.ok(has('À compléter'));
    assert.ok(!has('TTC'), 'le référentiel ne dit pas si ses prix sont TTC');
  });

  test(`Plan ${slug} : 1 m du projet mesure exactement 1000 / échelle mm sur le papier`, () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a3', orientation: 'landscape' }), lines = [], original = doc.line.bind(doc);
    doc.line = (x1, y1, x2, y2, ...rest) => { lines.push(Math.abs(x2 - x1)); return original(x1, y1, x2, y2, ...rest); };
    const bounds = PlanBook.levelBounds(project, 0), box = { x: 20, y: 40, w: 270, h: 220 };
    const denominator = PlanBook.planScale(bounds, box);
    PlanBook.drawPlan(doc, project, 0, box, denominator);
    const xs = bounds.walls.flatMap(w => [w.from[0], w.to[0]]), width = (Math.max(...xs) - Math.min(...xs)) * 1000 / denominator;
    assert.ok(lines.some(l => Math.abs(l - width) < 0.01), `cote totale de ${width.toFixed(2)} mm attendue`);
  });
}

test('Devis : daté du jour de sa génération, sans inventer de date d’émission', async () => {
  const { SpyPDF, has } = spy();
  const out = await DevisPdf.exportPDF(PROJECTS[0][1], null, { JsPDF: SpyPDF, save: false });
  assert.ok(has(`Document généré le ${out.model.generatedLabel}`));
  assert.ok(!has('DATE D’ÉMISSION'));
});

test('Métré : réservé au cabinet, refusé au client invité', async () => {
  globalThis.PORTAL_CONTEXT = { role: 'comment' };
  try {
    assert.equal(DevisPdf.canExportMetre(), false);
    await assert.rejects(DevisPdf.exportMetrePDF(PROJECTS[0][1], null, { JsPDF: jsPDF, save: false }), /réservé au cabinet/);
    globalThis.PORTAL_CONTEXT = { role: 'architect' };
    assert.equal(DevisPdf.canExportMetre(), true);
  } finally { delete globalThis.PORTAL_CONTEXT; }
});

test('TVA : le devis n’affirme que ce que le référentiel précise', () => {
  assert.match(PdfIdentity.vatStatus({ ht: true }).note, /hors taxes.*en sus/);
  assert.match(PdfIdentity.vatStatus({ label: 'Tarif (TVA 19,25 % incluse)' }).note, /toutes taxes comprises/);
  const silent = PdfIdentity.vatStatus({ label: 'LeFisk' });
  assert.equal(silent.short, 'Montants hors taxes');
  assert.match(silent.note, /par convention du cabinet : le référentiel de prix ne précise pas/);
});

test('TVA : montants hors taxes inchangés, TVA et TTC justes, permis et terrain non taxés', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) <= 1, `${a} ≠ ${b}`);
  const expected = { 'residence-verandas': [80232377, 102326755, 95543781, 121891327], 'villa-serena': [33204450, 42348286, 39541128, 50445153] };
  for (const [slug, project] of PROJECTS) {
    const model = DevisPdf.buildModel(project), [low, high, ttcLow, ttcHigh] = expected[slug];
    near(model.totals.low, low); near(model.totals.high, high);
    near(model.vat.works.ttc.low, ttcLow); near(model.vat.works.ttc.high, ttcHigh);
    near(model.vat.overall.vat.mid, (model.overall.mid - model.lots.find(lot => lot.id === 'permis').mid) * 0.1925);
  }
  const land = CostEstimate.estimate(PROJECTS[1][1], { land: true, plotArea: 400 }), bare = CostEstimate.estimate(PROJECTS[1][1]);
  near(PdfIdentity.vatAmounts(land).overall.vat.high, PdfIdentity.vatAmounts(bare).overall.vat.high);
  const included = CostEstimate.estimate(PROJECTS[1][1], { profile: 'spec', vat: true });
  assert.equal(PdfIdentity.vatAmounts(included), null, 'TVA déjà dans les prix : jamais ajoutée deux fois');
  // Un référentiel publié HT donne le même TTC, que la TVA soit ajoutée par l'estimation ou par le devis.
  const excluded = CostEstimate.estimate(PROJECTS[1][1], { profile: 'spec', vat: false });
  near(PdfIdentity.vatAmounts(excluded).overall.ttc.high, included.overall.high);
});

test('Toiture : même type que la maquette 3D, et surface réelle des dalles pour une terrasse', () => {
  const serena = structuredClone(PROJECTS[1][1]);
  assert.equal(TechnicalDrawings.computeRoofPlan(serena).type, 'flat', 'villa-serena est couverte par une terrasse');
  serena.canopies = [
    { auto: true, type: 'slab', name: 'Toit-terrasse 1', xMin: 0, xMax: 4, zMin: 0, zMax: 2 },
    { auto: true, type: 'slab', name: 'Toit-terrasse 2', xMin: 0, xMax: 2, zMin: 0, zMax: 5 }
  ];
  assert.equal(TechnicalDrawings.computeRoofPlan(serena).roofArea, 14, 'réunion des dalles, sans compter deux fois le recouvrement');
  serena.config.roofStyle = 'hip';
  assert.equal(TechnicalDrawings.computeRoofPlan(serena).type, 'hip');
});

test('Catalogue : titre exact et légendes débarrassées des mentions techniques', () => {
  assert.equal(PlanBook.catalogTitle([{ category: 'living' }, { category: 'room' }]), 'Catalogue des intérieurs');
  assert.equal(PlanBook.catalogTitle([{ category: 'living' }, { category: 'facade' }]), 'Catalogue d’images');
  assert.equal(PlanBook.viewLabel({ label: 'Séjour / Véranda — vue intérieure de référence (maquette 3D)' }), 'Séjour / Véranda');
  assert.equal(PlanBook.roomName('SALLE À MANGER'), 'Salle à manger');
  const rooms = [{ id: 'v', name: 'Véranda', level: 0, bounds: { xMin: 0, xMax: 4, zMin: 0, zMax: 2 } }, { id: 's', name: 'Séjour', level: 0, bounds: { xMin: 0, xMax: 5, zMin: 2, zMax: 6 } }];
  assert.deepEqual(PlanBook.viewFacts({ label: 'Véranda arrière', category: 'other' }, { rooms }), [], 'vue extérieure : aucune surface de pièce attribuée');
  assert.equal(PlanBook.viewFacts({ label: 'Séjour', category: 'living' }, { rooms })[0][0], 'Surface');
});

test('Livrables : le bouton « Cahier de plans » de la liste ouvre un élément qui existe', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8'), html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const id = /docId === 'book'\).*?getElementById\('([\w-]+)'\)/.exec(app)[1];
  assert.ok(html.includes(`id="${id}"`), `#${id} absent de index.html`);
});
