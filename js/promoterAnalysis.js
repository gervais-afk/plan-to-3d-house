/**
 * BILAN PROMOTEUR & RENTABILITÉ — Cameroun / Zone CEMAC (FCFA & EUR).
 *
 * Calcule à partir du métré réel (`CostEstimate`) :
 *  - prix de revient complet (travaux + terrain + études/frais + frais financiers) ;
 *  - scénario vente VEFA / promotion (chiffre d'affaires, marge nette, point mort de pré-commercialisation) ;
 *  - scénario locatif / investissement diaspora (rendement brut/net, délai de retour) ;
 *  - équivalents EUR à parité fixe officielle (1 EUR = 655,957 FCFA) ;
 *  - export local PDF A4 cartouché via jsPDF (`pdfSafe()`), mention « non contractuel ».
 *
 * UMD : navigateur (`window.PromoterAnalysis`) et Node (`require('../js/promoterAnalysis.js')`).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.PromoterAnalysis = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';


  // Parité fixe FCFA/EUR : une seule source, CostEstimate (chargé avant ce module, voir scriptManifest.js).
  const EUR_PARITY_XAF = resolveCostEstimate()?.EUR_PARITY_XAF;
  if (!EUR_PARITY_XAF) throw new Error('CostEstimate doit être chargé avant PromoterAnalysis.');

  const DEFAULT_SETTINGS = {
    units: 1,
    salePriceM2: 550000,
    monthlyRentPerUnit: 350000,
    occupancyRate: 0.88,
    annualChargesRate: 0.15,
    landCostTotal: 0,
    softCostsRate: 0.10,
    financeCostsRate: 0.04
  };

  const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function resolveCostEstimate(options) {
    if (options && options.CostEstimate) return options.CostEstimate;
    if (root && root.CostEstimate) return root.CostEstimate;
    if (typeof CostEstimate !== 'undefined') return CostEstimate;
    if (typeof require === 'function') {
      try { return require('./costEstimate.js'); } catch { return null; }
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

  function clamp(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function settings(input = {}) {
    return {
      units: Math.round(clamp(input.units, 1, 500, DEFAULT_SETTINGS.units)),
      salePriceM2: Math.round(clamp(input.salePriceM2, 0, 5000000, DEFAULT_SETTINGS.salePriceM2)),
      monthlyRentPerUnit: Math.round(clamp(input.monthlyRentPerUnit, 0, 20000000, DEFAULT_SETTINGS.monthlyRentPerUnit)),
      occupancyRate: clamp(input.occupancyRate, 0.2, 1, DEFAULT_SETTINGS.occupancyRate),
      annualChargesRate: clamp(input.annualChargesRate, 0, 0.6, DEFAULT_SETTINGS.annualChargesRate),
      landCostTotal: Math.round(clamp(input.landCostTotal, 0, 50000000000, DEFAULT_SETTINGS.landCostTotal)),
      softCostsRate: clamp(input.softCostsRate, 0, 0.4, DEFAULT_SETTINGS.softCostsRate),
      financeCostsRate: clamp(input.financeCostsRate, 0, 0.3, DEFAULT_SETTINGS.financeCostsRate)
    };
  }

  const r1 = v => Math.round((Number(v) || 0) * 10) / 10;
  const rK = v => Math.round((Number(v) || 0) / 1000) * 1000;
  const toEUR = xaf => Math.round((Number(xaf) || 0) / EUR_PARITY_XAF);
  const fmtXAF = v => `${nf0.format(rK(v))} FCFA`;
  const fmtEUR = v => `${nf0.format(toEUR(v))} EUR`;

  /**
   * Calcule le bilan promoteur et locatif complet à partir du projet et de son estimation.
   */
  function analyze(project, options = {}) {
    const CE = resolveCostEstimate(options);
    if (!CE) throw new Error('Module CostEstimate requis pour le bilan promoteur.');

    const cfg = settings(options.promoter || options);
    const est = options.estimate || CE.estimate(project || {}, project?.estimate || {});
    const units = cfg.units;

    const sellablePerUnit = Number(est.reference || 0);
    const habitablePerUnit = Number(est.quantities?.habitable || 0);
    const totalSellableArea = r1(sellablePerUnit * units);
    const totalHabitableArea = r1(habitablePerUnit * units);

    // Terrain : montant explicite saisi, sinon reprend la moyenne du poste terrain de CostEstimate.
    const estLand = (est.annexes || []).find(a => a.id === 'terrain');
    const inferredLand = estLand ? Math.round(((estLand.low + estLand.high) / 2) * units) : 0;
    const landCost = cfg.landCostTotal > 0 ? cfg.landCostTotal : inferredLand;

    const worksLow = rK((est.total?.low || 0) * units);
    const worksMid = rK((est.total?.mid || 0) * units);
    const worksHigh = rK((est.total?.high || 0) * units);

    const softLow = rK(worksLow * cfg.softCostsRate);
    const softMid = rK(worksMid * cfg.softCostsRate);
    const softHigh = rK(worksHigh * cfg.softCostsRate);

    const baseLow = worksLow + landCost + softLow;
    const baseMid = worksMid + landCost + softMid;
    const baseHigh = worksHigh + landCost + softHigh;

    const financeLow = rK(baseLow * cfg.financeCostsRate);
    const financeMid = rK(baseMid * cfg.financeCostsRate);
    const financeHigh = rK(baseHigh * cfg.financeCostsRate);

    const totalCostLow = baseLow + financeLow;
    const totalCostMid = baseMid + financeMid;
    const totalCostHigh = baseHigh + financeHigh;

    const costPerM2Mid = totalSellableArea > 0 ? Math.round(totalCostMid / totalSellableArea) : 0;

    // Scénario Vente (Promotion / VEFA)
    const revenue = rK(totalSellableArea * cfg.salePriceM2);
    const marginLow = revenue - totalCostHigh;
    const marginMid = revenue - totalCostMid;
    const marginHigh = revenue - totalCostLow;
    const marginRateMid = revenue > 0 ? r1((marginMid / revenue) * 100) : 0;
    const marginRateLow = revenue > 0 ? r1((marginLow / revenue) * 100) : 0;
    const marginRateHigh = revenue > 0 ? r1((marginHigh / revenue) * 100) : 0;
    const breakEvenPct = revenue > 0 ? r1((totalCostMid / revenue) * 100) : null;
    const breakEvenUnits = revenue > 0 ? Math.min(units, Math.ceil((totalCostMid / revenue) * units)) : null;

    // Scénario Locatif (Rendement / Investissement)
    const grossAnnualRent = rK(cfg.monthlyRentPerUnit * 12 * units * cfg.occupancyRate);
    const annualCharges = rK(grossAnnualRent * cfg.annualChargesRate);
    const netAnnualRent = Math.max(0, grossAnnualRent - annualCharges);
    const grossYieldPct = totalCostMid > 0 ? r1((grossAnnualRent / totalCostMid) * 100) : 0;
    const netYieldPct = totalCostMid > 0 ? r1((netAnnualRent / totalCostMid) * 100) : 0;
    const paybackYears = netAnnualRent > 0 ? r1(totalCostMid / netAnnualRent) : null;

    return {
      settings: cfg,
      parityEurXaf: EUR_PARITY_XAF,
      program: {
        units,
        habitablePerUnit: r1(habitablePerUnit),
        sellablePerUnit: r1(sellablePerUnit),
        totalHabitableArea,
        totalSellableArea
      },
      costs: {
        worksLow, worksMid, worksHigh,
        landCost,
        softLow, softMid, softHigh,
        financeLow, financeMid, financeHigh,
        totalLow: totalCostLow,
        totalMid: totalCostMid,
        totalHigh: totalCostHigh,
        totalMidEur: toEUR(totalCostMid),
        totalLowEur: toEUR(totalCostLow),
        totalHighEur: toEUR(totalCostHigh),
        costPerM2Mid
      },
      sale: {
        priceM2: cfg.salePriceM2,
        revenue,
        revenueEur: toEUR(revenue),
        marginLow,
        marginMid,
        marginHigh,
        marginMidEur: toEUR(marginMid),
        marginRateLow,
        marginRateMid,
        marginRateHigh,
        breakEvenPct,
        breakEvenUnits
      },
      rental: {
        monthlyRentPerUnit: cfg.monthlyRentPerUnit,
        occupancyRatePct: Math.round(cfg.occupancyRate * 100),
        chargesRatePct: Math.round(cfg.annualChargesRate * 100),
        grossAnnualRent,
        annualCharges,
        netAnnualRent,
        netAnnualRentEur: toEUR(netAnnualRent),
        grossYieldPct,
        netYieldPct,
        paybackYears
      },
      disclaimer: 'Simulation financière indicative et non contractuelle (parité fixe officielle 1 EUR = 655,957 FCFA). À valider avec un économiste de la construction, un notaire et votre établissement financier.'
    };
  }

  /**
   * Sensibilité à ±10 % : une seule hypothèse bouge à la fois, tout le reste est recalculé.
   * Béton et acier : la variation du poste au bordereau est reportée sur les travaux, imprévus compris.
   * @returns {{ step:number, base:object, factors:Array, skipped:Array }} facteurs triés par effet sur la marge.
   */
  function sensitivity(project, options = {}, step = 0.10) {
    const CE = resolveCostEstimate(options);
    const est = options.estimate || CE.estimate(project || {}, project?.estimate || {});
    const base = analyze(project, { ...options, estimate: est });
    const cfg = base.settings;
    const netYield = a => (a.costs.totalMid > 0 ? a.rental.netAnnualRent / a.costs.totalMid * 100 : 0);
    const run = (promoter, worksDelta = 0) => {
      const total = Object.fromEntries(['low', 'mid', 'high'].map(k => [k, est.total[k] + worksDelta]));
      const a = analyze(project, { ...options, estimate: { ...est, total }, promoter: { ...cfg, ...promoter } });
      return { margin: a.sale.marginMid, deltaMargin: a.sale.marginMid - base.sale.marginMid, netYield: netYield(a), deltaYield: netYield(a) - netYield(base) };
    };
    const costOf = prefix => (est.materials || []).filter(m => m.id.startsWith(prefix)).reduce((sum, m) => sum + (m.cost || 0), 0) * (1 + (est.settings?.contingency || 0));
    const concrete = costOf('ba-'), steel = costOf('ha-');
    const candidates = [
      { id: 'beton', label: 'Prix du béton', ok: concrete > 0, reason: 'lot béton armé absent du métré', at: f => run({}, concrete * (f - 1)) },
      { id: 'acier', label: 'Prix de l’acier', ok: steel > 0, reason: 'lot béton armé absent du métré', at: f => run({}, steel * (f - 1)) },
      { id: 'foncier', label: 'Foncier', ok: base.costs.landCost > 0, reason: 'aucun foncier renseigné', at: f => run({ landCostTotal: base.costs.landCost * f }) },
      { id: 'vente', label: 'Prix de vente au m²', ok: cfg.salePriceM2 > 0, reason: 'prix de vente nul', at: f => run({ salePriceM2: cfg.salePriceM2 * f }) },
      { id: 'occupation', label: 'Taux d’occupation', ok: cfg.monthlyRentPerUnit > 0, reason: 'loyer nul', at: f => run({ occupancyRate: cfg.occupancyRate * f }),
        note: cfg.occupancyRate * (1 + step) > 1 ? 'hausse plafonnée à 100 %' : '' }
    ];
    const factors = candidates.filter(c => c.ok).map(({ id, label, at, note = '' }) => ({ id, label, note, down: at(1 - step), up: at(1 + step) }));
    const weight = f => Math.max(Math.abs(f.down.deltaMargin), Math.abs(f.up.deltaMargin));
    const yieldWeight = f => Math.max(Math.abs(f.down.deltaYield), Math.abs(f.up.deltaYield));
    factors.sort((a, b) => weight(b) - weight(a) || yieldWeight(b) - yieldWeight(a));
    return { step, base: { margin: base.sale.marginMid, netYield: netYield(base) }, factors,
      skipped: candidates.filter(c => !c.ok).map(({ id, label, reason }) => ({ id, label, reason })) };
  }

  let jsPdfPromise = null;
  function loadJsPDF(options = {}) {
    if (options.JsPDF) return Promise.resolve(options.JsPDF);
    if (root.jspdf?.jsPDF) return Promise.resolve(root.jspdf.jsPDF);
    if (typeof document === 'undefined') return Promise.reject(new Error('jsPDF indisponible hors navigateur.'));
    // Double-clic : une seule balise, une seule attente. Un échec n'est pas mémorisé.
    jsPdfPromise ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'assets/vendor/jspdf-4.2.1.umd.min.js';
      script.onload = () => (root.jspdf?.jsPDF ? resolve(root.jspdf.jsPDF) : reject(new Error('jsPDF introuvable après chargement.')));
      script.onerror = () => reject(new Error('Chargement de jsPDF impossible.'));
      document.head.append(script);
    }).catch(error => { jsPdfPromise = null; throw error; });
    return jsPdfPromise;
  }

  /**
   * Exporte un Bilan Promoteur & Rentabilité A4 en PDF local (jsPDF).
   */
  async function exportPDF(project, analysisInput, options = {}) {
    const JsPDF = await loadJsPDF(options);
    const analysis = analysisInput || analyze(project, options);
    const meta = project?.meta || {};
    const cabinet = options.cabinet || null;
    const projectName = meta.name || 'Programme immobilier';
    const agencyName = cabinet?.name || meta.agency || 'ArchiCam Studio';
    const slug = String(meta.slug || projectName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'projet';

    const doc = new JsPDF({ unit: 'mm', format: 'a4', compress: true });
    const W = 210, H = 297, M = 14;
    const INK = '#161C19', MUTED = '#5F6A63', RULE = '#CDCEC1', PAPER = '#F7F5F0', GOLD = '#B38646', GREEN = '#1B2D23';

    if (typeof doc.setProperties === 'function') {
      doc.setProperties({
        title: pdfSafe(`Bilan promoteur - ${projectName}`),
        subject: 'Simulation financière promotion et rentabilité',
        creator: 'ArchiCam Studio',
        author: pdfSafe(agencyName)
      });
    }

    const write = (str, x, y, size = 9, opts = {}) => {
      doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
      doc.setFontSize(size);
      doc.setTextColor(opts.color || INK);
      const lines = opts.maxWidth ? doc.splitTextToSize(pdfSafe(str), opts.maxWidth) : [pdfSafe(str)];
      doc.text(lines, x, y, opts.align ? { align: opts.align } : undefined);
      return y + lines.length * size * 0.39;
    };

    // En-tête
    doc.setFillColor(27, 45, 35);
    doc.rect(0, 0, W, 38, 'F');
    doc.setDrawColor(179, 134, 70);
    doc.setLineWidth(0.7);
    doc.line(M, 38, W - M, 38);

    write(agencyName.toUpperCase(), M, 13, 8.5, { bold: true, color: '#E1CCA5' });
    write('BILAN PROMOTEUR & RENTABILITE (INDICATIF)', W - M, 13, 8, { bold: true, color: '#E1CCA5', align: 'right' });
    write(projectName, M, 24, 16, { bold: true, color: PAPER, maxWidth: W - 2 * M });
    const subParts = [meta.location, meta.client ? `Maitre d'ouvrage : ${meta.client}` : '', `${analysis.program.units} unite(s) - ${nf1.format(analysis.program.totalSellableArea)} m2 de reference`].filter(Boolean);
    write(subParts.join('  |  '), M, 32, 8.5, { color: '#D6CBB8', maxWidth: W - 2 * M });

    let y = 47;

    // 1. Synthèse programme & prix de revient
    write('1. PROGRAMME ET PRIX DE REVIENT PREVISIONNEL', M, y, 10, { bold: true, color: GREEN });
    y += 5;
    doc.setDrawColor(205, 206, 193);
    doc.setLineWidth(0.25);
    doc.line(M, y, W - M, y);
    y += 6;

    const costRows = [
      ['Travaux de construction (fourchette)', `${fmtXAF(analysis.costs.worksLow)} - ${fmtXAF(analysis.costs.worksHigh)}`, fmtEUR(analysis.costs.worksMid)],
      ['Foncier / Terrain', fmtXAF(analysis.costs.landCost), fmtEUR(analysis.costs.landCost)],
      [`Etudes, honoraires & commercialisation (${Math.round(analysis.settings.softCostsRate * 100)} %)`, fmtXAF(analysis.costs.softMid), fmtEUR(analysis.costs.softMid)],
      [`Frais financiers & portage (${Math.round(analysis.settings.financeCostsRate * 100)} %)`, fmtXAF(analysis.costs.financeMid), fmtEUR(analysis.costs.financeMid)]
    ];

    doc.setFillColor(236, 234, 225);
    doc.rect(M, y - 4, W - 2 * M, 6.5, 'F');
    write('Poste', M + 2, y, 8, { bold: true, color: MUTED });
    write('Montant FCFA (median / fourchette)', 115, y, 8, { bold: true, color: MUTED });
    write('Equivalent EUR', W - M - 2, y, 8, { bold: true, color: MUTED, align: 'right' });
    y += 7;

    costRows.forEach(([label, xaf, eur], idx) => {
      if (idx % 2 === 1) {
        doc.setFillColor(247, 245, 240);
        doc.rect(M, y - 4, W - 2 * M, 6.5, 'F');
      }
      write(label, M + 2, y, 8.5);
      write(xaf, 115, y, 8.5);
      write(eur, W - M - 2, y, 8.5, { color: MUTED, align: 'right' });
      y += 7;
    });

    doc.setFillColor(27, 45, 35);
    doc.rect(M, y - 4, W - 2 * M, 8, 'F');
    write('PRIX DE REVIENT TOTAL (MEDIAN)', M + 2, y + 1, 9, { bold: true, color: PAPER });
    write(`${fmtXAF(analysis.costs.totalMid)} (${fmtXAF(analysis.costs.costPerM2Mid)}/m2)`, 115, y + 1, 8.5, { bold: true, color: PAPER });
    write(fmtEUR(analysis.costs.totalMid), W - M - 2, y + 1, 9, { bold: true, color: '#E1CCA5', align: 'right' });
    y += 14;

    // 2. Scénario Vente (VEFA / Promotion)
    write('2. SCENARIO VENTE (PROMOTION / VEFA)', M, y, 10, { bold: true, color: GREEN });
    y += 5;
    doc.line(M, y, W - M, y);
    y += 6;

    const saleRows = [
      ['Prix de vente cible au m2', `${fmtXAF(analysis.sale.priceM2)} / m2`, ''],
      ['Chiffre d\'affaires previsionnel', fmtXAF(analysis.sale.revenue), fmtEUR(analysis.sale.revenue)],
      ['Marge nette previsionnelle (mediane)', `${fmtXAF(analysis.sale.marginMid)} (${nf1.format(analysis.sale.marginRateMid)} %)`, fmtEUR(analysis.sale.marginMid)],
      ['Fourchette de marge (scenario haut / bas travaux)', `${fmtXAF(analysis.sale.marginLow)} a ${fmtXAF(analysis.sale.marginHigh)}`, `${nf1.format(analysis.sale.marginRateLow)} % a ${nf1.format(analysis.sale.marginRateHigh)} %`],
      ['Point mort de pre-commercialisation', analysis.sale.breakEvenPct != null ? `${nf1.format(analysis.sale.breakEvenPct)} % du CA` : 'Non applicable', analysis.sale.breakEvenUnits != null ? `${analysis.sale.breakEvenUnits} / ${analysis.program.units} unite(s)` : '']
    ];
    saleRows.forEach(([label, col1, col2], idx) => {
      if (idx % 2 === 0) {
        doc.setFillColor(247, 245, 240);
        doc.rect(M, y - 4, W - 2 * M, 6.5, 'F');
      }
      write(label, M + 2, y, 8.5, { bold: idx === 2 });
      write(col1, 115, y, 8.5, { bold: idx === 2 });
      if (col2) write(col2, W - M - 2, y, 8.5, { color: MUTED, align: 'right' });
      y += 7;
    });

    y += 7;

    // 3. Scénario Locatif (Immeuble de rapport / Diaspora)
    write('3. SCENARIO LOCATIF (RENDEMENT ET RETOUR SUR INVESTISSEMENT)', M, y, 10, { bold: true, color: GREEN });
    y += 5;
    doc.line(M, y, W - M, y);
    y += 6;

    const rentRows = [
      ['Loyer mensuel estime par unite', `${fmtXAF(analysis.rental.monthlyRentPerUnit)} / mois`, `${fmtEUR(analysis.rental.monthlyRentPerUnit)} / mois`],
      [`Revenu locatif brut annuel (occupation ${analysis.rental.occupancyRatePct} %)`, fmtXAF(analysis.rental.grossAnnualRent), fmtEUR(analysis.rental.grossAnnualRent)],
      [`Charges, gestion & entretien (${analysis.rental.chargesRatePct} %)`, `- ${fmtXAF(analysis.rental.annualCharges)}`, ''],
      ['Revenu locatif net annuel estime', fmtXAF(analysis.rental.netAnnualRent), fmtEUR(analysis.rental.netAnnualRent)],
      ['Rendement brut / Rendement net sur revient median', `${nf1.format(analysis.rental.grossYieldPct)} % brut  |  ${nf1.format(analysis.rental.netYieldPct)} % net`, analysis.rental.paybackYears != null ? `Retour : ${nf1.format(analysis.rental.paybackYears)} ans` : '']
    ];
    rentRows.forEach(([label, col1, col2], idx) => {
      if (idx % 2 === 0) {
        doc.setFillColor(247, 245, 240);
        doc.rect(M, y - 4, W - 2 * M, 6.5, 'F');
      }
      write(label, M + 2, y, 8.5, { bold: idx === 4 });
      write(col1, 115, y, 8.5, { bold: idx === 4 });
      if (col2) write(col2, W - M - 2, y, 8.5, { color: MUTED, align: 'right' });
      y += 7;
    });

    // Mention non contractuelle
    y += 10;
    doc.setFillColor(247, 245, 240);
    doc.setDrawColor(179, 134, 70);
    doc.setLineWidth(0.4);
    doc.rect(M, y, W - 2 * M, 20, 'FD');
    write('AVERTISSEMENT - DOCUMENT NON CONTRACTUEL', M + 3, y + 5.5, 8, { bold: true, color: GOLD });
    write(analysis.disclaimer, M + 3, y + 11, 8, { color: MUTED, maxWidth: W - 2 * M - 6 });

    // Pied de page
    doc.setDrawColor(205, 206, 193);
    doc.setLineWidth(0.25);
    doc.line(M, H - 15, W - M, H - 15);
    write(`${agencyName} - Bilan promoteur indicatif`, M, H - 10, 7.5, { color: MUTED });
    write(`Parite fixe 1 EUR = 655,957 FCFA - ${new Date().toLocaleDateString('fr-FR')}`, W - M, H - 10, 7.5, { color: MUTED, align: 'right' });

    const filename = options.filename || `${slug}-bilan-promoteur.pdf`;
    if (options.save !== false && typeof doc.save === 'function' && typeof window !== 'undefined') {
      doc.save(filename);
    }
    return { filename, pages: doc.getNumberOfPages(), analysis, doc };
  }

  return {
    EUR_PARITY_XAF,
    DEFAULT_SETTINGS,
    settings,
    analyze,
    sensitivity,
    exportPDF,
    toEUR,
    pdfSafe
  };
});
