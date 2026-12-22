/**
 * R+1 CHECKER — Contrôles de conformité pour maisons à étages
 * Vérifie la cohérence architecturale entre le RDC et l'étage :
 * - Présence et cohérence des trémies d'escalier
 * - Adéquation des murs porteurs entre niveaux
 * - Éclairage naturel des pièces
 * - Hauteurs sous plafond
 * - Cohérence des surfaces entre niveaux
 * 
 * Retourne un rapport de conformité avec erreurs, warnings et suggestions.
 * Compatible navigateur et Node.js (module.exports).
 */
const RPlus1Checker = (() => {
  'use strict';

  // =====================================================================
  // CONFIGURATION DES CONTRÔLES
  // =====================================================================

  const RULES = {
    stairwell: {
      name: 'Trémie d\'escalier',
      description: 'Vérifie la présence et la cohérence des trémies entre niveaux',
      severity: 'error'
    },
    loadBearingWalls: {
      name: 'Murs porteurs',
      description: 'Vérifie l\'alignement des murs porteurs entre niveaux',
      severity: 'warning'
    },
    naturalLight: {
      name: 'Éclairage naturel',
      description: 'Vérifie que chaque pièce habitable a au moins une fenêtre',
      severity: 'warning'
    },
    ceilingHeight: {
      name: 'Hauteur sous plafond',
      description: 'Vérifie la hauteur minimale sous plafond (2.20m)',
      severity: 'warning'
    },
    surfaceConsistency: {
      name: 'Cohérence des surfaces',
      description: 'Vérifie que la surface de l\'étage est cohérente avec le RDC',
      severity: 'info'
    },
    roof: {
      name: 'Couverture de toiture',
      description: 'Vérifie que les pièces du dernier niveau sont couvertes et que les espaces ouverts restent libres',
      severity: 'error'
    }
  };

  const THRESHOLDS = {
    minCeilingHeight: 2.20, // m
    maxSurfaceRatio: 1.20, // étage max 120% du RDC
    minSurfaceRatio: 0.30, // étage min 30% du RDC
    wallAlignmentTolerance: 0.15, // m (tolérance d'alignement des murs)
    stairwellSizeTolerance: 0.50 // m (tolérance de taille des trémies)
  };

  // =====================================================================
  // CONTRÔLE 1 : TRÉMIES D'ESCALIER
  // =====================================================================

  /**
   * Vérifie la présence et la cohérence des trémies entre niveaux.
   * 
   * Règles :
   * - Si des escaliers existent au RDC, il doit y avoir une trémie à l'étage
   * - Les dimensions doivent être cohérentes
   * - La position doit être alignée
   * 
   * @param {object} level0 — données du RDC
   * @param {object} level1 — données de l'étage
   * @returns {object} — {valid: boolean, errors: string[], warnings: string[]}
   */
  function checkStairwells(level0, level1) {
    const errors = [];
    const warnings = [];
    
    const stairwells0 = Array.isArray(level0.stairwells) ? level0.stairwells : [];
    const stairwells1 = Array.isArray(level1.stairwells) ? level1.stairwells : [];
    
    // Si pas d'escalier au RDC, pas de vérification nécessaire
    if (stairwells0.length === 0) {
      return { valid: true, errors, warnings };
    }
    
    // Si escaliers au RDC mais pas de trémie à l'étage
    if (stairwells1.length === 0) {
      errors.push('Escalier détecté au RDC mais aucune trémie à l\'étage');
      return { valid: false, errors, warnings };
    }
    
    // Vérifie la cohérence des dimensions
    for (const s0 of stairwells0) {
      const width0 = Math.abs(s0.xMax - s0.xMin);
      const depth0 = Math.abs(s0.zMax - s0.zMin);
      
      // Cherche une trémie correspondante à l'étage
      let found = false;
      for (const s1 of stairwells1) {
        const width1 = Math.abs(s1.xMax - s1.xMin);
        const depth1 = Math.abs(s1.zMax - s1.zMin);
        
        // Tolérance sur les dimensions
        if (Math.abs(width0 - width1) < THRESHOLDS.stairwellSizeTolerance &&
            Math.abs(depth0 - depth1) < THRESHOLDS.stairwellSizeTolerance) {
          found = true;
          
          // Vérifie l'alignement
          const center0 = [(s0.xMin + s0.xMax) / 2, (s0.zMin + s0.zMax) / 2];
          const center1 = [(s1.xMin + s1.xMax) / 2, (s1.zMin + s1.zMax) / 2];
          const distance = Math.hypot(center0[0] - center1[0], center0[1] - center1[1]);
          
          if (distance > THRESHOLDS.stairwellSizeTolerance) {
            warnings.push(`Trémie mal alignée entre RDC et étage (décalage ${distance.toFixed(2)}m)`);
          }
        }
      }
      
      if (!found) {
        errors.push('Trémie d\'escalier au RDC sans correspondance à l\'étage (dimensions incohérentes)');
      }
    }
    
    return { valid: errors.length === 0, errors, warnings };
  }

  // =====================================================================
  // CONTRÔLE 2 : MURS PORTEURS
  // =====================================================================

  /**
   * Vérifie l'alignement des murs porteurs entre niveaux.
   * 
   * Règles :
   * - Les murs porteurs de l'étage devraient être supportés par des murs au RDC
   * - Tolérance d'alignement configurable
   * 
   * @param {object} level0 — données du RDC
   * @param {object} level1 — données de l'étage
   * @returns {object} — {valid: boolean, errors: string[], warnings: string[]}
   */
  function checkLoadBearingWalls(level0, level1) {
    const errors = [];
    const warnings = [];
    
    const walls0 = (Array.isArray(level0.walls) ? level0.walls : [])
      .filter(w => w.type === 'ext' || w.loadBearing);
    const walls1 = (Array.isArray(level1.walls) ? level1.walls : [])
      .filter(w => w.type === 'ext' || w.loadBearing);
    
    // Vérifie si des murs porteurs du RDC disparaissent à l'étage
    for (const wall0 of walls0) {
      if (!Array.isArray(wall0.from) || !Array.isArray(wall0.to)) continue;
      
      const center0 = [
        (wall0.from[0] + wall0.to[0]) / 2,
        (wall0.from[1] + wall0.to[1]) / 2
      ];
      
      // Cherche un mur correspondant à l'étage
      let supported = false;
      for (const wall1 of walls1) {
        if (!Array.isArray(wall1.from) || !Array.isArray(wall1.to)) continue;
        
        const center1 = [
          (wall1.from[0] + wall1.to[0]) / 2,
          (wall1.from[1] + wall1.to[1]) / 2
        ];
        
        const distance = Math.hypot(center0[0] - center1[0], center0[1] - center1[1]);
        
        if (distance < THRESHOLDS.wallAlignmentTolerance) {
          supported = true;
          break;
        }
      }
      
      if (!supported) {
        warnings.push(`Mur porteur du RDC non supporté à l'étage (position: ${center0[0].toFixed(2)}, ${center0[1].toFixed(2)})`);
      }
    }
    
    if (walls1.length === 0 && walls0.length > 0) {
      return { valid: true, errors, warnings };
    }
    
    // Pour chaque mur porteur de l'étage, vérifie s'il est supporté
    for (const wall1 of walls1) {
      if (!Array.isArray(wall1.from) || !Array.isArray(wall1.to)) continue;
      
      // Centre du mur de l'étage
      const center1 = [
        (wall1.from[0] + wall1.to[0]) / 2,
        (wall1.from[1] + wall1.to[1]) / 2
      ];
      
      // Cherche un mur support au RDC
      let supported = false;
      for (const wall0 of walls0) {
        if (!Array.isArray(wall0.from) || !Array.isArray(wall0.to)) continue;
        
        // Distance point-segment (le centre du mur haut par rapport au mur bas)
        const dx = wall0.to[0] - wall0.from[0];
        const dz = wall0.to[1] - wall0.from[1];
        const len2 = dx * dx + dz * dz;
        
        if (len2 < 0.001) continue;
        
        let t = ((center1[0] - wall0.from[0]) * dx + (center1[1] - wall0.from[1]) * dz) / len2;
        t = Math.max(0, Math.min(1, t));
        
        const closestX = wall0.from[0] + t * dx;
        const closestZ = wall0.from[1] + t * dz;
        const distance = Math.hypot(center1[0] - closestX, center1[1] - closestZ);
        
        if (distance < THRESHOLDS.wallAlignmentTolerance) {
          supported = true;
          break;
        }
      }
      
      if (!supported) {
        warnings.push(`Mur porteur à l'étage non supporté par un mur au RDC (position: ${center1[0].toFixed(2)}, ${center1[1].toFixed(2)})`);
      }
    }
    
    return { valid: true, errors, warnings }; // Warnings seulement, pas d'erreurs bloquantes
  }

  // =====================================================================
  // CONTRÔLE 3 : ÉCLAIRAGE NATUREL
  // =====================================================================

  /**
   * Vérifie que chaque pièce habitable a au moins une fenêtre.
   * 
   * @param {object} level1 — données de l'étage
   * @returns {object} — {valid: boolean, errors: string[], warnings: string[]}
   */
  function polygonPoints(poly) {
    if (!Array.isArray(poly) || poly.length < 3) return null;
    const points = poly.map(point => Array.isArray(point)
      ? [Number(point[0]), Number(point[1])]
      : [Number(point?.x), Number(point?.z ?? point?.y)]);
    return points.every(point => point.every(Number.isFinite)) ? points : null;
  }

  function roomContour(room) {
    const polygon = polygonPoints(room?.poly);
    if (polygon) return polygon;
    const bounds = room?.bounds;
    if (!bounds || typeof bounds !== 'object') return null;
    const x0 = Number(bounds.xMin ?? bounds.x);
    const z0 = Number(bounds.zMin ?? bounds.z);
    const width = Number.isFinite(Number(bounds.xMax)) ? Number(bounds.xMax) - x0 : Number(bounds.w ?? bounds.width);
    const depth = Number.isFinite(Number(bounds.zMax)) ? Number(bounds.zMax) - z0 : Number(bounds.d ?? bounds.depth);
    if (![x0, z0, width, depth].every(Number.isFinite) || width <= 0 || depth <= 0) return null;
    return [[x0, z0], [x0 + width, z0], [x0 + width, z0 + depth], [x0, z0 + depth]];
  }

  function roomArea(room) {
    // Les contours cotés sont la source de vérité lorsque aire déclarée et géométrie divergent.
    const polygon = polygonPoints(room?.poly);
    if (polygon) {
      let twiceArea = 0;
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i], b = polygon[(i + 1) % polygon.length];
        twiceArea += a[0] * b[1] - b[0] * a[1];
      }
      const area = Math.abs(twiceArea) / 2;
      if (area > 0) return area;
    }
    const bounds = room?.bounds;
    if (bounds && typeof bounds === 'object') {
      const xMin = Number(bounds.xMin ?? bounds.x);
      const zMin = Number(bounds.zMin ?? bounds.z);
      const width = Number.isFinite(Number(bounds.xMax)) ? Number(bounds.xMax) - xMin : Number(bounds.w ?? bounds.width);
      const depth = Number.isFinite(Number(bounds.zMax)) ? Number(bounds.zMax) - zMin : Number(bounds.d ?? bounds.depth);
      if (Number.isFinite(width) && Number.isFinite(depth) && width > 0 && depth > 0) return width * depth;
    }
    const explicit = Number(room?.area);
    return Number.isFinite(explicit) && explicit > 0 ? explicit : 0;
  }

  function wallAlongRoomBoundary(wall, polygon, tolerance = 0.12) {
    if (!Array.isArray(polygon) || polygon.length < 2 || !Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return false;
    const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
    if (![...a, ...b].every(Number.isFinite)) return false;
    const wallDx = b[0] - a[0], wallDz = b[1] - a[1], wallLength = Math.hypot(wallDx, wallDz);
    if (wallLength <= 1e-8) return false;
    const ux = wallDx / wallLength, uz = wallDz / wallLength;
    for (let i = 0; i < polygon.length; i++) {
      const c = polygon[i], d = polygon[(i + 1) % polygon.length];
      const edgeDx = d[0] - c[0], edgeDz = d[1] - c[1], edgeLength = Math.hypot(edgeDx, edgeDz);
      if (edgeLength <= 1e-8) continue;
      const ex = edgeDx / edgeLength, ez = edgeDz / edgeLength;
      if (Math.abs(ux * ez - uz * ex) > 0.01) continue;
      const distanceToLine = point => Math.abs((point[0] - c[0]) * ez - (point[1] - c[1]) * ex);
      if (Math.max(distanceToLine(a), distanceToLine(b)) > tolerance) continue;
      const projections = [a, b].map(point => (point[0] - c[0]) * ex + (point[1] - c[1]) * ez);
      const low = Math.max(0, Math.min(...projections));
      const high = Math.min(edgeLength, Math.max(...projections));
      if (high >= low - tolerance) return true;
    }
    return false;
  }

  function roomCenter(room) {
    const polygon = roomContour(room);
    if (!polygon) return null;
    return [polygon.reduce((sum, point) => sum + point[0], 0) / polygon.length,
      polygon.reduce((sum, point) => sum + point[1], 0) / polygon.length];
  }

  function wallSeparatesRooms(wall, firstRoom, secondRoom) {
    if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return false;
    const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
    const c0 = roomCenter(firstRoom), c1 = roomCenter(secondRoom);
    if (![...a, ...b].every(Number.isFinite) || !c0 || !c1) return false;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    return (dx * (c0[1] - a[1]) - dz * (c0[0] - a[0])) * (dx * (c1[1] - a[1]) - dz * (c1[0] - a[0])) < -1e-6;
  }

  function wallFullyAlongRoomBoundary(wall, polygon, tolerance = 0.12) {
    if (!Array.isArray(polygon) || !Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return false;
    const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
    if (![...a, ...b].every(Number.isFinite)) return false;
    for (let i = 0; i < polygon.length; i++) {
      const c = polygon[i], d = polygon[(i + 1) % polygon.length];
      const ex = d[0] - c[0], ez = d[1] - c[1], length = Math.hypot(ex, ez);
      if (length <= 1e-8) continue;
      const ux = ex / length, uz = ez / length;
      const distance = point => Math.abs((point[0] - c[0]) * uz - (point[1] - c[1]) * ux);
      if (distance(a) > tolerance || distance(b) > tolerance) continue;
      const projections = [a, b].map(point => (point[0] - c[0]) * ux + (point[1] - c[1]) * uz);
      if (Math.min(...projections) >= -tolerance && Math.max(...projections) <= length + tolerance) return true;
    }
    return false;
  }

  function openingWithinRoomBoundary(wall, opening, polygon) {
    const at = Number(opening?.at);
    if (!Number.isFinite(at) || !Array.isArray(polygon) || !Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return false;
    const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
    const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
    if (!Number.isFinite(length) || length <= 1e-8) return false;
    const center = [a[0] + dx / length * at, a[1] + dz / length * at];
    const width = Number(opening?.w ?? opening?.width);
    const half = Number.isFinite(width) && width > 0 ? width / 2 : 0;
    for (let i = 0; i < polygon.length; i++) {
      const c = polygon[i], d = polygon[(i + 1) % polygon.length];
      const ex = d[0] - c[0], ez = d[1] - c[1], edgeLength = Math.hypot(ex, ez);
      if (edgeLength <= 1e-8) continue;
      const ux = ex / edgeLength, uz = ez / edgeLength;
      const distance = Math.abs((center[0] - c[0]) * uz - (center[1] - c[1]) * ux);
      const projection = (center[0] - c[0]) * ux + (center[1] - c[1]) * uz;
      if (distance <= 0.12 && projection >= half - 0.12 && projection <= edgeLength - half + 0.12) return true;
    }
    return false;
  }

  function isExteriorWallForRoom(wall, room, rooms) {
    const type = String(wall?.type || '').toLowerCase();
    if (['int', 'interior', 'partition', 'cloison'].includes(type) || wall?.exterior === false) return false;
    if (['ext', 'exterior', 'outside'].includes(type) || wall?.exterior === true) return true;
    return !rooms.some(other => other !== room && wallSeparatesRooms(wall, room, other));
  }

  function isGlazedOpening(opening) {
    return opening && ['window', 'bay'].includes(String(opening.type || '').toLowerCase());
  }

  function openingArea(opening) {
    const width = Number(opening?.w ?? opening?.width);
    const height = Number(opening?.h ?? opening?.height);
    return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? width * height : 0;
  }

  function openingKey(opening, context = {}) {
    const id = opening?.id ?? opening?._id;
    const level = opening?.level ?? context.level ?? 0;
    if (id !== undefined && id !== null) return `id:${id}:level:${level}`;
    const wallRef = opening?.wallId ?? opening?.wallIndex ?? context.wallId ?? context.wallIndex;
    if (wallRef === undefined || wallRef === null) return null;
    const at = Number.isFinite(Number(opening?.at)) ? Number(opening.at).toFixed(4) : '';
    const width = Number(opening?.w ?? opening?.width);
    const height = Number(opening?.h ?? opening?.height);
    return `wall:${wallRef}:level:${level}:${String(opening.type || '').toLowerCase()}:${at}:${Number.isFinite(width) ? width.toFixed(4) : ''}:${Number.isFinite(height) ? height.toFixed(4) : ''}`;
  }

  /**
   * Vérifie les ouvertures vitrées rattachées aux pièces habitables. Une pièce sans contour ni
   * liaison explicite aux murs reste non vérifiable au lieu d'être déclarée éclairée ou sans fenêtre.
   */
  function roomBoundaryCoveredByWalls(room, walls) {
    const polygon = roomContour(room);
    if (!polygon || !walls.length) return false;
    for (let i = 0; i < polygon.length; i++) {
      const c = polygon[i], d = polygon[(i + 1) % polygon.length];
      const ex = d[0] - c[0], ez = d[1] - c[1], edgeLength = Math.hypot(ex, ez);
      if (edgeLength <= 1e-8) return false;
      const ux = ex / edgeLength, uz = ez / edgeLength;
      const intervals = [];
      for (const wall of walls) {
        if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to)) continue;
        const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
        if (![...a, ...b].every(Number.isFinite)) continue;
        const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
        if (length <= 1e-8 || Math.abs(ux * dz / length - uz * dx / length) > 0.01) continue;
        const distance = point => Math.abs((point[0] - c[0]) * uz - (point[1] - c[1]) * ux);
        if (Math.max(distance(a), distance(b)) > 0.12) continue;
        const projections = [a, b].map(point => (point[0] - c[0]) * ux + (point[1] - c[1]) * uz);
        const low = Math.max(0, Math.min(...projections)), high = Math.min(edgeLength, Math.max(...projections));
        if (high > low) intervals.push([low, high]);
      }
      intervals.sort((a, b) => a[0] - b[0]);
      let coveredTo = 0;
      for (const [low, high] of intervals) {
        if (low > coveredTo + 0.12) break;
        coveredTo = Math.max(coveredTo, high);
      }
      if (coveredTo < edgeLength - 0.12) return false;
    }
    return true;
  }

  function checkNaturalLight(level1 = {}) {
    const errors = [];
    const warnings = [];
    const unverifiable = [];
    const rooms = Array.isArray(level1?.rooms) ? level1.rooms : [];
    const walls = Array.isArray(level1?.walls) ? level1.walls : [];
    const rootOpenings = Array.isArray(level1?.openings) ? level1.openings : [];
    let roomsChecked = 0;
    let glazedAreaM2 = 0;

    for (const room of rooms) {
      if (room?.habitable === false) continue;
      const roomId = room?.id;
      const polygon = roomContour(room);
      const wallIds = new Set([...(Array.isArray(room?.wallIds) ? room.wallIds : []), ...(Array.isArray(room?.walls) ? room.walls.map(wall => typeof wall === 'object' ? wall.id : wall) : [])]
        .filter(value => value !== undefined && value !== null));
      const roomOpeningDataPresent = Array.isArray(room?.openings);
      const roomOpenings = (room?.openings || []).filter(isGlazedOpening).map(opening => ({ opening, wall: null, index: null, explicit: true, context: { level: room.level } }));
      const linkedWalls = walls.map((wall, index) => {
        const explicit = (roomId !== undefined && (wall?.roomId === roomId || (Array.isArray(wall?.roomIds) && wall.roomIds.includes(roomId)))) ||
          (wall?.id !== undefined && wallIds.has(wall.id)) || wallIds.has(index) || wallIds.has(String(index));
        return { wall, index, explicit, geometric: polygon ? wallAlongRoomBoundary(wall, polygon) : false };
      }).filter(item => item.explicit || item.geometric);
      const wallById = new Map(walls.map((wall, index) => [wall?.id, { wall, index }]));
      const linkedRootOpenings = [];
      let ambiguousOpening = false;
      for (const opening of rootOpenings) {
        if (roomId !== undefined && opening?.roomId === roomId && opening?.wallId === undefined && opening?.wallIndex === undefined) {
          linkedRootOpenings.push({ opening, wall: null, index: null, explicit: true, context: { level: room.level } });
          continue;
        }
        const found = opening?.wallId !== undefined ? wallById.get(opening.wallId)
          : Number.isInteger(Number(opening?.wallIndex)) ? walls[Number(opening.wallIndex)] && { wall: walls[Number(opening.wallIndex)], index: Number(opening.wallIndex) } : null;
        const linked = found && linkedWalls.find(item => item.index === found.index);
        if (!linked || !isExteriorWallForRoom(linked.wall, room, rooms)) continue;
        if (linked.explicit || wallFullyAlongRoomBoundary(linked.wall, polygon) || openingWithinRoomBoundary(linked.wall, opening, polygon)) {
          linkedRootOpenings.push({ opening, ...found, explicit: linked.explicit, context: { wallId: found.wall?.id, wallIndex: found.index, level: found.wall?.level } });
        } else if (isGlazedOpening(opening)) ambiguousOpening = true;
      }
      const hasExplicitLink = wallIds.size > 0 || roomOpeningDataPresent || rootOpenings.some(opening => roomId !== undefined && opening?.roomId === roomId);
      const completeWallModel = polygon && walls.length > 0 && walls.every(wall => Array.isArray(wall?.from) && Array.isArray(wall?.to) && Array.isArray(wall?.openings));
      const completeRoomGeometry = completeWallModel && roomBoundaryCoveredByWalls(room, walls);
      const roomHasWindowEvidence = roomOpenings.length > 0 || linkedRootOpenings.length > 0;
      const attached = [...roomOpenings, ...linkedRootOpenings];

      for (const item of linkedWalls) {
        if (!isExteriorWallForRoom(item.wall, room, rooms)) continue;
        for (const opening of Array.isArray(item.wall?.openings) ? item.wall.openings : []) {
          if (item.explicit || wallFullyAlongRoomBoundary(item.wall, polygon) || openingWithinRoomBoundary(item.wall, opening, polygon)) {
            attached.push({ opening, wall: item.wall, index: item.index, context: { wallId: item.wall?.id, wallIndex: item.index, level: item.wall?.level } });
          } else if (isGlazedOpening(opening)) {
            ambiguousOpening = true;
          }
        }
      }

      if (!hasExplicitLink && !completeRoomGeometry && !roomHasWindowEvidence && !attached.some(item => isGlazedOpening(item.opening))) {
        const message = `Pièce habitable ${room.name || roomId || 'inconnue'} : éclairage naturel non vérifiable (géométrie ou liaison aux murs absente/incomplète)`;
        warnings.push(message);
        unverifiable.push(message);
        continue;
      }
      if (ambiguousOpening && !roomHasWindowEvidence && !hasExplicitLink) {
        const message = `Pièce habitable ${room.name || roomId || 'inconnue'} : baie sur mur commun non attribuable sans position mesurée`;
        warnings.push(message);
        unverifiable.push(message);
        continue;
      }

      const seenObjects = new Set();
      const seenKeys = new Set();
      const unique = [];
      for (const item of attached) {
        if (!isGlazedOpening(item.opening) || seenObjects.has(item.opening)) continue;
        seenObjects.add(item.opening);
        const key = openingKey(item.opening, item.context);
        if (key && seenKeys.has(key)) continue;
        if (key) seenKeys.add(key);
        unique.push(item.opening);
      }
      if (!unique.length && !hasExplicitLink && !completeRoomGeometry) {
        const message = `Pièce habitable ${room.name || roomId || 'inconnue'} : absence de fenêtre non vérifiable (périmètre de murs incomplet)`;
        warnings.push(message);
        unverifiable.push(message);
        continue;
      }

      roomsChecked++;
      if (!unique.length) {
        warnings.push(`Pièce habitable sans fenêtre ou baie : ${room.name || `Pièce ${roomId || 'inconnue'}`}`);
      } else {
        glazedAreaM2 += unique.reduce((sum, opening) => sum + openingArea(opening), 0);
      }
    }

    const habitableRooms = rooms.filter(room => room?.habitable !== false);
    const status = !unverifiable.length ? 'verified' : (roomsChecked ? 'partial' : 'unverifiable');
    return {
      valid: errors.length === 0,
      status,
      verifiable: status === 'verified',
      errors,
      warnings,
      unverifiable,
      metrics: { roomsChecked, roomsUnverifiable: unverifiable.length, habitableRooms: habitableRooms.length, glazedAreaM2: Math.round(glazedAreaM2 * 100) / 100 }
    };
  }

  // =====================================================================
  // CONTRÔLE 4 : HAUTEUR SOUS PLAFOND
  // =====================================================================

  /**
   * Vérifie la hauteur réelle modélisée des murs, avec compatibilité pour les projets historiques.
   * Les hauteurs de murs explicites et les HSP par niveau priment sur la hauteur d'étage.
   */
  function checkCeilingHeight(project = {}) {
    const errors = [];
    const warnings = [];
    const config = project?.config || {};
    const levels = new Map();

    if (Array.isArray(project?.walls)) project.walls.forEach(wall => {
      const level = Math.max(0, Number(wall?.level) || 0);
      if (!levels.has(level)) levels.set(level, { walls: [], levelObject: null });
      levels.get(level).walls.push(wall);
    });
    for (const [key, value] of Object.entries(project || {})) {
      const match = /^level(\d+)$/i.exec(key);
      if (!match || !value || typeof value !== 'object') continue;
      const level = Number(match[1]);
      if (!levels.has(level)) levels.set(level, { walls: [], levelObject: value });
      const record = levels.get(level);
      record.levelObject = value;
      if (Array.isArray(value.walls)) record.walls.push(...value.walls);
    }
    if (!levels.size) levels.set(0, { walls: [], levelObject: project });

    const checked = [];
    const unverifiable = [];
    for (const [level, record] of [...levels.entries()].sort((a, b) => a[0] - b[0])) {
      const levelObjectHeight = Number(record.levelObject?.wallHeight ?? record.levelObject?.wall_height);
      const configuredLevelHeight = Number(config.levelHeights?.[level]);
      const configuredWallHeight = Number(config.wallHeight ?? project?.wallHeight);
      // floorHeight est une cote explicite des projets historiques. On l'accepte en dernier recours,
      // sans jamais inventer une valeur par défaut pour la hauteur sous plafond.
      const configuredFloorHeight = Number(config.floorHeight ?? project?.floorHeight);
      const fallback = [levelObjectHeight, configuredLevelHeight, configuredWallHeight, configuredFloorHeight]
        .find(height => Number.isFinite(height) && height > 0);
      const source = Number.isFinite(levelObjectHeight) && levelObjectHeight > 0 ? 'level'
        : Number.isFinite(configuredLevelHeight) && configuredLevelHeight > 0 ? 'levelHeights'
          : Number.isFinite(configuredWallHeight) && configuredWallHeight > 0 ? 'config.wallHeight'
            : Number.isFinite(configuredFloorHeight) && configuredFloorHeight > 0 ? 'config.floorHeight' : 'unverifiable';

      if (record.walls.length) {
        for (const [index, wall] of record.walls.entries()) {
          const explicit = Number(wall?.wallHeight ?? wall?.height ?? wall?.h);
          const height = Number.isFinite(explicit) && explicit > 0 ? explicit : fallback;
          if (!Number.isFinite(height) || height <= 0) {
            unverifiable.push(`Hauteur du mur ${index + 1} au niveau ${level} non vérifiable`);
            continue;
          }
          const heightSource = Number.isFinite(explicit) && explicit > 0 ? 'wall' : source;
          checked.push({ level, height, source: heightSource });
          if (height < THRESHOLDS.minCeilingHeight) {
            errors.push(`Hauteur sous plafond réelle du niveau ${level} insuffisante : ${height.toFixed(2)}m < ${THRESHOLDS.minCeilingHeight}m`);
          }
        }
      } else if (Number.isFinite(fallback) && fallback > 0) {
        checked.push({ level, height: fallback, source });
        if (fallback < THRESHOLDS.minCeilingHeight) {
          errors.push(`Hauteur sous plafond réelle du niveau ${level} insuffisante : ${fallback.toFixed(2)}m < ${THRESHOLDS.minCeilingHeight}m`);
        }
      } else {
        unverifiable.push(`Hauteur des murs du niveau ${level} non vérifiable : HSP de mur absente (floorHeight ne la remplace pas)`);
      }
    }

    const status = unverifiable.length ? (checked.length ? 'partial' : 'unverifiable') : 'verified';
    return {
      valid: errors.length === 0 && status === 'verified',
      status,
      verifiable: status === 'verified',
      errors,
      warnings,
      unverifiable,
      metrics: { levelsChecked: [...new Set(checked.map(item => item.level))].length, checkedHeights: checked }
    };
  }

  // =====================================================================
  // CONTRÔLE 5 : COHÉRENCE DES SURFACES
  // =====================================================================

  /**
   * Vérifie que la surface de l'étage est cohérente avec le RDC.
   * 
   * Règles :
   * - L'étage ne devrait pas dépasser 120% du RDC
   * - L'étage devrait être au moins 30% du RDC (sinon pourquoi un étage ?)
   * 
   * @param {object} level0 — données du RDC
   * @param {object} level1 — données de l'étage
   * @returns {object} — {valid: boolean, errors: string[], warnings: string[]}
   */
  function checkSurfaceConsistency(level0 = {}, level1 = {}) {
    const errors = [];
    const warnings = [];
    const unverifiable = [];

    const calcHabitableSurface = (level, label) => {
      const rooms = Array.isArray(level?.rooms) ? level.rooms.filter(room => room?.habitable !== false) : [];
      let total = 0, measured = 0;
      if (!rooms.length) unverifiable.push(`${label} : aucune pièce habitable à mesurer`);
      for (const room of rooms) {
        const area = roomArea(room);
        if (area > 0) { total += area; measured++; }
        else unverifiable.push(`${label}, pièce ${room?.name || room?.id || 'inconnue'} : surface non vérifiable`);
      }
      return { total, measured, rooms: rooms.length };
    };

    const surface0 = calcHabitableSurface(level0, 'RDC');
    const surface1 = calcHabitableSurface(level1, 'Étage');
    let ratio = null;
    if (surface0.total > 0 && surface1.total > 0) {
      ratio = surface1.total / surface0.total;
      if (ratio > THRESHOLDS.maxSurfaceRatio) {
        warnings.push(`Surface étage/RDC = ${(ratio * 100).toFixed(0)}% > ${THRESHOLDS.maxSurfaceRatio * 100}% (débord important ?)`);
      }
      if (ratio < THRESHOLDS.minSurfaceRatio) {
        warnings.push(`Surface étage/RDC = ${(ratio * 100).toFixed(0)}% < ${THRESHOLDS.minSurfaceRatio * 100}% (petit étage)`);
      }
    } else if (!unverifiable.length) {
      unverifiable.push('Surface RDC ou étage nulle : ratio non calculable');
    }

    const status = unverifiable.length ? (surface0.measured + surface1.measured ? 'partial' : 'unverifiable') : 'verified';
    return {
      valid: errors.length === 0 && status === 'verified',
      status,
      verifiable: status === 'verified',
      errors,
      warnings,
      unverifiable,
      metrics: {
        groundFloorM2: Math.round(surface0.total * 100) / 100,
        upperFloorM2: Math.round(surface1.total * 100) / 100,
        ratio: ratio === null ? null : Math.round(ratio * 10000) / 10000,
        groundRoomsMeasured: surface0.measured,
        upperRoomsMeasured: surface1.measured
      }
    };
  }

  const OPEN_SPACE_ROOM = /terrasse|balcon|v[ée]randa|porche|perron|cour|jardin|all[ée]e|pergola|auvent/i;

  function roofContainsPoint(canopy, x, z) {
    let polygon = polygonPoints(canopy?.poly);
    if (!polygon && Array.isArray(canopy?.vertices) && canopy.vertices.length >= 4) {
      polygon = canopy.vertices.slice(0, 4).map(vertex => [Number(vertex?.[0]), Number(vertex?.[2])]);
      if (!polygon.every(point => point.every(Number.isFinite))) polygon = null;
    }
    if (polygon && !pointInPolygon(polygon, x, z)) return false;
    const bounds = canopy?.bounds || canopy;
    const xMin = Number(bounds?.xMin), xMax = Number(bounds?.xMax), zMin = Number(bounds?.zMin), zMax = Number(bounds?.zMax);
    if ([xMin, xMax, zMin, zMax].every(Number.isFinite)) return x >= xMin && x <= xMax && z >= zMin && z <= zMax;
    if (polygon) return true;
    const cx = Number(bounds?.x), cz = Number(bounds?.z), width = Number(bounds?.w ?? bounds?.width), depth = Number(bounds?.d ?? bounds?.depth);
    return [cx, cz, width, depth].every(Number.isFinite) && width > 0 && depth > 0 && Math.abs(x - cx) <= width / 2 && Math.abs(z - cz) <= depth / 2;
  }

  function pointInPolygon(polygon, x, z) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [xi, zi] = polygon[i], [xj, zj] = polygon[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }

  /**
   * Contrôle la couverture des pièces du dernier niveau et la cohérence des espaces ouverts.
   * Les couvertures partielles ou les données de toiture absentes ne sont pas assimilées à une toiture conforme.
   */
  function checkRoofCoverage(project = {}) {
    const errors = [];
    const warnings = [];
    const unverifiable = [];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const canopies = Array.isArray(project?.canopies) ? project.canopies : null;
    if (!rooms.length) {
      return { valid: true, status: 'verified', verifiable: true, errors, warnings, unverifiable, metrics: { roomsChecked: 0, roofedRooms: 0, openSpacesChecked: 0 } };
    }
    const topLevel = Math.max(0, ...rooms.map(room => Number(room?.level) || 0));
    const topRooms = rooms.filter(room => (Number(room?.level) || 0) === topLevel);
    const roofTypes = new Set(['hip', 'slab', 'gable']);
    const roofCanopies = (canopies || []).filter(canopy => roofTypes.has(String(canopy?.type || '').toLowerCase()) &&
      (canopy?.level === undefined || canopy?.level === null || Number(canopy.level) === topLevel));
    let roomsChecked = 0, roofedRooms = 0, openSpacesChecked = 0;

    for (const room of topRooms) {
      const contour = roomContour(room);
      const area = roomArea(room);
      if (!contour || !area) {
        unverifiable.push(`Pièce ${room?.name || room?.id || 'inconnue'} : emprise de toiture non vérifiable`);
        continue;
      }
      const roomName = String(room?.name || room?.type || '');
      const namedOpen = room?.openSpace === true || OPEN_SPACE_ROOM.test(roomName);
      const explicitlyCovered = room?.covered === true || room?.roofIncluded === true || room?.openSpace === false;
      const explicitlyOpen = room?.covered === false || room?.roofIncluded === false || room?.openSpace === true;
      const expectsRoof = explicitlyCovered || (!namedOpen && !explicitlyOpen);
      const expectsOpen = explicitlyOpen;
      const xs = contour.map(point => point[0]), zs = contour.map(point => point[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
      const step = Math.max(0.1, Math.min(0.5, Math.sqrt(area / 400)));
      let inside = 0, covered = 0;
      for (let x = minX + step / 2; x < maxX; x += step) for (let z = minZ + step / 2; z < maxZ; z += step) {
        if (!pointInPolygon(contour, x, z)) continue;
        inside++;
        if (roofCanopies.some(canopy => roofContainsPoint(canopy, x, z))) covered++;
      }
      if (!inside) {
        unverifiable.push(`Pièce ${room?.name || room?.id || 'inconnue'} : échantillonnage de l'emprise impossible`);
        continue;
      }
      roomsChecked++;
      const coverage = covered / inside;
      if (coverage >= 0.95) roofedRooms++;
      if (namedOpen) openSpacesChecked++;
      if (expectsRoof && !canopies) {
        unverifiable.push(`Pièce ${room?.name || room?.id || 'inconnue'} : géométrie de toiture absente`);
      } else if (expectsRoof && coverage < 0.95) {
        errors.push(`Toiture insuffisante pour la pièce ${room?.name || room?.id || 'inconnue'} : ${Math.round(coverage * 100)}% de l'emprise couverte`);
      } else if (expectsOpen && coverage > 0.05) {
        errors.push(`Espace déclaré ouvert ${room?.name || room?.id || 'inconnu'} mais couvert sur ${Math.round(coverage * 100)}% de son emprise`);
      }
    }

    const status = unverifiable.length ? (roomsChecked ? 'partial' : 'unverifiable') : 'verified';
    return {
      valid: errors.length === 0 && status === 'verified',
      status,
      verifiable: status === 'verified',
      errors,
      warnings,
      unverifiable,
      metrics: { roomsChecked, roofedRooms, openSpacesChecked, roofCanopies: roofCanopies.length }
    };
  }


  // =====================================================================
  // RAPPORT COMPLET
  // =====================================================================

  /**
   * Génère un rapport de conformité complet R+1.
   * 
   * @param {object} level0 — données du RDC
   * @param {object} level1 — données de l'étage
   * @param {object} project — données du projet
   * @returns {object} — rapport complet
   */
  function generateReport(level0, level1, project) {
    const checks = {
      stairwell: checkStairwells(level0, level1),
      loadBearingWalls: checkLoadBearingWalls(level0, level1),
      naturalLight: checkNaturalLight(level1),
      ceilingHeight: checkCeilingHeight(project),
      surfaceConsistency: checkSurfaceConsistency(level0, level1),
      roof: checkRoofCoverage({
        ...(project || {}),
        rooms: Array.isArray(project?.rooms) ? project.rooms : (Array.isArray(level1?.rooms) ? level1.rooms.map(room => ({ ...room, level: room?.level ?? 1 })) : (Array.isArray(level0?.rooms) ? level0.rooms : [])),
        canopies: Array.isArray(project?.canopies) ? project.canopies : (Array.isArray(level1?.canopies) ? level1.canopies : (Array.isArray(level0?.canopies) ? level0.canopies : undefined))
      })
    };
    
    // Compile tous les messages
    const allErrors = [];
    const allWarnings = [];
    
    for (const [rule, result] of Object.entries(checks)) {
      const ruleInfo = RULES[rule];
      
      for (const error of result.errors) {
        allErrors.push({
          severity: ruleInfo.severity,
          rule: ruleInfo.name,
          message: error
        });
      }
      
      for (const warning of result.warnings) {
        allWarnings.push({
          severity: 'warning',
          rule: ruleInfo.name,
          message: warning
        });
      }
    }
    
    const unverifiableChecks = Object.values(checks).flatMap(result => result.unverifiable || []);
    const verificationIncomplete = Object.values(checks).some(result => ['partial', 'unverifiable'].includes(result.status));
    const valid = allErrors.length === 0 && !verificationIncomplete;
    
    return {
      valid,
      status: verificationIncomplete ? 'incomplete' : (valid ? 'verified' : 'non-compliant'),
      score: valid ? 100 : Math.max(0, 100 - allErrors.length * 25 - unverifiableChecks.length * 5),
      checks,
      errors: allErrors,
      warnings: allWarnings,
      summary: {
        errors: allErrors.length,
        warnings: allWarnings.length,
        passed: Object.values(checks).filter(c => c.valid).length,
        total: Object.keys(checks).length,
        unverifiable: unverifiableChecks.length,
        verificationStatus: verificationIncomplete ? 'incomplete' : 'verified'
      }
    };
  }

  // =====================================================================
  // API PUBLIQUE
  // =====================================================================

  return {
    generateReport,
    checkStairwells,
    checkLoadBearingWalls,
    checkNaturalLight,
    checkCeilingHeight,
    checkSurfaceConsistency,
    checkRoofCoverage,
    RULES,
    THRESHOLDS
  };
})();

if (typeof module !== 'undefined') module.exports = RPlus1Checker;
