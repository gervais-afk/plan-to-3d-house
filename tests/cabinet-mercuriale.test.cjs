const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const cabinetStore = require('../server/cabinetStore.js');
const CostEstimate = require('../js/costEstimate.js');
const SiteVrd = require('../js/siteVrd.js');

const villa = JSON.parse(fs.readFileSync(path.join(__dirname, '../projects/villa-serena/project.json'), 'utf8'));

test('cabinetStore lit, enregistre atomiquement et réinitialise .cabinet/mercuriale.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-merc-'));
  try {
    const empty = cabinetStore.readMercuriale(tmp);
    assert.equal(empty.custom, false);
    assert.deepEqual(empty.prices, {});

    const saved = cabinetStore.saveMercuriale(tmp, {
      city: 'yaounde',
      prices: { blockPrice20: 500, concretePrice: 90000, fenceWallPrice: 22000 }
    });
    assert.equal(saved.custom, true);
    assert.equal(saved.city, 'yaounde');
    assert.equal(saved.prices.blockPrice20, 500);
    assert.equal(saved.prices.concretePrice, 90000);
    assert.equal(saved.prices.fenceWallPrice, 22000);

    assert.throws(() => cabinetStore.saveMercuriale(tmp, { prices: { blockPrice20: -5 } }), /Tarif invalide/);

    const reset = cabinetStore.saveMercuriale(tmp, { reset: true });
    assert.equal(reset.custom, false);
    assert.deepEqual(reset.prices, {});
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CostEstimate applique la mercuriale du cabinet sur bordereau, BA/HA et VRD sans casser les défauts', () => {
  CostEstimate.setCabinetMercuriale(null);
  const baseEst = CostEstimate.estimate(villa, {});
  assert.equal(baseEst.settings.blockPrice20, CostEstimate.DEFAULTS.blockPrice20);

  CostEstimate.setCabinetMercuriale({
    city: 'yaounde',
    prices: { blockPrice20: 520, concretePrice: 88000, fenceWallPrice: 25000 }
  });
  try {
    const withSite = { ...villa, site: SiteVrd.suggestSite(villa) };
    const est = CostEstimate.estimate(withSite, {});
    assert.equal(est.settings.city, 'yaounde');
    assert.equal(est.settings.blockPrice20, 520);
    assert.equal(est.settings.structure.concretePrice, 88000);
    const p20 = est.materials.find(m => m.id === 'parpaing-20');
    assert.equal(p20.unitPrice, 520);
    assert.equal(p20.source, 'Mercuriale cabinet');
    const vrdFence = est.vrd.items.find(i => i.id === 'vrd-cloture');
    assert.equal(vrdFence.unitPrice, 25000);
  } finally {
    CostEstimate.setCabinetMercuriale(null);
  }
});
