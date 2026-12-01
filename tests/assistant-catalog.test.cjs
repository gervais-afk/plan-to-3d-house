// Catalogue des actions de l'assistant (js/assistantCatalog.js), avec de fausses dépendances.
const test = require('node:test');
const assert = require('node:assert/strict');
const AssistantCatalog = require('../js/assistantCatalog.js');
const AssistantActions = require('../js/assistantActions.js');

function catalog(overrides = {}) {
  const calls = [];
  const deps = { AssistantActions };
  for (const name of AssistantCatalog.DEPENDENCIES) deps[name] = (...args) => { calls.push([name, ...args]); return true; };
  Object.assign(deps, overrides);
  return { actions: AssistantCatalog.create(deps), calls };
}

test('Forme du catalogue : 74 actions, chacune avec libellé et exécution', () => {
  const { actions } = catalog();
  const ids = Object.keys(actions);
  assert.equal(ids.length, 74);
  for (const id of ids) {
    assert.match(id, /^[a-z0-9_]+$/, `${id} : identifiant lisible par la balise [[ACTION:…]]`);
    assert.equal(typeof actions[id].defaultLabel, 'string', `${id} : libellé`);
    assert.ok(actions[id].defaultLabel.trim().length > 0 && actions[id].defaultLabel.length <= 80, `${id} : libellé de 1 à 80 caractères`);
    assert.equal(typeof actions[id].run, 'function', `${id} : exécution`);
  }
});

test('Dépendances : refus explicite s’il en manque une', () => {
  assert.ok(AssistantCatalog.DEPENDENCIES.length >= 20);
  assert.throws(() => AssistantCatalog.create({ AssistantActions }), /dépendances manquantes/);
});

test('Paramètres hors liste blanche remplacés par une valeur sûre', () => {
  const urls = [];
  globalThis.location = { set href(value) { urls.push(value); } };
  try {
    const { actions } = catalog({
      detectPage: () => 'viewer',
      buildCrossPageUrl: (page, slug, action, param) => `${page}#${slug}:${action}:${param}`
    });
    actions.select_tool.run('villa', 'eval(document.cookie)');
    actions.select_tool.run('villa', 'wall-ext');
    actions.load_template.run('villa', '../../etc/passwd');
    assert.deepEqual(urls, [
      'editor.html#villa:select_tool:select',
      'editor.html#villa:select_tool:wall-ext',
      'editor.html#villa:load_template:villa-f4'
    ]);
  } finally {
    delete globalThis.location;
  }
});
