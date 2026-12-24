/**
 * DEVIS ESTIMATIF (client) et MÉTRÉ DÉTAILLÉ (entreprises) — deux PDF distincts, une même charte.
 *
 * Devis (`exportPDF`) : couverture, synthèse financière, phasage, conditions et accord. Il donne l'enveloppe et
 *  ses grands postes ; il ne détaille ni quantités ni prix unitaires.
 * Métré (`exportMetrePDF`) : quantités par lot avec leur règle de calcul et des cases vides pour les prix de
 *  l'entreprise. Il ne porte AUCUN montant du cabinet : ni enveloppe, ni prix repère, ni écart. Son modèle
 *  (`buildMetreModel`) ne contient donc aucun prix. Réservé au cabinet : jamais proposé au client invité.
 *
 * Règles du dispositif, comme pour l'APS et le catalogue :
 *  - aucun champ légal n'est inventé : une mention non renseignée est masquée du document et
 *    signalée à l'écran (`model.missing`) ;
 *  - les montants restent une FOURCHETTE indicative, jamais un engagement de prix ;
 *  - le document est produit localement, sans envoi du projet au serveur.
 *
 * UMD : navigateur (`window.DevisPdf`) et tests Node (`require('../js/devisPdf.js')`).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.DevisPdf = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const W = 210, H = 297;

  function resolveDep(overrides, key, globalName, relPath) {
    if (overrides && overrides[key]) return overrides[key];
    if (root && root[globalName]) return root[globalName];
    // Les modules « const X = … » ne sont pas sur window : on les lit par leur nom.
    const lexical = {
      CostEstimate: () => (typeof CostEstimate !== 'undefined' ? CostEstimate : null),
      PdfIdentity: () => (typeof PdfIdentity !== 'undefined' ? PdfIdentity : null)
    }[globalName]?.();
    if (lexical) return lexical;
    if (typeof require === 'function' && relPath) {
      try { return require(relPath); } catch { return null; }
    }
    return null;
  }

  const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const nf2 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
  const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function money(value) {
    return `${nf0.format(Math.round(Number(value) || 0))} FCFA`;
  }

  function qty(value, unit) {
    const n = Number(value) || 0;
    // La quantité imprimée doit redonner le montant : deux décimales, jamais arrondie à l'entier.
    const text = nf2.format(n);
    return unit ? `${text} ${unit}` : text;
  }

  function surface(value) {
    return value == null || !Number.isFinite(Number(value)) ? '—' : `${nf1.format(Number(value))} m²`;
  }

  function today() {
    return new Date().toISOString().slice(0, 10);
  }

  function frDate(iso) {
    const raw = String(iso || '').slice(0, 10);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : raw;
  }

  /** Modèle du document : tout ce que le PDF affiche, calculé une seule fois. */
  function buildModel(project, estimate, options = {}) {
    const CostEstimate = resolveDep(options, 'CostEstimate', 'CostEstimate', './costEstimate.js');
    const est = estimate || (CostEstimate ? CostEstimate.estimate(project, project?.estimate) : null);
    if (!est) throw new Error('Estimation indisponible : impossible de composer le devis.');

    const ID = resolveDep(options, 'PdfIdentity', 'PdfIdentity', './pdfIdentity.js');
    if (!ID) throw new Error('Charte des documents indisponible : impossible de composer le devis.');
    const meta = project?.meta || {};
    const cabinet = options.cabinet || null;
    const quantity = est.quantities || {};
    const totals = est.total || { low: 0, mid: 0, high: 0 };
    const reference = Number(est.reference) || Number(quantity.habitable) || 0;
    const generatedAt = options.generatedAt || today();

    const signatures = [
      { label: 'Agence / maître d\'œuvre', value: cabinet?.agency || cabinet?.name || meta.architect || '' },
      { label: 'Architecte', value: cabinet?.defaultArchitect || meta.architect || '' }
    ].filter(item => item.value);

    const cartouche = [
      { label: 'Maître d\'ouvrage', value: meta.client || '' },
      { label: 'Localisation', value: meta.location || '' },
      { label: 'Agence / maître d\'œuvre', value: cabinet?.agency || cabinet?.name || meta.agency || '' },
      { label: 'Phase', value: meta.phase || '' },
      { label: 'Indice', value: meta.revision || meta.indice || '' },
      { label: 'Date d\'émission', value: meta.issueDate ? frDate(meta.issueDate) : '' }
    ];

    const missing = cartouche.filter(item => !item.value).map(item => item.label);

    const { short: vatShort, note: vatNote } = ID.vatStatus(est.rate);

    const conditions = [
      'Montants exprimés en francs CFA (FCFA) et arrondis au franc : un total peut différer d’un franc de la somme de ses lignes.',
      vatNote,
      'Fourchette indicative d\'avant-projet : les prix unitaires sont des ordres de grandeur datés, à confirmer par la consultation des entreprises.',
      'Ne comprend ni le foncier, ni les honoraires d\'architecture (voir l\'annexe « études »), ni les travaux particuliers non décrits au projet.',
      'Les quantités détaillées par lot figurent dans le métré remis aux entreprises.',
      'Document de travail : il ne constitue pas un devis contractuel et n\'engage ni le maître d\'ouvrage ni l\'agence.'
    ];

    return {
      slug: meta.slug || 'projet',
      identity: ID.extractMeta(project, { cabinet }),
      vatShort,
      vatNote,
      vat: ID.vatAmounts(est),
      name: meta.name || 'Projet sans nom',
      subtitle: meta.subtitle || '',
      generatedAt,
      generatedLabel: frDate(generatedAt),
      cabinet,
      cartouche,
      missing,
      signatures,
      standing: est.rate?.label || '',
      reference,
      surfaces: {
        habitable: quantity.habitable,
        habitableNet: quantity.habitableNet ?? est.habitableNet,
        annexes: quantity.annexes,
        levels: quantity.levels
      },
      totals: { low: Number(totals.low) || 0, mid: Number(totals.mid) || 0, high: Number(totals.high) || 0 },
      overall: { low: Number(est.overall?.low) || 0, mid: Number(est.overall?.mid) || 0, high: Number(est.overall?.high) || 0 },
      lots: (est.lots || []).map(lot => ({ id: lot.id, label: lot.label, low: lot.low, mid: lot.mid, high: lot.high })),
      phases: (est.phases || []).map(phase => ({
        step: phase.step,
        label: phase.label,
        milestone: phase.milestone,
        sharePct: phase.sharePct,
        low: phase.low,
        mid: phase.mid,
        high: phase.high,
        cumulMid: phase.cumulMid
      })),
      annexes: (est.annexes || []).map(item => ({ label: item.label, low: item.low, mid: item.mid, high: item.high })),
      conditions
    };
  }

  /** Libellés propres au cabinet, inutiles hors de l'atelier. */
  const plainLabel = label => String(label || '').replace(/^BA\/HA\s*—\s*/, '');

  /** Modèle du métré : quantités, unités et règles. Aucun montant n'y entre, il ne peut donc pas en sortir. */
  function buildMetreModel(project, estimate, options = {}) {
    const CostEstimate = resolveDep(options, 'CostEstimate', 'CostEstimate', './costEstimate.js');
    const est = estimate || (CostEstimate ? CostEstimate.estimate(project, project?.estimate) : null);
    if (!est) throw new Error('Quantités indisponibles : impossible de composer le métré.');
    const ID = resolveDep(options, 'PdfIdentity', 'PdfIdentity', './pdfIdentity.js');
    if (!ID) throw new Error('Charte des documents indisponible : impossible de composer le métré.');
    const meta = project?.meta || {}, generatedAt = options.generatedAt || today();
    const items = (est.materials || []).map(item => ({
      lot: item.lot || 'Autres postes', label: plainLabel(item.label), rule: item.rule || '', quantity: item.quantity, unit: item.unit || ''
    }));
    return {
      slug: meta.slug || 'projet',
      name: meta.name || 'Projet sans nom',
      subtitle: meta.subtitle || '',
      identity: ID.extractMeta(project, { cabinet: options.cabinet || null }),
      cabinet: options.cabinet || null,
      generatedAt,
      generatedLabel: frDate(generatedAt),
      surfaces: { habitable: est.quantities?.habitable, levels: est.quantities?.levels },
      count: items.length,
      lots: [...new Set(items.map(item => item.lot))].map(label => ({ label, items: items.filter(item => item.lot === label) })),
      notQuantified: est.coverage?.notCovered || [],
      reserves: [
        'Les quantités sont calculées depuis le plan. Elles ne remplacent pas un métré d’exécution : l’entreprise les vérifie avant de remettre son prix.',
        'Les quantités de béton armé et d’acier sont prévisionnelles. Les sections, le ferraillage et l’épaisseur des dalles sont à fixer par l’étude de structure.',
        'La profondeur et le type de fondations dépendent de l’étude de sol.',
        'Les pertes et les chutes ne sont comprises que lorsque le poste ou sa règle de calcul le précise.',
        'Document de consultation : il ne vaut ni commande ni marché.'
      ]
    };
  }

  // --- mise en page ---------------------------------------------------------------

  const KIND = 'Devis estimatif';
  const KIND_METRE = 'Métré détaillé';
  const number = value => nf0.format(Math.round(Number(value) || 0));
  const rangeCells = item => [number(item.low), number(item.mid ?? (item.low + item.high) / 2), number(item.high)];
  const RANGE = [{ label: 'Bas', w: 27, align: 'right' }, { label: 'Valeur centrale', w: 29, align: 'right' }, { label: 'Haut', w: 29, align: 'right' }];

  /** Tranches de chantier : une barre proportionnelle au poids de chaque étape. */
  function phaseBar(ctx, ID, phases) {
    const { doc } = ctx, tints = ['#1d2620', '#4d5a4b', '#a0583a', '#b78a3c', '#d8c7a0'];
    const total = phases.reduce((sum, p) => sum + (Number(p.sharePct) || 0), 0) || 1;
    let x = ctx.x;
    phases.forEach((phase, i) => {
      const w = ctx.w * phase.sharePct / total;
      doc.setFillColor(tints[i % tints.length]).rect(x, ctx.y, w - 0.6, 8, 'F');
      ID.text(doc, `${phase.step}`, x + 2.4, ctx.y + 5.4, 8.6, { bold: true, color: i % tints.length > 2 ? ID.PALETTE.ink : ID.PALETTE.white });
      x += w;
    });
    ctx.y += 16;
  }

  function renderDevis(doc, model, options = {}) {
    const ID = resolveDep(options, 'PdfIdentity', 'PdfIdentity', './pdfIdentity.js');
    const meta = model.identity;
    const toc = ID.drawCover(doc, {
      width: W, height: H, data: options.project || {}, meta, kind: KIND, code: ID.documentCode('devis', 0),
      title: meta.displayProject,
      subtitle: model.subtitle,
      facts: [
        [surface(model.surfaces.habitable), 'Surface habitable'],
        [model.surfaces.levels > 1 ? `R+${model.surfaces.levels - 1}` : 'Plain-pied', 'Niveaux'],
        [surface(model.reference), 'Surface de référence']
      ],
      image: options.coverImage || null, caption: options.coverCaption || '',
      note: `Document généré le ${model.generatedLabel}. Estimation d’avant-projet : ne constitue pas un devis contractuel.`
    });
    const ctx = ID.flow(doc, { meta, kind: KIND });
    const works = model.lots.filter(lot => !/^(imprevus|permis)$/.test(lot.id || ''));
    const extra = model.lots.filter(lot => !works.includes(lot));
    const sum = list => ['low', 'mid', 'high'].reduce((out, key) => ({ ...out, [key]: list.reduce((s, item) => s + (Number(item[key]) || 0), 0) }), {});

    // ---------- 1. Synthèse : toute l'enveloppe se lit sur une seule page ----------
    ctx.page('Synthèse financière', { number: '1' });
    const top = ctx.y - 6;
    const boxH = model.vat ? 43 : 36;
    doc.setFillColor(ID.PALETTE.dark).rect(ctx.x, top, ctx.w, boxH, 'F');
    doc.setFillColor(ID.PALETTE.gold).rect(ctx.x, top, 0.9, boxH, 'F');
    ID.caps(doc, `Enveloppe travaux, imprévus et permis${model.vat ? ' — hors taxes' : ''}`, ctx.x + 8, top + 9, { color: ID.PALETTE.sand });
    ID.text(doc, `${number(model.totals.low)} à ${money(model.totals.high)}`, ctx.x + 8, top + 20, 19, { serif: true, bold: true, color: ID.PALETTE.white, maxWidth: ctx.w - 16, minSize: 12 });
    ID.text(doc, `Valeur centrale ${money(model.totals.mid)}, soit environ ${money(model.reference ? model.totals.mid / model.reference : 0)} par m² de surface de référence`,
      ctx.x + 8, top + 28.5, 8.6, { color: ID.PALETTE.softLight, maxWidth: ctx.w - 16, minSize: 7 });
    if (model.vat) ID.text(doc, `Avec la TVA de 19,25 % : ${number(model.vat.works.ttc.low)} à ${money(model.vat.works.ttc.high)} TTC`,
      ctx.x + 8, top + 36, 9.4, { bold: true, color: ID.PALETTE.sand, maxWidth: ctx.w - 16, minSize: 7 });
    ctx.y = top + boxH + 11;
    ctx.fields([
      ['Surface habitable brute', surface(model.surfaces.habitable)],
      ['Surface habitable nette', surface(model.surfaces.habitableNet)],
      ['Annexes', surface(model.surfaces.annexes)],
      ['Surface de référence', surface(model.reference)],
      ['Référentiel de prix', model.standing || 'Non précisé'],
      ['TVA', model.vatShort]
    ], { columns: 3 });
    ctx.y += 2;
    const row = item => [item.label, ...rangeCells(item)];
    ctx.table([{ label: 'Montants en FCFA', w: 85 }, ...RANGE], [
      ...works.map(row),
      ...(works.length > 1 && extra.length ? [{ kind: 'sub', cells: ['Sous-total travaux', ...rangeCells(sum(works))] }] : []),
      ...extra.map(row),
      { kind: 'sub', cells: ['Total travaux, imprévus et permis', ...rangeCells(model.totals)] },
      ...model.annexes.map(row),
      ...(model.vat?.overall ? [
        { kind: 'sub', cells: ['Enveloppe globale hors taxes', ...rangeCells(model.overall)] },
        ['TVA 19,25 % (hors taxe de permis et terrain)', ...rangeCells(model.vat.overall.vat)],
        { kind: 'total', cells: ['Enveloppe globale TTC', ...rangeCells(model.vat.overall.ttc)] }
      ] : [{ kind: 'total', cells: ['Enveloppe globale', ...rangeCells(model.overall)] }])
    ]);
    const finishes = model.lots.find(lot => lot.id === 'finitions');
    if (finishes) ctx.paragraph(`Le second œuvre, de ${number(finishes.low)} à ${money(finishes.high)}, est déjà compris dans cette enveloppe : menuiseries, plomberie, électricité, enduits, revêtements, peintures et sanitaires (étapes 4 et 5 du phasage).`);
    ctx.paragraph('Les quantités détaillées par lot figurent dans le métré remis aux entreprises.');
    ctx.paragraph(model.vatNote, { size: 8.6, color: ID.PALETTE.muted });

    // ---------- 2. Phasage ----------
    let chapter = 1;
    if (model.phases.length) {
      ctx.page('Phasage du chantier', { number: String(++chapter),
        lead: `Répartition indicative des travaux, ${model.vat ? 'hors taxes, hors imprévus et permis' : 'hors imprévus et permis'}, en tranches d’avancement. Le cumul est donné en valeur centrale.` });
      phaseBar(ctx, ID, model.phases);
      ctx.table([
        { label: 'Étape et jalon', w: 72 }, { label: 'Part', w: 15, align: 'right' }, { label: 'Bas (FCFA)', w: 27, align: 'right' },
        { label: 'Haut (FCFA)', w: 27, align: 'right' }, { label: 'Cumul (FCFA)', w: 29, align: 'right' }
      ], [
        ...model.phases.map(p => [`${p.step}. ${p.label}\n${p.milestone}`, `${nf1.format(p.sharePct)} %`, number(p.low), number(p.high), number(p.cumulMid)]),
        { kind: 'total', cells: ['Total des travaux', '100 %', number(sum(model.phases).low), number(sum(model.phases).high), number(sum(model.phases).mid)] }
      ]);
    }

    // ---------- 3. Conditions et accord ----------
    const last = String(++chapter);
    if (ctx.y + 116 > ctx.bottom) ctx.page('Conditions et accord', { number: last });
    else {
      ctx.y += 6;
      ctx.chapters.push({ code: last, title: 'Conditions et accord', page: doc.getNumberOfPages() });
      ID.text(doc, last, ctx.x, ctx.y, 18, { serif: true, color: ID.PALETTE.gold });
      ID.text(doc, 'Conditions et accord', ctx.x + 13, ctx.y, 18, { serif: true, bold: true });
      ctx.y += 11;
    }
    ctx.bullets(model.conditions);
    ctx.y += 6;
    const architect = model.signatures.find(item => /architecte/i.test(item.label));
    ctx.signatures([
      ['Le maître d’ouvrage', meta.client],
      ['Le maître d’œuvre', architect?.value || '']
    ]);

    const pages = ID.finish(doc, { meta, kind: KIND });
    doc.setPage(1);
    ID.drawToc(doc, toc, ctx.chapters, { scale: toc.scale });
    return { pages };
  }

  function renderMetre(doc, model, options = {}) {
    const ID = resolveDep(options, 'PdfIdentity', 'PdfIdentity', './pdfIdentity.js');
    const meta = model.identity;
    const toc = ID.drawCover(doc, {
      width: W, height: H, data: options.project || {}, meta, kind: 'Métré détaillé pour les entreprises', code: ID.documentCode('metre', 0),
      title: meta.displayProject,
      subtitle: model.subtitle,
      facts: [
        [surface(model.surfaces.habitable), 'Surface habitable'],
        [model.surfaces.levels > 1 ? `R+${model.surfaces.levels - 1}` : 'Plain-pied', 'Niveaux'],
        [String(model.count), 'Postes à chiffrer']
      ],
      image: options.coverImage || null, caption: options.coverCaption || '',
      note: `Document généré le ${model.generatedLabel}. Quantités calculées depuis le plan, à vérifier par l’entreprise.`
    });
    const ctx = ID.flow(doc, { meta, kind: KIND_METRE, numbered: true });

    ctx.page('Bordereau à chiffrer', { lead: 'Inscrivez votre prix unitaire et votre montant dans les cases blanches. La règle de calcul est écrite sous le poste ; elle vaut aussi pour les lignes suivantes qui n’en portent pas.' });
    if (model.count) {
      ctx.table([
        { label: 'Désignation', w: 76 }, { label: 'Quantité', w: 18, align: 'right' }, { label: 'Unité', w: 14, align: 'right' },
        { label: 'P.U. (FCFA)', w: 28, align: 'right', fill: true }, { label: 'Montant (FCFA)', w: 34, align: 'right', fill: true }
      ], model.lots.flatMap(lot => [
        { kind: 'group', cells: [lot.label] },
        // Une règle commune à plusieurs lignes qui se suivent n'est écrite que sous la première.
        ...lot.items.map((item, i, list) => ({ cells: [item.label, qty(item.quantity), item.unit, '', ''], note: item.rule === list[i - 1]?.rule ? '' : item.rule })),
        { kind: 'sub', cells: ['Sous-total du lot', undefined, undefined, undefined, ''] }
      ]), { pad: 1.6 });
    } else ctx.paragraph('Aucun poste mesurable sur ce plan.', { color: ID.PALETTE.muted });

    const amount = [{ label: 'Désignation', w: 130 }, { label: 'Montant (FCFA)', w: 40, align: 'right', fill: true }];
    if (model.notQuantified.length) {
      ctx.page('Ouvrages non quantifiés', { lead: 'Le plan ne permet pas de mesurer ces ouvrages. Chiffrez au forfait ceux que vos prix unitaires ne comprennent pas déjà ; sinon, écrivez « compris » ou « exclu ».' });
      ctx.table(amount, [...model.notQuantified.map(line => [line, '']), { kind: 'sub', cells: ['Sous-total des ouvrages non quantifiés', ''] }], { pad: 2.6 });
      ctx.heading('Réserves');
    } else ctx.page('Réserves');
    ctx.bullets(model.reserves);

    ctx.page('Récapitulatif de l’offre');
    ctx.table(amount, [
      ...model.lots.map(lot => [lot.label, '']),
      ...(model.notQuantified.length ? [['Ouvrages non quantifiés', '']] : []),
      { kind: 'total', cells: ['Total de l’offre', ''] }
    ]);
    ctx.blanks(['Entreprise', 'Représentée par', 'Adresse', 'Téléphone ou e-mail',
      'Prix hors taxes ou toutes taxes comprises', 'Fourniture seule ou fourniture et pose', 'Délai d’exécution', 'Offre valable jusqu’au']);
    ctx.signatures([['L’entreprise (cachet)', ''], ['Reçu par le maître d’œuvre', '']], 'Remise de l’offre');

    const pages = ID.finish(doc, { meta, kind: KIND_METRE });
    doc.setPage(1);
    ID.drawToc(doc, toc, ctx.chapters, { scale: toc.scale });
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

  /** Compose et télécharge un des deux documents : même charte, mêmes polices, même nommage. */
  async function compose(project, options, { model, render, title, subject, suffix }) {
    const JsPDF = await loadJsPDF(options);
    const ID = resolveDep(options, 'PdfIdentity', 'PdfIdentity', './pdfIdentity.js');
    await ID.loadFonts();
    const doc = ID.newDocument(JsPDF, {
      compress: options.compress !== false,
      title: `${title} — ${model.name}`,
      subject,
      author: model.cabinet?.name || 'ArchiCam Studio'
    });
    const { pages } = render(doc, model, { ...options, project });
    const slug = String(model.slug || 'projet').replace(/[^a-z0-9-]/gi, '-') || 'projet';
    const filename = options.filename || `${slug}-${suffix}.pdf`;
    if (options.save !== false && typeof doc.save === 'function' && typeof window !== 'undefined') doc.save(filename);
    return { filename, pages, model, missing: model.missing || [], doc };
  }

  /** Devis estimatif, remis au client. */
  async function exportPDF(project, estimate = null, options = {}) {
    return compose(project, options, { model: buildModel(project, estimate, options), render: renderDevis,
      title: KIND, subject: 'Enveloppe et phasage des travaux (FCFA)', suffix: 'devis-estimatif' });
  }

  /** Le métré est un document de consultation du cabinet : un client invité n'y a pas accès. */
  function canExportMetre() {
    const role = root?.PORTAL_CONTEXT?.role;
    return !role || role === 'architect';
  }

  /** Métré détaillé, remis aux entreprises : quantités et cases vides, sans aucun montant du cabinet. */
  async function exportMetrePDF(project, estimate = null, options = {}) {
    if (!canExportMetre()) throw new Error('Le métré pour les entreprises est réservé au cabinet.');
    return compose(project, options, { model: buildMetreModel(project, estimate, options), render: renderMetre,
      title: KIND_METRE, subject: 'Quantités par lot, à chiffrer par l’entreprise', suffix: 'metre-entreprises' });
  }

  return { buildModel, buildMetreModel, exportPDF, exportMetrePDF, canExportMetre, renderDevis, renderMetre, money, qty, surface, frDate };
});
