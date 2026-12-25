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
  const options = (select, entries) => select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));

  options($('est-profile'), Object.entries(C.PROFILES).map(([id, p]) => [id, p.label]));
  options($('est-tileFormat'), Object.entries(C.TILES).map(([id, t]) => [id, `${t.label} — ${fmt(t.price)}/m²`]));
  options($('est-roofType'), Object.entries(C.ROOFS).map(([id, r]) => [id, `${r.label} — ${fmt(r.price)}/m²`]));
  options($('est-landZone'), Object.entries(C.LAND).map(([id, z]) => [id, `${z.label} (${num.format(z.low)} à ${num.format(z.high)} FCFA/m²)`]));

  // Tous les niveaux, pas seulement celui affiché dans l'éditeur.
  // Tout ce que le métré lit : sans les trémies, meubles et colonnes, l'éditeur ne compterait pas les mêmes postes que la visite.
  const project = () => ({ config: E.S.p.config, site: E.S.p.site, facade: E.S.p.facade, lights: E.S.p.lights,
    ...Object.fromEntries(['walls', 'rooms', 'canopies', 'columns', 'stairwells', 'furniture'].map(key => [key, E.allLevelItems(key)])) });
  const current = () => C.projectSettings(project(), E.S.p.estimate);

  // Tarifs du cabinet : lus une fois à l'ouverture de l'éditeur, puis après chaque enregistrement.
  async function loadCabinetMercuriale() {
    try {
      const r = await fetch('api/cabinet/mercuriale', { cache: 'no-store' });
      if (!r.ok) return;
      C.setCabinetMercuriale(await r.json());
      if (dialog.open) { fill(current()); render(); }
    } catch { /* mode hors ligne */ }
  }
  /** Un prix égal au tarif courant n'est pas figé dans le projet : il suit la liste du cabinet. */
  const store = settings => { E.S.p.estimate = C.storedSettings(project(), settings); };

  function standingLabel(profile, standing) {
    if (standing.low) return `${standing.label} — ${num.format(standing.low)} à ${num.format(standing.high)} FCFA/m²`;
    if (standing.factor) return `${standing.label} — ${num.format(profile.base * standing.factor)} FCFA/m² HT (Douala)`;
    return `${standing.label} — ${fmt(standing.perM2)}/m²`;
  }

  function fill(s) {
    const profile = C.PROFILES[s.profile];
    // L'ancien identifiant « Buea / Kribi » n'apparaît que pour un projet qui l'utilise déjà.
    options($('est-city'), Object.entries(C.CITIES).filter(([id, c]) => !c.legacy || id === s.city).map(([id, c]) => [id, c.label]));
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

  /** Élément DOM : h('td', { class: 'x' }, 'texte', enfant). Le texte n'est jamais interprété comme du HTML. */
  function h(tag, attributes, ...children) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes || {})) if (value !== false && value != null) element.setAttribute(name, value);
    element.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
    return element;
  }
  const note = (...children) => h('p', { class: 'ed-note' }, ...children);
  const warn = text => h('p', { class: 'ed-note warn' }, text);
  const pair = (term, ...value) => h('div', null, h('dt', null, term), h('dd', null, ...value));
  const amounts = (low, high) => [h('td', null, fmt(low)), h('td', null, fmt(high))];
  const amountRow = (label, low, high) => h('tr', null, h('th', { scope: 'row' }, label), amounts(low, high));
  const eurRow = (low, high) => h('tr', null, h('th', { scope: 'row' }, h('small', null, `Équivalent EUR (parité fixe ${PARITY})`)),
    h('td', null, h('small', null, C.formatEUR(low))), h('td', null, h('small', null, C.formatEUR(high))));
  const table = (headings, body, foot) => h('table', { class: 'ed-est-table' },
    headings && h('thead', null, h('tr', null, headings.map(label => h('th', { scope: 'col' }, label)))),
    h('tbody', null, body), foot && h('tfoot', null, foot));
  const PARITY = String(C.EUR_PARITY_XAF).replace('.', ',');
  const signed = value => `${value > 0 ? '+' : value < 0 ? '−' : ''}${fmt(Math.abs(value))}`;
  const signedPct = value => `${value > 0 ? '+' : value < 0 ? '−' : ''}${num.format(Math.abs(value))} %`;

  const bare = (value, format = fmt) => format(value).replace(/\s*FCFA$/, ''); // l'unité est dans l'en-tête

  // Une seule annonce par recalcul, une fois la saisie posée : les tableaux et les chiffres animés restent muets.
  let announceTimer = 0;
  function announce(text) {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => { const live = $('est-live'); if (live) live.textContent = text; }, 500);
  }

  let kpis = null;
  function renderSummary(e) {
    const strip = $('est-summary-strip');
    if (!strip) return;
    if (!e.reference || e.reference <= 0) {
      kpis = null;
      strip.replaceChildren(h('div', { class: 'ed-est-kpi' }, h('span', null, 'Enveloppe indicative'), h('strong', null, 'Tracez au moins une pièce pour calculer')));
      announce('Tracez au moins une pièce pour calculer l’enveloppe.');
      return;
    }
    if (!kpis || !strip.contains(kpis.low)) {
      const value = () => h('b', { class: 'ed-est-count' });
      kpis = { reference: value(), habitable: value(), low: value(), high: value(), eurLow: value(), eurHigh: value() };
      const kpi = (label, ...parts) => h('div', { class: 'ed-est-kpi' }, h('span', null, label), h('strong', null, ...parts));
      strip.replaceChildren(
        kpi('Surface de référence', kpis.reference, ' m² (', kpis.habitable, ' m² hab.)'),
        kpi('Travaux estimés (FCFA)', kpis.low, ' à ', kpis.high),
        kpi('Équivalent EUR (fixe)', kpis.eurLow, ' à ', kpis.eurHigh));
    }
    const area = v => num.format(v);
    for (const [key, value, format] of [['reference', e.reference, area], ['habitable', e.quantities.habitable, area],
      ['low', e.total.low, fmt], ['high', e.total.high, fmt], ['eurLow', e.total.low, C.formatEUR], ['eurHigh', e.total.high, C.formatEUR]]) {
      if (window.Motion?.count) Motion.count(kpis[key], value, format); else kpis[key].textContent = format(value);
    }
    const check = C.crossCheck(e);
    announce(`${check.alert ? `Attention : ${crossCheckText(check).title}. ` : ''}Enveloppe travaux : ${fmt(e.total.low)} à ${fmt(e.total.high)}, soit ${C.formatEUR(e.total.low)} à ${C.formatEUR(e.total.high)}.`);
  }

  /** Phrases de la comparaison entre le total poste par poste et le prix au m² (CostEstimate.crossCheck). */
  function crossCheckText(check) {
    const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
    const figures = `Poste par poste : ${fmt(check.total)}. Au m² : ${fmt(check.low)} à ${fmt(check.high)}, hors imprévus et permis.`;
    const missing = `${plural(check.missingCount, 'poste')} sans prix validé`;
    const labour = check.withoutLabour ? ` La main-d’œuvre n’est pas indiquée comme comprise dans ${plural(check.withoutLabour, 'prix')}.`.replace('prixs', 'prix') : '';
    const largest = `Vérifiez d’abord les plus gros montants : ${check.largest.map(item => `${item.label} (${fmt(item.cost)})`).join(' ; ')}.`;
    switch (check.state) {
      case 'haut': return { title: 'Le total poste par poste dépasse le prix au m²', figures,
        advice: `Un prix est peut-être faux, ou le prix au m² trop bas pour cette maison. ${largest}${check.missingCount ? ` Il reste pourtant ${missing}.` : ''}` };
      case 'bas': return { title: 'Le total poste par poste est trop bas', figures,
        advice: `Un poste ou la main-d’œuvre manque sûrement.${labour} Installation de chantier, fouilles et armatures des dalles ne sont pas comptées.` };
      case 'serre': return { title: 'Le prix au m² risque d’être dépassé', figures,
        advice: `Le total poste par poste atteint déjà la fourchette au m², alors qu’il reste ${missing}. ${largest}` };
      case 'proche': return { title: 'Les deux calculs concordent', figures, advice: `Le total poste par poste est dans la fourchette au m².${labour}` };
      case 'incomplet': return { title: 'Comparaison à compléter', figures, advice: `Il reste ${missing} : l’écart est normal pour l’instant.` };
      default: return { title: 'Comparaison impossible', figures: '', advice: 'Aucun poste n’a encore de prix.' };
    }
  }
  const crossCheckBox = check => {
    const text = crossCheckText(check);
    return h('div', { class: 'ed-est-check', 'data-state': check.alert ? 'alert' : check.state }, h('strong', null, text.title), h('p', null, [text.figures, text.advice].filter(Boolean).join(' ')));
  };
  /** L'alerte reste visible dans tous les onglets ; sans anomalie, le résultat n'apparaît qu'au bordereau. */
  function renderCrossCheck(e) {
    const host = $('est-check'), check = e.reference > 0 ? C.crossCheck(e) : null;
    host.hidden = !check?.alert;
    host.replaceChildren(...(check?.alert ? [crossCheckBox(check)] : []));
  }

  /** Contrôle avant métré : les défauts du plan qui faussent les quantités, avec leur place sur le plan. */
  const precheck = () => { try { return window.PlanGraph?.precheck(E.toProjectJson()) || null; } catch { return null; } };
  function renderPrecheck() {
    const host = $('est-precheck'), check = precheck();
    host.hidden = !check;
    if (!check) return host.replaceChildren();
    const count = check.points.length;
    if (!count) return host.replaceChildren(h('div', { class: 'ed-est-check', 'data-state': 'proche' }, h('strong', null, 'Contrôle avant métré : aucun défaut trouvé'),
      h('p', null, `${check.murs} murs et ${check.pieces} pièces vérifiés : murs en double, ouvertures, chevauchements et accès.`)));
    const item = point => {
      const see = Number.isFinite(point.x) && h('button', { type: 'button', class: 'ed-archicad-see', 'aria-label': `Voir sur le plan : ${point.texte}` }, 'Voir');
      if (see) see.onclick = () => { dialog.close(); E.switchLevel(point.level); E.focusWorldPoint(point.x, point.z); };
      return h('li', null, `${point.texte} ${point.compte} `, see);
    };
    host.replaceChildren(h('details', { class: 'ed-est-check', 'data-state': 'alert', ...(count < 3 && { open: '' }) },
      h('summary', null, h('strong', null, `Contrôle avant métré : ${count} point${count > 1 ? 's' : ''} à revoir`), count < 3 ? null : ' Ouvrir la liste'),
      h('ul', null, check.points.map(item)), h('p', null, 'Corrigez le plan, puis rouvrez l’estimation : les quantités suivront.')));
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

    if (settings?.perM2 == null) {
      appendTextElement(host, 'h4', 'Comparer Éco, Standard et Premium');
      host.append(table(['Gamme', 'Médiane (FCFA)', 'Écart au Standard'], support.compareTiers(plan, settings).map(tier => tier.available
        ? h('tr', { class: tier.selected && 'is-current' },
          h('th', { scope: 'row' }, tier.label, h('small', null, ` ${tier.standingLabel}${tier.selected ? ' · choix actuel' : ''}`)),
          h('td', null, bare(tier.total.mid)),
          h('td', null, tier.id === 'standard' ? 'Référence' : [bare(tier.delta, signed), h('small', { class: 'ed-est-sub' }, signedPct(tier.deltaPct))]))
        : h('tr', null, h('th', { scope: 'row' }, tier.label), h('td', { colspan: 2 }, tier.reason)))));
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
    renderSummary(e);
    renderCrossCheck(e);
    renderDecisionSupport(plan, settings);

    const worksHost = $('est-result'), phasesHost = $('est-phases-result');
    if (q.habitable + q.annexes <= 0) {
      worksHost.replaceChildren(warn('Tracez d’abord des pièces : la surface de référence est nulle.'));
      phasesHost?.replaceChildren(warn('Tracez d’abord des pièces pour afficher le phasage et le bordereau d’achats.'));
      renderPromoter(e);
      return;
    }

    worksHost.replaceChildren(...[
      h('h4', null, 'Métré du plan'),
      h('dl', { class: 'ed-est-quantities' },
        pair('Surface habitable', m2(q.habitable)),
        pair('Annexes (porche, terrasse…)', m2(q.annexes)),
        pair('Surface de référence', m2(e.reference)),
        pair('Murs extérieurs / cloisons', `${num.format(q.extLength)} m / ${num.format(q.intLength)} m`),
        pair('Maçonnerie nette', m2(q.extArea + q.intArea)),
        pair('Ouvertures', `${q.doors} portes · ${q.windows + q.bays} fenêtres et baies`)),
      h('h4', null, `Estimation des travaux (${fmt(e.rate.low)} à ${fmt(e.rate.high)}/m²)`),
      note(e.rate.label),
      table(['Poste', 'Bas', 'Haut'], e.lots.map(lot => amountRow(lot.label, lot.low, lot.high)),
        [amountRow('Enveloppe travaux', e.total.low, e.total.high), eurRow(e.total.low, e.total.high)]),
      ...(e.overall ? [h('h4', null, 'Budget global'), table(null, e.annexes.map(a => amountRow(a.label, a.low, a.high)),
        [amountRow('Budget global du projet', e.overall.low, e.overall.high), eurRow(e.overall.low, e.overall.high)])] : []),
      note(e.excluded)
    ]);

    if (phasesHost) {
      phasesHost.replaceChildren(
        h('h4', null, 'Phasage chantier par tranches (hors imprévus et permis)'),
        table(['Étape et jalon', 'Bas', 'Haut'], (e.phases || []).map(p =>
          amountRow(h('span', null, `${p.step}. ${p.label} `, h('small', null, `(${num.format(p.sharePct)} % — ${p.milestone})`)), p.low, p.high))),
        ...renderCashflow(e),
        h('h4', null, 'Bordereau quantitatif'),
        ...[...new Set(e.materials.map(item => item.lot))].flatMap(lot => [h('h5', { class: 'ed-est-lot' }, lot),
          h('ul', { class: 'ed-est-materials' }, e.materials.filter(item => item.lot === lot).map(item => h('li', { title: item.rule },
            h('span', null, `${item.label} : `, h('strong', { class: 'tabular' }, `${num.format(item.quantity)} ${item.unit}`),
              ...(C.isPriced(item) ? [' × ', h('span', { class: 'tabular' }, `${num.format(item.unitPrice)} FCFA`), ' ', h('small', null, `(${item.source})`)] : [])),
            C.isPriced(item) ? h('strong', { class: 'tabular' }, fmt(item.cost)) : h('em', null, 'prix à compléter'))))]),
        h('dl', { class: 'ed-est-quantities' },
          pair('Total des postes chiffrés', fmt(e.coverage.total)),
          pair('Postes sans prix, exclus du total', String(e.coverage.missingCount)),
          pair('Écart avec l’enveloppe (valeur centrale)', fmt(e.coverage.gap.mid))),
        h('h4', null, 'Contrôle : poste par poste ou au m² ?'),
        crossCheckBox(C.crossCheck(e)),
        ...renderConfidence(e),
        note('Le bordereau est déjà compris dans l’enveloppe travaux : il ne s’ajoute pas au total. L’enveloppe est un prix au m² calculé à part ; l’écart recouvre les postes sans prix, la main-d’œuvre, les imprévus et le permis.'),
        note('Sources : ', C.SOURCES.flatMap((s, i) => [i ? ' · ' : null,
          s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.label) : s.label])));
    }

    renderPromoter(e);
    window.Motion?.pop(worksHost.querySelectorAll('tfoot td')); // l'enveloppe recalculée apparaît
  }

  /** Origine des prix : ce qui est tracé et ce qui reste à confirmer. */
  function renderConfidence(e) {
    const support = window.EstimateDecisionSupport;
    if (!support?.confidence) return [];
    const parts = support.confidence(e).filter(part => part.count);
    return [h('h4', null, 'Indice de confiance des prix'),
      h('dl', { class: 'ed-est-quantities' }, parts.map(part => pair(part.label, `${num.format(part.sharePct)} %`,
        h('small', { class: 'ed-est-sub' }, `${part.count} poste${part.count > 1 ? 's' : ''} · ${fmt(part.cost)}`)))),
      note('Part du montant du bordereau selon l’origine du prix. L’indice mesure la traçabilité, pas l’exactitude : une hypothèse reste à confirmer auprès d’un fournisseur.')];
  }

  const SVG = 'http://www.w3.org/2000/svg';
  const svg = (tag, attributes, text) => {
    const element = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const millions = value => num.format(value / 1e6);
  let chartObserver = null;

  /** Courbe en S de trésorerie : dépense cumulée médiane, fourchette bas-haut en fond, tableau équivalent. */
  function renderCashflow(e) {
    const support = window.EstimateDecisionSupport;
    if (!support?.cashflow) return [];
    const flow = support.cashflow(e, { months: parseFloat($('est-duration')?.value) });
    const readout = h('p', { class: 'ed-est-readout tabular' });
    const chart = svg('svg', { class: 'ed-est-chart', role: 'img', tabindex: '0',
      'aria-label': `Courbe de trésorerie sur ${flow.months} mois, de ${fmt(flow.points[0].mid)} à ${fmt(e.total.mid)}. Flèches gauche et droite pour lire chaque mois ; tableau ci-dessous.` });
    const show = index => {
      const p = flow.points[index];
      readout.replaceChildren(h('strong', null, `${fmt(p.mid)} engagés`), ` à la fin du mois ${p.month} · ${num.format(e.total.mid > 0 ? p.mid / e.total.mid * 100 : 0)} % · fourchette ${fmt(p.low)} à ${fmt(p.high)}`);
    };
    let active = flow.peak.month, place = () => {};
    const select = index => { active = Math.max(0, Math.min(flow.months, index)); show(active); place(active); };

    function draw() {
      const width = Math.max(260, Math.round(chart.getBoundingClientRect().width)), height = 220;
      const box = { left: 44, right: 14, top: 14, bottom: 30 };
      const top = Math.max(1, e.total.high);
      const unit = 10 ** Math.floor(Math.log10(top / 4));
      const tick = [1, 2, 5, 10].map(k => k * unit).find(k => top / k <= 5);
      const x = m => box.left + m / flow.months * (width - box.left - box.right);
      const y = v => height - box.bottom - v / top * (height - box.top - box.bottom);
      const path = (key, points) => points.map(p => `${x(p.month).toFixed(1)},${y(p[key]).toFixed(1)}`).join('L');
      chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
      const nodes = [];
      for (let v = 0; v <= top; v += tick) nodes.push(svg('line', { class: 'grid', x1: box.left, x2: width - box.right, y1: y(v), y2: y(v) }),
        svg('text', { x: box.left - 6, y: y(v) + 4, 'text-anchor': 'end' }, millions(v)));
      const every = Math.ceil(flow.months / Math.max(2, Math.floor((width - box.left) / 46)));
      for (let m = 0; m <= flow.months; m += every) nodes.push(svg('text', { x: x(m), y: height - 10, 'text-anchor': 'middle' }, m ? `M${m}` : 'Début'));
      nodes.push(svg('path', { class: 'band', d: `M${path('low', flow.points)}L${path('high', [...flow.points].reverse())}Z` }),
        svg('path', { class: 'curve', d: `M${path('mid', flow.points)}` }));
      const hair = svg('line', { class: 'hair', y1: box.top, y2: height - box.bottom }), dot = svg('circle', { class: 'dot', r: 5 });
      chart.replaceChildren(...nodes, hair, dot);
      place = index => {
        const p = flow.points[index];
        hair.setAttribute('x1', x(index)); hair.setAttribute('x2', x(index));
        dot.setAttribute('cx', x(index)); dot.setAttribute('cy', y(p.mid));
      };
      chart.onpointermove = chart.onpointerdown = event => {
        const rect = chart.getBoundingClientRect();
        select(Math.round(((event.clientX - rect.left) * width / rect.width - box.left) / (width - box.left - box.right) * flow.months));
      };
      place(active);
    }
    chart.onkeydown = event => {
      const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!move) return;
      event.preventDefault();
      select(active + move);
      announce(readout.textContent);
    };
    // Le panneau est masqué au calcul : on trace à la largeur réelle dès qu'il s'affiche, puis à chaque redimensionnement.
    chartObserver?.disconnect();
    chartObserver = new ResizeObserver(entries => { if (entries[0].contentRect.width > 0) draw(); });
    chartObserver.observe(chart);
    show(active);

    return [h('h4', null, 'Trésorerie de chantier (dépense cumulée, millions de FCFA)'), readout, chart,
      note(`Trait : médiane ; fond : fourchette basse à haute. Mois le plus lourd : M${flow.peak.month}, environ ${fmt(flow.peak.spend)}. ${flow.automatic
        ? `Durée indicative tirée de la surface (${flow.range[0]} à ${flow.range[1]} mois)` : 'Durée saisie'} ; enchaînement des tranches supposé, à caler sur le planning de l’entreprise. Permis au démarrage, imprévus répartis.`),
      h('details', { class: 'ed-est-details' }, h('summary', null, 'Voir le tableau mois par mois'),
        table(['Mois', 'Dépense du mois', 'Cumul médian'], flow.points.map(p => h('tr', null, h('th', { scope: 'row' }, p.month ? `Mois ${p.month}` : 'Démarrage'), h('td', null, fmt(p.spend)), h('td', null, fmt(p.mid))))))];
  }

  const tabButtons = Array.from(dialog.querySelectorAll('[data-est-tab]'));
  const tabPanels = {
    works: $('est-panel-works'),
    phases: $('est-panel-phases'),
    prices: $('est-panel-prices'),
    promoter: $('est-panel-promoter')
  };

  // Filet unique qui glisse sous l'onglet actif (position et largeur lues dans le DOM, animées en CSS).
  const tabList = dialog.querySelector('.ed-est-tabs');
  function moveTabIndicator() {
    const tab = tabButtons.find(btn => btn.getAttribute('aria-selected') === 'true');
    if (!tab?.offsetWidth) return;
    tabList.style.setProperty('--tab-x', `${tab.offsetLeft}px`);
    tabList.style.setProperty('--tab-w', tab.offsetWidth / 100);
    tabList.classList.add('has-indicator');
  }
  new ResizeObserver(moveTabIndicator).observe(tabList);

  function setEstTab(name) {
    const target = tabPanels[name] ? name : 'works';
    if (target === 'prices') renderPrices();
    tabButtons.forEach((btn) => {
      const active = btn.dataset.estTab === target;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
    Object.entries(tabPanels).forEach(([key, panel]) => {
      if (panel) panel.hidden = key !== target;
    });
    moveTabIndicator();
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
      out.replaceChildren(note('Tracez des pièces pour simuler la rentabilité du programme.'));
      return;
    }
    const snap = { ...project(), estimate: E.S.p.estimate }, input = { estimate: e, promoter: readPromoterSettings() };
    const a = PromoterAnalysis.analyze(snap, input);
    const withEur = value => [`${fmt(value)} `, h('small', null, `(${C.formatEUR(value)})`)];
    out.replaceChildren(
      h('dl', { class: 'ed-est-quantities' },
        pair(`Surface vendable totale (${a.program.units} u.)`, `${num.format(a.program.totalSellableArea)} m²`),
        pair('Prix de revient médian', ...withEur(a.costs.totalMid)),
        pair('Chiffre d’affaires VEFA', ...withEur(a.sale.revenue)),
        pair('Marge nette médiane', `${fmt(a.sale.marginMid)} (${num.format(a.sale.marginRateMid)} %)`),
        pair('Point mort pré-vente', a.sale.breakEvenPct != null ? `${num.format(a.sale.breakEvenPct)} % (${a.sale.breakEvenUnits}/${a.program.units} u.)` : '—'),
        pair('Rendement locatif brut / net', `${num.format(a.rental.grossYieldPct)} % / ${num.format(a.rental.netYieldPct)} %${a.rental.paybackYears != null ? ` · retour ${num.format(a.rental.paybackYears)} ans` : ''}`)),
      ...renderSensitivity(PromoterAnalysis.sensitivity(snap, input)),
      note(a.disclaimer));
  }

  /** Effet de ±10 % sur la marge et le rendement, du plus fort au plus faible. */
  function renderSensitivity(s) {
    const points = value => `${value > 0 ? '+' : value < 0 ? '−' : ''}${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Math.abs(value))} pt`;
    const cell = r => h('td', null, signed(r.deltaMargin), h('small', { class: 'ed-est-sub' }, `rendement ${points(r.deltaYield)}`));
    const pct = Math.round(s.step * 100);
    return [h('h4', null, `Sensibilité à ±${pct} % : marge et rendement net`),
      table(['Hypothèse', `−${pct} %`, `+${pct} %`], s.factors.map(f => h('tr', null,
        h('th', { scope: 'row' }, f.label, f.note && h('small', { class: 'ed-est-sub' }, f.note)), cell(f.down), cell(f.up)))),
      note(`Une seule hypothèse varie à la fois. Marge médiane de départ : ${fmt(s.base.margin)}.${s.skipped.length ? ` Non testé : ${s.skipped.map(x => `${x.label.toLowerCase()} (${x.reason})`).join(', ')}.` : ''}`)];
  }

  // --- Prix du cabinet (js/cabinetPrices.js) ---------------------------------------------------
  // Saisies non enregistrées, par poste : elles restent en mémoire si l'on change d'onglet ou ferme la fenêtre.
  const drafts = new Map();
  const P = CabinetPrices;
  const STATES = { none: 'Sans prix', 'a-valider': 'À valider', valide: 'Validé' };
  const priceRows = () => P.rows(C.estimate(project(), E.S.p.estimate), C.getCabinetMercuriale())
    .map(row => (drafts.has(row.id) ? { ...row, item: drafts.get(row.id) } : row));

  function updatePriceCount() {
    const n = P.count(priceRows());
    $('price-count').textContent = `${n.valide} validé${n.valide > 1 ? 's' : ''} · ${n['a-valider']} à valider · ${n.none} sans prix${drafts.size ? ` — ${drafts.size} modification${drafts.size > 1 ? 's' : ''} non enregistrée${drafts.size > 1 ? 's' : ''}` : ''}`;
    $('price-save').disabled = !drafts.size;
  }

  function priceRow(row) {
    const saved = row.item || { price: null, status: 'a-valider', source: '', date: '', city: current().city, labour: '' };
    const field = (name, label, control) => { control.dataset.priceField = name; control.id = `price-${name}-${row.id}`; return h('div', { class: 'ed-price-field' }, h('label', { for: control.id }, label), control); };
    const select = (value, entries) => { const el = h('select'); options(el, entries); el.value = value; return el; };
    const price = h('input', { type: 'number', min: 1, step: 'any', inputmode: 'numeric', placeholder: row.reference ? `repère ${num.format(row.reference)}` : 'à compléter' });
    const source = h('input', { type: 'text', maxlength: 120, placeholder: 'Fournisseur, devis, facture…' }), date = h('input', { type: 'date' });
    price.value = saved.price ?? ''; source.value = saved.source; date.value = saved.date;
    const status = select(saved.status, [['a-valider', STATES['a-valider']], ['valide', STATES.valide]]);
    const cities = Object.entries(C.CITIES).filter(([id, c]) => !c.legacy || id === saved.city).map(([id, c]) => [id, c.label]);
    const badge = h('span', { class: 'ed-price-state' });
    const error = h('p', { class: 'ed-note warn', id: `price-error-${row.id}`, hidden: '' });
    const details = h('details', { class: 'ed-price-details' }, h('summary', null, 'Source, date et ville'),
      h('div', { class: 'ed-price-fields' }, field('source', 'Source', source), field('date', 'Date du prix', date),
        field('city', 'Ville', select(saved.city, [['', 'Non précisée'], ...cities])),
        field('labour', 'Main-d’œuvre', select(saved.labour, [['', 'Non précisée'], ['sans', 'Non comprise'], ['comprise', 'Comprise']]))));
    const element = h('div', { class: 'ed-price-row', role: 'group', 'aria-label': row.label },
      h('div', { class: 'ed-price-name', title: row.rule }, h('strong', null, row.label), badge,
        h('small', null, row.quantity ? `${num.format(row.quantity)} ${row.unit} dans ce projet` : 'Pas utilisé dans ce projet')),
      field('price', `Prix (FCFA / ${row.unit === 'u' ? 'pièce' : row.unit})`, price), field('status', 'Statut', status), details, error);
    element.dataset.priceId = row.id;
    const paint = item => { const state = P.stateOf({ item }); badge.textContent = state === 'none' && row.reference ? 'Repère public utilisé' : STATES[state]; badge.dataset.state = state; };
    paint(row.item);
    element.addEventListener('input', () => {
      const item = { unit: row.unit, label: row.label };
      element.querySelectorAll('[data-price-field]').forEach(input => { item[input.dataset.priceField] = input.value; });
      item.price = item.price.trim() === '' ? null : Math.round(Number(item.price));
      drafts.set(row.id, item);
      const problem = item.price !== null && P.problem(item);
      // Valider sans source ouvre les champs qui manquent, sans déplacer le curseur.
      if (problem && item.status === 'valide' && item.price > 0) details.open = true;
      showPriceProblem(element, problem);
      paint(item);
      updatePriceCount();
    });
    return element;
  }
  function showPriceProblem(element, problem) {
    const error = element.querySelector('.warn');
    error.hidden = !problem;
    error.textContent = problem || '';
    for (const input of element.querySelectorAll('[data-price-field]')) {
      const wrong = problem && input.dataset.priceField === (/source/.test(problem) ? 'source' : /date/.test(problem) ? 'date' : 'price');
      if (wrong) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', error.id); }
      else { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); }
    }
  }

  function renderPrices() {
    const wanted = $('price-filter').value, list = priceRows().filter(row => wanted === 'all' || P.stateOf(row) === wanted);
    $('price-list').replaceChildren(...(list.length ? [...new Set(list.map(row => row.group))].flatMap(group =>
      [h('h4', null, group), ...list.filter(row => row.group === group).map(priceRow)]) : [note('Aucun poste dans cette catégorie.')]));
    updatePriceCount();
  }

  /** Remplit les seuls postes vides ; rien n'entre dans un calcul avant validation. */
  function suggestPrices() {
    let added = 0;
    for (const row of priceRows()) {
      const item = P.stateOf(row) === 'none' && P.suggestion(row.id, row.unit);
      if (item) { drafts.set(row.id, { ...item, label: row.label }); added++; }
    }
    renderPrices();
    $('price-status').textContent = added
      ? `${added} prix proposés « à valider » : ce sont des estimations non vérifiées, hors main-d’œuvre. Contrôlez-les, puis enregistrez.`
      : 'Aucune proposition pour les postes restés sans prix.';
  }

  async function savePrices() {
    const status = $('price-status'), items = {};
    for (const row of priceRows()) {
      if (!row.item || row.item.price === null) continue; // case vidée : le prix est retiré
      const problem = drafts.has(row.id) && P.problem(row.item);
      if (problem) {
        $('price-filter').value = 'all';
        renderPrices();
        const element = [...$('price-list').children].find(el => el.dataset.priceId === row.id);
        element.querySelector('details').open = true;
        showPriceProblem(element, problem);
        element.querySelector('[aria-invalid]').focus();
        status.textContent = `Rien n’est enregistré. ${row.label} : ${problem}`;
        return;
      }
      // Ancien tarif sans fiche : il reste un tarif, sans provenance inventée.
      if (row.item.status === 'valide' && !row.item.source) continue;
      items[row.id] = { ...row.item, label: row.label };
    }
    // Les anciens tarifs non modifiés sont renvoyés tels quels ; les fiches complètent ou remplacent les autres.
    const prices = Object.fromEntries(Object.entries(C.getCabinetMercuriale().prices).filter(([id]) => !drafts.has(id)));
    const button = $('price-save');
    button.disabled = true;
    try {
      const { city } = C.getCabinetMercuriale();
      const r = await fetch('api/cabinet/mercuriale', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(city ? { city } : {}), prices, items }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Enregistrement impossible.');
      if (!data.items) throw new Error('Le serveur est une ancienne version : redémarrez ArchiCam Studio, puis enregistrez à nouveau.');
      C.setCabinetMercuriale(data);
      drafts.clear();
      fill(current());
      render();
      renderPrices();
      status.textContent = 'Prix enregistrés pour tous les projets du cabinet.';
      E.toast('Prix du cabinet enregistrés');
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  }

  // --- Pont avec le calculateur public ---------------------------------------------------------
  function importPublicLink() {
    const status = $('est-link-status'), input = $('est-link');
    let parsed;
    try { parsed = CalculatorBridge.parseLink(input.value); }
    catch (error) { input.setAttribute('aria-invalid', 'true'); Motion.error(status, error.message, input); input.focus(); return; }
    input.removeAttribute('aria-invalid');
    E.commit();
    store({ ...current(), ...parsed.settings });
    E.refreshPanel();
    fill(current());
    render();
    const q = C.quantities(project());
    Motion.success(status, `Réglages repris. Prospect : ${num.format(parsed.surfaces.habitable)} m² habitables et ${num.format(parsed.surfaces.annexes)} m² d’annexes ; plan : ${num.format(q.habitable)} et ${num.format(q.annexes)} m². ${parsed.warnings.join(' ')}`.trim());
  }
  async function copyPublicLink() {
    // Le calculateur public ne chiffre pas le sous-sol : seules les surfaces hors sol partent dans le lien.
    const p = project(), above = item => (Number(item?.level) || 0) >= 0;
    const rooms = Array.isArray(p.rooms) ? p.rooms : [], walls = Array.isArray(p.walls) ? p.walls : [];
    const q = C.quantities({ ...p, rooms: rooms.filter(above), walls: walls.filter(above) });
    const link = CalculatorBridge.buildLink(current(), { habitable: q.habitable, annexes: q.annexes, levels: q.levels, basement: !rooms.every(above) });
    try { await navigator.clipboard.writeText(link); Motion.success($('est-link-status'), 'Lien du calculateur public copié. Il contient les surfaces et les options de cette estimation.'); }
    catch { $('est-link').value = link; $('est-link').select(); Motion.swap($('est-link-status'), 'Copie automatique indisponible : le lien est sélectionné, copiez-le.'); }
  }

  function apply() {
    const next = read();
    if (JSON.stringify(next) !== JSON.stringify(current()) || !E.S.p.estimate) {
      E.commit();
      store(next);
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

  async function downloadEstimatePdf(method, label) {
    const lib = (typeof window !== 'undefined' && window.DevisPdf) || null;
    if (!lib || typeof lib[method] !== 'function') { E.toast(`${label} : module PDF indisponible.`, true); return; }
    const snap = { ...project(), meta: E.S.p.meta || {}, estimate: E.S.p.estimate };
    const result = C.estimate(snap, E.S.p.estimate);
    let cabinet = null;
    try { cabinet = await fetch('api/cabinet/profile', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)); } catch { /* profil facultatif */ }
    try {
      const out = await lib[method](snap, result, { cabinet });
      E.toast(`${label} téléchargé (${out.pages} page${out.pages > 1 ? 's' : ''})`);
    } catch (err) {
      E.toast(err.message || `${label} : export impossible.`, true);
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
  $('est-reset').onclick = () => { E.commit(); store(C.projectSettings(project(), {})); E.refreshPanel(); fill(current()); render(); E.toast('Valeurs par défaut rétablies'); };
  $('est-csv').onclick = downloadCSV;
  if ($('est-xlsx')) $('est-xlsx').onclick = () => { void downloadXLSX(); };
  /** Dernier contrôle avant l'envoi au client : l'écart est rappelé, la décision reste au cabinet. */
  async function downloadClientQuote() {
    const e = C.estimate(project(), E.S.p.estimate), check = C.crossCheck(e);
    if (e.reference > 0 && check.alert) {
      const text = crossCheckText(check);
      const ok = await ConfirmDialog.ask({ eyebrow: 'CONTRÔLE DU DEVIS', title: text.title, message: text.figures, detail: text.advice,
        confirmLabel: 'Télécharger quand même', cancelLabel: 'Vérifier d’abord' });
      if (!ok) return;
    }
    const points = precheck()?.points || [];
    if (points.length) {
      const ok = await ConfirmDialog.ask({ eyebrow: 'CONTRÔLE DU PLAN', title: `${points.length} point${points.length > 1 ? 's' : ''} à revoir sur le plan`,
        message: points.slice(0, 3).map(point => point.texte).join(' '), detail: 'Ces défauts peuvent fausser les quantités du devis.',
        confirmLabel: 'Télécharger quand même', cancelLabel: 'Revoir le plan' });
      if (!ok) return;
    }
    await downloadEstimatePdf('exportPDF', 'Devis client PDF');
  }
  /** Plein écran : la maison se construit pendant que le budget monte (js/buildShow.js). */
  function presentToClient() {
    const e = C.estimate(project(), E.S.p.estimate);
    if (!(e.reference > 0)) { E.toast('Tracez d’abord des pièces pour présenter le budget.', true); return; }
    const tax = typeof PdfIdentity === 'undefined' ? null : PdfIdentity.vatAmounts(e);
    BuildShow.open({ project: { ...project(), exterior: E.S.p.exterior }, estimate: e, tax, name: E.S.p.meta?.name || 'Projet' });
  }
  if ($('est-present')) {
    if (window.Icons) Icons.label($('est-present'), 'present', 'Présenter au client');
    $('est-present').onclick = presentToClient;
  }
  if ($('est-devis-pdf')) $('est-devis-pdf').onclick = () => { void downloadClientQuote(); };
  if ($('est-metre-pdf')) $('est-metre-pdf').onclick = () => { void downloadEstimatePdf('exportMetrePDF', 'Métré entreprises PDF'); };
  if ($('est-promoter-pdf')) $('est-promoter-pdf').onclick = () => { void downloadPromoterPdf(); };
  if ($('est-link-import')) $('est-link-import').onclick = importPublicLink;
  if ($('est-link-copy')) $('est-link-copy').onclick = () => { void copyPublicLink(); };
  $('est-close').onclick = () => dialog.close();
  $('price-filter').onchange = renderPrices;
  $('price-suggest').onclick = suggestPrices;
  $('price-save').onclick = () => { void savePrices(); };
  void loadCabinetMercuriale();
  $('btn-estimate').onclick = () => { fill(current()); render(); renderPrecheck(); if (!tabPanels.prices.hidden) renderPrices(); dialog.showModal(); };
})();
