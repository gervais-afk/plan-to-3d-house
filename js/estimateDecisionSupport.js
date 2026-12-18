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
    const settings = C.settings(input);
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

  return { analyze };
})();

if (typeof window !== 'undefined') window.EstimateDecisionSupport = EstimateDecisionSupport;
if (typeof module !== 'undefined') module.exports = EstimateDecisionSupport;
