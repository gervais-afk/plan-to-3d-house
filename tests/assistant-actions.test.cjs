// Frontière de sécurité entre le texte du modèle et les actions de l'application (js/assistantActions.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../js/assistantActions.js');

const known = new Set(['set_tool', 'save_project', 'apply_cartouche']);
const options = { allowActions: true, isKnown: id => known.has(id), defaultLabel: id => `Lancer ${id}` };

test('Balises d’action : connues seulement, sans doublon, retirées du texte', () => {
  const text = 'Voici. [[ACTION:set_tool:wall-ext|Tracer les murs]] Puis [[ACTION:SAVE_PROJECT|Enregistrer]] ' +
    '[[ACTION:set_tool:wall-ext|Encore]] [[ACTION:delete_everything|Tout effacer]]';
  const { cleaned, actions } = A.parseActionTags(text, options);
  assert.deepEqual(actions, [
    { id: 'set_tool', param: 'wall-ext', label: 'Tracer les murs' },
    { id: 'save_project', param: '', label: 'Enregistrer' }
  ]);
  assert.doesNotMatch(cleaned, /\[\[ACTION/, 'aucune balise, même refusée, ne reste affichée');
  assert.match(cleaned, /^Voici\. +Puis/);
});

test('Balises d’action : aucune action pour un invité du portail', () => {
  const { cleaned, actions } = A.parseActionTags('[[ACTION:save_project|Enregistrer]] ok', { ...options, allowActions: false });
  assert.deepEqual(actions, []);
  assert.equal(cleaned, 'ok');
});

test('Balises d’action : paramètres et libellés bornés à 80 caractères', () => {
  const long = 'x'.repeat(81);
  assert.deepEqual(A.parseActionTags(`[[ACTION:set_tool:${long}|Ok]]`, options).actions, []);
  assert.deepEqual(A.parseActionTags(`[[ACTION:set_tool|${long}]]`, options).actions, []);
  assert.deepEqual(A.parseActionTags(null, options), { cleaned: '', actions: [] });
});

test('Cartouche : seules les valeurs valides passent', () => {
  const now = new Date('2026-12-01T10:00:00Z');
  assert.deepEqual(
    A.parseCartoucheParam('phase=aps, revision=B2, issueDate=today, clientVisible=true, budgetShared=false', now),
    { phase: 'APS', revision: 'B2', issueDate: '2026-12-01', clientVisible: true, budgetShared: false }
  );
  assert.deepEqual(
    A.parseCartoucheParam('phase=XYZ, revision=<script>, issueDate=01/12/2026, clientVisible=oui, client=Famille, =x, rien', now),
    {}, 'phase inconnue, révision suspecte, date mal formée, booléen ambigu et champ non prévu sont ignorés'
  );
  assert.deepEqual(A.parseCartoucheParam('issueDate=2027-03-15'), { issueDate: '2027-03-15' });
});

test('Listes blanches : outils de l’éditeur et onglets du studio', () => {
  assert.ok(A.ALLOWED_TOOLS.has('wall-ext') && !A.ALLOWED_TOOLS.has('eval'));
  assert.ok(A.ALLOWED_STUDIO_TABS.has('repro'));
  assert.deepEqual([...A.ALLOWED_PHASES], ['ESQ', 'APS', 'APD', 'PC', 'DCE', 'EXE']);
});
