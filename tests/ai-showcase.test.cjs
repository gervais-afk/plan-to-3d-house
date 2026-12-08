const test = require('node:test');
const assert = require('node:assert/strict');
const AiPrompt = require('../js/aiPrompt.js');
const AiEnhance = require('../js/aiEnhance.js');

test('Mise en scène vitrine : décor riche, architecture verrouillée', () => {
  const { prompt, tags } = AiPrompt.build({ kind: 'interior', styling: 'showcase', room: { name: 'Séjour', floorType: 'parquet' } });
  for (const r of [/Preserve the original camera/, /ABSOLUTE LOCK/, /LED cove/, /television/, /Cameroonian/]) assert.match(prompt, r);
  assert.doesNotMatch(prompt, /Avoid people|flat matte|Upgrade materials and light only/);
  assert.equal(tags.styling, 'showcase');
});
test('Extérieur vitrine : voitures, jardin, matériaux premium, ouvertures conservées', () => {
  const { prompt } = AiPrompt.build({ kind: 'exterior', styling: 'showcase', city: 'yaounde' });
  for (const r of [/premium cars/, /travertine cladding/, /Black African people/, /open bay stays open/]) assert.match(prompt, r);
  assert.doesNotMatch(prompt, /Avoid people/);
});
test('Salle d’eau sans personne ; plans 2D jamais mis en scène ; mode sobre conservé', () => {
  assert.doesNotMatch(AiPrompt.build({ kind: 'interior', styling: 'showcase', room: { name: 'Toilettes' } }).prompt, /Black African/);
  assert.doesNotMatch(AiPrompt.build({ kind: 'plan2d', styling: 'showcase' }).prompt, /Black African|cars/);
  assert.match(AiPrompt.build({ kind: 'interior' }).prompt, /Avoid people/);
});
test('Photoréalisation : vitrine par défaut, sobre si le projet le demande', () => {
  const item = { name: 'r1', exterior: false }, rooms = [{ id: 'r1', name: 'Séjour', bounds: { xMin: 0, xMax: 4, zMin: 0, zMax: 4 } }];
  assert.match(AiEnhance.promptFor(item, { rooms, walls: [] }).prompt, /ABSOLUTE LOCK/);
  assert.doesNotMatch(AiEnhance.promptFor(item, { rooms, walls: [], config: { aiStyling: 'sober' } }).prompt, /ABSOLUTE LOCK/);
});
