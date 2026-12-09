// Flux de conception de l'assistant (patch naturel, conformité, éditorial, variantes, révision, studio IA),
// exécutés sur le vrai js/aiAssistant.js sous Node (tests/helpers/assistantHarness.cjs).
// Filet posé avant l'extraction dans js/assistantFlows.js (étape 3, ligne 2) : les tests passent par
// les actions publiques et les boutons affichés, pas par les fonctions internes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAssistantHarness } = require('./helpers/assistantHarness.cjs');

const last = h => h.messages().at(-1);
const plain = value => JSON.parse(JSON.stringify(value));
const sent = (h, method, path) => h.requests.filter(r => r.method === method && r.path === path);

/** Éditeur simulé : plan courant, pile d'annulation, chargements et appels enregistrés. */
function fakeEditor(project = { meta: { name: 'Villa Serena' }, config: { wallHeight: 2.6 }, walls: [{ id: 'w1' }], rooms: [] }) {
  const calls = { loaded: [], commits: 0, refreshed: 0, toasts: [] };
  const EditorAPI = {
    S: { p: project, undo: [], redo: [], dirty: false },
    loadProject: (next, opts) => calls.loaded.push({ project: next, opts }),
    toProjectJson: () => project,
    commit: () => { calls.commits++; },
    refreshPanel: () => { calls.refreshed++; },
    draw: () => {}, fitView: () => {},
    toast: text => calls.toasts.push(text)
  };
  return { EditorAPI, calls, project };
}

async function clickAction(h, label) {
  const btn = last(h).el.querySelectorAll('.ai-chat-agent-btn').find(b => b.textContent.trim() === label);
  assert.ok(btn, `bouton « ${label} » proposé`);
  btn.click();
  await h.settle();
}

async function opened(options) {
  const h = createAssistantHarness(options);
  h.api.open();
  await h.settle();
  return h;
}

const patched = { meta: { name: 'Villa Serena' }, config: { wallHeight: 3.1 }, walls: [{ id: 'w1' }] };

test('Patch naturel : aperçu des changements, confirmation, révision de sécurité et Ctrl+Z dans l’éditeur', async () => {
  const { EditorAPI, calls, project } = fakeEditor();
  const h = await opened({
    globals: { EditorAPI },
    routes: {
      'POST api/ai/plan-patch': () => ({ json: { ok: true, patchedProject: patched, changes: ['HSP 2,60 m → 3,10 m', '12 murs rehaussés'] } }),
      'POST api/projects/villa-serena/revisions': () => ({ json: { item: { tag: 'V8' } } })
    }
  });
  try {
    assert.equal(await h.api.runAction('apply_plan_patch', 'Passe la HSP à 3,10 m'), true);
    await h.settle();
    const body = sent(h, 'POST', 'api/ai/plan-patch')[0].body;
    assert.equal(body.instruction, 'Passe la HSP à 3,10 m');
    assert.equal(body.slug, 'villa-serena');
    assert.equal(body.project.config.wallHeight, 2.6, 'plan en cours de l’éditeur envoyé');
    const preview = last(h);
    assert.match(preview.text, /Aperçu de la modification du plan/);
    assert.match(preview.text, /HSP 2,60 m → 3,10 m/);
    assert.match(preview.text, /12 murs rehaussés/);
    assert.deepEqual(preview.actions, ['Appliquer sur le plan (Ctrl+Z)']);

    await clickAction(h, 'Appliquer sur le plan (Ctrl+Z)');
    const revision = sent(h, 'POST', 'api/projects/villa-serena/revisions')[0].body;
    assert.equal(revision.label, 'Avant patch IA : HSP 2,60 m → 3,10 m');
    assert.deepEqual(revision.snapshot, project);
    assert.equal(calls.loaded.length, 1);
    assert.deepEqual(calls.loaded[0].project, patched);
    assert.deepEqual(plain(EditorAPI.S.undo), [JSON.stringify(project)]);
    assert.equal(EditorAPI.S.dirty, true);
    assert.match(last(h).text, /Modification appliquée dans l’éditeur 2D\/3D \(point de restauration V8 enregistré automatiquement\)/);

    assert.equal(await h.api.runAction('confirm_apply_plan_patch'), false, 'la proposition ne s’applique qu’une fois');
    assert.match(last(h).text, /Aucune modification de plan en attente de confirmation/);
  } finally { h.dispose(); }
});

test('Patch naturel : instruction vide, aucune modification détectée, refus du serveur', async () => {
  let reply = { json: { ok: true, noOp: true, changes: [] } };
  const h = await opened({ routes: { 'POST api/ai/plan-patch': () => reply } });
  try {
    assert.equal(await h.api.runAction('apply_plan_patch', ''), false);
    assert.match(last(h).text, /Précisez la modification souhaitée/);
    assert.equal(sent(h, 'POST', 'api/ai/plan-patch').length, 0);

    assert.equal(await h.api.runAction('apply_plan_patch', 'Rends-le plus joli'), false);
    assert.match(last(h).text, /Aucune modification géométrique directe détectée pour « Rends-le plus joli »/);

    reply = { status: 500, json: { error: 'Plan illisible' } };
    assert.equal(await h.api.runAction('apply_plan_patch', 'Ajoute une pergola 4×3 m'), false);
    assert.equal(last(h).role, 'error');
    assert.match(last(h).text, /Modification non préparée : Plan illisible/);
  } finally { h.dispose(); }
});

test('Patch naturel hors éditeur : la confirmation enregistre le dossier sur le serveur', async () => {
  const h = await opened({
    page: 'index.html',
    routes: {
      'POST api/ai/plan-patch': () => ({ json: { ok: true, patchedProject: patched, changes: ['Pergola 4 × 3 m ajoutée'] } }),
      'POST api/projects/villa-serena/revisions': () => ({ json: { item: { version: 'V3' } } }),
      'POST api/save-project': () => ({ json: { ok: true } })
    }
  });
  try {
    await h.api.runAction('apply_plan_patch', 'Ajoute une pergola 4×3 m');
    await h.settle();
    assert.equal(sent(h, 'POST', 'api/ai/plan-patch')[0].body.project, undefined, 'pas de plan en mémoire hors éditeur');
    await clickAction(h, 'Appliquer sur le plan (Ctrl+Z)');
    const revision = sent(h, 'POST', 'api/projects/villa-serena/revisions')[0].body;
    assert.equal(revision.snapshot, undefined, 'hors éditeur, le serveur prend l’instantané');
    assert.deepEqual(sent(h, 'POST', 'api/save-project')[0].body, { slug: 'villa-serena', project: patched });
    assert.match(last(h).text, /Modification enregistrée sur le dossier villa-serena \(point de restauration V3/);
    assert.deepEqual(last(h).actions, ['Ouvrir dans l’éditeur 2D/3D', 'Voir la visite 3D', 'Vérifier la reproductibilité IA']);
  } finally { h.dispose(); }
});

test('Conformité PMR / RE2020 : rien à corriger, mesures affichées', async () => {
  const h = await opened({ routes: { 'POST api/projects/villa-serena/compliance-autofix': () => ({ json: {
    ok: true, fixedCount: 0, after: { wallHeight: 2.8, narrowDoors: 0, glazingRatioPct: 19.4 }
  } }) } });
  try {
    assert.equal(await h.api.runAction('autofix_compliance'), true);
    await h.settle();
    assert.deepEqual(sent(h, 'POST', 'api/projects/villa-serena/compliance-autofix')[0].body, { apply: false });
    const text = last(h).text;
    assert.match(text, /aucune correction géométrique requise/);
    assert.match(text, /Hauteur sous plafond : 2.8 m/);
    assert.match(text, /Ratio vitrage RE2020 : 19.4 %/);
    assert.deepEqual(last(h).actions, []);
  } finally { h.dispose(); }
});

test('Conformité PMR / RE2020 : avant / après, application dans l’éditeur avec révision', async () => {
  const { EditorAPI, calls } = fakeEditor();
  const fixedProject = { meta: { name: 'Villa Serena' }, config: { wallHeight: 2.5 } };
  const h = await opened({
    globals: { EditorAPI },
    routes: {
      'POST api/projects/villa-serena/compliance-autofix': () => ({ json: {
        ok: true, fixedCount: 2, patchedProject: fixedProject, fixes: ['Porte d’entrée élargie à 0,90 m', 'Baie du séjour agrandie'],
        before: { wallHeight: 2.5, narrowDoors: 1, glazingRatioPct: 12 }, after: { wallHeight: 2.5, narrowDoors: 0, glazingRatioPct: 17 }
      } }),
      'POST api/projects/villa-serena/revisions': () => ({ json: { item: { tag: 'V9' } } })
    }
  });
  try {
    await h.api.runAction('autofix_compliance');
    await h.settle();
    const text = last(h).text;
    assert.match(text, /Avant : HSP 2.5 m · 1 porte\(s\) < 0,90 m · vitrage 12 %/);
    assert.match(text, /Après : HSP 2.5 m · 0 porte\(s\) < 0,90 m · vitrage 17 %/);
    assert.match(text, /Porte d’entrée élargie à 0,90 m/);
    assert.ok(sent(h, 'POST', 'api/projects/villa-serena/compliance-autofix')[0].body.project, 'plan en cours envoyé');

    await clickAction(h, 'Appliquer les corrections PMR / RE2020');
    assert.equal(sent(h, 'POST', 'api/projects/villa-serena/revisions')[0].body.label, 'Avant auto-fix PMR / RE2020');
    assert.deepEqual(calls.loaded[0].project, fixedProject);
    assert.match(last(h).text, /Corrections PMR & RE2020 appliquées sur le plan actif \(révision V9 sauvegardée\)/);
    assert.equal(sent(h, 'POST', 'api/projects/villa-serena/compliance-autofix').length, 1, 'pas de second appel dans l’éditeur');
  } finally { h.dispose(); }
});

test('Conformité PMR / RE2020 hors éditeur : la confirmation demande l’application au serveur', async () => {
  const h = await opened({
    page: 'studio.html',
    routes: {
      'POST api/projects/villa-serena/compliance-autofix': body => ({ json: body.apply
        ? { ok: true }
        : { ok: true, fixedCount: 1, patchedProject: {}, fixes: ['HSP portée à 2,20 m'], before: {}, after: {} } }),
      'POST api/projects/villa-serena/revisions': () => ({ status: 500, json: { error: 'disque plein' } })
    }
  });
  try {
    await h.api.runAction('autofix_compliance');
    await h.settle();
    await clickAction(h, 'Appliquer les corrections PMR / RE2020');
    assert.deepEqual(sent(h, 'POST', 'api/projects/villa-serena/compliance-autofix').map(r => r.body), [{ apply: false }, { apply: true }]);
    assert.match(last(h).text, /^Corrections PMR \/ RE2020 enregistrées dans villa-serena\.$/m, 'sans révision si le serveur la refuse');
    assert.deepEqual(last(h).actions, ['Vérifier dans l’éditeur 2D/3D']);
  } finally { h.dispose(); }
});

test('Éditorial : proposition, puis injection dans le dossier et dans l’éditeur ouvert', async () => {
  const { EditorAPI, calls, project } = fakeEditor();
  const draft = { subtitle: 'Maison patio', parti: 'Ventilation traversante', description: 'Une villa ouverte sur le jardin.' };
  const h = await opened({
    globals: { EditorAPI },
    routes: { 'POST api/projects/villa-serena/editorial-brief': body => ({ json: body.mode === 'apply' ? { ok: true } : { ok: true, draft } }) }
  });
  try {
    assert.equal(await h.api.runAction('inject_editorial_brief'), true);
    await h.settle();
    const preview = last(h).text;
    assert.match(preview, /Proposition éditoriale prête pour villa-serena/);
    assert.match(preview, /Sous-titre : Maison patio/);
    assert.match(preview, /Parti architectural : Ventilation traversante/);
    assert.match(preview, /ne sont jamais modifiées/);
    assert.equal(sent(h, 'POST', 'api/projects/villa-serena/editorial-brief')[0].body.mode, 'preview');

    await clickAction(h, 'Injecter dans le dossier & les PDF');
    assert.deepEqual(sent(h, 'POST', 'api/projects/villa-serena/editorial-brief')[1].body, { mode: 'apply', draft });
    assert.equal(calls.commits, 1, 'point d’annulation avant modification');
    assert.equal(project.meta.subtitle, 'Maison patio');
    assert.equal(project.meta.parti, 'Ventilation traversante');
    assert.equal(project.meta.description, 'Une villa ouverte sur le jardin.');
    assert.equal(calls.refreshed, 1);
    assert.match(last(h).text, /Textes éditoriaux injectés dans villa-serena/);
    assert.equal(await h.api.runAction('confirm_inject_editorial_brief'), false);
    assert.match(last(h).text, /Aucun texte éditorial en attente d’injection/);
  } finally { h.dispose(); }
});

test('Variantes A / B : surfaces, budgets et écart chiffrés', async () => {
  const h = await opened({ routes: { 'POST api/projects/villa-serena/generate-ab-variants': () => ({ json: {
    ok: true,
    variantA: { label: 'Compacte', metrics: { habitableM2: 120, wallHeight: 2.8, budgetFCFA: 60000000 } },
    variantB: { label: 'Généreuse', metrics: { habitableM2: 140, annexM2: 18, wallHeight: 3, budgetFCFA: 72500000 } },
    delta: { budgetFCFA: 12500000, budgetPct: 20.8, wallHeightDeltaM: 0.2 }
  } }) } });
  try {
    assert.equal(await h.api.runAction('create_ab_variants'), true);
    await h.settle();
    const text = last(h).text;
    assert.match(text, /Variantes A & B créées et enregistrées — villa-serena/);
    assert.match(text, /Compacte : 120 m² hab\., HSP 2.8 m · ~60\s000\s000 FCFA/);
    assert.match(text, /Généreuse : 140 m² hab\. \+ 18 m² annexes, HSP 3 m · ~72\s500\s000 FCFA/);
    assert.match(text, /Écart B vs A : \+12\s500\s000 FCFA \(\+20.8 %\) · HSP \+0.2 m/);
    assert.deepEqual(last(h).actions, ['Ouvrir le Comparateur A / B', 'Présenter en mode Réunion']);
  } finally { h.dispose(); }
});

test('Révision datée : instantané du dossier enregistré avec son libellé', async () => {
  const stored = { meta: { name: 'Villa Serena' }, walls: [] };
  const h = await opened({ routes: {
    'GET projects/villa-serena/project.json': () => ({ json: stored }),
    'POST api/projects/villa-serena/revisions': () => ({ json: { item: { tag: 'V4', label: 'Avant réunion' } } })
  } });
  try {
    assert.equal(await h.api.runAction('save_revision', 'Avant réunion'), true);
    const body = sent(h, 'POST', 'api/projects/villa-serena/revisions')[0].body;
    assert.deepEqual(body, { label: 'Avant réunion', note: 'Enregistrement déclenché depuis l’Assistant IA', snapshot: stored });
    assert.match(last(h).text, /Révision V4 enregistrée pour villa-serena \(Avant réunion\)/);
  } finally { h.dispose(); }
});

test('Studio IA, Bible de Style et comparaison de dossiers', async () => {
  const openedTabs = [];
  const h = await opened({
    globals: { __archicamOpenAiStudio: tab => openedTabs.push(tab) },
    routes: {
      'GET api/projects/villa-serena/style-bible': () => ({ json: { ok: true, version: 'sb-3', planVersion: 'p-12', styleBible: {
        paletteName: 'Tropical chic', cameras: [{}, {}], facadeFinish: 'enduit ocre', woodTone: 'iroko', floorFinish: 'béton ciré', lightingMood: 'fin d’après-midi'
      } } }),
      'GET api/projects': () => ({ json: { projects: [{ slug: 'villa-serena' }, { slug: 'residence-verandas' }] } }),
      'GET api/projects/compare': () => ({ json: { ok: true, deltas: { areaDeltaM2: -12, budgetDeltaFcfa: -4000000 }, projects: [
        { name: 'Villa Serena', habitableM2: 132, roomsCount: 7, wallsCount: 24, wallHeight: 2.8, bioclimaticScore: 81, glazingRatioPct: 18, estimateTotalFcfa: 66000000, estimatePerM2Fcfa: 500000, currency: 'FCFA', eligibleAi: 3, totalAi: 4, staleAi: 1, hasHeroFilm: true },
        { name: 'Résidence Vérandas', habitableM2: 120, roomsCount: 6, wallsCount: 20, wallHeight: 2.7, bioclimaticScore: 74, glazingRatioPct: 15, estimateTotalFcfa: 62000000, estimatePerM2Fcfa: 516667, currency: 'FCFA', eligibleAi: 2, totalAi: 2, staleAi: 0, hasHeroFilm: false }
      ] } })
    }
  });
  try {
    assert.equal(h.api.runAction('open_ai_studio', 'pano360'), true);
    assert.equal(h.api.runAction('open_ai_studio', 'onglet-inconnu'), true);
    assert.deepEqual(openedTabs, ['pano360', 'repro'], 'onglet hors liste blanche remplacé par Reproductibilité');

    assert.equal(await h.api.runAction('sync_style_bible'), true);
    const bible = last(h).text;
    assert.match(bible, /Bible de Style — Tropical chic/);
    assert.match(bible, /Version Bible : sb-3 · Version plan : p-12 · Caméras canoniques : 2/);
    assert.deepEqual(last(h).el.querySelectorAll('.ai-chat-bubble code').map(c => c.textContent), ['sb-3', 'p-12'], 'versions affichées en code, sans accents graves');
    assert.match(bible, /Bois & Sols : iroko · béton ciré/);

    assert.equal(await h.api.runAction('compare_projects'), true);
    const compare = h.requests.find(r => r.path === 'api/projects/compare');
    assert.equal(compare.url, 'api/projects/compare?a=villa-serena&b=residence-verandas', 'second dossier pris dans la liste du cabinet');
    const text = last(h).text;
    assert.match(text, /Comparatif Multi-Projets : Villa Serena vs Résidence Vérandas/);
    assert.match(text, /écart : -12 m²/);
    assert.match(text, /écart : -4\s000\s000 FCFA/);
    assert.match(text, /3\/4 IA conformes \(1 obsolète\) · Film HD vs 2\/2 IA conformes · Sans film/);
  } finally { h.dispose(); }
});

test('Comparaison : refusée sans second dossier distinct', async () => {
  const h = await opened({ routes: { 'GET api/projects': () => ({ json: { projects: [{ slug: 'villa-serena' }] } }) } });
  try {
    assert.equal(await h.api.runAction('compare_projects', 'villa-serena,VILLA-SERENA'), false);
    assert.match(last(h).text, /Il faut au moins deux dossiers distincts/);
    assert.equal(h.requests.some(r => r.path === 'api/projects/compare'), false);
  } finally { h.dispose(); }
});

// --- Module js/assistantFlows.js seul ---
const fs = require('node:fs');
const path = require('node:path');
const AssistantFlows = require('../js/assistantFlows.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('Module : chaque flux refuse de s’exécuter pour un invité du portail, sans appel réseau', async () => {
  const calls = [];
  const flows = AssistantFlows.create({
    win: { EditorAPI: null, location: { href: '' }, document: { querySelector: () => null, getElementById: () => null } },
    fetch: async (...args) => { calls.push(args); throw new Error('aucun appel attendu'); },
    isClientPortalMode: () => true,
    detectPage: () => 'viewer', detectProjectSlug: () => 'villa-serena', getActiveSlug: () => 'villa-serena',
    getCompactLiveProject: () => null, getTextarea: () => null,
    pushSystemAssistantMessage: () => {}, buildCrossPageUrl: () => 'index.html', studioTabs: new Set(['repro'])
  });
  const guarded = Object.keys(flows).filter(name => !['applyProjectToEditorWithUndo', 'runPlayHeroFilmFlow'].includes(name));
  for (const name of guarded) {
    assert.equal(await flows[name]('villa-serena', 'x'), false, name);
  }
  assert.equal(calls.length, 0);
});

test('Module : dépendances vérifiées, chargé avant l’assistant et servi aux invités du portail', () => {
  assert.throws(() => AssistantFlows.create({ win: {} }), /dépendances manquantes \(fetch, /);
  for (const page of ['accueil.html', 'index.html', 'studio.html', 'editor.html']) {
    const src = read(page);
    const flows = src.indexOf('js/assistantFlows.js'), ai = src.indexOf('js/aiAssistant.js');
    assert.ok(flows > 0 && flows < ai, `${page} : assistantFlows.js avant aiAssistant.js`);
  }
  assert.match(read('server/privatePortal.js'), /'js\/assistantFlows\.js'/, 'sinon l’assistant casse dans le portail client');
});
