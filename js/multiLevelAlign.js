/**
 * MULTI-LEVEL ALIGNMENT — Recalage automatique des plans R+1
 * Aligne automatiquement l'étage sur le RDC via des points d'ancrage communs
 * (trémies, murs porteurs, colonnes) pour corriger les dérives de scan.
 * 
 * Algorithme ICP (Iterative Closest Point) simplifié :
 * 1. Identification des ancres communes (trémies, colonnes)
 * 2. Calcul de la transformation optimale (translation + rotation)
 * 3. Application de la transformation à tous les éléments de l'étage
 * 4. Validation du recalage (erreur résiduelle < seuil)
 * 
 * Compatible navigateur et Node.js (module.exports).
 */
const MultiLevelAlign = (() => {
  'use strict';

  // =====================================================================
  // GÉOMÉTRIE UTILITAIRE
  // =====================================================================

  /** Distance euclidienne entre deux points. */
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  /** Centre géométrique d'un rectangle (trémie ou pièce). */
  function bboxCenter(obj) {
    return [(Number(obj?.xMin) + Number(obj?.xMax)) / 2, (Number(obj?.zMin) + Number(obj?.zMax)) / 2];
  }

  /** Angle entre deux vecteurs (radians). */
  function angleBetween(v1, v2) {
    return Math.atan2(v2[1], v2[0]) - Math.atan2(v1[1], v1[0]);
  }

  // =====================================================================
  // IDENTIFICATION DES POINTS D'ANCRAGE COMMUNS
  // =====================================================================

  /**
   * Identifie les points d'ancrage communs entre deux niveaux.
   * Priorité : trémies d'escalier > colonnes > murs porteurs.
   * 
   * @param {object} level0 — données du RDC (stairwells, columns, walls)
   * @param {object} level1 — données de l'étage
   * @param {number} maxDistance — distance max pour considérer deux éléments comme communs (défaut 2m)
   * @returns {Array<{p0: number[], p1: number[], type: string}>} — paires d'ancres
   */
  function findCommonAnchors(level0 = {}, level1 = {}, maxDistance = 2.0) {
    const anchors = [];
    const used0 = [];
    const used1 = [];
    const max = Number.isFinite(Number(maxDistance)) ? Math.max(0, Number(maxDistance)) : 2.0;
    const duplicateTolerance = 1e-4;

    const addMatches = (items0, items1, type) => {
      const candidates = [];
      items0.forEach((item0, index0) => {
        if (!Array.isArray(item0.point) || !item0.point.every(Number.isFinite)) return;
        items1.forEach((item1, index1) => {
          if (!Array.isArray(item1.point) || !item1.point.every(Number.isFinite)) return;
          const distance = dist(item0.point, item1.point);
          if (distance < max) candidates.push({ item0, item1, index0, index1, distance });
        });
      });
      candidates.sort((a, b) => a.distance - b.distance || a.index0 - b.index0 || a.index1 - b.index1);

      const claimed0 = new Set();
      const claimed1 = new Set();
      for (const candidate of candidates) {
        if (claimed0.has(candidate.index0) || claimed1.has(candidate.index1)) continue;
        if (used0.some(point => dist(point, candidate.item0.point) <= duplicateTolerance) ||
            used1.some(point => dist(point, candidate.item1.point) <= duplicateTolerance)) continue;
        claimed0.add(candidate.index0);
        claimed1.add(candidate.index1);
        used0.push([...candidate.item0.point]);
        used1.push([...candidate.item1.point]);
        anchors.push({ p0: [...candidate.item0.point], p1: [...candidate.item1.point], type });
      }
    };

    const stairwells0 = (Array.isArray(level0.stairwells) ? level0.stairwells : [])
      .map((item, index) => ({ point: bboxCenter(item), index }))
      .filter(item => item.point.every(Number.isFinite));
    const stairwells1 = (Array.isArray(level1.stairwells) ? level1.stairwells : [])
      .map((item, index) => ({ point: bboxCenter(item), index }))
      .filter(item => item.point.every(Number.isFinite));
    addMatches(stairwells0, stairwells1, 'stairwell');

    const columns0 = (Array.isArray(level0.columns) ? level0.columns : [])
      .map((item, index) => ({ point: [Number(item.x), Number(item.z)], index }));
    const columns1 = (Array.isArray(level1.columns) ? level1.columns : [])
      .map((item, index) => ({ point: [Number(item.x), Number(item.z)], index }));
    addMatches(columns0, columns1, 'column');

    const wallEndpoints = level => (Array.isArray(level.walls) ? level.walls : [])
      .filter(wall => wall.type === 'ext' && Array.isArray(wall.from) && Array.isArray(wall.to))
      .flatMap((wall, wallIndex) => [
        { point: wall.from.slice(0, 2).map(Number), index: `${wallIndex}:from` },
        { point: wall.to.slice(0, 2).map(Number), index: `${wallIndex}:to` }
      ]);
    addMatches(wallEndpoints(level0), wallEndpoints(level1), 'wall-endpoint');

    return anchors;
  }

  // =====================================================================
  // CALCUL DE LA TRANSFORMATION OPTIMALE (TRANSLATION + ROTATION)
  // =====================================================================

  /**
   * Calcule la transformation optimale (translation + rotation) pour aligner
   * les points de l'étage sur les points du RDC.
   * 
   * Utilise l'algorithme de Kabsch (moindres carrés) pour trouver la rotation
   * qui minimise l'erreur entre les paires de points homologues.
   * 
   * @param {Array<{p0: number[], p1: number[]}>} anchors — paires de points (p0 = RDC, p1 = étage)
   * @returns {{tx: number, tz: number, theta: number, error: number}} — transformation
   */
  function computeAlignment(anchors) {
    if (anchors.length < 2) {
      return { tx: 0, tz: 0, theta: 0, error: 0 };
    }
    
    // 1. Calcule les centres de masse
    const centroid0 = anchors.reduce((sum, a) => [sum[0] + a.p0[0], sum[1] + a.p0[1]], [0, 0])
      .map(v => v / anchors.length);
    const centroid1 = anchors.reduce((sum, a) => [sum[0] + a.p1[0], sum[1] + a.p1[1]], [0, 0])
      .map(v => v / anchors.length);
    
    // 2. Centre les points
    const centered = anchors.map(a => ({
      p0: [a.p0[0] - centroid0[0], a.p0[1] - centroid0[1]],
      p1: [a.p1[0] - centroid1[0], a.p1[1] - centroid1[1]]
    }));
    
    // 3. Calcule la matrice de covariance
    let cov00 = 0, cov01 = 0, cov10 = 0, cov11 = 0;
    for (const { p0, p1 } of centered) {
      cov00 += p1[0] * p0[0];
      cov01 += p1[0] * p0[1];
      cov10 += p1[1] * p0[0];
      cov11 += p1[1] * p0[1];
    }
    
    // 4. Calcule l'angle de rotation optimal (Kabsch simplifié pour 2D)
    const theta = Math.atan2(cov10 - cov01, cov00 + cov11);
    
    // 5. Calcule la translation
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const tx = centroid0[0] - (cos * centroid1[0] - sin * centroid1[1]);
    const tz = centroid0[1] - (sin * centroid1[0] + cos * centroid1[1]);
    
    // 6. Calcule l'erreur résiduelle
    let totalError = 0;
    for (const { p0, p1 } of anchors) {
      const aligned = applyTransform(p1, tx, tz, theta);
      totalError += dist(p0, aligned);
    }
    const error = totalError / anchors.length;
    
    return { tx, tz, theta, error };
  }

  // =====================================================================
  // APPLICATION DE LA TRANSFORMATION
  // =====================================================================

  /**
   * Applique une transformation (translation + rotation) à un point.
   * 
   * @param {number[]} point — [x, z]
   * @param {number} tx — translation X
   * @param {number} tz — translation Z
   * @param {number} theta — rotation (radians)
   * @returns {number[]} — point transformé [x, z]
   */
  function applyTransform(point, tx, tz, theta) {
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    return [
      cos * point[0] - sin * point[1] + tx,
      sin * point[0] + cos * point[1] + tz
    ];
  }

  /**
   * Applique la transformation à tous les éléments d'un niveau.
   * 
   * @param {object} levelData — données de l'étage (walls, rooms, columns, etc.)
   * @param {{tx: number, tz: number, theta: number}} transform — transformation
   * @returns {object} — données transformées (nouvel objet, ne modifie pas l'original)
   */
  function transformedBounds(bounds, transform, label) {
    if (!bounds || typeof bounds !== 'object') throw new Error(`${label} : emprise absente`);
    let x0, x1, z0, z1, schema;
    if ([bounds.xMin, bounds.xMax, bounds.zMin, bounds.zMax].every(value => Number.isFinite(Number(value)))) {
      x0 = Number(bounds.xMin); x1 = Number(bounds.xMax); z0 = Number(bounds.zMin); z1 = Number(bounds.zMax);
      schema = 'minmax';
    } else {
      const width = Number(bounds.w ?? bounds.width);
      const depth = Number(bounds.d ?? bounds.depth);
      if (![bounds.x, bounds.z, width, depth].every(value => Number.isFinite(Number(value))) || width < 0 || depth < 0) {
        throw new Error(`${label} : emprise non transformable`);
      }
      x0 = Number(bounds.x); x1 = x0 + width; z0 = Number(bounds.z); z1 = z0 + depth;
      schema = { x: Object.prototype.hasOwnProperty.call(bounds, 'x'), z: Object.prototype.hasOwnProperty.call(bounds, 'z'),
        w: Object.prototype.hasOwnProperty.call(bounds, 'w'), width: Object.prototype.hasOwnProperty.call(bounds, 'width'),
        d: Object.prototype.hasOwnProperty.call(bounds, 'd'), depth: Object.prototype.hasOwnProperty.call(bounds, 'depth') };
    }
    const poly = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(point => applyTransform(point, transform.tx, transform.tz, transform.theta));
    const xs = poly.map(point => point[0]), zs = poly.map(point => point[1]);
    const result = { ...bounds };
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    if (schema === 'minmax') Object.assign(result, { xMin: minX, xMax: maxX, zMin: minZ, zMax: maxZ });
    else {
      const width = maxX - minX, depth = maxZ - minZ;
      if (schema.x) result.x = minX;
      if (schema.z) result.z = minZ;
      if (schema.w) result.w = width;
      if (schema.width) result.width = width;
      if (schema.d) result.d = depth;
      if (schema.depth) result.depth = depth;
      // Assure une emprise standard lisible par les consommateurs historiques.
      if (!schema.x && !schema.z) Object.assign(result, { xMin: minX, xMax: maxX, zMin: minZ, zMax: maxZ });
    }
    return { bounds: result, poly };
  }

  function transformedPoly(poly, transform, label) {
    if (!Array.isArray(poly) || poly.length < 3) throw new Error(`${label} : contour polygonal invalide`);
    return poly.map((point, index) => {
      if (Array.isArray(point) && point.length >= 2 && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))) {
        return applyTransform([Number(point[0]), Number(point[1])], transform.tx, transform.tz, transform.theta);
      }
      if (point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.z))) {
        const moved = applyTransform([Number(point.x), Number(point.z)], transform.tx, transform.tz, transform.theta);
        return { ...point, x: moved[0], z: moved[1] };
      }
      throw new Error(`${label}.poly[${index}] : point non transformable`);
    });
  }

  function transformExplicitPointFields(item, transform, label) {
    for (const key of ['position', 'point', 'center', 'anchor', 'look', 'target', 'lookAt', 'pos', 'cameraPosition', 'targetPosition']) {
      if (!Object.prototype.hasOwnProperty.call(item, key)) continue;
      const value = item[key];
      if (Array.isArray(value)) {
        if (value.length >= 3 && value.slice(0, 3).every(component => Number.isFinite(Number(component)))) {
          const moved = applyTransform([Number(value[0]), Number(value[2])], transform.tx, transform.tz, transform.theta);
          item[key] = [moved[0], value[1], moved[1], ...value.slice(3)];
        } else if (value.length === 2 && value.every(component => Number.isFinite(Number(component)))) {
          item[key] = applyTransform([Number(value[0]), Number(value[1])], transform.tx, transform.tz, transform.theta);
        } else {
          throw new Error(`${label}.${key} : point non transformable`);
        }
      } else if (value && typeof value === 'object' && Number.isFinite(Number(value.x)) && Number.isFinite(Number(value.z))) {
        const moved = applyTransform([Number(value.x), Number(value.z)], transform.tx, transform.tz, transform.theta);
        item[key] = { ...value, x: moved[0], z: moved[1] };
      } else {
        throw new Error(`${label}.${key} : point non transformable`);
      }
    }
    if (Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.z))) {
      const moved = applyTransform([Number(item.x), Number(item.z)], transform.tx, transform.tz, transform.theta);
      item.x = moved[0]; item.z = moved[1];
    }
    if (Number.isFinite(Number(item.yaw))) item.yaw = Number(item.yaw) + transform.theta;
    if (Number.isFinite(Number(item.heading))) item.heading = Number(item.heading) + transform.theta;
    return item;
  }

  function transformRoom(room, transform, index) {
    const label = `rooms[${index}]`;
    let corners = null;
    if (Array.isArray(room.poly)) room.poly = transformedPoly(room.poly, transform, label);
    if (room.bounds) {
      const result = transformedBounds(room.bounds, transform, `${label}.bounds`);
      room.bounds = result.bounds;
      corners = result.poly;
    }
    if (Array.isArray(room.poly) && room.poly.length >= 3) {
      const coords = room.poly.map(point => Array.isArray(point) ? point : [point.x, point.z]);
      const xs = coords.map(point => Number(point[0])), zs = coords.map(point => Number(point[1]));
      if (room.bounds) {
        const b = room.bounds;
        if ('xMin' in b || 'xMax' in b) Object.assign(b, { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...zs), zMax: Math.max(...zs) });
        else {
          if ('x' in b) b.x = Math.min(...xs);
          if ('z' in b) b.z = Math.min(...zs);
          if ('w' in b) b.w = Math.max(...xs) - Math.min(...xs);
          if ('width' in b) b.width = Math.max(...xs) - Math.min(...xs);
          if ('d' in b) b.d = Math.max(...zs) - Math.min(...zs);
          if ('depth' in b) b.depth = Math.max(...zs) - Math.min(...zs);
        }
      } else {
        room.bounds = { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...zs), zMax: Math.max(...zs) };
      }
    } else if (corners) {
      // Les bounds transformés gardent aussi le contour exact d'un rectangle tourné.
      room.poly = corners;
    } else {
      throw new Error(`${label} : ni poly ni bounds transformables`);
    }
    if (Array.isArray(room.openings)) room.openings = room.openings.map((opening, i) => transformExplicitPointFields(opening, transform, `${label}.openings[${i}]`));
  }

  function transformBoxEntity(item, transform, label, { allowCenter = true } = {}) {
    let transformed = false;
    if (Array.isArray(item.poly)) {
      item.poly = transformedPoly(item.poly, transform, `${label}.poly`);
      transformed = true;
    }
    const hasMinMax = ['xMin', 'xMax', 'zMin', 'zMax'].some(key => Object.prototype.hasOwnProperty.call(item, key));
    const hasBounds = Boolean(item.bounds);
    if (hasBounds) {
      const result = transformedBounds(item.bounds, transform, `${label}.bounds`);
      item.bounds = result.bounds;
      if (!Array.isArray(item.poly)) item.poly = result.poly;
      transformed = true;
    } else if (hasMinMax) {
      const result = transformedBounds(item, transform, label);
      Object.assign(item, result.bounds);
      if (!Array.isArray(item.poly)) item.poly = result.poly;
      transformed = true;
    }
    if (allowCenter && Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.z))) {
      const moved = applyTransform([Number(item.x), Number(item.z)], transform.tx, transform.tz, transform.theta);
      item.x = moved[0]; item.z = moved[1];
      if (Number.isFinite(Number(item.rotY))) item.rotY = Number(item.rotY) + transform.theta;
      else if (Number.isFinite(transform.theta)) item.rotY = transform.theta;
      transformed = true;
    }
    if (!transformed) throw new Error(`${label} : élément spatial non transformable`);
    return item;
  }

  function transformFacadeElement(element, transform, label) {
    if (!element || typeof element !== 'object') throw new Error(`${label} : élément absent`);
    if (element.kind === 'solid') {
      if (!Array.isArray(element.vertices)) throw new Error(`${label} : sommets de façade absents`);
      element.vertices = element.vertices.map((vertex, index) => {
        if (!Array.isArray(vertex) || vertex.length < 3 || ![vertex[0], vertex[1], vertex[2]].every(value => Number.isFinite(Number(value)))) {
          throw new Error(`${label}.vertices[${index}] : sommet non transformable`);
        }
        const point = applyTransform([Number(vertex[0]), Number(vertex[2])], transform.tx, transform.tz, transform.theta);
        return [point[0], vertex[1], point[1], ...vertex.slice(3)];
      });
      return;
    }
    if (element.kind === 'arch') {
      const originalAxis = element.axis;
      const originalAt = Number(element.at);
      const values = ['from', 'to', 'archFrom', 'archTo'].map(key => Number(element[key]));
      if (!['x', 'z'].includes(originalAxis) || !Number.isFinite(originalAt) || !values.every(Number.isFinite)) {
        throw new Error(`${label} : arc de façade incomplet`);
      }
      const quarterTurns = Math.round(transform.theta / (Math.PI / 2));
      if (Math.abs(transform.theta - quarterTurns * Math.PI / 2) > 1e-7) {
        throw new Error(`${label} : une rotation non orthogonale ne peut pas être représentée par l'axe x/z de la façade`);
      }
      const base = originalAxis === 'x' ? [0, originalAt] : [originalAt, 0];
      const tangentPoint = originalAxis === 'x' ? [1, originalAt] : [originalAt, 1];
      const movedBase = applyTransform(base, transform.tx, transform.tz, transform.theta);
      const movedTangent = applyTransform(tangentPoint, transform.tx, transform.tz, transform.theta);
      const tangent = [movedTangent[0] - movedBase[0], movedTangent[1] - movedBase[1]];
      const newAxis = Math.abs(tangent[0]) > 0.5 ? 'x' : 'z';
      element.axis = newAxis;
      element.at = newAxis === 'x' ? movedBase[1] : movedBase[0];
      const movedValues = values.map(value => {
        const point = originalAxis === 'x' ? [value, originalAt] : [originalAt, value];
        const moved = applyTransform(point, transform.tx, transform.tz, transform.theta);
        return newAxis === 'x' ? moved[0] : moved[1];
      });
      element.from = Math.min(movedValues[0], movedValues[1]);
      element.to = Math.max(movedValues[0], movedValues[1]);
      element.archFrom = Math.min(movedValues[2], movedValues[3]);
      element.archTo = Math.max(movedValues[2], movedValues[3]);
      return;
    }
    throw new Error(`${label} : type de façade « ${element.kind || 'inconnu'} » non transformable`);
  }

  function transformCameraRecord(camera, transform, label) {
    if (!camera || typeof camera !== 'object') throw new Error(`${label} : caméra invalide`);
    let positionTransformed = false;
    for (const key of ['pos', 'look', 'position', 'target', 'lookAt', 'point', 'cameraPosition', 'targetPosition']) {
      if (!Object.prototype.hasOwnProperty.call(camera, key)) continue;
      const holder = { [key]: camera[key] };
      transformExplicitPointFields(holder, transform, label);
      camera[key] = holder[key];
      positionTransformed = true;
    }
    if (Number.isFinite(Number(camera.x)) && Number.isFinite(Number(camera.z))) {
      const moved = applyTransform([Number(camera.x), Number(camera.z)], transform.tx, transform.tz, transform.theta);
      camera.x = moved[0]; camera.z = moved[1];
      positionTransformed = true;
    }
    if (Number.isFinite(Number(camera.yaw))) camera.yaw = Number(camera.yaw) + transform.theta;
    if (Number.isFinite(Number(camera.heading))) camera.heading = Number(camera.heading) + transform.theta;
    if (camera.camera && typeof camera.camera === 'object') {
      transformCameraRecord(camera.camera, transform, `${label}.camera`);
      positionTransformed = true;
    }
    if (!positionTransformed) throw new Error(`${label} : position de caméra non transformable`);
    return camera;
  }

  function transformCameraList(container, key, transform) {
    if (!Array.isArray(container?.[key])) return;
    container[key] = container[key].map((camera, index) => transformCameraRecord(camera, transform, `${key}[${index}]`));
  }

  /**
   * Applique une transformation à une copie complète du niveau ; l'original n'est jamais modifié.
   * Les éléments à coordonnées explicites non représentables provoquent une erreur au lieu d'être ignorés.
   */
  function applyAlignment(levelData, transform) {
    if (!transform || ![transform.tx, transform.tz, transform.theta].every(value => Number.isFinite(Number(value)))) {
      throw new Error('Transformation de niveau invalide');
    }
    const movedTransform = { tx: Number(transform.tx), tz: Number(transform.tz), theta: Number(transform.theta) };
    const aligned = JSON.parse(JSON.stringify(levelData));

    if (Array.isArray(aligned.walls)) aligned.walls.forEach((wall, index) => {
      if (!Array.isArray(wall.from) || !Array.isArray(wall.to)) throw new Error(`walls[${index}] : extrémités non transformables`);
      wall.from = applyTransform(wall.from, movedTransform.tx, movedTransform.tz, movedTransform.theta);
      wall.to = applyTransform(wall.to, movedTransform.tx, movedTransform.tz, movedTransform.theta);
      if (Array.isArray(wall.openings)) wall.openings = wall.openings.map((opening, openingIndex) =>
        transformExplicitPointFields(opening, movedTransform, `walls[${index}].openings[${openingIndex}]`));
    });

    if (Array.isArray(aligned.rooms)) aligned.rooms.forEach((room, index) => transformRoom(room, movedTransform, index));
    if (Array.isArray(aligned.columns)) aligned.columns.forEach((column, index) => {
      if (!Number.isFinite(Number(column.x)) || !Number.isFinite(Number(column.z))) throw new Error(`columns[${index}] : coordonnées non transformables`);
      const point = applyTransform([Number(column.x), Number(column.z)], movedTransform.tx, movedTransform.tz, movedTransform.theta);
      column.x = point[0]; column.z = point[1];
    });
    if (Array.isArray(aligned.stairwells)) aligned.stairwells.forEach((stairwell, index) => transformBoxEntity(stairwell, movedTransform, `stairwells[${index}]`, { allowCenter: true }));
    if (Array.isArray(aligned.stairs)) aligned.stairs.forEach((stair, index) => transformBoxEntity(stair, movedTransform, `stairs[${index}]`, { allowCenter: true }));
    if (Array.isArray(aligned.canopies)) aligned.canopies.forEach((canopy, index) => transformBoxEntity(canopy, movedTransform, `canopies[${index}]`, { allowCenter: true }));
    if (Array.isArray(aligned.furniture)) aligned.furniture.forEach((item, index) => {
      if (!Number.isFinite(Number(item.x)) || !Number.isFinite(Number(item.z))) throw new Error(`furniture[${index}] : coordonnées non transformables`);
      const point = applyTransform([Number(item.x), Number(item.z)], movedTransform.tx, movedTransform.tz, movedTransform.theta);
      item.x = point[0]; item.z = point[1];
      if (Number.isFinite(Number(item.rotY))) item.rotY += movedTransform.theta;
    });
    for (const key of ['facade', 'facades']) if (Array.isArray(aligned[key])) {
      aligned[key].forEach((element, index) => transformFacadeElement(element, movedTransform, `${key}[${index}]`));
    }

    transformCameraList(aligned, 'tourWaypoints', movedTransform);
    transformCameraList(aligned, 'renderShots', movedTransform);
    transformCameraList(aligned, 'cameras', movedTransform);
    if (aligned.styleBible && typeof aligned.styleBible === 'object') transformCameraList(aligned.styleBible, 'cameras', movedTransform);
    if (aligned.config?.walkStart) transformCameraRecord(aligned.config.walkStart, movedTransform, 'config.walkStart');
    if (aligned.config?.walkBounds) {
      const result = transformedBounds(aligned.config.walkBounds, movedTransform, 'config.walkBounds');
      aligned.config.walkBounds = result.bounds;
      aligned.config.walkBounds.poly = result.poly;
    }

    return aligned;
  }

  // =====================================================================
  // VALIDATION DU RECALAGE
  // =====================================================================

  /**
   * Valide la qualité du recalage.
   * 
   * @param {{error: number, theta: number}} transform — transformation calculée
   * @param {number} maxError — erreur résiduelle max acceptable (défaut 0.10 m = 10 cm)
   * @param {number} maxRotation — rotation max acceptable (défaut 5° = 0.087 rad)
   * @returns {{valid: boolean, warnings: string[]}} — validation
   */
  function validateAlignment(transform, maxError = 0.10, maxRotation = 0.087) {
    const warnings = [];
    let valid = true;
    if (!transform || ![transform.tx, transform.tz, transform.theta, transform.error].every(value => Number.isFinite(Number(value)))) {
      return { valid: false, warnings: ['Transformation ou erreur résiduelle non finie'] };
    }

    if (Number(transform.error) > maxError) {
      warnings.push(`Erreur résiduelle ${Number(transform.error).toFixed(2)} m > ${(maxError * 100).toFixed(0)} cm — recalage imprécis`);
      valid = false;
    }
    if (Math.abs(Number(transform.theta)) > maxRotation) {
      const degrees = (Number(transform.theta) * 180 / Math.PI).toFixed(1);
      warnings.push(`Rotation ${degrees}° > ${(maxRotation * 180 / Math.PI).toFixed(1)}° — décalage angulaire important (scan incliné ?)`);
      valid = false;
    }
    return { valid, warnings };
  }

  // =====================================================================
  // API PUBLIQUE
  // =====================================================================

  /**
   * Alignement complet d'un étage sur le RDC.
   * 
   * @param {object} level0 — données du RDC
   * @param {object} level1 — données de l'étage
   * @param {object} [options] — options (maxDistance, maxError, maxRotation)
   * @returns {{valid: boolean, transform: object, alignedLevel1: object, warnings: string[]}}
   */
  function alignLevels(level0, level1, options = {}) {
    const { maxDistance = 2.0, maxError = 0.10, maxRotation = 0.087 } = options;
    const anchors = findCommonAnchors(level0, level1, maxDistance);

    if (anchors.length < 2) {
      const message = `Seulement ${anchors.length} ancre(s) trouvée(s) — besoin d'au moins 2 pour le recalage`;
      return { valid: false, status: 'rejected', message, transform: null, alignedLevel1: level1, anchors, warnings: [message] };
    }

    const transform = computeAlignment(anchors);
    const validation = validateAlignment(transform, maxError, maxRotation);
    if (!validation.valid) {
      const message = `Recalage refusé : ${validation.warnings.join(' ; ')}`;
      return { valid: false, status: 'rejected', message, transform, alignedLevel1: level1, anchors, warnings: validation.warnings };
    }

    try {
      const alignedLevel1 = applyAlignment(level1, transform);
      return { valid: true, status: 'aligned', message: 'Recalage validé et appliqué', transform, alignedLevel1, anchors, warnings: validation.warnings };
    } catch (error) {
      const message = `Recalage refusé : ${error.message || 'élément du niveau non transformable'}`;
      return { valid: false, status: 'rejected', message, transform, alignedLevel1: level1, anchors, warnings: [...validation.warnings, message] };
    }
  }

  return {
    alignLevels,
    findCommonAnchors,
    computeAlignment,
    applyTransform,
    applyAlignment,
    validateAlignment
  };
})();

if (typeof module !== 'undefined') module.exports = MultiLevelAlign;
