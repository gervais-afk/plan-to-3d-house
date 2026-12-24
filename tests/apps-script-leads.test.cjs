const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const code = fs.readFileSync(path.join(__dirname, '../docs/apps-script/Code.gs'), 'utf8')
  .replace("const NOTIFY_EMAIL = '';", "const NOTIFY_EMAIL = 'cabinet@exemple.cm';");

// Faux services Google : aucune demande ne quitte la machine.
function google({ sheetFails = 0, mailFails = false } = {}) {
  const g = { rows: [], mails: [], cache: new Map(), props: new Map(), locked: false, sheetFails, mailFails };
  const sheet = {
    getLastRow: () => g.rows.length,
    appendRow: r => { if (g.sheetFails-- > 0) throw new Error('feuille'); g.rows.push(Array.from(r)); },
    getRange: () => ({ setFontWeight() {} }), setFrozenRows() {}
  };
  const context = vm.createContext({
    console: { error() {} },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ setMimeType: () => t }) },
    LockService: { getScriptLock: () => ({ tryLock: () => (g.locked = true), releaseLock: () => { g.locked = false; } }) },
    CacheService: { getScriptCache: () => ({
      get: k => g.cache.get(k) ?? null,
      put: (k, v, s) => { assert.ok(s <= 21600 && k.length <= 250); g.cache.set(k, v); }
    }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => g.props.get(k) ?? null, setProperty: (k, v) => g.props.set(k, v) }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
      computeDigest: (_, t) => crypto.createHash('sha256').update(t).digest(),
      base64EncodeWebSafe: b => Buffer.from(b).toString('base64url')
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => [sheet] }), flush() {} },
    MailApp: { sendEmail: m => { assert.equal(g.locked, false); if (g.mailFails) throw new Error('mail'); g.mails.push(m); } }
  });
  vm.runInContext(code, context);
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

test('Un e-mail en échec ne déclare pas la demande perdue', () => {
  const g = google({ mailFails: true });
  assert.deepEqual(g.post(demande()), { ok: true });
  assert.equal(g.rows.length, 2);
});

test('Plafonds : 20 demandes par heure et 30 e-mails par jour', () => {
  const g = google();
  const envoi = i => g.post(demande({ contact: `client${i}@exemple.cm` }));
  for (let i = 0; i < 20; i++) assert.equal(envoi(i).ok, true);
  assert.equal(envoi(20).error, 'rate_limit');
  assert.equal(g.mails[0].replyTo, 'client0@exemple.cm');
  for (let i = 21; i < 41; i++) { for (const k of g.cache.keys()) if (k.startsWith('h_')) g.cache.delete(k); assert.equal(envoi(i).ok, true); }
  assert.equal(g.mails.length, 30);
  assert.equal(g.rows.length, 41);
});

test('Surfaces : même règle que la page ; demandes invalides refusées', () => {
  const avec = p => { const x = demande(); Object.assign(x.params, p); return google().post(x); };
  assert.equal(avec({ hab: 5, ann: 20 }).ok, true);
  for (const p of [{ hab: 5, ann: 0 }, { hab: 6000 }, { hab: 'abc' }, { hab: -50 }, { hab: 0, ann: 200 }]) assert.equal(avec(p).error, 'invalid', JSON.stringify(p));
  assert.equal(google().post(demande({}, { source: 'autre' })).error, 'source');
  for (const b of ['', '{', 'x'.repeat(4001)]) assert.equal(google().post(b).error, 'payload');
  assert.equal(google().post('null').error, 'source');
});
