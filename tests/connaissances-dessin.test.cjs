// Les fiches de dessin et le code restent d'accord.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const K = require('../server/drawingKnowledge.js');
const cards = fs.readdirSync(K.DIR).filter(f => f.endsWith('.md') && f !== 'README.md');
const all = cards.map(f => fs.readFileSync(path.join(K.DIR, f), 'utf8')).join('\n');

test('Chaque fiche a sa section « En bref », courte, et sa place dans le sommaire', () => {
  const index = fs.readFileSync(path.join(K.DIR, 'README.md'), 'utf8');
  for (const f of cards) {
    const b = K.brief(f.replace('.md', ''));
    assert.ok(b.length > 80 && b.length < 700, `${f} : ${b.length} caractères`);
    assert.ok(index.includes(`(${f})`), `${f} absent du sommaire`);
  }
  assert.deepEqual(K.SUBJECTS.map(([n]) => `${n}.md`).sort(), cards.slice().sort());
});

test('Tout contrôle du code est expliqué dans une fiche, et inversement', () => {
  const code = ['structureSheet', 'sheetChecks'].map(f => fs.readFileSync(path.join(__dirname, `../server/${f}.js`), 'utf8')).join('\n');
  const inCode = new Set([...code.matchAll(/(?:say\(|id: )'([a-z-]+)'/g)].map(m => m[1]));
  const inCards = new Set([...all.matchAll(/^\| `([a-z-]+)` \|/gm)].map(m => m[1]));
  assert.deepEqual([...inCode].sort(), [...inCards].sort());
});

test('L’assistant reçoit les règles qui touchent la question, et rien sinon', () => {
  const t = K.forQuestion('Que vérifier sur mon plan de coffrage et la trémie de l’escalier ?');
  assert.match(t, /coffrage :/); assert.match(t, /escalier :/); assert.match(t, /ne jamais dimensionner/);
  assert.ok(t.length < 2200);
  assert.equal(K.forQuestion('Bonjour'), '');
});
