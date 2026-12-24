/**
 * PROCÈS-VERBAL DE VALIDATION DE PHASE (PDF A4 — jsPDF local).
 *
 * Produit un compte-rendu horodaté et opposable en gestion de projet dès qu'un client
 * valide une version ou demande une modification sur le portail privé :
 *  - cartouche du dossier (uniquement mentions renseignées, jamais inventées) ;
 *  - référence de version, date/heure serveur, empreinte SHA-256 du fichier project.json ;
 *  - instantané des choix (finitions, ensoleillement, variante) ;
 *  - enveloppe travaux FCFA UNIQUEMENT si `budgetVisible === true` (respect strict de `meta.budgetShared`) ;
 *  - synthèse et journal des remarques clients du dossier ;
 *  - mention explicite : ne constitue pas une signature électronique qualifiée.
 *
 * UMD : navigateur (`window.ValidationPvPdf`) et Node (`require('../js/validationPvPdf.js')`).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ValidationPvPdf = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const W = 210, H = 297, M = 14;
  const PALETTE = {
    ink: '#161C19', muted: '#5F6A63', rule: '#CDCEC1', paper: '#F7F5F0',
    accent: '#B38646', accentInk: '#7A5A20', light: '#ECEAE1', white: '#FFFFFF',
    ok: '#2E6244', warn: '#8C5A16'
  };

  const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function resolveDep(overrides, key, globalName, relPath) {
    if (overrides && overrides[key]) return overrides[key];
    if (root && root[globalName]) return root[globalName];
    // Les modules « const X = … » ne sont pas sur window : on les lit par leur nom.
    const lexical = {
      CostEstimate: () => (typeof CostEstimate !== 'undefined' ? CostEstimate : null)
    }[globalName]?.();
    if (lexical) return lexical;
    if (typeof require === 'function' && relPath) {
      try { return require(relPath); } catch { return null; }
    }
    return null;
  }

  function pdfSafe(value) {
    return String(value ?? '')
      .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/\u00A0|\u202F/g, ' ')
      .replace(/œ/g, 'oe').replace(/Œ/g, 'Oe')
      .replace(/[^\x00-\xFF]/g, '');
  }

  function money(value) {
    return `${nf0.format(Math.round((Number(value) || 0) / 1000) * 1000)} FCFA`;
  }

  function frDateTime(iso) {
    if (!iso) return 'Non renseignée';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} à ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function decisionOf(proposal) {
    if (!proposal) return null;
    if (proposal.decision) return proposal.decision;
    if (proposal.approval) return { type: 'approved', decidedAt: proposal.approval.approvedAt, comment: '' };
    return null;
  }

  const FINISH_LABELS = {
    '': 'Du projet (référence)',
    oak: 'Parquet chêne clair',
    tile: 'Carrelage gris anthracite',
    concrete: 'Béton ciré',
    plaster: 'Crépi clair réflectif',
    timber: 'Bardage bois contemporain',
    stone: 'Parement pierre naturelle'
  };

  const NOTE_STATUS_LABELS = {
    open: 'À traiter',
    answered: 'Répondu',
    closed: 'Clos'
  };

  /**
   * Construit le modèle complet du procès-verbal (testable sans jsPDF).
   */
  function buildModel(project, proposal, options = {}) {
    if (!proposal || !proposal.id) {
      throw new Error('Proposition introuvable : impossible de générer le procès-verbal.');
    }
    const meta = project?.meta || {};
    const cabinet = options.cabinet || null;
    const decision = decisionOf(proposal);
    const variant = decision?.snapshot || proposal.variant || {};
    const generatedAt = options.generatedAt || new Date().toISOString();

    // Respect strict de meta.budgetShared : par défaut, budget visible uniquement si explicitement partagé.
    const budgetVisible = typeof options.budgetVisible === 'boolean'
      ? options.budgetVisible
      : Boolean(meta.budgetShared === true);

    const CostEstimate = budgetVisible
      ? resolveDep(options, 'CostEstimate', 'CostEstimate', './costEstimate.js')
      : null;
    const est = budgetVisible && CostEstimate && Array.isArray(project?.rooms) && project.rooms.length
      ? CostEstimate.estimate(project, project.estimate)
      : null;

    const cartouche = [
      { label: 'Maître d’ouvrage', value: meta.client || '' },
      { label: 'Localisation', value: meta.location || '' },
      { label: 'Agence / maître d’œuvre', value: cabinet?.agency || cabinet?.name || meta.agency || '' },
      { label: 'Architecte', value: cabinet?.defaultArchitect || meta.architect || '' },
      { label: 'Phase', value: meta.phase || '' },
      { label: 'Indice', value: meta.revision || meta.indice || '' }
    ];
    const missing = cartouche.filter(item => !item.value).map(item => item.label);

    const statusCode = !decision ? 'pending' : decision.type === 'approved' ? 'approved' : 'changes-requested';
    const statusLabel = statusCode === 'approved'
      ? 'VERSION VALIDÉE PAR LE CLIENT'
      : statusCode === 'changes-requested'
        ? 'MODIFICATION DEMANDÉE PAR LE CLIENT'
        : 'PROPOSITION EN ATTENTE DE DÉCISION';

    const rawNotes = Array.isArray(options.notes) ? options.notes : [];
    const roomsById = new Map((project?.rooms || []).map(r => [r.id, r.name || r.id]));
    const notes = rawNotes.map(n => ({
      room: roomsById.get(n.room) || (n.room ? n.room : 'Hors pièce'),
      status: NOTE_STATUS_LABELS[n.status] || NOTE_STATUS_LABELS.open,
      text: String(n.text || ''),
      reply: String(n.reply || ''),
      createdAt: n.createdAt ? frDateTime(n.createdAt) : ''
    }));

    const summaryNotes = {
      total: rawNotes.length,
      closed: rawNotes.filter(n => n.status === 'closed').length,
      answered: rawNotes.filter(n => n.status === 'answered').length,
      open: rawNotes.filter(n => !n.status || n.status === 'open').length
    };

    const floorLabel = FINISH_LABELS[variant.floor || ''] || variant.floor || FINISH_LABELS[''];
    const facadeLabel = FINISH_LABELS[variant.facade || ''] || variant.facade || FINISH_LABELS[''];
    const hourVal = Number(variant.hour);
    const hourLabel = Number.isFinite(hourVal)
      ? `${String(Math.floor(hourVal)).padStart(2, '0')}h${String(Math.round((hourVal % 1) * 60)).padStart(2, '0')}`
      : 'Non renseignée';

    return {
      slug: meta.slug || 'projet',
      projectName: meta.name || 'Projet sans nom',
      proposalId: proposal.id,
      reference: String(proposal.id).slice(0, 8).toUpperCase(),
      versionName: variant.name || 'Version sans nom',
      statusCode,
      statusLabel,
      proposedAt: frDateTime(proposal.proposedAt),
      decidedAt: decision?.decidedAt ? frDateTime(decision.decidedAt) : '',
      clientComment: String(decision?.comment || '').trim(),
      modelHash: String(proposal.modelHash || options.modelHash || ''),
      modelChanged: Boolean(proposal.modelChanged),
      generatedAt,
      generatedLabel: frDateTime(generatedAt),
      cabinet,
      cartouche,
      missing,
      snapshot: {
        floor: floorLabel,
        facade: facadeLabel,
        solarHour: hourLabel,
        solarDate: variant.solar?.date || ''
      },
      budgetVisible,
      budget: est ? {
        habitableM2: est.quantities?.habitable ?? 0,
        low: est.total?.low ?? 0,
        mid: est.total?.mid ?? 0,
        high: est.total?.high ?? 0,
        standing: est.rate?.label || ''
      } : null,
      notes,
      summaryNotes,
      legalNote: 'Ce procès-verbal consigne l’horodatage serveur et l’empreinte SHA-256 du fichier modèle (project.json) au moment de la décision. Le portail privé n’identifie pas nominativement le signataire ; ce document est une pièce de suivi de phase et ne constitue pas une signature électronique qualifiée.'
    };
  }

  // --- primitives jsPDF ----------------------------------------------------------

  function text(doc, value, x, y, size = 9, opts = {}) {
    doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(opts.color || PALETTE.ink);
    const lines = opts.maxWidth ? doc.splitTextToSize(pdfSafe(value), opts.maxWidth) : [pdfSafe(value)];
    doc.text(lines, x, y, opts.align ? { align: opts.align } : undefined);
    return y + (lines.length ? lines.length * size * 0.38 : 0);
  }

  function rule(doc, y, color = PALETTE.rule, width = 0.25) {
    doc.setDrawColor(color);
    doc.setLineWidth(width);
    doc.line(M, y, W - M, y);
  }

  function header(doc, model) {
    doc.setFillColor(PALETTE.ink);
    doc.rect(0, 0, W, 22, 'F');
    text(doc, model.cabinet?.name || 'ArchiCam Studio', M, 9, 11, { bold: true, color: PALETTE.white });
    text(doc, 'Procès-verbal de décision client — pièce de suivi de phase', M, 15, 7.6, { color: '#D9D6C9' });
    text(doc, `Réf. ${model.reference}`, W - M, 9, 8.4, { bold: true, color: PALETTE.white, align: 'right' });
    text(doc, model.generatedLabel, W - M, 15, 7.4, { color: '#D9D6C9', align: 'right' });
  }

  function footer(doc, model, page, pages) {
    const y = H - 12;
    rule(doc, y - 4);
    text(doc, `${model.projectName} · PV décision ${model.reference}`, M, y, 7.2, { color: PALETTE.muted });
    text(doc, `Page ${page} / ${pages}`, W - M, y, 7.2, { color: PALETTE.muted, align: 'right' });
  }

  function sectionTitle(doc, label, y) {
    text(doc, label, M, y, 10.2, { bold: true });
    doc.setDrawColor(PALETTE.accent);
    doc.setLineWidth(0.55);
    doc.line(M, y + 1.6, M + 26, y + 1.6);
    return y + 7.5;
  }

  function keyValueGrid(doc, entries, startY) {
    let y = startY;
    const colW = (W - 2 * M) / 2;
    entries.forEach((entry, index) => {
      if (index % 2 === 0 && index > 0) y += 9;
      const x = M + (index % 2) * colW;
      text(doc, entry.label.toUpperCase(), x, y, 6.5, { color: PALETTE.muted, bold: true });
      text(doc, entry.value, x, y + 4.2, 9.1, { bold: true, maxWidth: colW - 6 });
    });
    return y + 10;
  }

  function renderPV(doc, model) {
    header(doc, model);
    let y = 32;

    text(doc, 'PROCÈS-VERBAL DE VALIDATION', M, y, 17, { bold: true });
    y = text(doc, `${model.projectName} — Version « ${model.versionName} » (Réf. ${model.reference})`, M, y + 6.5, 9.6, { color: PALETTE.muted, maxWidth: W - 2 * M }) + 5;

    // Bandeau de décision
    const boxColor = model.statusCode === 'approved' ? PALETTE.ok : model.statusCode === 'changes-requested' ? PALETTE.warn : PALETTE.accentInk;
    doc.setFillColor(PALETTE.paper);
    doc.rect(M, y - 2, W - 2 * M, model.clientComment ? 28 : 20, 'F');
    doc.setDrawColor(boxColor);
    doc.setLineWidth(0.5);
    doc.rect(M, y - 2, W - 2 * M, model.clientComment ? 28 : 20, 'S');
    text(doc, model.statusLabel, M + 4, y + 4.5, 9.2, { bold: true, color: boxColor });
    const dateLine = model.decidedAt
      ? `Décision enregistrée le ${model.decidedAt} (proposition publiée le ${model.proposedAt})`
      : `Proposition publiée le ${model.proposedAt} — aucune décision client enregistrée à cette date`;
    text(doc, dateLine, M + 4, y + 10.5, 8.2, { color: PALETTE.ink, maxWidth: W - 2 * M - 8 });
    if (model.clientComment) {
      text(doc, `Commentaire client : ${model.clientComment}`, M + 4, y + 17, 8.2, { color: PALETTE.ink, maxWidth: W - 2 * M - 8 });
    }
    y += model.clientComment ? 33 : 25;

    // Cartouche du dossier
    const filled = model.cartouche.filter(item => item.value);
    if (filled.length) {
      y = sectionTitle(doc, 'Identification du dossier', y);
      y = keyValueGrid(doc, filled, y);
    }
    if (model.missing.length) {
      y = text(doc, `Mentions non renseignées (${model.missing.join(', ')}) : masquées du cartouche, jamais inventées.`,
        M, y, 7.5, { color: PALETTE.muted, maxWidth: W - 2 * M }) + 4;
    }

    // Traçabilité & instantané
    y = sectionTitle(doc, 'Traçabilité technique et instantané retenu', y);
    const techRows = [
      { label: 'Version proposée', value: `${model.versionName} (${model.reference})` },
      { label: 'Finitions sols / façades', value: `${model.snapshot.floor} / ${model.snapshot.facade}` },
      { label: 'Ensoleillement simulé', value: [model.snapshot.solarHour, model.snapshot.solarDate].filter(Boolean).join(' · ') },
      { label: 'Intégrité du modèle', value: model.modelChanged ? 'Maquette modifiée depuis la proposition' : 'Modèle inchangé depuis la publication' }
    ];
    y = keyValueGrid(doc, techRows, y);
    if (model.modelHash) {
      y = text(doc, `Empreinte SHA-256 du fichier project.json : ${model.modelHash}`, M, y, 7.5, { color: PALETTE.muted, maxWidth: W - 2 * M }) + 5;
    }

    // Enveloppe travaux (uniquement si partagée)
    if (model.budgetVisible && model.budget) {
      y = sectionTitle(doc, 'Enveloppe indicative partagée (non contractuelle)', y);
      y = keyValueGrid(doc, [
        { label: 'Surface habitable', value: `${nf1.format(model.budget.habitableM2)} m²` },
        { label: 'Fourchette travaux FCFA', value: `${money(model.budget.low)} - ${money(model.budget.high)}` }
      ], y);
      y = text(doc, 'Ordre de grandeur d’avant-projet en FCFA (hors foncier et honoraires) : ne constitue pas un engagement de prix.',
        M, y, 7.5, { color: PALETTE.muted, maxWidth: W - 2 * M }) + 5;
    }

    // Journal des remarques client
    if (y > H - 78) { doc.addPage(); header(doc, model); y = 32; }
    y = sectionTitle(doc, `Journal des remarques du dossier (${model.summaryNotes.total})`, y);
    if (!model.notes.length) {
      y = text(doc, 'Aucune remarque épinglée dans ce dossier au moment de l’émission du PV.', M, y, 8.4, { color: PALETTE.muted }) + 5;
    } else {
      y = text(doc, `Bilan : ${model.summaryNotes.closed} close(s), ${model.summaryNotes.answered} répondue(s), ${model.summaryNotes.open} à traiter.`,
        M, y, 8, { color: PALETTE.muted }) + 4;
      for (const note of model.notes) {
        if (y > H - 40) { doc.addPage(); header(doc, model); y = 32; }
        y = text(doc, `[${note.status}] ${note.room}${note.createdAt ? ` · ${note.createdAt}` : ''}`, M, y, 8.2, { bold: true });
        y = text(doc, note.text, M + 3, y + 0.6, 8.2, { maxWidth: W - 2 * M - 3 });
        if (note.reply) {
          y = text(doc, `Réponse architecte : ${note.reply}`, M + 3, y + 0.6, 8, { color: PALETTE.muted, maxWidth: W - 2 * M - 3 });
        }
        y += 2.5;
      }
    }

    // Mention portée juridique & visas
    if (y > H - 62) { doc.addPage(); header(doc, model); y = 32; }
    y += 3;
    rule(doc, y);
    y += 6;
    y = text(doc, model.legalNote, M, y, 7.6, { color: PALETTE.muted, maxWidth: W - 2 * M }) + 6;

    const signCols = [
      { label: 'Le maître d’ouvrage', value: model.cartouche.find(i => i.label === 'Maître d’ouvrage')?.value || '' },
      { label: 'L’architecte / maître d’œuvre', value: model.cartouche.find(i => i.label === 'Architecte')?.value || model.cartouche.find(i => i.label === 'Agence / maître d’œuvre')?.value || '' }
    ];
    signCols.forEach((col, index) => {
      const x = M + index * ((W - 2 * M) / 2);
      doc.setDrawColor(PALETTE.rule);
      doc.setLineWidth(0.2);
      doc.rect(x, y, (W - 2 * M) / 2 - 6, 22);
      text(doc, col.label, x + 3, y + 5, 7.4, { bold: true, color: PALETTE.muted });
      text(doc, col.value || 'nom, date et visa', x + 3, y + 10.5, 8.2, { color: col.value ? PALETTE.ink : PALETTE.muted, maxWidth: (W - 2 * M) / 2 - 12 });
    });

    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page += 1) {
      doc.setPage(page);
      footer(doc, model, page, pages);
    }
    return { pages };
  }

  let jsPdfPromise = null; // une seule balise même en cas de double-clic ; un échec n'est pas mémorisé
  function loadJsPDF(options = {}) {
    if (options.JsPDF) return Promise.resolve(options.JsPDF);
    if (root.jspdf?.jsPDF) return Promise.resolve(root.jspdf.jsPDF);
    if (typeof document === 'undefined') return Promise.reject(new Error('jsPDF indisponible hors navigateur.'));
    jsPdfPromise ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'assets/vendor/jspdf-4.2.1.umd.min.js';
      script.onload = () => (root.jspdf?.jsPDF ? resolve(root.jspdf.jsPDF) : reject(new Error('jsPDF introuvable après chargement.')));
      script.onerror = () => reject(new Error('Chargement de jsPDF impossible.'));
      document.head.append(script);
    }).catch(error => { jsPdfPromise = null; throw error; });
    return jsPdfPromise;
  }

  async function exportPDF(project, proposal, options = {}) {
    const JsPDF = await loadJsPDF(options);
    const model = buildModel(project, proposal, options);
    const doc = new JsPDF({ unit: 'mm', format: 'a4', compress: true });
    if (typeof doc.setProperties === 'function') {
      doc.setProperties({
        title: pdfSafe(`PV validation ${model.reference} — ${model.projectName}`),
        subject: 'Procès-verbal de décision client',
        creator: 'ArchiCam Studio',
        author: pdfSafe(model.cabinet?.name || 'ArchiCam Studio')
      });
    }
    const { pages } = renderPV(doc, model);
    const slug = String(model.slug || 'projet').replace(/[^a-z0-9-]/gi, '-') || 'projet';
    const filename = options.filename || `${slug}-pv-validation-${model.reference.toLowerCase()}.pdf`;
    if (options.save !== false && typeof doc.save === 'function' && typeof window !== 'undefined') {
      doc.save(filename);
    }
    return { filename, pages, model, doc };
  }

  return { buildModel, exportPDF, renderPV, frDateTime, pdfSafe, FINISH_LABELS };
});
