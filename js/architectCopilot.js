/**
 * ARCHITECT COPILOT — Façade unifiée vers ArchiCam AI (Lot 2)
 *
 * Remplace l'ancien copilote isolé (PLU/RE2020 stateless) par une passerelle cohérente :
 * - Diagnostic local déterministe adapté au contexte tropical / Cameroun (FCFA, bioclimatique, PMR, Bible de Style).
 * - Délégation conversationnelle & actions exécutables vers le Copilote Agent unique (`window.__archicamAssistant`).
 * - Aucun raccourci clavier en conflit (`⌘J / Ctrl+J` reste géré par ArchiCam AI).
 */

const ArchitectCopilot = (() => {
  const CONFIG = {
    name: 'ArchiCam AI',
    version: '2.0',
    currency: 'FCFA',
    climateContext: 'tropical-cameroun',
    themes: {
      light: { primary: '#9A6F3E', bg: '#FAF9F6', text: '#1A1815' },
      dark: { primary: '#C49A62', bg: '#161412', text: '#F4F1EC' }
    }
  };

  const state = {
    isOpen: false,
    theme: 'light',
    messages: [],
    suggestions: []
  };

  function computeRoomArea(room) {
    if (!room || typeof room !== 'object') return 0;
    const explicitArea = Number(room.area);
    if (Number.isFinite(explicitArea) && explicitArea > 0) return explicitArea;

    const polygon = Array.isArray(room.poly) ? room.poly
      : Array.isArray(room.polygon) ? room.polygon
        : Array.isArray(room.points) ? room.points : [];
    if (polygon.length >= 3) {
      const points = polygon.map(point => {
        if (Array.isArray(point)) return [Number(point[0]), Number(point[1])];
        return [Number(point?.x), Number(point?.z ?? point?.y)];
      });
      if (points.every(point => point.every(Number.isFinite))) {
        let twiceArea = 0;
        for (let i = 0; i < points.length; i++) {
          const a = points[i], b = points[(i + 1) % points.length];
          twiceArea += a[0] * b[1] - b[0] * a[1];
        }
        const polygonArea = Math.abs(twiceArea) / 2;
        if (polygonArea > 0) return polygonArea;
      }
    }

    const bounds = room.bounds && typeof room.bounds === 'object' ? room.bounds : room;
    const minMaxWidth = Number(bounds.xMax) - Number(bounds.xMin);
    const minMaxDepth = Number(bounds.zMax) - Number(bounds.zMin);
    const width = Number.isFinite(minMaxWidth) && minMaxWidth > 0
      ? minMaxWidth
      : Number(bounds.w ?? bounds.width ?? room.w ?? room.width);
    const depth = Number.isFinite(minMaxDepth) && minMaxDepth > 0
      ? minMaxDepth
      : Number(bounds.d ?? bounds.depth ?? room.d ?? room.depth ?? room.h ?? room.height);
    return Number.isFinite(width) && Number.isFinite(depth) && width > 0 && depth > 0 ? width * depth : 0;
  }

  function openingDimension(opening, shortName, longName) {
    const value = opening?.[shortName] ?? opening?.[longName];
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  function collectOpenings(project, walls) {
    const openings = [];
    const seenObjects = new Set();
    const seenSignatures = new Set();
    const signature = (opening, context = {}) => {
      const type = String(opening?.type || '').toLowerCase();
      const level = opening?.level ?? context.level ?? 0;
      const wallRef = opening?.wallId ?? opening?.wallIndex ?? context.wallId ?? context.wallIndex;
      const roomRef = opening?.roomId ?? context.roomId;
      const at = Number.isFinite(Number(opening?.at)) ? Number(opening.at).toFixed(4) : '';
      const width = openingDimension(opening, 'w', 'width').toFixed(4);
      const height = openingDimension(opening, 'h', 'height').toFixed(4);
      const id = opening?.id ?? opening?._id;
      if (id !== undefined && id !== null) return `id:${id}:${level}`;
      if (wallRef !== undefined && wallRef !== null) return `wall:${wallRef}:${level}:${type}:${at}:${width}:${height}`;
      if (roomRef !== undefined && roomRef !== null) return `room:${roomRef}:${level}:${type}:${at}:${width}:${height}`;
      return null; // Sans identifiant de mur, deux baies identiques peuvent être distinctes.
    };
    const add = (opening, context) => {
      if (!opening || typeof opening !== 'object') return;
      if (seenObjects.has(opening)) return;
      seenObjects.add(opening);
      const key = signature(opening, context);
      if (key && seenSignatures.has(key)) return;
      if (key) seenSignatures.add(key);
      openings.push(opening);
    };

    (Array.isArray(project?.openings) ? project.openings : []).forEach(opening => add(opening, {}));
    walls.forEach((wall, wallIndex) => {
      (Array.isArray(wall?.openings) ? wall.openings : []).forEach(opening => add(opening, {
        wallId: wall?.id,
        wallIndex,
        level: wall?.level
      }));
    });
    (Array.isArray(project?.rooms) ? project.rooms : []).forEach(room => {
      (Array.isArray(room?.openings) ? room.openings : []).forEach(opening => add(opening, {
        roomId: room?.id,
        level: room?.level
      }));
    });
    return openings;
  }

  function calculateMetrics(project = {}) {
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const openings = collectOpenings(project, walls);
    const habitableM2 = Number(rooms.filter(room => room?.habitable !== false).reduce((acc, room) => acc + computeRoomArea(room), 0).toFixed(1));
    const wallHeight = Number(project?.config?.wallHeight || 2.8);
    const windows = openings.filter(opening => opening && opening.type === 'window');
    const glazedOpenings = openings.filter(opening => opening && (opening.type === 'window' || opening.type === 'bay'));
    const doors = openings.filter(opening => opening && opening.type === 'door');
    const glazingM2Raw = glazedOpenings.reduce((sum, opening) => {
      const width = openingDimension(opening, 'w', 'width');
      const height = openingDimension(opening, 'h', 'height');
      return width > 0 && height > 0 ? sum + width * height : sum;
    }, 0);
    const glazingM2 = Number(glazingM2Raw.toFixed(2));
    const glazingRatioPct = habitableM2 > 0 ? Math.round((glazingM2 / habitableM2) * 100) : 0;

    return {
      wallsCount: walls.length,
      roomsCount: rooms.length,
      doorsCount: doors.length,
      windowsCount: windows.length,
      habitableM2,
      wallHeight,
      glazingM2,
      glazingRatioPct,
      hasStyleBible: Boolean(project?.styleBible && Object.keys(project.styleBible).length)
    };
  }

  function resolveCopilotDependency(name, nodePath) {
    if (typeof globalThis !== 'undefined' && globalThis[name]) return globalThis[name];
    try {
      if (name === 'Furniture2D' && typeof Furniture2D !== 'undefined') return Furniture2D;
      if (name === 'DoorGeometry' && typeof DoorGeometry !== 'undefined') return DoorGeometry;
      if (name === 'CodeCompliance' && typeof CodeCompliance !== 'undefined') return CodeCompliance;
      if (name === 'RPlus1Checker' && typeof RPlus1Checker !== 'undefined') return RPlus1Checker;
      if (name === 'FidelityCheck' && typeof FidelityCheck !== 'undefined') return FidelityCheck;
      if (name === 'DeliverableGate' && typeof DeliverableGate !== 'undefined') return DeliverableGate;
    } catch { /* le validateur n'est pas chargé sur cette page */ }
    if (typeof require === 'function') { try { return require(nodePath); } catch { /* navigateur ou module absent */ } }
    return null;
  }

  function normalizeFinding(raw) {
    const severities = new Set(['error', 'warning', 'unverifiable']);
    const evidence = raw?.evidence && typeof raw.evidence === 'object'
      ? { ...raw.evidence }
      : { message: String(raw?.evidence || raw?.message || 'Constat sans détail exploitable.') };
    const confidence = Number(raw?.confidence);
    return {
      code: /^[a-z0-9_.-]{1,100}$/i.test(String(raw?.code || '')) ? String(raw.code) : 'diagnostic.unknown',
      severity: severities.has(raw?.severity) ? raw.severity : 'unverifiable',
      level: Number.isInteger(raw?.level) && raw.level >= 0 ? raw.level : null,
      entityIds: [...new Set((Array.isArray(raw?.entityIds) ? raw.entityIds : []).filter(id => typeof id === 'string' && id.length <= 120))],
      evidence,
      confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.1
    };
  }

  function diagnoseProject(project = {}, options = {}) {
    const p = project && typeof project === 'object' ? project : {};
    const findings = [];
    const checks = {};
    const add = finding => findings.push(normalizeFinding(finding));
    const statusFor = entries => entries.some(item => item.severity === 'error') ? 'blocking'
      : entries.some(item => item.severity === 'unverifiable') ? 'incomplete'
        : entries.some(item => item.severity === 'warning') ? 'warning' : 'no-deterministic-finding';
    const begin = id => findings.length;
    const end = (id, _start, extra = {}) => {
      const entries = findings.filter(item => item.evidence.check === id || item.code.startsWith(`${id}.`) || (id === 'codeCompliance' && item.code.startsWith('compliance.')));
      checks[id] = { status: statusFor(entries), findings: entries.length, ...extra };
    };
    const levelOf = item => Math.max(0, Number(item?.level) || 0);
    const projectWalls = Array.isArray(p.walls) ? p.walls : null;
    const projectRooms = Array.isArray(p.rooms) ? p.rooms : null;
    const projectFurniture = Array.isArray(p.furniture) ? p.furniture : [];
    const Furniture2D = resolveCopilotDependency('Furniture2D', './furniture2d.js');

    const roomsStart = begin('rooms');
    if (!projectRooms) {
      add({ code: 'rooms.data_unverifiable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'rooms', message: 'Liste des pièces absente : leurs emprises et leurs chevauchements ne sont pas vérifiables.' }, confidence: 0.05 });
    } else if (!projectRooms.length) {
      add({ code: 'rooms.data_unverifiable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'rooms', message: 'Aucune pièce mesurée : cohérence des emprises non vérifiable.' }, confidence: 0.05 });
    } else {
      const roomPolygons = new Map();
      const strictInside = (poly, x, z) => {
        if (!Array.isArray(poly) || poly.length < 3) return false;
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const [ax, az] = poly[j], [bx, bz] = poly[i];
          const cross = (x - ax) * (bz - az) - (z - az) * (bx - ax);
          if (Math.abs(cross) < 1e-8 && (x - ax) * (x - bx) + (z - az) * (z - bz) <= 1e-8) return false;
          if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
        }
        return inside;
      };
      const properCross = (a, b, c, d) => {
        const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
        const abC = orient(a, b, c), abD = orient(a, b, d), cdA = orient(c, d, a), cdB = orient(c, d, b);
        return ((abC > 1e-8 && abD < -1e-8) || (abC < -1e-8 && abD > 1e-8)) &&
          ((cdA > 1e-8 && cdB < -1e-8) || (cdA < -1e-8 && cdB > 1e-8));
      };
      const interiorOverlap = (a, b) => {
        if (a.some(point => strictInside(b, point[0], point[1])) || b.some(point => strictInside(a, point[0], point[1]))) return true;
        for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
          if (properCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
        }
        const centroid = poly => poly.reduce((sum, point) => [sum[0] + point[0] / poly.length, sum[1] + point[1] / poly.length], [0, 0]);
        const ca = centroid(a), cb = centroid(b);
        return strictInside(a, cb[0], cb[1]) && strictInside(b, ca[0], ca[1]);
      };
      projectRooms.forEach((room, index) => {
        const level = levelOf(room), entityId = `room:${level}:${index}`;
        const polygon = Furniture2D?.geometryRoomPolygon?.(room) || null;
        if (!polygon || polygon.length < 3) {
          add({ code: 'rooms.geometry_unverifiable', severity: 'unverifiable', level, entityIds: [entityId], evidence: { check: 'rooms', message: `Emprise de la pièce ${room?.name || entityId} absente ou invalide.` }, confidence: 0.05 });
          return;
        }
        roomPolygons.set(index, polygon);
      });
      for (let i = 0; i < projectRooms.length; i++) for (let j = i + 1; j < projectRooms.length; j++) {
        const a = projectRooms[i], b = projectRooms[j], level = levelOf(a);
        if (level !== levelOf(b) || !roomPolygons.has(i) || !roomPolygons.has(j)) continue;
        if (interiorOverlap(roomPolygons.get(i), roomPolygons.get(j))) {
          add({ code: 'rooms.overlap', severity: 'error', level, entityIds: [`room:${level}:${i}`, `room:${level}:${j}`], evidence: { check: 'rooms', message: `Les emprises des pièces ${a.name || a.id || i} et ${b.name || b.id || j} se chevauchent.` }, confidence: 0.96 });
        }
      }
    }
    end('rooms', roomsStart);

    const furnitureStart = begin('furniture');
    if (Furniture2D?.inspectFurnitureProject) Furniture2D.inspectFurnitureProject(p).forEach(add);
    else add({ code: 'furniture.validator_unavailable', severity: 'unverifiable', level: null, entityIds: [], evidence: { message: 'Validateur géométrique du mobilier indisponible.' }, confidence: 0.05 });
    end('furniture', furnitureStart);

    const wallsStart = begin('walls');
    const levelHeights = p.config?.levelHeights && typeof p.config.levelHeights === 'object' ? p.config.levelHeights : {};
    if (!projectWalls || !projectWalls.length) {
      add({ code: 'walls.data_unverifiable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'walls', message: 'Liste des murs absente ou vide : la géométrie de l’enveloppe ne peut pas être contrôlée.' }, confidence: 0.05 });
    }
    if (projectWalls) {
      const levelsSeen = new Set();
      const wallSegments = [];
      projectWalls.forEach((wall, wallIndex) => {
        const level = levelOf(wall), wallId = `wall:${level}:${wallIndex}`;
        levelsSeen.add(level);
        let from = wall?.from, to = wall?.to;
        if ((!Array.isArray(from) || !Array.isArray(to)) && [wall?.x1, wall?.z1, wall?.x2, wall?.z2].every(value => Number.isFinite(Number(value)))) {
          from = [Number(wall.x1), Number(wall.z1)]; to = [Number(wall.x2), Number(wall.z2)];
        }
        if (!Array.isArray(from) || !Array.isArray(to) || ![from[0], from[1], to[0], to[1]].every(value => Number.isFinite(Number(value)))) {
          add({ code: 'walls.geometry_unverifiable', severity: 'unverifiable', level, entityIds: [wallId], evidence: { check: 'walls', message: `Géométrie des extrémités du mur ${wallId} absente ou illisible.` }, confidence: 0.05 });
          return;
        }
        const start = [Number(from[0]), Number(from[1])], finish = [Number(to[0]), Number(to[1])];
        const length = Math.hypot(finish[0] - start[0], finish[1] - start[1]);
        if (length > 0) wallSegments.push({ wall, wallIndex, level, wallId, start, finish, length });
        if (length < 0.3) add({ code: 'walls.zero_length', severity: 'error', level, entityIds: [wallId], evidence: { check: 'walls', message: `Mur ${wallId} trop court (${length.toFixed(2)} m < 0,30 m).` }, confidence: 0.99 });
        const height = Number(wall.wallHeight ?? wall.height ?? levelHeights[level] ?? p.config?.wallHeight);
        if (!Number.isFinite(height) || height <= 0) add({ code: 'levels.height_unverifiable', severity: 'unverifiable', level, entityIds: [wallId], evidence: { check: 'levels', message: `Hauteur réelle du mur ${wallId} non vérifiable : aucune cote explicite ou hauteur de niveau connue.` }, confidence: 0.05 });
        else if (height < 2.2) add({ code: 'levels.height_below_minimum', severity: 'error', level, entityIds: [wallId], evidence: { check: 'levels', message: `Hauteur du niveau ${level} insuffisante : ${height.toFixed(2)} m < 2,20 m.` }, confidence: 0.97 });

        const openings = Array.isArray(wall.openings) ? wall.openings : (wall.opening ? [wall.opening] : null);
        if (!openings) {
          add({ code: 'openings.list_unverifiable', severity: 'unverifiable', level, entityIds: [wallId], evidence: { check: 'openings', message: `Liste des ouvertures du mur ${wallId} absente.` }, confidence: 0.05 });
          return;
        }
        openings.forEach((opening, openingIndex) => {
          const openingId = `opening:${level}:${wallIndex}:${openingIndex}`;
          const width = Number(opening?.w ?? opening?.width);
          const openingHeight = Number(opening?.h ?? opening?.height);
          const sill = Number(opening?.sill ?? 0);
          let at = opening?.at !== undefined && Number.isFinite(Number(opening.at)) ? Number(opening.at)
            : opening?.pos !== undefined && Number.isFinite(Number(opening.pos)) ? (Number(opening.pos) >= 0 && Number(opening.pos) <= 1 ? Number(opening.pos) * length : Number(opening.pos)) : NaN;
          if (!Number.isFinite(width) || width <= 0) add({ code: 'openings.width_unverifiable', severity: 'unverifiable', level, entityIds: [openingId, wallId], evidence: { check: 'openings', message: `Largeur de l’ouverture ${openingId} absente ou invalide.` }, confidence: 0.08 });
          if (!Number.isFinite(at)) add({ code: 'openings.position_unverifiable', severity: 'unverifiable', level, entityIds: [openingId, wallId], evidence: { check: 'openings', message: `Position de l’ouverture ${openingId} non renseignée.` }, confidence: 0.05 });
          else if (Number.isFinite(width) && (at < width / 2 - 1e-6 || at > length - width / 2 + 1e-6)) add({ code: 'openings.outside_wall', severity: 'error', level, entityIds: [openingId, wallId], evidence: { check: 'openings', message: `L’ouverture ${openingId} dépasse les limites du mur (${at.toFixed(2)} m sur ${length.toFixed(2)} m).` }, confidence: 0.98 });
          if (!Number.isFinite(openingHeight) || openingHeight <= 0) add({ code: 'openings.height_unverifiable', severity: 'unverifiable', level, entityIds: [openingId, wallId], evidence: { check: 'openings', message: `Hauteur de l’ouverture ${openingId} non mesurée.` }, confidence: 0.08 });
          else if (Number.isFinite(height) && Number.isFinite(sill) && sill + openingHeight > height + 1e-6) add({ code: 'openings.height_exceeds_wall', severity: 'error', level, entityIds: [openingId, wallId], evidence: { check: 'openings', message: `L’ouverture ${openingId} (${(sill + openingHeight).toFixed(2)} m avec allège) dépasse la hauteur du mur (${height.toFixed(2)} m).` }, confidence: 0.98 });
          if (Number.isFinite(at) && Number.isFinite(width)) {
            for (let otherIndex = 0; otherIndex < openingIndex; otherIndex++) {
              const other = openings[otherIndex];
              const otherWidth = Number(other?.w ?? other?.width);
              const otherAt = other?.at !== undefined && Number.isFinite(Number(other.at)) ? Number(other.at)
                : other?.pos !== undefined && Number.isFinite(Number(other.pos)) ? (Number(other.pos) >= 0 && Number(other.pos) <= 1 ? Number(other.pos) * length : Number(other.pos)) : NaN;
              if (Number.isFinite(otherAt) && Number.isFinite(otherWidth) && Math.abs(at - otherAt) < (width + otherWidth) / 2 - 0.01) {
                add({ code: 'openings.overlap', severity: 'error', level, entityIds: [openingId, `opening:${level}:${wallIndex}:${otherIndex}`], evidence: { check: 'openings', message: `Les ouvertures ${openingId} et opening:${level}:${wallIndex}:${otherIndex} se chevauchent.` }, confidence: 0.98 });
              }
            }
          }
        });
      });
      for (let i = 0; i < wallSegments.length; i++) for (let j = i + 1; j < wallSegments.length; j++) {
        const a = wallSegments[i], b = wallSegments[j];
        if (a.level !== b.level) continue;
        const ux = (a.finish[0] - a.start[0]) / a.length, uz = (a.finish[1] - a.start[1]) / a.length;
        const vx = (b.finish[0] - b.start[0]) / b.length, vz = (b.finish[1] - b.start[1]) / b.length;
        const parallel = Math.abs(ux * vz - uz * vx);
        const distanceStart = Math.abs(ux * (b.start[1] - a.start[1]) - uz * (b.start[0] - a.start[0]));
        const distanceEnd = Math.abs(ux * (b.finish[1] - a.start[1]) - uz * (b.finish[0] - a.start[0]));
        if (parallel > 0.015 || Math.max(distanceStart, distanceEnd) > 0.05) continue;
        const project = point => (point[0] - a.start[0]) * ux + (point[1] - a.start[1]) * uz;
        const lo = Math.max(0, Math.min(project(b.start), project(b.finish)));
        const hi = Math.min(a.length, Math.max(project(b.start), project(b.finish)));
        if (hi - lo > 0.15) add({ code: 'walls.overlap', severity: 'error', level: a.level, entityIds: [a.wallId, b.wallId], evidence: { check: 'walls', message: `Les murs ${a.wallId} et ${b.wallId} se superposent sur ${(hi - lo).toFixed(2)} m.` }, confidence: 0.95 });
      }
    }
    const usedLevels = new Set([...(projectRooms || []).map(levelOf), ...(projectWalls || []).map(levelOf), ...(Array.isArray(p.stairwells) ? p.stairwells.map(levelOf) : [])]);
    for (const level of usedLevels) {
      const height = Number(levelHeights[level] ?? p.config?.wallHeight);
      if (Number.isFinite(height) && height < 2.2) add({ code: 'levels.height_below_minimum', severity: 'error', level, entityIds: [], evidence: { check: 'levels', message: `Hauteur sous plafond du niveau ${level} insuffisante : ${height.toFixed(2)} m < 2,20 m.` }, confidence: 0.97 });
      else if (!Number.isFinite(height)) {
        const measuredWallHeight = (projectWalls || []).some(wall => levelOf(wall) === level && Number.isFinite(Number(wall.wallHeight ?? wall.height)));
        if (!measuredWallHeight) add({ code: 'levels.height_unverifiable', severity: 'unverifiable', level, entityIds: [], evidence: { check: 'levels', message: `Hauteur sous plafond du niveau ${level} non vérifiable.` }, confidence: 0.05 });
      }
    }
    end('walls', wallsStart);
    const levelsStart = begin('levels');
    const levelsFindings = findings.filter(item => item.code.startsWith('levels.'));
    levelsFindings.forEach(item => { if (!item.evidence.check) item.evidence.check = 'levels'; });
    end('levels', levelsStart);

    const openingsStart = begin('openings');
    if (!projectWalls || !projectWalls.length) add({ code: 'openings.data_unverifiable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'openings', message: 'Aucun mur mesuré : la présence et les dimensions d’ouvertures ne sont pas vérifiables.' }, confidence: 0.05 });
    const openingFindings = findings.filter(item => item.code.startsWith('openings.'));
    openingFindings.forEach(item => { if (!item.evidence.check) item.evidence.check = 'openings'; });
    end('openings', openingsStart);

    const doorsStart = begin('doors');
    const DoorGeometry = resolveCopilotDependency('DoorGeometry', './doorGeometry.js');
    if (!projectWalls || !projectWalls.length) {
      add({ code: 'doors.geometry_unverifiable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'doors', message: 'Géométrie des murs absente ou vide : débattements et passages de portes non vérifiables.' }, confidence: 0.05 });
    } else if (!Furniture2D?.furnitureFootprint || !Furniture2D?.polygonsIntersect || !DoorGeometry?.clearanceZones) {
      add({ code: 'doors.validator_unavailable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'doors', message: 'Validateur géométrique des portes indisponible.' }, confidence: 0.05 });
    } else {
      let missingDoorData = false;
      projectWalls.forEach((wall, wallIndex) => {
        const level = levelOf(wall), wallId = `wall:${level}:${wallIndex}`;
        const openings = Array.isArray(wall?.openings) ? wall.openings : (wall?.opening ? [wall.opening] : null);
        if (!openings) { missingDoorData = true; return; }
        openings.forEach((opening, openingIndex) => {
          if (!['door', 'open'].includes(opening?.type)) return;
          const openingId = `opening:${level}:${wallIndex}:${openingIndex}`;
          const hasPosition = opening.at !== undefined && Number.isFinite(Number(opening.at)) || opening.pos !== undefined && Number.isFinite(Number(opening.pos));
          const hasWidth = Number.isFinite(Number(opening.w ?? opening.width)) && Number(opening.w ?? opening.width) > 0;
          if (!hasPosition || !hasWidth) {
            add({ code: 'doors.clearance_unverifiable', severity: 'unverifiable', level, entityIds: [openingId, wallId], evidence: { check: 'doors', message: `Position ou largeur de ${openingId} absente : dégagement de 0,90 m non vérifiable.` }, confidence: 0.05 });
            return;
          }
          const zones = DoorGeometry.clearanceZones(wall, opening, { requiredClearWidth: 0.9, approachDepth: 0.9 });
          if (!zones) {
            add({ code: 'doors.clearance_unverifiable', severity: 'unverifiable', level, entityIds: [openingId, wallId], evidence: { check: 'doors', message: `Géométrie de ${openingId} illisible : débattement et passage de 0,90 m non vérifiables.` }, confidence: 0.05 });
            return;
          }
          if (opening.type === 'door' && zones.width < 0.9 - 1e-6) add({ code: 'doors.clear_width', severity: 'warning', level, entityIds: [openingId], evidence: { check: 'doors', message: `Porte ${openingId} : largeur ${zones.width.toFixed(2)} m inférieure au repère de passage libre de 0,90 m.` }, confidence: 0.95 });
          projectFurniture.forEach((item, furnitureIndex) => {
            if (levelOf(item) !== level || /rug|tapis/i.test(`${item.model || ''} ${item.symbol || ''} ${item.name || ''}`)) return;
            const elev = Number(item.elev ?? (Number(item.y) - Number(item.h) / 2) ?? 0);
            const height = Number(item.h);
            if (Number.isFinite(elev) && elev >= 0.45 || Number.isFinite(height) && height <= 0.08) return;
            const footprint = Furniture2D.furnitureFootprint(item);
            if (!footprint) {
              add({ code: 'doors.furniture_clearance_unverifiable', severity: 'unverifiable', level, entityIds: [openingId, `furniture:${level}:${furnitureIndex}`], evidence: { check: 'doors', message: `Empreinte du meuble ${furnitureIndex + 1} non vérifiable pour le contrôle du débattement.` }, confidence: 0.05 });
              return;
            }
            const blockedZones = zones.polygons.filter(candidate => Furniture2D.polygonsIntersect(footprint, candidate.polygon));
            const blockedKinds = new Set(blockedZones.map(zone => zone.kind));
            blockedKinds.forEach(kind => add({ code: kind === 'swing' ? 'doors.swing_blocked' : 'doors.clearance_blocked', severity: 'error', level, entityIds: [openingId, `furniture:${level}:${furnitureIndex}`], evidence: { check: 'doors', message: `${item.name || 'Meuble'} bloque ${kind === 'swing' ? 'le débattement à 90°' : 'le passage libre de 0,90 m'} de la porte ${openingId}.` }, confidence: 0.96 }));
          });
        });
      });
      if (missingDoorData) add({ code: 'doors.opening_lists_incomplete', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'doors', message: 'Au moins un mur ne contient pas de liste explicite openings : l’absence de porte n’est pas présumée.' }, confidence: 0.05 });
    }
    end('doors', doorsStart);

    const roofStart = begin('roof');
    const roofStyle = p.config?.roofStyle;
    const explicitRoof = Array.isArray(p.roofs) ? p.roofs : (Array.isArray(p.roofGeometry) ? p.roofGeometry : null);
    const RPlus1Checker = resolveCopilotDependency('RPlus1Checker', './rplus1Checker.js');
    if (roofStyle !== undefined && !['auto', 'hip', 'flat', 'none'].includes(roofStyle)) {
      add({ code: 'roof.style_invalid', severity: 'error', level: null, entityIds: [], evidence: { check: 'roof', message: `Style de toiture non autorisé ou illisible (${String(roofStyle)}).` }, confidence: 0.98 });
    } else if (roofStyle === 'none') {
      add({ code: 'roof.none_selected', severity: 'warning', level: null, entityIds: [], evidence: { check: 'roof', message: 'Aucune toiture configurée dans la maquette ; vérifier que ce choix est intentionnel.' }, confidence: 0.9 });
    }
    if (!explicitRoof) {
      add({ code: 'roof.geometry_unverifiable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'roof', message: 'Géométrie de couverture non explicitement stockée : le rendu automatique éventuel n’est pas une preuve de couverture.' }, confidence: 0.05 });
    } else if (RPlus1Checker?.checkRoofCoverage) {
      try {
        const roofReport = RPlus1Checker.checkRoofCoverage({ ...p, canopies: explicitRoof.map(item => ({ ...item, type: item.type || 'slab' })) });
        (roofReport.errors || []).forEach(message => add({ code: 'roof.coverage', severity: 'error', level: null, entityIds: [], evidence: { check: 'roof', message: String(message) }, confidence: 0.9 }));
        (roofReport.warnings || []).forEach(message => add({ code: 'roof.coverage_warning', severity: 'warning', level: null, entityIds: [], evidence: { check: 'roof', message: String(message) }, confidence: 0.72 }));
        (roofReport.unverifiable || []).forEach(message => add({ code: 'roof.coverage_unverifiable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'roof', message: String(message) }, confidence: 0.05 }));
      } catch (error) {
        add({ code: 'roof.check_failed', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'roof', message: `Contrôle de couverture impossible : ${String(error?.message || error)}` }, confidence: 0.05 });
      }
    } else {
      add({ code: 'roof.validator_unavailable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'roof', message: 'Validateur de couverture indisponible.' }, confidence: 0.05 });
    }
    end('roof', roofStart);

    const rplusStart = begin('rplus1');
    const allLevels = [...new Set([...(projectWalls || []).map(levelOf), ...(projectRooms || []).map(levelOf), ...(Array.isArray(p.stairwells) ? p.stairwells.map(levelOf) : [])])].sort((a, b) => a - b);
    if (allLevels.length < 2) {
      checks.rplus1 = { status: 'not-applicable', findings: 0, note: 'Un seul niveau de distribution mesuré.' };
    } else if (!RPlus1Checker?.generateReport) {
      add({ code: 'rplus1.validator_unavailable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'rplus1', message: 'Validateur R+1/R+2 indisponible.' }, confidence: 0.05 });
      end('rplus1', rplusStart);
    } else {
      let completePairs = 0;
      const maxLevel = Math.max(...allLevels);
      for (let lower = 0; lower < maxLevel; lower++) {
        const upper = lower + 1;
        if (!allLevels.includes(lower) || !allLevels.includes(upper)) {
          add({ code: 'rplus1.level_gap', severity: 'unverifiable', level: upper, entityIds: [], evidence: { check: 'rplus1', message: `Comparaison R+1/R+2 non vérifiable : le niveau ${lower} ou ${upper} est absent.` }, confidence: 0.05 });
          continue;
        }
        try {
          const levelData = level => ({
            walls: (projectWalls || []).filter(item => levelOf(item) === level),
            rooms: (projectRooms || []).filter(item => levelOf(item) === level),
            stairwells: (Array.isArray(p.stairwells) ? p.stairwells : []).filter(item => levelOf(item) === level),
            canopies: (Array.isArray(p.canopies) ? p.canopies : []).filter(item => levelOf(item) === level)
          });
          const level0 = levelData(lower), level1 = levelData(upper);
          const validStairwell = item => [item?.xMin, item?.xMax, item?.zMin, item?.zMax].every(value => Number.isFinite(Number(value))) &&
            Number(item.xMax) > Number(item.xMin) && Number(item.zMax) > Number(item.zMin);
          const invalidStairwells = [...level0.stairwells, ...level1.stairwells].filter(item => !validStairwell(item));
          if (invalidStairwells.length) {
            add({ code: 'rplus1.stairwell_unverifiable', severity: 'unverifiable', level: upper, entityIds: [], evidence: { check: 'rplus1', rule: 'stairwell', message: `Dimensions d’une trémie entre niveaux ${lower} et ${upper} absentes ou invalides.` }, confidence: 0.05 });
            level0.stairwells = level0.stairwells.filter(validStairwell);
            level1.stairwells = level1.stairwells.filter(validStairwell);
          }
          if (!level0.stairwells.length) add({ code: 'rplus1.stairwell_unverifiable', severity: 'unverifiable', level: upper, entityIds: [], evidence: { check: 'rplus1', rule: 'stairwell', message: `Aucun escalier mesuré au niveau ${lower} : la continuité vers la trémie ${upper} ne peut pas être confirmée.` }, confidence: 0.05 });
          const scoped = { ...p, walls: [...level0.walls, ...level1.walls], rooms: [...level0.rooms, ...level1.rooms], canopies: [...level0.canopies, ...level1.canopies] };
          const report = RPlus1Checker.generateReport(level0, level1, scoped);
          completePairs++;
          for (const [checkName, result] of Object.entries(report.checks || {})) {
            const rule = checkName.replace(/[^a-z0-9]+/gi, '_');
            (result.errors || []).forEach(message => {
              const severity = RPlus1Checker.RULES?.[checkName]?.severity === 'warning' ? 'warning' : 'error';
              add({ code: `rplus1.${rule}`, severity, level: upper, entityIds: [], evidence: { check: 'rplus1', rule: checkName, message: String(message) }, confidence: 0.88 });
            });
            (result.warnings || []).forEach(message => add({ code: `rplus1.${rule}`, severity: 'warning', level: upper, entityIds: [], evidence: { check: 'rplus1', rule: checkName, message: String(message) }, confidence: 0.72 }));
            (result.unverifiable || []).forEach(message => add({ code: `rplus1.${rule}_unverifiable`, severity: 'unverifiable', level: upper, entityIds: [], evidence: { check: 'rplus1', rule: checkName, message: String(message) }, confidence: 0.05 }));
            if (['partial', 'unverifiable'].includes(result.status) && !(result.unverifiable || []).length) add({ code: `rplus1.${rule}_unverifiable`, severity: 'unverifiable', level: upper, entityIds: [], evidence: { check: 'rplus1', rule: checkName, message: `Contrôle ${checkName} incomplet.` }, confidence: 0.05 });
          }
        } catch (error) {
          add({ code: 'rplus1.check_failed', severity: 'unverifiable', level: upper, entityIds: [], evidence: { check: 'rplus1', message: `Contrôle du niveau ${upper} impossible : ${String(error?.message || error)}` }, confidence: 0.05 });
        }
      }
      end('rplus1', rplusStart, { pairsChecked: completePairs });
    }

    const complianceStart = begin('codeCompliance');
    const CodeCompliance = resolveCopilotDependency('CodeCompliance', './codeCompliance.js');
    if (!CodeCompliance?.generateComplianceReport) {
      add({ code: 'compliance.validator_unavailable', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'codeCompliance', message: 'Validateur CodeCompliance indisponible.' }, confidence: 0.05 });
    } else {
      try {
        const report = CodeCompliance.generateComplianceReport(p, { checkCameroon: true, checkRE2020: true, checkPMR: true });
        for (const [checkName, result] of Object.entries(report.checks || {})) {
          const rule = checkName.replace(/[^a-z0-9]+/gi, '_');
          const items = [...(result.violations || []), ...(result.warnings || [])];
          items.forEach(item => {
            const message = typeof item === 'string' ? item : item.message || item.rule || 'Règle signalée sans détail.';
            const severity = item.status === 'unverifiable' ? 'unverifiable' : (result.violations?.includes(item) ? 'error' : 'warning');
            add({ code: `compliance.${rule}.${String(item.rule || 'finding').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, severity, level: Number.isInteger(item.level) ? item.level : null, entityIds: [], evidence: { check: 'codeCompliance', rule: item.rule || checkName, message: String(message), ...(item.value !== undefined ? { value: item.value } : {}), ...(item.limit !== undefined ? { limit: item.limit } : {}) }, confidence: severity === 'unverifiable' ? 0.05 : 0.85 });
          });
          (result.unverifiable || []).forEach(message => add({ code: `compliance.${rule}.unverifiable`, severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'codeCompliance', rule: checkName, message: String(message) }, confidence: 0.05 }));
          if (['partial', 'unverifiable'].includes(result.status) && !(result.unverifiable || []).length && !result.warnings?.some(item => item.status === 'unverifiable')) add({ code: `compliance.${rule}.unverifiable`, severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'codeCompliance', rule: checkName, message: `Contrôle ${checkName} incomplet.` }, confidence: 0.05 });
        }
      } catch (error) {
        add({ code: 'compliance.check_failed', severity: 'unverifiable', level: null, entityIds: [], evidence: { check: 'codeCompliance', message: `Rapport de conformité indisponible : ${String(error?.message || error)}` }, confidence: 0.05 });
      }
    }
    end('codeCompliance', complianceStart);

    const FidelityCheck = resolveCopilotDependency('FidelityCheck', './fidelityCheck.js');
    if (Array.isArray(options.fidelityResults)) options.fidelityResults.forEach((result, index) => {
      const finding = FidelityCheck?.toDiagnosticFinding?.(result, { entityIds: [`render:${index}`] });
      if (finding) add(finding);
    });
    const DeliverableGate = resolveCopilotDependency('DeliverableGate', './deliverableGate.js');
    if (Array.isArray(options.deliverables)) options.deliverables.forEach((item, index) => {
      const finding = DeliverableGate?.toDiagnosticFinding?.(item, { entityIds: [String(item?.id || `deliverable:${index}`)], currentPlanVersion: options.currentPlanVersion });
      if (finding) add(finding);
    });

    const overall = findings.some(item => item.severity === 'error') ? 'blocking'
      : findings.some(item => item.severity === 'unverifiable') ? 'incomplete'
        : findings.some(item => item.severity === 'warning') ? 'attention' : 'no-deterministic-anomaly';
    return {
      schemaVersion: 1,
      status: overall,
      findings,
      checks,
      certification: false,
      disclaimer: 'Pré-vérification déterministe de maquette uniquement : elle ne constitue ni une certification réglementaire, ni une validation architecturale ou administrative.'
    };
  }

  function analyze(project = {}) {
    const m = calculateMetrics(project);
    const suggestions = [];

    if (m.roomsCount === 0 || m.wallsCount === 0) {
      suggestions.push({
        type: 'programme',
        priority: 'high',
        title: 'Maquette à initialiser',
        description: 'Importez un plan DXF/PDF vectoriel ou générez un avant-projet depuis un brief dans ArchiCam AI.'
      });
      state.suggestions = suggestions;
      return suggestions;
    }

    if (m.wallHeight < 2.7) {
      suggestions.push({
        type: 'bioclimatic',
        priority: 'high',
        title: `Hauteur sous plafond faible (${m.wallHeight} m)`,
        description: 'En climat tropical (Douala / Yaoundé), visez 2,80 m à 3,00 m pour favoriser le tirage thermique et le confort.'
      });
    } else {
      suggestions.push({
        type: 'bioclimatic',
        priority: 'info',
        title: `Confort de volume validé (HSP ${m.wallHeight} m)`,
        description: `Surface estimée ~${m.habitableM2} m² sur ${m.roomsCount} pièce(s) avec ${m.windowsCount} fenêtre(s).`
      });
    }

    if (m.glazingRatioPct < 15) {
      suggestions.push({
        type: 'light',
        priority: 'medium',
        title: `Éclairement naturel à renforcer (${m.glazingRatioPct} % vitrage)`,
        description: 'Augmentez les ouvertures traversantes protégées par des débords de toiture ou brise-soleil bois.'
      });
    } else if (m.glazingRatioPct > 32) {
      suggestions.push({
        type: 'solar',
        priority: 'medium',
        title: `Exposition solaire élevée (${m.glazingRatioPct} % vitrage)`,
        description: 'Protégez les baies Est/Ouest par une véranda ou une pergola afin de limiter les apports thermiques.'
      });
    }

    const projectOpenings = collectOpenings(project, Array.isArray(project?.walls) ? project.walls : []);
    const narrowDoors = projectOpenings
      .filter(opening => opening && opening.type === 'door' && openingDimension(opening, 'w', 'width') > 0 && openingDimension(opening, 'w', 'width') < 0.85);
    if (narrowDoors.length > 0) {
      suggestions.push({
        type: 'pmr',
        priority: 'high',
        title: `${narrowDoors.length} porte(s) inférieure(s) à 0,85 m`,
        description: 'Lancez la correction automatique PMR dans ArchiCam AI pour élargir les passages à 0,90 m.'
      });
    }

    if (!m.hasStyleBible) {
      suggestions.push({
        type: 'reproducibility',
        priority: 'medium',
        title: 'Bible de Style IA non définie',
        description: 'Définissez la Bible de Style du dossier (façades, bois, sols, lumière) pour garantir des rendus IA stables et reproductibles.'
      });
    }

    if (typeof CostEstimate !== 'undefined' && typeof CostEstimate.estimate === 'function') {
      try {
        const est = CostEstimate.estimate(project);
        if (est && Number.isFinite(est.total)) {
          suggestions.push({
            type: 'budget',
            priority: 'info',
            title: `Enveloppe estimative : ~${Math.round(est.total).toLocaleString('fr-FR')} ${est.currency || 'FCFA'}`,
            description: est.perM2
              ? `Soit ~${Math.round(est.perM2).toLocaleString('fr-FR')} ${est.currency || 'FCFA'}/m² — ouvrez le Devis FCFA ou comparez deux variantes.`
              : 'Estimation indicative calculée à partir des quantités de la maquette.'
          });
        }
      } catch { /* estimation non disponible */ }
    }

    state.suggestions = suggestions;
    return suggestions;
  }

  function sendMessage(prompt) {
    const clean = String(prompt || '').trim();
    if (!clean) return false;
    state.messages.push({ role: 'user', text: clean });
    if (typeof window !== 'undefined' && window.__archicamAssistant?.ask) {
      window.__archicamAssistant.ask(clean);
      return true;
    }
    return false;
  }

  function toggle() {
    if (typeof window !== 'undefined' && window.__archicamAssistant?.toggle) {
      window.__archicamAssistant.toggle();
      state.isOpen = !state.isOpen;
      return state.isOpen;
    }
    return false;
  }

  function open(prompt) {
    if (typeof window !== 'undefined' && window.__archicamAssistant?.open) {
      window.__archicamAssistant.open(prompt);
      state.isOpen = true;
      return true;
    }
    return false;
  }

  function clearConversation() {
    state.messages = [];
  }

  function setTheme(theme) {
    if (CONFIG.themes[theme]) state.theme = theme;
  }

  return {
    CONFIG,
    analyze,
    diagnoseProject,
    normalizeFinding,
    suggest: analyze,
    generateSuggestions: analyze,
    updateSuggestions: analyze,
    calculateMetrics,
    checkCompliance: analyze,
    suggestImprovements: analyze,
    sendMessage,
    addMessage: (role, text) => state.messages.push({ role, text }),
    clearConversation,
    saveConversation: () => {},
    loadConversation: () => state.messages,
    clearHistory: clearConversation,
    toggle,
    open,
    getState: () => ({ ...state }),
    setTheme,
    handleKeyboard: () => false,
    state
  };
})();

if (typeof window !== 'undefined') {
  window.ArchitectCopilot = ArchitectCopilot;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ArchitectCopilot;
}
