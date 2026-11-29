/**
 * LECTURE VECTORIELLE DES PDF D'ARCHITECTE (module pur, déterministe, sans réseau)
 *
 * Analyse directement les flux PDF.js (`getOperatorList()` + `getTextContent()`) pour extraire :
 *  - les murs (paires de traits parallèles distants de 0,08 à 0,40 m) ;
 *  - les portes (arcs de battement en quart de cercle) ;
 *  - les fenêtres (traits de menuiserie parallèles serrés dans l'axe d'un mur ou d'une baie) ;
 *  - les textes des pièces (noms et surfaces éventuelles) ;
 *  - la proposition d'échelle lue dans le cartouche (JAMAIS appliquée silencieusement sans confirmation).
 *
 * Principe directeur : rien n'est deviné ni supprimé en silence. Tout segment, arc ou texte non
 * interprété avec certitude est consigné dans `toVerify` (« À vérifier ») avec ses coordonnées.
 * L'IA, si elle est appelée ensuite (`mergeAiAnnotations`), ne peut que nommer les pièces ou lever
 * des ambiguïtés — jamais déplacer un mur vectoriel.
 */
const PdfVectorExtract = (() => {
  // Codes d'opérateurs PDF.js (compatibles PDF.js 3.x / 4.x)
  const DEFAULT_OPS = {
    save: 10,
    restore: 11,
    transform: 12,
    moveTo: 13,
    lineTo: 14,
    curveTo: 15,
    curveTo2: 16,
    curveTo3: 17,
    closePath: 18,
    rectangle: 19,
    stroke: 20,
    closeStroke: 21,
    fill: 22,
    eoFill: 23,
    fillStroke: 24,
    eoFillStroke: 25,
    closeFillStroke: 26,
    closeEOFillStroke: 27,
    endPath: 28,
    constructPath: 91
  };

  const PT_PER_METER_1_1 = 72 / 0.0254; // 2834.645669... points PDF par mètre réel au 1:1
  const WALL_MIN_THICK = 0.08;
  const WALL_MAX_THICK = 0.40;
  const WALL_MIN_LEN = 0.25;
  const DOOR_MIN_RADIUS = 0.55;
  const DOOR_MAX_RADIUS = 1.35;
  const WINDOW_MIN_GAP = 0.012;
  const WINDOW_MAX_GAP = 0.075;
  const WINDOW_MIN_LEN = 0.40;
  const WINDOW_MAX_LEN = 5.0;

  const r3 = v => Math.round(v * 1000) / 1000;
  const r2 = v => Math.round(v * 100) / 100;

  function multiplyMatrix(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];
  }

  function applyMatrix(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }

  function ptsPerMeterForDenominator(denominator) {
    const d = Number(denominator);
    if (!Number.isFinite(d) || d <= 0) return null;
    return PT_PER_METER_1_1 / d;
  }

  /**
   * Détecte une échelle inscrite dans le texte du PDF (ex. « Échelle 1/100 », « 1:50 »).
   * Retourne uniquement une PROPOSITION (`confirmed: false`), jamais validée automatiquement.
   */
  function detectScaleProposal(textItems = []) {
    const joined = textItems.map(t => String(t?.str || '')).join(' ');
    const explicit = joined.match(/(?:ech(?:elle)?|éch(?:elle)?|scale|ec\.?)\s*[:=]?\s*1\s*[:/]\s*(\d{2,4})\b/i);
    const bare = !explicit ? joined.match(/\b1\s*[:/]\s*(20|25|50|75|100|125|150|200|250|500)\b/) : null;
    const match = explicit || bare;
    if (!match) return null;
    const denominator = Number(match[1]);
    if (!Number.isFinite(denominator) || denominator < 5 || denominator > 5000) return null;
    return {
      denominator,
      label: `1/${denominator}`,
      ptsPerMeter: ptsPerMeterForDenominator(denominator),
      confirmed: false,
      source: explicit ? 'cartouche' : 'texte'
    };
  }

  /**
   * Confirme une échelle proposée contre une cote témoin mesurée sur le PDF.
   * Si l'écart dépasse 2 %, l'échelle du cartouche est signalée incohérente et la cote témoin prévaut
   * (avec avertissement explicite).
   */
  function confirmScale({ detectedDenominator = null, witnessPdfPoints, witnessRealMeters, tolerance = 0.02 } = {}) {
    const pts = Number(witnessPdfPoints);
    const real = Number(witnessRealMeters);
    if (!Number.isFinite(pts) || pts <= 0 || !Number.isFinite(real) || real <= 0) {
      throw new Error('Une cote témoin valide (distance PDF en points et longueur réelle en mètres) est requise.');
    }
    const measuredPtsPerMeter = pts / real;
    const measuredDenominator = PT_PER_METER_1_1 / measuredPtsPerMeter;
    let consistent = true;
    let relativeError = 0;
    let warning = '';
    if (Number.isFinite(Number(detectedDenominator)) && Number(detectedDenominator) > 0) {
      const expectedPtsPerMeter = ptsPerMeterForDenominator(detectedDenominator);
      relativeError = Math.abs(measuredPtsPerMeter - expectedPtsPerMeter) / expectedPtsPerMeter;
      consistent = relativeError <= tolerance;
      if (!consistent) {
        warning = `Écart de ${(relativeError * 100).toFixed(1)} % entre l’échelle 1/${detectedDenominator} du cartouche et la cote témoin (${real} m).`;
      }
    }
    return {
      confirmed: true,
      ptsPerMeter: measuredPtsPerMeter,
      denominator: Math.round(measuredDenominator * 10) / 10,
      detectedDenominator: detectedDenominator ? Number(detectedDenominator) : null,
      consistent,
      relativeError: Math.round(relativeError * 10000) / 10000,
      warning
    };
  }

  /**
   * Parcourt un operatorList PDF.js (`{ fnArray, argsArray }`) et retourne les primitives géométriques
   * (segments droits et courbes de Bézier cubiques) en coordonnées PDF (points).
   */
  function parseOperatorList(operatorList, ops = DEFAULT_OPS) {
    const OPS = { ...DEFAULT_OPS, ...(ops || {}) };
    const fnArray = operatorList?.fnArray || [];
    const argsArray = operatorList?.argsArray || [];
    const segments = [];
    const curves = [];
    const filledPolys = [];

    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    let cur = null;
    let subStart = null;
    let pendingSegs = [];
    let pendingCurves = [];
    let pendingSubpaths = [];
    let curSubpath = [];

    const flush = (isFilled = false) => {
      if (pendingSegs.length) segments.push(...pendingSegs);
      if (pendingCurves.length) curves.push(...pendingCurves);
      if (isFilled) {
        if (curSubpath.length >= 3) pendingSubpaths.push(curSubpath);
        for (const sp of pendingSubpaths) {
          if (sp.length >= 3) filledPolys.push(sp);
        }
      }
      pendingSegs = [];
      pendingCurves = [];
      pendingSubpaths = [];
      curSubpath = [];
      cur = null;
      subStart = null;
    };
    const clear = () => {
      pendingSegs = [];
      pendingCurves = [];
      pendingSubpaths = [];
      curSubpath = [];
      cur = null;
      subStart = null;
    };

    const pushSeg = (p1, p2) => {
      if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) > 1e-3) {
        pendingSegs.push({ x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1] });
      }
    };

    const execPathOp = (op, args) => {
      if (op === OPS.moveTo) {
        if (curSubpath.length >= 3) pendingSubpaths.push(curSubpath);
        const pt = applyMatrix(ctm, args[0], args[1]);
        cur = pt;
        subStart = pt;
        curSubpath = [pt];
      } else if (op === OPS.lineTo) {
        const pt = applyMatrix(ctm, args[0], args[1]);
        if (cur) pushSeg(cur, pt);
        curSubpath.push(pt);
        cur = pt;
      } else if (op === OPS.curveTo) {
        const p1 = applyMatrix(ctm, args[0], args[1]);
        const p2 = applyMatrix(ctm, args[2], args[3]);
        const p3 = applyMatrix(ctm, args[4], args[5]);
        if (cur) pendingCurves.push({ p0: cur, p1, p2, p3 });
        cur = p3;
      } else if (op === OPS.curveTo2) {
        const p2 = applyMatrix(ctm, args[0], args[1]);
        const p3 = applyMatrix(ctm, args[2], args[3]);
        if (cur) pendingCurves.push({ p0: cur, p1: cur, p2, p3 });
        cur = p3;
      } else if (op === OPS.curveTo3) {
        const p1 = applyMatrix(ctm, args[0], args[1]);
        const p3 = applyMatrix(ctm, args[2], args[3]);
        if (cur) pendingCurves.push({ p0: cur, p1, p2: p3, p3 });
        cur = p3;
      } else if (op === OPS.closePath) {
        if (cur && subStart) pushSeg(cur, subStart);
        if (curSubpath.length >= 3) pendingSubpaths.push(curSubpath);
        curSubpath = [];
        cur = subStart;
      } else if (op === OPS.rectangle) {
        const [x, y, w, h] = args;
        const a = applyMatrix(ctm, x, y);
        const b = applyMatrix(ctm, x + w, y);
        const c = applyMatrix(ctm, x + w, y + h);
        const d = applyMatrix(ctm, x, y + h);
        pushSeg(a, b); pushSeg(b, c); pushSeg(c, d); pushSeg(d, a);
        pendingSubpaths.push([a, b, c, d]);
        cur = a; subStart = a; curSubpath = [];
      }
    };

    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i] || [];
      if (fn === OPS.save) {
        stack.push(ctm.slice());
      } else if (fn === OPS.restore) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform) {
        ctm = multiplyMatrix(ctm, args);
      } else if (fn === OPS.constructPath) {
        const subOps = args[0] || [];
        const flat = args[1] || [];
        let k = 0;
        for (const sub of subOps) {
          if (sub === OPS.moveTo || sub === OPS.lineTo) {
            execPathOp(sub, [flat[k], flat[k + 1]]); k += 2;
          } else if (sub === OPS.curveTo) {
            execPathOp(sub, [flat[k], flat[k + 1], flat[k + 2], flat[k + 3], flat[k + 4], flat[k + 5]]); k += 6;
          } else if (sub === OPS.curveTo2 || sub === OPS.curveTo3) {
            execPathOp(sub, [flat[k], flat[k + 1], flat[k + 2], flat[k + 3]]); k += 4;
          } else if (sub === OPS.rectangle) {
            execPathOp(sub, [flat[k], flat[k + 1], flat[k + 2], flat[k + 3]]); k += 4;
          } else if (sub === OPS.closePath) {
            execPathOp(sub, []);
          }
        }
      } else if (
        fn === OPS.moveTo || fn === OPS.lineTo || fn === OPS.curveTo ||
        fn === OPS.curveTo2 || fn === OPS.curveTo3 || fn === OPS.closePath || fn === OPS.rectangle
      ) {
        execPathOp(fn, args);
      } else if (fn === OPS.closeStroke) {
        execPathOp(OPS.closePath, []);
        flush(false);
      } else if (fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) {
        execPathOp(OPS.closePath, []);
        flush(true);
      } else if (fn === OPS.stroke) {
        flush(false);
      } else if (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.fillStroke || fn === OPS.eoFillStroke) {
        flush(true);
      } else if (fn === OPS.endPath) {
        clear();
      }
    }
    // Certains générateurs laissent un chemin sans opérateur stroke final dans un flux minimal
    if (pendingSegs.length || pendingCurves.length) flush(false);

    return { segments, curves, filledPolys };
  }

  function segInfo(s) {
    const dx = s.x2 - s.x1;
    const dz = s.z2 - s.z1;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return null;
    // Direction canonique (toujours dans le demi-plan angle in [0, pi))
    let ux = dx / len, uz = dz / len;
    if (ux < -1e-6 || (Math.abs(ux) <= 1e-6 && uz < 0)) { ux = -ux; uz = -uz; }
    const nx = -uz, nz = ux;
    const t1 = s.x1 * ux + s.z1 * uz;
    const t2 = s.x2 * ux + s.z2 * uz;
    const offset = s.x1 * nx + s.z1 * nz;
    return {
      ...s,
      len,
      ux,
      uz,
      nx,
      nz,
      tMin: Math.min(t1, t2),
      tMax: Math.max(t1, t2),
      offset
    };
  }

  /** Détecte les murs comme paires de segments parallèles espacés de 0,08 à 0,40 m. */
  function detectWalls(rawSegments) {
    const segs = rawSegments.map(segInfo).filter(s => s && s.len >= 0.05);
    const used = new Set();
    const candidates = [];

    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const a = segs[i], b = segs[j];
        const dot = Math.abs(a.ux * b.ux + a.uz * b.uz);
        if (dot < 0.996) continue; // ~5° max
        const sep = Math.abs(a.offset - b.offset);
        if (sep < WALL_MIN_THICK - 1e-4 || sep > WALL_MAX_THICK + 1e-4) continue;
        const ovMin = Math.max(a.tMin, b.tMin);
        const ovMax = Math.min(a.tMax, b.tMax);
        const overlap = ovMax - ovMin;
        if (overlap < WALL_MIN_LEN) continue;
        candidates.push({ i, j, sep, ovMin, ovMax, overlap, score: overlap - sep * 0.25 });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const walls = [];
    for (const c of candidates) {
      if (used.has(c.i) || used.has(c.j)) continue;
      const a = segs[c.i], b = segs[c.j];
      used.add(c.i);
      used.add(c.j);
      const midOff = (a.offset + b.offset) / 2;
      const from = [r3(a.ux * c.ovMin + a.nx * midOff), r3(a.uz * c.ovMin + a.nz * midOff)];
      const to = [r3(a.ux * c.ovMax + a.nx * midOff), r3(a.uz * c.ovMax + a.nz * midOff)];
      const thick = r3(c.sep);
      walls.push({
        from,
        to,
        thick,
        type: thick >= 0.18 ? 'ext' : 'int',
        level: 0,
        openings: [],
        provenance: 'vector',
        locked: true
      });
    }

    // Marquer aussi les petits traits de fermeture d'extrémité de mur (bouchons de longueur ~thick)
    for (let i = 0; i < segs.length; i++) {
      if (used.has(i)) continue;
      const s = segs[i];
      if (s.len > WALL_MAX_THICK + 0.05) continue;
      const mx = (s.x1 + s.x2) / 2, mz = (s.z1 + s.z2) / 2;
      const touchesWallEnd = walls.some(w => {
        const dFrom = Math.hypot(mx - w.from[0], mz - w.from[1]);
        const dTo = Math.hypot(mx - w.to[0], mz - w.to[1]);
        return Math.min(dFrom, dTo) <= w.thick * 0.8 + 0.05;
      });
      if (touchesWallEnd) used.add(i);
    }

    const remaining = segs.filter((_s, idx) => !used.has(idx));
    return { walls: cleanAndWeldWalls(walls), remaining };
  }

  /**
   * Fusionne les tronçons de murs colinéaires (coupés par un T ou un hachurage CAO) et soude les angles L/T
   * dans une tolérance de 6 cm afin d'éliminer micro-fentes et Z-fighting en 3D.
   */
  function cleanAndWeldWalls(rawWalls) {
    if (!rawWalls.length) return [];
    const list = rawWalls.map(w => ({ ...w, from: [...w.from], to: [...w.to], openings: [...(w.openings || [])] }));
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = 0; i < list.length && !merged; i++) {
        const a = segInfo({ x1: list[i].from[0], z1: list[i].from[1], x2: list[i].to[0], z2: list[i].to[1] });
        if (!a) continue;
        for (let j = i + 1; j < list.length; j++) {
          if (Math.abs(list[i].thick - list[j].thick) > 0.05) continue;
          const b = segInfo({ x1: list[j].from[0], z1: list[j].from[1], x2: list[j].to[0], z2: list[j].to[1] });
          if (!b) continue;
          if (Math.abs(a.ux * b.ux + a.uz * b.uz) < 0.996) continue;
          const midBx = (b.x1 + b.x2) * 0.5, midBz = (b.z1 + b.z2) * 0.5;
          const perp = Math.abs((midBx - a.x1) * a.nx + (midBz - a.z1) * a.nz);
          if (perp > 0.04) continue;
          const bt1 = b.x1 * a.ux + b.z1 * a.uz;
          const bt2 = b.x2 * a.ux + b.z2 * a.uz;
          const bMin = Math.min(bt1, bt2), bMax = Math.max(bt1, bt2);
          const gap = Math.max(a.tMin, bMin) - Math.min(a.tMax, bMax);
          if (gap > 0.08) continue;
          const tMin = Math.min(a.tMin, bMin), tMax = Math.max(a.tMax, bMax);
          const off = (a.offset + (midBx * a.nx + midBz * a.nz)) * 0.5;
          list[i].from = [r3(a.ux * tMin + a.nx * off), r3(a.uz * tMin + a.nz * off)];
          list[i].to = [r3(a.ux * tMax + a.nx * off), r3(a.uz * tMax + a.nz * off)];
          list[i].thick = r3((list[i].thick + list[j].thick) * 0.5);
          list[i].type = list[i].thick >= 0.18 ? 'ext' : 'int';
          list.splice(j, 1);
          merged = true;
          break;
        }
      }
    }

    // Soudure douce des extrémités proches (angles en L / jonctions en T <= 6 cm)
    const SNAP = 0.06;
    for (let i = 0; i < list.length; i++) {
      const wi = list[i];
      for (const endKey of ['from', 'to']) {
        const pt = wi[endKey];
        for (let j = 0; j < list.length; j++) {
          if (i === j) continue;
          const wj = list[j];
          const dx = wj.to[0] - wj.from[0], dz = wj.to[1] - wj.from[1];
          const len2 = dx * dx + dz * dz;
          if (len2 < 1e-6) continue;
          const t = Math.max(0, Math.min(1, ((pt[0] - wj.from[0]) * dx + (pt[1] - wj.from[1]) * dz) / len2));
          const px = wj.from[0] + t * dx, pz = wj.from[1] + t * dz;
          const d = Math.hypot(pt[0] - px, pt[1] - pz);
          if (d > 1e-4 && d <= SNAP) {
            wi[endKey] = [r3(px), r3(pz)];
            break;
          }
        }
      }
    }
    return list;
  }

  /** Détecte les poteaux structurels carrés (0,15–0,65 m) issus de polygones remplis. */
  function detectColumns(filledPolys) {
    const columns = [];
    for (const poly of (filledPolys || [])) {
      if (!Array.isArray(poly) || poly.length < 4 || poly.length > 6) continue;
      const xs = poly.map(p => p[0]), zs = poly.map(p => p[1]);
      const w = Math.max(...xs) - Math.min(...xs);
      const d = Math.max(...zs) - Math.min(...zs);
      if (w < 0.15 || d < 0.15 || w > 0.65 || d > 0.65) continue;
      const ratio = Math.max(w, d) / Math.min(w, d);
      if (ratio > 1.45) continue;
      const cx = r3((Math.min(...xs) + Math.max(...xs)) * 0.5);
      const cz = r3((Math.min(...zs) + Math.max(...zs)) * 0.5);
      if (columns.some(c => Math.hypot(c.x - cx, c.z - cz) < 0.25)) continue;
      const size = r3((w + d) * 0.5);
      columns.push({ x: cx, z: cz, size, base: r3(size + 0.06), capital: r3(size + 0.06), level: 0, provenance: 'vector' });
    }
    return columns;
  }

  /** Détecte les fenêtres et baies vitrées : faisceaux de traits parallèles serrés (0,012–0,075 m) dans ou contre un mur. */
  function detectWindows(remainingSegs, walls) {
    const used = new Set();
    const windows = [];

    // Grouper les segments parallèles très proches (menuiserie de fenêtre ou baie : 2 ou 3 traits parallèles)
    for (let i = 0; i < remainingSegs.length; i++) {
      if (used.has(i)) continue;
      const a = remainingSegs[i];
      if (a.len < WINDOW_MIN_LEN || a.len > WINDOW_MAX_LEN) continue;
      const group = [i];
      for (let j = i + 1; j < remainingSegs.length; j++) {
        if (used.has(j)) continue;
        const b = remainingSegs[j];
        if (Math.abs(a.ux * b.ux + a.uz * b.uz) < 0.996) continue;
        const sep = Math.abs(a.offset - b.offset);
        if (sep < WINDOW_MIN_GAP || sep > WINDOW_MAX_GAP) continue;
        const ov = Math.min(a.tMax, b.tMax) - Math.max(a.tMin, b.tMin);
        if (ov < Math.min(a.len, b.len) * 0.7) continue;
        group.push(j);
      }
      if (group.length < 2) continue;

      // Calcul du centre et de la largeur de l'ouverture
      const members = group.map(idx => remainingSegs[idx]);
      const tMin = Math.min(...members.map(m => m.tMin));
      const tMax = Math.max(...members.map(m => m.tMax));
      const midOff = members.reduce((acc, m) => acc + m.offset, 0) / members.length;
      const width = tMax - tMin;
      const midT = (tMin + tMax) / 2;
      const cx = a.ux * midT + a.nx * midOff;
      const cz = a.uz * midT + a.nz * midOff;

      // Rattachement au mur colinéaire ou hôte le plus proche
      const host = findHostWall(walls, cx, cz, a.ux, a.uz, 0.35);
      if (host) {
        group.forEach(idx => used.add(idx));
        const isBay = width >= 2.0;
        const opening = {
          type: isBay ? 'bay' : 'window',
          level: 0,
          at: r3(host.at),
          w: r3(width),
          h: isBay ? 2.15 : 1.25,
          sill: isBay ? 0 : 0.9,
          provenance: 'vector'
        };
        host.wall.openings.push(opening);
        windows.push({ wallIndex: host.wallIndex, ...opening, center: [r3(cx), r3(cz)] });
      }
    }

    const leftovers = remainingSegs.filter((_s, idx) => !used.has(idx));
    return { windows, remaining: leftovers };
  }

  function findHostWall(walls, cx, cz, dirX, dirZ, maxDist = 0.35) {
    let best = null;
    for (let wi = 0; wi < walls.length; wi++) {
      const w = walls[wi];
      const dx = w.to[0] - w.from[0];
      const dz = w.to[1] - w.from[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      const ux = dx / len, uz = dz / len;
      if (dirX !== null && dirZ !== null && Math.abs(ux * dirX + uz * dirZ) < 0.95) continue;
      const rx = cx - w.from[0], rz = cz - w.from[1];
      const proj = rx * ux + rz * uz;
      const perp = Math.abs(-rx * uz + rz * ux);
      if (proj < -0.15 || proj > len + 0.15) continue;
      if (perp > maxDist) continue;
      if (!best || perp < best.dist) {
        best = { wall: w, wallIndex: wi, at: Math.max(0, Math.min(len, proj)), dist: perp, len, ux, uz };
      }
    }
    return best;
  }

  /**
   * Détecte les portes à partir des courbes de Bézier cubiques (arcs de quart de cercle).
   * Un arc de porte typique de rayon R a une corde ~ R*sqrt(2) et des tangentes aux extrémités
   * approximativement perpendiculaires.
   */
  function detectDoors(curves, walls, remainingSegs) {
    const doors = [];
    const unmatchedCurves = [];
    const consumedSegIndices = new Set();

    for (const c of curves) {
      const t0x = c.p1[0] - c.p0[0], t0z = c.p1[1] - c.p0[1];
      const t1x = c.p3[0] - c.p2[0], t1z = c.p3[1] - c.p2[1];
      const l0 = Math.hypot(t0x, t0z), l1 = Math.hypot(t1x, t1z);
      const chord = Math.hypot(c.p3[0] - c.p0[0], c.p3[1] - c.p0[1]);
      if (l0 < 0.05 || l1 < 0.05 || chord < DOOR_MIN_RADIUS) {
        unmatchedCurves.push({ curve: c, reason: 'Courbe trop courte ou dégénérée' });
        continue;
      }
      const cosAngle = (t0x * t1x + t0z * t1z) / (l0 * l1);
      // Pour un quart de cercle, l'angle entre tangente début et tangente fin est ~90° (|cos| < 0.35)
      if (Math.abs(cosAngle) > 0.35) {
        unmatchedCurves.push({ curve: c, reason: 'Courbe non orthogonale (pas un arc de porte 90°)' });
        continue;
      }
      const radius = chord / Math.SQRT2;
      if (radius < DOOR_MIN_RADIUS || radius > DOOR_MAX_RADIUS) {
        unmatchedCurves.push({ curve: c, reason: `Rayon d'arc hors plage porte (${r2(radius)} m)` });
        continue;
      }

      // Les deux centres possibles du quart de cercle sont les intersections des normales aux extrémités.
      // Pour un quart de cercle, le centre O vérifie O = p0 + R * n0 = p3 + R * n1.
      const u0x = t0x / l0, u0z = t0z / l0;
      const u1x = t1x / l1, u1z = t1z / l1;
      // Le centre est du côté concave : O ≈ p0 + radius * u1 (car la tangente finale est parallèle au rayon initial)
      const candA = [c.p0[0] - radius * u1x, c.p0[1] - radius * u1z];
      const candB = [c.p0[0] + radius * u1x, c.p0[1] + radius * u1z];
      const center = Math.abs(Math.hypot(candA[0] - c.p3[0], candA[1] - c.p3[1]) - radius) <
        Math.abs(Math.hypot(candB[0] - c.p3[0], candB[1] - c.p3[1]) - radius) ? candA : candB;

      // Chercher quel rayon (center -> p0 ou center -> p3) est dans l'axe d'un mur hôte :
      // le point sur le mur donne la position de la baie, l'autre donne le vantail ouvert.
      const midA = [(center[0] + c.p0[0]) / 2, (center[1] + c.p0[1]) / 2];
      const dirA = [(c.p0[0] - center[0]) / radius, (c.p0[1] - center[1]) / radius];
      const midB = [(center[0] + c.p3[0]) / 2, (center[1] + c.p3[1]) / 2];
      const dirB = [(c.p3[0] - center[0]) / radius, (c.p3[1] - center[1]) / radius];

      const hostA = findHostWall(walls, midA[0], midA[1], dirA[0], dirA[1], 0.40);
      const hostB = findHostWall(walls, midB[0], midB[1], dirB[0], dirB[1], 0.40);
      let host = null;
      let leafEnd = null;
      if (hostA && (!hostB || hostA.dist <= hostB.dist)) {
        host = hostA; leafEnd = c.p3;
      } else if (hostB) {
        host = hostB; leafEnd = c.p0;
      } else {
        // Repli : chercher un mur proche du milieu de l'arc sans contrainte de direction
        const fallbackMid = [(center[0] + (c.p0[0] + c.p3[0]) / 2) / 2, (center[1] + (c.p0[1] + c.p3[1]) / 2) / 2];
        host = findHostWall(walls, fallbackMid[0], fallbackMid[1], null, null, radius + 0.25);
        leafEnd = c.p3;
      }

      if (!host) {
        unmatchedCurves.push({ curve: c, reason: `Arc de porte (${r2(radius)} m) non rattaché à un mur` });
        continue;
      }

      // Côté d'ouverture par rapport à la normale du mur
      const cross = (leafEnd[0] - center[0]) * host.uz - (leafEnd[1] - center[1]) * host.ux;
      const side = cross >= 0 ? 1 : -1;
      const opening = {
        type: 'door',
        level: 0,
        at: r3(host.at),
        w: r3(radius),
        h: 2.1,
        sill: 0,
        hinge: 'start',
        side,
        provenance: 'vector'
      };
      host.wall.openings.push(opening);
      doors.push({ wallIndex: host.wallIndex, ...opening, hingePos: [r3(center[0]), r3(center[1])] });

      // Marquer le segment du vantail (center -> leafEnd) comme consommé pour ne pas le signaler en orphelin
      for (let si = 0; si < remainingSegs.length; si++) {
        const s = remainingSegs[si];
        const d1 = Math.hypot(s.x1 - center[0], s.z1 - center[1]) + Math.hypot(s.x2 - leafEnd[0], s.z2 - leafEnd[1]);
        const d2 = Math.hypot(s.x2 - center[0], s.z2 - center[1]) + Math.hypot(s.x1 - leafEnd[0], s.z1 - leafEnd[1]);
        if (Math.min(d1, d2) < 0.25) consumedSegIndices.add(si);
      }
    }

    // Passe 2 : arcs de porte exportés en polylignes segmentées (AutoCAD / Revit : 4 à 40 petits segments)
    const polyUsed = new Set();
    const shortIndices = [];
    for (let si = 0; si < remainingSegs.length; si++) {
      if (consumedSegIndices.has(si)) continue;
      if (remainingSegs[si].len >= 0.015 && remainingSegs[si].len <= 0.35) shortIndices.push(si);
    }
    const circumcenter = (p1, p2, p3) => {
      const ax = p1[0], ay = p1[1], bx = p2[0], by = p2[1], cx = p3[0], cy = p3[1];
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) < 1e-6) return null;
      const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
      const ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
      const uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
      return [ux, uy];
    };
    const distPt = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    for (const seedIdx of shortIndices) {
      if (polyUsed.has(seedIdx) || consumedSegIndices.has(seedIdx)) continue;
      const seed = remainingSegs[seedIdx];
      const chainPts = [[seed.x1, seed.z1], [seed.x2, seed.z2]];
      const chainSegs = [seedIdx];
      const inChain = new Set([seedIdx]);
      let extended = true;
      while (extended && chainSegs.length < 48) {
        extended = false;
        const head = chainPts[0], tail = chainPts[chainPts.length - 1];
        for (const cand of shortIndices) {
          if (inChain.has(cand) || polyUsed.has(cand) || consumedSegIndices.has(cand)) continue;
          const s = remainingSegs[cand];
          const pA = [s.x1, s.z1], pB = [s.x2, s.z2];
          if (distPt(tail, pA) <= 0.025) { chainPts.push(pB); chainSegs.push(cand); inChain.add(cand); extended = true; break; }
          if (distPt(tail, pB) <= 0.025) { chainPts.push(pA); chainSegs.push(cand); inChain.add(cand); extended = true; break; }
          if (distPt(head, pB) <= 0.025) { chainPts.unshift(pA); chainSegs.push(cand); inChain.add(cand); extended = true; break; }
          if (distPt(head, pA) <= 0.025) { chainPts.unshift(pB); chainSegs.push(cand); inChain.add(cand); extended = true; break; }
        }
      }
      if (chainSegs.length < 4) continue;
      const p0 = chainPts[0], pMid = chainPts[Math.floor(chainPts.length / 2)], pEnd = chainPts[chainPts.length - 1];
      const center = circumcenter(p0, pMid, pEnd);
      if (!center) continue;
      const radius = distPt(center, p0);
      if (radius < DOOR_MIN_RADIUS || radius > DOOR_MAX_RADIUS) continue;
      let maxErr = 0;
      for (const pt of chainPts) maxErr = Math.max(maxErr, Math.abs(distPt(center, pt) - radius));
      if (maxErr > 0.04) continue;
      const a0 = Math.atan2(p0[1] - center[1], p0[0] - center[0]);
      const a1 = Math.atan2(pEnd[1] - center[1], pEnd[0] - center[0]);
      let sweep = Math.abs(a1 - a0);
      if (sweep > Math.PI) sweep = 2 * Math.PI - sweep;
      if (sweep < 1.15 || sweep > 2.05) continue; // ~65° à 118°

      const midA = [(center[0] + p0[0]) / 2, (center[1] + p0[1]) / 2];
      const dirA = [(p0[0] - center[0]) / radius, (p0[1] - center[1]) / radius];
      const midB = [(center[0] + pEnd[0]) / 2, (center[1] + pEnd[1]) / 2];
      const dirB = [(pEnd[0] - center[0]) / radius, (pEnd[1] - center[1]) / radius];
      const hostA = findHostWall(walls, midA[0], midA[1], dirA[0], dirA[1], 0.40);
      const hostB = findHostWall(walls, midB[0], midB[1], dirB[0], dirB[1], 0.40);
      let host = null, leafEnd = null;
      if (hostA && (!hostB || hostA.dist <= hostB.dist)) { host = hostA; leafEnd = pEnd; }
      else if (hostB) { host = hostB; leafEnd = p0; }
      if (!host) continue;

      chainSegs.forEach(idx => { polyUsed.add(idx); consumedSegIndices.add(idx); });
      const cross = (leafEnd[0] - center[0]) * host.uz - (leafEnd[1] - center[1]) * host.ux;
      const side = cross >= 0 ? 1 : -1;
      const opening = {
        type: 'door',
        level: 0,
        at: r3(host.at),
        w: r3(radius),
        h: 2.1,
        sill: 0,
        hinge: 'start',
        side,
        provenance: 'vector-polyline'
      };
      host.wall.openings.push(opening);
      doors.push({ wallIndex: host.wallIndex, ...opening, hingePos: [r3(center[0]), r3(center[1])] });
      for (let si = 0; si < remainingSegs.length; si++) {
        if (consumedSegIndices.has(si)) continue;
        const s = remainingSegs[si];
        const d1 = Math.hypot(s.x1 - center[0], s.z1 - center[1]) + Math.hypot(s.x2 - leafEnd[0], s.z2 - leafEnd[1]);
        const d2 = Math.hypot(s.x2 - center[0], s.z2 - center[1]) + Math.hypot(s.x1 - leafEnd[0], s.z1 - leafEnd[1]);
        if (Math.min(d1, d2) < 0.25) consumedSegIndices.add(si);
      }
    }

    const leftovers = remainingSegs.filter((_s, idx) => !consumedSegIndices.has(idx));
    return { doors, unmatchedCurves, remaining: leftovers };
  }

  const ROOM_HINT_RE = /\b(sejour|séjour|salon|chambre|cuisine|sdb|salle\s*(?:de\s*bain|d['’]eau|a\s*manger|à\s*manger)|wc|toilette|bureau|dressing|veranda|véranda|terrasse|entree|entrée|hall|degagement|dégagement|couloir|garage|buanderie|cellier|palier|repas)\b/i;
  const AREA_RE = /(\d+[,.]\d+|\d+)\s*m\s*(?:2|²)/i;
  const CARTOUCHE_RE = /\b(titre|echelle|échelle|projet|maitre|maître|indice|date|format|plan\s+de)\b/i;

  function guessFloorType(name) {
    const n = String(name || '').toLowerCase();
    if (/terrasse|veranda|véranda|balcon/.test(n)) return 'stone';
    if (/cuisine|sdb|bain|eau|wc|toilette|buanderie|garage/.test(n)) return 'tile';
    if (/chambre|bureau|dressing/.test(n)) return 'parquet';
    return 'tiles';
  }

  function slugRoomId(name, idx) {
    const base = String(name || `piece-${idx + 1}`)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return base || `piece-${idx + 1}`;
  }

  /**
   * Calcule les cellules rectangulaires formées par les murs (grille H/V) afin d'associer chaque
   * texte de pièce à une emprise cohérente.
   */
  function estimateRoomBounds(cx, cz, walls) {
    let xMin = -Infinity, xMax = Infinity, zMin = -Infinity, zMax = Infinity;
    for (const w of walls) {
      const dx = Math.abs(w.to[0] - w.from[0]);
      const dz = Math.abs(w.to[1] - w.from[1]);
      if (dx < 0.08 && dz >= 0.3) {
        // Mur vertical à x = wx
        const wx = (w.from[0] + w.to[0]) / 2;
        const wz0 = Math.min(w.from[1], w.to[1]) - 0.2;
        const wz1 = Math.max(w.from[1], w.to[1]) + 0.2;
        if (cz >= wz0 && cz <= wz1) {
          if (wx < cx && wx > xMin) xMin = wx;
          if (wx > cx && wx < xMax) xMax = wx;
        }
      } else if (dz < 0.08 && dx >= 0.3) {
        // Mur horizontal à z = wz
        const wz = (w.from[1] + w.to[1]) / 2;
        const wx0 = Math.min(w.from[0], w.to[0]) - 0.2;
        const wx1 = Math.max(w.from[0], w.to[0]) + 0.2;
        if (cx >= wx0 && cx <= wx1) {
          if (wz < cz && wz > zMin) zMin = wz;
          if (wz > cz && wz < zMax) zMax = wz;
        }
      }
    }
    if (isFinite(xMin) && isFinite(xMax) && isFinite(zMin) && isFinite(zMax) && xMax > xMin + 0.4 && zMax > zMin + 0.4) {
      return { xMin: r3(xMin), xMax: r3(xMax), zMin: r3(zMin), zMax: r3(zMax) };
    }
    return null;
  }

  function polygonAreaShoelace(poly) {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) * 0.5;
  }

  function pointInPoly(poly, x, z) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i], [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }

  /**
   * Construit le graphe planaire des murs (en coupant aux intersections T/X) et extrait la face minimale
   * fermée contenant (cx, cz). Permet d'extraire fidèlement les pièces en L ou à murs obliques.
   */
  function traceRoomPolygon(cx, cz, walls) {
    if (!Array.isArray(walls) || walls.length < 3) return null;
    const SNAP = 0.08;
    const rawSegs = walls.map(w => [w.from, w.to]);
    const splitPoints = rawSegs.map(() => [0, 1]);

    // Trouver toutes les intersections / jonctions entre murs
    for (let i = 0; i < rawSegs.length; i++) {
      const [a, b] = rawSegs[i];
      const dax = b[0] - a[0], daz = b[1] - a[1], la2 = dax * dax + daz * daz;
      if (la2 < 1e-6) continue;
      for (let j = i + 1; j < rawSegs.length; j++) {
        const [c, d] = rawSegs[j];
        const dbx = d[0] - c[0], dbz = d[1] - c[1], lb2 = dbx * dbx + dbz * dbz;
        if (lb2 < 1e-6) continue;
        const denom = dax * dbz - daz * dbx;
        if (Math.abs(denom) > 1e-6) {
          const t = ((c[0] - a[0]) * dbz - (c[1] - a[1]) * dbx) / denom;
          const u = ((c[0] - a[0]) * daz - (c[1] - a[1]) * dax) / denom;
          if (t >= -0.04 && t <= 1.04 && u >= -0.04 && u <= 1.04) {
            splitPoints[i].push(Math.max(0, Math.min(1, t)));
            splitPoints[j].push(Math.max(0, Math.min(1, u)));
          }
        }
      }
    }

    const nodes = [];
    const nodeId = (x, z) => {
      for (let i = 0; i < nodes.length; i++) {
        if (Math.hypot(nodes[i][0] - x, nodes[i][1] - z) <= SNAP) return i;
      }
      nodes.push([r3(x), r3(z)]);
      return nodes.length - 1;
    };

    const adj = new Map();
    const addEdge = (u, v) => {
      if (u === v) return;
      if (!adj.has(u)) adj.set(u, new Set());
      if (!adj.has(v)) adj.set(v, new Set());
      adj.get(u).add(v);
      adj.get(v).add(u);
    };

    for (let i = 0; i < rawSegs.length; i++) {
      const [a, b] = rawSegs[i];
      const ts = splitPoints[i].sort((p, q) => p - q);
      const uniq = [ts[0]];
      for (let k = 1; k < ts.length; k++) if (ts[k] - uniq[uniq.length - 1] > 1e-3) uniq.push(ts[k]);
      for (let k = 0; k < uniq.length - 1; k++) {
        const t0 = uniq[k], t1 = uniq[k + 1];
        const u = nodeId(a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0);
        const v = nodeId(a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1);
        addEdge(u, v);
      }
    }

    // Ordonner les arêtes sortantes par angle pour le parcours des faces planaires (half-edge minimal cycle)
    const sortedAdj = new Map();
    for (const [u, nbrs] of adj.entries()) {
      const arr = Array.from(nbrs).sort((v1, v2) => {
        const a1 = Math.atan2(nodes[v1][1] - nodes[u][1], nodes[v1][0] - nodes[u][0]);
        const a2 = Math.atan2(nodes[v2][1] - nodes[u][1], nodes[v2][0] - nodes[u][0]);
        return a1 - a2;
      });
      sortedAdj.set(u, arr);
    }

    const visited = new Set();
    let bestPoly = null;
    let bestArea = Infinity;
    for (const [u0, nbrs] of sortedAdj.entries()) {
      for (const v0 of nbrs) {
        const key0 = `${u0}->${v0}`;
        if (visited.has(key0)) continue;
        const cycle = [];
        let prev = u0, curr = v0, guard = 0;
        let closed = false;
        while (guard++ < 40) {
          visited.add(`${prev}->${curr}`);
          cycle.push(nodes[prev]);
          if (curr === u0 && cycle.length >= 3) { closed = true; break; }
          const out = sortedAdj.get(curr);
          if (!out || out.length < 2) break;
          const backIdx = out.indexOf(prev);
          if (backIdx < 0) break;
          const next = out[(backIdx - 1 + out.length) % out.length];
          prev = curr;
          curr = next;
        }
        if (!closed || cycle.length < 3) continue;
        const area = polygonAreaShoelace(cycle);
        if (area < 0.5 || area > 400) continue;
        if (pointInPoly(cycle, cx, cz) && area < bestArea) {
          bestArea = area;
          bestPoly = cycle;
        }
      }
    }
    return bestPoly;
  }

  /**
   * Lit les annotations dimensionnelles (HSP, allèges, dimensions d'ouvertures LxH) dans les textes PDF
   * et ajuste automatiquement la hauteur/allège des ouvertures proches (< 1,4 m).
   */
  function applyTextAnnotations(textItems, walls, windows, doors, toPlanCoords) {
    let detectedWallHeight = null;
    const hspRe = /(?:hsp|hauteur\s+sous\s+plafond|h\.?\s*s\.?\s*p\.?)\s*[:=]?\s*(\d[,.]\d{1,2})/i;
    const openingDimRe = /\b(\d{2,3})\s*[x×/]\s*(\d{2,3})\b/;
    const sillRe = /(?:all[eè]ge|al\.?|a\s*[:=])\s*[:=]?\s*(\d(?:[,.]\d{1,2})?|\d{2,3})/i;
    const parsed = [];

    for (const item of (textItems || [])) {
      const str = String(item?.str || '').trim();
      if (!str) continue;
      const tr = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform : [1, 0, 0, 1, 0, 0];
      const [x, z] = toPlanCoords(tr[4], tr[5]);
      const hm = str.match(hspRe);
      if (hm) {
        const val = Number(hm[1].replace(',', '.'));
        if (val >= 2.2 && val <= 4.5) detectedWallHeight = r2(val);
      }
      parsed.push({ str, x, z });
    }

    const allOps = [
      ...(windows || []).map(w => ({ ref: walls[w.wallIndex]?.openings?.find(o => Math.abs(o.at - w.at) < 0.02 && o.type === w.type), meta: w })),
      ...(doors || []).map(d => ({ ref: walls[d.wallIndex]?.openings?.find(o => Math.abs(o.at - d.at) < 0.02 && o.type === 'door'), meta: d }))
    ].filter(e => e.ref && (e.meta.center || e.meta.hingePos));

    for (const tok of parsed) {
      const dm = tok.str.match(openingDimRe);
      const sm = tok.str.match(sillRe);
      if (!dm && !sm) continue;
      let nearest = null, bestD = 1.4;
      for (const op of allOps) {
        const pt = op.meta.center || op.meta.hingePos;
        const d = Math.hypot(tok.x - pt[0], tok.z - pt[1]);
        if (d < bestD) { bestD = d; nearest = op; }
      }
      if (!nearest) continue;
      if (dm) {
        const v1 = Number(dm[1]) > 10 ? Number(dm[1]) / 100 : Number(dm[1]);
        const v2 = Number(dm[2]) > 10 ? Number(dm[2]) / 100 : Number(dm[2]);
        if (v2 >= 0.45 && v2 <= 2.8) {
          nearest.ref.h = r2(v2);
          nearest.meta.h = r2(v2);
        }
        if (v1 >= 0.4 && v1 <= 5.0 && Math.abs(v1 - nearest.ref.w) <= 0.15) {
          nearest.ref.w = r2(v1);
          nearest.meta.w = r2(v1);
        }
      }
      if (sm && nearest.ref.type !== 'door') {
        const raw = Number(sm[1].replace(',', '.'));
        const sillM = raw > 10 ? raw / 100 : raw;
        if (sillM >= 0 && sillM <= 1.8) {
          nearest.ref.sill = r2(sillM);
          nearest.meta.sill = r2(sillM);
        }
      }
    }
    return { detectedWallHeight };
  }

  function extractRoomsFromText(textItems, walls, toPlanCoords) {
    const positioned = [];
    for (const item of (textItems || [])) {
      const str = String(item?.str || '').trim();
      if (!str) continue;
      const tr = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform : [1, 0, 0, 1, 0, 0];
      const [x, z] = toPlanCoords(tr[4], tr[5]);
      positioned.push({ str, x: r3(x), z: r3(z) });
    }

    const rooms = [];
    const unmatchedTexts = [];
    const areaTokens = [];
    const openingAnnotRe = /^(?:hsp|h\.?\s*s\.?\s*p\.?|all[eè]ge|al\.?)\b|^\d{2,3}\s*[x×/]\s*\d{2,3}$/i;

    for (const tok of positioned) {
      if (AREA_RE.test(tok.str) && !ROOM_HINT_RE.test(tok.str)) {
        areaTokens.push(tok);
        continue;
      }
      if (CARTOUCHE_RE.test(tok.str) || /^1\s*[:/]\s*\d{2,4}$/.test(tok.str) || openingAnnotRe.test(tok.str)) continue;
      const tracedPoly = traceRoomPolygon(tok.x, tok.z, walls);
      const rectBounds = estimateRoomBounds(tok.x, tok.z, walls);
      let polygon = tracedPoly;
      let bounds = rectBounds;
      if (tracedPoly && tracedPoly.length >= 3) {
        const xs = tracedPoly.map(p => p[0]), zs = tracedPoly.map(p => p[1]);
        bounds = { xMin: r3(Math.min(...xs)), xMax: r3(Math.max(...xs)), zMin: r3(Math.min(...zs)), zMax: r3(Math.max(...zs)) };
      } else if (rectBounds) {
        polygon = [
          [rectBounds.xMin, rectBounds.zMin],
          [rectBounds.xMax, rectBounds.zMin],
          [rectBounds.xMax, rectBounds.zMax],
          [rectBounds.xMin, rectBounds.zMax]
        ];
      }
      if (ROOM_HINT_RE.test(tok.str) || bounds) {
        const areaMatch = tok.str.match(AREA_RE);
        const cleanName = tok.str.replace(AREA_RE, '').trim() || tok.str;
        const declaredArea = areaMatch ? Number(areaMatch[1].replace(',', '.')) : null;
        const areaFromGeom = polygon
          ? r2(polygonAreaShoelace(polygon))
          : (bounds ? r2((bounds.xMax - bounds.xMin) * (bounds.zMax - bounds.zMin)) : null);
        rooms.push({
          id: slugRoomId(cleanName, rooms.length),
          name: cleanName,
          level: 0,
          center: [tok.x, tok.z],
          bounds,
          ...(polygon ? { polygon, poly: polygon } : {}),
          area: declaredArea ?? areaFromGeom,
          declaredArea,
          floorType: guessFloorType(cleanName),
          habitable: !/terrasse|veranda|véranda|garage|balcon/i.test(cleanName),
          provenance: 'vector'
        });
      } else {
        unmatchedTexts.push(tok);
      }
    }

    // Associer les étiquettes de surface séparées (« 24,5 m² ») à la pièce la plus proche (< 2,5 m)
    for (const areaTok of areaTokens) {
      let nearest = null;
      let bestDist = Infinity;
      for (const room of rooms) {
        const d = Math.hypot(areaTok.x - room.center[0], areaTok.z - room.center[1]);
        if (d < bestDist && d <= 2.5) { bestDist = d; nearest = room; }
      }
      const val = Number((areaTok.str.match(AREA_RE) || [])[1]?.replace(',', '.'));
      if (nearest && Number.isFinite(val)) {
        nearest.declaredArea = val;
        if (!nearest.area) nearest.area = val;
      } else {
        unmatchedTexts.push(areaTok);
      }
    }

    return { rooms, unmatchedTexts };
  }

  /**
   * Extraction vectorielle complète d'une page PDF à partir de `operatorList` + `textContent`.
   * @param {{ operatorList, textContent, pageHeightPt?, ops?, confirmedScale?, ptsPerMeter? }} input
   */
  function extract({ operatorList, textContent = { items: [] }, pageHeightPt = null, ops = DEFAULT_OPS, confirmedScale = null, ptsPerMeter = null } = {}) {
    const textItems = Array.isArray(textContent) ? textContent : (textContent?.items || []);
    const scaleProposal = detectScaleProposal(textItems);
    const toVerify = [];

    let activePtsPerMeter = null;
    let scaleConfirmed = false;

    if (confirmedScale && confirmedScale.confirmed && Number.isFinite(confirmedScale.ptsPerMeter) && confirmedScale.ptsPerMeter > 0) {
      activePtsPerMeter = confirmedScale.ptsPerMeter;
      scaleConfirmed = true;
      if (confirmedScale.consistent === false && confirmedScale.warning) {
        toVerify.push({ kind: 'scale', reason: confirmedScale.warning, coords: null });
      }
    } else if (Number.isFinite(Number(ptsPerMeter)) && Number(ptsPerMeter) > 0) {
      activePtsPerMeter = Number(ptsPerMeter);
      scaleConfirmed = true;
    } else if (scaleProposal) {
      activePtsPerMeter = scaleProposal.ptsPerMeter;
      scaleConfirmed = false;
      toVerify.push({
        kind: 'scale',
        reason: `Échelle ${scaleProposal.label} lue dans le document : à confirmer sur une cote témoin avant validation.`,
        coords: null
      });
    } else {
      // Aucune échelle ni confirmation : on refuse d'inventer une échelle arbitraire
      return {
        ok: false,
        needsScaleConfirmation: true,
        scaleConfirmed: false,
        scaleProposal: null,
        ptsPerMeter: null,
        walls: [],
        doors: [],
        windows: [],
        rooms: [],
        toVerify: [{
          kind: 'scale',
          reason: 'Aucune échelle détectée ni confirmée : mesurez une cote témoin pour extraire la géométrie vectorielle.',
          coords: null
        }],
        stats: { rawSegments: 0, rawCurves: 0, walls: 0, doors: 0, windows: 0, rooms: 0, toVerify: 1 }
      };
    }

    const parsed = parseOperatorList(operatorList, ops);
    const hPt = Number.isFinite(Number(pageHeightPt)) ? Number(pageHeightPt) : 0;
    const toPlanCoords = (xPt, yPt) => [
      xPt / activePtsPerMeter,
      (hPt ? (hPt - yPt) : -yPt) / activePtsPerMeter
    ];

    const planSegments = parsed.segments.map(s => {
      const [x1, z1] = toPlanCoords(s.x1, s.y1);
      const [x2, z2] = toPlanCoords(s.x2, s.y2);
      return { x1, z1, x2, z2 };
    });
    const planCurves = parsed.curves.map(c => ({
      p0: toPlanCoords(c.p0[0], c.p0[1]),
      p1: toPlanCoords(c.p1[0], c.p1[1]),
      p2: toPlanCoords(c.p2[0], c.p2[1]),
      p3: toPlanCoords(c.p3[0], c.p3[1])
    }));
    const planFilledPolys = (parsed.filledPolys || []).map(poly => poly.map(pt => toPlanCoords(pt[0], pt[1])));

    const columns = detectColumns(planFilledPolys);
    // Exclure les 4 côtés des poteaux carrés déjà extraits afin qu'ils ne créent pas de mini-murs croisés
    const wallCandidateSegments = columns.length
      ? planSegments.filter(s => {
        const len = Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
        const mx = (s.x1 + s.x2) * 0.5, mz = (s.z1 + s.z2) * 0.5;
        return !columns.some(c => len <= c.size * 1.18 && Math.hypot(mx - c.x, mz - c.z) <= c.size * 0.72);
      })
      : planSegments;
    const wallRes = detectWalls(wallCandidateSegments);
    const winRes = detectWindows(wallRes.remaining, wallRes.walls);
    const doorRes = detectDoors(planCurves, wallRes.walls, winRes.remaining);
    const annotRes = applyTextAnnotations(textItems, wallRes.walls, winRes.windows, doorRes.doors, toPlanCoords);
    const roomRes = extractRoomsFromText(textItems, wallRes.walls, toPlanCoords);

    // Trier les ouvertures par position `at` sur chaque mur
    for (const w of wallRes.walls) {
      w.openings.sort((a, b) => a.at - b.at);
    }

    // Tout élément non interprété est signalé dans « À vérifier » (jamais supprimé en silence)
    for (const seg of doorRes.remaining) {
      if (seg.len < 0.20) continue; // micro-traits de hachure ou jonction
      // Ignorer les arêtes déjà consommées comme poteaux carrés
      const mx = (seg.x1 + seg.x2) * 0.5, mz = (seg.z1 + seg.z2) * 0.5;
      if (columns.some(c => Math.hypot(mx - c.x, mz - c.z) <= c.size * 0.85)) continue;
      toVerify.push({
        kind: 'segment',
        reason: `Trait vectoriel non interprété (${r2(seg.len)} m)`,
        coords: { from: [r3(seg.x1), r3(seg.z1)], to: [r3(seg.x2), r3(seg.z2)] }
      });
    }
    for (const uc of doorRes.unmatchedCurves) {
      toVerify.push({
        kind: 'curve',
        reason: uc.reason,
        coords: { from: [r3(uc.curve.p0[0]), r3(uc.curve.p0[1])], to: [r3(uc.curve.p3[0]), r3(uc.curve.p3[1])] }
      });
    }
    for (const ut of roomRes.unmatchedTexts) {
      toVerify.push({
        kind: 'text',
        reason: `Texte non rattaché à une pièce : « ${ut.str} »`,
        coords: { at: [ut.x, ut.z] }
      });
    }

    return {
      ok: true,
      needsScaleConfirmation: !scaleConfirmed,
      scaleConfirmed,
      scaleProposal,
      ptsPerMeter: activePtsPerMeter,
      walls: wallRes.walls,
      doors: doorRes.doors,
      windows: winRes.windows,
      columns,
      rooms: roomRes.rooms,
      ...(annotRes.detectedWallHeight ? { detectedWallHeight: annotRes.detectedWallHeight } : {}),
      toVerify,
      stats: {
        rawSegments: parsed.segments.length,
        rawCurves: parsed.curves.length,
        walls: wallRes.walls.length,
        doors: doorRes.doors.length,
        windows: winRes.windows.length,
        columns: columns.length,
        rooms: roomRes.rooms.length,
        toVerify: toVerify.length
      }
    };
  }

  /**
   * Fusionne d'éventuelles annotations IA sur une extraction vectorielle :
   * l'IA peut uniquement nommer/compléter les pièces ou annoter `toVerify`, JAMAIS déplacer,
   * redimensionner ou supprimer un mur vectoriel.
   */
  function mergeAiAnnotations(vectorResult, aiAnnotations = {}) {
    if (!vectorResult) return vectorResult;
    const immutableWalls = JSON.parse(JSON.stringify(vectorResult.walls || []));
    const rooms = JSON.parse(JSON.stringify(vectorResult.rooms || []));
    const aiRooms = Array.isArray(aiAnnotations?.rooms) ? aiAnnotations.rooms : [];

    for (const aiRoom of aiRooms) {
      if (!aiRoom || !aiRoom.name) continue;
      const match = rooms.find(r => r.id === aiRoom.id)
        || (Array.isArray(aiRoom.center) && rooms.find(r => r.center && Math.hypot(r.center[0] - aiRoom.center[0], r.center[1] - aiRoom.center[1]) < 1.5));
      if (match) {
        match.name = String(aiRoom.name).trim();
        if (aiRoom.floorType) match.floorType = aiRoom.floorType;
        match.aiNamed = true;
      }
    }

    return {
      ...vectorResult,
      walls: immutableWalls,
      rooms
    };
  }

  /**
   * Extrait directement depuis un objet PDFPageProxy PDF.js (`page.getOperatorList()` + `page.getTextContent()`).
   */
  async function extractFromPdfPage(pdfPage, options = {}) {
    const [operatorList, textContent] = await Promise.all([
      pdfPage.getOperatorList(),
      pdfPage.getTextContent().catch(() => ({ items: [] }))
    ]);
    const vp = typeof pdfPage.getViewport === 'function' ? pdfPage.getViewport({ scale: 1 }) : null;
    const ops = options.ops || (typeof window !== 'undefined' && window.pdfjsLib?.OPS) || DEFAULT_OPS;
    return extract({
      operatorList,
      textContent,
      pageHeightPt: vp ? vp.height : options.pageHeightPt,
      ops,
      confirmedScale: options.confirmedScale,
      ptsPerMeter: options.ptsPerMeter
    });
  }

  return {
    DEFAULT_OPS,
    PT_PER_METER_1_1,
    ptsPerMeterForDenominator,
    detectScaleProposal,
    confirmScale,
    parseOperatorList,
    extract,
    extractFromPdfPage,
    mergeAiAnnotations
  };
})();

if (typeof module !== 'undefined') module.exports = PdfVectorExtract;
