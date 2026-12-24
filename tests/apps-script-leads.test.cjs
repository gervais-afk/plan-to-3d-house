const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const code = fs.readFileSync(path.join(__dirname, '../docs/apps-script/Code.gs'), 'utf8')
  .replace("const NOTIFY_EMAIL = '';", "const NOTIFY_EMAIL = 'cabinet@exemple.cm';");

// Faux services Google : aucune demande ne quitte la machine.
function google({ sheetFails = 0, mailFails = false, prefilled = 0, copyFails = false, propsFail = false } = {}) {
  const g = { rows: [], mails: [], cache: new Map(), props: new Map(), locked: false, sheetFails, mailFails };
  g.lien = new Map(); // colonne P : ligne → formule
  g.menu = new Map(); // colonne Q : ligne → liste déroulante
  g.maxRows = Math.max(prefilled, 30);
  for (let i = 2; i <= prefilled; i++) { g.lien.set(i, `=LIEN(C${i})`); g.menu.set(i, 'liste'); }
  const sheet = {
    getLastRow: () => Math.max(g.rows.length, ...g.lien.keys()),
    getMaxRows: () => g.maxRows, getMaxColumns: () => 26, insertRowsAfter: (_, n) => { g.maxRows += n; }, setFrozenRows() {},
    getRange: (row, col, height = 1) => {
      assert.ok(row + height - 1 <= g.maxRows, 'hors de la feuille');
      return {
        getValues: () => Array.from({ length: height }, (_, i) => [g.rows[row - 1 + i]?.[col - 1] ?? '']),
        setValues([r]) { assert.equal(col, 1); if (g.sheetFails > 0 && row > 1) { g.sheetFails--; throw new Error('feuille'); } g.rows[row - 1] = Array.from(r); return this; },
        setFontWeight() {}, getValue: () => '', getFormula: () => g.lien.get(row) ?? '', getDataValidation: () => g.menu.get(row) ?? null,
        copyTo(cible, type) { if (copyFails) throw new Error('copie'); cible.recevoir(type, row); },
        recevoir(type, source) { if (type === 'formule') g.lien.set(row, g.lien.get(source).replace(source, row)); else g.menu.set(row, g.menu.get(source)); }
      };
    }
  };
  const context = vm.createContext({
    console: { error() {}, log() {} },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => (g.locked = true), releaseLock: () => { g.locked = false; } }) },
    CacheService: { getScriptCache: () => ({
      get: k => g.cache.get(k) ?? null,
      put: (k, v, s) => { assert.ok(s <= 21600 && k.length <= 250); g.cache.set(k, v); }
    }) },
    PropertiesService: { getScriptProperties: () => propsFail ? (() => { throw new Error('autorisation'); })() : ({ getProperty: k => g.props.get(k) ?? null, setProperty: (k, v) => g.props.set(k, v) }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
      computeDigest: (_, t) => crypto.createHash('sha256').update(t).digest(),
      base64EncodeWebSafe: b => Buffer.from(b).toString('base64url')
    },
    SpreadsheetApp: { CopyPasteType: { PASTE_FORMULA: 'formule', PASTE_DATA_VALIDATION: 'menu' }, getActiveSpreadsheet: () => ({ getSheets: () => [sheet] }), flush() {} },
    MailApp: { getRemainingDailyQuota: () => 100, sendEmail: m => { assert.equal(g.locked, false); if (g.mailFails) throw new Error('mail'); g.mails.push(m); } }
  });
  vm.runInContext(code, context);
  g.testerAlerte = () => context.testerAlerte();
  g.post = body => JSON.parse(context.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }));
  return g;
}

const demande = (lead = {}, extra = {}) => ({
  source: 'archicam-calculateur-fcfa-v2', ts: '2026-12-24T06:33:11.047Z',
  lead: { name: 'Awa Ngono', contact: '6 70 00 00 00', city: 'Douala', ...lead },
  params: { profile: 'lefisk', standing: 'moy', hab: 110, ann: 15, niv: 1, tva: false },
  estimate: { total: 37776250, low: 33998625, high: 43442688, months: [6, 8] },
  url: 'https://calculateur.archicam-ai.com/?profile=lefisk&city=douala&hab=110&ann=15&standing=moy&niv=1&tva=0', ...extra
});

test('Une demande normale remplit les colonnes A à O et prévient le cabinet', () => {
  const g = google();
  assert.deepEqual(g.post(demande()), { ok: true });
  const [entetes, r] = g.rows;
  assert.equal(entetes.length, 15);
  assert.equal(r.length, 15);
  assert.deepEqual(r.slice(1), ['Awa Ngono', "'6 70 00 00 00", 'Douala', 'lefisk', 'moy', 110, 15, 'Plain-pied', 'Non', 37776250, 33998625, 43442688, "'6 - 8", demande().url]);
  assert.match(g.mails[0].body, /wa\.me\/237670000000/);
  assert.match(g.mails[0].body, /37 776 250 FCFA/);
  assert.equal(g.mails[0].replyTo, undefined);
});

test('Aucune saisie du visiteur ne devient une formule', () => {
  for (const v of ['=IMPORTXML("http://x")', '+237 695 35 34 02', '-1+1000', '@SUM(A1:A9)', '\t=1+1000', '\r\n=1+1000', '＝1+1000', "'=1+1000"]) {
    const g = google();
    const x = demande({ name: v, contact: v, city: v });
    Object.assign(x.params, { profile: v, standing: v });
    x.estimate.months = [v];
    assert.equal(g.post(x).ok, true, JSON.stringify(v));
    for (const i of [1, 2, 3, 4, 5, 13]) assert.match(g.rows[1][i], /^'/, `${JSON.stringify(v)} colonne ${i}`);
    assert.doesNotMatch(g.mails[0].subject, /[\r\n]/);
  }
});

test('Seul un lien du calculateur est gardé ; la demande est conservée dans tous les cas', () => {
  const lien = url => { const g = google(); assert.equal(g.post(demande({}, { url })).ok, true); return g.rows[1][14]; };
  assert.notEqual(lien('https://archicam-calculateur.netlify.app/?hab=110'), '');
  for (const u of ['https://pirate.example/', 'https://calculateur.archicam-ai.com.pirate.example/', '=HYPERLINK("x")', 'javascript:alert(1)', 'https://calculateur.archicam-ai.com/?a="<b>', undefined]) assert.equal(lien(u), '', String(u));
});

test('Un échec de la feuille ne bloque pas le second essai', () => {
  const g = google({ sheetFails: 1 });
  assert.deepEqual(g.post(demande()), { ok: false, error: 'server' });
  assert.equal(g.locked, false);
  assert.deepEqual(g.post(demande()), { ok: true });
  assert.deepEqual(g.post(demande()), { ok: true, dedup: true });
  assert.equal(g.rows.length, 2);
});

test('Avec P et Q préremplies jusqu\'à la ligne 100, la demande tombe en face de son lien', () => {
  const g = google({ prefilled: 100 });
  const envoi = i => { g.cache.clear(); return g.post(demande({ contact: `client${i}@exemple.cm` })); };
  g.maxRows = 101;
  g.rows[100] = ['ancien essai resté en ligne 101'];
  for (let i = 2; i <= 100; i++) assert.equal(envoi(i).ok, true);
  assert.equal(g.rows[1][2], 'client2@exemple.cm');
  assert.equal(g.rows[99][2], 'client100@exemple.cm');
  assert.equal(g.rows[100][0], 'ancien essai resté en ligne 101');
  assert.equal(g.lien.get(2), '=LIEN(C2)');
  // Lignes suivantes : feuille agrandie, formule et menu recopiés.
  assert.equal(envoi(102).ok, true);
  assert.equal(g.rows[101][2], 'client102@exemple.cm');
  assert.equal(g.lien.get(102), '=LIEN(C102)');
  assert.equal(g.menu.get(102), 'liste');
});

test('Une ligne libérée est réutilisée, et une recopie impossible ne perd pas la demande', () => {
  const g = google({ prefilled: 2, copyFails: true });
  for (const c of ['a@exemple.cm', 'b@exemple.cm', 'c@exemple.cm']) assert.deepEqual(g.post(demande({ contact: c })), { ok: true });
  delete g.rows[2];
  g.post(demande({ contact: 'd@exemple.cm' }));
  assert.deepEqual(g.rows.slice(1).map(r => r[2]), ['a@exemple.cm', 'd@exemple.cm', 'c@exemple.cm']);
});

test('Un e-mail en échec ne déclare pas la demande perdue', () => {
  const g = google({ mailFails: true });
  assert.deepEqual(g.post(demande()), { ok: true });
  assert.equal(g.rows.length, 2);
});

test('Un compteur en panne ne bloque pas l\'alerte', () => {
  const g = google({ propsFail: true });
  assert.deepEqual(g.post(demande()), { ok: true });
  assert.equal(g.mails.length, 1);
});

test('testerAlerte envoie un e-mail sans écrire dans la feuille, et montre l\'erreur', () => {
  const g = google();
  g.testerAlerte();
  assert.equal(g.mails[0].to, 'cabinet@exemple.cm');
  assert.equal(g.rows.length, 0);
  assert.throws(() => google({ mailFails: true }).testerAlerte(), /mail/);
});

test('Plafonds : 30 demandes par heure et 30 e-mails par jour', () => {
  const g = google();
  const envoi = i => g.post(demande({ contact: `client${i}@exemple.cm` }));
  for (let i = 0; i < 30; i++) assert.equal(envoi(i).ok, true);
  assert.equal(envoi(30).error, 'rate_limit');
  assert.equal(g.mails[0].replyTo, 'client0@exemple.cm');
  for (let i = 31; i < 51; i++) { for (const k of g.cache.keys()) if (k.startsWith('h_')) g.cache.delete(k); assert.equal(envoi(i).ok, true); }
  assert.equal(g.mails.length, 30);
  assert.equal(g.rows.length, 51);
});

test('Surfaces : même règle que la page ; demandes invalides refusées', () => {
  const avec = p => { const x = demande(); Object.assign(x.params, p); return google().post(x); };
  assert.equal(avec({ hab: 5, ann: 20 }).ok, true);
  for (const p of [{ hab: 5, ann: 0 }, { hab: 6000 }, { hab: 'abc' }, { hab: -50 }, { hab: 0, ann: 200 }]) assert.equal(avec(p).error, 'invalid', JSON.stringify(p));
  assert.equal(google().post(demande({}, { source: 'autre' })).error, 'source');
  for (const b of ['', '{', 'x'.repeat(4001)]) assert.equal(google().post(b).error, 'payload');
  assert.equal(google().post('null').error, 'source');
});

test('Niveaux : R+2, R+3 et sous-sol écrits dans la feuille et dans l’alerte', () => {
  const niveaux = p => { const g = google(), x = demande(); Object.assign(x.params, p); assert.equal(g.post(x).ok, true); return { cellule: g.rows[1][8], mail: g.mails[0].body }; };
  assert.equal(niveaux({}).cellule, 'Plain-pied');
  assert.equal(niveaux({ niv: 2 }).cellule, 'R+1');
  assert.equal(niveaux({ niv: 3 }).cellule, 'R+2');
  const r = niveaux({ niv: 4, ss: true });
  assert.equal(r.cellule, 'R+3 + sous-sol (à chiffrer)');
  assert.match(r.mail, /R\+3 \+ sous-sol \(à chiffrer\)/);
  for (const niv of ['=A1', 12, null, 'length']) assert.equal(niveaux({ niv }).cellule, 'Plain-pied');
});
