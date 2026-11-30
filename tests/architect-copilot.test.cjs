'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ArchitectCopilot = require('../js/architectCopilot.js');

function makeSampleProject(overrides = {}) {
  return {
    meta: { name: 'Villa Tropicale Test', floors: 1 },
    config: { wallHeight: 2.9 },
    walls: [
      { id: 'w1', x1: 0, z1: 0, x2: 10, z2: 0 },
      { id: 'w2', x1: 10, z1: 0, x2: 10, z2: 8 }
    ],
    openings: [
      { id: 'd1', type: 'door', width: 0.9, height: 2.1 },
      { id: 'win1', type: 'window', width: 1.5, height: 1.2 },
      { id: 'win2', type: 'window', width: 1.5, height: 1.2 }
    ],
    rooms: [
      { id: 'r1', name: 'Séjour', type: 'living', width: 6, depth: 5 },
      { id: 'r2', name: 'Chambre 1', type: 'bedroom', area: 14 }
    ],
    ...overrides
  };
}

test('ArchitectCopilot — exposition complète de l’API unifiée (Lot 2)', () => {
  assert.equal(typeof ArchitectCopilot.CONFIG, 'object');
  assert.equal(ArchitectCopilot.CONFIG.name, 'ArchiCam AI');
  assert.equal(ArchitectCopilot.CONFIG.version, '2.0');
  assert.equal(ArchitectCopilot.CONFIG.currency, 'FCFA');
  assert.equal(ArchitectCopilot.CONFIG.climateContext, 'tropical-cameroun');
  assert.ok(ArchitectCopilot.CONFIG.themes.light.primary);
  assert.ok(ArchitectCopilot.CONFIG.themes.dark.primary);

  for (const fn of [
    'analyze',
    'suggest',
    'generateSuggestions',
    'updateSuggestions',
    'calculateMetrics',
    'checkCompliance',
    'suggestImprovements',
    'sendMessage',
    'addMessage',
    'clearConversation',
    'saveConversation',
    'loadConversation',
    'clearHistory',
    'toggle',
    'open',
    'getState',
    'setTheme',
    'handleKeyboard'
  ]) {
    assert.equal(typeof ArchitectCopilot[fn], 'function', `${fn} doit être une fonction`);
  }
});

test('ArchitectCopilot — calculateMetrics sur projet vide et projet chiffré', () => {
  const empty = ArchitectCopilot.calculateMetrics({});
  assert.deepEqual(empty, {
    wallsCount: 0,
    roomsCount: 0,
    doorsCount: 0,
    windowsCount: 0,
    habitableM2: 0,
    wallHeight: 2.8,
    glazingM2: 0,
    glazingRatioPct: 0,
    hasStyleBible: false
  });

  const m = ArchitectCopilot.calculateMetrics(makeSampleProject({ styleBible: { paletteName: 'Calm Luxury' } }));
  assert.equal(m.wallsCount, 2);
  assert.equal(m.roomsCount, 2);
  assert.equal(m.doorsCount, 1);
  assert.equal(m.windowsCount, 2);
  assert.equal(m.habitableM2, 44);
  assert.equal(m.wallHeight, 2.9);
  assert.equal(m.glazingM2, 3.6);
  assert.equal(m.glazingRatioPct, 8);
  assert.equal(m.hasStyleBible, true);
});

test('ArchitectCopilot — analyze et alias mettent à jour state.suggestions', () => {
  const projLowLight = makeSampleProject();
  const s1 = ArchitectCopilot.analyze(projLowLight);
  assert.ok(Array.isArray(s1) && s1.length >= 2);
  assert.ok(s1.some(s => s.type === 'bioclimatic'));
  assert.ok(s1.some(s => s.type === 'light' && s.priority === 'medium'));
  assert.ok(s1.some(s => s.type === 'reproducibility'));
  assert.deepEqual(ArchitectCopilot.getState().suggestions, s1);

  for (const alias of ['suggest', 'generateSuggestions', 'updateSuggestions', 'checkCompliance', 'suggestImprovements']) {
    const res = ArchitectCopilot[alias](projLowLight);
    assert.deepEqual(res, s1, `Alias ${alias} doit renvoyer la même analyse`);
  }

  const projWellLitWithBible = makeSampleProject({
    styleBible: { paletteName: 'Sauge & Pierre' },
    openings: [
      { id: 'd1', type: 'door', width: 0.9, height: 2.1 },
      { id: 'win1', type: 'window', width: 4, height: 2.2 }
    ]
  });
  const s2 = ArchitectCopilot.analyze(projWellLitWithBible);
  assert.equal(s2.some(s => s.type === 'light'), false, 'Pas d’alerte éclairage si ratio vitrage >= 17 %');
  assert.equal(s2.some(s => s.type === 'reproducibility'), false, 'Pas d’alerte Bible si styleBible présente');
});

test('ArchitectCopilot — gestion conversation, thème et neutralisation Ctrl+K en mode Node', async () => {
  ArchitectCopilot.clearConversation();
  assert.equal(ArchitectCopilot.loadConversation().length, 0);

  const count1 = ArchitectCopilot.addMessage('user', 'Quel budget estimatif en FCFA ?');
  assert.equal(count1, 1);
  const sent = await ArchitectCopilot.sendMessage('Ajoute une véranda de 12 m2');
  assert.equal(sent, false, 'Sans UI __archicamAssistant dans Node, sendMessage renvoie false');
  assert.equal(ArchitectCopilot.loadConversation().length, 2);
  assert.equal(ArchitectCopilot.loadConversation()[1].text, 'Ajoute une véranda de 12 m2');

  ArchitectCopilot.saveConversation();
  ArchitectCopilot.clearHistory();
  assert.equal(ArchitectCopilot.loadConversation().length, 0);

  ArchitectCopilot.setTheme('dark');
  assert.equal(ArchitectCopilot.getState().theme, 'dark');
  ArchitectCopilot.setTheme('invalid-theme');
  assert.equal(ArchitectCopilot.getState().theme, 'dark');
  ArchitectCopilot.setTheme('light');
  assert.equal(ArchitectCopilot.getState().theme, 'light');

  assert.equal(ArchitectCopilot.toggle(), false);
  assert.equal(ArchitectCopilot.open(), false);
  assert.equal(ArchitectCopilot.handleKeyboard({ ctrlKey: true, key: 'k' }), false);
});
