/**
 * ÉLÉMENTS DE FAÇADE : arcs, pignons, balcons, colonnes de véranda (`project.facade`)
 *
 * 1. Lecture : repère les arcs dessinés sur une façade PDF vectorielle (aucun arc n'est ajouté tout seul).
 * 2. 3D : transforme chaque élément en volume, pour la visite et pour la vue temps réel de l'éditeur.
 * 3. Contrôle : compare le nombre d'arcs lus sur les façades au nombre d'arcs du modèle.
 *
 * Les éléments ont leur propre liste : rangés parmi les toitures (`canopies`), ils fausseraient le plan
 * de toiture, les surfaces et l'estimation.
 *
 * Arc   : { kind:'arch', axis:'x'|'z', at, from, to, archFrom, archTo, bottom, spring, crown, top, thick, color }
 *         axis 'x' : panneau le long de x, posé en z = at ; axis 'z' : le long de z, posé en x = at.
 *         bottom = bas du bandeau aux appuis, spring = naissance de l'arc, crown = sommet, top = haut du bandeau.
 *         Hauteurs en mètres depuis le sol fini du rez-de-chaussée. Un bandeau peut dépasser l'arc.
 * Volume: { kind:'solid', role, vertices:[[x,y,z]…], faces:[[i,j,k…]…], color } (faces convexes)
 */
const FacadeElements = (() => {
  const num = v => typeof v === 'number' && Number.isFinite(v);
  const LIMITS = { elements: 200, vertices: 20000, faces: 20000 };

  /** Motif de rejet d'un élément, ou null s'il est utilisable. */
  function problem(e) {
    if (!e || typeof e !== 'object') return 'élément vide';
    if (e.kind === 'arch') {
      if (!['x', 'z'].includes(e.axis)) return 'axe inconnu';
      for (const k of ['at', 'from', 'to', 'archFrom', 'archTo', 'bottom', 'spring', 'crown', 'top']) if (!num(e[k])) return `valeur « ${k} » manquante`;
      if (!(e.from <= e.archFrom && e.archFrom < e.archTo && e.archTo <= e.to)) return 'arc hors de son bandeau';
      if (!(e.bottom <= e.spring && e.spring < e.crown && e.crown <= e.top)) return 'hauteurs incohérentes';
      if (e.crown - e.spring > (e.archTo - e.archFrom) / 2 + 1e-6) return 'arc plus haut qu’un demi-cercle';
      return null;
    }
    if (e.kind === 'solid') {
      if (!Array.isArray(e.vertices) || !Array.isArray(e.faces) || !e.vertices.length || !e.faces.length) return 'volume vide';
      if (e.vertices.length > LIMITS.vertices || e.faces.length > LIMITS.faces) return 'volume trop lourd';
      if (!e.vertices.every(v => Array.isArray(v) && v.length === 3 && v.every(num))) return 'sommet invalide';
      if (!e.faces.every(f => Array.isArray(f) && f.length >= 3 && f.every(i => Number.isInteger(i) && i >= 0 && i < e.vertices.length))) return 'face invalide';
      return null;
    }
    return 'type inconnu';
  }

  function list(project) { return Array.isArray(project?.facade) ? project.facade : []; }
  function valid(project) { return list(project).slice(0, LIMITS.elements).filter(e => !problem(e)); }

  /** Hauteur du bas du bandeau à l'abscisse s : appui plein, puis arc de cercle. */
  function underside(a, s) {
    if (s <= a.archFrom || s >= a.archTo) return a.bottom;
    const half = (a.archTo - a.archFrom) / 2, rise = a.crown - a.spring, r = (half * half + rise * rise) / (2 * rise);
    const d = s - (a.archFrom + a.archTo) / 2;
    return a.crown - r + Math.sqrt(Math.max(0, r * r - d * d));
  }

  /** Triangles (suite de x, y, z) d'un élément valide. */
  function triangles(e, steps = 32) {
    const out = [];
    const face = pts => { for (let i = 1; i < pts.length - 1; i++) out.push(...pts[0], ...pts[i], ...pts[i + 1]); };
    if (e.kind === 'solid') { e.faces.forEach(f => face(f.map(i => e.vertices[i]))); return out; }
    const t = (num(e.thick) && e.thick > 0 ? e.thick : 0.2) / 2;
    const P = (s, y, d) => e.axis === 'x' ? [s, y, e.at + d] : [e.at + d, y, s];
    const profile = [[e.from, e.bottom]];
    if (e.archFrom > e.from) profile.push([e.archFrom, e.bottom]);
    for (let i = 0; i <= steps; i++) {
      const s = e.archFrom + (e.archTo - e.archFrom) * i / steps;
      profile.push([s, i === 0 || i === steps ? e.spring : underside(e, s)]);
    }
    if (e.archTo < e.to) profile.push([e.archTo, e.bottom]);
    profile.push([e.to, e.bottom]);
    for (let i = 0; i < profile.length - 1; i++) {
      const [s0, y0] = profile[i], [s1, y1] = profile[i + 1];
      face([P(s0, y0, -t), P(s1, y1, -t), P(s1, y1, t), P(s0, y0, t)]);            // dessous (et joues)
      if (s1 - s0 < 1e-6) continue;
      for (const d of [-t, t]) face([P(s0, y0, d), P(s1, y1, d), P(s1, e.top, d), P(s0, e.top, d)]);
      face([P(s0, e.top, -t), P(s1, e.top, -t), P(s1, e.top, t), P(s0, e.top, t)]); // dessus
    }
    for (const s of [e.from, e.to]) face([P(s, e.bottom, -t), P(s, e.bottom, t), P(s, e.top, t), P(s, e.top, -t)]);
    return out;
  }

  /** Maillages three.js prêts à poser (positions absolues). */
  function meshes(T, project, { transparent = false } = {}) {
    return valid(project).map(e => {
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(triangles(e), 3));
      geo.computeVertexNormals();
      const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ color: e.color || '#f2eee6', roughness: 0.75, side: T.DoubleSide, transparent, opacity: transparent ? 0 : 1 }));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.facade = e.kind === 'arch' ? 'arch' : e.role || 'solid';
      return mesh;
    });
  }

  /** Déplace tous les éléments avec la maison (recentrage du projet). */
  function translate(project, dx, dz) {
    for (const e of list(project)) {
      if (problem(e)) continue;
      if (e.kind === 'solid') e.vertices.forEach(v => { v[0] += dx; v[2] += dz; });
      else {
        const along = e.axis === 'x' ? dx : dz;
        e.at += e.axis === 'x' ? dz : dx;
        for (const k of ['from', 'to', 'archFrom', 'archTo']) e[k] += along;
      }
    }
  }

  // ---------- LECTURE DES ARCS ----------
  function circleOf(pts) {
    const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
    let uu = 0, vv = 0, uv = 0, uuu = 0, vvv = 0, uvv = 0, vuu = 0;
    for (const p of pts) { const u = p[0] - mx, v = p[1] - my; uu += u * u; vv += v * v; uv += u * v; uuu += u * u * u; vvv += v * v * v; uvv += u * v * v; vuu += v * u * u; }
    const det = uu * vv - uv * uv;
    if (Math.abs(det) < 1e-9) return null;
    const a = (uuu + uvv) / 2, b = (vvv + vuu) / 2, uc = (a * vv - b * uv) / det, vc = (b * uu - a * uv) / det;
    const r = Math.sqrt(uc * uc + vc * vc + (uu + vv) / n), cx = mx + uc, cy = my + vc;
    const err = Math.sqrt(pts.reduce((s, p) => s + (Math.hypot(p[0] - cx, p[1] - cy) - r) ** 2, 0) / n);
    return { cx, cy, r, err };
  }

  /**
   * Arcs d'ouverture dans une liste de segments [[x,y],[x,y]] (y vers le haut).
   * Un arc = une courbe ouverte, bombée vers le haut, appuyée à peu près à la même hauteur des deux côtés.
   * `minWidth` / `maxWidth` : en part de la largeur du dessin (écarte les motifs et le terrain).
   */
  function detectArches(segments, { pageWidth, minWidth = 0.036, maxWidth = 0.5 } = {}) {
    const W = pageWidth || 1, min = W * minWidth, max = W * maxWidth, EPS = W * 0.0006;
    const chains = [];
    // Un même arc est souvent écrit dans le désordre : on relie les petits traits par leurs extrémités,
    // sans angle vif et en tournant toujours du même côté (une tuile ondulée ou un angle droit s'arrête là).
    const short = segments.filter(([a, b]) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return l > 1e-6 && l < max * 0.25; });
    const cell = p => [Math.round(p[0] / EPS), Math.round(p[1] / EPS)];
    const grid = new Map();
    short.forEach(([a, b], k) => [[a, b], [b, a]].forEach(([p, q]) => {
      const [x, y] = cell(p), id = x + ',' + y;
      if (!grid.has(id)) grid.set(id, []);
      grid.get(id).push({ k, p, q });
    }));
    const used = new Uint8Array(short.length);
    const next = (p, q, sign) => {
      const [x, y] = cell(q);
      let best = null;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const c of grid.get((x + dx) + ',' + (y + dy)) || []) {
        if (used[c.k] || Math.hypot(c.p[0] - q[0], c.p[1] - q[1]) > EPS) continue;
        const ux = q[0] - p[0], uy = q[1] - p[1], vx = c.q[0] - c.p[0], vy = c.q[1] - c.p[1];
        const turn = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        if (Math.abs(turn) > 0.5 || (sign && turn * sign < -0.15)) continue;
        if (!best || Math.abs(turn) < Math.abs(best.turn)) best = { ...c, turn };
      }
      return best;
    };
    short.forEach(([a, b], k) => {
      if (used[k]) return;
      used[k] = 1;
      let pts = [a, b], sign = 0;
      for (let side = 0; side < 2; side++) {
        for (let guard = 0; guard < 2000; guard++) {
          const n = next(pts[pts.length - 2], pts[pts.length - 1], sign);
          if (!n) break;
          used[n.k] = 1;
          if (!sign && Math.abs(n.turn) > 0.06) sign = Math.sign(n.turn);
          pts.push(n.q);
        }
        pts.reverse(); sign = -sign;
      }
      if (pts.length >= 7) chains.push(pts);
    });
    const arches = [];
    for (const pts of chains) {
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y1 = Math.max(...ys);
      const A = pts[0], B = pts[pts.length - 1], width = x1 - x0;
      if (width < min || width > max || Math.abs(B[0] - A[0]) < width * 0.9) continue;
      if (Math.abs(A[1] - B[1]) > width * 0.12) continue;
      const rise = y1 - Math.max(A[1], B[1]);
      if (rise < width * 0.05 || rise > width * 0.62) continue;
      const c = circleOf(pts);
      if (!c || c.cy > y1 || c.err > width * 0.03) continue;
      const top = pts.reduce((m, p) => p[1] > m[1] ? p : m, pts[0]);
      if (Math.abs(top[0] - (x0 + x1) / 2) > width * 0.2) continue;
      // Demi-lune fermée par un trait (oculus, imposte) : ce n'est pas un arc de passage.
      const touches = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= EPS * 1.5;
      if (segments.some(([p, q]) => (touches(p, A) && touches(q, B)) || (touches(p, B) && touches(q, A)))) continue;
      // trait doublé (épaisseur, menuiserie) : un seul arc
      if (arches.some(o => Math.abs(o.x0 - x0) < width * 0.12 && Math.abs(o.x1 - x1) < width * 0.12 && Math.abs(o.crown - y1) < width * 0.15)) continue;
      arches.push({ x0, x1, spring: Math.min(A[1], B[1]), crown: y1, rise });
    }
    return arches.sort((p, q) => q.crown - p.crown || p.x0 - q.x0);
  }

  /** Segments d'une page PDF.js (courbes découpées), dans le repère de la page. */
  async function segmentsOfPage(page, OPS) {
    const ol = await page.getOperatorList();
    const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
    const vp = page.getViewport({ scale: 1 });
    const base = vp.transform;  // page tournée comprise ; y vers le bas, retourné ci-dessous
    let m = base.slice();
    const stack = [], out = [];
    const T = (x, y) => [m[0] * x + m[2] * y + m[4], vp.height - (m[1] * x + m[3] * y + m[5])];
    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = ol.fnArray[i], args = ol.argsArray[i];
      if (fn === OPS.save) stack.push(m);
      else if (fn === OPS.restore) m = stack.pop() || m;
      else if (fn === OPS.transform) m = mul(m, args);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (Array.isArray(args?.[0])) m = mul(m, args[0]); }
      else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() || m;
      else if (fn === OPS.constructPath && Array.isArray(args?.[0])) {
        const [ops, c] = args;
        let k = 0, p = null, start = null;
        const bezier = (b1, b2, b3) => {
          const p0 = p;
          for (let j = 1; p0 && j <= 12; j++) {
            const t = j / 12, u = 1 - t, q = [0, 1].map(n => u * u * u * p0[n] + 3 * u * u * t * b1[n] + 3 * u * t * t * b2[n] + t * t * t * b3[n]);
            out.push([p, q]); p = q;
          }
          p = b3;
        };
        for (const op of ops) {
          if (op === OPS.moveTo) { p = start = T(c[k], c[k + 1]); k += 2; }
          else if (op === OPS.lineTo) { const q = T(c[k], c[k + 1]); if (p) out.push([p, q]); p = q; k += 2; }
          else if (op === OPS.curveTo) { bezier(T(c[k], c[k + 1]), T(c[k + 2], c[k + 3]), T(c[k + 4], c[k + 5])); k += 6; }
          else if (op === OPS.curveTo2) { bezier(p, T(c[k], c[k + 1]), T(c[k + 2], c[k + 3])); k += 4; }
          else if (op === OPS.curveTo3) { const e3 = T(c[k + 2], c[k + 3]); bezier(T(c[k], c[k + 1]), e3, e3); k += 4; }
          else if (op === OPS.rectangle) { p = start = T(c[k], c[k + 1]); k += 4; }
          else if (op === OPS.closePath) { if (p && start) out.push([p, start]); p = start; }
        }
      }
    }
    return { segments: out, width: vp.width };
  }

  /** Résultat de lecture d'une façade : { readable, count } — readable=false si la page est une image scannée. */
  async function readFacadePage(page, OPS) {
    try {
      const { segments, width } = await segmentsOfPage(page, OPS);
      if (segments.length < 50) return { readable: false, count: 0 };
      return { readable: true, count: detectArches(segments, { pageWidth: width }).length };
    } catch { return { readable: false, count: 0 }; }
  }

  // ---------- CONTRÔLE AVANT LIVRAISON ----------
  /**
   * Compare les façades du dossier au modèle. Messages en clair, vides si tout concorde.
   * Le total des façades sert de repère : un même arc n'est pas compté sur deux façades opposées.
   */
  function audit(project, sheets) {
    const facades = (Array.isArray(sheets) ? sheets : []).filter(s => s && s.type === 'facade' && s.include !== false);
    const inModel = valid(project).filter(e => e.kind === 'arch' || e.role === 'oculus').length;
    const broken = list(project).length - valid(project).length;
    const messages = [];
    // Deux planches de la même façade (versions successives) : la plus riche compte, une seule fois.
    const byLabel = new Map();
    let unread = 0;
    for (const s of facades) {
      const r = s.facadeArches;
      if (!r || r.readable !== true) { unread++; continue; }
      const key = String(s.label || s.id || '').trim().toLowerCase();
      byLabel.set(key, Math.max(byLabel.get(key) || 0, Math.max(0, Math.floor(Number(r.count)) || 0)));
    }
    const drawn = [...byLabel.values()].reduce((a, b) => a + b, 0);
    if (drawn > inModel) messages.push(`${drawn} arc(s) repéré(s) sur les façades, ${inModel} dans la maquette : arcs à ajouter ou à écarter.`);
    if (unread) messages.push(`${unread} façade(s) sans lecture automatique des arcs : à vérifier à l’œil.`);
    if (broken) messages.push(`${broken} élément(s) de façade illisible(s) : absents de la 3D.`);
    return { drawn, inModel, unread, broken, messages };
  }

  return { problem, valid, list, underside, triangles, meshes, translate, detectArches, segmentsOfPage, readFacadePage, audit };
})();

if (typeof window !== 'undefined') window.FacadeElements = FacadeElements;
if (typeof module !== 'undefined') module.exports = FacadeElements;
