/**
 * VALIDATEUR TOPOLOGIQUE DES PLANS EXTRAITS PAR IA VISION
 * ======================================================
 *
 * Filtre les hallucinations courantes des modèles de vision (Claude, Gemini, GPT)
 * avant que le plan ne soit injecté dans l'éditeur 2D et la maquette 3D.
 *
 * Normes géométriques appliquées :
 * ─────────────────────────────────
 * 1. Polygones de pièces     : fermés par convention (dernier sommet relié au premier) ;
 *                              rejet si < 3 sommets distincts, auto-intersection ou surface nulle.
 * 2. Sommets distincts       : écart minimal 2 cm entre deux sommets consécutifs.
 * 3. Chevauchement de murs   : détection de segments colinéaires sur > 5 cm.
 * 4. Ratio pièces / emprise  : [0.60, 1.05] — en-dessous = pièces manquantes,
 *                              au-dessus = surfaces comptées en double.
 * 5. Adjacence mur / pièce   : tolérance 15 cm — un mur extérieur doit border
 *                              au moins une pièce close.
 *
 * Score de confiance (0–100) :
 *   -20 points par erreur bloquante, -5 points par avertissement (plafonné -30),
 *   bonus +5/+5 pour ≥3 / ≥5 pièces détectées, -15 si moins de 4 murs.
 *
 * Compatible navigateur (<script>) et Node.js (module.exports).
 * Aucune dépendance externe — uniquement des calculs géométriques purs.
 */
const AITopology = (() => {
  'use strict';

  // =====================================================================
  // GÉOMÉTRIE UTILITAIRE — aucune allocation inutile, tolérances explicites
  // =====================================================================

  /** Distance euclidienne entre deux points [x, z]. */
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  /** Distance d'un point à un segment fini [a, b]. */
  function pointToSegmentDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-12) return dist(p, a);
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return dist(p, [a[0] + t * dx, a[1] + t * dy]);
  }

  /** Distance d'un point à une ligne infinie passant par [a, b]. */
  function pointToLineDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return dist(p, a);
    return Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len;
  }

  /** Aire d'un polygone quelconque (formule de l'arpenteur, Shoelace). */
  function polygonArea(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) / 2;
  }

  /** Point dans un polygone (algorithme du rayon horizontal). */
  function pointInPolygon(poly, x, z) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i], [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  }

  /** Teste si deux segments fermés [a, b] et [c, d] se coupent ou se touchent. */
  function segmentsIntersect(a, b, c, d) {
    const EPS = 1e-9;
    const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const onSegment = (p, q, r) =>
      r[0] >= Math.min(p[0], q[0]) - EPS && r[0] <= Math.max(p[0], q[0]) + EPS
      && r[1] >= Math.min(p[1], q[1]) - EPS && r[1] <= Math.max(p[1], q[1]) + EPS;

    const o1 = orient(a, b, c);
    const o2 = orient(a, b, d);
    const o3 = orient(c, d, a);
    const o4 = orient(c, d, b);

    if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS))
        && ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) {
      return true;
    }
    if (Math.abs(o1) <= EPS && onSegment(a, b, c)) return true;
    if (Math.abs(o2) <= EPS && onSegment(a, b, d)) return true;
    if (Math.abs(o3) <= EPS && onSegment(c, d, a)) return true;
    if (Math.abs(o4) <= EPS && onSegment(c, d, b)) return true;
    return false;
  }

  /** Détecte si un polygone fermé (sans répétition du premier sommet) s'auto-intersecte. */
  function hasSelfIntersection(pts) {
    const n = Array.isArray(pts) ? pts.length : 0;
    if (n < 4) return false;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue; // arêtes adjacentes au sommet 0
        const c = pts[j], d = pts[(j + 1) % n];
        if (segmentsIntersect(a, b, c, d)) return true;
      }
    }
    return false;
  }

  // =====================================================================
  // CONVERSION PIXELS → MÈTRES
  // =====================================================================

  /**
   * Convertit la sortie brute de l'IA (pixels) en mètres, en utilisant
   * l'échelle px_per_meter. Toutes les vérifications se font ensuite en mètres
   * pour que les seuils (2 cm, 5 cm, 15 cm) soient universels.
   */
  function toMeters(ai, ppm) {
    const m = v => v / ppm;
    const walls = [];
    (ai.walls || []).forEach((w, sourceIndex) => {
      if (w && !Array.isArray(w) && Number.isFinite(w.x1) && Number.isFinite(w.y1)
          && Number.isFinite(w.x2) && Number.isFinite(w.y2)
          && Math.hypot(w.x2 - w.x1, w.y2 - w.y1) > 0) {
        walls.push({
          sourceIndex,
          a: [m(w.x1), m(w.y1)], b: [m(w.x2), m(w.y2)],
          kind: w.kind === 'exterior' ? 'ext' : 'int'
        });
      }
    });
    return {
      walls,
      rooms: (ai.rooms || []).map((r, sourceIndex) => ({
        sourceIndex,
        name: String((r && r.name) || ''),
        pts: r && Array.isArray(r.polygon)
          ? r.polygon.map(p => (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [m(p[0]), m(p[1])] : null))
          : [],
        floor: r && r.floor,
        habitable: !r || r.habitable !== false
      })),
      openings: (ai.openings || []).map(o => ({
        kind: (o && o.kind) || 'opening',
        center: [m((o && o.x) || 0), m((o && o.y) || 0)],
        width: m((o && o.width) || 0)
      })),
      columns: (ai.columns || []).map(c => ({
        center: [m((c && c.x) || 0), m((c && c.y) || 0)],
        size: m((c && c.size) || 0)
      }))
    };
  }

  // =====================================================================
  // VÉRIFICATION 1 : VALIDITÉ GÉOMÉTRIQUE DES POLYGONES DE PIÈCES
  // =====================================================================

  /**
   * Un polygone donné sans répéter le premier sommet est fermé par convention
   * (arête implicite dernier → premier). Si le premier sommet est répété
   * (< 2 cm) ou presque répété (2 à 10 cm avec ≥ 4 sommets), le doublon de
   * fermeture est retiré.
   *
   * Rejets bloquants :
   * - coordonnées non finies ou < 3 sommets distincts (écart > 2 cm),
   * - auto-intersection d'arêtes non adjacentes,
   * - surface nulle ou dégénérée (< 0,01 m²).
   */
  function checkRoomPolygons(rooms, errors, warnings, rejectedRooms, issues = []) {
    const cleaned = [];
    const reject = (r, label, reason) => {
      errors.push(`Pièce « ${label} » : ${reason}`);
      issues.push({ code: 'room-polygon', message: errors[errors.length - 1], label, sourceIndex: r.sourceIndex });
      if (rejectedRooms) rejectedRooms.push({ sourceIndex: r.sourceIndex, label, reason });
    };

    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i];
      const pts = r.pts;
      const label = r.name || `pièce ${i + 1}`;

      if (!Array.isArray(pts) || pts.length < 3) {
        reject(r, label, `polygone invalide (${pts ? pts.length : 0} sommet(s), 3 minimum requis).`);
        continue;
      }

      if (pts.some(p => !p)) {
        reject(r, label, 'coordonnées de sommet invalides ou manquantes.');
        continue;
      }

      // Élimination des sommets consécutifs confondus (< 2 cm)
      const distinct = [pts[0]];
      for (let j = 1; j < pts.length; j++) {
        if (dist(pts[j], distinct[distinct.length - 1]) > 0.02) distinct.push(pts[j]);
      }

      if (distinct.length < 3) {
        reject(r, label, 'moins de 3 sommets distincts après nettoyage.');
        continue;
      }

      // Si le premier sommet est répété à la fin, supprimer le doublon circulaire.
      // Sinon le polygone est fermé par convention (arête implicite dernier → premier).
      const closureGap = dist(distinct[0], distinct[distinct.length - 1]);
      if (closureGap < 0.02) {
        distinct.pop();
      } else if (closureGap <= 0.10 && distinct.length >= 4) {
        distinct.pop();
        warnings.push(`Pièce « ${label} » : auto-fermeture du polygone (écart ${(closureGap * 100).toFixed(1)} cm, seuil 10 cm).`);
      }

      if (distinct.length < 3) {
        reject(r, label, 'moins de 3 sommets distincts après fermeture.');
        continue;
      }

      // Contrôle d'auto-intersection (avant la surface, car un papillon symétrique a une aire signée nulle)
      if (hasSelfIntersection(distinct)) {
        reject(r, label, 'polygone auto-intersectant (les arêtes se croisent).');
        continue;
      }

      // Contrôle de surface nulle ou dégénérée (sommets colinéaires, bande plate)
      const area = polygonArea(distinct);
      if (!Number.isFinite(area) || area < 0.01) {
        reject(r, label, `surface nulle ou dégénérée (${Number.isFinite(area) ? area.toFixed(2) : '0.00'} m²).`);
        continue;
      }

      cleaned.push(Object.assign({}, r, { pts: distinct }));
    }
    return cleaned;
  }

  // =====================================================================
  // VÉRIFICATION 2 : DOUBLONS ET CHEVAUCHEMENTS DE MURS
  // =====================================================================

  /**
   * Détecte deux murs dont les centres sont sur la même ligne (distance < 5 cm
   * à la ligne infinie) ET dont les projections sur l'axe se chevauchent de
   * plus de 5 cm. Le mur le plus court est retiré pour éviter la double
   * facturation de maçonnerie.
   *
   * Ne pas confondre avec deux faces opposées d'un mur : les centres extraits
   * par l'IA doivent coïncider (même axe), pas être parallèles décalés.
   */
  function checkWallOverlaps(walls, errors, warnings, removedWalls, adjustedWalls) {
    const MIN = 0.05;
    // Copies : les murs reçus ne sont jamais modifiés.
    const list = walls.map(w => ({ ...w, a: [...w.a], b: [...w.b] })).filter(w => dist(w.a, w.b) >= 1e-6);
    const drop = (index, overlapLen, reason) => {
      const [dropped] = list.splice(index, 1);
      warnings.push(`${reason} Risque de double facturation évité.`);
      if (removedWalls) removedWalls.push({ sourceIndex: dropped.sourceIndex, overlapLen, reason });
    };
    const adjusted = new Set();

    for (let changed = true; changed;) {
      changed = false;
      search: for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const wi = list[i], wj = list[j];
        // Colinéarité : distance des 4 extrémités à la ligne de l'autre mur
        if (Math.max(pointToLineDist(wj.a, wi.a, wi.b), pointToLineDist(wj.b, wi.a, wi.b),
          pointToLineDist(wi.a, wj.a, wj.b), pointToLineDist(wi.b, wj.a, wj.b)) > MIN) continue;

        // Abscisses le long du mur le plus long
        const refIsI = dist(wi.a, wi.b) >= dist(wj.a, wj.b);
        const ref = refIsI ? wi : wj, other = refIsI ? wj : wi, otherIndex = refIsI ? j : i;
        const L = dist(ref.a, ref.b), ux = (ref.b[0] - ref.a[0]) / L, uz = (ref.b[1] - ref.a[1]) / L;
        const at = p => (p[0] - ref.a[0]) * ux + (p[1] - ref.a[1]) * uz;
        const point = t => [ref.a[0] + ux * t, ref.a[1] + uz * t];
        const ta = at(other.a), tb = at(other.b), lo = Math.min(ta, tb), hi = Math.max(ta, tb);
        const overlapLen = Math.min(L, hi) - Math.max(0, lo);
        if (overlapLen <= MIN) continue;

        const before = Math.max(0, -lo), after = Math.max(0, hi - L);
        if (before <= MIN && after <= MIN) {
          // Doublon entièrement contenu dans l'autre mur
          drop(otherIndex, overlapLen, `Mur doublon retiré : chevauchement de ${overlapLen.toFixed(2)} m sur le même axe.`);
        } else if (ref.kind === other.kind) {
          // Même nature : le mur gardé couvre toute la longueur, rien n'est perdu
          const start = point(Math.min(0, lo)), end = point(Math.max(L, hi));
          ref.a = start; ref.b = end;
          adjusted.add(ref);
          drop(otherIndex, overlapLen, `Murs alignés réunis : chevauchement de ${overlapLen.toFixed(2)} m, longueur totale conservée.`);
        } else {
          // Mur extérieur et cloison : chacun garde son épaisseur, la partie commune n'est comptée qu'une fois
          const [t0, t1] = before > after ? [lo, 0] : [L, hi];
          const forward = ta <= tb;
          other.a = point(forward ? t0 : t1); other.b = point(forward ? t1 : t0);
          adjusted.add(other);
          warnings.push(`Mur raccourci : ${overlapLen.toFixed(2)} m faisaient double emploi avec un mur aligné d’une autre nature.`);
        }
        changed = true;
        break search;
      }
    }
    if (adjustedWalls) list.filter(w => adjusted.has(w)).forEach(w => adjustedWalls.push({ sourceIndex: w.sourceIndex, a: [...w.a], b: [...w.b] }));
    return list;
  }

  // =====================================================================
  // VÉRIFICATION 3 : COUVERTURE GLOBALE (PIÈCES vs EMPRISE)
  // =====================================================================

  /**
   * Le ratio Σ(aires des pièces) / emprise bâtie doit être dans [0.60, 1.05].
   * L'emprise suit le contour réel des murs (plans en L, en U, patio) ; si ce contour
   * n'est pas fermé, on retombe sur le rectangle englobant. En-dessous : espaces non affectés ou pièces oubliées.
   * Au-dessus : surfaces comptées en double (chevauchement de pièces).
   *
   * Ce ratio est adimensionnel : il fonctionne aussi bien en pixels qu'en mètres.
   */
  function builtFootprint(walls, box) {
    const [x0, z0, x1, z1] = box, width = x1 - x0, depth = z1 - z0;
    const cell = Math.max(0.1, Math.max(width, depth) / 400);
    const reach = Math.max(1, Math.round(0.1 / cell));   // ferme les petits jours entre murs
    const pad = reach + 2;
    const nx = Math.ceil(width / cell) + 2 * pad, nz = Math.ceil(depth / cell) + 2 * pad;
    const wall = new Uint8Array(nx * nz), outside = new Uint8Array(nx * nz);
    for (const w of walls) {
      const L = dist(w.a, w.b), steps = Math.max(1, Math.ceil(L / (cell / 2)));
      for (let k = 0; k <= steps; k++) {
        const i = Math.floor((w.a[0] + (w.b[0] - w.a[0]) * k / steps - x0) / cell) + pad;
        const j = Math.floor((w.a[1] + (w.b[1] - w.a[1]) * k / steps - z0) / cell) + pad;
        for (let dj = -reach; dj <= reach; dj++) for (let di = -reach; di <= reach; di++) {
          const ii = i + di, jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < nx && jj < nz) wall[jj * nx + ii] = 1;
        }
      }
    }
    const stack = [0];
    outside[0] = 1;
    while (stack.length) {
      const c = stack.pop(), i = c % nx, j = (c - i) / nx;
      const visit = n => { if (!wall[n] && !outside[n]) { outside[n] = 1; stack.push(n); } };
      if (i > 0) visit(c - 1);
      if (i < nx - 1) visit(c + 1);
      if (j > 0) visit(c - nx);
      if (j < nz - 1) visit(c + nx);
    }
    // Le remplissage s'arrête à « reach » cellules de l'axe des murs : on revient jusqu'à l'axe.
    let inside = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      if (outside[j * nx + i]) continue;
      let border = false;
      for (let dj = -reach; dj <= reach && !border; dj++) for (let di = -reach; di <= reach; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= nz || outside[jj * nx + ii]) { border = true; break; }
      }
      if (!border) inside++;
    }
    return inside * cell * cell;
  }

  function checkGlobalCoverage(walls, rooms, errors, warnings, issues = []) {
    if (!walls.length || !rooms.length) return;

    const xs = [], zs = [];
    for (const w of walls) {
      xs.push(w.a[0], w.b[0]);
      zs.push(w.a[1], w.b[1]);
    }
    const bboxW = Math.max(...xs) - Math.min(...xs);
    const bboxH = Math.max(...zs) - Math.min(...zs);
    const bboxArea = bboxW * bboxH;
    if (bboxArea < 1) return; // emprise trop petite pour être significative

    const roomAreaSum = rooms.reduce((s, r) => s + polygonArea(r.pts), 0);
    const built = builtFootprint(walls, [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]);
    // Contour ouvert : l'emprise lue serait fausse, on garde le rectangle englobant.
    const footprint = built >= bboxArea * 0.25 ? Math.min(built, bboxArea) : bboxArea;
    const ratio = roomAreaSum / bboxArea > 1.05 ? roomAreaSum / bboxArea : Math.min(1.05, roomAreaSum / footprint);

    if (ratio < 0.60) {
      errors.push(`Couverture insuffisante : Σ pièces / emprise = ${(ratio * 100).toFixed(0)} % (minimum 60 %). Pièces manquantes ou mal délimitées.`);
      issues.push({ code: 'coverage-low', message: errors[errors.length - 1] });
    } else if (ratio > 1.05) {
      errors.push(`Chevauchement de pièces : Σ pièces / emprise = ${(ratio * 100).toFixed(0)} % (maximum 105 %). Surfaces comptées en double.`);
      issues.push({ code: 'coverage-high', message: errors[errors.length - 1] });
    } else if (ratio < 0.75) {
      warnings.push(`Couverture modérée : ${(ratio * 100).toFixed(0)} % de l'emprise. Espaces non affectés probables (circulations, murs épais).`);
    }
  }

  // =====================================================================
  // VÉRIFICATION 4 : ADJACENCE MURS EXTÉRIEURS / PIÈCES
  // =====================================================================

  /**
   * Chaque mur extérieur doit être adjacent à au moins une pièce close.
   * Un mur « flottant » (non bordé par une pièce) est souvent une
   * hallucination : ligne de cote confondue avec un mur, mur de clôture
   * intérieur, ou bruit de scan.
   *
   * Tolérance : 15 cm — le milieu du mur doit être à moins de 15 cm
   * d'une arête de pièce ou à l'intérieur d'une pièce.
   */
  function checkWallRoomAdjacency(walls, rooms, errors, warnings, issues = [], isolated = []) {
    const extWalls = walls.filter(w => w.kind === 'ext');
    const tolerance = 0.15;
    let isolatedCount = 0;

    for (const w of extWalls) {
      const mid = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
      let adjacent = false;

      for (const room of rooms) {
        const pts = room.pts;
        if (pts.length < 3) continue;
        // Test d'adjacence : milieu proche d'une arête de la pièce
        for (let j = 0; j < pts.length; j++) {
          if (pointToSegmentDist(mid, pts[j], pts[(j + 1) % pts.length]) < tolerance) {
            adjacent = true;
            break;
          }
        }
        if (adjacent) break;
        // Ou milieu à l'intérieur de la pièce
        if (pointInPolygon(pts, mid[0], mid[1])) { adjacent = true; break; }
      }

      if (!adjacent) { isolatedCount++; isolated.push(w.sourceIndex); }
    }

    if (isolatedCount > 0) {
      const msg = `${isolatedCount} mur(s) extérieur(s) non adjacent(s) à une pièce close — possibles hallucinations (lignes de cote, bruit de scan).`;
      if (isolatedCount > extWalls.length * 0.3) {
        errors.push(msg);
        issues.push({ code: 'walls-isolated', message: msg });
      } else {
        warnings.push(msg);
      }
    }
  }

  // =====================================================================
  // VÉRIFICATION 5 : SCORE DE CONFIANCE GLOBAL
  // =====================================================================

  function computeScore(errors, warnings, rooms, walls) {
    let score = 100;
    score -= errors.length * 20;                           // -20 par erreur
    score -= Math.min(warnings.length * 5, 30);            // -5 par alerte, plafonné -30
    if (rooms.length >= 3) score += 5;                     // bonus pièces détectées
    if (rooms.length >= 5) score += 5;
    if (walls.length < 4) score -= 15;                     // trop peu de murs
    return Math.max(0, Math.min(100, score));
  }

  // =====================================================================
  // API PUBLIQUE
  // =====================================================================

  /**
   * Valide la sortie brute de l'IA vision.
   *
   * @param {object} aiOutput — JSON extrait par l'IA (coordonnées en pixels)
   *   { walls, rooms, openings, columns, scale: { px_per_meter, reference } }
   * @param {number} [ppm] — pixels par mètre (prioritaire sur aiOutput.scale)
   * @returns {{ valid: boolean, score: number, errors: string[], warnings: string[],
   *             issues: Array<{ code, message }>, isolatedWalls: number[], cleanedGeometry: object|null, rejectedRooms: Array, removedWalls: Array,
   *             adjustedWalls: Array<{ sourceIndex, a, b }> }} adjustedWalls : murs prolongés ou raccourcis (mètres)
   */
  function validate(aiOutput, ppm) {
    const errors = [];
    const warnings = [];
    const rejectedRooms = [];
    const removedWalls = [];
    const adjustedWalls = [];
    const issues = [];
    const isolatedWalls = [];

    // Résolution de l'échelle : paramètre explicite > champ IA
    const pxPerMeter = ppm || (aiOutput && aiOutput.scale && aiOutput.scale.px_per_meter) || 0;
    if (!Number.isFinite(pxPerMeter) || pxPerMeter <= 0) {
      return {
        valid: false, score: 0,
        errors: ['Échelle introuvable : calibrez d\'abord le plan sur une cote réelle (touche K) avant de lancer la lecture IA.'],
        warnings: [],
        issues,
        isolatedWalls,
        cleanedGeometry: null,
        rejectedRooms,
        removedWalls,
        adjustedWalls
      };
    }

    // Conversion en mètres pour des seuils universels
    const m = toMeters(aiOutput, pxPerMeter);

    // 1. Validité géométrique des polygones (auto-intersections, surfaces nulles)
    const cleanedRooms = checkRoomPolygons(m.rooms, errors, warnings, rejectedRooms, issues);

    // 2. Doublons de murs
    const cleanedWalls = checkWallOverlaps(m.walls, errors, warnings, removedWalls, adjustedWalls);

    // 3. Emprise globale
    checkGlobalCoverage(cleanedWalls, cleanedRooms, errors, warnings, issues);

    // 4. Adjacence murs / pièces
    checkWallRoomAdjacency(cleanedWalls, cleanedRooms, errors, warnings, issues, isolatedWalls);

    // 5. Score de confiance
    const score = computeScore(errors, warnings, cleanedRooms, cleanedWalls);

    return {
      valid: errors.length === 0,
      score,
      errors,
      warnings,
      issues,
      isolatedWalls,
      cleanedGeometry: {
        walls: cleanedWalls,
        rooms: cleanedRooms,
        openings: m.openings,
        columns: m.columns
      },
      rejectedRooms,
      removedWalls,
      adjustedWalls
    };
  }

  return {
    validate,
    // Géométrie utilitaire exposée pour tests et intégration
    dist, pointToSegmentDist, pointToLineDist, polygonArea, pointInPolygon,
    segmentsIntersect, hasSelfIntersection
  };
})();

if (typeof module !== 'undefined') module.exports = AITopology;
