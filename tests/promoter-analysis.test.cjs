const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const CostEstimate = require('../js/costEstimate.js');
const PromoterAnalysis = require('../js/promoterAnalysis.js');
const ApdDossier = require('../js/apdDossier.js');
const CodeCompliance = require('../js/codeCompliance.js');
const TechnicalDrawings = require('../js/technicalDrawings.js');
const villa = require('../projects/villa-serena/project.json');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function createMockJsPDF() {
  const texts = [];
  let pages = 1;
  return class MockJsPDF {
    constructor() { this._texts = texts; }
    setProperties() { return this; }
    setFont() { return this; }
    setFontSize() { return this; }
    setTextColor() { return this; }
    setDrawColor() { return this; }
    setFillColor() { return this; }
    setLineWidth() { return this; }
    setLineDashPattern() { return this; }
    line() { return this; }
    lines() { return this; }
    rect() { return this; }
    roundedRect() { return this; }
    triangle() { return this; }
    circle() { return this; }
    addPage() { pages += 1; return this; }
    setPage() { return this; }
    getNumberOfPages() { return pages; }
    splitTextToSize(value) { return String(value ?? '').split('\n'); }
    text(lines) {
      const list = Array.isArray(lines) ? lines : [lines];
      list.forEach(item => texts.push(String(item)));
      return this;
    }
    save() { return this; }
    getRenderedText() { return texts.join('\n'); }
  };
}

test('CostEstimate expose la parité officielle fixe FCFA/EUR (655,957)', () => {
  assert.equal(CostEstimate.EUR_PARITY_XAF, 655.957);
  assert.equal(CostEstimate.toEUR(655957), 1000);
  assert.match(CostEstimate.formatEUR(65595700), /100\s000 EUR$/u);
  assert.match(CostEstimate.formatXAFWithEUR(65595700), /FCFA.*EUR\)$/);
});

test('PromoterAnalysis.analyze calcule prix de revient, marge VEFA, point mort et rendement locatif sur un programme multi-unités', () => {
  const single = PromoterAnalysis.analyze(villa, {
    CostEstimate,
    promoter: { units: 1, salePriceM2: 600000, monthlyRentPerUnit: 450000, occupancyRate: 0.9, softCostsRate: 0.10, financeCostsRate: 0.04, landCostTotal: 15000000 }
  });
  const program = PromoterAnalysis.analyze(villa, {
    CostEstimate,
    promoter: { units: 6, salePriceM2: 600000, monthlyRentPerUnit: 450000, occupancyRate: 0.9, softCostsRate: 0.10, financeCostsRate: 0.04, landCostTotal: 90000000 }
  });

  assert.equal(single.program.units, 1);
  assert.equal(program.program.units, 6);
  assert.ok(Math.abs(program.program.totalSellableArea - single.program.totalSellableArea * 6) <= 0.5);
  assert.ok(program.costs.totalLow < program.costs.totalMid && program.costs.totalMid < program.costs.totalHigh);
  assert.equal(program.costs.totalMidEur, PromoterAnalysis.toEUR(program.costs.totalMid));
  assert.equal(program.sale.marginMid, program.sale.revenue - program.costs.totalMid);
  assert.ok(program.sale.breakEvenPct > 0 && program.sale.breakEvenUnits >= 1 && program.sale.breakEvenUnits <= 6);
  assert.ok(program.rental.grossYieldPct > program.rental.netYieldPct && program.rental.netYieldPct > 0);
  assert.ok(program.rental.paybackYears > 0);
  assert.match(program.disclaimer, /non contractuelle/i);
  assert.match(program.disclaimer, /655,957/);
});

test('PromoterAnalysis.exportPDF produit un PDF A4 propre (pdfSafe, FCFA + EUR, mention non contractuelle)', async () => {
  const MockJsPDF = createMockJsPDF();
  const analysis = PromoterAnalysis.analyze(villa, { CostEstimate, promoter: { units: 4, salePriceM2: 580000 } });
  const out = await PromoterAnalysis.exportPDF(villa, analysis, { JsPDF: MockJsPDF, save: false });
  const rendered = out.doc.getRenderedText();

  assert.equal(out.pages, 1);
  assert.match(out.filename, /bilan-promoteur\.pdf$/);
  assert.match(rendered, /BILAN PROMOTEUR/);
  assert.match(rendered, /FCFA/);
  assert.match(rendered, /EUR/);
  assert.match(rendered, /NON CONTRACTUEL/i);
  assert.ok(!/[^\x00-\xFF]/.test(rendered), 'pdfSafe doit filtrer tout caractère hors Latin-1');
});

test('ApdDossier intègre le pré-audit réglementaire Cameroun dans evaluate() et exportPDF()', async () => {
  const MockJsPDF = createMockJsPDF();
  const evaluation = ApdDossier.evaluate({
    project: villa,
    deps: { CostEstimate, CodeCompliance, TechnicalDrawings }
  });
  assert.ok(evaluation.cameroonAudit, 'cameroonAudit doit être présent dans evaluate()');
  assert.equal(evaluation.cameroonAudit.standard, 'Cameroun (repères avant-projet)');
  assert.ok(Array.isArray(evaluation.cameroonAudit.checklist) && evaluation.cameroonAudit.checklist.length >= 4);

  const out = await ApdDossier.exportPDF({
    project: villa,
    deps: { CostEstimate, CodeCompliance, TechnicalDrawings },
    jsPDFCtor: MockJsPDF
  });
  const rendered = out.doc.getRenderedText();
  assert.match(rendered, /Pré-audit réglementaire/);
  assert.match(rendered, /ONAC/);
});

test('Câblage UI : bilan promoteur, équivalent EUR et messages d’envoi WhatsApp/e-mail', () => {
  assert.match(read('editor.html'), /src="js\/promoterAnalysis\.js"/);
  assert.match(read('editor.html'), /id="est-promoter-pdf"/);
  assert.match(read('js/editorEstimate.js'), /PromoterAnalysis\.analyze/);
  assert.match(read('js/editorEstimate.js'), /formatEUR/);
  assert.match(read('js/app.js'), /CostEstimate\.formatEUR/);
  assert.match(read('portal.html'), /id="portal-copy-msg"/);
  assert.match(read('js/portal.js'), /formatInviteMessage/);
  assert.match(read('js/clientDecisions.js'), /Copier le message/);
});
