const test = require('node:test');
const assert = require('node:assert/strict');
const ArchitectCopilot = require('../js/architectCopilot');

test('ArchitectCopilot unifié analyse un projet tropical en FCFA et détecte la Bible de Style', () => {
  const sample = {
    config: { wallHeight: 2.6 },
    walls: [
      { id: 'w1', x1: 0, y1: 0, x2: 10, y2: 0 },
      { id: 'w2', x1: 10, y1: 0, x2: 10, y2: 8 }
    ],
    openings: [
      { id: 'd1', type: 'door', width: 0.78 },
      { id: 'f1', type: 'window', width: 1.2, height: 1.3 }
    ],
    rooms: [
      { id: 'r1', name: 'Séjour', width: 6, depth: 5 },
      { id: 'r2', name: 'Chambre 1', width: 4, depth: 4 }
    ]
  };

  const metrics = ArchitectCopilot.calculateMetrics(sample);
  assert.equal(metrics.roomsCount, 2);
  assert.equal(metrics.habitableM2, 46);
  assert.equal(metrics.hasStyleBible, false);

  const suggestions = ArchitectCopilot.analyze(sample);
  assert.ok(Array.isArray(suggestions) && suggestions.length >= 3);
  assert.ok(suggestions.some(s => s.type === 'bioclimatic'), 'signale la HSP tropicale');
  assert.ok(suggestions.some(s => s.type === 'pmr'), 'signale la porte < 0.85 m');
  assert.ok(suggestions.some(s => s.type === 'reproducibility'), 'signale la Bible de Style absente');
  assert.equal(ArchitectCopilot.CONFIG.currency, 'FCFA');
  assert.equal(ArchitectCopilot.handleKeyboard(), false, 'ne capture plus Ctrl+K');
});
