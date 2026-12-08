/**
 * HAUTEURS PAR NIVEAU : source unique de la hauteur sous plafond (HSP) et de l'altitude de chaque niveau.
 *
 * - `config.wallHeight` : HSP du projet, valable pour tout niveau sans valeur propre ;
 * - `config.floorHeight` : hauteur d'étage (HSP + dalle), même règle ;
 * - `config.levelHeights` (facultatif) : { "1": 2.7 } — HSP propre à un niveau. Sa hauteur d'étage
 *   vaut alors cette HSP + l'épaisseur de dalle du projet (floorHeight − wallHeight).
 *
 * Sans `levelHeights`, tous les résultats sont ceux d'avant : HSP unique, altitude = niveau × floorHeight.
 * Module pur, testé par tests/level-heights.test.cjs.
 */
const LevelHeights = (() => {
  const DEFAULT_WALL = 2.8, DEFAULT_FLOOR = 3, DEFAULT_SLAB = 0.2, MIN_SLAB = 0.1;
  const r3 = v => Math.round(v * 1000) / 1000;
  const positive = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const levelOf = level => Math.max(0, Math.floor(Number(level) || 0));

  /** Table propre { niveau: HSP }, ou null : clés entières positives et hauteurs positives seulement. */
  function normalize(table) {
    if (!table || typeof table !== 'object' || Array.isArray(table)) return null;
    const out = {};
    for (const [key, value] of Object.entries(table)) {
      if (/^\d{1,2}$/.test(key) && typeof value !== 'boolean' && positive(value)) out[Number(key)] = positive(value);
    }
    return Object.keys(out).length ? out : null;
  }

  /** HSP propre au niveau, ou null s'il suit celle du projet. */
  function ownHeight(config, level = 0) {
    return normalize(config?.levelHeights)?.[levelOf(level)] ?? null;
  }

  /** HSP d'un niveau : sa valeur propre, sinon celle du projet. */
  function wallHeight(config, level = 0) {
    return ownHeight(config, level) ?? (positive(config?.wallHeight) || DEFAULT_WALL);
  }

  /** Épaisseur de dalle du projet ; 20 cm si les deux hauteurs saisies n'en laissent pas une plausible. */
  function slabThickness(config) {
    const slab = r3((positive(config?.floorHeight) || DEFAULT_FLOOR) - (positive(config?.wallHeight) || DEFAULT_WALL));
    return slab >= MIN_SLAB ? slab : DEFAULT_SLAB;
  }

  /** Hauteur d'étage d'un niveau (de son sol au sol du niveau suivant). */
  function storeyHeight(config, level = 0) {
    const own = ownHeight(config, level);
    return own === null ? (positive(config?.floorHeight) || DEFAULT_FLOOR) : r3(own + slabThickness(config));
  }

  /** Altitude du sol d'un niveau, le rez-de-chaussée étant à 0. */
  function floorElevation(config, level = 0) {
    const n = levelOf(level);
    if (!normalize(config?.levelHeights)) return n * (positive(config?.floorHeight) || DEFAULT_FLOOR);
    let y = 0;
    for (let i = 0; i < n; i++) y += storeyHeight(config, i);
    return r3(y);
  }

  /** Niveau dont le sol est sous l'altitude y. */
  function levelAt(config, y) {
    let level = 0;
    while (level < 99 && floorElevation(config, level + 1) <= y) level++;
    return level;
  }

  /** Niveaux portant des murs ou des pièces (au moins le rez-de-chaussée). */
  function usedLevels(project) {
    const set = new Set([...(project?.walls || []), ...(project?.rooms || [])].map(item => levelOf(item?.level)));
    return set.size ? [...set].sort((a, b) => a - b) : [0];
  }

  /** Plus petite HSP des niveaux du projet. */
  function lowest(project) {
    return Math.min(...usedLevels(project).map(level => wallHeight(project?.config, level)));
  }

  /** « 2,80 m », ou « RDC 3,30 m · R+1 2,70 m » si les niveaux diffèrent. */
  function label(project, format = v => v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) {
    const levels = usedLevels(project), config = project?.config;
    const heights = levels.map(level => wallHeight(config, level));
    if (new Set(heights).size === 1) return `${format(heights[0])} m`;
    return levels.map((level, i) => `${level === 0 ? 'RDC' : `R+${level}`} ${format(heights[i])} m`).join(' · ');
  }

  /** Enregistre (ou retire, si vide) la HSP propre d'un niveau dans config. */
  function setLevel(config, level, height) {
    const table = { ...(normalize(config.levelHeights) || {}) };
    if (positive(height)) table[levelOf(level)] = positive(height); else delete table[levelOf(level)];
    if (Object.keys(table).length) config.levelHeights = table; else delete config.levelHeights;
  }

  return { normalize, ownHeight, wallHeight, slabThickness, storeyHeight, floorElevation, levelAt, usedLevels, lowest, label, setLevel };
})();

if (typeof window !== 'undefined') window.LevelHeights = LevelHeights;
if (typeof module !== 'undefined') module.exports = LevelHeights;
