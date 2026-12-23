/**
 * CHARGEMENT D'UN PROJET dans l'éditeur : du project.json brut (formats anciens compris) au projet
 * normalisé, rangé par niveau. Fonction pure : aucune lecture ni écriture de l'état de l'éditeur,
 * le projet fourni n'est jamais modifié.
 *
 * Compatibilité assurée :
 * - mur à ouverture unique `opening` avec `pos` (fraction du mur) → `openings` avec `at` (mètres) ;
 * - épaisseur et type de mur absents, niveaux en texte ;
 * - pièce polygonale : emprise recalculée ; trémie au moins à l'étage 1 ;
 * - mobilier en repère « monde » (quart de tour échangeant largeur et profondeur) → repère local ;
 *   hauteur `y` → élévation `elev` gardée au millimètre (pas de dérive à l'enregistrement).
 *
 * Extrait de js/editor.js ; testé par tests/editor-load.test.cjs (projets anciens ou incomplets).
 */
const EditorLoad = (() => {
  const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : typeof require === 'function' ? require('./levelHeights.js') : null;
  /** Clés gérées par l'éditeur ; les autres sont des « extras » conservés tels quels. */
  const EDITABLE = ['meta', 'config', 'walls', 'rooms', 'columns', 'canopies', 'furniture', 'stairwells', 'facade', 'site', 'levels', 'tourWaypoints', 'tourPlanVersion', 'estimate'];

  /** Réglages lus et réécrits par l'éditeur ; les autres clés de config traversent l'éditeur sans changement. */
  const MANAGED_CONFIG = ['wallHeight', 'floorHeight', 'levelHeights', 'elevationEnd', 'aiStyling', 'roofStyle', 'planImage', 'planImages'];

  /**
   * @param {object} data            project.json brut
   * @param {object} deps
   * @param {Function} deps.emptyProject   squelette d'un projet vide
   * @param {Function} deps.levelMeta      (niveau) → { id, name, elevation }
   * @param {Function} deps.wallLen        longueur d'un mur
   * @param {Function} deps.polyBounds     emprise d'un polygone
   * @param {string[]} deps.LEVEL_ARRAYS   listes propres à chaque niveau
   * @param {string}   [deps.cabinetArchitect] architecte du cabinet, si le projet n'en a pas
   * @returns {{ project: object, levelData: object, extras: object|null }}
   *          project : tous niveaux confondus ; levelData[niveau][liste] : éléments de chaque niveau
   */
  function normalizeProject(data, deps) {
    const { emptyProject, levelMeta, wallLen, polyBounds, LEVEL_ARRAYS, cabinetArchitect = '' } = deps;
    const src = JSON.parse(JSON.stringify(data));
    const p = emptyProject();
    p.meta = Object.assign(p.meta, src.meta || {});
    if (!p.meta.architect && cabinetArchitect) p.meta.architect = cabinetArchitect;
    if (typeof p.meta.clientVisible !== 'boolean') p.meta.clientVisible = false;
    if (typeof p.meta.budgetShared !== 'boolean') p.meta.budgetShared = false;
    // Réglages que l'éditeur ne gère pas (heure d'ouverture, orientation, départ de visite…) : gardés tels quels.
    Object.entries(src.config && typeof src.config === 'object' ? src.config : {}).forEach(([key, value]) => {
      if (!MANAGED_CONFIG.includes(key)) p.config[key] = value;
    });
    p.config = Object.assign(p.config, {
      wallHeight: (src.config && src.config.wallHeight) || 2.8,
      floorHeight: (src.config && src.config.floorHeight) || 3,
      planImage: src.config && src.config.planImage || null,
      ...(src.config && src.config.planImages && typeof src.config.planImages === 'object' ? { planImages: JSON.parse(JSON.stringify(src.config.planImages)) } : {})
    });
    const levelHeights = LH.normalize(src.config?.levelHeights);
    if (levelHeights) p.config.levelHeights = levelHeights;
    if (['hip', 'flat', 'none'].includes(src.config?.roofStyle)) p.config.roofStyle = src.config.roofStyle;
    if (src.config?.aiStyling === 'sober') p.config.aiStyling = 'sober';
    if (src.config && src.config.elevationEnd) p.config.elevationEnd = src.config.elevationEnd;
    p.walls = (src.walls || []).map(w => {
      const L = wallLen(w);
      const ops = (w.openings || []).slice();
      if (w.opening) ops.push(Object.assign({ at: (w.opening.pos !== undefined ? w.opening.pos : 0.5) * L }, w.opening));
      const level = Math.max(0, Number(w.level) || 0);
      return { from: w.from, to: w.to, thick: w.thick || (w.type === 'ext' ? 0.25 : 0.15), type: w.type || 'int', level,
        openings: ops.map(o => { const c = Object.assign({}, o); delete c.pos; c.level = Math.max(0, Number(c.level === undefined ? level : c.level) || 0); return c; }) };
    });
    p.rooms = (src.rooms || []).map(r => {
      const room = { id: r.id, name: r.name, level: Math.max(0, Number(r.level) || 0), bounds: Object.assign({}, r.bounds), floorType: r.floorType || 'parquet', habitable: r.habitable !== false, desc: r.desc || '' };
      if (Array.isArray(r.poly) && r.poly.length >= 3) { room.poly = r.poly.map(q => [q[0], q[1]]); room.bounds = polyBounds(room.poly); }
      return room;
    });
    p.columns = (src.columns || []).map(c => Object.assign({ level: 0 }, c, { level: Math.max(0, Number(c.level) || 0) }));
    p.canopies = (src.canopies || []).map(c => Object.assign({ level: 0 }, c, { level: Math.max(0, Number(c.level) || 0) }));
    p.stairwells = (src.stairwells || []).map(s => Object.assign({}, s, { level: Math.max(1, Number(s.level) || 1) }));
    p.furniture = (src.furniture || []).map(f => {
      const c = Object.assign({ level: 0 }, f);
      c.level = Math.max(0, Number(c.level) || 0);
      // Compatibilité : les anciens projets stockaient w/d selon les axes du monde.
      // Une rotation par quart de tour échangeait donc les dimensions ; les normaliser une fois
      // dans le repère local conserve leur apparence en 3D tout en autorisant les angles libres.
      if (c.dims !== 'local' && Math.abs(Math.sin(c.rotY || 0)) > 0.5) {
        const w = c.w; c.w = c.d; c.d = w;
      }
      c.dims = 'local';
      // Élévation gardée au millimètre : arrondie au centimètre, elle s'ajoutait à l'arrondi de
      // l'export (y = elev + h/2) et un meuble de hauteur impaire (h = 0,85) montait d'1 cm à chaque
      // enregistrement. Au millimètre, y est restitué exactement.
      c.elev = Math.max(0, Math.round(((f.y !== undefined ? f.y : f.h / 2) - f.h / 2) * 1000) / 1000);
      delete c.y;
      return c;
    });

    // Façade (arcs, pignons…) : gardée même si « Garder caméras & abords » est décoché.
    if (Array.isArray(src.facade) && src.facade.length) p.facade = src.facade;
    if (src.site && typeof src.site === 'object' && !Array.isArray(src.site)) {
      const SV = typeof SiteVrd !== 'undefined' ? SiteVrd : typeof require === 'function' ? require('./siteVrd.js') : null;
      const norm = SV ? SV.normalizeSite(src.site) : src.site;
      if (norm) p.site = norm;
    }
    if (Array.isArray(src.tourWaypoints)) p.tourWaypoints = JSON.parse(JSON.stringify(src.tourWaypoints));
    if (typeof src.tourPlanVersion === 'string' && /^[0-9a-f]{8}$/.test(src.tourPlanVersion)) p.tourPlanVersion = src.tourPlanVersion;
    if (src.estimate && typeof src.estimate === 'object' && !Array.isArray(src.estimate)) p.estimate = src.estimate;
    const levelMetadata = Array.isArray(src.levels) ? src.levels : [];
    const levelData = { 0: Object.fromEntries(LEVEL_ARRAYS.map(key => [key, []])), 1: Object.fromEntries(LEVEL_ARRAYS.map(key => [key, []])) };
    LEVEL_ARRAYS.forEach(key => (p[key] || []).forEach(item => {
      const level = Math.max(0, Number(item.level) || 0);
      if (!levelData[level]) levelData[level] = Object.fromEntries(LEVEL_ARRAYS.map(k => [k, []]));
      levelData[level][key].push(item);
    }));
    const maxLvl = Math.max(1, ...Object.keys(levelData).map(Number));
    p.levels = levelMetadata.length ? levelMetadata : Array.from({ length: maxLvl + 1 }, (_, i) => levelMeta(i));
    const extras = {};
    Object.keys(src).forEach(k => { if (!EDITABLE.includes(k) && k !== 'totals') extras[k] = src[k]; });
    return { project: p, levelData, extras: Object.keys(extras).length ? extras : null };
  }

  return { EDITABLE, MANAGED_CONFIG, normalizeProject };
})();

if (typeof window !== 'undefined') window.EditorLoad = EditorLoad;
if (typeof module !== 'undefined') module.exports = EditorLoad;
