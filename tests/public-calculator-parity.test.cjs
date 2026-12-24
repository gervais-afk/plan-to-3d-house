const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const Public = require('./fixtures/public-calculator/moteur.js');
const C = require('../js/costEstimate.js');
const Bridge = require('../js/calculatorBridge.js');
const { estimateSettingsValid } = require('../server/context.js');

const plan = (hab, ann, levels = 1) => ({
  config: { wallHeight: 2.8 }, walls: [],
  rooms: [
    ...Array.from({ length: levels }, (_, level) => ({ id: `h${level}`, name: 'Hall', level, habitable: true, bounds: { xMin: 0, xMax: 10, zMin: 0, zMax: hab / levels / 10 } })),
    { id: 'a', name: 'Terrasse', level: 0, habitable: false, bounds: { xMin: 0, xMax: 10, zMin: 20, zMax: 20 + ann / 10 } }
  ]
});
const state = extra => ({ profile: 'lefisk', city: 'douala', standing: 'moy', hab: 110, ann: 15, niv: 1, roof: 'none', studies: false, ext: false, land: 'none', larea: 0, tva: false, ...extra });
const linkOf = st => `${Bridge.PUBLIC_URL}?${new URLSearchParams({ ...st, studies: st.studies ? '1' : '0', ext: st.ext ? '1' : '0', tva: st.tva ? '1' : '0' })}`;
const studioCentral = st => {
  const e = C.estimate(plan(st.hab, st.ann, st.niv), Bridge.parseLink(linkOf(st)).settings);
  return e.overall ? e.overall.mid : e.total.mid;
};
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1, `${label} : public ${a} / atelier ${b}`);

test('La copie de référence du moteur public est à jour quand son dossier est présent', t => {
  const live = path.resolve(__dirname, '../../archicam-calculateur-fcfa/moteur.js');
  if (!fs.existsSync(live)) return t.skip('dossier du calculateur public absent de cette machine');
  const text = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(text(path.join(__dirname, 'fixtures/public-calculator/moteur.js')), text(live), 'recopier moteur.js dans tests/fixtures/public-calculator/');
});

test('Chaque identifiant fait l’aller-retour entre calculateur public et atelier', () => {
  const lists = { city: Public.CITIES.map(c => c.id), roof: Object.keys(Public.ROOFS).filter(id => id !== 'none'), land: Object.keys(Public.LANDS).filter(id => id !== 'none') };
  for (const [kind, ids] of Object.entries(lists)) for (const id of ids) assert.equal(Bridge.toPublic(kind, Bridge.toStudio(kind, id)), id, `${kind}:${id}`);
  for (const [profile, p] of Object.entries(Public.PROFILES)) for (const s of p.standings) {
    assert.equal(Bridge.toPublic('standing', Bridge.toStudio('standing', s.id, profile), profile), s.id, `${profile}:${s.id}`);
  }
  // Et la page publique accepte les identifiants de l'atelier.
  for (const [profile, p] of Object.entries(C.PROFILES)) for (const id of Object.keys(p.standings)) assert.ok(Public.standingOf(profile, Public.normalizeId('standing', id, profile)), `${profile}:${id}`);
  for (const id of Object.keys(C.CITIES)) assert.equal(Public.normalizeId('city', id), Bridge.toPublic('city', id));
  for (const id of Object.keys(C.ROOFS)) assert.equal(Public.normalizeId('roof', id), Bridge.toPublic('roof', id));
  for (const id of Object.keys(C.LAND)) assert.equal(Public.normalizeId('land', id), Bridge.toPublic('land', id));
  assert.equal(Bridge.toStudio('city', 'constructor'), null);
});

test('Prix, coefficients, taxes et constantes sont identiques des deux côtés', () => {
  assert.equal(Public.EUR_PARITY_XAF, C.EUR_PARITY_XAF);
  assert.equal(Public.TVA_RATE, C.VAT);
  assert.deepEqual([Public.ANN_W, Public.GO, Public.ALEA], [C.DEFAULTS.annexWeight, C.DEFAULTS.grossShare, C.DEFAULTS.contingency]);
  assert.ok(Math.abs(Public.LOW - (1 - C.DEFAULTS.rangeLow)) < 1e-9 && Math.abs(Public.HIGH - (1 + C.DEFAULTS.rangeHigh)) < 1e-9);
  for (const c of Public.CITIES) {
    const s = C.CITIES[Bridge.toStudio('city', c.id)];
    assert.equal(s.k, c.k, c.id);
    assert.deepEqual([s.permit?.perM2, s.permit?.share], [c.permit?.t === 'm2' ? c.permit.v : undefined, c.permit?.t === 'pct' ? c.permit.v : undefined], c.id);
  }
  for (const [id, r] of Object.entries(Public.ROOFS)) if (id !== 'none') assert.equal(C.ROOFS[Bridge.toStudio('roof', id)].price, r.p, id);
  for (const [id, l] of Object.entries(Public.LANDS)) if (id !== 'none') { const z = C.LAND[Bridge.toStudio('land', id)]; assert.deepEqual([z.low, z.high], [l.min, l.max]); }
});

test('Même total central pour chaque barème, standing et ville', () => {
  for (const [profile, p] of Object.entries(Public.PROFILES)) for (const s of p.standings) for (const c of Public.CITIES) {
    const st = state({ profile, standing: s.id, city: c.id });
    near(Public.compute(st).total, studioCentral(st), `${profile}/${s.id}/${c.id}`);
  }
});

test('TVA 19,25 % : même assiette, hors terrain et hors taxe de permis', () => {
  for (const city of ['douala', 'yaounde', 'kribi']) {
    const st = state({ profile: 'spec', standing: 'haut', city, tva: true, studies: true, ext: true, land: 'peri', larea: 400, hab: 200, niv: 2 });
    const e = Public.compute(st);
    near(e.total, studioCentral(st), `spec TVA ${city}`);
    near(e.tva, (e.total - e.land - e.permit) * 0.1925 / 1.1925, 'assiette');
  }
});

test('Toiture : repère déjà compris dans le prix au m², jamais ajouté au total', () => {
  for (const roof of Object.keys(Public.ROOFS)) {
    const st = state({ roof }), e = Public.compute(st);
    assert.equal(e.roof, 0);
    assert.equal(e.total, Public.compute(state()).total, roof);
    near(e.total, studioCentral(st), roof);
  }
  // L'ancien comportement reste possible, sur réglage explicite de config.js.
  const added = Public.compute(state({ roof: 'dalle' }), { roofMode: 'ajoutee' });
  assert.equal(added.total - Public.compute(state()).total, 117.5 * 28000);
});

test('Lien d’un prospect : bornes, valeurs inconnues et réglages enregistrables', () => {
  const r = Bridge.parseLink(`Bonjour, voici mon estimation ${linkOf(state({ standing: 'tres', city: 'buea', roof: 'prelaque', land: 'central', larea: 500 }))} merci`);
  assert.deepEqual([r.settings.standing, r.settings.city, r.settings.roofType, r.settings.landZone, r.settings.plotArea], ['tres-haut', 'buea', 'prelaquee', 'centre', 500]);
  assert.deepEqual(r.surfaces, { habitable: 110, annexes: 15, levels: 1, basement: false });
  assert.ok(estimateSettingsValid(C.settings(r.settings)));
  const odd = Bridge.parseLink('https://x.test/?profile=lefisk&hab=9e9&city=__proto__&standing=zzz&tva=1');
  assert.equal(odd.surfaces.habitable, 2000);
  assert.equal(odd.warnings.length, 3);
  assert.equal(odd.settings.city, undefined);
  assert.throws(() => Bridge.parseLink('https://calculateur.archicam-ai.com/'), /calculateur/);
  assert.throws(() => Bridge.parseLink('?profile=toString&hab=10'), /inconnue/);
  const back = Bridge.parseLink(Bridge.buildLink(C.settings(r.settings), r.surfaces));
  assert.deepEqual(back.settings, r.settings);
});

test('Étages et sous-sol : même total des deux côtés, sous-sol signalé et jamais chiffré', () => {
  for (const niv of [1, 2, 3, 4]) {
    const st = state({ hab: 320, niv });
    near(Public.compute(st).total, studioCentral(st), `niveaux ${niv}`);
    const link = `${linkOf(st)}&ss=1`, r = Bridge.parseLink(link);
    assert.deepEqual([r.surfaces.levels, r.surfaces.basement], [niv, true]);
    assert.match(r.warnings.join(' '), /sous-sol/);
    assert.deepEqual(Bridge.parseLink(Bridge.buildLink(C.settings(r.settings), r.surfaces)).surfaces, r.surfaces);
    assert.equal(Public.compute({ ...st, ss: true }).total, Public.compute(st).total);
  }
  assert.deepEqual([null, '', 'abc', '-3', '9', '3'].map(Public.normalizeNiv), [1, 1, 1, 1, 4, 3]);
  assert.deepEqual([null, '', 'abc', '-3', '9', '3'].map(niv => Bridge.parseLink(`?profile=lefisk&hab=100&niv=${niv}`).surfaces.levels), [1, 1, 1, 1, 4, 3]);
  assert.equal(Public.levelsLabel({ niv: 3, ss: true }), 'R+2 avec sous-sol');
  assert.equal(Public.levelsLabel({ niv: 1, ss: false }), 'plain-pied');
});

test('Le serveur accepte les réglages complets de l’estimation et refuse les clés inconnues', () => {
  assert.equal(estimateSettingsValid(C.settings({ structure: { stirrupDiameter: 8 } })), true);
  assert.equal(estimateSettingsValid({ structure: { concretePrice: 'x' } }), false);
  assert.equal(estimateSettingsValid({ structure: { inconnu: 1 } }), false);
  assert.equal(estimateSettingsValid({ structure: [] }), false);
});

test('Réponse du webhook : un refus explicite déclenche le repli, un doublon non', () => {
  assert.equal(Public.leadAccepted(true, '{"ok":true}'), true);
  assert.equal(Public.leadAccepted(true, 'OK'), true);
  assert.equal(Public.leadAccepted(true, '{"ok":false,"reason":"plafond"}'), false);
  assert.equal(Public.leadAccepted(true, '{"status":"error"}'), false);
  assert.equal(Public.leadAccepted(true, '{"ok":false,"reason":"doublon"}'), true);
  assert.equal(Public.leadAccepted(false, ''), false);
});
