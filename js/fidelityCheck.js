/**
 * CONTRÔLE DE FIDÉLITÉ D'UN RENDU IA FACE À SA VUE 3D DE RÉFÉRENCE (local, gratuit, déterministe)
 *
 * Idée : l'IA a le droit de changer les matières et la lumière, pas les lignes de l'architecture.
 * 1. Les deux images sont ramenées à la même petite taille, en niveaux de gris.
 * 2. On garde les lignes fortes de la référence (arêtes de murs, baies, plafonds) et celles du rendu IA,
 *    chacune avec son orientation (4 classes : horizontale, verticale, deux diagonales).
 * 3. Une ligne de référence est « retrouvée » si le rendu IA a une ligne de même orientation (ou voisine)
 *    à moins de `tolerance` pixels. Un léger décalage global de cadrage est cherché puis signalé.
 * 4. Le taux brut est corrigé du hasard : une image chargée de textures couvre beaucoup de pixels et
 *    retrouverait des lignes par chance. score = (retrouvé − hasard) / (1 − hasard), borné à [0, 1].
 *
 * Ce score est un garde-fou, pas une preuve : il repère les caméras déplacées, les baies inventées ou
 * supprimées, les volumes modifiés. Le contrôle visuel par l'architecte reste nécessaire.
 */
const FidelityCheck = (() => {
  const VERSION = 2;
  const WIDTH = 320;
  // Seuils calibrés sur residence-verandas :
  // - 22/11/2026 (v1) : 5 rendus intérieurs (0,47–0,83), 9 paires croisées (0,06–0,27), perspective 03 (0,09).
  // - 24/11/2026 (v2, grille 3×3) : corpus élargi de 23 paires (8 fidèles vérifiés visuellement : pire tuile
  //   0,357–0,884, ajout inverse ≥ 0,150 ou absent ; infidèles ciblés : b2 suppression arbre/meneau à 0,302,
  //   c2 porte supprimée à 0,000, c1 fenêtre ajoutée sur mur nu à 0,000 en inverse, et photor-sejour-etage
  //   qui supprime deux portes / invente une baie 4 vantaux à 0,229 / 0,000).
  const THRESHOLDS = { faithful: 0.45, review: 0.3, tileFaithful: 0.32, tileReview: 0.15, addedFaithful: 0.1 };
  const REF_SHARE = 0.08;  // part des pixels de référence retenus comme lignes fortes
  const AI_SHARE = 0.12;   // part des pixels IA retenus (plus large : textures et ombres en plus)
  const TILE_SHARE = 0.1;  // part minimale d'arêtes dans une tuile 3×3 pour qu'elle soit évaluée
  const MAX_SHIFT = 0.02;  // décalage de cadrage toléré, en part de la largeur

  function toGray(rgba, width, height) {
    const gray = new Float32Array(width * height);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    return gray;
  }

  function blur(src, w, h) {
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) { sum += src[yy * w + xx]; n++; }
      }
      out[y * w + x] = sum / n;
    }
    return out;
  }

  /** Gradient de Sobel (magnitude, classe d'orientation 0..3 et histogramme) calculé en une passe. */
  function sobelData(gray, w, h) {
    const g = blur(gray, w, h);
    const mag = new Float32Array(w * h), dir = new Uint8Array(w * h);
    let max = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
      const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
      const m = Math.hypot(gx, gy);
      mag[i] = m;
      if (m > max) max = m;
      // Orientation de la ligne (perpendiculaire au gradient), repliée sur [0, 180[ puis en 4 classes.
      const angle = (Math.atan2(gy, gx) * 180 / Math.PI + 90 + 360) % 180;
      dir[i] = Math.round(angle / 45) % 4;
    }
    const bins = 1024, hist = new Uint32Array(bins);
    if (max > 0) for (let i = 0; i < mag.length; i++) hist[Math.min(bins - 1, Math.floor(mag[i] / max * bins))]++;
    return { mag, dir, hist, bins, max };
  }

  function maskFromSobel(s, w, h, share) {
    const target = Math.max(1, Math.round(w * h * share));
    let count = 0, cut = s.bins;
    while (cut > 0 && count < target) count += s.hist[--cut];
    const threshold = Math.max(cut / s.bins * s.max, 1e-6);
    const mask = new Uint8Array(w * h); // 0 = pas de ligne, sinon classe + 1
    const m = 2; // bord ignoré
    for (let y = m; y < h - m; y++) for (let x = m; x < w - m; x++) {
      const i = y * w + x;
      if (s.mag[i] >= threshold) mask[i] = s.dir[i] + 1;
    }
    return mask;
  }

  /** Lignes fortes : les `share` pixels de plus fort gradient (Sobel), avec leur classe d'orientation 0..3. */
  function edges(gray, w, h, share) {
    return maskFromSobel(sobelData(gray, w, h), w, h, share);
  }

  /** Segments droits horizontaux (1) et verticaux (3) d'au moins `minRun` px : filtre feuillage et grain. */
  function straightHV(mask, w, h, minRun) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      let x = 0;
      while (x < w) {
        if (mask[y * w + x] === 1) {
          let end = x;
          while (end < w && mask[y * w + end] === 1) end++;
          if (end - x >= minRun) for (let k = x; k < end; k++) out[y * w + k] = 1;
          x = end;
        } else x++;
      }
    }
    for (let x = 0; x < w; x++) {
      let y = 0;
      while (y < h) {
        if (mask[y * w + x] === 3) {
          let end = y;
          while (end < h && mask[end * w + x] === 3) end++;
          if (end - y >= minRun) for (let k = y; k < end; k++) out[k * w + x] = 3;
          y = end;
        } else y++;
      }
    }
    return out;
  }

  /** Distance de chanfrein (3-4) aux pixels de classe `cls` ou voisine, en pixels. */
  function distanceTo(mask, w, h, cls) {
    const INF = 1e9, d = new Float32Array(w * h);
    for (let i = 0; i < d.length; i++) {
      const c = mask[i] - 1;
      d[i] = c >= 0 && (c === cls || c === (cls + 1) % 4 || c === (cls + 3) % 4) ? 0 : INF;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 3);
      if (y > 0) {
        v = Math.min(v, d[i - w] + 3);
        if (x > 0) v = Math.min(v, d[i - w - 1] + 4);
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4);
      }
      d[i] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x; let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 3);
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + 3);
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4);
        if (x > 0) v = Math.min(v, d[i + w - 1] + 4);
      }
      d[i] = v;
    }
    for (let i = 0; i < d.length; i++) d[i] /= 3;
    return d;
  }

  function verdictOf(score, worstTile = null, addedTile = null) {
    let v = score >= THRESHOLDS.faithful ? 'faithful' : score >= THRESHOLDS.review ? 'review' : 'unfaithful';
    if (worstTile) {
      if (worstTile.score < THRESHOLDS.tileReview) v = 'unfaithful';
      else if (worstTile.score < THRESHOLDS.tileFaithful && v === 'faithful') v = 'review';
    }
    if (addedTile && addedTile.score < THRESHOLDS.addedFaithful && v === 'faithful') v = 'review';
    return v;
  }

  /**
   * Compare deux images en niveaux de gris de même taille.
   * @returns {{ score:number, recall:number, chance:number, shift:{x:number,y:number}, worstTile?:object, addedTile?:object, verdict:string, version:number }}
   */
  function compareGray(refGray, aiGray, w, h) {
    const tolerance = Math.max(2, Math.round(w / 100));
    const refMask = edges(refGray, w, h, REF_SHARE);
    const aiSobel = sobelData(aiGray, w, h);
    const aiMask = maskFromSobel(aiSobel, w, h, AI_SHARE);
    const dist = [0, 1, 2, 3].map(cls => distanceTo(aiMask, w, h, cls));

    const points = [];
    for (let i = 0; i < refMask.length; i++) if (refMask[i]) points.push(i);
    if (!points.length) return { score: 0, recall: 0, chance: 0, shift: { x: 0, y: 0 }, worstTile: null, verdict: 'review', version: VERSION, empty: true };

    // Hasard : part de l'image où une ligne de cette orientation serait « retrouvée » sans rapport avec la référence.
    const coverage = dist.map(d => { let n = 0; for (let i = 0; i < d.length; i++) if (d[i] <= tolerance) n++; return n / d.length; });

    const maxShift = Math.round(w * MAX_SHIFT);
    let best = { recall: -1, chance: 0, x: 0, y: 0 };
    for (let sy = -maxShift; sy <= maxShift; sy += 2) for (let sx = -maxShift; sx <= maxShift; sx += 2) {
      let hit = 0, chance = 0, n = 0;
      for (const i of points) {
        const x = i % w + sx, y = (i / w | 0) + sy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const cls = refMask[i] - 1;
        n++;
        chance += coverage[cls];
        if (dist[cls][y * w + x] <= tolerance) hit++;
      }
      if (!n) continue;
      const recall = hit / n;
      // À rappel égal, on préfère le cadrage le moins décalé.
      if (recall > best.recall + 1e-9 || (Math.abs(recall - best.recall) <= 1e-9 && Math.abs(sx) + Math.abs(sy) < Math.abs(best.x) + Math.abs(best.y))) {
        best = { recall, chance: chance / n, x: sx, y: sy };
      }
    }
    const score = Math.max(0, Math.min(1, (best.recall - best.chance) / Math.max(1e-6, 1 - best.chance)));
    const round = v => Math.round(v * 1000) / 1000;

    // 1. Pire tuile dense (grille 3×3, ref → IA) : repère une ouverture ou un poteau supprimé localement.
    const rN = new Uint32Array(9), rHit = new Uint32Array(9), rCh = new Float64Array(9);
    for (const i of points) {
      const x = i % w, y = (i / w) | 0;
      const tx = x + best.x, ty = y + best.y;
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      const ti = Math.min(2, (y * 3 / h) | 0) * 3 + Math.min(2, (x * 3 / w) | 0);
      const cls = refMask[i] - 1;
      rN[ti]++;
      rCh[ti] += coverage[cls];
      if (dist[cls][ty * w + tx] <= tolerance) rHit[ti]++;
    }
    let worstTile = null;
    const minRefTile = points.length * TILE_SHARE;
    for (let ti = 0; ti < 9; ti++) {
      if (rN[ti] < minRefTile) continue;
      const rec = rHit[ti] / rN[ti], ch = rCh[ti] / rN[ti];
      const sc = Math.max(0, Math.min(1, (rec - ch) / Math.max(1e-6, 1 - ch)));
      if (!worstTile || sc < worstTile.score) worstTile = { row: (ti / 3) | 0, col: ti % 3, score: round(sc) };
    }

    // 2. Contrôle inverse (IA → ref) sur segments droits H/V forts : repère une baie ajoutée sur un mur nu
    //    sans pénaliser le feuillage ou le grain de matière.
    const minRun = Math.max(5, Math.round(w / 32));
    const aiStruct = straightHV(maskFromSobel(aiSobel, w, h, REF_SHARE), w, h, minRun);
    const distRef0 = distanceTo(refMask, w, h, 0);
    const distRef2 = distanceTo(refMask, w, h, 2);
    let c0 = 0, c2 = 0;
    for (let i = 0; i < distRef0.length; i++) {
      if (distRef0[i] <= tolerance) c0++;
      if (distRef2[i] <= tolerance) c2++;
    }
    const covRef0 = c0 / distRef0.length, covRef2 = c2 / distRef2.length;
    const aN = new Uint32Array(9), aHit = new Uint32Array(9), aNew = new Uint32Array(9), aCh = new Float64Array(9);
    let totalStruct = 0;
    for (let i = 0; i < aiStruct.length; i++) {
      const v = aiStruct[i];
      if (!v) continue;
      totalStruct++;
      const x = i % w, y = (i / w) | 0;
      const rx = x - best.x, ry = y - best.y;
      if (rx < 0 || ry < 0 || rx >= w || ry >= h) continue;
      const ti = Math.min(2, (y * 3 / h) | 0) * 3 + Math.min(2, (x * 3 / w) | 0);
      const isH = v === 1;
      aN[ti]++;
      aCh[ti] += isH ? covRef0 : covRef2;
      if ((isH ? distRef0 : distRef2)[ry * w + rx] <= tolerance) aHit[ti]++;
      else aNew[ti]++;
    }
    let addedTile = null;
    const minNewTile = Math.max(15, totalStruct * TILE_SHARE);
    for (let ti = 0; ti < 9; ti++) {
      if (aNew[ti] < minNewTile) continue;
      const rec = aHit[ti] / aN[ti], ch = aCh[ti] / aN[ti];
      const sc = Math.max(0, Math.min(1, (rec - ch) / Math.max(1e-6, 1 - ch)));
      if (sc < THRESHOLDS.addedFaithful && (!addedTile || sc < addedTile.score)) {
        addedTile = { row: (ti / 3) | 0, col: ti % 3, score: round(sc) };
      }
    }

    const result = {
      score: round(score), recall: round(best.recall), chance: round(best.chance),
      shift: { x: round(best.x / w), y: round(best.y / w) },
      worstTile,
      verdict: verdictOf(score, worstTile, addedTile),
      version: VERSION
    };
    if (addedTile) result.addedTile = addedTile;
    return result;
  }

  const LABELS = {
    faithful: 'Fidèle au plan',
    review: 'À vérifier',
    unfaithful: 'Écart géométrique'
  };
  const ZONE_LABELS = [
    ['en haut à gauche', 'en haut au centre', 'en haut à droite'],
    ['au milieu à gauche', 'au centre', 'au milieu à droite'],
    ['en bas à gauche', 'en bas au centre', 'en bas à droite']
  ];
  const zoneOf = tile => tile && ZONE_LABELS[tile.row]?.[tile.col] || '';
  // Arrondi inférieur : un score affiché « 30 % » ne peut pas être sous le seuil de 0,30.
  function describe(result) {
    if (!result) return '';
    const base = `${LABELS[result.verdict] || 'À vérifier'} · ${Math.floor(result.score * 100 + 1e-9)} %`;
    if (result.verdict === 'faithful') return base;
    if (result.worstTile && result.worstTile.score < THRESHOLDS.tileFaithful) {
      const where = zoneOf(result.worstTile);
      if (where) return `${base} — écart local ${where}`;
    }
    if (result.addedTile && result.addedTile.score < THRESHOLDS.addedFaithful) {
      const where = zoneOf(result.addedTile);
      if (where) return `${base} — ajout suspect ${where}`;
    }
    return base;
  }

  // --- Navigateur : chargement des images et passage en niveaux de gris -------------------------------
  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Image illisible : ${String(url).slice(0, 80)}`));
      img.src = url;
    });
  }

  /** Recadrage centré d'une image au rapport `ratio` (comme un « object-fit: cover »). */
  function coverCrop(width, height, ratio) {
    return width / height > ratio
      ? [(width - height * ratio) / 2, 0, height * ratio, height]
      : [0, (height - width / ratio) / 2, width, width / ratio];
  }

  function grayFromImage(img, w, h, crop) {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    const [sx, sy, sw, sh] = crop || [0, 0, img.naturalWidth, img.naturalHeight];
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    return toGray(ctx.getImageData(0, 0, w, h).data, w, h);
  }

  const ZONE_LABELS_EN = [
    ['top-left', 'top-center', 'top-right'],
    ['middle-left', 'center', 'middle-right'],
    ['bottom-left', 'bottom-center', 'bottom-right']
  ];

  /**
   * Détecte les segments droits forts horizontaux (1), verticaux (3) et optionnellement obliques (2 et 4)
   * pour repérer aussi les ouvertures ou murs inventés en perspective fuyante.
   */
  function straightSegments(mask, w, h, minRun, includeOblique = false) {
    const out = straightHV(mask, w, h, minRun);
    if (!includeOblique) return out;
    const traceDiag = (cls, dx, dy) => {
      const seen = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const start = y * w + x;
        if (mask[start] !== cls || seen[start]) continue;
        const pts = [];
        let cx = x, cy = y;
        while (cx >= 0 && cx < w && cy >= 0 && cy < h && mask[cy * w + cx] === cls && !seen[cy * w + cx]) {
          const idx = cy * w + cx;
          seen[idx] = 1;
          pts.push(idx);
          cx += dx; cy += dy;
        }
        if (pts.length >= minRun) for (const idx of pts) out[idx] = cls;
      }
    };
    traceDiag(2, 1, 1);
    traceDiag(4, -1, 1);
    return out;
  }

  /**
   * Convertit une passe binaire d'arêtes géométriques pures (blanc sur noir issue de profondeur + normales)
   * en masque orienté 1..4 sans pollution d'ombres portées ni de grain de texture.
   */
  function structuralMaskFromEdges(edgeGray, w, h) {
    const out = new Uint8Array(w * h);
    const m = 2;
    for (let y = m; y < h - m; y++) for (let x = m; x < w - m; x++) {
      const i = y * w + x;
      if (edgeGray[i] < 110) continue;
      // Orientation locale le long du trait blanc (voisinage 3×3)
      const hScore = (edgeGray[i - 1] > 110 ? 1 : 0) + (edgeGray[i + 1] > 110 ? 1 : 0);
      const vScore = (edgeGray[i - w] > 110 ? 1 : 0) + (edgeGray[i + w] > 110 ? 1 : 0);
      const d1Score = (edgeGray[i - w - 1] > 110 ? 1 : 0) + (edgeGray[i + w + 1] > 110 ? 1 : 0);
      const d2Score = (edgeGray[i - w + 1] > 110 ? 1 : 0) + (edgeGray[i + w - 1] > 110 ? 1 : 0);
      const maxS = Math.max(hScore, vScore, d1Score, d2Score);
      if (maxS === 0) continue;
      if (vScore === maxS) out[i] = 3;
      else if (hScore === maxS) out[i] = 1;
      else if (d1Score === maxS) out[i] = 2;
      else out[i] = 4;
    }
    return out;
  }

  /**
   * Vérifie les zones d'ouvertures projetées 3D→2D (boîtes normalisées [x0,y0,x1,y1]) :
   * repère une fenêtre, baie ou porte murée par l'IA même si le score global reste élevé.
   */
  function verifyProjectedZones(aiMask, w, h, projectedZones, shift = { x: 0, y: 0 }) {
    const openings = Array.isArray(projectedZones?.openings) ? projectedZones.openings : [];
    const missingOpenings = [];
    const sx = Math.round((shift.x || 0) * w);
    const sy = Math.round((shift.y || 0) * h);
    for (const op of openings) {
      const box = Array.isArray(op?.box) && op.box.length >= 4
        ? op.box
        : (Number.isFinite(op?.x) && Number.isFinite(op?.y) && Number.isFinite(op?.w) && Number.isFinite(op?.h)
          ? [op.x, op.y, op.x + op.w, op.y + op.h]
          : null);
      if (!box) continue;
      const x0 = Math.max(2, Math.min(w - 3, Math.round(box[0] * w) + sx));
      const y0 = Math.max(2, Math.min(h - 3, Math.round(box[1] * h) + sy));
      const x1 = Math.max(x0 + 1, Math.min(w - 2, Math.round(box[2] * w) + sx));
      const y1 = Math.max(y0 + 1, Math.min(h - 2, Math.round(box[3] * h) + sy));
      const bw = x1 - x0, bh = y1 - y0;
      if (bw < 6 || bh < 6) continue;
      // On inspecte une bande périmétrique de ±3 px autour du cadre de l'ouverture projetée
      const pad = 3;
      let perimeter = 0, hits = 0;
      for (let x = x0; x <= x1; x++) {
        for (const y of [y0, y1]) {
          perimeter++;
          let found = false;
          for (let dy = -pad; dy <= pad && !found; dy++) {
            const yy = y + dy;
            if (yy >= 0 && yy < h && aiMask[yy * w + x] > 0) found = true;
          }
          if (found) hits++;
        }
      }
      for (let y = y0; y <= y1; y++) {
        for (const x of [x0, x1]) {
          perimeter++;
          let found = false;
          for (let dx = -pad; dx <= pad && !found; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < w && aiMask[y * w + xx] > 0) found = true;
          }
          if (found) hits++;
        }
      }
      const frameRecall = perimeter > 0 ? hits / perimeter : 1;
      if (frameRecall < 0.22) {
        missingOpenings.push({
          type: op.type || 'opening',
          label: op.label || op.type || 'ouverture',
          recall: Math.round(frameRecall * 1000) / 1000,
          zone: ZONE_LABELS[Math.min(2, Math.floor(((y0 + y1) / 2) * 3 / h))]?.[Math.min(2, Math.floor(((x0 + x1) / 2) * 3 / w))] || ''
        });
      }
    }
    return { checked: openings.length, missingOpenings };
  }

  /**
   * Compare une passe d'arêtes géométriques pures (profondeur + normales, zéro ombre portée)
   * face au rendu IA, avec détection des perspectives obliques et contrôle des ouvertures projetées.
   */
  function compareStructuralGray(structEdgeGray, aiGray, w, h, options = {}) {
    const tolerance = Math.max(2, Math.round(w / 95));
    const refMask = structuralMaskFromEdges(structEdgeGray, w, h);
    const aiSobel = sobelData(aiGray, w, h);
    const aiMask = maskFromSobel(aiSobel, w, h, AI_SHARE);
    const dist = [0, 1, 2, 3].map(cls => distanceTo(aiMask, w, h, cls));

    const points = [];
    for (let i = 0; i < refMask.length; i++) if (refMask[i]) points.push(i);
    if (points.length < 25) {
      return { score: 0, recall: 0, chance: 0, shift: { x: 0, y: 0 }, worstTile: null, verdict: 'review', version: VERSION, mode: 'structural', empty: true };
    }

    const coverage = dist.map(d => { let n = 0; for (let i = 0; i < d.length; i++) if (d[i] <= tolerance) n++; return n / d.length; });
    const maxShift = Math.round(w * MAX_SHIFT);
    let best = { recall: -1, chance: 0, x: 0, y: 0 };
    for (let sy = -maxShift; sy <= maxShift; sy += 2) for (let sx = -maxShift; sx <= maxShift; sx += 2) {
      let hit = 0, chance = 0, n = 0;
      for (const i of points) {
        const x = i % w + sx, y = (i / w | 0) + sy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const cls = refMask[i] - 1;
        n++;
        chance += coverage[cls];
        if (dist[cls][y * w + x] <= tolerance) hit++;
      }
      if (!n) continue;
      const recall = hit / n;
      if (recall > best.recall + 1e-9 || (Math.abs(recall - best.recall) <= 1e-9 && Math.abs(sx) + Math.abs(sy) < Math.abs(best.x) + Math.abs(best.y))) {
        best = { recall, chance: chance / n, x: sx, y: sy };
      }
    }
    const score = Math.max(0, Math.min(1, (best.recall - best.chance) / Math.max(1e-6, 1 - best.chance)));
    const round = v => Math.round(v * 1000) / 1000;

    // 1. Pire tuile 3×3 (ref géométrique → IA)
    const rN = new Uint32Array(9), rHit = new Uint32Array(9), rCh = new Float64Array(9);
    for (const i of points) {
      const x = i % w, y = (i / w) | 0;
      const tx = x + best.x, ty = y + best.y;
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      const ti = Math.min(2, (y * 3 / h) | 0) * 3 + Math.min(2, (x * 3 / w) | 0);
      const cls = refMask[i] - 1;
      rN[ti]++; rCh[ti] += coverage[cls];
      if (dist[cls][ty * w + tx] <= tolerance) rHit[ti]++;
    }
    let worstTile = null;
    const minRefTile = points.length * TILE_SHARE;
    for (let ti = 0; ti < 9; ti++) {
      if (rN[ti] < minRefTile) continue;
      const rec = rHit[ti] / rN[ti], ch = rCh[ti] / rN[ti];
      const sc = Math.max(0, Math.min(1, (rec - ch) / Math.max(1e-6, 1 - ch)));
      if (!worstTile || sc < worstTile.score) worstTile = { row: (ti / 3) | 0, col: ti % 3, score: round(sc) };
    }

    // 2. Contrôle inverse (IA → ref géométrique) incluant les lignes fuyantes obliques (classes 1..4)
    const minRun = Math.max(5, Math.round(w / 32));
    const aiStruct = straightSegments(maskFromSobel(aiSobel, w, h, REF_SHARE), w, h, minRun, true);
    const distRef = [0, 1, 2, 3].map(cls => distanceTo(refMask, w, h, cls));
    const covRef = distRef.map(d => { let n = 0; for (let i = 0; i < d.length; i++) if (d[i] <= tolerance) n++; return n / d.length; });
    const aN = new Uint32Array(9), aHit = new Uint32Array(9), aNew = new Uint32Array(9), aCh = new Float64Array(9);
    let totalStruct = 0;
    for (let i = 0; i < aiStruct.length; i++) {
      const v = aiStruct[i];
      if (!v) continue;
      totalStruct++;
      const x = i % w, y = (i / w) | 0;
      const rx = x - best.x, ry = y - best.y;
      if (rx < 0 || ry < 0 || rx >= w || ry >= h) continue;
      const ti = Math.min(2, (y * 3 / h) | 0) * 3 + Math.min(2, (x * 3 / w) | 0);
      const cls = v - 1;
      aN[ti]++; aCh[ti] += covRef[cls];
      if (distRef[cls][ry * w + rx] <= tolerance) aHit[ti]++;
      else aNew[ti]++;
    }
    let addedTile = null;
    const minNewTile = Math.max(15, totalStruct * TILE_SHARE);
    for (let ti = 0; ti < 9; ti++) {
      if (aNew[ti] < minNewTile) continue;
      const rec = aHit[ti] / aN[ti], ch = aCh[ti] / aN[ti];
      const sc = Math.max(0, Math.min(1, (rec - ch) / Math.max(1e-6, 1 - ch)));
      if (sc < THRESHOLDS.addedFaithful && (!addedTile || sc < addedTile.score)) {
        addedTile = { row: (ti / 3) | 0, col: ti % 3, score: round(sc) };
      }
    }

    const shift = { x: round(best.x / w), y: round(best.y / w) };
    let verdict = verdictOf(score, worstTile, addedTile);
    const zoneAudit = options.projectedZones ? verifyProjectedZones(aiMask, w, h, options.projectedZones, shift) : null;
    if (zoneAudit && zoneAudit.missingOpenings.length > 0 && verdict === 'faithful') {
      verdict = 'review';
    }

    const result = {
      score: round(score),
      recall: round(best.recall),
      chance: round(best.chance),
      shift,
      worstTile,
      verdict,
      version: VERSION,
      mode: 'structural'
    };
    if (addedTile) result.addedTile = addedTile;
    if (zoneAudit && zoneAudit.checked > 0) result.openingsAudit = zoneAudit;
    return result;
  }

  /**
   * Contrôle géométrique dédié aux planches 2D techniques (plans, coupes B–B, toitures) :
   * vérifie l'enveloppe/silhouette (IoU), les intrusions parasites dans les marges/ciel au-dessus
   * du toit (ex. muret oblique inventé sur une terrasse) et la fidélité des lignes structurelles.
   */
  function comparePlanSilhouetteGray(refGray, aiGray, w, h, options = {}) {
    const bgCut = Number.isFinite(options.paperThreshold) ? options.paperThreshold : 238;
    const padPx = Math.max(2, Math.round(Math.min(w, h) * 0.025));
    const n = w * h;
    const refFg = new Uint8Array(n);
    const aiFg = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (refGray[i] < bgCut) refFg[i] = 1;
      if (aiGray[i] < bgCut) aiFg[i] = 1;
    }

    // Dilatation de la silhouette de référence (tolérance d'ombres/trait autour de l'enveloppe)
    const refDilated = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!refFg[y * w + x]) continue;
        const y0 = Math.max(0, y - padPx), y1 = Math.min(h - 1, y + padPx);
        const x0 = Math.max(0, x - padPx), x1 = Math.min(w - 1, x + padPx);
        for (let yy = y0; yy <= y1; yy++) {
          const row = yy * w;
          for (let xx = x0; xx <= x1; xx++) refDilated[row + xx] = 1;
        }
      }
    }

    let inter = 0, union = 0, refCount = 0, aiCount = 0, outsideAi = 0, outsidePool = 0;
    let upperOutsideAi = 0, upperPool = 0;
    const upperCut = Math.floor(h * 0.45);
    for (let i = 0; i < n; i++) {
      const r = refFg[i], a = aiFg[i];
      if (r) refCount++;
      if (a) aiCount++;
      if (r && a) inter++;
      if (r || a) union++;
      if (!refDilated[i]) {
        outsidePool++;
        if (a) outsideAi++;
        if ((i / w | 0) < upperCut) {
          upperPool++;
          if (a) upperOutsideAi++;
        }
      }
    }

    const envelopeIoU = union ? inter / union : 0;
    const outsideIntrusion = outsidePool ? outsideAi / outsidePool : 0;
    const skyIntrusion = upperPool ? upperOutsideAi / upperPool : 0;
    const edgeCmp = compareGray(refGray, aiGray, w, h);
    const round = v => Math.round(v * 1000) / 1000;

    // Pénalise fortement une intrusion géométrique dans le ciel/toiture (ex. acrotère oblique inventé)
    const intrusionPenalty = Math.min(0.45, Math.max(0, skyIntrusion - 0.02) * 3.2 + Math.max(0, outsideIntrusion - 0.04) * 1.5);
    const combined = Math.max(0, Math.min(1, edgeCmp.score * 0.65 + envelopeIoU * 0.35 - intrusionPenalty));

    let verdict = edgeCmp.verdict;
    if (skyIntrusion > 0.06 || outsideIntrusion > 0.12 || envelopeIoU < 0.55) {
      verdict = 'unfaithful';
    } else if (skyIntrusion > 0.025 || outsideIntrusion > 0.06 || envelopeIoU < 0.72) {
      if (verdict === 'faithful') verdict = 'review';
    } else if (combined >= THRESHOLDS.faithful && edgeCmp.verdict !== 'unfaithful') {
      verdict = 'faithful';
    }

    return {
      ...edgeCmp,
      score: round(combined),
      verdict,
      version: VERSION,
      mode: 'plan2d-silhouette',
      envelopeIoU: round(envelopeIoU),
      outsideIntrusion: round(outsideIntrusion),
      skyIntrusion: round(skyIntrusion),
      refCoverage: round(refCount / n),
      aiCoverage: round(aiCount / n)
    };
  }

  /** Contrôle 2D complet par URL / data URL pour plans, coupes transversales et toitures. */
  async function comparePlanSilhouette(referenceUrl, aiUrl, options = {}) {
    const [ref, ai] = await Promise.all([loadImage(asUrl(referenceUrl)), loadImage(asUrl(aiUrl))]);
    const ratio = ai.naturalWidth / ai.naturalHeight;
    const w = WIDTH, h = Math.max(8, Math.round(WIDTH / ratio));
    const refGray = grayFromImage(ref, w, h, coverCrop(ref.naturalWidth, ref.naturalHeight, ratio));
    const aiGray = grayFromImage(ai, w, h);
    const result = comparePlanSilhouetteGray(refGray, aiGray, w, h, options);
    result.aspect = Math.round(ratio / (ref.naturalWidth / ref.naturalHeight) * 1000) / 1000;
    return result;
  }

  /** Génère une consigne de correction ciblée en anglais à injecter lors d'un ré-essai approuvé. */
  function retryGuidance(result) {
    if (!result || result.verdict === 'faithful') return '';
    const notes = [];
    if (result.mode === 'plan2d-silhouette') {
      if (Number(result.skyIntrusion) > 0.025) {
        notes.push('Keep the upper sky/roof margin strictly clean and faithful to the reference silhouette: remove any invented angled parapet, dormer, chimney, or extra roof massing.');
      }
      if (Number(result.outsideIntrusion) > 0.06 || Number(result.envelopeIoU) < 0.72) {
        notes.push('Lock the outer 2D orthographic footprint, slab horizons, and roof pitch strictly to reference image 1 with zero drift outside the reference envelope.');
      }
    }
    if (result.worstTile && result.worstTile.score < THRESHOLDS.tileFaithful) {
      const z = ZONE_LABELS_EN[result.worstTile.row]?.[result.worstTile.col] || 'flagged region';
      notes.push(`In the ${z} area, strictly preserve every structural edge, opening frame, and wall contour shown in reference image 2 without omitting or obscuring them.`);
    }
    if (result.addedTile && result.addedTile.score < THRESHOLDS.addedFaithful) {
      const z = ZONE_LABELS_EN[result.addedTile.row]?.[result.addedTile.col] || 'flagged region';
      notes.push(`In the ${z} area, remove any invented windows, doors, frames, or extra partitions not present in the reference blueprint.`);
    }
    if (result.openingsAudit?.missingOpenings?.length) {
      const list = result.openingsAudit.missingOpenings.map(o => `${o.type}${o.zone ? ` (${o.zone})` : ''}`).join(', ');
      notes.push(`Keep all architectural openings clearly visible and glazed/open, specifically: ${list}.`);
    }
    if (!notes.length) {
      notes.push('Lock camera perspective, wall corners, ceiling lines, and openings strictly to reference image 1 and reference image 2 with zero geometric drift.');
    }
    return `CRITICAL GEOMETRIC CORRECTION: ${notes.join(' ')}`;
  }

  /**
   * Compare deux URL (ou data URL). Le modèle d'image impose souvent son format (16:9) : la référence est
   * recadrée au centre au format du rendu IA plutôt que d'étirer l'une des deux images.
   */
  async function compareUrls(referenceUrl, aiUrl) {
    const [ref, ai] = await Promise.all([loadImage(referenceUrl), loadImage(aiUrl)]);
    const ratio = ai.naturalWidth / ai.naturalHeight;
    const w = WIDTH, h = Math.max(8, Math.round(WIDTH / ratio));
    const result = compareGray(grayFromImage(ref, w, h, coverCrop(ref.naturalWidth, ref.naturalHeight, ratio)), grayFromImage(ai, w, h), w, h);
    result.aspect = Math.round(ratio / (ref.naturalWidth / ref.naturalHeight) * 1000) / 1000;
    return result;
  }

  /**
   * Contrôle géométrique avancé face à la passe d'arêtes structurelles pures (zéro bruit d'ombres portées)
   * avec repli automatique vers compareUrls si la passe structurelle est vide ou absente.
   */
  async function compareStructural(structEdgesUrl, aiUrl, options = {}) {
    if (!structEdgesUrl && options.fallbackRefUrl) return compareUrls(options.fallbackRefUrl, aiUrl);
    const [edgesImg, ai] = await Promise.all([loadImage(asUrl(structEdgesUrl)), loadImage(asUrl(aiUrl))]);
    const ratio = ai.naturalWidth / ai.naturalHeight;
    const w = WIDTH, h = Math.max(8, Math.round(WIDTH / ratio));
    const structGray = grayFromImage(edgesImg, w, h, coverCrop(edgesImg.naturalWidth, edgesImg.naturalHeight, ratio));
    const aiGray = grayFromImage(ai, w, h);
    const result = compareStructuralGray(structGray, aiGray, w, h, options);
    if (result.empty && options.fallbackRefUrl) return compareUrls(options.fallbackRefUrl, aiUrl);
    result.aspect = Math.round(ratio / (edgesImg.naturalWidth / edgesImg.naturalHeight) * 1000) / 1000;
    return result;
  }

  /**
   * Format attendu par RenderStudio.renderWithFidelityLoop (branche arena) : score en %, verdict booléen.
   * « Réussi » seulement si le rendu est jugé fidèle ; « à vérifier » compte comme un échec pour relancer.
   */
  function toLoopResult(result) {
    if (!result) return { score: 0, passed: false, details: null };
    return { score: Math.floor(result.score * 100 + 1e-9), passed: result.verdict === 'faithful', details: result };
  }

  function toDiagnosticFinding(result, { entityIds = [], level = null } = {}) {
    const detail = result?.details && typeof result.details === 'object' ? result.details : result;
    if (!detail || !['faithful', 'review', 'unfaithful'].includes(detail.verdict)) {
      return { code: 'fidelity.render_unverifiable', severity: 'unverifiable', level: Number.isInteger(level) ? level : null,
        entityIds: Array.isArray(entityIds) ? entityIds.filter(id => typeof id === 'string') : [],
        evidence: { message: 'Contrôle de fidélité absent ou incomplet : le rendu n’est pas certifié conforme.' }, confidence: 0.05 };
    }
    if (detail.verdict === 'faithful') return null;
    const rawScore = Number(detail.score);
    const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(1, rawScore > 1 ? rawScore / 100 : rawScore)) : null;
    return { code: `fidelity.render_${detail.verdict}`, severity: 'warning', level: Number.isInteger(level) ? level : null,
      entityIds: Array.isArray(entityIds) ? entityIds.filter(id => typeof id === 'string') : [],
      evidence: { message: describe(detail) || 'Fidélité géométrique du rendu à vérifier.', verdict: detail.verdict, score, version: Number.isInteger(detail.version) ? detail.version : null },
      confidence: score ?? 0.2 };
  }

  const asUrl = source => typeof source === 'string' ? source : source.toDataURL('image/png');

  /** Compare une vue de référence et un rendu IA (canvas ou URL) avec le contrôle calibré ci-dessus. */
  async function checkFidelity(original, generated, options = {}) {
    if (options.mode === 'plan2d-silhouette' || options.kind === 'plan2d' || options.kind === 'section2d' || options.kind === 'roof2d') {
      return toLoopResult(await comparePlanSilhouette(asUrl(original), asUrl(generated), options));
    }
    if (options.structuralEdges) {
      return toLoopResult(await compareStructural(options.structuralEdges, generated, {
        projectedZones: options.projectedZones,
        fallbackRefUrl: asUrl(original)
      }));
    }
    return toLoopResult(await compareUrls(asUrl(original), asUrl(generated)));
  }

  return {
    VERSION, THRESHOLDS, LABELS, toGray, edges, coverCrop, compareGray, compareUrls,
    compareStructuralGray, compareStructural, comparePlanSilhouetteGray, comparePlanSilhouette,
    verifyProjectedZones, retryGuidance, verdictOf, describe, checkFidelity, toLoopResult, toDiagnosticFinding
  };
})();

if (typeof module !== 'undefined') module.exports = FidelityCheck;
