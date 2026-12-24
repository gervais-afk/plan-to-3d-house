/* ============================================================
   ArchiCam Studio — moteur du calculateur FCFA (aucun accès au DOM)
   Barèmes, règles et calculs partagés par la page, le PDF et les tests.
   Une copie de référence vit dans l'atelier (tests/fixtures/public-calculator/moteur.js) :
   ses tests comparent ce moteur à js/costEstimate.js. Toute modification ici se reporte là-bas.
   ============================================================ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArchicamMoteur = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BASE_SPEC = 380000, TVA_RATE = 0.1925, ALEA = 0.10, GO = 0.55, SO = 0.45, ANN_W = 0.5;
  var LOW = 0.90, HIGH = 1.15;
  var STUDIES_MID = (2000000 + 5000000) / 2, EXT_MID = (0.05 + 0.10) / 2;
  /* Parité fixe officielle CEMAC/BEAC : 1 EUR = 655,957 FCFA. */
  var EUR_PARITY_XAF = 655.957;
  /* Le webhook des leads refuse les surfaces hors de cette plage : on prévient avant l'envoi. */
  var LEAD_MIN_AREA = 10, LEAD_MAX_AREA = 5000;

  var PROFILES = {
    lefisk: {
      label: 'LeFisk (août 2026)', short: 'LeFisk',
      note: 'Barème par standing en FCFA/m² construit. Barème par défaut.',
      mid: 'moy', high: 'haut',
      standings: [
        { id: 'semi', label: 'Semi-dur', p: 80000 },
        { id: 'ord', label: 'Ordinaire', p: 225000 },
        { id: 'moy', label: 'Moyen standing', p: 290000 },
        { id: 'haut', label: 'Haut standing', p: 350000 },
        { id: 'tres', label: 'Très haut standing', p: 450000 }
      ]
    },
    ecs: {
      label: 'ECS Informatique (nov. 2025)', short: 'ECS Informatique',
      note: 'Fourchettes par catégorie ; le milieu de fourchette est retenu.',
      mid: 'moyen', high: 'haut',
      standings: [
        { id: 'petit', label: 'Petit', min: 120000, max: 165000 },
        { id: 'moyen', label: 'Moyen', min: 170000, max: 220000 },
        { id: 'haut', label: 'Haut', min: 225000, max: 300000 }
      ]
    },
    spec: {
      label: 'Spécifications techniques (2026, HT)', short: 'Spécifications techniques',
      note: 'Base 380 000 FCFA/m² HT × coefficient ville × standing (Standard ×1, Haut ×1,35).',
      mid: 'standard', high: 'haut',
      standings: [
        { id: 'standard', label: 'Standard', coef: 1 },
        { id: 'haut', label: 'Haut', coef: 1.35 }
      ]
    }
  };
  var CITIES = [
    { id: 'douala', name: 'Douala', k: 1.00, permit: { t: 'm2', v: 2500 } },
    { id: 'yaounde', name: 'Yaoundé', k: 1.03, permit: { t: 'pct', v: 0.01 } },
    { id: 'bafoussam', name: 'Bafoussam', k: 0.98 },
    { id: 'buea', name: 'Buea', k: 1.04 },
    { id: 'kribi', name: 'Kribi', k: 1.04 },
    { id: 'bamenda', name: 'Bamenda', k: 1.06 },
    { id: 'ngaoundere', name: 'Ngaoundéré', k: 1.09 },
    { id: 'garoua', name: 'Garoua', k: 1.12 },
    { id: 'maroua', name: 'Maroua', k: 1.13 },
    { id: 'ebolowa', name: 'Ebolowa', k: 1.03 },
    { id: 'autre', name: 'Autre ville', k: 1.00 }
  ];
  var ROOFS = {
    none: { label: 'Non précisée', p: 0 },
    dalle: { label: 'Dalle béton', p: 28000 },
    aluzinc: { label: 'Aluzinc 40/100', p: 16700 },
    galva: { label: 'Galva 30/100', p: 14300 },
    prelaque: { label: 'Prélaquée', p: 22700 }
  };
  var LANDS = {
    none: { label: 'Terrain déjà acquis', min: 0, max: 0 },
    peri: { label: 'Terrain périphérie', min: 5000, max: 15000 },
    central: { label: 'Terrain central', min: 30000, max: 100000 }
  };
  /* Identifiants de l'atelier acceptés dans un lien : ils mènent au même poste. */
  var ALIASES = {
    city: { 'buea-kribi': 'buea' },
    standing: { 'semi-dur': 'semi', ordinaire: 'ord', 'tres-haut': 'tres' },
    roof: { prelaquee: 'prelaque' },
    land: { peripherie: 'peri', centre: 'central' }
  };

  var MAX_NIV = 4;

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function cityById(id) { for (var i = 0; i < CITIES.length; i++) if (CITIES[i].id === id) return CITIES[i]; return CITIES[0]; }
  function standingOf(profile, id) { var s = PROFILES[profile].standings; for (var i = 0; i < s.length; i++) if (s[i].id === id) return s[i]; return null; }
  /* « moyen » désigne LeFisk « moy » mais reste « moyen » chez ECS : le barème décide. */
  function normalizeId(kind, id, profile) {
    if (kind === 'standing') {
      if (profile && own(PROFILES, profile) && standingOf(profile, id)) return id;
      if (profile === 'lefisk' && id === 'moyen') return 'moy';
    }
    return own(ALIASES, kind) && own(ALIASES[kind], id) ? ALIASES[kind][id] : id;
  }

  function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
  function unitPrice(profile, standingId, city) {
    var s = standingOf(profile, standingId);
    if (profile === 'lefisk') return s.p;
    if (profile === 'ecs') return (s.min + s.max) / 2;
    return Math.round(BASE_SPEC * city.k * s.coef);
  }
  function durationOf(S) {
    if (S <= 80) return [4, 6];
    if (S <= 150) return [6, 8];
    if (S <= 250) return [8, 12];
    if (S <= 400) return [12, 16];
    return [16, 22];
  }
  /* Niveaux hors sol : 1 = plain-pied … 4 = R+3. Le sous-sol n'a pas de prix ici : il est à chiffrer après étude du sol. */
  function normalizeNiv(v) { var n = Math.round(Number(v)); return n >= 1 ? Math.min(MAX_NIV, n) : 1; }
  function levelsLabel(st) { return (st.niv > 1 ? 'R+' + (st.niv - 1) : 'plain-pied') + (st.ss ? ' avec sous-sol' : ''); }
  function toEUR(xaf) { return Math.round((Number(xaf) || 0) / EUR_PARITY_XAF); }

  /* roofMode : 'incluse' (défaut) = la toiture est un repère déjà compris dans le prix au m²,
     comme dans l'atelier ; 'ajoutee' = ancien comportement, le poste s'ajoute au total. */
  function compute(st, options) {
    var added = !!options && options.roofMode === 'ajoutee';
    var city = cityById(st.city), S = st.hab + st.ann * ANN_W;
    if (st.hab <= 0 || S <= 0) return null;
    var pm2 = unitPrice(st.profile, st.standing, city);
    var travaux = S * pm2;
    var alea = travaux * ALEA;
    var roofRef = (S / st.niv) * ROOFS[st.roof].p;
    var roof = added ? roofRef : 0;
    var studies = st.studies ? STUDIES_MID : 0;
    var ext = st.ext ? travaux * EXT_MID : 0;
    var taxable = travaux + alea + roof + studies + ext;
    var tva = st.tva ? taxable * TVA_RATE : 0;
    var L = LANDS[st.land], landM = (L.min + L.max) / 2, land = st.land === 'none' ? 0 : landM * st.larea;
    var permit = 0, permitTxt = '';
    if (city.permit) {
      if (city.permit.t === 'm2') { permit = city.permit.v * S; permitTxt = '2 500 FCFA/m² × ' + fmt(S) + ' m²'; }
      else { permit = travaux * city.permit.v; permitTxt = '1 % des travaux'; }
    }
    var total = taxable + tva + land + permit;
    return { S: S, pm2: pm2, travaux: travaux, go: travaux * GO, so: travaux * SO, alea: alea, roof: roof, roofRef: roofRef, studies: studies, ext: ext, taxable: taxable, tva: tva, land: land, landM: landM, permit: permit, permitTxt: permitTxt, total: total, totalEur: toEUR(total), low: total * LOW, high: total * HIGH, dur: durationOf(S), city: city };
  }

  /* Réponse du webhook Apps Script. Seul un refus explicite compte comme un échec :
     le format de succès du script n'est pas garanti ici. */
  function leadAccepted(httpOk, text) {
    if (!httpOk) return false;
    var data = null;
    try { data = JSON.parse(text); } catch (e) { return true; }
    if (!data || typeof data !== 'object') return true;
    /* Un doublon signifie que la demande est déjà enregistrée. */
    if (data.duplicate === true || /doublon|duplicate/i.test([data.status, data.result, data.reason, data.error, data.message].join(' '))) return true;
    if (data.ok === false || data.success === false || data.error) return false;
    return !/^(error|erreur|rejected|refused|ko|fail|failed)$/i.test(String(data.status || data.result || ''));
  }

  return {
    TVA_RATE: TVA_RATE, ALEA: ALEA, GO: GO, SO: SO, ANN_W: ANN_W, LOW: LOW, HIGH: HIGH,
    EUR_PARITY_XAF: EUR_PARITY_XAF, LEAD_MIN_AREA: LEAD_MIN_AREA, LEAD_MAX_AREA: LEAD_MAX_AREA,
    PROFILES: PROFILES, CITIES: CITIES, ROOFS: ROOFS, LANDS: LANDS, ALIASES: ALIASES,
    cityById: cityById, standingOf: standingOf, normalizeId: normalizeId, unitPrice: unitPrice,
    durationOf: durationOf, normalizeNiv: normalizeNiv, levelsLabel: levelsLabel, toEUR: toEUR, compute: compute, leadAccepted: leadAccepted, fmt: fmt
  };
});
