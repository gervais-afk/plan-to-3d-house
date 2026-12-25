/**
 * EXPORT DU PROJET de l'éditeur : construit le project.json enregistré à partir de l'état de
 * l'éditeur (tous niveaux), avec les seuls champs prévus du format : métadonnées et feuilles,
 * murs et ouvertures triées, pièces, mobilier (élévation → hauteur y), parcours, estimation,
 * images de plan (jamais en data:), et éléments « extras » conservés.
 *
 * Extrait de js/editor.js. Fabrique sans état propre ; testable seule (tests/editor-export.test.cjs)
 * et couverte par l'aller-retour de tests/editor-behaviour.test.cjs.
 */
const EditorExport = (() => {
  const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : typeof require === 'function' ? require('./levelHeights.js') : null;
  /** Cotes relevées et contrôle de l'échelle : sans eux, un plan vérifié sur 2 cotes ne le serait plus après rechargement. */
  const scaleProof = pi => ({
    ...(Array.isArray(pi.references) && pi.references.length ? { references: pi.references } : {}),
    ...(pi.controlCheck ? { controlCheck: pi.controlCheck } : {})
  });

  /**
   * @param {object} deps
   * @param deps.S              état de l'éditeur (S.p, S.extras, S.keepExtras)
   * @param deps.allLevelItems  (clé) → éléments de tous les niveaux
   * @param deps.levelMeta      (niveau) → { id, name, elevation }
   * @param deps.polyBounds     emprise d'un polygone
   * @param deps.r2             arrondi au centimètre
   * @param [deps.CostEstimate] js/costEstimate.js (réglages de l'estimation)
   */
  function create(deps) {
    const { S, allLevelItems, levelMeta, polyBounds, r2 } = deps;
    const CostEstimate = deps.CostEstimate || globalThis.CostEstimate;

    function toProjectJson(updated = new Date().toISOString()) {
      const p = JSON.parse(JSON.stringify(S.p));
      const walls = JSON.parse(JSON.stringify(allLevelItems('walls')));
      const rooms = JSON.parse(JSON.stringify(allLevelItems('rooms')));
      const columns = JSON.parse(JSON.stringify(allLevelItems('columns')));
      const canopies = JSON.parse(JSON.stringify(allLevelItems('canopies')));
      const furniture = JSON.parse(JSON.stringify(allLevelItems('furniture')));
      const stairwells = JSON.parse(JSON.stringify(allLevelItems('stairwells')));
      const maxLevel = Math.max(1, ...[walls, rooms, columns, canopies, furniture, stairwells]
        .flatMap(arr => arr.map(item => Math.max(0, Number(item?.level) || 0))));
      const out = {
        meta: { name: p.meta.name, slug: p.meta.slug, subtitle: p.meta.subtitle || '', client: p.meta.client || '', clientVisible: p.meta.clientVisible === true, updated,
          ...Object.fromEntries(['architect', 'location', 'phase', 'revision', 'reference', 'issueDate', 'status', 'concept', 'contact', 'description'].filter(key => p.meta[key]).map(key => [key, String(p.meta[key])])),
          ...(Array.isArray(p.meta.sheets) ? { sheets: p.meta.sheets.map(sheet => Object.fromEntries(['title', 'number', 'level', 'revision', 'date', 'status', 'scale'].filter(key => sheet?.[key]).map(key => [key, String(sheet[key])]))) } : {}) },
        config: { wallHeight: p.config.wallHeight, floorHeight: p.config.floorHeight || 3 },
        levels: Array.from({ length: maxLevel + 1 }, (_, i) => levelMeta(i)),
        walls: walls.map(w => ({ from: w.from, to: w.to, thick: w.thick, type: w.type, level: Number(w.level) || 0,
          openings: w.openings.slice().sort((a, b) => a.at - b.at).map(o => {
            const c = { type: o.type, level: Number(o.level === undefined ? w.level : o.level) || 0, at: r2(o.at), w: o.w, h: o.h, sill: o.sill || 0 };
            if (o.type === 'door') { c.hinge = o.hinge || 'start'; c.side = o.side || 1; if (o.entry) c.entry = true; if (o.fold) c.fold = true; else if (Number(o.leaves) === 2) c.leaves = 2; }
            return c;
          }) })),
        rooms: rooms.map(r => {
          const room = { id: r.id, name: r.name, level: Number(r.level) || 0, bounds: r.poly ? polyBounds(r.poly) : r.bounds, floorType: r.floorType, habitable: !!r.habitable, desc: r.desc || '' };
          if (r.poly) room.poly = r.poly;
          return room;
        }),
        columns,
        canopies,
        stairwells,
        furniture: furniture.map(f => {
          const c = Object.assign({}, f, { y: r2((f.elev || 0) + f.h / 2) });
          delete c.elev;
          return c;
        })
      };
      // Réglages non gérés par l'éditeur (MANAGED_CONFIG de js/editorLoad.js) : rendus tels qu'ils ont été lus.
      const EL = typeof EditorLoad !== 'undefined' ? EditorLoad : typeof require === 'function' ? require('./editorLoad.js') : null;
      Object.entries(p.config).forEach(([key, value]) => {
        if (EL && !EL.MANAGED_CONFIG.includes(key) && value !== undefined) out.config[key] = value;
      });
      // Limites de marche enregistrées : écartées si le plan a grandi au-delà, sinon le visiteur y resterait bloqué.
      // HouseAuto recalcule alors des limites et un départ adaptés.
      const wb = out.config.walkBounds;
      if (wb && walls.some(w => [w.from, w.to].some(([x, z]) => x < wb.xMin || x > wb.xMax || z < wb.zMin || z > wb.zMax))) {
        delete out.config.walkBounds;
        delete out.config.walkStart;
      }
      const levelHeights = LH.normalize(p.config.levelHeights);
      if (levelHeights) out.config.levelHeights = levelHeights;
      if (p.config.elevationEnd) out.config.elevationEnd = p.config.elevationEnd;
      if (p.config.aiStyling === 'sober') out.config.aiStyling = 'sober';
      if (['hip', 'flat', 'none'].includes(p.config.roofStyle)) out.config.roofStyle = p.config.roofStyle;
      if (Array.isArray(p.tourWaypoints) && p.tourWaypoints.length >= 2) {
        out.tourWaypoints = p.tourWaypoints;
        if (p.tourPlanVersion) out.tourPlanVersion = p.tourPlanVersion;
      }
      if (Array.isArray(p.facade) && p.facade.length) out.facade = p.facade;
      if (p.site && typeof p.site === 'object') {
        const SV = typeof SiteVrd !== 'undefined' ? SiteVrd : typeof require === 'function' ? require('./siteVrd.js') : null;
        const norm = SV ? SV.normalizeSite(p.site) : p.site;
        if (norm) out.site = norm;
      }
      if (p.estimate && typeof CostEstimate !== 'undefined') out.estimate = CostEstimate.projectSettings(out, p.estimate);
      const pi = p.config.planImage;
      if (pi && pi.url) out.config.planImage = { url: pi.url.startsWith('data:') ? '' : pi.url, pxPerMeter: pi.pxPerMeter, originPx: pi.originPx, calibrated: !!pi.calibrated, ...scaleProof(pi) };
      if (p.config.planImages && typeof p.config.planImages === 'object') {
        const cleaned = {};
        for (const [lvl, entry] of Object.entries(p.config.planImages)) {
          if (!entry || !entry.url) continue;
          cleaned[lvl] = {
            url: entry.url.startsWith('data:') ? '' : entry.url,
            pxPerMeter: entry.pxPerMeter,
            originPx: entry.originPx,
            calibrated: !!entry.calibrated,
            ...scaleProof(entry),
            ...(entry.sourcePage ? { sourcePage: entry.sourcePage } : {}),
            ...(entry.sourceName ? { sourceName: entry.sourceName } : {})
          };
        }
        if (Object.keys(cleaned).length) out.config.planImages = cleaned;
      }
      if (S.extras && S.keepExtras) Object.assign(out, JSON.parse(JSON.stringify(S.extras)));
      else if (S.extras && S.extras.assets) out.assets = S.extras.assets;
      return out;
    }

    return { toProjectJson };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorExport = EditorExport;
if (typeof module !== 'undefined') module.exports = EditorExport;
