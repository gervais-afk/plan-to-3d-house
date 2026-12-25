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
  const Symbols = typeof PlanSymbols !== 'undefined' ? PlanSymbols : typeof require === 'function' ? require('./planSymbols.js') : null;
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
    constructPath: 91,
    // État graphique : épaisseur et couleur distinguent le stylo de coupe des murs des cotes et hachures.
    setLineWidth: 2,
    setStrokeGray: 56,
    setFillGray: 57,
    setStrokeRGBColor: 58,
    setFillRGBColor: 59
  };

  const PT_PER_METER_1_1 = 72 / 0.0254; // 2834.645669... points PDF par mètre réel au 1:1
  const WALL_MIN_THICK = 0.08;
  const WALL_MAX_THICK = 0.40;
  const WALL_PIECE_LEN = 0.2;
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
    // 1:60 et 1:30 / 1:40 / 1:80 sont courants dans les cartouches (ArchiCAD, pratique d'Afrique de l'Ouest).
    const bare = !explicit ? joined.match(/\b1\s*[:/]\s*(20|25|30|40|50|60|75|80|100|125|150|200|250|500)\b/) : null;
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
   * Cotes dont la ligne s'arrête à la base des flèches : longueur tracée = échelle × valeur − longueur des deux flèches.
   * @param {{ v: number, len: number }[]} cotes  valeur en mètres et longueur du trait en points PDF
   * @returns {{ ptsPerMeter, votes } | null}
   */
  function fitArrowedDimensions(cotes) {
    let best = null;
    const inliers = (k, c) => cotes.filter(m => Math.abs(k * m.v - c - m.len) <= Math.max(0.6, m.len * 0.006));
    for (let i = 0; i < cotes.length; i++) for (let j = i + 1; j < cotes.length; j++) {
      const dv = cotes[j].v - cotes[i].v;
      if (Math.abs(dv) < 0.4) continue;
      const k = (cotes[j].len - cotes[i].len) / dv, c = k * cotes[i].v - cotes[i].len;
      if (k <= 0 || c < 1 || c > 40) continue;
      const ok = inliers(k, c);
      if (!best || ok.length > best.length) best = ok;
    }
    if (!best || best.length < 6 || new Set(best.map(m => m.v)).size < 4) return null;
    // Droite des moindres carrés sur les cotes concordantes : sa pente est l'échelle.
    const n = best.length, mv = best.reduce((s, m) => s + m.v, 0) / n, ml = best.reduce((s, m) => s + m.len, 0) / n;
    const ptsPerMeter = best.reduce((s, m) => s + (m.v - mv) * (m.len - ml), 0) / best.reduce((s, m) => s + (m.v - mv) ** 2, 0);
    return { ptsPerMeter, votes: n };
  }

  /**
   * Mesure l'échelle RÉELLE de la page à partir de ses cotes : chaque cote en mètres (« 5,45 ») posée le long
   * d'un trait parallèle donne une mesure en points PDF par mètre. Un PDF imprimé « ajusté à la page » garde
   * le « 1/50 » du cartouche alors que le dessin est réduit : les cotes, elles, ne mentent pas.
   * On garde le groupe de mesures le plus dense (± 1 %) ; il faut au moins 5 cotes concordantes.
   * Certaines flèches (creuses) raccourcissent la ligne d'une longueur fixe : voir `fitArrowedDimensions`.
   * @param {{x1,y1,x2,y2}[]} segments  traits en points PDF (sortie de parseOperatorList)
   * @param {object[]} textItems         textContent.items de PDF.js
   * @returns {{ ptsPerMeter, denominator, label, votes, cotes } | null}
   */
  function measureScaleFromDimensions(segments = [], textItems = []) {
    const segs = [];
    for (const s of segments) {
      const dx = s.x2 - s.x1, dy = s.y2 - s.y1, len = Math.hypot(dx, dy);
      if (len > 3) segs.push({ len, ux: dx / len, uy: dy / len, mx: (s.x1 + s.x2) / 2, my: (s.y1 + s.y2) / 2 });
    }
    const mesures = [], cotes = [];
    for (const it of textItems) {
      const m = String(it?.str || '').trim().match(/^(\d{1,2})[,.](\d{2})$/);
      if (!m) continue;
      const v = Number(`${m[1]}.${m[2]}`);
      if (v < 0.3) continue;
      const tr = Array.isArray(it.transform) && it.transform.length >= 6 ? it.transform : null;
      if (!tr) continue;
      const nrm = Math.hypot(tr[0], tr[1]) || 1, dx = tr[0] / nrm, dy = tr[1] / nrm;
      const h = Number(it.height) || nrm, w = Number(it.width) || 0;
      const cx = tr[4] + dx * w / 2 - dy * h / 2, cy = tr[5] + dy * w / 2 + dx * h / 2;
      // Ligne de cote : parallèle au texte, juste à côté de lui, et centrée sur lui.
      let best = null;
      for (const s of segs) {
        if (Math.abs(s.ux * dx + s.uy * dy) < 0.995) continue;
        const rx = cx - s.mx, ry = cy - s.my;
        const along = Math.abs(rx * s.ux + ry * s.uy), perp = Math.abs(-rx * s.uy + ry * s.ux);
        if (perp > h * 2.2 || along > Math.max(h, s.len * 0.15)) continue;
        if (!best || perp < best.perp) best = { perp, len: s.len };
      }
      if (best) { mesures.push(best.len / v); cotes.push({ v, len: best.len }); }
    }
    if (mesures.length < 5) return null;
    mesures.sort((a, b) => a - b);
    let top = null;
    for (let i = 0; i < mesures.length; i++) {
      let j = i;
      while (j + 1 < mesures.length && mesures[j + 1] <= mesures[i] * 1.02) j++;
      const n = j - i + 1;
      if (!top || n > top.n) top = { i, j, n };
    }
    const fleches = fitArrowedDimensions(cotes);
    const avecFleches = fleches && fleches.votes >= top.n * 1.5;
    if (!avecFleches && (top.n < 5 || top.n < mesures.length * 0.2)) return null;
    const groupe = mesures.slice(top.i, top.j + 1);
    const ptsPerMeter = avecFleches ? fleches.ptsPerMeter : groupe[Math.floor(groupe.length / 2)];
    const denominator = Math.round(PT_PER_METER_1_1 / ptsPerMeter);
    return { ptsPerMeter, denominator, label: `1/${denominator}`, votes: avecFleches ? fleches.votes : top.n, cotes: mesures.length };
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
  /** Couleur PDF.js → [r, g, b] 0–255 : tableau (3.x), « #rrggbb » (4.x) ou niveau de gris 0–1. */
  function parseColorArgs(rawArgs, isGray = false) {
    // PDF.js 3.x transmet un Uint8ClampedArray (pas un Array) ; certains flux l'emballent dans un tableau.
    let args = rawArgs && typeof rawArgs.length === 'number' ? Array.from(rawArgs) : null;
    if (args && args.length === 1 && args[0] && typeof args[0] === 'object' && typeof args[0].length === 'number') args = Array.from(args[0]);
    if (!args || !args.length) return null;
    if (typeof args[0] === 'string') {
      const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(args[0].trim());
      return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
    }
    if (isGray) {
      const g = Number(args[0]);
      if (!Number.isFinite(g)) return null;
      const v = Math.round((g <= 1 ? g * 255 : g));
      return [v, v, v];
    }
    const rgb = args.slice(0, 3).map(Number);
    if (rgb.length < 3 || rgb.some(v => !Number.isFinite(v))) return null;
    const scale = rgb.every(v => v <= 1) && rgb.some(v => v > 0 && v < 1) ? 255 : 1;
    return rgb.map(v => Math.round(v * scale));
  }

  function parseOperatorList(operatorList, ops = DEFAULT_OPS) {
    const OPS = { ...DEFAULT_OPS, ...(ops || {}) };
    const fnArray = operatorList?.fnArray || [];
    const argsArray = operatorList?.argsArray || [];
    const segments = [];
    const curves = [];
    const filledPolys = [];
    const images = [];

    let ctm = [1, 0, 0, 1, 0, 0];
    // État graphique suivi avec la matrice : épaisseur (unités utilisateur) et couleurs RVB 0–255.
    let lineWidth = null;
    let strokeRgb = null;
    let fillRgb = null;
    const stack = [];
    let cur = null;
    let subStart = null;
    let pendingSegs = [];
    let pendingCurves = [];
    let pendingSubpaths = [];
    let curSubpath = [];

    // Épaisseur effective en points PDF (la matrice courante peut mettre le trait à l'échelle).
    const effectiveLineWidth = () => (lineWidth === null
      ? null
      : Math.round(lineWidth * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) * 1000) / 1000);

    const flush = (isFilled = false, isStroked = !isFilled) => {
      if (pendingSegs.length) {
        const lw = isStroked ? effectiveLineWidth() : null;
        for (const s of pendingSegs) {
          s.stroked = isStroked;
          if (lw !== null) s.lw = lw;
          if (isStroked && strokeRgb) s.rgb = strokeRgb;
        }
        segments.push(...pendingSegs);
      }
      if (pendingCurves.length) curves.push(...pendingCurves);
      if (isFilled) {
        if (curSubpath.length >= 3) pendingSubpaths.push(curSubpath);
        const group = [];
        for (const sp of pendingSubpaths) {
          if (sp.length < 3) continue;
          if (fillRgb) sp.rgb = fillRgb;
          filledPolys.push(sp);
          group.push(sp);
        }
        // Les sous-chemins d'un même remplissage forment une seule surface (trous compris, règle pair-impair).
        if (group.length) {
          const groupId = filledPolys.length;
          for (const sp of group) sp.fillGroup = groupId;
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
        stack.push({ ctm: ctm.slice(), lineWidth, strokeRgb, fillRgb });
      } else if (fn === OPS.restore) {
        const st = stack.pop();
        ctm = st?.ctm || [1, 0, 0, 1, 0, 0];
        lineWidth = st ? st.lineWidth : null;
        strokeRgb = st ? st.strokeRgb : null;
        fillRgb = st ? st.fillRgb : null;
      } else if (fn === OPS.setLineWidth) {
        const w = Number(args[0]);
        lineWidth = Number.isFinite(w) && w >= 0 ? w : lineWidth;
      } else if (fn === OPS.setStrokeRGBColor || fn === OPS.setStrokeGray) {
        strokeRgb = parseColorArgs(args, fn === OPS.setStrokeGray) || strokeRgb;
      } else if (fn === OPS.setFillRGBColor || fn === OPS.setFillGray) {
        fillRgb = parseColorArgs(args, fn === OPS.setFillGray) || fillRgb;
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
        flush(true, true);
      } else if (fn === OPS.stroke) {
        flush(false);
      } else if (fn === OPS.fill || fn === OPS.eoFill) {
        flush(true, false);
      } else if (fn === OPS.fillStroke || fn === OPS.eoFillStroke) {
        flush(true, true);
      } else if (fn !== undefined && (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject)) {
        images.push([[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => applyMatrix(ctm, x, y))); // carré unité placé par la matrice
      } else if (fn === OPS.endPath) {
        clear();
      }
    }
    // Certains générateurs laissent un chemin sans opérateur stroke final dans un flux minimal
    if (pendingSegs.length || pendingCurves.length) flush(false);

    return { segments, curves, filledPolys, images };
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
        if (overlap < WALL_PIECE_LEN) continue;
        candidates.push({ i, j, sep, ovMin, ovMax, overlap, score: overlap - sep * 0.25 });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const walls = [];
    // Une cloison qui bute sur un mur coupe sa face intérieure en plusieurs traits, tous face au même trait
    // extérieur : une face déjà appariée peut resservir du même côté, à la même épaisseur, là où elle est libre.
    const faces = new Map();
    const free = (i, other, c) => {
      const f = faces.get(i);
      if (!f) return [[c.ovMin, c.ovMax]];
      const side = Math.sign(segs[other].offset - segs[i].offset);
      if (side !== f.side || Math.abs(c.sep - f.sep) > 0.02) return [];
      return subtractIntervals([[c.ovMin, c.ovMax]], f.spans);
    };
    const take = (i, other, c) => {
      used.add(i);
      const f = faces.get(i) || { side: Math.sign(segs[other].offset - segs[i].offset), sep: c.sep, spans: [] };
      f.spans.push([c.ovMin, c.ovMax]);
      f.spans.sort((p, q) => p[0] - q[0]);
      faces.set(i, f);
    };
    for (const cand of candidates) {
      const span = free(cand.i, cand.j, cand).flatMap(([lo, hi]) => free(cand.j, cand.i, { ...cand, ovMin: lo, ovMax: hi }))
        .sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0];
      // Un petit bout ne compte que comme suite d'une face déjà reconnue ; seul, ce serait un meuble ou un cadre.
      const mid = (segs[cand.i].offset + segs[cand.j].offset) / 2, si = segs[cand.i];
      const known = faces.has(cand.i) || faces.has(cand.j) || walls.some(w => {
        const o = wallInfo(w);
        return o && Math.abs(o.ux * si.ux + o.uz * si.uz) > 0.999 && Math.abs(w.thick - cand.sep) < 0.02
          && Math.abs((o.x1 + o.x2) / 2 * si.nx + (o.z1 + o.z2) / 2 * si.nz - mid) < 0.02
          && Math.min(...[w.from, w.to].map(q => q[0] * si.ux + q[1] * si.uz).flatMap(t => [Math.abs(t - cand.ovMin), Math.abs(t - cand.ovMax)])) < 0.6;
      });
      if (!span || span[1] - span[0] < (known ? WALL_PIECE_LEN : WALL_MIN_LEN)) continue;
      const c = { ...cand, ovMin: span[0], ovMax: span[1] };
      const a = segs[c.i], b = segs[c.j];
      take(c.i, c.j, c);
      take(c.j, c.i, c);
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
   * Charnière et côté d'ouverture d'un arc de porte, dans la convention de DoorGeometry :
   * side = 1 du côté de la normale (−uz, ux) du mur, hinge = extrémité de la baie la plus proche de from.
   * L'extrémité alignée sur le mur est le vantail fermé, l'autre le vantail ouvert.
   */
  function doorSwing(host, center, endA, endB) {
    const along = p => (p[0] - center[0]) * host.ux + (p[1] - center[1]) * host.uz;
    const [closed, open] = Math.abs(along(endA)) >= Math.abs(along(endB)) ? [endA, endB] : [endB, endA];
    const normal = -(open[0] - center[0]) * host.uz + (open[1] - center[1]) * host.ux;
    return { hinge: along(closed) >= 0 ? 'start' : 'end', side: normal >= 0 ? 1 : -1 };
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

      const { hinge, side } = doorSwing(host, center, c.p0, c.p3);
      const opening = {
        type: 'door',
        level: 0,
        at: r3(host.at),
        w: r3(radius),
        h: 2.1,
        sill: 0,
        hinge,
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
      const { hinge, side } = doorSwing(host, center, p0, pEnd);
      const opening = {
        type: 'door',
        level: 0,
        at: r3(host.at),
        w: r3(radius),
        h: 2.1,
        sill: 0,
        hinge,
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

  const ROOM_HINT_RE = /(?:^|[^\p{L}])(sejour|séjour|salon|chambre|cham\.?(?:\s*\d+)?|ch\.\s*\S*|cuisine|sdb|s\.\s*d\.\s*[eb]\.?|s\.\s*a\.\s*m\.?|s\s?a\s?m|salle\s*(?:de\s*bain|d['’]eau|d['’]études|d['’]etudes|a\s*manger|à\s*manger)|wc|toil(?:ette)?s?\.?|bureau|dressing|veranda|véranda|terrasse|entree|entrée|hall|circulation|degagement|dégagement|couloir|garage|buanderie|cellier|palier|repas|magasin|visiteur)(?![\p{L}])/iu;
  const AREA_RE = /(\d+[,.]\d+|\d+)\s*m\s*(?:2|²)/i;
  const CARTOUCHE_RE = /\b(titre|echelle|échelle|projet|maitre|maître|indice|date|format|plan\s+de)\b/i;

  function guessFloorType(name) {
    const n = String(name || '').toLowerCase();
    if (/terrasse|veranda|véranda|balcon/.test(n)) return 'stone';
    if (/cuisine|sdb|bain|eau|wc|toilette|toil\.?|s\.?\s*d\.?\s*[eb]\b|buanderie|garage/.test(n)) return 'tile';
    if (/chambre|^cham\b|^ch\b|ch\.|bureau|dressing|études|etudes/.test(n)) return 'parquet';
    return 'tiles';
  }

  // ---------------------------------------------------------------------------
  // Pièces dessinées comme zones colorées (ArchiCAD « Zones », Revit « Pièces »,
  // AutoCAD hachures de couleur) : le contour est celui du logiciel, rien n'est déduit.
  // ---------------------------------------------------------------------------
  const LABEL_STOP_RE = /^(?:a|m|m2|m²|hsp|h\.?\s*s\.?\s*p\.?|sp|ht|surface|s)\s*:?$/i;
  const NUMBER_RE = /^\d+(?:[.,]\d+)?$/;

  /** Une couleur de remplissage de pièce : ni blanc (fond, mobilier), ni encre (flèches, poteaux). */
  function isRoomFillColor(rgb) {
    if (!Array.isArray(rgb) || rgb.length < 3) return false;
    const max = Math.max(...rgb), min = Math.min(...rgb);
    if (min >= 245) return false;
    if (max <= 70) return false;
    return true;
  }

  function isDarkFill(rgb) {
    return Array.isArray(rgb) && Math.max(...rgb) <= 110;
  }

  /** Aire d'un remplissage pair-impair (sous-chemins imbriqués = trous). */
  function evenOddArea(subpaths) {
    let total = 0;
    subpaths.forEach((sp, i) => {
      const depth = subpaths.reduce((acc, other, j) => (j !== i && pointInPoly(other, sp[0][0], sp[0][1]) ? acc + 1 : acc), 0);
      total += (depth % 2 === 0 ? 1 : -1) * polygonAreaShoelace(sp);
    });
    return Math.abs(total);
  }

  function insideEvenOdd(subpaths, x, z) {
    return subpaths.reduce((acc, sp) => (pointInPoly(sp, x, z) ? !acc : acc), false);
  }

  function cleanPolygon(poly) {
    const out = [];
    for (const p of poly) {
      const q = [r3(p[0]), r3(p[1])];
      const last = out[out.length - 1];
      if (!last || Math.hypot(last[0] - q[0], last[1] - q[1]) > 1e-3) out.push(q);
    }
    if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-3) out.pop();
    // Retirer les sommets alignés (côtés découpés par le logiciel).
    let changed = true;
    while (changed && out.length > 3) {
      changed = false;
      for (let i = 0; i < out.length; i++) {
        const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
        const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (Math.abs(cross) < 1e-4) { out.splice(i, 1); changed = true; break; }
      }
    }
    return out;
  }

  function isRectilinear(poly) {
    return poly.every((p, i) => {
      const q = poly[(i + 1) % poly.length];
      return Math.abs(p[0] - q[0]) < 2e-3 || Math.abs(p[1] - q[1]) < 2e-3;
    });
  }

  /**
   * Union de polygones orthogonaux par décomposition en cellules : sert à réunir une pièce que le
   * logiciel a dessinée en plusieurs morceaux (ex. circulation + retour vers l'escalier).
   * Renvoie null si le résultat n'est pas un contour unique.
   */
  function unionRectilinear(polys) {
    const key = v => Math.round(v * 1000) / 1000;
    const xs = [...new Set(polys.flatMap(p => p.map(q => key(q[0]))))].sort((a, b) => a - b);
    const zs = [...new Set(polys.flatMap(p => p.map(q => key(q[1]))))].sort((a, b) => a - b);
    const nx = xs.length - 1, nz = zs.length - 1;
    if (nx < 1 || nz < 1 || nx * nz > 40000) return null;
    const inside = (i, j) => i >= 0 && j >= 0 && i < nx && j < nz && polys.some(p => pointInPoly(p, (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2));
    const cell = [];
    for (let i = 0; i < nx; i++) { cell[i] = []; for (let j = 0; j < nz; j++) cell[i][j] = inside(i, j); }
    const at = (i, j) => i >= 0 && j >= 0 && i < nx && j < nz && cell[i][j];
    // Arêtes orientées du bord (intérieur à gauche), indexées par leur point de départ.
    const edges = new Map();
    const add = (a, b) => { const k = `${a[0]},${a[1]}`; if (!edges.has(k)) edges.set(k, []); edges.get(k).push(b); };
    let count = 0;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        if (!cell[i][j]) continue;
        if (!at(i, j - 1)) { add([xs[i], zs[j]], [xs[i + 1], zs[j]]); count++; }
        if (!at(i + 1, j)) { add([xs[i + 1], zs[j]], [xs[i + 1], zs[j + 1]]); count++; }
        if (!at(i, j + 1)) { add([xs[i + 1], zs[j + 1]], [xs[i], zs[j + 1]]); count++; }
        if (!at(i - 1, j)) { add([xs[i], zs[j + 1]], [xs[i], zs[j]]); count++; }
      }
    }
    if (!count) return null;
    const startKey = edges.keys().next().value;
    let curKey = startKey;
    const loop = [];
    let walked = 0;
    while (walked <= count) {
      const list = edges.get(curKey);
      if (!list || !list.length) break;
      const next = list.shift();
      loop.push(curKey.split(',').map(Number));
      walked++;
      curKey = `${next[0]},${next[1]}`;
      if (curKey === startKey) break;
    }
    if (walked !== count) return null; // plusieurs contours : pièces non contiguës
    return cleanPolygon(loop);
  }

  function edgesTouch(a, b, tol = 0.02) {
    for (let i = 0; i < a.length; i++) {
      const p1 = a[i], p2 = a[(i + 1) % a.length];
      for (let j = 0; j < b.length; j++) {
        const q1 = b[j], q2 = b[(j + 1) % b.length];
        const horiz = Math.abs(p1[1] - p2[1]) < tol && Math.abs(q1[1] - q2[1]) < tol && Math.abs(p1[1] - q1[1]) < tol;
        const vert = Math.abs(p1[0] - p2[0]) < tol && Math.abs(q1[0] - q2[0]) < tol && Math.abs(p1[0] - q1[0]) < tol;
        if (horiz) {
          const ov = Math.min(Math.max(p1[0], p2[0]), Math.max(q1[0], q2[0])) - Math.max(Math.min(p1[0], p2[0]), Math.min(q1[0], q2[0]));
          if (ov > tol) return true;
        } else if (vert) {
          const ov = Math.min(Math.max(p1[1], p2[1]), Math.max(q1[1], q2[1])) - Math.max(Math.min(p1[1], p2[1]), Math.min(q1[1], q2[1]));
          if (ov > tol) return true;
        }
      }
    }
    return false;
  }

  const parseNumber = s => Number(String(s).replace(/\s/g, '').replace(',', '.'));

  /**
   * Lit l'étiquette d'une zone : « Nom / A: 20,65 m2 / hsp: 3,44 m » (ArchiCAD), ou « Nom 20,65 m² ».
   * `tokens` est la liste ordonnée (ordre du flux PDF) des textes situés dans la zone.
   */
  function readZoneLabel(tokens) {
    let declaredArea = null, hsp = null, nameTok = null, areaIdx = -1;
    for (let i = 0; i < tokens.length; i++) {
      const s = tokens[i].str;
      const inlineArea = s.match(/^(?:a|surface|s)\s*:\s*(\d+(?:[.,]\d+)?)/i) || (!/^hsp/i.test(s) && s.match(AREA_RE));
      if (declaredArea === null && inlineArea) { declaredArea = parseNumber(inlineArea[1]); areaIdx = i; continue; }
      if (declaredArea === null && /^(?:a|surface|s)\s*:$/i.test(s)) {
        const n = tokens.slice(i + 1, i + 4).find(t => NUMBER_RE.test(t.str));
        if (n) { declaredArea = parseNumber(n.str); areaIdx = i; }
        continue;
      }
      if (hsp === null && /^h\.?\s*s\.?\s*p\.?\s*:?/i.test(s)) {
        const inline = s.match(/(\d+(?:[.,]\d+)?)/);
        const n = inline ? { str: inline[1] } : tokens.slice(i + 1, i + 4).find(t => NUMBER_RE.test(t.str));
        if (n) hsp = parseNumber(n.str);
      }
    }
    const isName = t => !NUMBER_RE.test(t.str) && !LABEL_STOP_RE.test(t.str)
      && (t.str.match(/\p{L}/gu) || []).length >= 2 && !/^h\.?\s*s\.?\s*p/i.test(t.str);
    if (areaIdx > 0) {
      for (let i = areaIdx - 1; i >= 0; i--) { if (isName(tokens[i])) { nameTok = tokens[i]; break; } }
    }
    if (!nameTok) nameTok = tokens.find(isName) || null;
    const name = nameTok ? nameTok.str.replace(AREA_RE, '').trim() : null;
    return { name, nameTok, declaredArea, hsp };
  }

  /**
   * Pièces depuis les remplissages colorés. Chaque zone garde le contour exact du PDF ; une zone sans
   * étiquette est réunie à la pièce de même couleur qu'elle touche, sinon signalée (jamais inventée).
   */
  function extractRoomsFromFills(planFilledPolys, positionedTexts) {
    const groups = new Map();
    for (const poly of planFilledPolys) {
      if (!isRoomFillColor(poly.rgb)) continue;
      const gid = poly.fillGroup || `solo-${groups.size}`;
      if (!groups.has(gid)) groups.set(gid, { rgb: poly.rgb, subpaths: [] });
      const clean = cleanPolygon(poly);
      if (clean.length >= 3) groups.get(gid).subpaths.push(clean);
    }
    const zones = [];
    for (const g of groups.values()) {
      if (!g.subpaths.length) continue;
      const area = evenOddArea(g.subpaths);
      if (area < 0.15 || area > 2000) continue;
      const tokens = positionedTexts.filter(t => insideEvenOdd(g.subpaths, t.x, t.z));
      zones.push({ ...g, area, tokens, label: readZoneLabel(tokens) });
    }
    const consumed = new Set();
    const toVerify = [];
    const rooms = [];
    const labelled = zones.filter(z => z.label.name || z.label.declaredArea !== null);
    const orphans = zones.filter(z => !labelled.includes(z));
    for (const z of labelled) {
      z.parts = [z];
      z.tokens.forEach(t => consumed.add(t));
    }
    for (const o of orphans) {
      const host = labelled.find(z => String(z.rgb) === String(o.rgb)
        && z.parts.some(p => p.subpaths.some(a => o.subpaths.some(b => edgesTouch(a, b)))));
      if (host) host.parts.push(o);
      else {
        const xs = o.subpaths[0].map(p => p[0]), zs = o.subpaths[0].map(p => p[1]);
        toVerify.push({
          kind: 'zone',
          reason: `Zone colorée sans étiquette (${r2(o.area)} m²) : aucune pièce créée.`,
          coords: { at: [r3((Math.min(...xs) + Math.max(...xs)) / 2), r3((Math.min(...zs) + Math.max(...zs)) / 2)] }
        });
      }
    }
    for (const z of labelled) {
      const outer = p => p.subpaths.reduce((best, sp) => (polygonAreaShoelace(sp) > polygonAreaShoelace(best) ? sp : best));
      let polygon = outer(z);
      const extraParts = z.parts.slice(1);
      const totalArea = z.parts.reduce((s, p) => s + p.area, 0);
      if (extraParts.length) {
        const all = z.parts.map(outer);
        const merged = all.every(isRectilinear) ? unionRectilinear(all) : null;
        if (merged && Math.abs(polygonAreaShoelace(merged) - totalArea) < 0.02) polygon = merged;
        else {
          toVerify.push({
            kind: 'zone',
            reason: `« ${z.label.name || 'Pièce'} » est dessinée en ${z.parts.length} morceaux non fusionnables : contour principal seul conservé, à vérifier.`,
            coords: null
          });
        }
      }
      const xs = polygon.map(p => p[0]), zs = polygon.map(p => p[1]);
      const bounds = { xMin: r3(Math.min(...xs)), xMax: r3(Math.max(...xs)), zMin: r3(Math.min(...zs)), zMax: r3(Math.max(...zs)) };
      const at = z.label.nameTok ? [z.label.nameTok.x, z.label.nameTok.z] : [r3((bounds.xMin + bounds.xMax) / 2), r3((bounds.zMin + bounds.zMax) / 2)];
      if (!z.label.name) {
        toVerify.push({ kind: 'zone', reason: `Zone de ${r2(totalArea)} m² sans nom lisible : pièce non créée.`, coords: { at } });
        continue;
      }
      const geomArea = r2(totalArea);
      const declared = z.label.declaredArea;
      if (declared !== null && Math.abs(geomArea - declared) > Math.max(0.05, declared * 0.02)) {
        toVerify.push({
          kind: 'area',
          blocking: true,
          reason: `« ${z.label.name} » : surface du contour ${geomArea} m² ≠ surface inscrite ${declared} m².`,
          declaredArea: declared,
          roomName: z.label.name,
          coords: { at }
        });
      }
      rooms.push({
        id: slugRoomId(z.label.name, rooms.length),
        name: z.label.name,
        level: 0,
        center: at,
        bounds,
        polygon,
        poly: polygon,
        area: geomArea,
        declaredArea: declared,
        ...(Number.isFinite(z.label.hsp) ? { hsp: z.label.hsp } : {}),
        floorType: guessFloorType(z.label.name),
        habitable: !/terrasse|veranda|véranda|garage|balcon/i.test(z.label.name),
        provenance: 'vector-zone'
      });
    }
    return { rooms, toVerify, consumed, zoneCount: zones.length };
  }

  /**
   * Stylo de coupe : en CAO, les murs coupés sont tracés avec le stylo le plus épais. On essaie les
   * épaisseurs de la plus forte à la plus fine et l'on retient la première qui forme de vrais murs.
   * Le cadre, le cartouche, les cotes et les hachures (stylos fins) ne peuvent plus devenir des murs.
   */
  function selectCutPen(planSegments, knownLw = null) {
    // Un seul plan d'une feuille qui en porte plusieurs : le stylo de coupe est celui de toute la feuille.
    if (knownLw !== null) {
      const segments = planSegments.filter(s => s.stroked === true && Math.round(s.lw * 100) / 100 === knownLw);
      return { lw: knownLw, segments, wallRes: detectWalls(segments) };
    }
    const strokedAll = planSegments.filter(s => s.stroked === true);
    // Sans épaisseurs dans le flux (PDF minimal, tests synthétiques), on ne peut pas distinguer la coupe.
    if (!strokedAll.length || strokedAll.filter(s => Number.isFinite(s.lw)).length < strokedAll.length * 0.5) return null;
    const stroked = strokedAll.filter(s => Number.isFinite(s.lw) && s.lw > 0);
    const classes = new Map();
    for (const s of stroked) {
      const k = Math.round(s.lw * 100) / 100;
      if (!classes.has(k)) classes.set(k, []);
      classes.get(k).push(s);
    }
    const ordered = [...classes.entries()]
      .map(([lw, segs]) => ({ lw, segs, total: segs.reduce((a, s) => a + Math.hypot(s.x2 - s.x1, s.z2 - s.z1), 0) }))
      .filter(c => c.segs.length >= 8 && c.total >= 8)
      .sort((a, b) => b.lw - a.lw)
      .slice(0, 4);
    if (ordered.length < 2) return null; // une seule épaisseur : rien ne distingue la coupe
    for (const c of ordered) {
      const res = detectWalls(c.segs);
      const wallLen = res.walls.reduce((a, w) => a + Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), 0);
      if (res.walls.length >= 4 && wallLen >= 8) return { lw: c.lw, segments: c.segs, wallRes: res };
    }
    return null;
  }

  /**
   * Test « à l'intérieur de l'enveloppe des murs » : depuis le point, chacune des quatre directions doit
   * rencontrer un mur dans une bande de ± 1,2 m (une baie ou une porte ne laisse pas « fuir » le test).
   * Sert quand le PDF n'a pas de zones de pièces : murs extérieurs et fenêtres restent reconnus.
   */
  function insideWallEnvelope(walls, band = 1.2) {
    const segs = (walls || []).map(w => [w.from[0], w.from[1], w.to[0], w.to[1]]);
    // Plus grande avancée du segment dans la direction (dx, dz), sur la portion comprise dans la bande latérale.
    const reach = (x, z, [ax, az, bx, bz], dx, dz) => {
      const lat = (px, pz) => -(px - x) * dz + (pz - z) * dx, fwd = (px, pz) => (px - x) * dx + (pz - z) * dz;
      const la = lat(ax, az), lb = lat(bx, bz);
      let t0 = 0, t1 = 1;
      if (Math.abs(lb - la) < 1e-9) { if (Math.abs(la) > band) return -Infinity; }
      else {
        const ta = (-band - la) / (lb - la), tb = (band - la) / (lb - la);
        t0 = Math.max(0, Math.min(ta, tb)); t1 = Math.min(1, Math.max(ta, tb));
        if (t0 > t1) return -Infinity;
      }
      return Math.max(fwd(ax + (bx - ax) * t0, az + (bz - az) * t0), fwd(ax + (bx - ax) * t1, az + (bz - az) * t1));
    };
    return (x, z) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => segs.some(sg => reach(x, z, sg, dx, dz) > 0.05));
  }

  function bboxOf(points) {
    if (!points.length) return null;
    const xs = points.map(p => p[0]), zs = points.map(p => p[1]);
    return { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...zs), zMax: Math.max(...zs) };
  }

  const wallInfo = w => segInfo({ x1: w.from[0], z1: w.from[1], x2: w.to[0], z2: w.to[1] });

  /**
   * Épaisseur réelle : le stylo de coupe trace souvent le cœur (ex. bloc de 15 cm) et un trait fin
   * l'enduit de chaque côté (18 cm cotés). On mesure ces traits fins parallèles, sans rien supposer.
   */
  function measureWallSkins(walls, thinSegs) {
    const before = walls.map(w => ({ from: w.from, to: w.to, thick: w.thick, coreThick: w.coreThick }));
    const length = w => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
    for (const w of walls) {
      const a = wallInfo(w);
      if (!a) continue;
      const axis = a.offset;
      const half = w.thick / 2;
      let left = null, right = null;
      for (const s of thinSegs) {
        if (Math.abs(a.ux * s.ux + a.uz * s.uz) < 0.999) continue;
        const ov = Math.min(a.tMax, s.tMax) - Math.max(a.tMin, s.tMin);
        if (ov < a.len * 0.5) continue;
        const sOff = s.offset * (a.ux * s.ux + a.uz * s.uz >= 0 ? 1 : -1);
        const d = sOff - axis;
        const extra = Math.abs(d) - half;
        if (extra < 0.003 || extra > 0.04) continue;
        if (d < 0 && (left === null || d > left)) left = d;
        if (d > 0 && (right === null || d < right)) right = d;
      }
      if (left === null && right === null) continue;
      if (left === null) left = -(right);
      if (right === null) right = -(left);
      const shift = (left + right) / 2;
      w.from = [r3(w.from[0] + a.nx * shift), r3(w.from[1] + a.nz * shift)];
      w.to = [r3(w.to[0] + a.nx * shift), r3(w.to[1] + a.nz * shift)];
      w.coreThick = w.thick;
      w.thick = r3(right - left);
    }
    // Un enduit habille presque tous les murs. Sur quelques-uns seulement, c'est un meuble ou un plan de travail
    // dessiné contre le mur : on garde alors l'épaisseur coupée.
    const skinned = walls.filter((w, i) => w.thick !== before[i].thick);
    if (skinned.reduce((n, w) => n + length(w), 0) < walls.reduce((n, w) => n + length(w), 0) * 0.4) walls.forEach((w, i) => { Object.assign(w, before[i]); if (before[i].coreThick === undefined) delete w.coreThick; });
  }

  function bezierPoint(c, t) {
    const u = 1 - t;
    return [
      u * u * u * c.p0[0] + 3 * u * u * t * c.p1[0] + 3 * u * t * t * c.p2[0] + t * t * t * c.p3[0],
      u * u * u * c.p0[1] + 3 * u * u * t * c.p1[1] + 3 * u * t * t * c.p2[1] + t * t * t * c.p3[1]
    ];
  }

  function circleThrough(p1, p2, p3) {
    const [ax, ay] = p1, [bx, by] = p2, [cx, cy] = p3;
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if (Math.abs(d) < 1e-9) return null;
    const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    const center = [(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d];
    return { center, radius: Math.hypot(ax - center[0], ay - center[1]) };
  }

  /**
   * Cote d'ouverture « largeur / hauteur » (ArchiCAD : 120 au-dessus du trait de cote, 120 dessous).
   * Cherche, à l'extérieur du mur et au droit de l'ouverture, un nombre égal à la largeur (± 2 cm)
   * immédiatement suivi d'un second nombre : la hauteur. Rien n'est lu si l'un des deux manque.
   */
  function readOpeningHeight(texts, centerPt, ux, uz, widthCm, minCm = 40, used = null) {
    const nums = texts.filter(t => NUMBER_RE.test(t.str));
    let best = null;
    for (const t of nums) {
      if (used && used.has(t.idx)) continue;
      if (Math.abs(Number(t.str) - widthCm) > 2) continue;
      const rx = t.x - centerPt[0], rz = t.z - centerPt[1];
      const along = Math.abs(rx * ux + rz * uz);
      const across = Math.abs(-rx * uz + rz * ux);
      if (along > 0.35 || across > 4.2) continue;
      // Cote empilée « largeur / hauteur » : le nombre qui suit dans l'ordre de lecture, juste à côté.
      const below = nums.find(n => n.idx > t.idx && n.idx <= t.idx + 4 && Math.hypot(n.x - t.x, n.z - t.z) <= 0.4
        && Number(n.str) >= minCm && Number(n.str) <= 350) || null;
      if (!below) continue;
      const score = along + across * 0.1;
      if (!best || score < best.score) best = { score, h: Number(below.str) / 100, idx: t.idx };
    }
    if (best && used) used.add(best.idx);
    return best ? best.h : null;
  }

  /**
   * Ouvertures = interruptions du mur coupé. Une interruption avec arc de battement est une porte
   * (deux arcs : porte double), avec des traits de vitrage dans l'épaisseur une fenêtre, sinon un passage.
   * Les tronçons d'un même alignement sont réunis en un mur portant ses ouvertures.
   */
  const DOOR_FRAME = 0.04; // jeu entre vantail dessiné et tableau (vantail 72 cm → porte cotée 80)

  function subtractIntervals(list, holes) {
    return holes.reduce((acc, [h0, h1]) => acc.flatMap(([a, b]) => h1 <= a || h0 >= b ? [[a, b]]
      : [[a, Math.max(a, h0)], [Math.min(b, h1), b]].filter(([x, y]) => y - x > 0.001)), list);
  }

  /** Deux zones voisines séparées par une bande fine sans mur coupé : séparation à confirmer, jamais un mur inventé. */
  function findUncutSeparations(rooms, walls) {
    const found = [];
    const near = (x, z) => walls.some(w => {
      const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1], L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - w.from[0]) * dx + (z - w.from[1]) * dz) / L2));
      return Math.hypot(x - w.from[0] - dx * t, z - w.from[1] - dz * t) <= w.thick / 2 + 0.05;
    });
    for (let i = 0; i < rooms.length; i++) {
      const poly = rooms[i].polygon;
      if (!Array.isArray(poly)) continue;
      for (let j = i + 1; j < rooms.length; j++) {
        if (!Array.isArray(rooms[j].polygon)) continue;
        const pts = [];
        poly.forEach((p, k) => {
          const q = poly[(k + 1) % poly.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
          for (let d = 0.05; d < L; d += 0.1) {
            const x = p[0] + (q[0] - p[0]) * d / L, z = p[1] + (q[1] - p[1]) * d / L;
            const n = [-(q[1] - p[1]) / L, (q[0] - p[0]) / L];
            for (const sg of [1, -1]) {
              if (pointInPoly(poly, x + n[0] * sg * 0.03, z + n[1] * sg * 0.03)) continue;
              if (pointInPoly(rooms[j].polygon, x + n[0] * sg * 0.25, z + n[1] * sg * 0.25) && !near(x + n[0] * sg * 0.09, z + n[1] * sg * 0.09)) pts.push([x, z]);
            }
          }
        });
        if (pts.length >= 5) found.push({ a: rooms[i].name, b: rooms[j].name, length: pts.length * 0.1, at: pts[Math.floor(pts.length / 2)].map(r3) });
      }
    }
    return found;
  }

  /** Vantail ouvert : à 90° le plus souvent, mais certaines bibliothèques le dessinent entrouvert (30°, 45°, 60°). */
  const isLeafOpen = (off, radius) => Math.abs(off) >= radius * 0.4 && Math.abs(off) <= radius + 0.1;

  function buildWallsWithOpenings(pieces, { curves, thinSegs, texts, isInsideRoom }) {
    const infos = pieces.map(w => ({ w, a: wallInfo(w) })).filter(p => p.a);
    const groups = [];
    for (const p of infos) {
      const g = groups.find(gr => Math.abs(gr.a.ux * p.a.ux + gr.a.uz * p.a.uz) > 0.999
        && Math.abs(gr.a.offset - p.a.offset) < 0.04 && Math.abs(gr.thick - p.w.thick) < 0.04);
      if (g) g.items.push(p); else groups.push({ a: p.a, thick: p.w.thick, items: [p] });
    }
    const walls = [], doors = [], windows = [], toVerify = [], usedCurves = new Set();
    const heightsRead = [];
    const pending = [];
    const glazed = [];
    const usedTexts = new Set();
    // Portes doubles posées entre deux murs perpendiculaires, sans mur de coupe dans leur plan (porte
    // occupant toute la largeur) : lues d'abord, car leur cote est reportée en façade.
    const quarter = curves.map((c, ci) => {
      const circ = circleThrough(c.p0, bezierPoint(c, 0.5), c.p3);
      if (!circ || circ.radius < 0.5 || circ.radius > 1.3) return null;
      const v0 = [c.p0[0] - circ.center[0], c.p0[1] - circ.center[1]], v3 = [c.p3[0] - circ.center[0], c.p3[1] - circ.center[1]];
      return Math.abs(v0[0] * v3[0] + v0[1] * v3[1]) > 0.1 * circ.radius * circ.radius ? null : { ci, c, circ };
    }).filter(Boolean);
    for (let i = 0; i < quarter.length; i++) {
      for (let j = i + 1; j < quarter.length; j++) {
        const A = quarter[i], B = quarter[j];
        if (usedCurves.has(A.ci) || usedCurves.has(B.ci)) continue;
        const d = [B.circ.center[0] - A.circ.center[0], B.circ.center[1] - A.circ.center[1]];
        const L = Math.hypot(d[0], d[1]);
        if (L < 1 || Math.abs(L - A.circ.radius - B.circ.radius) > 0.1) continue;
        const ux = d[0] / L, uz = d[1] / L, nx = -uz, nz = ux;
        const tip = [A.circ.center[0] + ux * A.circ.radius, A.circ.center[1] + uz * A.circ.radius];
        const near = (q, p) => Math.min(Math.hypot(q.c.p0[0] - p[0], q.c.p0[1] - p[1]), Math.hypot(q.c.p3[0] - p[0], q.c.p3[1] - p[1])) < 0.1;
        if (!near(A, tip) || !near(B, tip)) continue;
        // Aucun mur de coupe dans ce plan, et un mur perpendiculaire contre chaque pivot.
        const o0 = A.circ.center[0] * nx + A.circ.center[1] * nz;
        const t0 = A.circ.center[0] * ux + A.circ.center[1] * uz;
        const coplanar = infos.some(p => Math.abs(p.a.ux * ux + p.a.uz * uz) > 0.999 && [p.w.from, p.w.to].every(q => Math.abs(q[0] * nx + q[1] * nz - o0) < 0.3)
          && [p.w.from, p.w.to].some(q => { const t = q[0] * ux + q[1] * uz; return t > t0 - 0.3 && t < t0 + L + 0.3; }));
        if (coplanar) continue;
        const jamb = (tHinge, sgn) => infos.find(p => {
          if (Math.abs(p.a.ux * ux + p.a.uz * uz) > 0.02) return false;
          const tw = p.w.from[0] * ux + p.w.from[1] * uz;
          const os = [p.w.from, p.w.to].map(q => q[0] * nx + q[1] * nz);
          return Math.abs(tHinge - (tw - sgn * p.w.thick / 2)) <= 0.12 && Math.min(...os) < o0 && Math.max(...os) > o0;
        });
        const ja = jamb(t0, -1), jb = jamb(t0 + L, 1);
        if (!ja || !jb) continue;
        const openPt = Math.hypot(A.c.p0[0] - tip[0], A.c.p0[1] - tip[1]) < 0.1 ? A.c.p3 : A.c.p0;
        const side = (openPt[0] * nx + openPt[1] * nz) - o0 >= 0 ? 1 : -1;
        const thick = Math.min(ja.w.thick, jb.w.thick);
        // Comme pour les autres portes, le pivot est sur la face côté ouverture.
        const off = o0 - side * thick / 2;
        const tA = ja.w.from[0] * ux + ja.w.from[1] * uz, tB = jb.w.from[0] * ux + jb.w.from[1] * uz;
        const f0 = tA + ja.w.thick / 2, f1 = tB - jb.w.thick / 2;
        const P = t => [ux * t + nx * off, uz * t + nz * off];
        const center = P((f0 + f1) / 2);
        const h = readOpeningHeight(texts, center, ux, uz, Math.round((f1 - f0) * 100), 180, usedTexts);
        const opening = { type: 'door', at: r3((f0 + f1) / 2 - tA), w: r3(f1 - f0), h: h ? r2(h) : null, sill: 0, hinge: 'start', side, leaves: 2, provenance: 'vector', ...(h ? { heightSource: 'plan' } : {}) };
        if (h) heightsRead.push({ type: 'door', h });
        const aSide = isInsideRoom(...P((f0 + f1) / 2).map((v, k) => v + [nx, nz][k] * 0.4)), bSide = isInsideRoom(...P((f0 + f1) / 2).map((v, k) => v - [nx, nz][k] * 0.4));
        walls.push({ from: P(tA).map(r3), to: P(tB).map(r3), thick, type: aSide && bSide ? 'int' : 'ext', level: 0, openings: [opening], provenance: 'vector', locked: true });
        pending.push({ opening, wallIndex: walls.length - 1, center });
        usedCurves.add(A.ci); usedCurves.add(B.ci);
        toVerify.push({ kind: 'opening', reason: `Porte double de ${r2(f1 - f0)} m sans mur coupé dans son plan : support de même épaisseur que les murs voisins ajouté, à confirmer.`, coords: { at: center.map(r3) } });
      }
    }
    for (const g of groups) {
      const { ux, uz, nx, nz } = g.a;
      const off = g.items.reduce((s, p) => s + p.a.offset, 0) / g.items.length;
      const thick = r3(g.items.reduce((s, p) => s + p.w.thick, 0) / g.items.length);
      g.items.sort((p, q) => p.a.tMin - q.a.tMin);
      const chains = [];
      let cur = { t0: g.items[0].a.tMin, t1: g.items[0].a.tMax, gaps: [], coreThick: g.items[0].w.coreThick };
      for (const p of g.items.slice(1)) {
        const gap = p.a.tMin - cur.t1;
        if (gap <= 0.40) { cur.t1 = Math.max(cur.t1, p.a.tMax); continue; }
        if (gap <= 4.0) { cur.gaps.push([cur.t1, p.a.tMin]); cur.t1 = Math.max(cur.t1, p.a.tMax); continue; }
        chains.push(cur);
        cur = { t0: p.a.tMin, t1: p.a.tMax, gaps: [], coreThick: p.w.coreThick };
      }
      chains.push(cur);
      for (const ch of chains) {
        const P = t => [ux * t + nx * off, uz * t + nz * off];
        const wall = {
          from: P(ch.t0).map(r3), to: P(ch.t1).map(r3), thick, type: 'int', level: 0, openings: [], provenance: 'vector', locked: true,
          ...(ch.coreThick ? { coreThick: ch.coreThick } : {})
        };
        // Extérieur si l'un des côtés, au milieu du mur, n'est dans aucune pièce habitable ou couverte.
        const mid = P((ch.t0 + ch.t1) / 2);
        const probe = thick / 2 + 0.3;
        const sideA = isInsideRoom(mid[0] + nx * probe, mid[1] + nz * probe);
        const sideB = isInsideRoom(mid[0] - nx * probe, mid[1] - nz * probe);
        wall.type = sideA && sideB ? 'int' : 'ext';
        const wallIndex = walls.length;
        walls.push(wall);
        for (const [g0, g1] of ch.gaps) {
          const toLocal = pt => ({ t: (pt[0] * ux + pt[1] * uz), o: (pt[0] * nx + pt[1] * nz) - off });
          // Un mur qui croise ou bute sur l'axe occupe une partie de l'interruption : ce n'est pas un vide.
          const solid = [];
          for (const p of infos) {
            if (Math.abs(p.a.ux * ux + p.a.uz * uz) > 0.02) continue;
            const la = toLocal(p.w.from), lb = toLocal(p.w.to);
            if (Math.min(la.o, lb.o) > thick / 2 + 0.1 || Math.max(la.o, lb.o) < -thick / 2 - 0.1) continue;
            const c0 = la.t - p.w.thick / 2, c1 = la.t + p.w.thick / 2;
            if (c1 > g0 + 0.005 && c0 < g1 - 0.005) solid.push([c0, c1]);
          }
          solid.sort((a, b) => a[0] - b[0]);
          let free = subtractIntervals([[g0, g1]], solid);
          const addOpening = (o, s0, s1, minCm) => {
            const c = P((s0 + s1) / 2);
            const opening = { at: r3((s0 + s1) / 2 - ch.t0), w: r3(s1 - s0), h: null, sill: 0, provenance: 'vector', ...o };
            const h = readOpeningHeight(texts, c, ux, uz, Math.round((s1 - s0) * 100), minCm, usedTexts);
            if (h) { opening.h = r2(h); opening.heightSource = 'plan'; heightsRead.push({ type: opening.type, h }); }
            wall.openings.push(opening);
            pending.push({ opening, wallIndex, center: c });
            return opening;
          };
          // Arcs de battement : pivot sur une face du mur ; l'extrémité d'arc posée sur le mur donne le
          // vantail fermé, l'autre le côté d'ouverture.
          const arcs = [];
          curves.forEach((c, ci) => {
            if (usedCurves.has(ci)) return;
            const circ = circleThrough(c.p0, bezierPoint(c, 0.5), c.p3);
            if (!circ || circ.radius < 0.3 || circ.radius > 1.6) return;
            const lc = toLocal(circ.center);
            if (Math.abs(lc.o) > thick / 2 + 0.08) return;
            const l0 = toLocal(c.p0), l3 = toLocal(c.p3);
            const [closed, open] = Math.abs(l0.o - lc.o) <= Math.abs(l3.o - lc.o) ? [l0, l3] : [l3, l0];
            if (Math.abs(closed.o - lc.o) > 0.08 || !isLeafOpen(open.o - lc.o, circ.radius)) return;
            const t0 = Math.min(lc.t, closed.t), t1 = Math.max(lc.t, closed.t);
            const seg = free.find(([a, b]) => t0 >= a - 0.06 && t1 <= b + 0.06);
            if (!seg) return;
            arcs.push({ ci, t0, t1, hingeT: lc.t, closedT: closed.t, side: open.o - lc.o >= 0 ? 1 : -1, seg });
          });
          arcs.sort((p, q) => p.t0 - q.t0);
          const leafGroups = [];
          for (const a of arcs) {
            const last = leafGroups[leafGroups.length - 1];
            // Porte double : deux vantaux dont les extrémités libres se rejoignent.
            if (last && last.arcs.length === 1 && Math.abs(last.arcs[0].closedT - a.closedT) <= 0.1) { last.arcs.push(a); last.t1 = a.t1; } else leafGroups.push({ t0: a.t0, t1: a.t1, arcs: [a], seg: a.seg });
          }
          const doorSpans = [];
          for (const lg of leafGroups) {
            lg.arcs.forEach(x => usedCurves.add(x.ci));
            const s0 = Math.max(lg.seg[0], lg.t0 - DOOR_FRAME), s1 = Math.min(lg.seg[1], lg.t1 + DOOR_FRAME);
            const a0 = lg.arcs[0];
            addOpening({
              type: 'door', hinge: Math.abs(a0.hingeT - s0) <= Math.abs(a0.hingeT - s1) ? 'start' : 'end', side: a0.side,
              ...(lg.arcs.length >= 2 ? { leaves: 2 } : {})
            }, s0, s1, 180);
            doorSpans.push([s0, s1]);
          }
          free = subtractIntervals(free, doorSpans);
          for (const [s0, s1] of free) {
            const width = s1 - s0;
            const center = P((s0 + s1) / 2);
            if (width < 0.02) continue;
            if (width <= 0.4) {
              if (width > 0.06) toVerify.push({ kind: 'opening', reason: `Reste d'interruption de ${r2(width)} m sans trait de coupe, traité comme du mur : à confirmer.`, coords: { at: center.map(r3) } });
              continue;
            }
            // Vitrage : au moins deux traits fins parallèles dans l'épaisseur, couvrant l'interruption.
            const offsets = new Set();
            for (const g2 of thinSegs) {
              const dir = g2.ux * ux + g2.uz * uz;
              if (Math.abs(dir) < 0.999) continue;
              const sOff = g2.offset * (dir >= 0 ? 1 : -1) - off;
              if (Math.abs(sOff) > thick / 2 + 0.02) continue;
              if (Math.min(g2.tMax, s1) - Math.max(g2.tMin, s0) >= width * 0.7) offsets.add(Math.round(sOff * 200));
            }
            if (offsets.size >= 2 && wall.type !== 'int') {
              glazed.push(addOpening({ type: width >= 2.0 ? 'bay' : 'window', sill: null }, s0, s1, 40));
            } else {
              addOpening({ type: 'open' }, s0, s1, 180);
              toVerify.push({
                kind: 'opening',
                reason: offsets.size >= 2
                  ? `Passage intérieur de ${r2(width)} m (traits de linteau ou de seuil, sans battant) : à confirmer.`
                  : `Interruption de ${r2(width)} m sans battant ni vitrage reconnu : passage libre retenu, à confirmer.`,
                coords: { at: center.map(r3) }
              });
            }
          }
        }
      }
    }
    // Sur un plan qui cote ses ouvertures, un « vitrage » sans cote de hauteur n'en est pas un avec certitude
    // (porche, balcon, linteau) : passage libre signalé plutôt qu'une fenêtre à hauteur inventée.
    if (glazed.some(o => o.heightSource === 'plan')) {
      for (const p of pending) {
        if (!glazed.includes(p.opening) || p.opening.heightSource === 'plan') continue;
        p.opening.type = 'open';
        p.opening.sill = 0;
        toVerify.push({ kind: 'opening', reason: `Ouverture de façade de ${r2(p.opening.w)} m sans cote de hauteur (porche, balcon ou vitrage ?) : passage libre retenu, à confirmer.`, coords: { at: p.center.map(r3) } });
      }
    }
    // Portes en bout de mur : pivot à l'extrémité d'un mur, vantail fermé dans le prolongement de son axe
    // jusqu'au mur perpendiculaire. Le mur est prolongé jusqu'à ce mur (le dormant est dans son axe).
    curves.forEach((c, ci) => {
      if (usedCurves.has(ci)) return;
      const circ = circleThrough(c.p0, bezierPoint(c, 0.5), c.p3);
      if (!circ || circ.radius < 0.5 || circ.radius > 1.3) return;
      for (let wi = 0; wi < walls.length; wi++) {
        const wall = walls[wi];
        const dx = wall.to[0] - wall.from[0], dz = wall.to[1] - wall.from[1], L = Math.hypot(dx, dz);
        if (L < 0.2) continue;
        const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
        const loc = pt => ({ t: (pt[0] - wall.from[0]) * ux + (pt[1] - wall.from[1]) * uz, o: (pt[0] - wall.from[0]) * nx + (pt[1] - wall.from[1]) * nz });
        const lc = loc(circ.center);
        if (Math.abs(lc.o) > wall.thick / 2 + 0.08) continue;
        const l0 = loc(c.p0), l3 = loc(c.p3);
        const [closed, open] = Math.abs(l0.o - lc.o) <= Math.abs(l3.o - lc.o) ? [l0, l3] : [l3, l0];
        if (Math.abs(closed.o - lc.o) > 0.08 || !isLeafOpen(open.o - lc.o, circ.radius)) continue;
        // Le vantail fermé (pivot → extrémité) occupe le prolongement du mur, au-delà d'un de ses bouts.
        const lo = Math.min(lc.t, closed.t), hi = Math.max(lc.t, closed.t);
        const atEnd = lo > L - 0.25 && lo < L + 0.35, atStart = hi < 0.25 && hi > -0.35;
        if (!atEnd && !atStart) continue;
        const far = atEnd ? hi : lo;
        // Mur perpendiculaire qui reçoit le vantail.
        let stop = null;
        for (const other of walls) {
          if (other === wall) continue;
          const ox = other.to[0] - other.from[0], oz = other.to[1] - other.from[1], OL = Math.hypot(ox, oz);
          if (OL < 0.2 || Math.abs((ox * ux + oz * uz) / OL) > 0.02) continue;
          const tAxis = (other.from[0] - wall.from[0]) * ux + (other.from[1] - wall.from[1]) * uz;
          const face = atEnd ? tAxis - other.thick / 2 : tAxis + other.thick / 2;
          if (Math.abs(face - far) > 0.25) continue;
          // Le mur perpendiculaire doit passer à hauteur de l'axe prolongé.
          const s0 = (wall.from[0] + ux * tAxis - other.from[0]) * ox / OL + (wall.from[1] + uz * tAxis - other.from[1]) * oz / OL;
          if (s0 < -0.1 || s0 > OL + 0.1) continue;
          if (!stop || Math.abs(face - far) < Math.abs(stop.face - far)) stop = { tAxis, face };
        }
        if (!stop) continue;
        const oldEnd = atEnd ? L : 0;
        const span0 = Math.max(Math.min(oldEnd, stop.face), lo - DOOR_FRAME), span1 = Math.min(Math.max(oldEnd, stop.face), hi + DOOR_FRAME);
        const w = span1 - span0;
        if (w < 0.4) continue;
        usedCurves.add(ci);
        const newEndPt = [wall.from[0] + ux * stop.tAxis, wall.from[1] + uz * stop.tAxis].map(r3);
        const doorMid = (span0 + span1) / 2;
        const center = [wall.from[0] + ux * doorMid, wall.from[1] + uz * doorMid];
        if (atEnd) {
          wall.to = newEndPt;
        } else {
          // Le départ recule : décaler les ouvertures déjà posées.
          wall.from = newEndPt;
          const shift = -stop.tAxis;
          wall.openings.forEach(o => { o.at = r3(o.at + shift); });
        }
        const atNew = atEnd ? doorMid : doorMid - stop.tAxis;
        const door = {
          type: 'door', at: r3(atNew), w: r3(w), h: null, sill: 0,
          hinge: Math.abs(lc.t - span0) <= Math.abs(lc.t - span1) ? 'start' : 'end',
          side: open.o - lc.o >= 0 ? 1 : -1, provenance: 'vector'
        };
        const h = readOpeningHeight(texts, center, ux, uz, Math.round(w * 100), 180, usedTexts);
        if (h) { door.h = r2(h); door.heightSource = 'plan'; heightsRead.push({ type: 'door', h }); }
        wall.openings.push(door);
        pending.push({ opening: door, wallIndex: wi, center: center.map(r3) });
        toVerify.push({ kind: 'opening', reason: `Porte de ${r2(w)} m en bout de mur : mur prolongé jusqu'au mur perpendiculaire, à confirmer.`, coords: { at: center.map(r3) } });
        break;
      }
    });
    // Hauteurs non cotées : celle des portes cotées du même plan, sinon valeur courante signalée.
    const doorH = heightsRead.filter(x => x.type === 'door').map(x => x.h);
    const refDoorH = doorH.length ? doorH.sort((a, b) => a - b)[Math.floor(doorH.length / 2)] : null;
    let defaulted = 0;
    for (const { opening, wallIndex, center } of pending) {
      if (opening.type === 'door') {
        if (!opening.h) { opening.h = refDoorH || 2.1; opening.heightSource = refDoorH ? 'portes cotées du plan' : 'défaut'; defaulted++; }
        doors.push({ wallIndex, ...opening, center: center.map(r3) });
      } else if (opening.type === 'window' || opening.type === 'bay') {
        const lintel = refDoorH || 2.1;
        if (!opening.h) { opening.h = opening.type === 'bay' ? r2(lintel) : 1.2; opening.heightSource = 'défaut'; defaulted++; }
        // Allège : linteau aligné sur la hauteur des portes cotées (pratique courante), signalé.
        opening.sill = r2(Math.max(0, lintel - opening.h));
        opening.sillSource = refDoorH ? 'linteau aligné sur les portes cotées' : 'défaut';
        // Une baie dont la hauteur cotée laisse une allège est une fenêtre, pas une porte-fenêtre.
        if (opening.type === 'bay' && opening.sill > 0.05) opening.type = 'window';
        windows.push({ wallIndex, ...opening, center: center.map(r3) });
      } else if (!opening.h) {
        opening.h = refDoorH || 2.1;
        opening.heightSource = refDoorH ? 'portes cotées du plan' : 'défaut';
        defaulted++;
      }
    }
    if (windows.length) {
      toVerify.push({
        kind: 'opening',
        reason: `Allèges des ${windows.length} fenêtre(s) déduites d'un linteau à ${r2(refDoorH || 2.1)} m${refDoorH ? ' (hauteur des portes cotées)' : ''} : le plan ne les cote pas, à confirmer sur la coupe.`,
        coords: null
      });
    }
    if (defaulted) {
      toVerify.push({ kind: 'opening', reason: `${defaulted} ouverture(s) sans hauteur cotée : hauteur par défaut appliquée, à confirmer.`, coords: null });
    }
    return { walls, doors, windows, toVerify, usedCurves };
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
      // Centre du texte : l'origine d'un nom écrit à la verticale tombe souvent dans le mur voisin.
      const norm = Math.hypot(tr[0], tr[1]) || 1, w = Number(item.width) || 0, h = w ? Number(item.height) || 0 : 0;
      const dx = tr[0] / norm, dy = tr[1] / norm;
      const [x, z] = toPlanCoords(tr[4] + dx * w / 2 - dy * h / 2, tr[5] + dy * w / 2 + dx * h / 2);
      positioned.push({ str, x: r3(x), z: r3(z) });
    }

    const rooms = [];
    const unmatchedTexts = [];
    const mismatches = [];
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
      // Une pièce naît d'un nom de pièce reconnu, jamais d'un texte quelconque enfermé par des traits
      // (cotes, numéros de marches, cartouche) : le reste part en « À vérifier ».
      if (ROOM_HINT_RE.test(tok.str)) {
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
        // Le contour suit l'axe des murs : il dépasse un peu la surface écrite, mais pas de moitié.
        const traced = nearest.polygon ? polygonAreaShoelace(nearest.polygon) : null;
        if (traced && (traced > val * 1.5 || traced < val * 0.8)) mismatches.push({ kind: 'area', roomName: nearest.name, declaredArea: val, reason: `« ${nearest.name} » : ${r2(traced)} m² tracés contre ${r2(val)} m² écrits sur le plan. Contour à vérifier (cloison ou porte manquante ?).`, coords: { at: nearest.center } });
        if (!nearest.area) nearest.area = val;
      } else {
        unmatchedTexts.push(areaTok);
      }
    }

    return { rooms, unmatchedTexts, mismatches };
  }

  /** « 9,00 m » suivi d'un petit « 2 » en exposant : le PDF en fait deux textes, on relit « 9,00 m² ». */
  function joinSquareMetres(items) {
    const drop = new Set();
    const out = items.map((it, i) => {
      if (!/^\d+(?:[.,]\d+)?\s*m$/i.test(String(it?.str || '').trim()) || !Array.isArray(it.transform)) return it;
      const size = Math.hypot(it.transform[0], it.transform[1]);
      const j = items.findIndex((q, k) => k !== i && !drop.has(k) && String(q?.str || '').trim() === '2' && Array.isArray(q.transform)
        && Math.hypot(q.transform[0], q.transform[1]) < size * 0.9
        && Math.hypot(q.transform[4] - it.transform[4], q.transform[5] - it.transform[5]) < (Number(it.width) || size * 4) + size);
      if (j < 0) return it;
      drop.add(j);
      return { ...it, str: `${String(it.str).trim()}²` };
    });
    return out.filter((_it, i) => !drop.has(i));
  }

  const pieceBox = list => bboxOf(list.flatMap(w => [w.from, w.to]));

  /**
   * Coupe la feuille là où aucune ligne verticale (ou horizontale) ne rencontre de mur sur 60 cm : une maison
   * n'a jamais une telle bande vide, deux plans dessinés côte à côte en ont toujours une.
   * @returns {{ axis: 0|1, cuts: number[] } | null}
   */
  function findSheetCuts(pieces) {
    for (const axis of [0, 1]) {
      const spans = pieces.map(w => [Math.min(w.from[axis], w.to[axis]), Math.max(w.from[axis], w.to[axis])]).sort((a, b) => a[0] - b[0]);
      const cuts = [];
      let end = spans[0]?.[1];
      for (const [a, b] of spans.slice(1)) {
        if (a - end >= 0.6) cuts.push((a + end) / 2);
        end = Math.max(end, b);
      }
      if (!cuts.length || cuts.length > 3) continue;
      const parts = [-Infinity, ...cuts, Infinity].slice(0, -1).map((lo, i) => pieces.filter(w => w.from[axis] > lo && w.from[axis] < (cuts[i] ?? Infinity)));
      const boxes = parts.map(pieceBox);
      const size = b => [b.xMax - b.xMin, b.zMax - b.zMin];
      const [w0, d0] = size(boxes[0]);
      // Des étages d'une même maison ont à peu près la même emprise ; un détail ou une annexe, non.
      if (parts.every((p, i) => { const [w, d] = size(boxes[i]); return p.length >= 6 && Math.abs(w / w0 - 1) < 0.2 && Math.abs(d / d0 - 1) < 0.2; })) return { axis, cuts };
    }
    return null;
  }

  /** Étage annoncé par le titre d'un plan (« Plan : RDC », « Étage 1 », « R+2 », « Sous-sol »), ou null. */
  function levelFromTitles(texts) {
    for (const str of texts.filter(t => /\b(plan|titre|niveau)\b/i.test(t))) {
      if (/sous[\s-]*sol/i.test(str)) return -1;
      if (/\brdc\b|rez[\s-]*de/i.test(str)) return 0;
      const n = str.match(/r\s*\+\s*(\d)|(?:[ée]tage|niveau)\s*(\d)|(\d)\s*(?:er|e|[èe]me)\s*[ée]tage/i);
      if (n) return Number(n[1] || n[2] || n[3]);
      if (/[ée]tage/i.test(str)) return 1;
    }
    return null;
  }

  /** Décalage qui superpose le plus de longueur de murs entre deux étages, autour de l'écart de leurs emprises. */
  function alignShift(base, other) {
    const boxA = pieceBox(base), boxB = pieceBox(other);
    return [0, 1].map(k => {
      const lines = list => list.map(wallInfo).filter(i => i && Math.abs(k ? i.uz : i.ux) < 0.02).map(i => ({ v: k ? (i.z1 + i.z2) / 2 : (i.x1 + i.x2) / 2, len: i.len }));
      const A = lines(base), B = lines(other), guess = k ? boxA.zMin - boxB.zMin : boxA.xMin - boxB.xMin;
      let best = { d: guess, score: 0 };
      for (const a of A) for (const b of B) {
        const d = a.v - b.v;
        if (Math.abs(d - guess) > 2.5) continue;
        let score = 0;
        for (const p of A) for (const q of B) if (Math.abs(p.v - q.v - d) < 0.03) score += Math.min(p.len, q.len);
        if (score > best.score + 1e-6) best = { d, score };
      }
      return best.d;
    });
  }

  /** Plusieurs étages sur une feuille : chaque plan est lu seul, puis superposé au premier. */
  function extractSheet(input, sheet) {
    const { axis, cuts, cutLw } = sheet, limits = [-Infinity, ...cuts, Infinity];
    const parts = cuts.concat(Infinity).map((hi, i) => extract({ ...input, region: { axis, lo: limits[i], hi, cutLw } }));
    const titles = parts.map(p => p.regionLevel);
    const known = titles.every(l => l !== null) && new Set(titles).size === titles.length;
    const levels = known ? titles : parts.map((_p, i) => i);
    const order = parts.map((p, i) => ({ p, level: levels[i] })).sort((a, b) => a.level - b.level);
    // Un sous-sol est le niveau 0 de la maquette ArchiCam : les niveaux se comptent depuis le plus bas.
    const lowest = Math.min(0, order[0].level), base = order[0].p.walls;
    const out = { ...order[0].p, walls: [], doors: [], windows: [], columns: [], rooms: [], stairs: [], steps: undefined, furniture: undefined, toVerify: [], floors: [] };
    for (const { p, level: declared } of order) {
      const level = declared - lowest, [dx, dz] = p.walls === base ? [0, 0] : alignShift(base, p.walls);
      const at = pt => [r3(pt[0] + dx), r3(pt[1] + dz)], offset = out.walls.length;
      const opening = o => ({ ...o, level, wallIndex: o.wallIndex + offset, ...(o.center ? { center: at(o.center) } : {}) });
      out.walls.push(...p.walls.map(w => ({ ...w, level, from: at(w.from), to: at(w.to) })));
      out.doors.push(...p.doors.map(opening));
      out.windows.push(...p.windows.map(opening));
      out.columns.push(...p.columns.map(c => ({ ...c, level, x: r3(c.x + dx), z: r3(c.z + dz) })));
      if (p.steps) (out.steps ||= []).push(...p.steps.map(s => ({ ...s, level, from: at(s.from), to: at(s.to) })));
      if (p.furniture) (out.furniture ||= []).push(...p.furniture.map(f => ({ ...f, level, x: r3(f.x + dx), z: r3(f.z + dz) })));
      out.stairs.push(...p.stairs.map(s => ({ ...s, level, path: s.path.map(at), xMin: r3(s.xMin + dx), xMax: r3(s.xMax + dx), zMin: r3(s.zMin + dz), zMax: r3(s.zMax + dz) })));
      out.rooms.push(...p.rooms.map(r => ({
        ...r, level, center: r.center && at(r.center),
        ...(r.bounds ? { bounds: { xMin: r3(r.bounds.xMin + dx), xMax: r3(r.bounds.xMax + dx), zMin: r3(r.bounds.zMin + dz), zMax: r3(r.bounds.zMax + dz) } } : {}),
        ...(r.polygon ? { polygon: r.polygon.map(at), poly: r.polygon.map(at) } : {})
      })));
      out.toVerify.push(...p.toVerify.filter(v => v.kind !== 'scale' || p === order[0].p).map(v => ({
        ...v, level,
        ...(v.coords ? { coords: Object.fromEntries(Object.entries(v.coords).map(([k, pt]) => [k, at(pt)])) } : {})
      })));
      out.floors.push({ level, walls: p.walls.length, rooms: p.rooms.length, title: known });
    }
    out.toVerify.unshift({
      kind: 'floors',
      reason: `${parts.length} plans sur cette feuille, lus comme ${parts.length} étages superposés (${known ? 'd’après leurs titres' : 'dans l’ordre de la feuille, sans titre reconnu'}) : vérifiez l’ordre et l’alignement.`,
      coords: null
    });
    const total = k => parts.reduce((n, p) => n + (Number(p.stats[k]) || 0), 0);
    out.stats = { ...order[0].p.stats, ...Object.fromEntries(['walls', 'doors', 'windows', 'columns', 'rooms'].map(k => [k, total(k)])), toVerify: out.toVerify.length, floors: parts.length };
    delete out.drawingBox;
    delete out.regionLevel;
    return out;
  }

  /**
   * Ferme les pièces : une extrémité de mur va jusqu'à l'axe du mur perpendiculaire qu'elle touche ; une extrémité
   * libre est prolongée jusqu'au mur d'en face (2,2 m au plus), avec un passage libre à confirmer.
   */
  function closeWallEnds(walls, toVerify) {
    for (const w of walls) for (const end of ['to', 'from']) {
      const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
      if (L < 0.2) continue;
      const sg = end === 'to' ? 1 : -1, ux = sg * (w.to[0] - w.from[0]) / L, uz = sg * (w.to[1] - w.from[1]) / L, p = w[end];
      let hit = null;
      for (const o of walls) {
        if (o === w) continue;
        const ox = o.to[0] - o.from[0], oz = o.to[1] - o.from[1], OL = Math.hypot(ox, oz);
        if (OL < 0.2 || Math.abs(ox * ux + oz * uz) / OL > 0.02) continue;
        const t = (o.from[0] - p[0]) * ux + (o.from[1] - p[1]) * uz; // de l'extrémité à l'axe du mur d'en face
        const s = ((p[0] - o.from[0]) * ox + (p[1] - o.from[1]) * oz) / OL;
        if (s < -0.2 || s > OL + 0.2 || t < -0.12) continue;
        if (!hit || t < hit.t) hit = { t, half: o.thick / 2 };
      }
      const reach = L < 0.5 ? 1 : 2.2;
      if (!hit || hit.t > reach + hit.half || Math.abs(hit.t) < 0.002) continue;
      const gap = hit.t - hit.half;
      w[end] = [r3(p[0] + ux * hit.t), r3(p[1] + uz * hit.t)];
      if (end === 'from') w.openings.forEach(o => { o.at = r3(o.at + hit.t); });
      if (gap <= 0.4) continue;
      const at = end === 'to' ? L + gap / 2 : hit.half + gap / 2;
      w.openings.push({ type: 'open', at: r3(at), w: r3(gap), h: 2.1, sill: 0, provenance: 'vector', heightSource: 'défaut' });
      toVerify.push({ kind: 'opening', reason: `Passage de ${r2(gap)} m entre un bout de mur et le mur d'en face, sans battant reconnu : passage libre retenu, à confirmer.`, coords: { at: [r3(p[0] + ux * gap / 2), r3(p[1] + uz * gap / 2)] } });
    }
  }

  /**
   * Forme de l'escalier d'après le chemin des numéros : sens de la première volée, côté de la seconde, et marches
   * tournantes quand des numéros sont écrits entre les deux volées (sinon c'est un palier). Forme inconnue : rien.
   */
  function stairShape(path) {
    const step = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1]; return Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz)]; };
    const up = step(path[0], path[1]), end = step(path.at(-2), path.at(-1)), dir = up[0] ? (up[0] > 0 ? '+x' : '-x') : (up[1] > 0 ? '+z' : '-z');
    // travers : même repère que HouseAuto.stairGeometry (v croissant), la première volée est en v = 0
    const v = { '-x': p => -p[1], '+x': p => p[1], '-z': p => p[0], '+z': p => -p[0] }[dir], across = path.map(p => v(p) - v(path[0])), width = across.at(-1);
    if (up[0] === -end[0] && up[1] === -end[1] && Math.abs(width) > 0.5) {
      const turning = across.filter(a => a / width > 0.12 && a / width < 0.88).length;
      return { stairType: turning >= 2 ? 'returnWinder' : 'return', dir, ...(width < 0 ? { mirror: true } : {}) };
    }
    return up[0] === end[0] && up[1] === end[1] && across.every(a => Math.abs(a) < 0.3) ? { stairType: 'straight', dir } : {};
  }

  /**
   * Cloison fine (3 à 8 cm) entre les deux volées d'un escalier : trop mince pour la lecture des murs, elle est
   * pourtant dessinée au trait de coupe et sépare les pièces de part et d'autre (placard ou magasin sous l'escalier).
   */
  function addStairPartitions(cutLines, walls, stairs, toVerify) {
    for (const s of stairs) for (const axis of [0, 1]) {
      const o = 1 - axis, box = [[s.xMin, s.xMax], [s.zMin, s.zMax]], at = l => [[l.x1, l.z1], [l.x2, l.z2]];
      const lines = cutLines.map(at).filter(([p, q]) => Math.abs(p[axis] - q[axis]) < 0.01 && p[axis] > box[axis][0] + 0.3 && p[axis] < box[axis][1] - 0.3)
        .map(([p, q]) => ({ c: p[axis], lo: Math.min(p[o], q[o]), hi: Math.max(p[o], q[o]) })).filter(l => l.hi - l.lo > 0.8 && l.lo < box[o][1] && l.hi > box[o][0]);
      for (const a of lines) for (const b of lines) {
        const thick = b.c - a.c, lo = Math.max(a.lo, b.lo), hi = Math.min(a.hi, b.hi);
        if (thick < 0.03 || thick > WALL_MIN_THICK || hi - lo < 0.8) continue;
        const c = (a.c + b.c) / 2, pt = v => (axis ? [r3(v), r3(c)] : [r3(c), r3(v)]);
        // Un bout au moins touche un mur : la cloison va alors jusqu'à son axe.
        const reach = v => walls.map(w => ({ w, d: Math.abs((w.from[o] + w.to[o]) / 2 - v) })).filter(({ w, d }) => Math.abs(w.from[o] - w.to[o]) < 0.03 && d < w.thick / 2 + 0.05 && c > Math.min(w.from[axis], w.to[axis]) - 0.05 && c < Math.max(w.from[axis], w.to[axis]) + 0.05).sort((x, y) => x.d - y.d)[0];
        const [p, q] = [reach(lo), reach(hi)];
        if (!p && !q) continue;
        walls.push({ from: pt(p ? (p.w.from[o] + p.w.to[o]) / 2 : lo), to: pt(q ? (q.w.from[o] + q.w.to[o]) / 2 : hi), thick: r3(thick), type: 'int', level: 0, provenance: 'vector', openings: [] });
        toVerify.push({ kind: 'wall', reason: `Cloison fine de ${r2(thick * 100)} cm lue au milieu de l'escalier : à confirmer.`, coords: { at: pt((lo + hi) / 2) } });
      }
    }
  }

  /**
   * Une pièce ouverte sur l'espace au pied (ou sous l'arrivée) d'un escalier le comprend : le plan n'y écrit aucun
   * nom. Le contour passe par le passage libre et s'arrête aux marches.
   */
  function extendRoomsToStairs(rooms, walls, stairs) {
    const flat = walls.map(w => (Math.abs(w.from[0] - w.to[0]) < 0.03 ? { k: 0, c: (w.from[0] + w.to[0]) / 2, lo: Math.min(w.from[1], w.to[1]), hi: Math.max(w.from[1], w.to[1]) } : Math.abs(w.from[1] - w.to[1]) < 0.03 ? { k: 1, c: (w.from[1] + w.to[1]) / 2, lo: Math.min(w.from[0], w.to[0]), hi: Math.max(w.from[0], w.to[0]) } : null)).filter(Boolean);
    // Un bord décalé de quelques centimètres (deux murs presque alignés) est redressé sur le mur qui le porte.
    const squared = poly => {
      const pts = poly.map(p => [...p]);
      pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; for (const k of [0, 1]) { const d = Math.abs(p[k] - q[k]); if (d > 0 && d < 0.1 && Math.abs(p[1 - k] - q[1 - k]) > 0.4) p[k] = q[k] = [p[k], q[k]].find(v => flat.some(f => f.k === k && Math.abs(f.c - v) < 0.005)) ?? p[k]; } });
      return pts;
    };
    const inRoom = p => rooms.find(r => r.polygon && pointInPoly(r.polygon, p[0], p[1]));
    for (const w of walls) for (const o of w.openings) {
      if (o.type !== 'open') continue;
      const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1, u = [(w.to[0] - w.from[0]) / L, (w.to[1] - w.from[1]) / L], m = [w.from[0] + u[0] * o.at, w.from[1] + u[1] * o.at];
      for (const sg of [1, -1]) {
        const p = [m[0] - sg * u[1] * 0.3, m[1] + sg * u[0] * 0.3], room = inRoom([2 * m[0] - p[0], 2 * m[1] - p[1]]);
        if (!room || inRoom(p) || stairs.some(s => p[0] > s.xMin && p[0] < s.xMax && p[1] > s.zMin && p[1] < s.zMax)) continue;
        const lines = [...flat, ...stairs.flatMap(s => [[0, s.xMin, s.zMin, s.zMax], [0, s.xMax, s.zMin, s.zMax], [1, s.zMin, s.xMin, s.xMax], [1, s.zMax, s.xMin, s.xMax]].map(([k, c, lo, hi]) => ({ k, c, lo, hi, stair: true })))];
        const side = (k, dir) => lines.filter(l => l.k === k && p[1 - k] > l.lo - 0.02 && p[1 - k] < l.hi + 0.02 && (l.c - p[k]) * dir > 0).sort((a, b) => (a.c - b.c) * dir)[0];
        const box = [side(0, -1), side(0, 1), side(1, -1), side(1, 1)];
        if (box.some(b => !b) || !box.some(b => b.stair)) continue;
        const [x0, x1, z0, z1] = box.map(b => b.c);
        if ((x1 - x0) * (z1 - z0) > 6) continue;
        const outline = squared(room.polygon);
        if (!isRectilinear(outline)) continue;
        const merged = unionRectilinear([outline, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]]);
        if (!merged || merged.length < 4) continue;
        // La pièce voisine partage le bord redressé : ses sommets suivent, sinon les deux se chevaucheraient.
        room.polygon.forEach((a, i) => {
          if (a[0] === outline[i][0] && a[1] === outline[i][1]) return;
          for (const other of rooms) if (other !== room && other.polygon) other.poly = other.polygon = other.polygon.map(q => (Math.hypot(q[0] - a[0], q[1] - a[1]) < 0.02 ? [r3(outline[i][0]), r3(outline[i][1])] : q));
        });
        const poly = cleanPolygon(merged.map(([x, z]) => [r3(x), r3(z)])), b = bboxOf(poly);
        Object.assign(room, { polygon: poly, poly, bounds: { xMin: r3(b.xMin), xMax: r3(b.xMax), zMin: r3(b.zMin), zMax: r3(b.zMax) }, area: r2(polygonAreaShoelace(poly)) });
      }
    }
  }

  /**
   * Escalier lu par ses marches numérotées (1, 2, 3… N) : la suite des numéros donne l'emprise, le nombre de
   * marches et le sens de la montée. Sans numéros, rien n'est deviné.
   */
  function detectStairs(texts, walls, thin = []) {
    const numbers = texts.filter(t => /^\d{1,2}$/.test(t.str)).map(t => ({ n: Number(t.str), x: t.x, z: t.z }));
    const stairs = [];
    for (const first of numbers.filter(t => t.n === 1)) {
      const path = [first];
      for (;;) {
        const last = path.at(-1);
        const next = numbers.filter(t => t.n === last.n + 1).map(t => ({ t, d: Math.hypot(t.x - last.x, t.z - last.z) })).filter(o => o.d > 0.1 && o.d < 1).sort((a, b) => a.d - b.d)[0];
        if (!next) break;
        path.push(next.t);
      }
      if (path.length < 8) continue;
      const box = { xMin: Math.min(...path.map(p => p.x)), xMax: Math.max(...path.map(p => p.x)), zMin: Math.min(...path.map(p => p.z)), zMax: Math.max(...path.map(p => p.z)) };
      // Les numéros sont écrits dans les marches : la cage va jusqu'à la face des murs voisins.
      const reach = (side, axis) => {
        const v = box[side], sg = side.endsWith('Max') ? 1 : -1, lo = box[axis ? 'xMin' : 'zMin'], hi = box[axis ? 'xMax' : 'zMax'];
        const near = walls.map(w => ({ w, i: wallInfo(w) })).filter(({ i }) => i && Math.abs(axis ? i.uz : i.ux) < 0.02).map(({ w }) => {
          const k = axis ? 1 : 0, o = 1 - k, a = Math.min(w.from[o], w.to[o]), b = Math.max(w.from[o], w.to[o]);
          return { gap: sg * ((w.from[k] + w.to[k]) / 2 - v) - w.thick / 2, over: Math.min(b, hi) - Math.max(a, lo) };
        }).filter(c => c.gap > 0 && c.gap < 0.9 && c.over > (hi - lo) * 0.4).sort((a, b) => a.gap - b.gap)[0];
        if (near) return r3(v + sg * near.gap);
        // Côté ouvert : le nez de la première marche, trait fin juste après son numéro.
        const nose = thin.filter(s => Math.abs(axis ? s.z1 - s.z2 : s.x1 - s.x2) < 0.01).map(s => ({ gap: sg * ((axis ? s.z1 : s.x1) - v), over: Math.min(Math.max(axis ? s.x1 : s.z1, axis ? s.x2 : s.z2), hi) - Math.max(Math.min(axis ? s.x1 : s.z1, axis ? s.x2 : s.z2), lo) }))
          .filter(c => c.gap > 0.03 && c.gap < 0.25 && c.over > (hi - lo) * 0.3).sort((a, b) => a.gap - b.gap)[0];
        return r3(v + sg * (nose ? nose.gap : 0.12));
      };
      stairs.push({ steps: path.length, ...stairShape(path.map(p => [p.x, p.z])), path: path.map(p => [p.x, p.z]), xMin: reach('xMin', 0), xMax: reach('xMax', 0), zMin: reach('zMin', 1), zMax: reach('zMax', 1) });
    }
    return stairs;
  }

  /**
   * Deux noms dans un même contour (« SEJOUR » et « Hall » reliés par une porte pliante) : la limite manquante est
   * le prolongement le plus court d'un mur jusqu'au mur d'en face qui les sépare. Elle devient un passage à confirmer.
   */
  function splitSharedRooms(readRooms, walls, toVerify) {
    let res = readRooms(walls);
    for (let turn = 0; turn < 4; turn++) {
      const shape = r => (r.polygon ? JSON.stringify(r.polygon) : null);
      const first = res.rooms.find((r, i) => shape(r) && res.rooms.some((o, j) => j > i && shape(o) === shape(r)));
      if (!first) break;
      const names = res.rooms.filter(r => shape(r) === shape(first)).map(r => r.name), options = [];
      for (const w of walls) for (const end of ['from', 'to']) {
        const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), sg = end === 'to' ? 1 : -1;
        if (L < 0.5) continue;
        const ux = sg * (w.to[0] - w.from[0]) / L, uz = sg * (w.to[1] - w.from[1]) / L, p = w[end];
        for (const o of walls) {
          const ox = o.to[0] - o.from[0], oz = o.to[1] - o.from[1], OL = Math.hypot(ox, oz);
          if (o === w || OL < 0.5 || Math.abs(ox * ux + oz * uz) / OL > 0.02) continue;
          const t = (o.from[0] - p[0]) * ux + (o.from[1] - p[1]) * uz, at = ((p[0] - o.from[0]) * ox + (p[1] - o.from[1]) * oz) / OL;
          if (t > 0.5 && t < 2.6 && at > -0.1 && at < OL + 0.1) options.push({ w, end, t, ux, uz, half: o.thick / 2 });
        }
      }
      let done = false;
      for (const { w, end, t, ux, uz, half } of options.sort((a, b) => a.t - b.t)) {
        const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), old = [...w[end]], p = [r3(old[0] + ux * t), r3(old[1] + uz * t)];
        w[end] = p;
        const next = readRooms(walls), mine = next.rooms.filter(r => names.includes(r.name));
        if (mine.every(shape) && new Set(mine.map(shape)).size > 1 && next.rooms.filter(shape).length >= res.rooms.filter(shape).length) {
          if (end === 'from') w.openings.forEach(o => { o.at = r3(o.at + t); });
          const gap = r3(t - half - w.thick / 2);
          w.openings.push({ type: 'open', at: r3(end === 'to' ? L + w.thick / 2 + gap / 2 : half + gap / 2), w: gap, h: 2.1, sill: 0, provenance: 'vector', heightSource: 'défaut' });
          toVerify.push({ kind: 'opening', reason: `Limite entre « ${names.join(' » et « ')} » placée dans le prolongement d'un mur, avec un passage de ${r2(gap)} m : à confirmer.`, coords: { at: [r3(old[0] + ux * t / 2), r3(old[1] + uz * t / 2)] } });
          res = next; done = true;
          break;
        }
        w[end] = old;
      }
      if (!done) break;
    }
    return res;
  }

  /** Une lecture par étage, pour les valider l'un après l'autre dans l'éditeur. Une feuille simple rend un seul élément. */
  function splitFloors(result) {
    if (!(result?.floors?.length > 1)) return [{ level: 0, result }];
    return result.floors.map(({ level }) => {
      const mine = list => (list || []).filter(x => (x.level || 0) === level);
      const kept = result.walls.map((w, i) => (w.level === level ? i : -1)).filter(i => i >= 0);
      const index = list => mine(list).map(o => ({ ...o, wallIndex: kept.indexOf(o.wallIndex) }));
      const { floors, ...rest } = result;
      return { level, result: { ...rest, walls: mine(result.walls), rooms: mine(result.rooms), columns: mine(result.columns), stairs: mine(result.stairs), steps: mine(result.steps), furniture: mine(result.furniture), doors: index(result.doors), windows: index(result.windows), toVerify: result.toVerify.filter(v => v.level === undefined || v.level === level) } };
    });
  }

  const OUTDOOR_RE = /terrasse|v[ée]randa|balcon|porche|perron|loggia|pergola/i;
  /**
   * Vérandas, terrasses et balcons : leur bord n'est pas un mur mais un trait fin. Depuis chaque nom de pièce
   * extérieure, on cherche le premier trait ou mur dans les quatre directions ; les traits parallèles qui suivent
   * le bord tous les 22 à 45 cm sont des marches. Les lignes de cote sont écartées par le nombre écrit à côté.
   * Rend les bords (à l'axe, comme des murs) et les marches ; un « mur » lu sur un bord ouvert est coupé.
   */
  function readOutdoors({ walls, thin, texts, openings, toVerify }) {
    const edges = [], steps = [], labels = texts.filter(t => OUTDOOR_RE.test(t.str));
    if (!labels.length) return { edges, steps };
    const numbers = texts.map(t => ({ ...t, v: /^\d{1,2}[.,]\d{1,2}$/.test(t.str) ? Number(t.str.replace(',', '.')) : /^\d{2,3}$/.test(t.str) ? Number(t.str) / 100 : null })).filter(t => t.v);
    // horiz : trait le long de x, à la profondeur f ; sinon le long de z, à l'abscisse f
    const flat = (x1, z1, x2, z2) => (Math.abs(z1 - z2) < 0.01 ? { horiz: true, f: (z1 + z2) / 2, lo: Math.min(x1, x2), hi: Math.max(x1, x2) } : Math.abs(x1 - x2) < 0.01 ? { horiz: false, f: (x1 + x2) / 2, lo: Math.min(z1, z2), hi: Math.max(z1, z2) } : null);
    // Jusqu'à 3 m des murs, et jamais plus long que la maison : le cadre de la feuille est toujours plus grand.
    const box = bboxOf(walls.flatMap(w => [w.from, w.to]));
    const inReach = l => { const [a, b, c, d] = l.horiz ? [box.xMin, box.xMax, box.zMin, box.zMax] : [box.zMin, box.zMax, box.xMin, box.xMax]; return l.hi - l.lo < b - a + 0.6 && l.lo > a - 3 && l.hi < b + 3 && l.f > c - 3 && l.f < d + 3; };
    const lines = thin.map(s => flat(s.x1, s.z1, s.x2, s.z2)).filter(l => l && l.hi - l.lo >= 0.8 && inReach(l) && !numbers.some(t => {
      const L = l.hi - l.lo, [u, v] = l.horiz ? [t.x, t.z] : [t.z, t.x];
      return Math.abs(v - l.f) < 0.35 && Math.abs(u - (l.lo + l.hi) / 2) < L * 0.3 + 0.1 && t.v > L - 0.05 && t.v < L + 0.6;
    }));
    const bands = () => walls.map(w => ({ w, l: flat(w.from[0], w.from[1], w.to[0], w.to[1]) })).filter(b => b.l);
    const at = (b, u) => { const forward = b.l.horiz ? b.w.from[0] <= b.w.to[0] : b.w.from[1] <= b.w.to[1]; return forward ? u - b.l.lo : b.l.hi - u; };
    const found = [];
    for (const t of labels) for (const horiz of [true, false]) for (const sg of [1, -1]) {
      const [u, v] = horiz ? [t.x, t.z] : [t.z, t.x], ahead = f => (f - v) * sg;
      const wall = bands().filter(b => b.l.horiz === horiz && u > b.l.lo - 0.05 && u < b.l.hi + 0.05 && ahead(b.l.f) > 0).sort((a, b) => ahead(a.l.f) - ahead(b.l.f))[0];
      const line = lines.filter(l => l.horiz === horiz && u > l.lo && u < l.hi && ahead(l.f) > 0.15).sort((a, b) => ahead(a.f) - ahead(b.f))[0];
      if (!line) continue;
      const hole = wall && wall.w.openings.find(o => o.type === 'open' && o.w > 1.2 && Math.abs(at(wall, u) - o.at) < o.w / 2);
      const onFace = wall && Math.abs(Math.abs(line.f - wall.l.f) - wall.w.thick / 2) < 0.04;
      if (wall && !(ahead(line.f) < ahead(wall.l.f) - 0.12 || (hole && onFace))) continue;
      if (hole && onFace) {
        // Le « mur » continuait par-dessus la véranda : il s'arrête de part et d'autre.
        const w = wall.w, L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), p = d => [r3(w.from[0] + (w.to[0] - w.from[0]) * d / L), r3(w.from[1] + (w.to[1] - w.from[1]) * d / L)];
        const a = hole.at - hole.w / 2, b = hole.at + hole.w / 2, index = walls.indexOf(w), rest = { ...w, from: p(b), openings: w.openings.filter(o => o.at > b).map(o => ({ ...o, at: r3(o.at - b) })) };
        for (const o of openings) if (o.wallIndex === index && o.at > b) { o.wallIndex = walls.length; o.at = r3(o.at - b); }
        w.to = p(a); w.openings = w.openings.filter(o => o.at < a);
        if (L - b > 0.1) walls.push(rest);
      }
      if (!found.some(e => e.line === line)) found.push({ line, sg });
    }
    for (const { line, sg } of found) {
      // Le bord dessiné est le nu extérieur : on le ramène à l'axe des murs, dont il prolonge souvent la face.
      const host = bands().find(b => b.l.horiz === line.horiz && Math.abs((line.f - b.l.f) * sg - b.w.thick / 2) < 0.04);
      const f = host ? host.l.f : line.f - sg * 0.075, point = u => (line.horiz ? [r3(u), r3(f)] : [r3(f), r3(u)]);
      let free = [[line.lo, line.hi]];
      for (const b of bands()) if (b.l.horiz === line.horiz && Math.abs(b.l.f - f) < 0.1) free = free.flatMap(([lo, hi]) => [[lo, Math.min(hi, b.l.lo)], [Math.max(lo, b.l.hi), hi]].filter(([p, q]) => q - p > 0.3));
      for (const [lo, hi] of free) edges.push({ from: point(lo), to: point(hi), thick: 0.15, openings: [], horiz: line.horiz, f, lo, hi, sg });
      // Marches : traits de même longueur, à pas régulier, vers l'extérieur.
      let last = line.f, count = 0, depth = 0;
      for (;;) {
        const next = lines.filter(l => l.horiz === line.horiz && (l.f - last) * sg > 0.22 && (l.f - last) * sg < 0.45 && Math.abs(l.lo - line.lo) < 0.4 && Math.abs(l.hi - line.hi) < 0.4).sort((a, b) => (a.f - b.f) * sg)[0];
        if (!next) break;
        depth += (next.f - last) * sg; last = next.f; count++;
      }
      if (count) {
        const q = u => (line.horiz ? [r3(u), r3(line.f)] : [r3(line.f), r3(u)]);
        steps.push({ from: q(line.lo), to: q(line.hi), out: line.horiz ? [0, sg] : [sg, 0], count, depth: r2(depth / count), level: 0, provenance: 'vector' });
        toVerify.push({ kind: 'segment', reason: `${count} marche(s) extérieure(s) de ${r2(depth / count)} m lue(s) devant un sol extérieur : à confirmer.`, coords: { at: q((line.lo + line.hi) / 2) } });
      }
    }
    // Chaque bord rejoint l'axe du mur ou du bord perpendiculaire le plus proche, pour fermer le contour.
    const cross = [...bands().map(b => b.l), ...edges.map(e => ({ horiz: e.horiz, f: e.f, lo: e.lo, hi: e.hi }))];
    for (const e of edges) for (const end of ['lo', 'hi']) {
      const c = cross.filter(l => l.horiz !== e.horiz && Math.abs(l.f - e[end]) < 0.35 && e.f > l.lo - 0.35 && e.f < l.hi + 0.35).sort((a, b) => Math.abs(a.f - e[end]) - Math.abs(b.f - e[end]))[0];
      if (c) e[end === 'lo' ? 'from' : 'to'] = e.horiz ? [r3(c.f), r3(e.f)] : [r3(e.f), r3(c.f)];
    }
    return { edges, steps };
  }

  /**
   * Petits rectangles isolés (30 × 10 cm…) : poteaux de véranda ou de terrasse, pas des murs.
   * Les pièces rapprochées (poteau jumelé) donnent un seul poteau.
   */
  function takePosts(pieces) {
    const len = w => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
    const mid = w => [(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2];
    const long = pieces.filter(w => len(w) > 0.45);
    const toWall = (p, w) => { const L = len(w), t = Math.max(0, Math.min(1, ((p[0] - w.from[0]) * (w.to[0] - w.from[0]) + (p[1] - w.from[1]) * (w.to[1] - w.from[1])) / (L * L))); return Math.hypot(p[0] - w.from[0] - t * (w.to[0] - w.from[0]), p[1] - w.from[1] - t * (w.to[1] - w.from[1])); };
    // Trumeau : dans l'axe d'un mur, à une baie de distance (de proche en proche). Ce n'est pas un poteau.
    const inLine = (w, l) => {
      const a = wallInfo(l), b = wallInfo(w);
      return a && b && Math.abs(a.ux * b.ux + a.uz * b.uz) > 0.999 && Math.abs((l.from[0] - w.from[0]) * b.nx + (l.from[1] - w.from[1]) * b.nz) < 0.04
        && Math.max(a.tMin, b.tMin) - Math.min(a.tMax, b.tMax) < 1.4;
    };
    const kept = [...long];
    let alone = pieces.filter(w => len(w) <= 0.45 && long.every(l => toWall(mid(w), l) > 0.6));
    // Deux petits rectangles parallèles côte à côte forment un poteau jumelé, même dans l'axe d'un mur.
    const twin = (w, o) => {
      const a = wallInfo(w), b = wallInfo(o);
      return w !== o && a && b && Math.abs(a.ux * b.ux + a.uz * b.uz) > 0.999 && Math.abs(len(w) - len(o)) < 0.05
        && Math.abs((mid(o)[0] - mid(w)[0]) * a.ux + (mid(o)[1] - mid(w)[1]) * a.uz) < 0.05 && Math.hypot(mid(o)[0] - mid(w)[0], mid(o)[1] - mid(w)[1]) < 0.35;
    };
    const twins = new Set(alone.filter(w => alone.some(o => twin(w, o))));
    for (;;) {
      const piers = alone.filter(w => !twins.has(w) && kept.some(l => inLine(w, l)));
      if (!piers.length) break;
      kept.push(...piers);
      alone = alone.filter(w => !piers.includes(w));
    }
    const groups = [];
    for (const w of alone) {
      const g = groups.find(x => x.some(o => Math.hypot(mid(o)[0] - mid(w)[0], mid(o)[1] - mid(w)[1]) < 0.4));
      if (g) g.push(w); else groups.push([w]);
    }
    const posts = groups.map(g => {
      const b = pieceBox(g), x = r3((b.xMin + b.xMax) / 2), z = r3((b.zMin + b.zMax) / 2);
      // Section réelle de chaque montant, repérée depuis le centre du poteau.
      const parts = g.map(w => { const a = wallInfo(w), along = Math.abs(a.ux) > 0.7, t = w.thick || 0.1; return { dx: r3(mid(w)[0] - x), dz: r3(mid(w)[1] - z), w: r2(along ? len(w) : t), d: r2(along ? t : len(w)) }; });
      return { x, z, size: r2(Math.max(0.15, ...g.map(len))), parts, level: 0, provenance: 'vector' };
    });
    return { walls: pieces.filter(w => !alone.includes(w)), posts };
  }

  /**
   * Extraction vectorielle complète d'une page PDF à partir de `operatorList` + `textContent`.
   * @param {{ operatorList, textContent, pageHeightPt?, ops?, confirmedScale?, ptsPerMeter? }} input
   */
  function extract(input = {}) {
    const { operatorList, textContent = { items: [] }, pageHeightPt = null, ops = DEFAULT_OPS, confirmedScale = null, ptsPerMeter = null, region = null } = input;
    const textItems = joinSquareMetres(Array.isArray(textContent) ? textContent : (textContent?.items || []));
    const scaleProposal = detectScaleProposal(textItems);
    const toVerify = [];
    const parsed = parseOperatorList(operatorList, ops);
    // Échelle réelle mesurée sur les cotes du dessin (indépendante du cartouche).
    const measuredScale = measureScaleFromDimensions(parsed.segments, textItems);
    const ecart = ppm => measuredScale ? Math.abs(ppm / measuredScale.ptsPerMeter - 1) : 0;
    const raisonMesure = (annoncee) => `Échelle mesurée sur ${measuredScale.votes} cotes du plan : ${measuredScale.label}${annoncee ? `, au lieu de ${annoncee} annoncé (PDF probablement réduit ou agrandi à l'impression)` : ''} — vérifiez une longueur réelle dans l'éditeur.`;

    let activePtsPerMeter = null;
    let scaleConfirmed = false;
    let scaleSource = null;

    if (confirmedScale && confirmedScale.confirmed && Number.isFinite(confirmedScale.ptsPerMeter) && confirmedScale.ptsPerMeter > 0) {
      // Cote témoin ou calibrage de l'architecte : son choix prime, on signale seulement un désaccord avec les cotes.
      activePtsPerMeter = confirmedScale.ptsPerMeter;
      scaleConfirmed = true;
      scaleSource = 'confirmée';
      if (confirmedScale.consistent === false && confirmedScale.warning) {
        toVerify.push({ kind: 'scale', reason: confirmedScale.warning, coords: null });
      }
      if (ecart(activePtsPerMeter) > 0.04) {
        toVerify.push({ kind: 'scale', reason: `L'échelle confirmée ne concorde pas avec les ${measuredScale.votes} cotes du plan (${measuredScale.label}) : vérifiez la cote témoin.`, coords: null });
      }
    } else if (Number.isFinite(Number(ptsPerMeter)) && Number(ptsPerMeter) > 0) {
      activePtsPerMeter = Number(ptsPerMeter);
      scaleConfirmed = true;
      scaleSource = 'indiquée';
      if (ecart(activePtsPerMeter) > 0.04) {
        // Une échelle saisie (souvent celle du cartouche) contredite par les cotes : les cotes l'emportent.
        toVerify.push({ kind: 'scale', reason: raisonMesure(`1/${Math.round(PT_PER_METER_1_1 / activePtsPerMeter)}`), coords: null });
        activePtsPerMeter = measuredScale.ptsPerMeter;
        scaleConfirmed = false;
        scaleSource = 'cotes';
      }
    } else if (measuredScale) {
      activePtsPerMeter = measuredScale.ptsPerMeter;
      scaleConfirmed = false;
      scaleSource = 'cotes';
      toVerify.push({ kind: 'scale', reason: raisonMesure(scaleProposal && ecart(scaleProposal.ptsPerMeter) > 0.04 ? scaleProposal.label : ''), coords: null });
    } else if (scaleProposal) {
      scaleSource = 'cartouche';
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

    const hPt = Number.isFinite(Number(pageHeightPt)) ? Number(pageHeightPt) : 0;
    const toPlanCoords = (xPt, yPt) => [
      xPt / activePtsPerMeter,
      (hPt ? (hPt - yPt) : -yPt) / activePtsPerMeter
    ];

    // Un seul plan de la feuille, quand elle en porte plusieurs (voir extractSheet).
    const inRegion = pt => !region || (pt[region.axis] > region.lo && pt[region.axis] < region.hi);
    const planSegments = parsed.segments.map(s => {
      const [x1, z1] = toPlanCoords(s.x1, s.y1);
      const [x2, z2] = toPlanCoords(s.x2, s.y2);
      return { x1, z1, x2, z2, lw: s.lw, rgb: s.rgb, stroked: s.stroked };
    }).filter(s => inRegion([(s.x1 + s.x2) / 2, (s.z1 + s.z2) / 2]));
    const allPlanCurves = parsed.curves.map(c => ({
      p0: toPlanCoords(c.p0[0], c.p0[1]),
      p1: toPlanCoords(c.p1[0], c.p1[1]),
      p2: toPlanCoords(c.p2[0], c.p2[1]),
      p3: toPlanCoords(c.p3[0], c.p3[1])
    })).filter(c => inRegion(c.p0));
    const planFilledPolys = (parsed.filledPolys || []).map(poly => {
      const p = poly.map(pt => toPlanCoords(pt[0], pt[1]));
      if (poly.rgb) p.rgb = poly.rgb;
      if (poly.fillGroup) p.fillGroup = poly.fillGroup;
      return p;
    }).filter(p => p.length && inRegion(p[0]));
    const planImages = (parsed.images || []).map(q => q.map(pt => toPlanCoords(pt[0], pt[1]))).filter(q => inRegion(q[0])).map(q => { const b = bboxOf(q); return [b.xMin, b.xMax, b.zMin, b.zMax]; });
    const positionedTexts = textItems.map((item, idx) => {
      const str = String(item?.str || '').trim();
      const tr = Array.isArray(item?.transform) && item.transform.length >= 6 ? item.transform : [1, 0, 0, 1, 0, 0];
      // Centre du texte (l'origine PDF est le coin bas-gauche), utile pour les cotes empilées.
      const norm = Math.hypot(tr[0], tr[1]) || 1;
      const dx = tr[0] / norm, dy = tr[1] / norm;
      const w = Number(item?.width) || 0, h = Number(item?.height) || 0;
      const [x, z] = toPlanCoords(tr[4] + dx * w / 2 - dy * h / 2, tr[5] + dy * w / 2 + dx * h / 2);
      return { str, x: r3(x), z: r3(z), idx };
    }).filter(t => t.str && inRegion([t.x, t.z]));

    // 1. Murs : stylo de coupe si le PDF porte les épaisseurs de trait (CAO), sinon toutes les paires.
    const colorAware = planFilledPolys.some(p => Array.isArray(p.rgb));
    const columns = detectColumns(colorAware ? planFilledPolys.filter(p => isDarkFill(p.rgb)) : planFilledPolys);
    const notColumnSide = s => {
      const len = Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
      const mx = (s.x1 + s.x2) * 0.5, mz = (s.z1 + s.z2) * 0.5;
      return !columns.some(c => len <= c.size * 1.18 && Math.hypot(mx - c.x, mz - c.z) <= c.size * 0.72);
    };
    const cutPen = selectCutPen(columns.length ? planSegments.filter(notColumnSide) : planSegments, region?.cutLw ?? null);
    const wallRes = cutPen ? cutPen.wallRes : detectWalls(columns.length ? planSegments.filter(notColumnSide) : planSegments);

    if (cutPen && !region) {
      const sheet = findSheetCuts(wallRes.walls);
      if (sheet) return extractSheet(input, { ...sheet, cutLw: cutPen.lw });
    }
    // 2. Pièces : zones colorées du logiciel en priorité.
    let fillRooms = extractRoomsFromFills(planFilledPolys, positionedTexts);
    // Quelques zones colorées seulement (ex. les seules toilettes hachurées) ne décrivent pas le logement :
    // on lit alors les pièces dans les textes du plan, comme pour un dessin sans zones.
    const footprint = bboxOf(wallRes.walls.flatMap(w => [w.from, w.to]));
    if (fillRooms.rooms.length && footprint) {
      const boxArea = (footprint.xMax - footprint.xMin) * (footprint.zMax - footprint.zMin);
      const zonesArea = fillRooms.rooms.reduce((a, r) => a + (Array.isArray(r.polygon) ? polygonAreaShoelace(r.polygon) : 0), 0);
      if (boxArea > 4 && zonesArea < boxArea * 0.3) {
        toVerify.push({ kind: 'zone', reason: `${fillRooms.rooms.length} zone(s) colorée(s) seulement (${r2(zonesArea)} m² sur une emprise de ${r2(boxArea)} m²) : pièces lues dans les textes du plan, à vérifier.`, coords: null });
        fillRooms = { rooms: [], toVerify: [], consumed: new Set(), zoneCount: fillRooms.zoneCount };
      }
    }

    // 3. Zone de dessin = murs ∪ pièces (+ 0,6 m) : cadre, cartouche, tableaux et cotes extérieures en sont exclus.
    const zonePts = [
      ...wallRes.walls.flatMap(w => [w.from, w.to]),
      ...fillRooms.rooms.flatMap(r => r.polygon)
    ];
    const zoneBox = cutPen || fillRooms.rooms.length ? bboxOf(zonePts) : null;
    const MARGIN = 0.6;
    const inZone = (x, z) => !zoneBox || (x >= zoneBox.xMin - MARGIN && x <= zoneBox.xMax + MARGIN && z >= zoneBox.zMin - MARGIN && z <= zoneBox.zMax + MARGIN);
    const segInZone = s => inZone((s.x1 + s.x2) / 2, (s.z1 + s.z2) / 2);
    let outsideZone = 0;
    let thinLinesIgnored = 0;
    const planCurves = zoneBox ? allPlanCurves.filter(c => inZone((c.p0[0] + c.p3[0]) / 2, (c.p0[1] + c.p3[1]) / 2)) : allPlanCurves;
    let winRes, doorRes, annotRes;
    if (cutPen) {
      // Traits fins de la zone de dessin : enduits, vitrages, battants (les autres sont hors dessin).
      const penSet = new Set(cutPen.segments);
      const thinInfo = [];
      for (const s of planSegments) {
        if (penSet.has(s)) continue;
        if (!segInZone(s)) { outsideZone++; continue; }
        const si = segInfo(s);
        if (si && si.len >= 0.05) thinInfo.push(si);
      }
      measureWallSkins(wallRes.walls, thinInfo);
      const enclosed = fillRooms.rooms.filter(r => r.habitable !== false && Array.isArray(r.polygon));
      // Sans zones de pièces, « dans la maison » = entouré de murs dans les quatre directions.
      const isInsideRoom = enclosed.length
        ? (x, z) => enclosed.some(r => pointInPoly(r.polygon, x, z))
        : insideWallEnvelope(wallRes.walls);
    if (cutPen) { // avant de relier les baies : un poteau n'est le bout d'aucun mur
      const { walls, posts } = takePosts(wallRes.walls);
      wallRes.walls = walls;
      for (const p of posts) {
        if (columns.some(c => Math.hypot(c.x - p.x, c.z - p.z) < 0.4)) continue;
        columns.push(p);
        toVerify.push({ kind: 'segment', reason: `Petit rectangle isolé de ${r2(p.size)} m : poteau retenu, à confirmer.`, coords: { at: [p.x, p.z] } });
      }
    }
      const built = buildWallsWithOpenings(wallRes.walls, { curves: planCurves, thinSegs: thinInfo, texts: positionedTexts, isInsideRoom });
      wallRes.walls = built.walls;
      toVerify.push(...built.toVerify);
      if (!fillRooms.rooms.length) closeWallEnds(wallRes.walls, toVerify);
      // Les positions ont pu être décalées par le prolongement des murs.
      for (const list of [built.doors, built.windows]) for (const o of list) {
        const w = built.walls[o.wallIndex], L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1;
        if (o.center) o.at = r3(((o.center[0] - w.from[0]) * (w.to[0] - w.from[0]) + (o.center[1] - w.from[1]) * (w.to[1] - w.from[1])) / L);
      }
      winRes = { windows: built.windows, remaining: [] };
      // Arcs restants : seuls ceux qui ont la taille d'un battement de porte sont suspects (le reste est du mobilier).
      const unmatchedCurves = [];
      let otherArcs = 0;
      planCurves.forEach((c, ci) => {
        if (built.usedCurves.has(ci)) return;
        const circ = circleThrough(c.p0, bezierPoint(c, 0.5), c.p3);
        if (!circ || circ.radius < DOOR_MIN_RADIUS || circ.radius > DOOR_MAX_RADIUS) return;
        // Seuls les quarts de cercle (vantail fermé ⟂ vantail ouvert) ressemblent à un battement de porte.
        const v0 = [c.p0[0] - circ.center[0], c.p0[1] - circ.center[1]], v3 = [c.p3[0] - circ.center[0], c.p3[1] - circ.center[1]];
        if (Math.abs(v0[0] * v3[0] + v0[1] * v3[1]) > 0.2 * circ.radius * circ.radius) {
          if (findHostWall(wallRes.walls, circ.center[0], circ.center[1], null, null, 0.2)) otherArcs++;
          return;
        }
        const host = findHostWall(wallRes.walls, circ.center[0], circ.center[1], null, null, 0.2);
        if (host) unmatchedCurves.push({ curve: c, reason: `Arc de ${r2(circ.radius)} m contre un mur, sans interruption du mur correspondante : porte à vérifier.` });
      });
      if (otherArcs) toVerify.push({ kind: 'curve', reason: `${otherArcs} arc(s) près d'un mur ne formant pas un quart de cercle : considérés comme du mobilier, à confirmer.`, coords: null });
      for (const u of findUncutSeparations(fillRooms.rooms, built.walls)) {
        toVerify.push({ kind: 'zone', reason: `Limite « ${u.a} » / « ${u.b} » sur environ ${r2(u.length)} m sans mur coupé : aucun mur ajouté, à confirmer.`, coords: { at: u.at } });
      }
      doorRes = { doors: built.doors, remaining: wallRes.remaining, unmatchedCurves };
      // Hauteur sous plafond la plus fréquente lue dans les étiquettes de pièces (« hsp: 3,44 m »).
      const hsps = fillRooms.rooms.map(r => r.hsp).filter(Number.isFinite);
      const freq = new Map();
      hsps.forEach(h => freq.set(h, (freq.get(h) || 0) + 1));
      const topHsp = [...freq.entries()].sort((a, b) => b[1] - a[1])[0];
      annotRes = { detectedWallHeight: topHsp ? topHsp[0] : null };
    } else {
      // Sans zones de pièces : extérieur = un côté du mur hors de l'enveloppe des murs (pas seulement « épais »).
      if (!fillRooms.rooms.length && wallRes.walls.length >= 4) {
        const inside = insideWallEnvelope(wallRes.walls);
        for (const w of wallRes.walls) {
          const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1], len = Math.hypot(dx, dz);
          if (len < 0.3) continue;
          const nx = -dz / len, nz = dx / len, probe = (w.thick || 0.15) / 2 + 0.3;
          const mx = (w.from[0] + w.to[0]) / 2, mz = (w.from[1] + w.to[1]) / 2;
          w.type = inside(mx + nx * probe, mz + nz * probe) && inside(mx - nx * probe, mz - nz * probe) ? 'int' : 'ext';
        }
      }
      const openingSegments = zoneBox
        ? wallRes.remaining.filter(s => { const ok = segInZone(s); if (!ok) outsideZone++; return ok; })
        : wallRes.remaining;
      winRes = detectWindows(openingSegments, wallRes.walls);
      doorRes = detectDoors(planCurves, wallRes.walls, winRes.remaining);
      annotRes = applyTextAnnotations(textItems, wallRes.walls, winRes.windows, doorRes.doors, toPlanCoords);
    }
    let roomRes, outdoorSteps = [], stairs = null;
    let textsOutside = 0, dimensionTexts = 0;
    if (fillRooms.rooms.length) {
      const unmatchedTexts = [];
      for (const t of positionedTexts) {
        if (fillRooms.consumed.has(t)) continue;
        if (!inZone(t.x, t.z)) { textsOutside++; continue; }
        if (NUMBER_RE.test(t.str.replace(/\s/g, '')) || LABEL_STOP_RE.test(t.str)) { dimensionTexts++; continue; }
        unmatchedTexts.push(t);
      }
      roomRes = { rooms: fillRooms.rooms, unmatchedTexts };
      toVerify.push(...fillRooms.toVerify);
    } else {
      if (cutPen) {
        const cut = new Set(cutPen.segments);
        stairs = detectStairs(positionedTexts, wallRes.walls, planSegments.filter(s => s.stroked && !cut.has(s)));
        addStairPartitions(cutPen.segments, wallRes.walls, stairs, toVerify);
      }
      const zoneTexts = zoneBox
        ? textItems.filter(item => {
          const tr = Array.isArray(item?.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
          const [x, z] = toPlanCoords(tr[4], tr[5]);
          if (!inRegion([x, z])) return false;
          const ok = inZone(x, z);
          if (!ok) textsOutside++;
          return ok;
        })
        : textItems;
      const cutSet = new Set(cutPen?.segments);
      const outdoors = cutPen ? readOutdoors({ walls: wallRes.walls, thin: planSegments.filter(s => s.stroked && !cutSet.has(s)), texts: positionedTexts, openings: [...doorRes.doors, ...winRes.windows], toVerify }) : { edges: [], steps: [] };
      outdoorSteps = outdoors.steps;
      roomRes = splitSharedRooms(walls => extractRoomsFromText(zoneTexts, [...walls, ...outdoors.edges], toPlanCoords), wallRes.walls, toVerify);
      // Un passage entre une pièce et une véranda est fermé : porte pliante ou coulissante dessinée sans battant.
      if (outdoors.edges.length) for (const w of wallRes.walls) for (const o of w.openings) {
        const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1, ux = (w.to[0] - w.from[0]) / L, uz = (w.to[1] - w.from[1]) / L;
        if (o.type !== 'open' || o.w < 0.6 || o.w > 3) continue;
        const [a, b] = [0.3, -0.3].map(d => { const x = w.from[0] + ux * o.at - uz * d, z = w.from[1] + uz * o.at + ux * d; return roomRes.rooms.find(r => r.polygon && pointInPoly(r.polygon, x, z)); });
        if (!a || !b || OUTDOOR_RE.test(a.name) === OUTDOOR_RE.test(b.name)) continue;
        // Vitrage : au moins deux traits dans l'épaisseur du mur, sur toute la largeur de la baie.
        const glass = [];
        for (const s of planSegments) {
          if (!s.stroked) continue;
          const [p, q] = [[s.x1, s.z1], [s.x2, s.z2]].map(([x, z]) => ({ t: (x - w.from[0]) * ux + (z - w.from[1]) * uz, n: (z - w.from[1]) * ux - (x - w.from[0]) * uz }));
          if (Math.abs(p.n - q.n) < 0.02 && Math.abs(p.n) < w.thick / 2 + 0.03 && Math.min(Math.max(p.t, q.t), o.at + o.w / 2) - Math.max(Math.min(p.t, q.t), o.at - o.w / 2) > o.w * 0.8) glass.push(p.n);
        }
        const window = glass.length > 1 && Math.max(...glass) - Math.min(...glass) > 0.05, seen = window ? 'fenêtre' : 'porte';
        const model = window && wallRes.walls.flatMap(x => x.openings).find(x => x.type === 'window');
        Object.assign(o, window ? { type: 'window', h: model?.h || 1.15, sill: model?.sill ?? 0.95 } : { type: 'door', hinge: 'start', side: 1 });
        toVerify.push({ kind: 'opening', reason: `Passage de ${r2(o.w)} m entre « ${a.name} » et « ${b.name} » : ${seen} retenue, à confirmer.`, coords: { at: [r3(w.from[0] + ux * o.at), r3(w.from[1] + uz * o.at)] } });
      }
      extendRoomsToStairs(roomRes.rooms, wallRes.walls, stairs || []);
      toVerify.push(...roomRes.mismatches);
      toVerify.push(...fillRooms.toVerify);
    }

    // Battants puis mobilier, tels que dessinés au trait fin.
    let furniture = [];
    stairs ||= detectStairs(positionedTexts, wallRes.walls);
    if (cutPen && Symbols) {
      const cut = new Set(cutPen.segments), thin = planSegments.filter(s => s.stroked && !cut.has(s));
      const { changes, partitions } = Symbols.readLeaves({ walls: wallRes.walls, segments: thin, curves: allPlanCurves });
      for (const { wall, opening: o, was } of changes) {
        const wallIndex = wallRes.walls.indexOf(wall), known = doorRes.doors.find(d => d.wallIndex === wallIndex && Math.abs(d.at - o.at) < 0.05);
        const L = Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1]) || 1, center = [r3(wall.from[0] + (wall.to[0] - wall.from[0]) * o.at / L), r3(wall.from[1] + (wall.to[1] - wall.from[1]) * o.at / L)];
        if (known) { delete known.leaves; Object.assign(known, o); } else doorRes.doors.push({ wallIndex, ...o, center });
        for (let i = toVerify.length - 1; i >= 0; i--) if (/passage|interruption/i.test(toVerify[i].reason) && toVerify[i].coords?.at && Math.hypot(toVerify[i].coords.at[0] - center[0], toVerify[i].coords.at[1] - center[1]) < 0.3) toVerify.splice(i, 1);
        if (was === 'open' || o.leaves || o.fold) {
          toVerify.push({ kind: 'opening', reason: `Porte ${o.fold ? 'pliante' : o.leaves === 2 ? 'à deux battants' : 'battante'} de ${r2(o.w)} m lue sur ses vantaux : à confirmer.`, coords: { at: center } });
        }
      }
      for (const p of partitions) {
        wallRes.walls.push({ from: p.from, to: p.to, thick: 0.1, type: 'int', level: 0, provenance: 'vector', openings: [{ type: 'door', fold: true, hinge: 'start', side: p.side, at: p.at, w: p.w, h: 2.1, sill: 0, provenance: 'vector', heightSource: 'défaut' }] });
        doorRes.doors.push({ wallIndex: wallRes.walls.length - 1, ...wallRes.walls.at(-1).openings[0] });
        toVerify.push({ kind: 'opening', reason: `Cloison pliante de ${r2(p.w)} m lue entre deux murs, sans mur coupé : à confirmer.`, coords: { at: [r3((p.from[0] + p.to[0]) / 2), r3((p.from[1] + p.to[1]) / 2)] } });
      }
      const seen = Symbols.readFurniture({ fills: planFilledPolys, images: planImages, segments: thin, curves: allPlanCurves, texts: positionedTexts, walls: wallRes.walls, columns, stairs, rooms: roomRes.rooms });
      furniture = seen.furniture;
      for (const u of seen.unknown) toVerify.push({ kind: 'furniture', reason: `Symbole de ${r2(u.w)} × ${r2(u.d)} m non reconnu : meuble à placer à la main si besoin.`, coords: { at: [r3(u.x), r3(u.z)] } });
    }

    // Trier les ouvertures par position `at` sur chaque mur
    for (const w of wallRes.walls) {
      w.openings.sort((a, b) => a.at - b.at);
    }

    // Tout élément non interprété est signalé dans « À vérifier » (jamais supprimé en silence)
    for (const seg of doorRes.remaining) {
      if (seg.len < 0.20) continue; // micro-traits de hachure ou jonction
      // Avec un stylo de coupe identifié, seuls ses reliquats sont suspects ; les traits fins
      // (cotes, mobilier, hachures) sont comptés, pas listés un par un.
      if (cutPen && !(Number.isFinite(seg.lw) && Math.abs(seg.lw - cutPen.lw) < 0.006)) { thinLinesIgnored++; continue; }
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

    // Garde-fou : un résultat manifestement incohérent ne doit pas pouvoir être appliqué d'un clic.
    const coherence = [];
    if (!cutPen && !fillRooms.rooms.length && wallRes.walls.length > 80) {
      coherence.push(`${wallRes.walls.length} murs sans stylo de coupe identifiable : le cadre, le cartouche ou les cotes ont pu être pris pour des murs.`);
    }
    if (roomRes.rooms.length > 40) {
      coherence.push(`${roomRes.rooms.length} pièces lues : des textes du plan (cotes, cartouche) ont probablement été pris pour des pièces.`);
    }
    const wallBox = bboxOf(wallRes.walls.flatMap(w => [w.from, w.to]));
    const roomBox = bboxOf(roomRes.rooms.filter(r => Array.isArray(r.polygon)).flatMap(r => r.polygon));
    if (wallBox && roomBox) {
      const wArea = (wallBox.xMax - wallBox.xMin) * (wallBox.zMax - wallBox.zMin);
      const rArea = (roomBox.xMax - roomBox.xMin) * (roomBox.zMax - roomBox.zMin);
      if (rArea > 0 && wArea > rArea * 2.2) {
        coherence.push(`Emprise des murs (${r2(wallBox.xMax - wallBox.xMin)} × ${r2(wallBox.zMax - wallBox.zMin)} m) très supérieure à celle des pièces (${r2(roomBox.xMax - roomBox.xMin)} × ${r2(roomBox.zMax - roomBox.zMin)} m).`);
      }
    }
    for (const reason of coherence) {
      toVerify.unshift({ kind: 'coherence', blocking: true, reason: `Lecture incohérente : ${reason}`, coords: null });
    }

    return {
      ok: true,
      stairs,
      ...(furniture.length ? { furniture } : {}),
      ...(outdoorSteps.length ? { steps: outdoorSteps } : {}),
      ...(region ? { regionLevel: levelFromTitles(positionedTexts.map(t => t.str)) } : {}),
      needsScaleConfirmation: !scaleConfirmed,
      scaleConfirmed,
      scaleProposal,
      scaleSource,
      ...(measuredScale ? { measuredScale } : {}),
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
        toVerify: toVerify.length,
        wallSource: cutPen ? `stylo de coupe ${cutPen.lw} pt` : 'toutes les paires de traits',
        roomSource: fillRooms.rooms.length ? 'zones colorées du PDF' : 'textes de pièces',
        outsideDrawingSegments: outsideZone,
        thinLinesIgnored,
        textsOutsideDrawing: textsOutside,
        dimensionTexts
      },
      ...(zoneBox ? { drawingBox: { xMin: r3(zoneBox.xMin), xMax: r3(zoneBox.xMax), zMin: r3(zoneBox.zMin), zMax: r3(zoneBox.zMax) } } : {})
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
    measureScaleFromDimensions,
    confirmScale,
    parseOperatorList,
    detectDoors,
    extract,
    extractFromPdfPage,
    splitFloors,
    mergeAiAnnotations
  };
})();

if (typeof module !== 'undefined') module.exports = PdfVectorExtract;
