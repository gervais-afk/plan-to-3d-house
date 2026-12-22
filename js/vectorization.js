/**
 * VECTORIZATION — Vectorisation intelligente + Export DXF
 * 
 * Convertit les détections de sketchRecognition en vecteurs exportables
 * vers les formats CAD standards (DXF, SVG).
 * 
 * Limites documentées :
 * - Export DXF simplifié (entités basiques : LINE, ARC, POLYLINE)
 * - Ne gère pas les attributs DXF avancés (calques, styles de texte)
 * - IFC/gbXML non supportés (voir bimExport.js)
 * 
 * Compatible navigateur et Node.js.
 */
const Vectorization = (() => {
  'use strict';

  // =====================================================================
  // CONVERSION VERS VECTEURS
  // =====================================================================

  /**
   * Convertit les murs détectés en vecteurs optimisés.
   * @param {Array} walls — murs de sketchRecognition
   * @param {object} options — { simplify, snapToGrid }
   * @returns {Array} — vecteurs optimisés
   */
  const DEFAULT_MERGE_TOLERANCE = 0.01; // 1 cm, en mètres
  const PARALLEL_SIN_TOLERANCE = 1e-3; // environ 0,057°

  function finitePoint(point) {
    return Array.isArray(point) && point.length >= 2 && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]));
  }

  function segmentOf(vector) {
    const points = vector?.points;
    if (!Array.isArray(points) || points.length < 2 || !finitePoint(points[0]) || !finitePoint(points[1])) return null;
    const p1 = [Number(points[0][0]), Number(points[0][1])];
    const p2 = [Number(points[1][0]), Number(points[1][1])];
    const dx = p2[0] - p1[0], dz = p2[1] - p1[1];
    const length = Math.hypot(dx, dz);
    if (length <= 1e-9) return null;
    return { p1, p2, dx, dz, length, ux: dx / length, uz: dz / length };
  }

  function vectorLevel(vector) {
    const value = vector?.level ?? vector?.metadata?.level;
    return value === undefined || value === null ? 0 : Number(value);
  }

  function vectorOpenings(vector) {
    if (Array.isArray(vector?.openings)) return vector.openings;
    return Array.isArray(vector?.metadata?.openings) ? vector.metadata.openings : [];
  }

  function wallsToVectors(walls, options = {}) {
    const opts = {
      simplify: true,
      snapToGrid: 0.05, // 5cm
      mergeTolerance: DEFAULT_MERGE_TOLERANCE,
      ...options
    };

    let vectors = (Array.isArray(walls) ? walls : []).map(wall => {
      const from = Array.isArray(wall.from) ? [...wall.from] : wall.from;
      const to = Array.isArray(wall.to) ? [...wall.to] : wall.to;
      const dx = to[0] - from[0], dz = to[1] - from[1];
      const vector = {
        type: 'wall',
        points: [from, to],
        thickness: wall.thick || 0.15,
        layer: wall.type === 'ext' ? 'ARCH-WALL-EXT' : 'ARCH-WALL-INT',
        loadBearing: wall.loadBearing || false,
        level: Number.isFinite(Number(wall.level)) ? Number(wall.level) : 0,
        openings: Array.isArray(wall.openings) ? wall.openings.map(opening => ({ ...opening })) : [],
        metadata: {
          length: Math.hypot(dx, dz),
          angle: Math.atan2(dz, dx),
          level: Number.isFinite(Number(wall.level)) ? Number(wall.level) : 0
        }
      };
      if (wall.id !== undefined) vector.id = wall.id;
      return vector;
    });

    if (opts.simplify) {
      vectors = simplifyVectors(vectors, opts.mergeTolerance);
    }

    if (opts.snapToGrid > 0) {
      vectors = snapToGrid(vectors, opts.snapToGrid).map(vector => {
        const segment = segmentOf(vector);
        return segment ? {
          ...vector,
          metadata: {
            ...(vector.metadata || {}),
            length: segment.length,
            angle: Math.atan2(segment.dz, segment.dx)
          }
        } : vector;
      });
    }

    return vectors;
  }

  /**
   * Simplifie les murs colinéaires uniquement s'ils se touchent ou se recouvrent.
   * La tolérance spatiale est exprimée en mètres et sert aussi à autoriser un petit jeu aux jonctions.
   */
  function simplifyVectors(vectors, tolerance = DEFAULT_MERGE_TOLERANCE) {
    const simplified = [];
    const used = new Set();
    const mergeTolerance = Number.isFinite(Number(tolerance)) ? Math.max(0, Number(tolerance)) : DEFAULT_MERGE_TOLERANCE;

    for (let i = 0; i < (Array.isArray(vectors) ? vectors.length : 0); i++) {
      if (used.has(i)) continue;

      let current = { ...vectors[i], points: Array.isArray(vectors[i].points) ? vectors[i].points.map(point => [...point]) : vectors[i].points };
      if (!Array.isArray(current.points) || current.points.length < 2) {
        used.add(i);
        simplified.push(current);
        continue;
      }
      if (Array.isArray(vectors[i].openings)) current.openings = vectors[i].openings.map(opening => ({ ...opening }));
      used.add(i);

      let changed = true;
      while (changed) {
        changed = false;
        for (let j = 0; j < vectors.length; j++) {
          if (used.has(j)) continue;
          const other = vectors[j];
          // Les entités non murales ne sont jamais simplifiées comme des murs.
          if ((current.type && current.type !== 'wall') || (other.type && other.type !== 'wall')) continue;
          if (!areColinear(current, other, mergeTolerance)) continue;

          current = mergeWallVectors(current, other);
          used.add(j);
          changed = true;
        }
      }

      simplified.push(current);
    }

    return simplified;
  }

  function mergeWallVectors(current, other) {
    const segment = segmentOf(current);
    const otherSegment = segmentOf(other);
    if (!segment || !otherSegment) return current;

    const projections = [0, segment.length,
      (otherSegment.p1[0] - segment.p1[0]) * segment.ux + (otherSegment.p1[1] - segment.p1[1]) * segment.uz,
      (otherSegment.p2[0] - segment.p1[0]) * segment.ux + (otherSegment.p2[1] - segment.p1[1]) * segment.uz];
    const min = Math.min(...projections), max = Math.max(...projections);
    const start = [segment.p1[0] + segment.ux * min, segment.p1[1] + segment.uz * min];
    const end = [segment.p1[0] + segment.ux * max, segment.p1[1] + segment.uz * max];
    const mergedSegment = { p1: start, p2: end, dx: end[0] - start[0], dz: end[1] - start[1], length: Math.hypot(end[0] - start[0], end[1] - start[1]) };
    mergedSegment.ux = mergedSegment.dx / mergedSegment.length;
    mergedSegment.uz = mergedSegment.dz / mergedSegment.length;

    const openings = [];
    for (const source of [current, other]) {
      const sourceSegment = segmentOf(source);
      for (const opening of vectorOpenings(source)) {
        const copy = { ...opening };
        if (Number.isFinite(Number(opening.at)) && sourceSegment) {
          const openingPoint = [sourceSegment.p1[0] + sourceSegment.ux * Number(opening.at), sourceSegment.p1[1] + sourceSegment.uz * Number(opening.at)];
          copy.at = (openingPoint[0] - start[0]) * mergedSegment.ux + (openingPoint[1] - start[1]) * mergedSegment.uz;
        }
        openings.push(copy);
      }
    }

    const length = mergedSegment.length;
    const angle = Math.atan2(mergedSegment.dz, mergedSegment.dx);
    return {
      ...current,
      points: [start, end],
      openings,
      loadBearing: Boolean(current.loadBearing || other.loadBearing),
      metadata: { ...(current.metadata || {}), length, angle, level: vectorLevel(current) }
    };
  }

  /**
   * Vrai seulement si les segments sont parallèles, coplanaires à la tolérance donnée et
   * si leurs projections sur l'axe du premier se touchent ou se recouvrent.
   */
  function areColinear(v1, v2, tolerance = DEFAULT_MERGE_TOLERANCE) {
    const first = segmentOf(v1), second = segmentOf(v2);
    const distanceTolerance = Number.isFinite(Number(tolerance)) ? Math.max(0, Number(tolerance)) : DEFAULT_MERGE_TOLERANCE;
    if (!first || !second) return false;
    if (!Number.isFinite(vectorLevel(v1)) || !Number.isFinite(vectorLevel(v2)) || vectorLevel(v1) !== vectorLevel(v2)) return false;
    if (v1.type && v2.type && v1.type !== v2.type) return false;
    if (v1.layer && v2.layer && v1.layer !== v2.layer) return false;
    if (Number.isFinite(Number(v1.thickness)) && Number.isFinite(Number(v2.thickness)) && Math.abs(Number(v1.thickness) - Number(v2.thickness)) > distanceTolerance) return false;

    const cross = first.ux * second.uz - first.uz * second.ux;
    if (Math.abs(cross) > PARALLEL_SIN_TOLERANCE) return false;

    const lineDistance = point => Math.abs((point[0] - first.p1[0]) * first.uz - (point[1] - first.p1[1]) * first.ux);
    if (Math.max(lineDistance(second.p1), lineDistance(second.p2)) > distanceTolerance) return false;

    const projections = [
      (second.p1[0] - first.p1[0]) * first.ux + (second.p1[1] - first.p1[1]) * first.uz,
      (second.p2[0] - first.p1[0]) * first.ux + (second.p2[1] - first.p1[1]) * first.uz
    ];
    const secondMin = Math.min(...projections), secondMax = Math.max(...projections);
    const gap = Math.max(0, -secondMax, secondMin - first.length);
    return gap <= distanceTolerance;
  }

  /**
   * Snappe les points sur une grille.
   */
  function snapToGrid(vectors, gridSize) {
    return vectors.map(v => ({
      ...v,
      points: v.points.map(p => [
        Math.round(p[0] / gridSize) * gridSize,
        Math.round(p[1] / gridSize) * gridSize
      ])
    }));
  }

  // =====================================================================
  // EXPORT DXF
  // =====================================================================

  /**
   * Exporte les vecteurs au format DXF (AutoCAD).
   * @param {Array} vectors
   * @param {object} options — { units, precision }
   * @returns {string} — contenu DXF
   */
  function exportToDXF(vectors, options = {}) {
    const opts = {
      units: 'meters',
      precision: 4,
      ...options
    };

    const lines = [];
    
    // En-tête DXF
    lines.push('0', 'SECTION');
    lines.push('2', 'HEADER');
    lines.push('9', '$ACADVER');
    lines.push('1', 'AC1015'); // AutoCAD 2000
    lines.push('9', '$INSUNITS');
    lines.push('70', opts.units === 'meters' ? '6' : '1'); // 6 = meters, 1 = inches
    lines.push('0', 'ENDSEC');

    // Table des calques
    lines.push('0', 'SECTION');
    lines.push('2', 'TABLES');
    lines.push('0', 'TABLE');
    lines.push('2', 'LAYER');
    lines.push('70', '3'); // Nombre de calques

    // Calques standards
    const layers = ['ARCH-WALL-EXT', 'ARCH-WALL-INT', 'ARCH-DOOR', 'ARCH-WINDOW'];
    layers.forEach(layer => {
      lines.push('0', 'LAYER');
      lines.push('2', layer);
      lines.push('70', '0');
      lines.push('62', layer.includes('EXT') ? '7' : '8'); // Couleur
      lines.push('6', 'CONTINUOUS');
    });

    lines.push('0', 'ENDTAB');
    lines.push('0', 'ENDSEC');

    // Entités
    lines.push('0', 'SECTION');
    lines.push('2', 'ENTITIES');

    for (const vector of vectors) {
      if (vector.type === 'wall' && vector.points.length === 2) {
        // Ligne (mur)
        const [p1, p2] = vector.points;
        lines.push('0', 'LINE');
        lines.push('8', vector.layer); // Calque
        lines.push('10', p1[0].toFixed(opts.precision));
        lines.push('20', p1[1].toFixed(opts.precision));
        lines.push('30', '0.0');
        lines.push('11', p2[0].toFixed(opts.precision));
        lines.push('21', p2[1].toFixed(opts.precision));
        lines.push('31', '0.0');

        // Épaisseur (optionnel)
        if (vector.thickness) {
          lines.push('39', vector.thickness.toFixed(opts.precision));
        }
      } else if (vector.type === 'opening') {
        // Ouverture (arc ou ligne)
        if (vector.arc) {
          // Arc de porte
          lines.push('0', 'ARC');
          lines.push('8', vector.layer);
          lines.push('10', vector.center[0].toFixed(opts.precision));
          lines.push('20', vector.center[1].toFixed(opts.precision));
          lines.push('30', '0.0');
          lines.push('40', vector.radius.toFixed(opts.precision));
          lines.push('50', vector.startAngle.toFixed(opts.precision));
          lines.push('51', vector.endAngle.toFixed(opts.precision));
        } else if (vector.points && vector.points.length >= 2) {
          // Ligne (fenêtre)
          const [p1, p2] = vector.points;
          lines.push('0', 'LINE');
          lines.push('8', vector.layer);
          lines.push('10', p1[0].toFixed(opts.precision));
          lines.push('20', p1[1].toFixed(opts.precision));
          lines.push('30', '0.0');
          lines.push('11', p2[0].toFixed(opts.precision));
          lines.push('21', p2[1].toFixed(opts.precision));
          lines.push('31', '0.0');
        }
      }
    }

    lines.push('0', 'ENDSEC');
    lines.push('0', 'EOF');

    return lines.join('\n');
  }

  /**
   * Exporte les vecteurs au format SVG.
   * @param {Array} vectors
   * @param {object} options — { viewBox, scale }
   * @returns {string} — contenu SVG
   */
  function exportToSVG(vectors, options = {}) {
    const opts = {
      viewBox: '0 0 100 100',
      scale: 1,
      strokeWidth: 0.1,
      ...options
    };

    const lines = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${opts.viewBox}">`);
    
    // Styles
    lines.push('<style>');
    lines.push('.wall-ext { stroke: #000; stroke-width: 0.25; fill: none; }');
    lines.push('.wall-int { stroke: #666; stroke-width: 0.15; fill: none; }');
    lines.push('.door { stroke: #000; stroke-width: 0.1; fill: none; }');
    lines.push('.window { stroke: #000; stroke-width: 0.1; fill: none; }');
    lines.push('</style>');

    // Entités
    for (const vector of vectors) {
      if (vector.type === 'wall' && vector.points.length === 2) {
        const [p1, p2] = vector.points;
        const layerClass = vector.layer === 'ARCH-WALL-EXT' ? 'wall-ext' : 'wall-int';
        lines.push(`<line class="${layerClass}" x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" />`);
      } else if (vector.type === 'opening') {
        if (vector.arc) {
          // Arc SVG
          const x = vector.center[0] + vector.radius * Math.cos(vector.startAngle);
          const y = vector.center[1] + vector.radius * Math.sin(vector.startAngle);
          const endX = vector.center[0] + vector.radius * Math.cos(vector.endAngle);
          const endY = vector.center[1] + vector.radius * Math.sin(vector.endAngle);
          const largeArc = vector.endAngle - vector.startAngle > Math.PI ? 1 : 0;
          
          lines.push(`<path class="door" d="M ${x} ${y} A ${vector.radius} ${vector.radius} 0 ${largeArc} 1 ${endX} ${endY}" />`);
        } else if (vector.points && vector.points.length >= 2) {
          const [p1, p2] = vector.points;
          lines.push(`<line class="window" x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" />`);
        }
      }
    }

    lines.push('</svg>');

    return lines.join('\n');
  }

  // =====================================================================
  // PIPELINE COMPLET
  // =====================================================================

  /**
   * Pipeline complet : sketchRecognition → vecteurs → DXF/SVG.
   * @param {object} sketchResult — résultat de sketchRecognition
   * @param {object} options
   * @returns {object} — { vectors, dxf, svg }
   */
  function vectorize(sketchResult, options = {}) {
    if (!sketchResult || !sketchResult.walls) {
      throw new Error('Résultat sketchRecognition invalide');
    }

    // 1. Conversion murs → vecteurs
    const vectors = wallsToVectors(sketchResult.walls, options);

    // 2. Ajout ouvertures
    const openings = [];
    if (sketchResult.openings) {
      for (const opening of sketchResult.openings) {
        const openingVector = {
          type: 'opening',
          layer: opening.type === 'door' ? 'ARCH-DOOR' : 'ARCH-WINDOW',
          ...opening
        };
        openings.push(openingVector);
        vectors.push(openingVector);
      }
    }

    // 3. Export
    const dxf = exportToDXF(vectors, options);
    const svg = exportToSVG(vectors, options);

    return {
      vectors,
      dxf,
      svg,
      stats: {
        wallCount: vectors.filter(v => v.type === 'wall').length,
        openingCount: openings.length,
        totalLength: vectors
          .filter(v => v.type === 'wall' && v.metadata?.length)
          .reduce((sum, v) => sum + v.metadata.length, 0)
      }
    };
  }

  // =====================================================================
  // EXPORT
  // =====================================================================

  return {
    wallsToVectors,
    simplifyVectors,
    snapToGrid,
    exportToDXF,
    exportToSVG,
    vectorize,
    areColinear
  };
})();

// Compatibilité Node.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = Vectorization;
}
