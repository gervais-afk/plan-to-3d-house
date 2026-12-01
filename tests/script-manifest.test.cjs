// Manifeste des scripts (js/scriptManifest.js) : pages synchronisées et ordre de chargement vérifié.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ScriptManifest = require('../js/scriptManifest.js');
const { render } = require('../tools/sync-scripts.cjs');
const { ROOT, forwardReferences } = require('./helpers/scriptGraph.cjs');

const { groups, vendorGlobals, deferredUses } = ScriptManifest;
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const deferredScripts = html => [...html.matchAll(/<script src="([^"]+)" defer><\/script>/g)].map(m => m[1]);

// Séquences réellement exécutées par le navigateur, dans l'ordre.
const visitPrefix = deferredScripts(read('index.html'));
const sequences = {
  editor: [...groups.editor, ...groups.editorDeferred],
  cover: [...visitPrefix, ...groups.visitCommon, ...groups.cover],
  viewer: [...visitPrefix, ...groups.visitCommon, ...groups.three, ...groups.viewer],
  accueil: deferredScripts(read('accueil.html')),
  studio: deferredScripts(read('studio.html'))
};

test('Manifeste : chaque script existe et n’apparaît qu’une fois par séquence', () => {
  for (const [name, list] of Object.entries(groups)) {
    for (const src of list) assert.ok(fs.existsSync(path.join(ROOT, src)), `${name} : ${src} introuvable`);
  }
  for (const [name, list] of Object.entries(sequences)) {
    const seen = new Set();
    for (const src of list) {
      assert.ok(!seen.has(src), `${name} : ${src} chargé deux fois`);
      seen.add(src);
    }
  }
});

test('editor.html est généré depuis le manifeste (node tools/sync-scripts.cjs)', () => {
  const html = read('editor.html');
  assert.equal(render(html), html, 'lancez node tools/sync-scripts.cjs');
  const tags = [...html.matchAll(/<script src="([^"]+)"( defer)?><\/script>/g)];
  assert.deepEqual(tags.filter(t => !t[2]).map(t => t[1]), groups.editor);
  assert.deepEqual(tags.filter(t => t[2]).map(t => t[1]), groups.editorDeferred);
});

test('Accueil et visite : le manifeste est chargé juste avant workspace.js', () => {
  for (const page of ['index.html', 'accueil.html']) {
    const scripts = deferredScripts(read(page));
    const at = scripts.indexOf('js/workspace.js');
    assert.ok(at > 0 && scripts[at - 1] === 'js/scriptManifest.js', `${page} : scriptManifest.js doit précéder workspace.js`);
  }
  const workspace = read('js/workspace.js');
  assert.match(workspace, /window\.ScriptManifest/);
  assert.doesNotMatch(workspace, /const (common|viewer) = \[/, 'plus de liste de scripts en dur dans workspace.js');
});

test('Portail : un invité peut charger le manifeste et tous les scripts de la visite', () => {
  const portal = read('server/privatePortal.js');
  for (const src of ['js/scriptManifest.js', ...groups.visitCommon, ...groups.cover, ...groups.viewer]) {
    assert.ok(portal.includes(`'${src}'`), `${src} absent de la liste des fichiers autorisés aux invités`);
  }
});

test('Ordre de chargement : aucune dépendance vers un script chargé plus tard, sauf usage différé déclaré', () => {
  const declared = (script, global) => (deferredUses[script] || []).includes(global);
  const used = new Set();
  for (const [name, sequence] of Object.entries(sequences)) {
    for (const ref of forwardReferences(sequence, vendorGlobals)) {
      used.add(`${ref.script}→${ref.global}`);
      assert.ok(declared(ref.script, ref.global),
        `${name} : ${ref.script} utilise ${ref.global}, fourni plus tard par ${ref.provider}. ` +
        'Déplacez le script après son fournisseur dans js/scriptManifest.js, ou déclarez l’usage dans deferredUses s’il est différé.');
    }
  }
  for (const [script, globals] of Object.entries(deferredUses)) {
    for (const global of globals) {
      assert.ok(used.has(`${script}→${global}`), `deferredUses périmé : ${script} → ${global} n’est plus une référence en avant`);
    }
  }
});
