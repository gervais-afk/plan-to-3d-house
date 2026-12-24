const assert = require('node:assert/strict');
const { test } = require('node:test');
const celluleSure = require('../docs/apps-script/celluleSure.js');

test('Feuille des demandes : aucune saisie du visiteur ne devient une formule', () => {
  for (const value of ['=IMPORTXML("http://x")', '+237 695 35 34 02', '-1+1', '@SUM(A1)', '\t=1+1', '\r\n=1', ' =1', '＝1+1', "'=1"]) {
    assert.match(celluleSure(value), /^'/, JSON.stringify(value));
  }
  assert.equal(celluleSure('Awa Ngono'), 'Awa Ngono');
  assert.equal(celluleSure(68585000), 68585000);
  assert.equal(celluleSure(-5), -5);
  assert.equal(celluleSure(NaN), '');
  assert.equal(celluleSure(null), '');
  assert.equal(celluleSure('a'.repeat(900)).length, 300);
});
