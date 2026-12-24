/**
 * Aide à la décision du métré : sensibilité du budget au standing et contrôles de cohérence.
 * Les scénarios sont indicatifs et ne remplacent ni un devis quantitatif ni une validation
 * professionnelle. Compatible navigateur classique et Node.js.
 */
const EstimateDecisionSupport = (() => {
  const C = typeof CostEstimate !== 'undefined'
    ? CostEstimate
    : typeof require === 'function' ? require('./costEstimate.js') : null;

  function analyze(project, input = {}) {
    if (!C) throw new Error('CostEstimate doit être chargé avant EstimateDecisionSupport.');
    const settings = C.projectSettings(project, input);
    const estimate = C.estimate(project, settings);
    const checks = C.sanityChecks(estimate, project);
    const drivers = (estimate.lots || [])
      .map(lot => ({ id: String(lot.id || ''), label: String(lot.label || 'Poste'), mid: Math.max(0, Number(lot.mid) || 0) }))
      .filter(lot => lot.mid > 0)
      .sort((a, b) => b.mid - a.mid)
      .slice(0, 3)
      .map(lot => ({ ...lot, sharePct: estimate.total?.mid > 0 ? lot.mid / estimate.total.mid * 100 : 0 }));

    const profile = C.PROFILES[settings.profile];
    const standingEntries = Object.entries(profile?.standings || {});
    const scenarios = standingEntries.map(([id, standing]) => {
      const scenarioSettings = C.settings({ ...settings, standing: id, perM2: null });
      const result = C.estimate(project, scenarioSettings);
      return {
        id,
        label: standing.label,
        rateMid: Number(result.rate?.mid) || 0,
        total: { low: Number(result.total?.low) || 0, mid: Number(result.total?.mid) || 0, high: Number(result.total?.high) || 0 },
        estimate: result
      };
    }).sort((a, b) => a.rateMid - b.rateMid || a.total.mid - b.total.mid);

    const selected = scenarios.findIndex(scenario => scenario.id === settings.standing);
    const comparison = { available: false, reason: '', current: estimate.total, lower: null, higher: null };
    if (settings.perM2 !== null) {
      comparison.reason = 'Un prix au m² personnalisé est actif : les autres standings ne sont pas comparables sans modifier cette hypothèse.';
    } else if (selected < 0 || scenarios.length < 2) {
      comparison.reason = 'La référence sélectionnée ne comporte pas assez de standings pour comparer.';
    } else {
      comparison.available = true;
      comparison.currentLabel = scenarios[selected].label;
      comparison.lower = selected > 0 ? scenarios[selected - 1] : null;
      comparison.higher = selected < scenarios.length - 1 ? scenarios[selected + 1] : null;
      for (const key of ['lower', 'higher']) {
        const scenario = comparison[key];
        if (scenario) scenario.deltaMid = scenario.total.mid - estimate.total.mid;
      }
    }

    return {
      settings,
      estimate,
      checks: {
        warnings: Array.isArray(checks.warnings) ? checks.warnings.map(String) : [],
        errors: Array.isArray(checks.errors) ? checks.errors.map(String) : [],
        details: checks.details || {}
      },
      drivers,
      comparison,
      disclaimer: 'Comparaison indicative à métrés, ville, options, imprévus et taxe identiques. Les barèmes restent à confirmer localement.'
    };
  }

  /** Gammes de comparaison : un standing publié par référence. Aucune valeur n'est extrapolée. */
  const TIERS = {
    lefisk: { eco: 'ordinaire', standard: 'moyen', premium: 'haut' },
    ecs: { eco: 'petit', standard: 'moyen', premium: 'haut' },
    spec: { standard: 'standard', premium: 'haut' }
  };
  const TIER_LABELS = { eco: 'Éco', standard: 'Standard', premium: 'Premium' };

  /** Éco / Standard / Premium sur le même plan, avec l'écart au Standard (montant et %). */
  function compareTiers(project, input = {}) {
    const settings = C.projectSettings(project, input);
    const tiers = TIERS[settings.profile] || {};
    const total = standing => C.estimate(project, { ...settings, standing, perM2: null }).total;
    const base = tiers.standard ? total(tiers.standard) : null;
    return Object.entries(TIER_LABELS).map(([id, label]) => {
      const standing = tiers[id];
      if (!standing || !base) return { id, label, available: false, reason: 'Non publié par cette référence de prix' };
      const t = id === 'standard' ? base : total(standing);
      const delta = t.mid - base.mid;
      return { id, label, available: true, standing, standingLabel: C.PROFILES[settings.profile].standings[standing].label,
        total: { low: t.low, mid: t.mid, high: t.high }, delta, deltaPct: base.mid > 0 ? delta / base.mid * 100 : 0,
        selected: settings.perM2 === null && settings.standing === standing };
    });
  }

  /** Durée indicative en mois [min, max] selon la surface pondérée : mêmes tranches que le calculateur public. */
  function durationRange(reference) {
    for (const [limit, range] of [[80, [4, 6]], [150, [6, 8]], [250, [8, 12]], [400, [12, 16]]]) if (reference <= limit) return range;
    return [16, 22];
  }

  // Fenêtre de chaque tranche dans la durée du chantier (0 à 1), avec léger recouvrement.
  // HYPOTHÈSE de planning, pas une donnée publiée : à remplacer par le planning de l'entreprise.
  const PHASE_WINDOWS = { fondations: [0, 0.18], elevation: [0.15, 0.45], 'hors-eau': [0.42, 0.58], 'hors-air': [0.55, 0.80], finitions: [0.72, 1] };
  const progress = (x, [start, end]) => { const u = Math.max(0, Math.min(1, (x - start) / (end - start))); return u * u * (3 - 2 * u); };

  /**
   * Courbe en S : dépense cumulée mois par mois. Le permis est payé au mois 0 et les imprévus suivent
   * l'avancement ; le dernier point vaut donc exactement l'enveloppe travaux.
   */
  function cashflow(estimate, options = {}) {
    const range = durationRange(estimate.reference);
    const wanted = Number(options.months);
    const months = Number.isFinite(wanted) && wanted > 0 ? Math.max(2, Math.min(60, Math.round(wanted))) : Math.round((range[0] + range[1]) / 2);
    const permit = estimate.lots.find(lot => lot.id === 'permis')?.mid || 0;
    const factor = 1 + estimate.settings.contingency;
    const points = Array.from({ length: months + 1 }, (_, month) => {
      const sum = key => permit + estimate.phases.reduce((acc, p) => acc + p[key] * factor * progress(month / months, PHASE_WINDOWS[p.id]), 0);
      return { month, low: sum('low'), mid: sum('mid'), high: sum('high') };
    });
    points.forEach((p, i) => { p.spend = i ? p.mid - points[i - 1].mid : p.mid; });
    const peak = points.slice(1).reduce((best, p) => (p.spend > best.spend ? p : best), points[1]);
    return { months, automatic: !(Number.isFinite(wanted) && wanted > 0), range, permit, points, peak };
  }

  const ORIGINS = {
    cabinet: 'Mercuriale du cabinet',
    reference: 'Référence publiée',
    saisi: 'Prix saisi dans le projet',
    hypothese: 'Hypothèse à confirmer'
  };
  /** Origine des prix du bordereau, en part du montant. Mesure la traçabilité des prix, pas leur exactitude. */
  function confidence(estimate) {
    const total = estimate.materials.reduce((sum, m) => sum + (m.cost || 0), 0); // un poste sans prix ne pèse rien
    return Object.entries(ORIGINS).map(([id, label]) => {
      const items = estimate.materials.filter(m => m.priceOrigin === id);
      const cost = items.reduce((sum, m) => sum + m.cost, 0);
      return { id, label, count: items.length, cost, sharePct: total > 0 ? cost / total * 100 : 0 };
    });
  }

  return { analyze, compareTiers, durationRange, cashflow, confidence, ORIGINS };
})();

if (typeof window !== 'undefined') window.EstimateDecisionSupport = EstimateDecisionSupport;
if (typeof module !== 'undefined') module.exports = EstimateDecisionSupport;
