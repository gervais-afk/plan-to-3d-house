/**
 * CODE COMPLIANCE — Vérification de conformité réglementaire
 * 
 * Vérifie automatiquement la conformité d'un projet selon :
 * - PLU (Plan Local d'Urbanisme) : CES, COS, hauteur, recul, espaces verts
 * - RE2020 (Réglementation Environnementale) : Bbio simplifié, baies vitrées
 * - PMR (Personnes à Mobilité Réduite) : accessibilité
 * - Habitabilité : surfaces minimales, hauteur sous plafond
 * 
 * Compatible navigateur et Node.js.
 */
const CodeCompliance = (() => {
  'use strict';

  // =====================================================================
  // RÈGLES RÉGLEMENTAIRES
  // =====================================================================

  const PLU_RULES = {
    // Coefficient d'Emprise au Sol (max 40% en zone résidentielle)
    maxCES: 0.40,
    // Coefficient d'Occupation des Sol (max 1.5 en zone résidentielle)
    maxCOS: 1.5,
    // Hauteur maximale (12m en zone résidentielle)
    maxHeight: 12,
    // Recul par rapport aux limites (3m minimum)
    minSetback: 3,
    // Espaces verts minimum (20% de la surface du terrain)
    minGreenSpace: 0.20
  };

  const RE2020_RULES = {
    // Besoin Bioclimatique (Bbio) max selon zone
    // Zone H1a (nord) : 60, H2c (sud) : 50, H3 (littoral) : 45
    maxBbio: {
      H1: 60,
      H2: 55,
      H3: 45
    },
    // Ratio baies vitrées / surface habitable (min 1/6)
    minBayRatio: 1 / 6,
    // Surface de baies minimum par pièce habitable
    minBayPerRoom: 0.5 // m²
  };

  const PMR_RULES = {
    // Largeur minimum passage
    minCirculationWidth: 1.20,
    // Largeur minimum porte
    minDoorWidth: 0.90,
    // Pente maximum rampe
    maxRampSlope: 0.05,
    // Espace rotation minimum
    minRotationDiameter: 1.50,
    // Hauteur seuil maximum
    maxThresholdHeight: 0.02
  };

  const HABITABILITY_RULES = {
    // Surfaces minimales par type de pièce (m²)
    minSurface: {
      sejour: 14,
      chambre: 9,
      cuisine: 7,
      sdb: 3.5,
      wc: 1.5,
      bureau: 6,
      default: 5
    },
    // Hauteur sous plafond minimum
    minCeilingHeight: 2.20,
    // Éclairage naturel obligatoire pour pièces habitables
    requireNaturalLight: true
  };

  // =====================================================================
  // VÉRIFICATION PLU
  // =====================================================================

  /**
   * Vérifie la conformité au PLU.
   * @param {object} project — { rooms, walls, terrain }
   * @param {object} terrain — { area, width, depth }
   * @returns {object} — { compliant: bool, violations: [], warnings: [] }
   */
  function checkPLU(project = {}, terrain = null) {
    const violations = [];
    const warnings = [];
    const unverifiable = [];
    const terrainArea = Number(terrain?.area);
    if (!Number.isFinite(terrainArea) || terrainArea <= 0) {
      return { compliant: true, status: 'unverifiable', verifiable: false, violations, warnings: ['Terrain non défini, vérification PLU ignorée'], unverifiable: ['Surface du terrain absente ou invalide'] };
    }

    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const floorAreas = rooms.map(room => ({ room, area: projectRoomArea(room) }));
    const unmeasured = floorAreas.filter(item => !(item.area > 0));
    if (!rooms.length) unverifiable.push('Aucune pièce mesurée pour calculer CES/COS');
    if (unmeasured.length) unverifiable.push(`${unmeasured.length} pièce(s) sans aire canonique mesurable pour le calcul CES/COS`);

    const groundRooms = floorAreas.filter(({ room }) => (Number(room?.level) || 0) === 0);
    const builtArea = groundRooms.reduce((sum, item) => sum + item.area, 0);
    const totalFloorArea = floorAreas.reduce((sum, item) => sum + item.area, 0);
    const ces = builtArea / terrainArea;
    const cos = totalFloorArea / terrainArea;

    if (ces > PLU_RULES.maxCES) {
      violations.push({ rule: 'CES', value: round2(ces * 100) + '%', limit: (PLU_RULES.maxCES * 100) + '%',
        message: `Emprise au sol ${(ces * 100).toFixed(1)}% dépasse le maximum autorisé ${PLU_RULES.maxCES * 100}%` });
    }
    if (cos > PLU_RULES.maxCOS) {
      violations.push({ rule: 'COS', value: round2(cos), limit: PLU_RULES.maxCOS,
        message: `COS ${cos.toFixed(2)} dépasse le maximum autorisé ${PLU_RULES.maxCOS}` });
    }

    const maxHeight = computeMaxHeight(project);
    if (Number.isFinite(maxHeight) && maxHeight > PLU_RULES.maxHeight) {
      violations.push({ rule: 'Hauteur', value: round2(maxHeight) + 'm', limit: PLU_RULES.maxHeight + 'm',
        message: `Hauteur ${maxHeight.toFixed(2)}m dépasse le maximum autorisé ${PLU_RULES.maxHeight}m` });
    } else if (!Number.isFinite(maxHeight) || maxHeight <= 0) {
      unverifiable.push('Hauteur totale du bâtiment non vérifiable : hauteur des murs/étages absente');
    }

    const setbacks = computeSetbacks(project, terrain);
    if (setbacks.verifiable && setbacks.min < PLU_RULES.minSetback) {
      warnings.push({ rule: 'Recul', value: round2(setbacks.min) + 'm', limit: PLU_RULES.minSetback + 'm',
        message: `Recul minimum ${setbacks.min.toFixed(2)}m inférieur au recommandé ${PLU_RULES.minSetback}m` });
    } else if (!setbacks.verifiable) {
      unverifiable.push('Recul par rapport aux limites non vérifiable : emprise géométrique absente');
    }

    const greenSpace = terrainArea - builtArea;
    const greenRatio = greenSpace / terrainArea;
    if (Number.isFinite(greenRatio) && greenRatio < PLU_RULES.minGreenSpace) {
      warnings.push({ rule: 'Espaces verts', value: round2(greenRatio * 100) + '%', limit: (PLU_RULES.minGreenSpace * 100) + '%',
        message: `Espaces verts ${(greenRatio * 100).toFixed(1)}% inférieurs au minimum recommandé ${PLU_RULES.minGreenSpace * 100}%` });
    }

    const status = unverifiable.length ? (rooms.length || Number.isFinite(maxHeight) ? 'partial' : 'unverifiable') : 'verified';
    return {
      compliant: violations.length === 0 && status === 'verified',
      status,
      verifiable: status === 'verified',
      violations,
      warnings,
      unverifiable,
      metrics: {
        builtAreaM2: round2(builtArea),
        totalFloorAreaM2: round2(totalFloorArea),
        ces: round2(ces),
        cos: round2(cos),
        maxHeight: Number.isFinite(maxHeight) ? round2(maxHeight) : null,
        minSetback: setbacks.verifiable ? round2(setbacks.min) : null,
        greenRatio: round2(greenRatio)
      }
    };
  }

  function computeBuiltArea(project) {
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    return rooms.filter(room => (Number(room?.level) || 0) === 0).reduce((sum, room) => sum + projectRoomArea(room), 0);
  }

  function computeTotalFloorArea(project) {
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    return rooms.reduce((sum, room) => sum + projectRoomArea(room), 0);
  }

  function wallHeightsForProject(project = {}) {
    const config = project?.config || {};
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const levels = new Set([...walls.map(wall => Math.max(0, Number(wall?.level) || 0)), ...(Array.isArray(project?.rooms) ? project.rooms.map(room => Math.max(0, Number(room?.level) || 0)) : [])]);
    if (!levels.size) levels.add(0);
    const values = [];
    const unverifiable = [];
    for (const level of [...levels].sort((a, b) => a - b)) {
      const levelWalls = walls.filter(wall => (Number(wall?.level) || 0) === level);
      const configuredLevel = Number(config.levelHeights?.[level]);
      const configuredWall = Number(config.wallHeight ?? project?.wallHeight);
      const fallback = [configuredLevel, configuredWall].find(height => Number.isFinite(height) && height > 0);
      if (!levelWalls.length) {
        if (fallback) values.push({ level, height: fallback, source: Number.isFinite(configuredLevel) && configuredLevel > 0 ? 'levelHeights' : 'config.wallHeight' });
        else unverifiable.push(`Niveau ${level} : HSP de mur absente`);
        continue;
      }
      for (const [index, wall] of levelWalls.entries()) {
        const explicit = Number(wall?.wallHeight ?? wall?.height ?? wall?.h);
        const height = Number.isFinite(explicit) && explicit > 0 ? explicit : fallback;
        if (!Number.isFinite(height) || height <= 0) {
          unverifiable.push(`Mur ${index + 1} du niveau ${level} : HSP non mesurée`);
          continue;
        }
        values.push({ level, height, source: Number.isFinite(explicit) && explicit > 0 ? 'wall' : 'config' });
      }
    }
    return { values, unverifiable };
  }

  function computeMaxHeight(project = {}) {
    const config = project?.config || {};
    const explicitTotal = Number(config.totalHeight ?? config.buildingHeight ?? project?.totalHeight ?? project?.buildingHeight);
    if (Number.isFinite(explicitTotal) && explicitTotal > 0) return explicitTotal;
    // Compatibilité : certains projets sauvegardent la hauteur totale dans `config.height`.
    // Contrairement à un défaut implicite, cette valeur explicite est une mesure fournie par le projet.
    const legacyTotal = Number(config.height);
    if (Number.isFinite(legacyTotal) && legacyTotal > 0) return legacyTotal;
    const resolved = wallHeightsForProject(project);
    if (!resolved.values.length || resolved.unverifiable.length) return NaN;
    const topLevel = Math.max(...resolved.values.map(item => item.level));
    const floorHeight = Number(config.floorHeight);
    if (topLevel > 0 && Number.isFinite(floorHeight) && floorHeight > 0) {
      return topLevel * floorHeight + Math.max(...resolved.values.filter(item => item.level === topLevel).map(item => item.height));
    }
    return Math.max(...resolved.values.map(item => item.height));
  }

  function computeSetbacks(project, terrain) {
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const bounds = computeBounds(rooms);
    const xMin = Number(terrain?.xMin ?? 0), zMin = Number(terrain?.zMin ?? 0);
    const xMax = Number(terrain?.xMax ?? (Number.isFinite(Number(terrain?.width)) ? xMin + Number(terrain.width) : NaN));
    const zMax = Number(terrain?.zMax ?? (Number.isFinite(Number(terrain?.depth)) ? zMin + Number(terrain.depth) : NaN));
    if (!bounds || ![xMin, xMax, zMin, zMax].every(Number.isFinite) || xMax <= xMin || zMax <= zMin) return { min: NaN, verifiable: false };
    const setbacks = [bounds.xMin - xMin, xMax - bounds.xMax, bounds.zMin - zMin, zMax - bounds.zMax];
    return { min: Math.min(...setbacks), verifiable: true };
  }


  // =====================================================================
  // VÉRIFICATION RE2020
  // =====================================================================

  /**
   * Vérifie la conformité RE2020 (simplifié).
   * @param {object} project
   * @param {string} climateZone — 'H1'|'H2'|'H3'
   * @returns {object}
   */
  function openingDimension(opening, shortName, longName) {
    const value = Number(opening?.[shortName] ?? opening?.[longName]);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  function collectProjectOpenings(project = {}) {
    const entries = [];
    const seenObjects = new Set();
    const seenSignatures = new Set();
    const signature = (opening, context = {}) => {
      const type = String(opening?.type || '').toLowerCase();
      const level = opening?.level ?? context.level ?? 0;
      const id = opening?.id ?? opening?._id;
      if (id !== undefined && id !== null) return `id:${id}:level:${level}`;
      const wallRef = opening?.wallId ?? opening?.wallIndex ?? context.wallId ?? context.wallIndex;
      if (wallRef === undefined || wallRef === null) return null;
      const at = Number.isFinite(Number(opening?.at)) ? Number(opening.at).toFixed(4) : '';
      return `wall:${wallRef}:level:${level}:${type}:${at}:${openingDimension(opening, 'w', 'width').toFixed(4)}:${openingDimension(opening, 'h', 'height').toFixed(4)}`;
    };
    const add = (opening, context = {}) => {
      if (!opening || typeof opening !== 'object' || seenObjects.has(opening)) return;
      seenObjects.add(opening);
      const key = signature(opening, context);
      if (key && seenSignatures.has(key)) return;
      if (key) seenSignatures.add(key);
      entries.push({ opening, ...context });
    };
    (Array.isArray(project?.openings) ? project.openings : []).forEach(opening => add(opening, {
      wallId: opening?.wallId, wallIndex: opening?.wallIndex, level: opening?.level, wall: null
    }));
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    walls.forEach((wall, wallIndex) => (Array.isArray(wall?.openings) ? wall.openings : []).forEach(opening => add(opening, {
      wallId: wall?.id, wallIndex, level: wall?.level, wall
    })));
    return entries;
  }

  function wallTouchesRoom(wall, room) {
    if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return false;
    const polygon = roomPolygon(room);
    if (!polygon) return false;
    const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
    if (![...a, ...b].every(Number.isFinite)) return false;
    const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
    if (length <= 1e-8) return false;
    const ux = dx / length, uz = dz / length;
    for (let i = 0; i < polygon.length; i++) {
      const c = polygon[i], d = polygon[(i + 1) % polygon.length];
      const ex = d[0] - c[0], ez = d[1] - c[1], edgeLength = Math.hypot(ex, ez);
      if (edgeLength <= 1e-8) continue;
      const vx = ex / edgeLength, vz = ez / edgeLength;
      if (Math.abs(ux * vz - uz * vx) > 0.01) continue;
      const lineDistance = point => Math.abs((point[0] - c[0]) * vz - (point[1] - c[1]) * vx);
      if (Math.max(lineDistance(a), lineDistance(b)) > 0.12) continue;
      const projections = [a, b].map(point => (point[0] - c[0]) * vx + (point[1] - c[1]) * vz);
      if (Math.min(edgeLength, Math.max(...projections)) >= Math.max(0, Math.min(...projections)) - 0.12) return true;
    }
    return false;
  }

  function roomPolygon(room) {
    const polygon = Array.isArray(room?.poly) ? room.poly.map(point => Array.isArray(point)
      ? [Number(point[0]), Number(point[1])] : [Number(point?.x), Number(point?.z ?? point?.y)]) : null;
    if (polygon?.length >= 3 && polygon.every(point => point.every(Number.isFinite))) return polygon;
    const bounds = room?.bounds;
    if (!bounds || typeof bounds !== 'object') return null;
    const x0 = Number(bounds.xMin ?? bounds.x), z0 = Number(bounds.zMin ?? bounds.z);
    const width = Number.isFinite(Number(bounds.xMax)) ? Number(bounds.xMax) - x0 : Number(bounds.w ?? bounds.width);
    const depth = Number.isFinite(Number(bounds.zMax)) ? Number(bounds.zMax) - z0 : Number(bounds.d ?? bounds.depth);
    if (![x0, z0, width, depth].every(Number.isFinite) || width <= 0 || depth <= 0) return null;
    return [[x0, z0], [x0 + width, z0], [x0 + width, z0 + depth], [x0, z0 + depth]];
  }

  function roomCenter(room) {
    const polygon = roomPolygon(room);
    if (!polygon) return null;
    return [polygon.reduce((sum, point) => sum + point[0], 0) / polygon.length,
      polygon.reduce((sum, point) => sum + point[1], 0) / polygon.length];
  }

  function wallSeparatesRooms(wall, roomA, roomB) {
    if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return false;
    const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
    const centerA = roomCenter(roomA), centerB = roomCenter(roomB);
    if (![...a, ...b].every(Number.isFinite) || !centerA || !centerB) return false;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const sideA = dx * (centerA[1] - a[1]) - dz * (centerA[0] - a[0]);
    const sideB = dx * (centerB[1] - a[1]) - dz * (centerB[0] - a[0]);
    return sideA * sideB < -1e-6;
  }

  function wallFullyAlongRoomBoundary(wall, room) {
    if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return false;
    const polygon = roomPolygon(room);
    if (!polygon) return false;
    const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
    if (![...a, ...b].every(Number.isFinite)) return false;
    for (let i = 0; i < polygon.length; i++) {
      const c = polygon[i], d = polygon[(i + 1) % polygon.length];
      const ex = d[0] - c[0], ez = d[1] - c[1], length = Math.hypot(ex, ez);
      if (length <= 1e-8) continue;
      const ux = ex / length, uz = ez / length;
      const distance = point => Math.abs((point[0] - c[0]) * uz - (point[1] - c[1]) * ux);
      if (distance(a) > 0.12 || distance(b) > 0.12) continue;
      const projections = [a, b].map(point => (point[0] - c[0]) * ux + (point[1] - c[1]) * uz);
      if (Math.min(...projections) >= -0.12 && Math.max(...projections) <= length + 0.12) return true;
    }
    return false;
  }

  function openingWithinRoomBoundary(wall, opening, room) {
    const at = Number(opening?.at);
    if (!Number.isFinite(at) || !Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return false;
    const a = wall.from.slice(0, 2).map(Number), b = wall.to.slice(0, 2).map(Number);
    const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
    if (!Number.isFinite(length) || length <= 1e-8) return false;
    const center = [a[0] + dx / length * at, a[1] + dz / length * at];
    const half = openingDimension(opening, 'w', 'width') / 2;
    const polygon = roomPolygon(room);
    if (!polygon) return false;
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

  function exteriorWallForRoom(wall, room, rooms) {
    const type = String(wall?.type || '').toLowerCase();
    if (['int', 'interior', 'partition', 'cloison'].includes(type) || wall?.exterior === false) return false;
    if (['ext', 'exterior', 'outside'].includes(type) || wall?.exterior === true) return true;
    if (rooms.some(other => other !== room && wallSeparatesRooms(wall, room, other))) return false;
    return true;
  }

  function openingsForRoom(room, rooms, project, allOpenings) {
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const wallIds = new Set([...(Array.isArray(room?.wallIds) ? room.wallIds : []), ...(Array.isArray(room?.walls) ? room.walls.map(wall => typeof wall === 'object' ? wall.id : wall) : [])]
      .filter(value => value !== undefined && value !== null));
    const linkedWalls = walls.map((wall, index) => {
      const explicit = (room?.id !== undefined && (wall?.roomId === room.id || (Array.isArray(wall?.roomIds) && wall.roomIds.includes(room.id)))) ||
        (wall?.id !== undefined && wallIds.has(wall.id)) || wallIds.has(index) || wallIds.has(String(index));
      return { wall, index, explicit, geometric: wallTouchesRoom(wall, room) };
    }).filter(item => item.explicit || item.geometric);
    const entries = [];
    let ambiguousOpening = false;
    (Array.isArray(room?.openings) ? room.openings : []).forEach(opening => entries.push({ opening, wall: null, level: room?.level }));
    for (const item of allOpenings) {
      const opening = item.opening;
      if (opening?.roomId === room?.id && opening?.wallId === undefined && opening?.wallIndex === undefined) {
        entries.push({ opening, wall: null, level: room?.level });
        continue;
      }
      const linked = linkedWalls.find(({ wall, index }) =>
        (opening?.wallId !== undefined && opening.wallId === wall?.id) ||
        (opening?.wallIndex !== undefined && Number(opening.wallIndex) === index) ||
        (item.wall === wall && item.wallIndex === index));
      if (!linked || !exteriorWallForRoom(linked.wall, room, rooms)) continue;
      if (linked.explicit || wallFullyAlongRoomBoundary(linked.wall, room) || openingWithinRoomBoundary(linked.wall, opening, room)) {
        entries.push({ opening, wall: linked.wall, wallIndex: linked.index, level: linked.wall?.level });
      } else if (['window', 'bay'].includes(String(opening?.type || '').toLowerCase())) {
        // Un mur long peut border plusieurs pièces ; sans position mesurée de la baie, ne l'attribue pas à chacune.
        ambiguousOpening = true;
      }
    }
    const unique = [];
    const seenObjects = new Set();
    const seenKeys = new Set();
    for (const item of entries) {
      if (seenObjects.has(item.opening)) continue;
      seenObjects.add(item.opening);
      const key = item.opening?.id != null
        ? `id:${item.opening.id}:${item.level ?? 0}`
        : item.wall ? `wall:${item.wall.id ?? item.wallIndex}:${item.level ?? 0}:${item.opening?.type}:${item.opening?.at}:${item.opening?.w ?? item.opening?.width}:${item.opening?.h ?? item.opening?.height}`
          : null;
      if (key && seenKeys.has(key)) continue;
      if (key) seenKeys.add(key);
      unique.push(item.opening);
    }
    const hasRoomData = Array.isArray(room?.openings) || wallIds.size > 0 ||
      (room?.id !== undefined && allOpenings.some(item => item.opening?.roomId === room.id)) ||
      (roomPolygon(room) && linkedWalls.length > 0 && walls.length > 0 && walls.every(wall => Array.isArray(wall?.from) && Array.isArray(wall?.to)) && !ambiguousOpening);
    return {
      openings: unique.filter(opening => ['window', 'bay'].includes(String(opening?.type || '').toLowerCase())),
      verifiable: Boolean(hasRoomData) && !ambiguousOpening
    };
  }

  function computeTotalBayArea(project) {
    const glazed = collectProjectOpenings(project).filter(item => ['window', 'bay'].includes(String(item.opening?.type || '').toLowerCase()));
    return glazed.reduce((sum, item) => {
      const width = openingDimension(item.opening, 'w', 'width');
      const height = openingDimension(item.opening, 'h', 'height');
      return width > 0 && height > 0 ? sum + width * height : sum;
    }, 0);
  }

  function checkRE2020(project = {}, climateZone = 'H2') {
    const violations = [];
    const warnings = [];
    const unverifiable = [];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const habitableRooms = rooms.filter(room => room?.habitable !== false);
    const roomAreas = habitableRooms.map(room => ({ room, area: projectRoomArea(room) }));
    const totalHabitableArea = roomAreas.reduce((sum, item) => sum + item.area, 0);
    if (!habitableRooms.length || roomAreas.some(item => item.area <= 0)) unverifiable.push('Surface habitable incomplète ou absente : ratio baies/surface non vérifiable');

    const allOpenings = collectProjectOpenings(project);
    const glazing = allOpenings.filter(item => ['window', 'bay'].includes(String(item.opening?.type || '').toLowerCase()));
    const measuredGlazing = glazing.filter(item => openingDimension(item.opening, 'w', 'width') > 0 && openingDimension(item.opening, 'h', 'height') > 0);
    const unmeasuredGlazing = glazing.length - measuredGlazing.length;
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    // `walls: []` est une déclaration explicite d'absence d'ouvertures ; un tableau non vide doit
    // exposer la liste des baies pour chacun de ses murs avant de conclure.
    const openingDataPresent = Array.isArray(project?.openings) || (Array.isArray(project?.walls) && walls.every(wall => Array.isArray(wall?.openings)));
    if (!openingDataPresent) unverifiable.push('Ouvertures non vérifiables : aucune liste d’ouvertures explicite dans le projet');
    if (unmeasuredGlazing) unverifiable.push(`${unmeasuredGlazing} ouverture(s) vitrée(s) sans largeur/hauteur mesurée`);

    const totalBayArea = measuredGlazing.reduce((sum, item) => sum + openingDimension(item.opening, 'w', 'width') * openingDimension(item.opening, 'h', 'height'), 0);
    const canVerifyGlobalRatio = totalHabitableArea > 0 && roomAreas.every(item => item.area > 0) && openingDataPresent && unmeasuredGlazing === 0;
    const bayRatio = canVerifyGlobalRatio ? totalBayArea / totalHabitableArea : null;
    if (canVerifyGlobalRatio && bayRatio < RE2020_RULES.minBayRatio) {
      violations.push({
        rule: 'Ratio baies',
        value: bayRatio > 0 ? `1/${round2(1 / bayRatio)}` : '0%',
        limit: `1/${round2(1 / RE2020_RULES.minBayRatio)}`,
        message: `Ratio baies/surface ${bayRatio > 0 ? `1/${(1 / bayRatio).toFixed(1)}` : '0%'} inférieur au minimum 1/${(1 / RE2020_RULES.minBayRatio).toFixed(0)}`
      });
    }

    let roomsWithMeasuredGlazing = 0;
    for (const { room, area } of roomAreas) {
      if (area <= 0) continue;
      const roomGlazing = openingsForRoom(room, habitableRooms, project, allOpenings);
      if (!roomGlazing.verifiable) {
        unverifiable.push(`Pièce ${room.name || room.id || 'inconnue'} : vitrage par pièce non vérifiable (ouvertures non rattachées)`);
        continue;
      }
      const roomUnmeasured = roomGlazing.openings.some(opening => openingDimension(opening, 'w', 'width') <= 0 || openingDimension(opening, 'h', 'height') <= 0);
      if (roomUnmeasured) {
        unverifiable.push(`Pièce ${room.name || room.id || 'inconnue'} : une ouverture vitrée n’a pas de dimensions mesurées`);
        continue;
      }
      roomsWithMeasuredGlazing++;
      const roomBayArea = roomGlazing.openings.reduce((sum, opening) => sum + openingDimension(opening, 'w', 'width') * openingDimension(opening, 'h', 'height'), 0);
      if (roomBayArea < RE2020_RULES.minBayPerRoom) {
        warnings.push({
          rule: 'Baies par pièce', room: room.name || room.id, value: round2(roomBayArea) + 'm²', limit: RE2020_RULES.minBayPerRoom + 'm²',
          message: `Pièce "${room.name || room.id}" : surface vitrée mesurée ${roomBayArea.toFixed(2)}m² inférieure au recommandé ${RE2020_RULES.minBayPerRoom}m²`
        });
      }
    }

    const bbioEstimate = estimateBbio(project, climateZone);
    const maxBbio = RE2020_RULES.maxBbio[climateZone] || RE2020_RULES.maxBbio.H2;
    if (bbioEstimate > maxBbio) warnings.push({
      rule: 'Bbio', value: round2(bbioEstimate), limit: maxBbio,
      message: `Bbio estimé ${bbioEstimate.toFixed(1)} dépasse le maximum ${maxBbio} pour zone ${climateZone} (vérification simplifiée)`
    });

    const status = unverifiable.length ? (roomAreas.some(item => item.area > 0) || openingDataPresent ? 'partial' : 'unverifiable') : 'verified';
    return {
      compliant: violations.length === 0 && status === 'verified',
      status,
      verifiable: status === 'verified',
      violations,
      warnings,
      unverifiable,
      metrics: {
        bayRatio: bayRatio === null ? null : round2(bayRatio),
        totalBayArea: round2(totalBayArea),
        glazedOpeningsCount: glazing.length,
        measuredGlazingOpenings: measuredGlazing.length,
        unmeasuredGlazingOpenings: unmeasuredGlazing,
        roomsWithMeasuredGlazing,
        totalHabitableArea: round2(totalHabitableArea),
        bbioEstimate: round2(bbioEstimate),
        climateZone
      }
    };
  }

  function estimateBbio(project, climateZone) {
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const totalArea = rooms.filter(room => room?.habitable !== false).reduce((sum, room) => sum + projectRoomArea(room), 0);
    const totalBayArea = computeTotalBayArea(project);
    let bbio = climateZone === 'H1' ? 50 : climateZone === 'H3' ? 40 : 45;
    const bayRatio = totalArea > 0 ? totalBayArea / totalArea : null;
    if (bayRatio !== null && bayRatio < 0.15) bbio += 10;
    const bounds = computeBounds(rooms.filter(room => room?.habitable !== false));
    if (bounds && totalArea > 0) {
      const footprint = (bounds.xMax - bounds.xMin) * (bounds.zMax - bounds.zMin);
      if (footprint > 0 && totalArea / footprint > 0.85) bbio -= 5;
    }
    return Math.max(0, bbio);
  }

  // =====================================================================
  // VÉRIFICATION PMR
  // =====================================================================

  /**
   * Vérifie la conformité PMR (accessibilité).
   * @param {object} project
   * @returns {object}
   */
  function checkPMR(project = {}) {
    const violations = [];
    const warnings = [];
    const unverifiable = [];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const circulations = detectCirculations(project);

    for (const circulation of circulations) {
      if (circulation.width < PMR_RULES.minCirculationWidth) {
        violations.push({
          rule: 'Circulation', location: circulation.location || 'Non spécifié',
          value: round2(circulation.width) + 'm', limit: PMR_RULES.minCirculationWidth + 'm',
          message: `Largeur circulation ${circulation.width.toFixed(2)}m inférieure au minimum ${PMR_RULES.minCirculationWidth}m`
        });
      }
    }
    if (circulations.status !== 'verified') {
      const detail = (circulations.unverifiable || []).join('; ') || 'largeur non mesurée';
      unverifiable.push(...(circulations.unverifiable || ['Largeur des circulations non vérifiable']));
      warnings.push({ rule: 'Circulation', status: 'unverifiable', message: `Largeur des circulations non vérifiable : ${detail}` });
    }

    const openings = collectProjectOpenings(project);
    const doors = openings.filter(item => String(item.opening?.type || '').toLowerCase() === 'door');
    const doorDataPresent = Array.isArray(project?.openings) || (walls.length > 0 && walls.every(wall => Array.isArray(wall?.openings)));
    if (!doorDataPresent) {
      unverifiable.push('Portes non vérifiables : liste d’ouvertures absente');
      warnings.push({ rule: 'Porte PMR', status: 'unverifiable', message: 'Largeur des portes non vérifiable : aucune liste d’ouvertures explicite.' });
    }
    for (const { opening } of doors) {
      const width = openingDimension(opening, 'w', 'width');
      if (!width) {
        const message = `Porte ${opening?.id || ''} : largeur non mesurée`.trim();
        unverifiable.push(message);
        warnings.push({ rule: 'Porte PMR', status: 'unverifiable', message });
      } else if (width < PMR_RULES.minDoorWidth) {
        violations.push({
          rule: 'Porte PMR', value: round2(width) + 'm', limit: PMR_RULES.minDoorWidth + 'm',
          message: `Largeur porte ${width.toFixed(2)}m inférieure au minimum ${PMR_RULES.minDoorWidth}m`
        });
      }
    }

    const hasGroundFloorBedroom = rooms.some(room => room?.type === 'chambre' && room?.habitable !== false && (Number(room.level) === 0 || room.level === undefined || room.level === null));
    const hasGroundFloorBathroom = rooms.some(room => room?.type === 'sdb' && room?.habitable !== false && (Number(room.level) === 0 || room.level === undefined || room.level === null));
    if (!hasGroundFloorBedroom) warnings.push({ rule: 'Chambre RDC', message: 'Aucune chambre détectée au RDC (recommandé pour PMR)' });
    if (!hasGroundFloorBathroom) warnings.push({ rule: 'SDB RDC', message: 'Aucune salle de bain détectée au RDC (recommandé pour PMR)' });

    const status = violations.length ? 'non-compliant'
      : unverifiable.length ? (circulations.length || doors.length || rooms.length ? 'partial' : 'unverifiable')
        : 'verified';
    return {
      compliant: violations.length === 0 && status === 'verified',
      status,
      verifiable: unverifiable.length === 0,
      violations,
      warnings,
      unverifiable,
      metrics: {
        circulationsChecked: circulations.length,
        circulationsStatus: circulations.status,
        doorsChecked: doors.length,
        measuredDoors: doors.filter(item => openingDimension(item.opening, 'w', 'width') > 0).length,
        unmeasuredDoors: doors.filter(item => openingDimension(item.opening, 'w', 'width') <= 0).length
      }
    };
  }

  /**
   * Retourne les circulations dont une largeur libre est explicitement mesurable.
   * Un rectangle est mesuré par son petit côté ; les polygones complexes non cotés restent non vérifiables.
   */
  function detectCirculations(project = {}) {
    const circulations = [];
    const unverifiable = [];
    const explicit = Array.isArray(project?.circulations) ? project.circulations : [];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const candidates = explicit.length
      ? explicit.map(item => ({ item, explicit: true }))
      : rooms.filter(room => /circulation|couloir|d[ée]gagement|hall|passage/i.test(`${room?.type || ''} ${room?.name || ''}`))
        .map(item => ({ item, explicit: false }));

    const axisAlignedRectangle = polygon => {
      if (!Array.isArray(polygon) || polygon.length !== 4) return false;
      const points = polygon.map(point => Array.isArray(point) ? [Number(point[0]), Number(point[1])] : [Number(point?.x), Number(point?.z ?? point?.y)]);
      if (!points.every(point => point.every(Number.isFinite))) return false;
      const xMin = Math.min(...points.map(point => point[0])), xMax = Math.max(...points.map(point => point[0]));
      const zMin = Math.min(...points.map(point => point[1])), zMax = Math.max(...points.map(point => point[1]));
      if (xMax <= xMin || zMax <= zMin) return false;
      const corners = new Set(points.map(point => `${point[0]}:${point[1]}`));
      return corners.size === 4 && [[xMin, zMin], [xMax, zMin], [xMax, zMax], [xMin, zMax]].every(point => corners.has(`${point[0]}:${point[1]}`));
    };
    const dimensions = item => {
      const bounds = item?.bounds || item;
      if (!bounds || typeof bounds !== 'object') return null;
      const x0 = Number(bounds.xMin ?? bounds.x);
      const z0 = Number(bounds.zMin ?? bounds.z);
      const width = Number.isFinite(Number(bounds.xMax)) ? Number(bounds.xMax) - x0 : Number(bounds.w ?? bounds.width);
      const depth = Number.isFinite(Number(bounds.zMax)) ? Number(bounds.zMax) - z0 : Number(bounds.d ?? bounds.depth);
      return [x0, z0, width, depth].every(Number.isFinite) && width > 0 && depth > 0 ? { width, depth } : null;
    };

    candidates.forEach(({ item, explicit: isExplicit }, index) => {
      const label = item?.name || item?.id || `Dégagement ${index + 1}`;
      const clearWidth = Number(item?.clearWidth);
      if (Number.isFinite(clearWidth) && clearWidth > 0) {
        circulations.push({ ...item, width: clearWidth, location: item.location || label });
        return;
      }
      if (isExplicit) {
        const width = Number(item?.width ?? item?.w);
        if (Number.isFinite(width) && width > 0) {
          circulations.push({ ...item, width, location: item.location || label });
          return;
        }
      }
      if (Array.isArray(item?.poly) && !axisAlignedRectangle(item.poly)) {
        unverifiable.push(`${label} : largeur minimale d'un polygone non rectangulaire non calculée`);
        return;
      }
      const measured = dimensions(item);
      if (measured) {
        circulations.push({ ...item, width: Math.min(measured.width, measured.depth), location: item.location || label });
        return;
      }
      unverifiable.push(`${label} : largeur libre absente`);
    });

    if (!candidates.length) unverifiable.push('Aucun dégagement/couloir avec mesure explicite dans le projet');
    const status = unverifiable.length ? (circulations.length ? 'partial' : 'unverifiable') : 'verified';
    circulations.status = status;
    circulations.verifiable = status === 'verified';
    circulations.unverifiable = unverifiable;
    return circulations;
  }

  // =====================================================================
  // VÉRIFICATION HABITABILITÉ
  // =====================================================================

  /**
   * Vérifie l'habitabilité (surfaces minimales, hauteur).
   * @param {object} project
   * @returns {object}
   */
  function checkHabitability(project = {}) {
    const violations = [];
    const warnings = [];
    const unverifiable = [];
    const rooms = (Array.isArray(project?.rooms) ? project.rooms : []).filter(room => room?.habitable !== false);
    const config = project?.config || {};
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    let roomsWithMeasuredArea = 0;
    let roomsWithMeasuredHeight = 0;

    for (const room of rooms) {
      const label = room.name || room.id || 'inconnue';
      const area = projectRoomArea(room);
      const minRequired = HABITABILITY_RULES.minSurface[room?.type] || HABITABILITY_RULES.minSurface.default;
      if (area > 0) {
        roomsWithMeasuredArea++;
        if (area < minRequired) violations.push({
          rule: 'Surface minimum', room: room.name || room.id, type: room.type,
          value: round2(area) + 'm²', limit: minRequired + 'm²',
          message: `Pièce "${label}" : surface ${area.toFixed(2)}m² inférieure au minimum ${minRequired}m² pour type ${room.type}`
        });
      } else {
        const message = `Pièce "${label}" : surface non vérifiable (area, bounds et poly absents ou invalides)`;
        warnings.push({ rule: 'Surface minimum', room: room.name || room.id, status: 'unverifiable', message });
        unverifiable.push(message);
      }

      const level = Math.max(0, Number(room?.level) || 0);
      const directHeight = Number(room?.ceilingHeight ?? room?.wallHeight ?? room?.height);
      const configuredLevel = Number(config.levelHeights?.[level]);
      const configuredWall = Number(config.wallHeight);
      const fallback = [configuredLevel, configuredWall].find(height => Number.isFinite(height) && height > 0);
      const levelWalls = walls.filter(wall => (Number(wall?.level) || 0) === level);
      const wallHeights = levelWalls.map(wall => Number(wall?.wallHeight ?? wall?.height ?? wall?.h))
        .filter(height => Number.isFinite(height) && height > 0);
      const height = Number.isFinite(directHeight) && directHeight > 0 ? directHeight
        : fallback || (levelWalls.length && wallHeights.length === levelWalls.length ? Math.min(...wallHeights) : NaN);
      if (Number.isFinite(height) && height > 0) {
        roomsWithMeasuredHeight++;
        if (height < HABITABILITY_RULES.minCeilingHeight) violations.push({
          rule: 'Hauteur sous plafond', room: room.name || room.id,
          value: round2(height) + 'm', limit: HABITABILITY_RULES.minCeilingHeight + 'm',
          message: `Pièce "${label}" : hauteur ${height.toFixed(2)}m inférieure au minimum ${HABITABILITY_RULES.minCeilingHeight}m`
        });
      } else {
        const message = `Pièce "${label}" : HSP non vérifiable (hauteur de mur, room.height et config.wallHeight absents)`;
        warnings.push({ rule: 'Hauteur sous plafond', room: room.name || room.id, status: 'unverifiable', message });
        unverifiable.push(message);
      }
    }

    const status = unverifiable.length ? (roomsWithMeasuredArea + roomsWithMeasuredHeight ? 'partial' : 'unverifiable') : 'verified';
    return {
      compliant: violations.length === 0 && status === 'verified',
      status,
      verifiable: status === 'verified',
      violations,
      warnings,
      unverifiable,
      metrics: {
        roomsChecked: rooms.length,
        roomsWithMeasuredArea,
        roomsWithMeasuredHeight,
        roomsUnverifiable: unverifiable.length
      }
    };
  }

  // =====================================================================
  // RÉFÉRENTIEL PERMIS DE BÂTIR CAMEROUN (REPÈRES GÉNÉRAUX D'AVANT-PROJET)
  // =====================================================================

  const CAMEROON_RULES = {
    'residentiel-urbain': {
      label: 'Zone résidentielle urbaine (repère général)',
      maxCES: 0.50,
      maxCOS: 1.50,
      minFrontSetback: 4.0,
      minSideSetback: 2.0,
      recommendedCeilingM: 2.80,
      minCeilingM: 2.20,
      geotechFromLevels: 2,
      geotechFromAreaM2: 200
    },
    'lotissement-promoteur': {
      label: 'Lotissement / promotion immobilière (repère général)',
      maxCES: 0.55,
      maxCOS: 2.00,
      minFrontSetback: 4.0,
      minSideSetback: 2.5,
      recommendedCeilingM: 2.80,
      minCeilingM: 2.20,
      geotechFromLevels: 2,
      geotechFromAreaM2: 180
    },
    periurbain: {
      label: 'Zone périurbaine / parcelle individuelle (repère général)',
      maxCES: 0.45,
      maxCOS: 1.20,
      minFrontSetback: 5.0,
      minSideSetback: 3.0,
      recommendedCeilingM: 2.80,
      minCeilingM: 2.20,
      geotechFromLevels: 2,
      geotechFromAreaM2: 220
    }
  };

  const PERMIT_CHECKLIST_CM = [
    { id: 'titre-foncier', label: 'Titre foncier ou certificat de propriété (hors logiciel)', source: 'externe' },
    { id: 'certificat-urbanisme', label: 'Certificat d’urbanisme délivré par la mairie (hors logiciel)', source: 'externe' },
    { id: 'cartouche-dossier', label: 'Cartouche complet (maître d’ouvrage, localisation, architecte)', source: 'projet' },
    { id: 'plans-cotes', label: 'Plans d’architecture cotés (RDC / étages, façades, coupes)', source: 'projet' },
    { id: 'devis-estimatif', label: 'Devis estimatif indicatif en FCFA & notice descriptive', source: 'projet' },
    { id: 'assainissement', label: 'Implantation fosse septique, puisard et évacuation EP sur plan de masse', source: 'externe' },
    { id: 'etude-sol', label: 'Étude géotechnique et note de calcul béton armé (dès R+1 ou grande emprise)', source: 'conditionnel' }
  ];

  function projectRoomArea(room) {
    if (!room || typeof room !== 'object') return 0;
    const explicitArea = Number(room.area);
    if (Number.isFinite(explicitArea) && explicitArea > 0) return explicitArea;
    if (Array.isArray(room.poly) && room.poly.length >= 3) {
      const points = room.poly.map(point => Array.isArray(point)
        ? [Number(point[0]), Number(point[1])]
        : [Number(point?.x), Number(point?.z ?? point?.y)]);
      if (points.every(point => point.every(Number.isFinite))) {
        let twiceArea = 0;
        for (let i = 0; i < points.length; i++) {
          const a = points[i], b = points[(i + 1) % points.length];
          twiceArea += a[0] * b[1] - b[0] * a[1];
        }
        const area = Math.abs(twiceArea) / 2;
        if (area > 0) return area;
      }
    }
    const bounds = room.bounds && typeof room.bounds === 'object' ? room.bounds : room;
    const widthByMinMax = Number(bounds.xMax) - Number(bounds.xMin);
    const depthByMinMax = Number(bounds.zMax) - Number(bounds.zMin);
    const width = Number.isFinite(widthByMinMax) && widthByMinMax > 0
      ? widthByMinMax : Number(bounds.w ?? bounds.width ?? room.w ?? room.width);
    const depth = Number.isFinite(depthByMinMax) && depthByMinMax > 0
      ? depthByMinMax : Number(bounds.d ?? bounds.depth ?? room.d ?? room.depth);
    return Number.isFinite(width) && Number.isFinite(depth) && width > 0 && depth > 0 ? width * depth : 0;
  }

  /**
   * Vérifie les repères d'avant-projet pour un dossier de permis de bâtir au Cameroun.
   * Les seuils urbanistiques réels dépendent du POS / plan d'urbanisme de la commune :
   * ces contrôles constituent un pré-audit technique d'agence, jamais un avis juridique.
   *
   * @param {object} project
   * @param {object} [options] — { profile, terrain, city }
   * @returns {object}
   */
  function checkCameroonPermit(project, options = {}) {
    const violations = [];
    const warnings = [];
    const unverifiable = [];
    const profileKey = CAMEROON_RULES[options.profile] ? options.profile : 'residentiel-urbain';
    const rules = CAMEROON_RULES[profileKey];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const meta = project?.meta || {};

    const levelsSet = new Set(rooms.map(r => Number(r.level) || 0));
    if (levelsSet.size === 0) levelsSet.add(0);
    const levelsCount = Math.max(1, levelsSet.size);
    const roomAreas = rooms.map(room => ({ room, area: projectRoomArea(room) }));
    const groundRooms = roomAreas.filter(({ room }) => (Number(room.level) || 0) === 0);
    const groundArea = groundRooms.reduce((sum, item) => sum + item.area, 0);
    const totalArea = roomAreas.reduce((sum, item) => sum + item.area, 0);
    if (!rooms.length || roomAreas.some(item => item.area <= 0)) unverifiable.push('Aire habitable incomplète ou absente');

    // 1. Emprise au sol (CES) et COS si la surface de parcelle est renseignée (ou issue de project.site)
    const SV = typeof SiteVrd !== 'undefined' ? SiteVrd : typeof require === 'function' ? require('./siteVrd.js') : null;
    const siteStats = project?.site && SV ? SV.computeSetbacks(project.site, project) : null;
    const plotArea = Number(options.terrain?.area) || Number(project?.estimate?.plotArea) || Number(siteStats?.plotArea) || 0;
    let ces = null;
    let cos = null;
    if (plotArea > 0 && totalArea > 0) {
      ces = groundArea / plotArea;
      cos = totalArea / plotArea;
      if (ces > rules.maxCES) {
        warnings.push({
          rule: 'CES (repère Cameroun)',
          value: `${round2(ces * 100)}%`,
          limit: `${Math.round(rules.maxCES * 100)}%`,
          message: `Emprise au sol RDC (${(ces * 100).toFixed(1)}%) supérieure au repère usuel ${Math.round(rules.maxCES * 100)}% — vérifier le règlement de la commune`
        });
      }
      if (cos > rules.maxCOS) {
        warnings.push({
          rule: 'COS (repère Cameroun)',
          value: round2(cos),
          limit: rules.maxCOS,
          message: `COS estimé (${cos.toFixed(2)}) supérieur au repère usuel ${rules.maxCOS} — vérifier le POS local`
        });
      }
      if (siteStats?.setbacks) {
        if (siteStats.setbacks.front < rules.minFrontSetback) {
          warnings.push({
            rule: 'Recul façade avant',
            value: `${siteStats.setbacks.front}m`,
            limit: `${rules.minFrontSetback}m`,
            message: `Recul côté portail (${siteStats.setbacks.front.toFixed(2)} m) inférieur au repère usuel ${rules.minFrontSetback.toFixed(2)} m`
          });
        }
        if (siteStats.setbacks.minSide < rules.minSideSetback) {
          warnings.push({
            rule: 'Reculs latéraux/arrière',
            value: `${siteStats.setbacks.minSide}m`,
            limit: `${rules.minSideSetback}m`,
            message: `Recul sur limite (${siteStats.setbacks.minSide.toFixed(2)} m) inférieur au repère usuel ${rules.minSideSetback.toFixed(2)} m`
          });
        }
      }
    } else {
      warnings.push({
        rule: 'Parcelle',
        status: 'unverifiable',
        message: 'Surface du terrain non renseignée : le CES/COS et les reculs sur limites ne peuvent pas être calculés'
      });
      unverifiable.push('Surface de parcelle absente : CES/COS non vérifiables');
    }

    // 2. HSP des murs réellement modélisée (floorHeight seul ne constitue pas une HSP)
    const resolvedHeights = wallHeightsForProject(project);
    const ceilingHeight = resolvedHeights.values.length ? Math.min(...resolvedHeights.values.map(item => item.height)) : NaN;
    if (resolvedHeights.unverifiable.length) unverifiable.push(...resolvedHeights.unverifiable.map(message => `Hauteur : ${message}`));
    if (!Number.isFinite(ceilingHeight)) {
      warnings.push({ rule: 'Hauteur sous plafond', status: 'unverifiable', message: 'HSP réelle non vérifiable : hauteur de mur ou config.wallHeight absente' });
    } else if (ceilingHeight < rules.minCeilingM) {
      violations.push({
        rule: 'Hauteur sous plafond',
        value: `${round2(ceilingHeight)}m`,
        limit: `${rules.minCeilingM}m`,
        message: `Hauteur sous plafond ${ceilingHeight.toFixed(2)}m inférieure au minimum d’habitabilité (${rules.minCeilingM}m)`
      });
    } else if (ceilingHeight < rules.recommendedCeilingM) {
      warnings.push({
        rule: 'Confort tropical (HSP)',
        value: `${round2(ceilingHeight)}m`,
        limit: `${rules.recommendedCeilingM}m`,
        message: `Hauteur sous plafond ${ceilingHeight.toFixed(2)}m inférieure au repère de confort tropical (${rules.recommendedCeilingM}m recommandés)`
      });
    }

    // 3. Exigence d'étude géotechnique / structure pour R+1 et grandes surfaces
    const needsGeotech = levelsCount >= rules.geotechFromLevels || totalArea >= rules.geotechFromAreaM2;
    if (needsGeotech) {
      warnings.push({
        rule: 'Étude de sol & structure',
        value: `R+${levelsCount - 1} · ${round2(totalArea)}m²`,
        message: `Projet en R+${levelsCount - 1} (${Math.round(totalArea)} m²) : prévoir étude géotechnique et note de calcul béton armé signée par un ingénieur`
      });
    }

    // 4. Contrôle d'usage : présence d'au moins une ouverture extérieure vitrée
    const openings = collectProjectOpenings(project);
    const glazing = openings.filter(item => ['window', 'bay'].includes(String(item.opening?.type || '').toLowerCase()));
    const glazedCount = glazing.length;
    const glazingAreaM2 = glazing.reduce((sum, item) => sum + openingDimension(item.opening, 'w', 'width') * openingDimension(item.opening, 'h', 'height'), 0);
    // `walls: []` est une déclaration explicite d'absence d'ouvertures ; un tableau non vide doit
    // exposer la liste des baies pour chacun de ses murs avant de conclure.
    const openingDataPresent = Array.isArray(project?.openings) || (Array.isArray(project?.walls) && walls.every(wall => Array.isArray(wall?.openings)));
    if (!openingDataPresent) {
      unverifiable.push('Ouvertures vitrées non vérifiables : liste absente');
      warnings.push({ rule: 'Éclairage & ventilation', status: 'unverifiable', message: 'Ouvertures non vérifiables : liste explicite absente du projet' });
    } else if (rooms.length > 0 && glazedCount === 0) {
      warnings.push({ rule: 'Éclairage & ventilation', message: 'Aucune fenêtre ou baie mesurée/détectée : vérifier l’éclairage naturel et la ventilation des pièces de vie' });
    }
    const unmeasuredGlazing = glazing.filter(item => openingDimension(item.opening, 'w', 'width') <= 0 || openingDimension(item.opening, 'h', 'height') <= 0).length;
    if (unmeasuredGlazing) unverifiable.push(`${unmeasuredGlazing} ouverture(s) vitrée(s) sans dimensions mesurées`);

    // 5. Check-list opérationnelle des pièces du dossier de permis
    const hasCartouche = Boolean(meta.client && meta.location && (meta.architect || meta.agency));
    const hasPlans = rooms.length > 0 && walls.length >= 3;
    const hasEstimate = Boolean(totalArea > 0);
    const checklist = PERMIT_CHECKLIST_CM.map(item => {
      let status = 'a-joindre';
      if (item.id === 'cartouche-dossier') status = hasCartouche ? 'pret' : 'a-completer';
      else if (item.id === 'plans-cotes') status = hasPlans ? 'pret' : 'a-completer';
      else if (item.id === 'devis-estimatif') status = hasEstimate ? 'pret' : 'a-completer';
      else if (item.id === 'etude-sol') status = needsGeotech ? 'recommande' : 'optionnel';
      return { ...item, status };
    });

    return {
      standard: 'Cameroun (repères avant-projet)',
      profile: profileKey,
      profileLabel: rules.label,
      city: options.city || project?.estimate?.city || meta.location || 'Cameroun',
      compliant: violations.length === 0 && unverifiable.length === 0,
      status: unverifiable.length ? (rooms.length ? 'partial' : 'unverifiable') : 'verified',
      verifiable: unverifiable.length === 0,
      violations,
      warnings,
      unverifiable,
      checklist,
      metrics: {
        levelsCount,
        groundAreaM2: round2(groundArea),
        totalAreaM2: round2(totalArea),
        plotAreaM2: round2(plotArea),
        ces: ces == null ? null : round2(ces),
        cos: cos == null ? null : round2(cos),
        ceilingHeightM: Number.isFinite(ceilingHeight) ? round2(ceilingHeight) : null,
        glazedOpenings: glazedCount,
        glazingAreaM2: round2(glazingAreaM2),
        unmeasuredGlazingOpenings: unmeasuredGlazing,
        needsGeotech
      },
      disclaimer: 'Repères techniques d’avant-projet à confirmer auprès de la mairie compétente et d’un architecte inscrit à l’ONAC.'
    };
  }

  // =====================================================================
  // RAPPORT COMPLET
  // =====================================================================

  /**
   * Génère un rapport de conformité complet.
   * @param {object} project
   * @param {object} options — { terrain, climateZone, checkPMR: bool, checkCameroon: bool, profile, city }
   * @returns {object}
   */
  function generateComplianceReport(project, options = {}) {
    const report = {
      timestamp: new Date().toISOString(),
      checks: {}
    };

    // 1. Permis de bâtir & repères Cameroun
    if (options.checkCameroon !== false) {
      report.checks.cameroon = checkCameroonPermit(project, options);
    }

    // 2. PLU (si terrain transmis)
    if (options.terrain) {
      report.checks.plu = checkPLU(project, options.terrain);
    }

    // 3. RE2020 (conservé pour rétrocompatibilité et projets hors Afrique)
    if (options.checkRE2020 !== false) {
      report.checks.re2020 = checkRE2020(project, options.climateZone);
    }

    // 4. PMR
    if (options.checkPMR !== false) {
      report.checks.pmr = checkPMR(project);
    }

    // 5. Habitabilité
    report.checks.habitability = checkHabitability(project);

    // Synthèse
    const allChecks = Object.values(report.checks);
    const allViolations = allChecks.flatMap(c => c.violations || []);
    const allWarnings = allChecks.flatMap(c => c.warnings || []);
    const allUnverifiable = allChecks.flatMap(c => c.unverifiable || []);
    const verificationIncomplete = allChecks.some(c => ['partial', 'unverifiable'].includes(c.status));

    report.summary = {
      compliant: allViolations.length === 0 && !verificationIncomplete,
      verificationStatus: verificationIncomplete ? 'incomplete' : 'verified',
      totalUnverifiable: allUnverifiable.length,
      unverifiable: allUnverifiable,
      totalViolations: allViolations.length,
      totalWarnings: allWarnings.length,
      violations: allViolations,
      warnings: allWarnings
    };

    return report;
  }

  // =====================================================================
  // UTILITAIRES
  // =====================================================================

  function computeBounds(rooms) {
    const polygons = (Array.isArray(rooms) ? rooms : []).map(roomPolygon).filter(Boolean);
    if (!polygons.length) return null;
    const points = polygons.flat();
    return {
      xMin: Math.min(...points.map(point => point[0])),
      xMax: Math.max(...points.map(point => point[0])),
      zMin: Math.min(...points.map(point => point[1])),
      zMax: Math.max(...points.map(point => point[1]))
    };
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  // =====================================================================
  // EXPORT
  // =====================================================================

  return {
    // Vérifications individuelles
    checkCameroonPermit,
    checkPLU,
    checkRE2020,
    checkPMR,
    checkHabitability,

    // Rapport complet + alias de compatibilité UI
    generateComplianceReport,
    checkAll: generateComplianceReport,
    checkCompliance: generateComplianceReport,

    // Règles
    CAMEROON_RULES,
    PERMIT_CHECKLIST_CM,
    PLU_RULES,
    RE2020_RULES,
    PMR_RULES,
    HABITABILITY_RULES
  };
})();

// Compatibilité Node.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = CodeCompliance;
}
