// Chaîne complète de l'assistant (Conception → Meublage → Conformité / notice → Enregistrement →
// Sécurité / cartouche → Livrables), exécutée sur le vrai js/aiAssistant.js sous Node
// (tests/helpers/assistantHarness.cjs). Filet posé avant l'extraction dans js/assistantPipeline.js
// (étape 3, ligne 3) : les tests passent par runStudioPipeline et les boutons de la carte.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAssistantHarness } = require('./helpers/assistantHarness.cjs');

const clone = value => JSON.parse(JSON.stringify(value));
const STEP_IDS = ['design', 'furnish', 'polish', 'save', 'safety', 'deliverables'];

/** Éditeur et modules d'export simulés ; chaque appel est noté dans `log`. */
function fakeStudio({ plan = { meta: { name: 'Plan en cours' }, walls: [{ id: 'w1' }], rooms: [{ name: 'Séjour' }] }, premium = {} } = {}) {
  const log = [];
  const EditorAPI = {
    S: { p: clone(plan), undo: [], redo: [], dirty: false },
    loadProject(next) { log.push(['loadProject', next.meta?.name]); this.S.p = clone(next); },
    toProjectJson() { return clone(this.S.p); },
    autoFurnishRooms() { log.push(['autoFurnishRooms']); this.S.p.furniture = [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }]; },
    refreshPanel() {}, draw() {}, fitView() {}, toast() {}
  };
  const EditorPremiumAPI = {
    generateAPS: async () => { log.push(['APS']); return true; },
    exportDevisPdf: async () => { log.push(['devisPdf']); return true; },
    exportMetrePdf: async () => { log.push(['metrePdf']); return true; },
    exportCatalog: async () => { log.push(['catalogue']); return true; },
    exportApdDossier: async () => { log.push(['APD']); return true; },
    ...premium
  };
  const CostEstimate = { estimate: () => ({ total: { low: 52000000, high: 61000000 } }) };
  const XlsxExport = { downloadXlsx: async (snap, est, opts) => { log.push(['xlsx', opts.slug, snap.meta.slug]); } };
  const PlanBook = { exportBook: async ({ data, includeEstimate }) => { log.push(['cahier', data.meta.slug, includeEstimate]); } };
  return { log, EditorAPI, globals: { EditorAPI, EditorPremiumAPI, CostEstimate, XlsxExport, PlanBook } };
}

/** Routes du serveur pour un dossier donné ; `over` remplace une route. */
function serverFor(slug, over = {}) {
  return {
    'POST api/save-project': () => ({ json: { ok: true } }),
    [`POST api/projects/${slug}/compliance-autofix`]: () => ({ json: { ok: true, fixedCount: 0 } }),
    [`POST api/projects/${slug}/editorial-brief`]: () => ({ json: { ok: true, draft: { subtitle: 'Maison des alizés', parti: 'Patio central', description: 'Une maison ouverte.' } } }),
    [`POST api/projects/${slug}/revisions`]: () => ({ json: { item: { tag: 'V2' } } }),
    [`POST api/projects/${slug}/document-safety`]: () => ({ json: { ok: true, meta: { architect: 'Atelier K' }, missingCartouche: [] } }),
    ...over
  };
}

const steps = h => {
  const rows = h.findAll('.ai-pipeline-step');
  return Object.fromEntries(STEP_IDS.map((id, i) => [id, [
    rows[i].className.replace('ai-pipeline-step is-', ''),
    rows[i].querySelector('.ai-pipeline-step-note').textContent
  ]]));
};
const button = (h, text) => h.findAll('.ai-pipeline-card button').find(b => b.textContent === text);

async function waitFor(h, predicate, what) {
  for (let i = 0; i < 500; i++) { // jusqu’à 5 s : la suite complète tourne en parallèle
    if (predicate()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.fail(`délai dépassé : ${what} — ${JSON.stringify(steps(h))}`);
}
const finished = h => () => !h.find('.ai-pipeline-step.is-running') && !h.find('.ai-pipeline-btn--primary').disabled
  && h.findAll('.ai-pipeline-step').some(li => !li.className.endsWith('is-idle'));

async function start(options, brief, opts = {}) {
  const h = createAssistantHarness(options);
  assert.equal(h.api.runStudioPipeline(brief, { autoStart: false, ...opts }), true);
  await h.settle();
  button(h, '▶ Lancer dans l’éditeur').click();
  return h;
}

const generated = { meta: { name: 'Villa Kribi' }, walls: [{ id: 'a' }, { id: 'b' }], rooms: [{ name: 'Séjour' }, { name: 'Chambre' }] };

test('Chaîne complète depuis un brief : six étapes dans l’ordre, dossier créé, livrables produits', async () => {
  const studio = fakeStudio();
  const before = clone(studio.EditorAPI.S.p);
  const h = await start({
    globals: studio.globals,
    routes: serverFor('villa-kribi', { 'POST api/ai/generate-plan': () => ({ json: { ok: true, project: generated, summary: { habitableM2: 118, roomsCount: 2 } } }) })
  }, 'Villa 120 m² à Kribi');
  try {
    await waitFor(h, finished(h), 'fin de chaîne');
    const s = steps(h);
    assert.deepEqual(s.design, ['done', 'Villa Kribi · 118 m² hab. · 2 pièces.']);
    assert.deepEqual(s.furnish, ['done', '3 élément(s) de mobilier implanté(s).']);
    assert.deepEqual(s.polish, ['done', 'PMR/RE2020 conforme · sous-titre & parti architectural prêts']);
    assert.deepEqual(s.save, ['done', 'Dossier « villa-kribi » enregistré · Révision V2.']);
    assert.deepEqual(s.safety, ['done', 'Profil cabinet, cartouche légal et verrou Porte E validés.']);
    assert.equal(s.deliverables[0], 'done');
    assert.match(s.deliverables[1], /^Téléchargés : APS Auto PDF, Devis & Métré \(\.xlsx\), Devis estimatif PDF, Métré entreprises PDF, Cahier de plans A3 PDF, Catalogue Premium PDF · Enveloppe travaux : 52\s000\s000 – 61\s000\s000 FCFA$/);

    const calls = h.requests.filter(r => !r.path.endsWith('assistant-history')).map(r => `${r.method} ${r.path}`);
    assert.deepEqual(calls, [
      'POST api/ai/generate-plan',
      'POST api/save-project',
      'POST api/projects/villa-kribi/compliance-autofix',
      'POST api/projects/villa-kribi/editorial-brief',
      'POST api/save-project',
      'POST api/projects/villa-kribi/revisions',
      'POST api/projects/villa-kribi/document-safety'
    ]);
    assert.deepEqual(h.requests.find(r => r.path === 'api/ai/generate-plan').body, { brief: 'Villa 120 m² à Kribi' });
    const saved = h.requests.filter(r => r.path === 'api/save-project').map(r => r.body);
    assert.equal(saved[0].slug, 'villa-kribi');
    assert.equal(saved[0].project.meta.slug, 'villa-kribi');
    assert.equal(saved[1].project.meta.subtitle, 'Maison des alizés', 'notice reprise dans l’enregistrement final');
    assert.equal(h.requests.find(r => r.path.endsWith('/revisions')).body.label, 'Chaîne complète ArchiCam AI');
    assert.deepEqual(h.requests.find(r => r.path.endsWith('/document-safety')).body, { mode: 'resolve', applyCartouche: true, enforceDeliverableGate: true });

    assert.deepEqual(studio.log, [
      ['loadProject', 'Villa Kribi'], ['autoFurnishRooms'],
      ['APS'], ['xlsx', 'villa-kribi', 'villa-kribi'], ['devisPdf'], ['metrePdf'], ['cahier', 'villa-kribi', true], ['catalogue']
    ], 'dossier APD décoché par défaut');
    assert.equal(studio.EditorAPI.S.p.meta.architect, 'Atelier K', 'méta du cartouche serveur reprise');
    assert.equal(h.window.location.search, '?project=villa-kribi', 'adresse de la page mise à jour');
    assert.equal(h.window.localStorage.getItem('lastProject'), 'villa-kribi');
    assert.deepEqual(h.findAll('.ai-pipeline-footer button').map(b => b.textContent), ['Ouvrir Devis détaillé', 'Dossier APD / Permis', 'Visite 3D', 'Mode Réunion']);

    const undo = button(h, '↩ Annuler (Ctrl+Z)');
    assert.equal(undo.hidden, false);
    undo.click();
    assert.deepEqual(studio.EditorAPI.S.p, before, 'plan d’avant la chaîne restauré en un clic');
    assert.equal(undo.hidden, true);
  } finally { h.dispose(); }
});

test('Chaîne complète sur le plan actif : corrections PMR appliquées, dossier APD si coché, alerte si un livrable échoue', async () => {
  const studio = fakeStudio({ premium: { exportCatalog: async () => false } });
  const fixed = { meta: { name: 'Plan en cours', subtitle: 'Déjà écrit' }, walls: [{ id: 'w1' }], rooms: [{ name: 'Séjour' }] };
  const h = await start({
    globals: studio.globals,
    routes: serverFor('villa-serena', {
      'POST api/projects/villa-serena/compliance-autofix': () => ({ json: { ok: true, fixedCount: 2, patchedProject: fixed } })
    })
  }, '', { outputs: { apd: true, planbook: false } });
  try {
    await waitFor(h, finished(h), 'fin de chaîne');
    const s = steps(h);
    assert.deepEqual(s.design, ['done', 'Plan actif conservé (1 pièces, 1 murs).']);
    assert.deepEqual(s.polish, ['done', '2 correction(s) PMR/RE2020 · sous-titre & parti architectural prêts']);
    assert.equal(studio.EditorAPI.S.p.meta.subtitle, 'Déjà écrit', 'la notice ne remplace pas un texte existant');
    assert.equal(studio.EditorAPI.S.p.meta.parti, 'Patio central');
    assert.equal(s.deliverables[0], 'warn');
    assert.match(s.deliverables[1], /Téléchargés : APS Auto PDF, Devis & Métré \(\.xlsx\), Devis estimatif PDF, Métré entreprises PDF, Dossier APD \/ Permis PDF/);
    assert.match(s.deliverables[1], /Alertes : Catalogue PDF : composition impossible \(plan vide ou module catalogue absent\)$/);
    assert.equal(studio.log.some(([name]) => name === 'cahier'), false, 'cahier décoché');
    assert.equal(h.requests.some(r => r.path === 'api/ai/generate-plan'), false, 'pas de génération sans brief');
  } finally { h.dispose(); }
});

test('Jalon cartouche : mentions manquantes demandées, validées sur le serveur, puis livrables', async () => {
  const studio = fakeStudio();
  let safetyCalls = 0;
  const h = await start({
    globals: studio.globals,
    routes: serverFor('villa-serena', {
      'POST api/projects/villa-serena/document-safety': body => ({ json: ++safetyCalls === 1
        ? { ok: true, missingCartouche: ['maître d’ouvrage', 'phase'] }
        : { ok: true, meta: { client: body.metaUpdates.client }, missingCartouche: [] } })
    })
  }, '', { outputs: { aps: true, estimate: false, planbook: false, catalog: false } });
  try {
    await waitFor(h, () => !h.find('.ai-pipeline-gate').hidden, 'jalon cartouche');
    assert.deepEqual(steps(h).safety, ['warn', 'Mentions à valider : maître d’ouvrage, phase.']);
    assert.deepEqual(steps(h).deliverables, ['idle', ''], 'rien n’est produit avant validation');
    assert.match(h.find('.ai-pipeline-gate-desc').textContent, /jamais inventées automatiquement/);

    const [client, , phase] = h.findAll('.ai-pipeline-gate-form input, .ai-pipeline-gate-form select');
    client.value = '  M. & Mme Ekambi ';
    phase.value = 'APS';
    h.find('.ai-pipeline-gate-form').dispatchEvent(h.document.createEvent('submit'));
    await waitFor(h, () => steps(h).deliverables[0] === 'done', 'livrables après validation');

    const sent = h.requests.filter(r => r.path.endsWith('/document-safety')).map(r => r.body);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1], { mode: 'resolve', applyCartouche: true, enforceDeliverableGate: true, metaUpdates: {
      clientVisible: false, budgetShared: false, client: 'M. & Mme Ekambi', phase: 'APS'
    } });
    assert.deepEqual(steps(h).safety, ['done', 'Profil cabinet & Porte E vérifiés (cartouche 100 % complet).']);
    assert.equal(studio.EditorAPI.S.p.meta.client, 'M. & Mme Ekambi');
    assert.deepEqual(studio.log.at(-1), ['APS']);
  } finally { h.dispose(); }
});

test('Jalon cartouche : « Continuer sans compléter » produit les livrables, mentions masquées', async () => {
  const studio = fakeStudio();
  const h = await start({
    globals: studio.globals,
    routes: serverFor('villa-serena', {
      'POST api/projects/villa-serena/document-safety': () => ({ json: { ok: true, missingCartouche: ['indice'] } })
    })
  }, '', { outputs: { aps: false, estimate: false, planbook: false, catalog: true } });
  try {
    await waitFor(h, () => !h.find('.ai-pipeline-gate').hidden, 'jalon cartouche');
    button(h, 'Continuer sans compléter').click();
    await waitFor(h, () => steps(h).deliverables[0] === 'done', 'livrables');
    assert.deepEqual(steps(h).safety, ['done', 'Porte E appliquée · mentions manquantes masquées sur les PDF.']);
    assert.equal(h.find('.ai-pipeline-gate').hidden, true);
    assert.equal(h.requests.filter(r => r.path.endsWith('/document-safety')).length, 1);
  } finally { h.dispose(); }
});

test('Arrêts : plan vide sans brief, refus du serveur, bouton Stopper', async () => {
  const empty = fakeStudio({ plan: { meta: {}, walls: [], rooms: [] } });
  let h = await start({ globals: empty.globals }, '');
  try {
    await waitFor(h, finished(h), 'arrêt sur plan vide');
    assert.deepEqual(steps(h).design, ['error', 'Le plan est vide : saisissez un brief programme ci-dessus ou tracez d’abord des pièces.']);
    assert.deepEqual(steps(h).furnish, ['idle', '']);
    assert.equal(h.requests.some(r => r.path === 'api/save-project'), false);
  } finally { h.dispose(); }

  const refused = fakeStudio();
  h = await start({
    globals: refused.globals,
    routes: serverFor('villa-serena', { 'POST api/projects/villa-serena/document-safety': () => ({ status: 403, json: { error: 'Réservé à l’architecte' } }) })
  }, '');
  try {
    await waitFor(h, finished(h), 'arrêt sur refus');
    assert.deepEqual(steps(h).safety, ['error', 'Réservé à l’architecte']);
    assert.deepEqual(steps(h).deliverables, ['idle', '']);
    assert.equal(refused.log.some(([name]) => name === 'APS'), false);
  } finally { h.dispose(); }

  const stopped = fakeStudio();
  let hRef = null;
  h = hRef = await start({
    globals: stopped.globals,
    routes: { ...serverFor('villa-kribi'), 'POST api/ai/generate-plan': async () => {
      await new Promise(r => setTimeout(r, 5)); // la carte est prête : Stopper pendant la génération
      button(hRef, '■ Stopper').click();
      return { json: { ok: true, project: generated, summary: {} } };
    } }
  }, 'Villa à Kribi');
  try {
    await waitFor(h, () => !h.find('.ai-pipeline-btn--primary').disabled, 'arrêt demandé');
    await h.settle();
    assert.equal(steps(h).design[0], 'done', 'l’étape en cours se termine');
    assert.deepEqual(steps(h).furnish, ['idle', ''], 'la suivante ne démarre pas');
    assert.equal(h.requests.some(r => r.path === 'api/save-project'), false);
    assert.equal(h.find('.ai-pipeline-btn--danger').hidden, true, 'bouton Stopper (devenu « Arrêt… ») masqué');
  } finally { h.dispose(); }
});

test('Hors éditeur : la chaîne est confiée à l’éditeur avec reprise automatique', async () => {
  const h = createAssistantHarness({ page: 'index.html' });
  try {
    assert.equal(h.api.runStudioPipeline('Villa R+1', { outputs: { catalog: false } }), true);
    assert.match(h.window.location.href, /^editor\.html\?project=villa-serena/);
    assert.match(h.window.location.href, /run_studio_pipeline/);
    assert.deepEqual(JSON.parse(h.window.sessionStorage.getItem('archicam_ai_pending_pipeline_v1')), {
      brief: 'Villa R+1', outputs: { aps: true, estimate: true, planbook: true, catalog: false, apd: false }, autoStart: true
    });
    assert.equal(h.find('.ai-pipeline-card'), null);
  } finally { h.dispose(); }
});

test('Action en attente dans l’adresse : exécutée à l’arrivée et retirée de l’adresse', async () => {
  let clicked = 0;
  const h = createAssistantHarness({ query: 'autoAction=view_split' });
  try {
    const split = h.document.createElement('button');
    split.dataset.viewMode = 'split';
    split.addEventListener('click', () => { clicked++; });
    h.document.body.append(split);
    await waitFor(h, () => clicked === 1, 'vue partagée activée');
    assert.equal(h.window.location.search, '?project=villa-serena', 'paramètre retiré : un rechargement ne relance pas l’action');
  } finally { h.dispose(); }
});

test('Action en attente : la chaîne complète confiée par une autre page démarre dans l’éditeur', async () => {
  const studio = fakeStudio();
  const h = createAssistantHarness({
    query: 'autoAction=run_studio_pipeline',
    globals: studio.globals,
    routes: serverFor('villa-serena')
  });
  h.window.sessionStorage.setItem('archicam_ai_pending_pipeline_v1', JSON.stringify({ brief: '', outputs: { aps: true, estimate: false, planbook: false, catalog: false }, autoStart: true }));
  try {
    await waitFor(h, () => h.find('.ai-pipeline-card') && steps(h).deliverables[0] === 'done', 'chaîne terminée');
    assert.equal(h.window.sessionStorage.getItem('archicam_ai_pending_pipeline_v1'), null, 'consigne consommée');
    assert.deepEqual(studio.log.at(-1), ['APS']);
  } finally { h.dispose(); }
});

// --- Module js/assistantPipeline.js seul ---
const fs = require('node:fs');
const path = require('node:path');
const AssistantPipeline = require('../js/assistantPipeline.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('Module : nom de dossier tiré du projet, refus pour un invité du portail, dépendances vérifiées', () => {
  const calls = [];
  const deps = {
    win: {}, fetch: async () => { calls.push('fetch'); },
    isClientPortalMode: () => true, detectPage: () => 'editor', detectProjectSlug: () => 'villa-serena',
    getActiveSlug: () => '', setActiveSlug: () => {}, getCompactLiveProject: () => null,
    applyProjectToEditorWithUndo: () => true, buildCrossPageUrl: () => 'editor.html',
    ensureDrawer: () => calls.push('ensureDrawer'), openDrawer: () => {}, isDrawerOpen: () => false,
    getMessagesEl: () => null, runAgentAction: () => {}, pipelineKey: 'cle'
  };
  const pipeline = AssistantPipeline.create(deps);
  assert.equal(pipeline.openStudioPipelineCard('villa-serena', 'Villa'), false);
  assert.deepEqual(calls, [], 'ni fenêtre ni appel réseau');
  assert.equal(pipeline.makePipelineSlug({ meta: { name: 'Résidence Les Hévéas — Bloc A' } }, ''), 'residence-les-heveas-bloc-a');
  assert.equal(pipeline.makePipelineSlug({ meta: { name: 'Autre' } }, 'Villa Kribi'), 'villa-kribi', 'dossier imposé prioritaire');
  assert.match(pipeline.makePipelineSlug({ meta: { name: '!!!' } }, ''), /^projet-[a-z0-9]{1,5}$/);
  assert.throws(() => AssistantPipeline.create({ ...deps, runAgentAction: undefined }), /dépendances manquantes \(runAgentAction\)/);
});

test('Module : chargé après les flux et avant l’assistant, servi aux invités du portail', () => {
  for (const page of ['accueil.html', 'index.html', 'studio.html', 'editor.html']) {
    const src = read(page);
    const flows = src.indexOf('js/assistantFlows.js'), pipeline = src.indexOf('js/assistantPipeline.js'), ai = src.indexOf('js/aiAssistant.js');
    assert.ok(flows > 0 && flows < pipeline && pipeline < ai, `${page} : assistantFlows.js, assistantPipeline.js puis aiAssistant.js`);
  }
  assert.match(read('server/privatePortal.js'), /'js\/assistantPipeline\.js'/, 'sinon l’assistant casse dans le portail client');
});
