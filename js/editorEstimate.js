/**
 * Panneau « Estimation FCFA » de l'éditeur : métré tiré du plan (tous niveaux), estimation en fourchette
 * selon une référence de prix, bordereau d'achats exportable en CSV et budget global.
 * Les réglages sont enregistrés dans project.json (clé `estimate`) avec le projet.
 */
(() => {
  const E = window.EditorAPI;
  const $ = id => document.getElementById(id);
  const dialog = $('dlg-estimate');
  const formEl = $('est-form');
  const C = CostEstimate;
  const fmt = C.formatXAF;
  const num = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
  const escape = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const options = (select, entries) => select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));

  options($('est-profile'), Object.entries(C.PROFILES).map(([id, p]) => [id, p.label]));
  options($('est-city'), Object.entries(C.CITIES).map(([id, c]) => [id, c.label]));
  options($('est-tileFormat'), Object.entries(C.TILES).map(([id, t]) => [id, `${t.label} — ${fmt(t.price)}/m²`]));
  options($('est-roofType'), Object.entries(C.ROOFS).map(([id, r]) => [id, `${r.label} — ${fmt(r.price)}/m²`]));
  options($('est-landZone'), Object.entries(C.LAND).map(([id, z]) => [id, `${z.label} (${num.format(z.low)} à ${num.format(z.high)} FCFA/m²)`]));

  // Tous les niveaux, pas seulement celui affiché dans l'éditeur.
  const project = () => ({ config: E.S.p.config, walls: E.allLevelItems('walls'), rooms: E.allLevelItems('rooms'), canopies: E.allLevelItems('canopies'), site: E.S.p.site });
  const current = () => C.projectSettings(project(), E.S.p.estimate);

  function fillMercuriale() {
    const merc = C.getCabinetMercuriale ? C.getCabinetMercuriale() : { prices: {} };
    document.querySelectorAll('[data-merc]').forEach(el => {
      const k = el.dataset.merc;
      el.value = merc.prices && merc.prices[k] != null ? String(merc.prices[k]) : '';
    });
  }
  async function loadCabinetMercuriale() {
    try {
      const r = await fetch('api/cabinet/mercuriale', { cache: 'no-store' });
      if (!r.ok) return;
      const data = await r.json();
      if (C.setCabinetMercuriale) C.setCabinetMercuriale(data);
      fillMercuriale();
    } catch { /* mode hors ligne */ }
  }
  async function saveCabinetMercuriale(reset = false) {
    const st = $('merc-status');
    const body = reset ? { reset: true } : { prices: {} };
    if (!reset) {
      document.querySelectorAll('[data-merc]').forEach(el => {
        const v = parseFloat(String(el.value).replace(',', '.'));
        if (Number.isFinite(v) && v >= 0) body.prices[el.dataset.merc] = Math.round(v);
      });
    }
    try {
      const r = await fetch('api/cabinet/mercuriale', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Enregistrement impossible');
      if (C.setCabinetMercuriale) C.setCabinetMercuriale(data);
      fillMercuriale();
      fill(current());
      render();
      if (st) st.textContent = reset ? 'Repères publics rétablis.' : 'Mercuriale du cabinet enregistrée.';
      E.toast(reset ? 'Mercuriale réinitialisée' : 'Mercuriale cabinet enregistrée pour tous les projets');
    } catch (err) {
      if (st) st.textContent = err.message;
    }
  }

  function standingLabel(profile, standing) {
    if (standing.low) return `${standing.label} — ${num.format(standing.low)} à ${num.format(standing.high)} FCFA/m²`;
    if (standing.factor) return `${standing.label} — ${num.format(profile.base * standing.factor)} FCFA/m² HT (Douala)`;
    return `${standing.label} — ${fmt(standing.perM2)}/m²`;
  }

  function fill(s) {
    const profile = C.PROFILES[s.profile];
    options($('est-standing'), Object.entries(profile.standings).map(([id, st]) => [id, standingLabel(profile, st)]));
    for (const input of formEl.elements) {
      if (!input.name) continue;
      const value = s[input.name];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else if (input.name === 'perM2') { input.value = value ?? ''; input.placeholder = `selon la référence (${num.format(C.priceRange({ ...s, perM2: null }).mid)})`; }
      else input.value = input.hasAttribute('data-percent') ? Math.round(value * 100) : value;
    }
    $('est-vat-row').hidden = !profile.ht;
    $('est-permit-row').hidden = Boolean(C.CITIES[s.city].permit);
    ['studiesLow', 'studiesHigh'].forEach(id => { $(`est-${id}`).disabled = !s.studies; });
    ['exteriorLow', 'exteriorHigh'].forEach(id => { $(`est-${id}`).disabled = !s.exterior; });
    ['plotArea', 'landZone'].forEach(id => { $(`est-${id}`).disabled = !s.land; });
  }

  function read() {
    const s = current();
    const next = { ...s };
    for (const input of formEl.elements) {
      if (!input.name) continue;
      if (input.type === 'checkbox') { next[input.name] = input.checked; continue; }
      if (input.tagName === 'SELECT') { next[input.name] = input.value; continue; }
      if (input.name === 'perM2' && input.value.trim() === '') { next.perM2 = null; continue; }
      const value = parseFloat(String(input.value).replace(',', '.'));
      if (!Number.isFinite(value)) continue;
      next[input.name] = input.hasAttribute('data-percent') ? value / 100 : value;
    }
    // Changer de référence ou de standing efface un prix au m² saisi pour l'ancienne référence.
    if (next.profile !== s.profile || next.standing !== s.standing) next.perM2 = null;
    return C.settings(next);
  }

  function renderSummary(e) {
    const strip = $('est-summary-strip');
    if (!strip) return;
    if (!e.reference || e.reference <= 0) {
      strip.innerHTML = '<div class="ed-est-kpi"><span>Enveloppe indicative</span><strong>Tracez au moins une pièce pour calculer</strong></div>';
      return;
    }
    const eurText = typeof C.formatEUR === 'function'
      ? `${C.formatEUR(e.total.low)} à ${C.formatEUR(e.total.high)}`
      : 'Parité fixe 655,957';
    strip.innerHTML = `
      <div class="ed-est-kpi"><span>Surface de référence</span><strong>${num.format(e.reference)} m² (${num.format(e.quantities.habitable)} m² hab.)</strong></div>
      <div class="ed-est-kpi"><span>Travaux estimés (FCFA)</span><strong>${fmt(e.total.low)} à ${fmt(e.total.high)}</strong></div>
      <div class="ed-est-kpi"><span>Équivalent EUR (fixe)</span><strong>${eurText}</strong></div>`;
  }

  function appendTextElement(parent, tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = String(text);
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function renderDecisionSupport(plan, settings) {
    const host = $('est-decision-support');
    if (!host) return;
    host.replaceChildren();
    appendTextElement(host, 'h4', 'Repères de décision budgétaire');
    const support = window.EstimateDecisionSupport;
    if (!support || typeof support.analyze !== 'function') {
      appendTextElement(host, 'p', 'Les repères de décision ne sont pas disponibles.', 'ed-note');
      return;
    }
    const report = support.analyze(plan, settings);
    if (!report.estimate.reference || report.estimate.reference <= 0) {
      appendTextElement(host, 'p', 'Tracez au moins une pièce pour comparer les standings et contrôler le métré.', 'ed-note');
      return;
    }
    const comparison = report.comparison;
    if (comparison.available) {
      appendTextElement(host, 'p', `Sensibilité au standing — base actuelle : ${comparison.currentLabel}.`, 'ed-note');
      const cards = document.createElement('dl');
      cards.className = 'ed-est-quantities';
      for (const [key, title] of [['lower', 'Standing inférieur'], ['higher', 'Standing supérieur']]) {
        const scenario = comparison[key];
        if (!scenario) continue;
        const card = document.createElement('div');
        card.className = 'ed-est-decision-card';
        appendTextElement(card, 'dt', `${title} · ${scenario.label}`);
        const amount = appendTextElement(card, 'dd', `${fmt(scenario.total.low)} à ${fmt(scenario.total.high)}`);
        const delta = scenario.deltaMid;
        const direction = delta < 0 ? 'Économie médiane' : delta > 0 ? 'Surcoût médian' : 'Écart médian nul';
        const deltaNote = appendTextElement(amount, 'small', `${direction} : ${delta > 0 ? '+' : ''}${fmt(delta)}${comparison.current.mid > 0 ? ` (${num.format(delta / comparison.current.mid * 100)} %)` : ''}`, 'ed-est-delta');
        deltaNote.classList.add(delta < 0 ? 'is-saving' : delta > 0 ? 'is-increase' : 'is-neutral');
        cards.appendChild(card);
      }
      host.appendChild(cards);
    } else {
      appendTextElement(host, 'p', comparison.reason, 'ed-note');
    }

    if (report.drivers.length) {
      appendTextElement(host, 'h4', 'Postes les plus sensibles');
      const list = document.createElement('ul');
      for (const driver of report.drivers) {
        const item = document.createElement('li');
        item.textContent = `${driver.label} : ${fmt(driver.mid)} environ (${num.format(driver.sharePct)} % de l’enveloppe médiane).`;
        list.appendChild(item);
      }
      host.appendChild(list);
    }

    appendTextElement(host, 'h4', 'Points de contrôle du métré');
    if (report.checks.errors.length || report.checks.warnings.length) {
      const list = document.createElement('ul');
      list.className = 'ed-note warn';
      for (const issue of [...report.checks.errors, ...report.checks.warnings]) appendTextElement(list, 'li', issue);
      host.appendChild(list);
    } else {
      appendTextElement(host, 'p', 'Aucun avertissement automatique détecté. Ce résultat ne constitue pas une validation réglementaire ni structurelle.', 'ed-note');
    }
    appendTextElement(host, 'p', report.disclaimer, 'ed-note');
  }

  function render() {
    const plan = project();
    const settings = E.S.p.estimate;
    const e = C.estimate(plan, settings);
    const q = e.quantities;
    const m2 = value => `${num.format(value)} m²`;
    const range = (low, high) => `<td>${fmt(low)}</td><td>${fmt(high)}</td>`;
    const rows = e.lots.map(lot => `<tr><th scope="row">${escape(lot.label)}</th>${range(lot.low, lot.high)}</tr>`).join('');
    const phaseRows = (e.phases || []).map(p => `<tr><th scope="row">${p.step}. ${escape(p.label)} <small>(${num.format(p.sharePct)} % — ${escape(p.milestone)})</small></th>${range(p.low, p.high)}</tr>`).join('');
    const annexRows = e.annexes.map(a => `<tr><th scope="row">${escape(a.label)}</th>${range(a.low, a.high)}</tr>`).join('');
    renderSummary(e);
    renderDecisionSupport(plan, settings);

    if (q.habitable + q.annexes <= 0) {
      $('est-result').innerHTML = '<p class="ed-note warn">Tracez d’abord des pièces : la surface de référence est nulle.</p>';
      if ($('est-phases-result')) $('est-phases-result').innerHTML = '<p class="ed-note warn">Tracez d’abord des pièces pour afficher le phasage et le bordereau d’achats.</p>';
      renderPromoter(e);
      return;
    }

    $('est-result').innerHTML = `<h4>Métré du plan</h4>
      <dl class="ed-est-quantities">
        <div><dt>Surface habitable</dt><dd>${m2(q.habitable)}</dd></div>
        <div><dt>Annexes (porche, terrasse…)</dt><dd>${m2(q.annexes)}</dd></div>
        <div><dt>Surface de référence</dt><dd>${m2(e.reference)}</dd></div>
        <div><dt>Murs extérieurs / cloisons</dt><dd>${num.format(q.extLength)} m / ${num.format(q.intLength)} m</dd></div>
        <div><dt>Maçonnerie nette</dt><dd>${m2(q.wall20 + q.wall15)}</dd></div>
        <div><dt>Ouvertures</dt><dd>${q.doors} portes · ${q.windows + q.bays} fenêtres et baies</dd></div>
      </dl>
      <h4>Estimation des travaux (${fmt(e.rate.low)} à ${fmt(e.rate.high)}/m²)</h4>
      <p class="ed-note">${escape(e.rate.label)}</p>
      <table class="ed-est-table">
        <thead><tr><th scope="col">Poste</th><th scope="col">Bas</th><th scope="col">Haut</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr><th scope="row">Enveloppe travaux</th>${range(e.total.low, e.total.high)}</tr>
          ${typeof C.formatEUR === 'function' ? `<tr><th scope="row"><small>Équivalent EUR (parité fixe 655,957)</small></th><td><small>${C.formatEUR(e.total.low)}</small></td><td><small>${C.formatEUR(e.total.high)}</small></td></tr>` : ''}
        </tfoot>
      </table>
      ${e.overall ? `<h4>Budget global</h4>
      <table class="ed-est-table">
        <tbody>${annexRows}</tbody>
        <tfoot>
          <tr><th scope="row">Budget global du projet</th>${range(e.overall.low, e.overall.high)}</tr>
          ${typeof C.formatEUR === 'function' ? `<tr><th scope="row"><small>Équivalent EUR (parité fixe 655,957)</small></th><td><small>${C.formatEUR(e.overall.low)}</small></td><td><small>${C.formatEUR(e.overall.high)}</small></td></tr>` : ''}
        </tfoot>
      </table>` : ''}
      <p class="ed-note">${escape(e.excluded)}</p>`;

    const phasesHost = $('est-phases-result');
    if (phasesHost) {
      phasesHost.innerHTML = `
        ${phaseRows ? `<h4>Phasage chantier par tranches (hors imprévus et permis)</h4>
        <table class="ed-est-table">
          <thead><tr><th scope="col">Étape et jalon</th><th scope="col">Bas</th><th scope="col">Haut</th></tr></thead>
          <tbody>${phaseRows}</tbody>
        </table>` : ''}
        <h4>Bordereau d’achats (chutes comprises)</h4>
        <ul class="ed-est-materials">${e.materials.map(item => `<li><span>${escape(item.label)} : <strong class="tabular">${num.format(item.quantity)} ${item.unit === 'u' ? 'u' : escape(item.unit)}</strong> × <span class="tabular">${num.format(item.unitPrice)} FCFA</span> <small>(${escape(item.source)})</small></span><strong class="tabular">${fmt(item.cost)}</strong></li>`).join('')}</ul>
        <p class="ed-note">Le bordereau est un repère d’achat déjà compris dans le gros œuvre : il ne s’ajoute pas au total.</p>
        <p class="ed-note">Sources : ${C.SOURCES.map(s => s.url ? `<a href="${escape(s.url)}" target="_blank" rel="noopener noreferrer">${escape(s.label)}</a>` : escape(s.label)).join(' · ')}</p>`;
    }

    renderPromoter(e);
    window.Motion?.pop($('est-result').querySelectorAll('tfoot td')); // l'enveloppe recalculée apparaît
  }

  const tabButtons = Array.from(dialog.querySelectorAll('[data-est-tab]'));
  const tabPanels = {
    works: $('est-panel-works'),
    phases: $('est-panel-phases'),
    promoter: $('est-panel-promoter')
  };

  function setEstTab(name) {
    const target = tabPanels[name] ? name : 'works';
    tabButtons.forEach((btn) => {
      const active = btn.dataset.estTab === target;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
    Object.entries(tabPanels).forEach(([key, panel]) => {
      if (panel) panel.hidden = key !== target;
    });
  }

  tabButtons.forEach((btn, idx) => {
    btn.addEventListener('click', () => setEstTab(btn.dataset.estTab));
    btn.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const next = tabButtons[(idx + (event.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length];
      setEstTab(next.dataset.estTab);
      next.focus();
    });
  });

  function readPromoterSettings() {
    const val = (id, fallback) => {
      const node = $(id);
      if (!node) return fallback;
      const n = parseFloat(String(node.value).replace(',', '.'));
      return Number.isFinite(n) ? n : fallback;
    };
    return {
      units: val('prom-units', 1),
      salePriceM2: val('prom-sale-m2', 550000),
      monthlyRentPerUnit: val('prom-rent', 350000),
      occupancyRate: val('prom-occupancy', 88) / 100,
      softCostsRate: val('prom-soft', 10) / 100,
      landCostTotal: val('prom-land', 0)
    };
  }

  function renderPromoter(estimate) {
    const out = $('est-promoter-result');
    if (!out || typeof PromoterAnalysis === 'undefined') return;
    const e = estimate || C.estimate(project(), E.S.p.estimate);
    if (!e.reference || e.reference <= 0) {
      out.innerHTML = '<p class="ed-note">Tracez des pièces pour simuler la rentabilité du programme.</p>';
      return;
    }
    const a = PromoterAnalysis.analyze({ ...project(), estimate: E.S.p.estimate }, { estimate: e, promoter: readPromoterSettings() });
    const eur = v => (typeof C.formatEUR === 'function' ? C.formatEUR(v) : `${PromoterAnalysis.toEUR(v)} EUR`);
    out.innerHTML = `
      <dl class="ed-est-quantities">
        <div><dt>Surface vendable totale (${a.program.units} u.)</dt><dd>${num.format(a.program.totalSellableArea)} m²</dd></div>
        <div><dt>Prix de revient médian</dt><dd>${fmt(a.costs.totalMid)} <small>(${eur(a.costs.totalMid)})</small></dd></div>
        <div><dt>Chiffre d’affaires VEFA</dt><dd>${fmt(a.sale.revenue)} <small>(${eur(a.sale.revenue)})</small></dd></div>
        <div><dt>Marge nette médiane</dt><dd>${fmt(a.sale.marginMid)} (${num.format(a.sale.marginRateMid)} %)</dd></div>
        <div><dt>Point mort pré-vente</dt><dd>${a.sale.breakEvenPct != null ? `${num.format(a.sale.breakEvenPct)} % (${a.sale.breakEvenUnits}/${a.program.units} u.)` : '—'}</dd></div>
        <div><dt>Rendement locatif brut / net</dt><dd>${num.format(a.rental.grossYieldPct)} % / ${num.format(a.rental.netYieldPct)} %${a.rental.paybackYears != null ? ` · retour ${num.format(a.rental.paybackYears)} ans` : ''}</dd></div>
      </dl>
      <p class="ed-note">${escape(a.disclaimer)}</p>`;
  }

  function apply() {
    const next = read();
    if (JSON.stringify(next) !== JSON.stringify(current()) || !E.S.p.estimate) {
      E.commit();
      E.S.p.estimate = next;
      E.refreshPanel();
    }
    fill(next);
    render();
  }

  function downloadCSV() {
    const name = E.S.p.meta?.name || 'Projet';
    const csv = C.bordereauCSV(C.estimate(project(), E.S.p.estimate), name);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = `${(E.S.p.meta?.slug || 'projet').replace(/[^a-z0-9-]/gi, '-')}-bordereau-achats.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    E.toast('Bordereau d’achats téléchargé (CSV)');
  }

  async function downloadDevisPdf() {
    const lib = (typeof window !== 'undefined' && window.DevisPdf) || null;
    if (!lib || typeof lib.exportPDF !== 'function') { E.toast('Module Devis PDF indisponible.', true); return; }
    const snap = { ...project(), meta: E.S.p.meta || {}, estimate: E.S.p.estimate };
    const result = C.estimate(snap, E.S.p.estimate);
    let cabinet = null;
    try { cabinet = await fetch('api/cabinet/profile', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)); } catch { /* profil facultatif */ }
    try {
      const out = await lib.exportPDF(snap, result, { cabinet });
      E.toast(`Devis estimatif PDF téléchargé (${out.pages} page${out.pages > 1 ? 's' : ''})`);
    } catch (err) {
      E.toast(err.message || 'Export du devis PDF impossible.', true);
    }
  }

  async function downloadXLSX() {
    if (typeof XlsxExport === 'undefined') { E.toast('Module Excel indisponible.', true); return; }
    const snap = { ...project(), meta: E.S.p.meta || {}, estimate: E.S.p.estimate };
    const result = C.estimate(snap, E.S.p.estimate);
    await XlsxExport.downloadXlsx(snap, result, { slug: E.S.p.meta?.slug || 'projet' });
    E.toast('Métrés et BQE téléchargés (Excel .xlsx avec formules)');
  }

  async function downloadPromoterPdf() {
    if (typeof PromoterAnalysis === 'undefined') { E.toast('Module Bilan Promoteur indisponible.', true); return; }
    const snap = { ...project(), meta: E.S.p.meta || {}, estimate: E.S.p.estimate };
    const result = C.estimate(snap, E.S.p.estimate);
    if (!result.reference || result.reference <= 0) { E.toast('Tracez d’abord des pièces pour exporter le bilan promoteur.', true); return; }
    let cabinet = null;
    try { cabinet = await fetch('api/cabinet/profile', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)); } catch { /* profil facultatif */ }
    try {
      const analysis = PromoterAnalysis.analyze(snap, { estimate: result, promoter: readPromoterSettings() });
      const out = await PromoterAnalysis.exportPDF(snap, analysis, { cabinet });
      E.toast(`Bilan promoteur PDF téléchargé (${out.filename})`);
    } catch (err) {
      E.toast(err.message || 'Export du bilan promoteur impossible.', true);
    }
  }

  formEl.addEventListener('change', apply);
  formEl.addEventListener('submit', event => event.preventDefault());
  if ($('est-promoter-form')) {
    $('est-promoter-form').addEventListener('input', () => renderPromoter());
    $('est-promoter-form').addEventListener('change', () => renderPromoter());
  }
  $('est-reset').onclick = () => { E.commit(); E.S.p.estimate = C.projectSettings(project(), {}); E.refreshPanel(); fill(current()); render(); E.toast('Valeurs par défaut rétablies'); };
  $('est-csv').onclick = downloadCSV;
  if ($('est-xlsx')) $('est-xlsx').onclick = () => { void downloadXLSX(); };
  if ($('est-devis-pdf')) $('est-devis-pdf').onclick = () => { void downloadDevisPdf(); };
  if ($('est-promoter-pdf')) $('est-promoter-pdf').onclick = () => { void downloadPromoterPdf(); };
  $('est-close').onclick = () => dialog.close();
  if ($('merc-save')) $('merc-save').onclick = () => { void saveCabinetMercuriale(false); };
  if ($('merc-reset')) $('merc-reset').onclick = () => { void saveCabinetMercuriale(true); };
  void loadCabinetMercuriale();
  $('btn-estimate').onclick = () => { fillMercuriale(); fill(current()); render(); dialog.showModal(); };
})();
