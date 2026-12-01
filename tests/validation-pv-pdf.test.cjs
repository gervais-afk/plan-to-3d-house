const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ValidationPvPdf = require('../js/validationPvPdf.js');
const CostEstimate = require('../js/costEstimate.js');
const villa = require('../projects/villa-serena/project.json');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function createMockJsPDF() {
  const texts = [];
  let pages = 1;
  return class MockJsPDF {
    constructor() {
      this._texts = texts;
    }
    setProperties() {}
    setFont() {}
    setFontSize() {}
    setTextColor() {}
    setDrawColor() {}
    setFillColor() {}
    setLineWidth() {}
    line() {}
    rect() {}
    roundedRect() {}
    addPage() { pages += 1; }
    setPage() {}
    getNumberOfPages() { return pages; }
    splitTextToSize(value) { return String(value ?? '').split('\n'); }
    text(lines) {
      const list = Array.isArray(lines) ? lines : [lines];
      list.forEach(item => texts.push(String(item)));
    }
    save() {}
    getRenderedText() { return texts.join('\n'); }
  };
}

const sampleProposal = {
  id: '9f4a2b1c-8d3e-47a1-92c0-112233445566',
  proposedAt: '2026-11-20T09:15:00.000Z',
  modelHash: 'a3f1d8c9e4b20123456789abcdef0123456789abcdef0123456789abcdef1234',
  variant: {
    name: 'Option Façade Pierre',
    floor: 'oak',
    facade: 'stone',
    hour: 16.5,
    solar: { date: '2026-03-21' }
  },
  decision: {
    type: 'approved',
    decidedAt: '2026-11-22T14:40:00.000Z',
    comment: 'Accord pour lancer la phase APD avec bardage pierre sur séjour.',
    snapshot: {
      name: 'Option Façade Pierre',
      floor: 'oak',
      facade: 'stone',
      hour: 16.5,
      solar: { date: '2026-03-21' }
    }
  }
};

test('ValidationPvPdf.buildModel consigne horodatages, empreinte SHA-256, cartouche sans invention et statut décision', () => {
  const minimalProject = {
    ...villa,
    meta: { slug: 'villa-serena', name: 'Villa Serena', location: 'Douala, Bonapriso', budgetShared: false }
  };
  const model = ValidationPvPdf.buildModel(minimalProject, sampleProposal, {
    CostEstimate,
    notes: [
      { room: 'sejour', status: 'closed', text: 'Élargir la baie sud', reply: 'Portée à 3,20 m', createdAt: '2026-11-21T10:00:00.000Z' },
      { room: 'cuisine', status: 'open', text: 'Prévoir évacuation gaz', createdAt: '2026-11-21T11:30:00.000Z' }
    ]
  });

  assert.equal(model.statusCode, 'approved');
  assert.equal(model.reference, '9F4A2B1C');
  assert.equal(model.modelHash, sampleProposal.modelHash);
  assert.match(model.proposedAt, /20\/11\/2026/);
  assert.match(model.decidedAt, /22\/11\/2026/);
  assert.equal(model.snapshot.floor, 'Parquet chêne clair');
  assert.equal(model.snapshot.facade, 'Parement pierre naturelle');
  assert.equal(model.snapshot.solarHour, '16h30');
  assert.equal(model.summaryNotes.total, 2);
  assert.equal(model.summaryNotes.closed, 1);
  assert.equal(model.summaryNotes.open, 1);
  // Aucune mention légale inventée : les champs non renseignés sont listés dans `missing`.
  assert.ok(model.missing.includes('Maître d’ouvrage'));
  assert.ok(model.missing.includes('Phase'));
  assert.match(model.legalNote, /ne constitue pas une signature électronique qualifiée/);
  // Par défaut (`budgetShared: false`), aucune enveloppe budgétaire n'est exposée.
  assert.equal(model.budgetVisible, false);
  assert.equal(model.budget, null);
});

test('ValidationPvPdf respecte strictement budgetVisible / meta.budgetShared dans le PDF généré', async () => {
  const hiddenProject = { ...villa, meta: { ...(villa.meta || {}), budgetShared: false } };
  const JsPDFHidden = createMockJsPDF();
  const resHidden = await ValidationPvPdf.exportPDF(hiddenProject, sampleProposal, {
    JsPDF: JsPDFHidden,
    CostEstimate,
    save: false
  });
  const textHidden = resHidden.doc.getRenderedText();
  assert.equal(resHidden.model.budget, null);
  assert.ok(!/FCFA/.test(textHidden), 'aucun montant FCFA ne doit fuiter lorsque budgetShared est false');
  assert.match(textHidden, /9F4A2B1C/);
  assert.match(textHidden, /a3f1d8c9e4b2/);

  const sharedProject = { ...villa, meta: { ...(villa.meta || {}), budgetShared: true } };
  const JsPDFShared = createMockJsPDF();
  const resShared = await ValidationPvPdf.exportPDF(sharedProject, sampleProposal, {
    JsPDF: JsPDFShared,
    CostEstimate,
    save: false
  });
  const textShared = resShared.doc.getRenderedText();
  assert.ok(resShared.model.budget && resShared.model.budget.mid > 0);
  assert.match(textShared, /FCFA/);
  assert.match(textShared, /non contractuel/i);
  assert.ok(resShared.pages >= 1);
  assert.match(resShared.filename, /pv-validation-9f4a2b1c\.pdf$/);
  // pdfSafe : aucune caractère hors Latin-1 ne passe à jsPDF.
  assert.ok(!/[^\x00-\xFF]/.test(textShared), 'pdfSafe doit filtrer tous les caractères hors Latin-1');
});

test('ValidationPvPdf gère aussi les demandes de modification et les propositions en attente', () => {
  const changesProposal = {
    ...sampleProposal,
    decision: {
      type: 'changes-requested',
      decidedAt: '2026-11-23T08:00:00.000Z',
      comment: 'Décaler la porte de la chambre 2 de 40 cm.'
    }
  };
  const m1 = ValidationPvPdf.buildModel(villa, changesProposal, { budgetVisible: false });
  assert.equal(m1.statusCode, 'changes-requested');
  assert.match(m1.statusLabel, /MODIFICATION DEMANDÉE/);
  assert.match(m1.clientComment, /Décaler la porte/);

  const pendingProposal = { id: '12345678-aaaa', proposedAt: '2026-11-20T09:00:00.000Z', variant: { name: 'V1' } };
  const m2 = ValidationPvPdf.buildModel(villa, pendingProposal, { budgetVisible: false });
  assert.equal(m2.statusCode, 'pending');
  assert.equal(m2.decidedAt, '');
});

test('Câblage portail privé et cockpit : validationPvPdf autorisé côté client et déclenché dans clientDecisions', () => {
  assert.match(read('js/scriptManifest.js'), /'validationPvPdf'/);
  assert.match(read('server/privatePortal.js'), /'js\/validationPvPdf\.js'/);
  assert.match(read('index.html'), /id="approval-pv"/);
  assert.match(read('js/clientDecisions.js'), /ValidationPvPdf\.exportPDF/);
  assert.match(read('js/clientDecisions.js'), /meta\?\.budgetShared === true/);
});
