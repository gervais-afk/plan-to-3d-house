/**
 * PRIX DU CABINET — liste des postes à tarifer et règles de saisie (sans DOM ; l'écran est dans editorEstimate.js).
 *
 * Chaque prix est une fiche { price, unit, status, source, date, city, labour, label } enregistrée dans
 * .cabinet/mercuriale.json. Seul le statut « valide » entre dans un calcul (js/costEstimate.js).
 */
const CabinetPrices = (() => {
  const C = typeof CostEstimate !== 'undefined' ? CostEstimate : typeof require === 'function' ? require('./costEstimate.js') : null;

  /** Tarifs qui remplacent un repère public, même quand le projet ouvert ne les utilise pas. */
  const FIELDS = {
    blockPrice20: ['Parpaing creux de 20', 'u', C.DEFAULTS.blockPrice20], blockPrice15: ['Parpaing de 15', 'u', C.DEFAULTS.blockPrice15],
    concretePrice: ['Béton dosé à 350 kg/m³', 'm³', C.STRUCTURE_DEFAULTS.concretePrice],
    ha12Price: ['Acier HA 12, barre de 12 m', 'barre', C.STRUCTURE_DEFAULTS.ha12Price], ha10Price: ['Acier HA 10, barre de 12 m', 'barre', C.STRUCTURE_DEFAULTS.ha10Price],
    stirrupPrice: ['Acier pour cadres (HA 6 ou 8), barre de 12 m', 'barre', C.STRUCTURE_DEFAULTS.stirrupPrice],
    tile40Price: [C.TILES['40x40'].label, 'm²', C.TILES['40x40'].price], tile60Price: [C.TILES['60x60'].label, 'm²', C.TILES['60x60'].price],
    roofDallePrice: [C.ROOFS.dalle.label, 'm²', C.ROOFS.dalle.price], roofAluzincPrice: [C.ROOFS.aluzinc.label, 'm²', C.ROOFS.aluzinc.price],
    roofGalvaPrice: [C.ROOFS.galva.label, 'm²', C.ROOFS.galva.price], roofPrelaqueePrice: [C.ROOFS.prelaquee.label, 'm²', C.ROOFS.prelaquee.price],
    fenceWallPrice: ['Clôture enduite', 'm²', 18500], gatePrice: ['Portail et portillon', 'u', 450000], pavingPrice: ['Pavés posés', 'm²', 12500],
    septicTankPrice: ['Fosse septique', 'u', 1200000], soakawayPrice: ['Puisard et regards', 'u', 350000]
  };
  /** Ceux-ci chiffrent les extérieurs d'une parcelle dessinée : ils modifient donc le budget global. */
  const EXTERIOR = new Set(['fenceWallPrice', 'gatePrice', 'pavingPrice', 'septicTankPrice', 'soakawayPrice']);
  const OTHER = 'Autres matériaux', OUTSIDE = 'Extérieurs (modifient le budget global si la parcelle est dessinée)', ELSEWHERE = 'Postes d’autres projets';

  /**
   * Prix internes d'Archi Cam AI (data/mercuriale-reference.json, cam-btp-2026.3, Douala, hors main-d'œuvre).
   * Aucun n'est vérifié : proposés « à valider », et seulement pour un ouvrage de même nature et de même unité.
   */
  const SUGGESTED = { source: 'Archi Cam AI, estimation interne non vérifiée', date: '2026-12-22', city: 'douala', labour: 'sans' };
  const SUGGESTIONS = {
    decapage: ['m²', 1500], dallage: ['m²', 12000], planchers: ['m²', 21000], escalier: ['u', 450000],
    'enduit-interieur': ['m²', 2500], 'enduit-facade': ['m²', 2500], 'faux-plafond': ['m²', 6500], plinthes: ['ml', 1900],
    'peinture-murs': ['m²', 2750], 'points-lumineux': ['u', 12500],
    'points-eau': ['u', 38000], // arrivée d'eau 18 000 + évacuation 20 000
    'sanitaire-wc': ['u', 75000], 'sanitaire-lavabo': ['u', 75000]
  };
  function suggestion(id, unit) {
    const found = Object.hasOwn(SUGGESTIONS, id) ? SUGGESTIONS[id] : /^menuiserie-porte-interieure-0\.80x/.test(id) ? ['u', 85000] : null;
    return found && found[0] === unit ? { price: found[1], unit, status: 'a-valider', ...SUGGESTED } : null;
  }

  /** Une ligne par prix : postes du projet ouvert dans l'ordre des lots, puis les autres tarifs du cabinet. */
  function rows(estimate, mercuriale) {
    const items = mercuriale?.items || {}, prices = mercuriale?.prices || {}, out = new Map();
    const add = (id, row) => {
      const saved = Object.hasOwn(items, id) ? items[id] : prices[id] > 0 // ancien tarif, enregistré avant les fiches
        ? { price: prices[id], unit: row.unit, status: 'valide', source: '', date: '', city: '', labour: '' } : null;
      out.set(id, { id, quantity: 0, reference: Object.hasOwn(FIELDS, id) ? FIELDS[id][2] : null, ...row, item: saved });
    };
    for (const m of estimate?.materials || []) {
      const id = m.priceId, known = out.get(id);
      if (known) known.quantity += m.quantity;
      else add(id, { label: Object.hasOwn(FIELDS, id) ? FIELDS[id][0] : m.label, unit: m.unit, group: m.lot, rule: m.rule, quantity: m.quantity });
    }
    for (const [id, [label, unit]] of Object.entries(FIELDS)) if (!out.has(id)) add(id, { label, unit, group: EXTERIOR.has(id) ? OUTSIDE : OTHER });
    for (const [id, item] of Object.entries(items)) if (!out.has(id)) add(id, { label: item.label || id, unit: item.unit, group: ELSEWHERE });
    return [...out.values()];
  }

  /** Motif qui empêche d'enregistrer une fiche, ou null. Le serveur applique la même règle. */
  function problem(item) {
    if (!(Number.isFinite(item.price) && item.price > 0 && item.price <= 5e7)) return 'Indiquez un montant positif en FCFA.';
    if (item.status === 'valide' && !item.source?.trim()) return 'Indiquez la source avant de valider.';
    if (item.status === 'valide' && !item.date) return 'Indiquez la date du prix avant de valider.';
    return null;
  }

  const stateOf = row => row.item?.price > 0 ? row.item.status : 'none';
  function count(list) {
    const n = { valide: 0, 'a-valider': 0, none: 0 };
    list.forEach(row => n[stateOf(row)]++);
    return n;
  }

  return { FIELDS, SUGGESTIONS, SUGGESTED, suggestion, rows, problem, stateOf, count };
})();

if (typeof window !== 'undefined') window.CabinetPrices = CabinetPrices;
if (typeof module !== 'undefined') module.exports = CabinetPrices;
