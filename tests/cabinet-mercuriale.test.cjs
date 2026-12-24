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

const CabinetPrices = require('../js/cabinetPrices.js');
const sheet = extra => ({ price: 3000, unit: 'm²', status: 'valide', source: 'Devis Test', date: '2026-12-20', city: 'douala', labour: 'comprise', label: 'Enduit', ...extra });
const withCabinet = (mercuriale, run) => { CostEstimate.setCabinetMercuriale(mercuriale); try { return run(); } finally { CostEstimate.setCabinetMercuriale(null); } };
const inTmp = run => { const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-prix-')); try { run(tmp); } finally { fs.rmSync(tmp, { recursive: true, force: true }); } };

test('Prix du cabinet : enregistrés avec leur provenance, un prix validé exige une source et une date', () => inTmp(tmp => {
  const saved = cabinetStore.saveMercuriale(tmp, { prices: {}, items: { 'enduit-interieur': sheet(), blockPrice20: sheet({ price: 480, unit: 'u' }), blockPrice15: sheet({ price: 390, unit: 'u', status: 'a-valider' }) } });
  assert.deepEqual(saved.items['enduit-interieur'], sheet());
  assert.deepEqual(saved.prices, { blockPrice20: 480 }, 'un prix à valider n’est pas un tarif');
  for (const [bad, reason] of [[{ source: '' }, /source/], [{ date: '' }, /date/], [{ date: '2026-02-31' }, /date/], [{ price: 0 }, /montant/], [{ price: '12' }, /montant/], [{ unit: 'kg' }, /unité/], [{ status: 'ok' }, /statut/]]) {
    assert.throws(() => cabinetStore.saveMercuriale(tmp, { prices: {}, items: { plinthes: sheet(bad) } }), reason);
  }
  assert.throws(() => cabinetStore.saveMercuriale(tmp, { items: JSON.parse('{"__proto__":{"price":1}}') }), /identifiant/);
  assert.deepEqual(cabinetStore.readMercuriale(tmp), saved, 'un refus ne modifie rien');
  // Ancien format d'envoi : les fiches restent, sauf le tarif contredit.
  const old = cabinetStore.saveMercuriale(tmp, { prices: { blockPrice20: 500 } });
  assert.deepEqual(Object.keys(old.items).sort(), ['blockPrice15', 'enduit-interieur']);
  assert.deepEqual(old.prices, { blockPrice20: 500 });
}));

test('Prix du cabinet : une fiche abîmée n’efface pas les autres', () => inTmp(tmp => {
  fs.mkdirSync(path.join(tmp, '.cabinet'));
  fs.writeFileSync(path.join(tmp, '.cabinet', 'mercuriale.json'), JSON.stringify({ prices: { blockPrice20: 480 }, items: { plinthes: { price: 'x' }, dallage: sheet() } }));
  const read = cabinetStore.readMercuriale(tmp);
  assert.deepEqual(Object.keys(read.items), ['dallage']);
  assert.equal(read.prices.blockPrice20, 480);
}));

test('Calculateur : seul un prix validé, dans la bonne unité, chiffre un poste ; l’enveloppe ne bouge pas', () => {
  const base = CostEstimate.estimate(villa, villa.estimate), find = (e, id) => e.materials.find(m => m.id === id);
  assert.equal(find(base, 'enduit-interieur').cost, null);
  withCabinet({ prices: {}, items: { 'enduit-interieur': sheet(), 'enduit-facade': sheet({ status: 'a-valider' }), plinthes: sheet() } }, () => {
    const e = CostEstimate.estimate(villa, villa.estimate), done = find(e, 'enduit-interieur');
    assert.equal(done.cost, done.quantity * 3000);
    assert.equal(done.source, 'Cabinet : Devis Test, 20/12/2026, Douala, main-d’œuvre comprise');
    assert.equal(find(e, 'enduit-facade').cost, null, 'à valider');
    assert.equal(find(e, 'plinthes').cost, null, 'm² au lieu de ml');
    assert.equal(e.coverage.pricedCount, base.coverage.pricedCount + 1);
    assert.ok(Math.abs(e.coverage.total - base.coverage.total - done.cost) < 0.01);
    for (const key of ['total', 'overall', 'lots', 'phases']) assert.deepEqual(e[key], base[key], key);
  });
});

test('Calculateur : le tarif du cabinet s’applique aux projets déjà enregistrés, pas à un prix saisi exprès', () => {
  const stored = CostEstimate.settings({}); // repères publics figés par les anciennes versions
  withCabinet({ prices: { blockPrice20: 480, concretePrice: 90000 } }, () => {
    assert.equal(CostEstimate.projectSettings(villa, stored).blockPrice20, 480);
    assert.equal(CostEstimate.projectSettings(villa, stored).structure.concretePrice, 90000);
    assert.equal(CostEstimate.projectSettings(villa, { ...stored, blockPrice20: 450 }).blockPrice20, 450);
    const saved = CostEstimate.storedSettings(villa, CostEstimate.projectSettings(villa, { ...stored, blockPrice15: 400 }));
    assert.equal(saved.blockPrice20, undefined, 'le tarif courant n’est pas figé');
    assert.equal(saved.structure.concretePrice, undefined);
    assert.equal(saved.blockPrice15, 400);
    assert.ok(require('../server/context.js').estimateSettingsValid(saved));
  });
});

test('Liste des prix : tous les postes du projet une fois, propositions jamais validées', () => {
  const estimate = CostEstimate.estimate(villa, villa.estimate), rows = CabinetPrices.rows(estimate, { prices: { blockPrice20: 480 }, items: { ancien: sheet({ label: 'Poste ancien' }) } });
  const ids = rows.map(r => r.id);
  assert.equal(new Set(ids).size, ids.length);
  estimate.materials.forEach(m => assert.ok(ids.includes(m.priceId), m.label));
  Object.keys(cabinetStore.MERCURIALE_FIELDS).forEach(key => assert.ok(ids.includes(key), key));
  assert.equal(rows.find(r => r.id === 'ancien').label, 'Poste ancien');
  assert.equal(rows.find(r => r.id === 'blockPrice20').item.price, 480);
  const proposed = rows.map(r => CabinetPrices.suggestion(r.id, r.unit)).filter(Boolean);
  assert.ok(proposed.length > 5);
  proposed.forEach(p => { assert.equal(p.status, 'a-valider'); assert.match(p.source, /non vérifiée/); });
  assert.equal(CabinetPrices.suggestion('dallage', 'm³'), null);
  assert.match(CabinetPrices.problem(sheet({ source: ' ' })), /source/);
  assert.equal(CabinetPrices.problem(sheet()), null);
});

test('Documents remis au client ou aux entreprises : aucun prix interne du cabinet', async () => {
  const items = Object.fromEntries(CostEstimate.estimate(villa, villa.estimate).materials.filter(m => m.internal).map(m => [m.priceId, sheet({ price: 7777, unit: m.unit })]));
  await withCabinet({ prices: {}, items }, () => {
    const e = CostEstimate.estimate(villa, villa.estimate);
    assert.ok(e.materials.every(m => CostEstimate.isPriced(m)));
    const DevisPdf = require('../js/devisPdf.js');
    assert.doesNotMatch(JSON.stringify(DevisPdf.buildMetreModel ? DevisPdf.buildMetreModel(villa, e, {}) : DevisPdf.buildModel(villa, e, {})), /7777|Devis Test/);
  });
  assert.match(fs.readFileSync(path.join(__dirname, '../js/planBook.js'), 'utf8'), /isPriced\(m\) && !m\.internal/);
});

test('Alerte d’écart : poste par poste contre prix au m²', () => {
  const base = CostEstimate.estimate(villa, villa.estimate), internal = base.materials.filter(m => m.internal);
  const works = base.lots.slice(0, 2), envelope = key => works.reduce((sum, lot) => sum + lot[key], 0);
  const known = base.coverage.total;
  // Répartit un montant visé sur les postes à tarifer, pour placer le total où l'on veut.
  const check = (target, skip = 0, labour = 'comprise') => {
    const list = internal.slice(skip), each = (target - known) / list.length;
    const items = Object.fromEntries(list.map(m => [m.priceId, sheet({ price: each / m.quantity, unit: m.unit, labour })]));
    return withCabinet({ prices: {}, items }, () => CostEstimate.crossCheck(CostEstimate.estimate(villa, villa.estimate)));
  };
  assert.deepEqual([envelope('low'), envelope('high')].map(Math.round), [CostEstimate.crossCheck(base).low, CostEstimate.crossCheck(base).high].map(Math.round));
  assert.equal(CostEstimate.crossCheck(base).state, 'incomplet', 'peu de prix : l’écart est normal');
  assert.equal(CostEstimate.crossCheck(base).alert, false);
  assert.equal(check(envelope('mid')).state, 'proche');
  assert.equal(check(envelope('mid')).alert, false);
  assert.equal(check(envelope('low') * 0.7).state, 'bas');
  assert.equal(check(envelope('high') * 1.4).state, 'haut');
  assert.equal(check(envelope('high') * 1.4, 3).state, 'haut', 'trop haut même incomplet');
  assert.equal(check(envelope('mid'), 3).state, 'serre');
  assert.equal(check(envelope('mid')).withoutLabour, base.coverage.pricedCount, 'repères publics : main-d’œuvre non indiquée');
  const { largest } = check(envelope('high') * 1.4);
  assert.ok(largest.length === 3 && largest[0].cost >= largest[1].cost);
  assert.equal(CostEstimate.crossCheck(CostEstimate.estimate({}, {})).state, 'vide');
});
