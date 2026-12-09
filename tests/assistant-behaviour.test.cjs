// Comportement de l'assistant (vrai js/aiAssistant.js sous Node, tests/helpers/assistantHarness.cjs) :
// filet de sécurité avant le découpage de l'étape 3 (flux de conception, chaîne complète).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAssistantHarness } = require('./helpers/assistantHarness.cjs');

const withHarness = (options, run) => async () => {
  const h = createAssistantHarness(options);
  try { await run(h); } finally { h.dispose(); }
};
const last = h => h.messages().at(-1);
// Les objets créés dans le contexte vm ont d'autres prototypes : on compare leurs valeurs.
const plain = value => JSON.parse(JSON.stringify(value));

test('Discussion : envoi du contexte, réponse en flux mise en forme, historique enregistré', withHarness({
  routes: { 'POST api/ai/assistant': () => ({ sse: ['## Circulation\n- **Séjour** ', 'traversant\n- Cuisine ouverte'] }) }
}, async h => {
  const shown = await h.ask('Analyse la circulation');
  assert.deepEqual(shown.map(m => [m.role, m.text]), [
    ['user', 'Analyse la circulation'],
    ['model', 'CirculationSéjour traversantCuisine ouverte']
  ]);
  const bubble = shown[1].el.querySelector('.ai-chat-bubble');
  assert.equal(bubble.querySelectorAll('li').length, 2, 'liste rendue');
  assert.equal(bubble.querySelector('strong').textContent, 'Circulation', 'titre rendu en gras');

  const sent = h.requests.find(r => r.path === 'api/ai/assistant');
  assert.equal(sent.method, 'POST');
  assert.equal(sent.body.project, 'villa-serena');
  assert.equal(sent.body.stream, true);
  assert.equal(sent.body.liveContext.page, 'editor');
  assert.deepEqual(sent.body.messages, [{ role: 'user', text: 'Analyse la circulation' }]);

  const saved = h.requests.find(r => r.method === 'PUT' && r.path.endsWith('/assistant-history'));
  assert.ok(saved, 'historique enregistré après la réponse');
  assert.deepEqual(saved.body.messages.map(m => m.role), ['user', 'model']);
}));

test('Discussion : l’historique du dossier est rechargé à l’ouverture', withHarness({
  routes: { 'GET api/projects/villa-serena/assistant-history': () => ({ json: { messages: [
    { role: 'user', text: 'Question d’hier' }, { role: 'model', text: 'Réponse **d’hier**' }
  ] } }) }
}, async h => {
  h.api.open();
  await h.settle();
  assert.deepEqual(h.messages().map(m => [m.role, m.text]), [['user', 'Question d’hier'], ['model', 'Réponse d’hier']]);
}));

test('Actions : seules les actions connues deviennent des boutons ; les balises disparaissent du texte', withHarness({
  routes: { 'POST api/ai/assistant': () => ({ sse: ['Voici. [[ACTION:save_project|Enregistrer le projet]] ', '[[ACTION:delete_everything|Tout effacer]]'] }) }
}, async h => {
  await h.ask('Que faire ?');
  const reply = last(h);
  assert.deepEqual(reply.actions, ['Enregistrer le projet']);
  assert.equal(reply.text.includes('[[ACTION'), false);
  assert.equal(reply.text.includes('Tout effacer'), false);
  assert.ok(h.api.listActions().includes('save_project'));
  assert.equal(h.api.runAction('delete_everything'), false, 'action hors liste blanche refusée');
}));

test('Portail client : aucune action proposée ni exécutable, discussion possible', withHarness({
  page: 'index.html', project: 'test-l', portal: { role: 'client', project: 'test-l' },
  routes: {
    'GET api/projects/test-l/assistant-history': () => ({ json: { messages: [] } }),
    'POST api/ai/assistant': () => ({ sse: ['Bienvenue. [[ACTION:save_project|Enregistrer]]'] })
  }
}, async h => {
  await h.ask('Bonjour');
  assert.deepEqual(last(h).actions, [], 'aucun bouton d’action pour un invité');
  assert.equal(last(h).text, 'Bienvenue.');
  assert.equal(h.api.listActions().length, 0);
  assert.equal(h.api.runAction('save_project'), false);
  assert.equal(h.api.runStudioPipeline('brief'), false);
  assert.equal(h.requests.find(r => r.path === 'api/ai/assistant').body.liveContext.page, 'viewer');
}));

test('Erreur du serveur : message d’erreur affiché, pas de réponse vide', withHarness({
  routes: { 'POST api/ai/assistant': () => ({ status: 502, json: { error: 'Fournisseur IA indisponible' } }) }
}, async h => {
  await h.ask('Bonjour');
  const reply = last(h);
  assert.equal(reply.role, 'error');
  assert.match(reply.text, /Fournisseur IA indisponible/);
}));

test('Flux de conception : brief → avant-projet → chargement dans l’éditeur avec révision de sécurité', async () => {
  const loaded = [];
  const editorProject = { meta: { name: 'Ancien' }, walls: [] };
  const EditorAPI = {
    S: { p: editorProject, undo: [], redo: [], dirty: false },
    loadProject: (project, opts) => loaded.push({ project, opts }),
    toProjectJson: () => editorProject,
    fitView: () => {}, toast: () => {}
  };
  const generated = { meta: { name: 'Villa test' }, config: { wallHeight: 2.8 }, rooms: [{ name: 'Séjour', area: 32 }, { name: 'Chambre 1', area: 12 }] };
  const h = createAssistantHarness({
    globals: { EditorAPI },
    routes: {
      'POST api/ai/generate-plan': body => ({ json: { ok: true, project: generated, summary: { width: 14, depth: 10, habitableM2: 118, walls: 22, openings: 9 }, echo: body } }),
      'POST api/projects/villa-serena/revisions': () => ({ json: { item: { tag: 'V7' } } })
    }
  });
  try {
    h.api.open();
    await h.settle();
    assert.equal(await h.api.runAction('generate_plan_brief', 'Villa 120 m2 3 chambres'), true);
    await h.settle();
    assert.deepEqual(h.requests.find(r => r.path === 'api/ai/generate-plan').body, { brief: 'Villa 120 m2 3 chambres' });
    const proposal = last(h);
    assert.match(proposal.text, /Avant-projet généré — Villa test/);
    assert.match(proposal.text, /118 m² habitables/);
    assert.match(proposal.text, /Séjour \(32 m²\), Chambre 1 \(12 m²\)/);
    assert.deepEqual(proposal.actions, ['Charger ce plan dans l’éditeur 2D/3D']);

    proposal.el.querySelector('.ai-chat-agent-btn').click();
    await h.settle();
    const revision = h.requests.find(r => r.path === 'api/projects/villa-serena/revisions');
    assert.deepEqual(revision.body.snapshot, editorProject, 'point de restauration pris sur le plan en cours');
    assert.equal(loaded.length, 1);
    assert.deepEqual(loaded[0].project, generated);
    assert.deepEqual(plain(loaded[0].opts), { keepExtras: true });
    assert.deepEqual(plain(EditorAPI.S.undo), [JSON.stringify(editorProject)], 'annulable par Ctrl+Z');
    assert.equal(EditorAPI.S.dirty, true);
    assert.match(last(h).text, /Plan 2D \+ maquette 3D chargés dans l’éditeur \(révision V7 sauvegardée\)/);
  } finally { h.dispose(); }
});

test('Sécurisation des documents : résolu, reste à valider, et refus affiché', withHarness({
  routes: { 'POST api/projects/villa-serena/document-safety': () => ({ json: {
    ok: true, projectName: 'Villa Serena', resolved: ['Logo du cabinet appliqué'], remaining: ['Numéro d’ordre de l’architecte'], readyGenerators: []
  } }) }
}, async h => {
  assert.equal(await h.api.resolveDocumentSafety('villa-serena'), true);
  await h.settle();
  const sent = h.requests.find(r => r.path === 'api/projects/villa-serena/document-safety').body;
  assert.deepEqual(sent, { mode: 'resolve', applyCartouche: true, enforceDeliverableGate: true });
  const text = last(h).text;
  assert.match(text, /Contrôle & sécurisation des documents — Villa Serena/);
  assert.match(text, /Logo du cabinet appliqué/);
  assert.match(text, /Numéro d’ordre de l’architecte/);
}));

test('Sécurisation des documents : un refus du serveur est signalé comme erreur', withHarness({
  routes: { 'POST api/projects/villa-serena/document-safety': () => ({ status: 403, json: { error: 'Réservé à l’architecte' } }) }
}, async h => {
  assert.equal(await h.api.resolveDocumentSafety('villa-serena'), false);
  await h.settle();
  assert.equal(last(h).role, 'error');
  assert.match(last(h).text, /Sécurisation interrompue : Réservé à l’architecte/);
}));

test('Chaîne complète : carte des étapes et livrables, rien n’est lancé sans démarrage', withHarness({}, async h => {
  assert.equal(h.api.runStudioPipeline('Villa R+1 4 chambres', { autoStart: false }), true);
  await h.settle();
  const card = h.find('.ai-pipeline-card');
  assert.ok(card, 'carte affichée');
  assert.match(card.textContent, /Chaîne complète — Conception → Dossier/);
  for (const deliverable of ['APS Auto PDF', 'Devis & Métré (PDF + .xlsx)', 'Cahier A3 PDF', 'Catalogue PDF', 'Dossier APD / Permis PDF']) {
    assert.ok(card.textContent.includes(deliverable), deliverable);
  }
  assert.ok(card.textContent.includes('1. Conception 2D/3D dans l’éditeur'));
  assert.deepEqual(h.requests.map(r => r.path), ['api/projects/villa-serena/assistant-history'], 'aucun appel de génération');
}));

test('Lecture vocale : le texte envoyé à la voix est sans marques Markdown ni balises d’action', withHarness({
  routes: { 'POST api/ai/assistant': () => ({ sse: ['## **Synthèse**\n- **RDC** : version `V2`\n', '[[ACTION:save_project|Enregistrer]]'] }) }
}, async h => {
  await h.ask('Résume');
  const listen = last(h).el.querySelectorAll('button').find(b => /Écouter/.test(b.textContent));
  assert.ok(listen, 'bouton Écouter sur la réponse');
  listen.click();
  await h.settle();
  const tts = h.requests.find(r => r.path === 'api/ai/assistant-tts');
  assert.equal(tts.body.text, 'Synthèse\nRDC : version V2');
}));
