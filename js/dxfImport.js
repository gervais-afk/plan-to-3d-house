/**
 * DXF IMPORT — Lecture directe d'un plan ASCII DXF (AutoCAD / ArchiCAD / LibreCAD)
 * vers la structure géométrique ArchiCam Studio (`walls`, `rooms`, ouvertures).
 *
 * 100 % local (navigateur + Node.js), zéro dépendance externe :
 *  - lit `$INSUNITS` dans `HEADER` (mm, cm, m, pouces, pieds) ou détecte l'échelle ;
 *  - extrait `LINE`, `LWPOLYLINE`, `POLYLINE`/`VERTEX`, `ARC` (battants de portes) et `TEXT`/`MTEXT` ;
 *  - classe les calques (murs, cloisons, portes, fenêtres, pièces ; ignore cotes/hachures/cartouche) ;
 *  - fusionne automatiquement les doubles traits parallèles (parements de murs 10–38 cm) en axes cotés ;
 *  - raccorde les ouvertures et associe les libellés de pièces ;
 *  - recentre le plan à l'origine `(0, 0)` dans le repère ArchiCam (X Est, Z Sud).
 */
const DxfImport = (() => {
  'use strict';

  const MAX_BYTES = 12 * 1024 * 1024;
  const MAX_ENTITIES = 25000;

  const INSUNITS_TO_METERS = {
    1: 0.0254, // pouces
    2: 0.3048, // pieds
    4: 0.001,  // millimètres
    5: 0.01,   // centimètres
    6: 1.0     // mètres
  };

  const UNIT_LABELS = {
    1: 'pouces',
    2: 'pieds',
    4: 'mm',
    5: 'cm',
    6: 'm'
  };

  const IGNORE_LAYER_RE = /(dim|cote|cotation|hatch|hachur|axis|axe|grid|grille|cartouche|title|cadre|frame|defpoints|mob|furn|meuble|equip|sanit|elec|plomb|note|annot|legend|symbo|north|nord|topo|arbre|tree|veget)/i;
  const DOOR_LAYER_RE = /(porte|door|a-door|menuis.*porte)/i;
  const WINDOW_LAYER_RE = /(fenetr|window|baie|vitr|glaz|a-glaz|a-wind)/i;
  const ROOM_LAYER_RE = /(piece|pi[èe]ce|room|space|surface|zone|local|area|a-area)/i;
  const WALL_LAYER_RE = /(mur|wall|cloison|part|porteur|struc|a-wall|bati|macon)/i;
  const PARTITION_LAYER_RE = /(cloison|int|part|doublage)/i;

  const NON_HABITABLE_RE = /(porche|terrasse|v[ée]randa|balcon|garage|abri|auvent|cour|jardin|carport|loggia)/i;

  const r2 = v => Math.round((Number(v) || 0) * 100) / 100;

  function cleanMtext(raw) {
    return String(raw || '')
      .replace(/\\P/g, ' ')
      .replace(/\\[A-Za-z][^;]*;/g, '')
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Parse les paires (code, valeur) d'un fichier DXF ASCII.
   */
  function parsePairs(content) {
    if (typeof content !== 'string') throw new Error('Contenu DXF invalide.');
    if (content.length > MAX_BYTES) throw new Error('Fichier DXF trop volumineux (limite 12 Mo).');
    if (content.startsWith('AutoCAD Binary DXF')) {
      throw new Error('DXF binaire non pris en charge : enregistrez en DXF ASCII (AutoCAD R12 / 2013 ASCII).');
    }
    const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const pairs = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const code = parseInt(lines[i].trim(), 10);
      if (!Number.isFinite(code)) continue;
      pairs.push([code, lines[i + 1].trim()]);
    }
    return pairs;
  }

  /**
   * Extrait `$INSUNITS` et les entités géométriques des sections `HEADER` et `ENTITIES`.
   */
  function extractDxfData(pairs) {
    let section = '';
    let insunits = 0;
    const entities = [];
    let current = null;
    let inPolyline = null;

    const pushCurrent = () => {
      if (!current) return;
      if (entities.length < MAX_ENTITIES) entities.push(current);
      current = null;
    };

    for (let i = 0; i < pairs.length; i += 1) {
      const [code, val] = pairs[i];

      if (code === 0 && val === 'SECTION') {
        const next = pairs[i + 1];
        if (next && next[0] === 2) {
          section = next[1].toUpperCase();
          i += 1;
        }
        continue;
      }
      if (code === 0 && val === 'ENDSEC') {
        pushCurrent();
        if (inPolyline) {
          if (entities.length < MAX_ENTITIES) entities.push(inPolyline);
          inPolyline = null;
        }
        section = '';
        continue;
      }

      if (section === 'HEADER') {
        if (code === 9 && val === '$INSUNITS') {
          const next = pairs[i + 1];
          if (next && next[0] === 70) {
            insunits = parseInt(next[1], 10) || 0;
            i += 1;
          }
        }
        continue;
      }

      if (section !== 'ENTITIES') continue;

      if (code === 0) {
        if (inPolyline) {
          if (val === 'VERTEX') {
            inPolyline.vertices.push({ x: null, y: null });
            continue;
          }
          if (val === 'SEQEND') {
            if (entities.length < MAX_ENTITIES) entities.push(inPolyline);
            inPolyline = null;
            continue;
          }
        }
        pushCurrent();
        const type = val.toUpperCase();
        if (type === 'POLYLINE') {
          inPolyline = { type: 'LWPOLYLINE', layer: '0', closed: false, vertices: [] };
        } else if (type === 'LINE') {
          current = { type: 'LINE', layer: '0', x1: 0, y1: 0, x2: 0, y2: 0 };
        } else if (type === 'LWPOLYLINE') {
          current = { type: 'LWPOLYLINE', layer: '0', closed: false, vertices: [] };
        } else if (type === 'ARC') {
          current = { type: 'ARC', layer: '0', cx: 0, cy: 0, r: 0, startAngle: 0, endAngle: 0 };
        } else if (type === 'TEXT' || type === 'MTEXT') {
          current = { type, layer: '0', x: 0, y: 0, text: '' };
        }
        continue;
      }

      if (inPolyline) {
        if (code === 8 && inPolyline.vertices.length === 0) inPolyline.layer = val;
        else if (code === 70 && inPolyline.vertices.length === 0) inPolyline.closed = Boolean(parseInt(val, 10) & 1);
        else if (inPolyline.vertices.length > 0) {
          const v = inPolyline.vertices[inPolyline.vertices.length - 1];
          if (code === 10) v.x = parseFloat(val);
          else if (code === 20) v.y = parseFloat(val);
        }
        continue;
      }

      if (!current) continue;
      if (code === 8) { current.layer = val; continue; }

      if (current.type === 'LINE') {
        if (code === 10) current.x1 = parseFloat(val);
        else if (code === 20) current.y1 = parseFloat(val);
        else if (code === 11) current.x2 = parseFloat(val);
        else if (code === 21) current.y2 = parseFloat(val);
      } else if (current.type === 'LWPOLYLINE') {
        if (code === 70) current.closed = Boolean(parseInt(val, 10) & 1);
        else if (code === 10) current.vertices.push({ x: parseFloat(val), y: null });
        else if (code === 20 && current.vertices.length) current.vertices[current.vertices.length - 1].y = parseFloat(val);
      } else if (current.type === 'ARC') {
        if (code === 10) current.cx = parseFloat(val);
        else if (code === 20) current.cy = parseFloat(val);
        else if (code === 40) current.r = parseFloat(val);
        else if (code === 50) current.startAngle = parseFloat(val);
        else if (code === 51) current.endAngle = parseFloat(val);
      } else if (current.type === 'TEXT' || current.type === 'MTEXT') {
        if (code === 10) current.x = parseFloat(val);
        else if (code === 20) current.y = parseFloat(val);
        else if (code === 1 || code === 3) current.text += val;
      }
    }

    pushCurrent();
    if (inPolyline && entities.length < MAX_ENTITIES) entities.push(inPolyline);

    return { insunits, entities };
  }

  function detectScale(entities, insunits, forcedScale, warnings) {
    if (Number.isFinite(forcedScale) && forcedScale > 0) {
      return { scale: forcedScale, unit: 'personnalisée' };
    }
    if (INSUNITS_TO_METERS[insunits]) {
      return { scale: INSUNITS_TO_METERS[insunits], unit: UNIT_LABELS[insunits] };
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const bump = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    };
    for (const e of entities) {
      if (e.type === 'LINE') { bump(e.x1, e.y1); bump(e.x2, e.y2); }
      else if (e.type === 'LWPOLYLINE') { e.vertices.forEach(v => bump(v.x, v.y)); }
    }
    const span = Math.max(maxX - minX, maxY - minY);
    if (!Number.isFinite(span) || span <= 0) return { scale: 1, unit: 'm (par défaut)' };
    if (span > 3500) {
      warnings.push('Unité DXF ($INSUNITS) absente : échelle détectée automatiquement en millimètres (÷ 1000).');
      return { scale: 0.001, unit: 'mm (détecté)' };
    }
    if (span > 120) {
      warnings.push('Unité DXF ($INSUNITS) absente : échelle détectée automatiquement en centimètres (÷ 100).');
      return { scale: 0.01, unit: 'cm (détecté)' };
    }
    warnings.push('Unité DXF ($INSUNITS) absente : coordonnées interprétées en mètres.');
    return { scale: 1, unit: 'm (détecté)' };
  }

  function segLength(s) {
    return Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  }

  /**
   * Fusionne les paires de segments parallèles très proches (double trait de mur CAO, 10–38 cm)
   * en un seul axe mural portant la vraie épaisseur mesurée.
   */
  function collapseParallelWalls(segments) {
    const used = new Array(segments.length).fill(false);
    const out = [];

    for (let i = 0; i < segments.length; i += 1) {
      if (used[i]) continue;
      const a = segments[i];
      const lenA = segLength(a);
      if (lenA < 0.25) { used[i] = true; continue; }

      const ux = (a.x2 - a.x1) / lenA;
      const uy = (a.y2 - a.y1) / lenA;
      const nx = -uy;
      const ny = ux;

      let bestJ = -1;
      let bestGap = Infinity;
      let bestOverlap = null;

      for (let j = i + 1; j < segments.length; j += 1) {
        if (used[j]) continue;
        const b = segments[j];
        const lenB = segLength(b);
        if (lenB < 0.25) continue;

        const vx = (b.x2 - b.x1) / lenB;
        const vy = (b.y2 - b.y1) / lenB;
        const dot = Math.abs(ux * vx + uy * vy);
        if (dot < 0.985) continue; // ~10° max

        // Distance perpendiculaire moyenne entre les deux segments
        const d1 = (b.x1 - a.x1) * nx + (b.y1 - a.y1) * ny;
        const d2 = (b.x2 - a.x1) * nx + (b.y2 - a.y1) * ny;
        if (Math.abs(d1 - d2) > 0.08) continue;
        const gap = Math.abs((d1 + d2) * 0.5);
        if (gap < 0.08 || gap > 0.38) continue;

        // Recouvrement longitudinal
        const p1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy;
        const p2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
        const bMin = Math.min(p1, p2), bMax = Math.max(p1, p2);
        const ovMin = Math.max(0, bMin), ovMax = Math.min(lenA, bMax);
        const ovLen = ovMax - ovMin;
        if (ovLen < Math.min(lenA, lenB) * 0.55) continue;

        if (gap < bestGap) {
          bestGap = gap;
          bestJ = j;
          bestOverlap = { t0: Math.min(0, bMin), t1: Math.max(lenA, bMax), signedGap: (d1 + d2) * 0.5 };
        }
      }

      if (bestJ !== -1 && bestOverlap) {
        used[i] = true;
        used[bestJ] = true;
        const half = bestOverlap.signedGap * 0.5;
        const cx = a.x1 + nx * half;
        const cy = a.y1 + ny * half;
        const thick = bestGap >= 0.19 ? 0.25 : 0.15;
        out.push({
          x1: cx + ux * bestOverlap.t0,
          y1: cy + uy * bestOverlap.t0,
          x2: cx + ux * bestOverlap.t1,
          y2: cy + uy * bestOverlap.t1,
          thick,
          layer: a.layer,
          collapsed: true
        });
      } else {
        used[i] = true;
        out.push({
          ...a,
          thick: PARTITION_LAYER_RE.test(a.layer) ? 0.15 : 0.25,
          collapsed: false
        });
      }
    }

    return out;
  }

  function pointToSegProjection(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) return { dist: Math.hypot(px - x1, py - y1), t: 0, len: 0 };
    const t = Math.max(0.05, Math.min(0.95, ((px - x1) * dx + (py - y1) * dy) / l2));
    const dist = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    return { dist, t, len: Math.sqrt(l2) };
  }

  function polygonArea(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) / 2;
  }

  function pointInPoly(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  /**
   * Parse un texte DXF ASCII et le convertit en géométrie ArchiCam prête pour l'éditeur.
   *
   * @param {string} dxfContent
   * @param {object} [options] — { level: 0, scaleToMeters: null, collapseDoubleLines: true }
   * @returns {object} — { walls, rooms, openingsCount, unit, scaleToMeters, layers, stats, warnings }
   */
  function parseDXF(dxfContent, options = {}) {
    const level = Number(options.level) || 0;
    const warnings = [];
    const pairs = parsePairs(dxfContent);
    const { insunits, entities } = extractDxfData(pairs);
    if (!entities.length) {
      throw new Error('Aucune entité géométrique (LINE, LWPOLYLINE, ARC, TEXT) trouvée dans la section ENTITIES du DXF.');
    }

    const { scale, unit } = detectScale(entities, insunits, options.scaleToMeters, warnings);

    const layersSet = new Set();
    const rawWallSegments = [];
    const openingCandidates = [];
    const rawRoomPolys = [];
    const rawTexts = [];

    const hasExplicitWallLayer = entities.some(e => (e.type === 'LINE' || e.type === 'LWPOLYLINE') && WALL_LAYER_RE.test(e.layer));

    for (const e of entities) {
      const layer = String(e.layer || '0');
      layersSet.add(layer);

      if (e.type === 'TEXT' || e.type === 'MTEXT') {
        const cleaned = cleanMtext(e.text);
        if (cleaned && cleaned.length >= 2 && cleaned.length <= 42 && !/^\d+([.,]\d+)?\s*(m|cm|mm|m²|m2)?$/i.test(cleaned)) {
          rawTexts.push({ x: e.x * scale, y: -e.y * scale, text: cleaned, layer });
        }
        continue;
      }

      if (IGNORE_LAYER_RE.test(layer) && !WALL_LAYER_RE.test(layer) && !DOOR_LAYER_RE.test(layer) && !WINDOW_LAYER_RE.test(layer) && !ROOM_LAYER_RE.test(layer)) {
        continue;
      }

      if (e.type === 'ARC') {
        const r = Math.abs(e.r * scale);
        let sweep = (e.endAngle - e.startAngle) % 360;
        if (sweep < 0) sweep += 360;
        if ((DOOR_LAYER_RE.test(layer) || (sweep >= 70 && sweep <= 110)) && r >= 0.55 && r <= 1.45) {
          openingCandidates.push({
            type: 'door',
            cx: e.cx * scale,
            cy: -e.cy * scale,
            w: r2(r),
            h: 2.10
          });
        }
        continue;
      }

      if (e.type === 'LINE') {
        const s = { x1: e.x1 * scale, y1: -e.y1 * scale, x2: e.x2 * scale, y2: -e.y2 * scale, layer };
        const len = segLength(s);
        if (!Number.isFinite(len) || len < 0.05) continue;
        if (DOOR_LAYER_RE.test(layer) && len >= 0.55 && len <= 2.4) {
          openingCandidates.push({ type: 'door', cx: (s.x1 + s.x2) * 0.5, cy: (s.y1 + s.y2) * 0.5, w: r2(len), h: 2.10 });
        } else if (WINDOW_LAYER_RE.test(layer) && len >= 0.45 && len <= 4.5) {
          openingCandidates.push({ type: len >= 2.1 ? 'bay' : 'window', cx: (s.x1 + s.x2) * 0.5, cy: (s.y1 + s.y2) * 0.5, w: r2(len), h: len >= 2.1 ? 2.15 : 1.25 });
        } else if (!hasExplicitWallLayer || WALL_LAYER_RE.test(layer) || layer === '0') {
          rawWallSegments.push(s);
        }
        continue;
      }

      if (e.type === 'LWPOLYLINE') {
        const pts = e.vertices.filter(v => Number.isFinite(v.x) && Number.isFinite(v.y)).map(v => [v.x * scale, -v.y * scale]);
        if (pts.length < 2) continue;
        const closed = e.closed || (pts.length >= 4 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.05);

        if (ROOM_LAYER_RE.test(layer) && closed && pts.length >= 3) {
          const area = polygonArea(pts);
          if (area >= 1.5) rawRoomPolys.push({ pts, layer, area });
          continue;
        }
        if (DOOR_LAYER_RE.test(layer) || WINDOW_LAYER_RE.test(layer)) {
          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          pts.forEach(([x, y]) => { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; });
          const w = Math.max(maxX - minX, maxY - minY);
          if (w >= 0.45 && w <= 4.5) {
            const isDoor = DOOR_LAYER_RE.test(layer);
            openingCandidates.push({
              type: isDoor ? 'door' : (w >= 2.1 ? 'bay' : 'window'),
              cx: (minX + maxX) * 0.5,
              cy: (minY + maxY) * 0.5,
              w: r2(w),
              h: isDoor ? 2.10 : (w >= 2.1 ? 2.15 : 1.25)
            });
          }
          continue;
        }

        if (!hasExplicitWallLayer || WALL_LAYER_RE.test(layer) || layer === '0') {
          const count = closed ? pts.length : pts.length - 1;
          for (let k = 0; k < count; k += 1) {
            const a = pts[k], b = pts[(k + 1) % pts.length];
            const s = { x1: a[0], y1: a[1], x2: b[0], y2: b[1], layer };
            if (segLength(s) >= 0.15) rawWallSegments.push(s);
          }
        }
      }
    }

    if (!rawWallSegments.length) {
      throw new Error('Aucun mur exploitable détecté dans le fichier DXF (vérifiez que les murs sont en LINE ou LWPOLYLINE).');
    }

    // Recentrage à l'origine (0, 0)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const s of rawWallSegments) {
      minX = Math.min(minX, s.x1, s.x2);
      maxX = Math.max(maxX, s.x1, s.x2);
      minY = Math.min(minY, s.y1, s.y2);
      maxY = Math.max(maxY, s.y1, s.y2);
    }

    const shiftedSegs = rawWallSegments.map(s => ({
      ...s,
      x1: s.x1 - minX, y1: s.y1 - minY,
      x2: s.x2 - minX, y2: s.y2 - minY
    }));

    const wallSegments = options.collapseDoubleLines === false
      ? shiftedSegs.map(s => ({ ...s, thick: PARTITION_LAYER_RE.test(s.layer) ? 0.15 : 0.25, collapsed: false }))
      : collapseParallelWalls(shiftedSegs);

    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const epsBorder = Math.max(0.35, Math.min(spanX, spanY) * 0.04);

    const walls = wallSegments.map((s, idx) => {
      const mx = (s.x1 + s.x2) * 0.5;
      const my = (s.y1 + s.y2) * 0.5;
      const onPerimeter = mx <= epsBorder || mx >= spanX - epsBorder || my <= epsBorder || my >= spanY - epsBorder;
      const isExt = !PARTITION_LAYER_RE.test(s.layer) && (onPerimeter || s.thick >= 0.20);
      return {
        id: `dxf-w-${idx + 1}`,
        from: [r2(s.x1), r2(s.y1)],
        to: [r2(s.x2), r2(s.y2)],
        type: isExt ? 'ext' : 'int',
        thick: isExt ? 0.25 : 0.15,
        level,
        openings: []
      };
    });

    // Raccrochage des ouvertures détectées sur le mur le plus proche
    let openingsCount = 0;
    for (const op of openingCandidates) {
      const ox = op.cx - minX;
      const oy = op.cy - minY;
      let bestWall = null;
      let bestProj = null;
      for (const w of walls) {
        const proj = pointToSegProjection(ox, oy, w.from[0], w.from[1], w.to[0], w.to[1]);
        if (proj.len >= op.w + 0.15 && proj.dist < 0.45 && (!bestProj || proj.dist < bestProj.dist)) {
          bestProj = proj;
          bestWall = w;
        }
      }
      if (bestWall && bestProj) {
        const duplicate = bestWall.openings.some(ex => Math.abs(ex.t - bestProj.t) * bestProj.len < 0.45);
        if (!duplicate) {
          bestWall.openings.push({
            type: op.type,
            t: r2(bestProj.t),
            w: op.w,
            h: op.h
          });
          openingsCount += 1;
        }
      }
    }

    // Pièces depuis polygones fermés + étiquettes TEXT/MTEXT
    const shiftedTexts = rawTexts.map(t => ({ ...t, x: t.x - minX, y: t.y - minY }));
    const usedTextIdx = new Set();
    const rooms = [];

    rawRoomPolys.forEach((rp, idx) => {
      const pts = rp.pts.map(([x, y]) => [r2(x - minX), r2(y - minY)]);
      let label = `Pièce ${idx + 1}`;
      for (let ti = 0; ti < shiftedTexts.length; ti += 1) {
        if (usedTextIdx.has(ti)) continue;
        if (pointInPoly(shiftedTexts[ti].x, shiftedTexts[ti].y, pts)) {
          label = shiftedTexts[ti].text;
          usedTextIdx.add(ti);
          break;
        }
      }
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const bounds = { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...ys), zMax: Math.max(...ys) };
      rooms.push({
        id: `dxf-r-${idx + 1}`,
        name: label,
        level,
        habitable: !NON_HABITABLE_RE.test(label),
        poly: pts,
        bounds,
        area: r2(polygonArea(pts))
      });
    });

    // Si aucun polygone pièce dans le DXF mais des libellés TEXT dans l'emprise du plan :
    // créer un repère de pièce par libellé (ajustable avec « Pièce auto » dans l'éditeur).
    if (!rooms.length && shiftedTexts.length) {
      const insideTexts = shiftedTexts.filter(t => t.x >= -0.5 && t.x <= spanX + 0.5 && t.y >= -0.5 && t.y <= spanY + 0.5);
      insideTexts.slice(0, 24).forEach((t, idx) => {
        const half = 1.6;
        const xMin = r2(Math.max(0, t.x - half));
        const xMax = r2(Math.min(spanX, t.x + half));
        const zMin = r2(Math.max(0, t.y - half));
        const zMax = r2(Math.min(spanY, t.y + half));
        if (xMax - xMin >= 1 && zMax - zMin >= 1) {
          rooms.push({
            id: `dxf-r-${idx + 1}`,
            name: t.text,
            level,
            habitable: !NON_HABITABLE_RE.test(t.text),
            bounds: { xMin, xMax, zMin, zMax },
            area: r2((xMax - xMin) * (zMax - zMin))
          });
        }
      });
      if (rooms.length) {
        warnings.push('Pièces créées à partir des textes DXF : utilisez l’outil « Pièce auto (W) » pour épouser exactement les murs.');
      }
    }

    const collapsedCount = wallSegments.filter(s => s.collapsed).length;
    return {
      walls,
      rooms,
      openingsCount,
      unit,
      scaleToMeters: scale,
      layers: [...layersSet],
      stats: {
        entitiesRead: entities.length,
        rawWallSegments: rawWallSegments.length,
        collapsedDoubleWalls: collapsedCount,
        wallsCreated: walls.length,
        openingsSnapped: openingsCount,
        roomsDetected: rooms.length,
        widthM: r2(spanX),
        depthM: r2(spanY)
      },
      warnings
    };
  }

  return {
    parseDXF,
    parsePairs,
    collapseParallelWalls,
    INSUNITS_TO_METERS
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = DxfImport;
}
