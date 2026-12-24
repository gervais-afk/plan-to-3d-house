/**
 * PONT AVEC LE CALCULATEUR PUBLIC (calculateur.archicam-ai.com).
 *
 * Les deux outils gardent leurs identifiants : les liens déjà partagés et les projets déjà enregistrés
 * restent valables. Ce module est la seule table de correspondance, dans les deux sens.
 *  - `parseLink(lien)` : estimation d'un prospect → réglages de l'atelier + surfaces déclarées ;
 *  - `buildLink(réglages, surfaces)` : réglages de l'atelier → lien du calculateur public.
 * Lecture seule : le lien n'est jamais ouvert, seuls ses paramètres connus et bornés sont repris.
 */
const CalculatorBridge = (() => {
  const C = typeof CostEstimate !== 'undefined' ? CostEstimate : typeof require === 'function' ? require('./costEstimate.js') : null;
  const PUBLIC_URL = 'https://calculateur.archicam-ai.com/';

  // public → atelier. Un identifiant absent de la table est identique des deux côtés.
  const TO_STUDIO = {
    standing: { semi: 'semi-dur', ord: 'ordinaire', moy: 'moyen', tres: 'tres-haut' },
    roof: { prelaque: 'prelaquee' },
    land: { peri: 'peripherie', central: 'centre' },
    city: {}
  };
  const reverse = table => Object.fromEntries(Object.entries(table).map(([a, b]) => [b, a]));
  const TO_PUBLIC = Object.fromEntries(Object.entries(TO_STUDIO).map(([kind, table]) => [kind, reverse(table)]));
  TO_PUBLIC.city['buea-kribi'] = 'buea'; // ancien identifiant fusionné : même coefficient, même règle de permis

  const translate = (table, id) => (Object.hasOwn(table, id) ? table[id] : id);
  const known = (kind, id, profile) => {
    const table = { standing: C.PROFILES[profile]?.standings, roof: C.ROOFS, land: C.LAND, city: C.CITIES }[kind];
    return Boolean(table && Object.hasOwn(table, id));
  };
  /** Identifiant public → atelier, ou null s'il est inconnu. Les abréviations de standing sont propres à LeFisk. */
  function toStudio(kind, id, profile = 'lefisk') {
    const value = kind === 'standing' && profile !== 'lefisk' ? String(id) : translate(TO_STUDIO[kind], String(id));
    return known(kind, value, profile) ? value : null;
  }
  /** Identifiant atelier → public, ou null s'il est inconnu. */
  function toPublic(kind, id, profile = 'lefisk') {
    if (!known(kind, String(id), profile)) return null;
    return kind === 'standing' && profile !== 'lefisk' ? String(id) : translate(TO_PUBLIC[kind], String(id));
  }

  const bounded = (raw, max) => {
    const n = parseFloat(String(raw ?? '').replace(',', '.'));
    return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
  };

  /** Niveaux hors sol : 1 = plain-pied … 4 = R+3, le maximum du calculateur public. */
  const levelCount = raw => Math.min(4, Math.max(1, Math.round(Number(raw)) || 1));

  /** @returns {{ settings: object, surfaces: {habitable:number, annexes:number, levels:number, basement:boolean}, warnings: string[] }} */
  function parseLink(link) {
    const text = String(link || '').trim();
    const start = text.indexOf('?');
    // Un message WhatsApp complet peut être collé : on ne garde que la suite de paramètres.
    const q = new URLSearchParams(start < 0 ? '' : text.slice(start + 1).split(/[\s#]/)[0]);
    if (text.length > 4000 || !q.has('profile') || !q.has('hab')) throw new Error('Ce lien ne vient pas du calculateur : copiez-le avec « Copier le lien de cette estimation ».');
    const profile = q.get('profile');
    if (!Object.hasOwn(C.PROFILES, profile)) throw new Error('Référence de prix inconnue dans ce lien.');
    const warnings = [];
    const settings = { profile, perM2: null };
    const take = (param, kind, target, label) => {
      if (!q.has(param) || q.get(param) === 'none') return false;
      const id = toStudio(kind, q.get(param), profile);
      if (id === null) { warnings.push(`${label} non reconnu : réglage actuel conservé.`); return false; }
      settings[target] = id;
      return true;
    };
    take('standing', 'standing', 'standing', 'Standing');
    take('city', 'city', 'city', 'Ville');
    take('roof', 'roof', 'roofType', 'Type de toiture');
    settings.land = take('land', 'land', 'landZone', 'Situation du terrain');
    if (settings.land) settings.plotArea = bounded(q.get('larea'), 100000);
    settings.studies = q.get('studies') === '1';
    settings.exterior = q.get('ext') === '1';
    const vat = q.get('tva') === '1';
    settings.vat = vat && Boolean(C.PROFILES[profile].ht);
    if (vat && !settings.vat) warnings.push('Le prospect a ajouté la TVA à une référence que l’atelier ne traite pas comme un prix HT : elle n’est pas reprise.');
    const basement = q.get('ss') === '1';
    if (basement) warnings.push('Le prospect prévoit un sous-sol : il n’est compris ni dans ses surfaces ni dans son prix, à chiffrer après étude du sol.');
    return { settings, warnings, surfaces: { habitable: bounded(q.get('hab'), 2000), annexes: bounded(q.get('ann'), 1000), levels: levelCount(q.get('niv')), basement } };
  }

  function buildLink(input, surfaces = {}) {
    const s = C.settings(input);
    const q = new URLSearchParams({
      profile: s.profile, city: toPublic('city', s.city),
      hab: Math.round(bounded(surfaces.habitable, 2000)), ann: Math.round(bounded(surfaces.annexes, 1000)),
      standing: toPublic('standing', s.standing, s.profile), niv: levelCount(surfaces.levels), roof: toPublic('roof', s.roofType)
    });
    if (surfaces.basement) q.set('ss', '1');
    if (s.studies) q.set('studies', '1');
    if (s.exterior) q.set('ext', '1');
    if (s.land && s.plotArea > 0) { q.set('land', toPublic('land', s.landZone)); q.set('larea', Math.round(Math.min(s.plotArea, 100000))); }
    q.set('tva', s.vat && C.PROFILES[s.profile].ht ? '1' : '0');
    return `${PUBLIC_URL}?${q}`;
  }

  return { PUBLIC_URL, toStudio, toPublic, parseLink, buildLink };
})();

if (typeof window !== 'undefined') window.CalculatorBridge = CalculatorBridge;
if (typeof module !== 'undefined') module.exports = CalculatorBridge;
