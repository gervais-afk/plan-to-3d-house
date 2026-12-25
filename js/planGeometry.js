/**
 * GÉOMÉTRIE DU PLAN : contours réels des sols, des dalles et des murs, en mètres dans le plan (x, z).
 *
 * - region(ajouts, retraits) : union exacte de polygones, moins d'autres polygones (trémies). Une dalle
 *   d'étage devient ainsi un seul volume percé, au lieu d'une plaque par pièce superposée aux voisines.
 * - wallPieces(murs) : coupes de chaque mur à ses extrémités. Deux murs qui se touchent (L, T, X) partagent
 *   une ligne de coupe : ni volume en double, ni trou.
 *
 * Module pur (ni DOM ni three.js), testé par tests/plan-geometry.test.cjs.
 */
const PlanGeometry = (() => {
  const EPS = 1e-6;
  const snap = v => Math.round(v * 1000) / 1000; // au millimètre : absorbe 5,7250000000000005
  const r6 = v => Math.round(v * 1e6) / 1e6;

  const signedArea = loop => loop.reduce((s, p, i) => { const q = loop[(i + 1) % loop.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const rectangle = b => [[b.xMin, b.zMin], [b.xMax, b.zMin], [b.xMax, b.zMax], [b.xMin, b.zMax]];
  const roomPolygon = room => Array.isArray(room?.poly) && room.poly.length >= 3 ? room.poly : rectangle(room.bounds);
  function contains(loop, x, z) {
    let on = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const [xi, zi] = loop[i], [xj, zj] = loop[j];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) on = !on;
    }
    return on;
  }

  // ---------------------------------------------------------------------------
  // UNION ET DIFFÉRENCE DE POLYGONES
  // Le plan est balayé par bandes horizontales entre deux sommets (ou croisements) successifs : dans une
  // bande, aucune arête n'en croise une autre, et l'union se réduit à une union d'intervalles.
  // ---------------------------------------------------------------------------
  function bands(polys) {
    const edges = [], zs = new Set();
    polys.forEach((poly, owner) => poly.pts.forEach((p, i) => {
      const q = poly.pts[(i + 1) % poly.pts.length];
      zs.add(p[1]);
      if (p[1] === q[1]) return;
      const [a, b] = p[1] < q[1] ? [p, q] : [q, p];
      edges.push({ a, b, owner, at: z => z === a[1] ? a[0] : z === b[1] ? b[0] : a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) });
    }));
    for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
      const e = edges[i], f = edges[j], lo = Math.max(e.a[1], f.a[1]), hi = Math.min(e.b[1], f.b[1]);
      if (hi - lo < EPS) continue;
      const d0 = e.at(lo) - f.at(lo), d1 = e.at(hi) - f.at(hi);
      if (d0 * d1 < 0) zs.add(r6(lo + (hi - lo) * d0 / (d0 - d1)));
    }
    const levels = [...zs].sort((p, q) => p - q);
    const out = [];
    for (let i = 1; i < levels.length; i++) {
      const z0 = levels[i - 1], z1 = levels[i], mid = (z0 + z1) / 2;
      const hits = edges.filter(e => e.a[1] < mid && e.b[1] > mid).map(e => ({ e, x: e.at(mid) })).sort((p, q) => p.x - q.x);
      const inside = new Set(), spans = [];
      let from = null;
      for (let k = 0; k < hits.length;) {
        const group = hits[k];
        // Arêtes confondues : appliquées ensemble, sinon deux pièces voisines laisseraient un trait entre elles
        while (k < hits.length && hits[k].x - group.x < 1e-5) { const o = hits[k++].e.owner; inside.has(o) ? inside.delete(o) : inside.add(o); }
        const filled = [...inside].some(o => polys[o].add) && ![...inside].some(o => !polys[o].add);
        if (filled && !from) from = group.e;
        else if (!filled && from) { spans.push([from, group.e]); from = null; }
      }
      out.push({ z0, z1, spans: spans.map(([l, r]) => ({ l0: r6(l.at(z0)), l1: r6(l.at(z1)), r0: r6(r.at(z0)), r1: r6(r.at(z1)) })) });
    }
    return out;
  }

  /** Contours orientés de la région remplie : intérieur à gauche. */
  function outline(list) {
    const segments = [];
    const push = (a, b) => { if (Math.abs(a[0] - b[0]) > EPS || Math.abs(a[1] - b[1]) > EPS) segments.push([a, b]); };
    list.forEach((band, i) => {
      band.spans.forEach(s => { push([s.r0, band.z0], [s.r1, band.z1]); push([s.l1, band.z1], [s.l0, band.z0]); });
      const next = list[i + 1];
      // À la frontière de deux bandes, seul ce qui n'est rempli que d'un côté fait un bord
      const flip = (z, below, above) => {
        const events = [...below.flatMap(([a, b]) => [[a, 0], [b, 0]]), ...above.flatMap(([a, b]) => [[a, 1], [b, 1]])].sort((p, q) => p[0] - q[0]);
        const on = [false, false];
        for (let k = 0; k < events.length;) {
          const x = events[k][0];
          while (k < events.length && events[k][0] - x < EPS) { on[events[k][1]] = !on[events[k][1]]; k++; }
          if (k >= events.length || on[0] === on[1]) continue;
          if (on[1]) push([x, z], [events[k][0], z]); else push([events[k][0], z], [x, z]);
        }
      };
      if (!i) flip(band.z0, [], band.spans.map(s => [s.l0, s.r0]));
      flip(band.z1, band.spans.map(s => [s.l1, s.r1]), next ? next.spans.map(s => [s.l0, s.r0]) : []);
    });

    const key = p => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`;
    const starts = new Map();
    segments.forEach(s => { const k = key(s[0]); if (!starts.has(k)) starts.set(k, []); starts.get(k).push(s); });
    const loops = [], used = new Set();
    for (const first of segments) {
      if (used.has(first)) continue;
      const loop = [];
      let seg = first;
      while (seg && !used.has(seg)) {
        used.add(seg); loop.push(seg[0]);
        const dx = seg[1][0] - seg[0][0], dz = seg[1][1] - seg[0][1];
        // Deux contours qui se touchent en un point : le virage le plus à gauche suit la même matière
        const turn = s => { const ex = s[1][0] - s[0][0], ez = s[1][1] - s[0][1]; return Math.atan2(dx * ez - dz * ex, dx * ex + dz * ez); };
        seg = (starts.get(key(seg[1])) || []).filter(s => !used.has(s)).sort((p, q) => turn(q) - turn(p))[0];
      }
      const clean = loop.filter((p, i) => {
        const a = loop[(i + loop.length - 1) % loop.length], b = loop[(i + 1) % loop.length];
        const ax = p[0] - a[0], az = p[1] - a[1], bx = b[0] - p[0], bz = b[1] - p[1];
        return Math.abs(ax * bz - az * bx) > 1e-5 * Math.max(1e-3, Math.hypot(ax, az) * Math.hypot(bx, bz)) || ax * bx + az * bz < 0;
      });
      if (clean.length >= 3 && Math.abs(signedArea(clean)) > 1e-4) loops.push(clean);
    }
    return loops;
  }

  /**
   * Union des polygones `add`, moins les polygones `cut`.
   * @returns {{ outer: number[][], holes: number[][][] }[]} une entrée par morceau d'un seul tenant
   */
  function region(add, cut = []) {
    const clean = (list, isAdd) => (list || []).filter(p => Array.isArray(p) && p.length >= 3)
      .map(p => ({ add: isAdd, pts: p.map(([x, z]) => [snap(Number(x)), snap(Number(z))]) }))
      .filter(p => p.pts.every(q => q.every(Number.isFinite)));
    const polys = [...clean(add, true), ...clean(cut, false)];
    if (!polys.some(p => p.add)) return [];
    const loops = outline(bands(polys));
    const parts = loops.filter(l => signedArea(l) > 0).map(outer => ({ outer, holes: [], area: signedArea(outer) })).sort((a, b) => a.area - b.area);
    loops.filter(l => signedArea(l) < 0).forEach(hole => {
      // Point juste à l'extérieur du trou (donc dans la matière) : milieu d'un bord, décalé côté plein
      const [p, q] = hole, L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const x = (p[0] + q[0]) / 2 - (q[1] - p[1]) / L * 1e-4, z = (p[1] + q[1]) / 2 + (q[0] - p[0]) / L * 1e-4;
      parts.find(part => contains(part.outer, x, z))?.holes.push(hole);
    });
    return parts.map(({ outer, holes }) => ({ outer, holes }));
  }
  const area = parts => parts.reduce((s, p) => s + signedArea(p.outer) + p.holes.reduce((h, l) => h + signedArea(l), 0), 0);

  /** Trémies qui percent le sol d'un niveau, en polygones. */
  /** Sol du bas des escaliers dont la cage n'est couverte par aucune pièce de l'étage inférieur. */
  function unnamedStairFloors(project) {
    return (project.stairwells || []).filter(s => [s.xMin, s.xMax, s.zMin, s.zMax].every(Number.isFinite) && s.xMax > s.xMin && s.zMax > s.zMin).map((s, i) => {
      const level = (Number(s.level) || 1) - 1, near = (project.rooms || []).filter(r => (Number(r.level) || 0) === level), x = (s.xMin + s.xMax) / 2, z = (s.zMin + s.zMax) / 2;
      const covered = near.some(r => {
        const p = roomPolygon(r).map(q => (Array.isArray(q) ? q : [q.x, q.z]));
        return p.reduce((on, [xi, zi], k) => { const [xj, zj] = p[(k + 1) % p.length]; return (zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi ? !on : on; }, false);
      });
      return covered || !near.length ? null : { id: `sous-escalier-${i}`, name: 'Sous l’escalier', level, habitable: false, floorType: 'tiles', bounds: { xMin: s.xMin, xMax: s.xMax, zMin: s.zMin, zMax: s.zMax } };
    }).filter(Boolean);
  }

  const wellsAt = (stairwells, level) => (stairwells || [])
    .filter(s => (Number(s?.level) || 1) === level && [s.xMin, s.xMax, s.zMin, s.zMax].every(Number.isFinite) && s.xMax > s.xMin && s.zMax > s.zMin)
    .map(rectangle);

  // ---------------------------------------------------------------------------
  // MURS : coupes d'angle
  // Repère d'un mur : `along` depuis son origine, `side` perpendiculaire (+ = (−uz, ux)).
  // Une coupe donne trois points, du nu négatif au nu positif : [along, side] × 3.
  //   joined : false = extrémité libre ; edges : arête verticale visible au nu négatif / positif.
  // ---------------------------------------------------------------------------
  const levelOf = w => Math.max(0, Number(w?.level) || 0);
  const MIN_CROSS = 0.17; // ≈ 10° : en deçà, deux murs sont traités comme parallèles
  const flat = (along, t, joined = false, edges = [true, true]) => ({ points: [[along, -t / 2], [along, 0], [along, t / 2]], joined, edges });

  function wallPieces(walls) {
    const W = (walls || []).map((w, index) => {
      const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1], L = Math.hypot(dx, dz);
      return L > 0.01 && Number(w.thick) > 0 ? { index, level: levelOf(w), o: w.from, L, t: Number(w.thick), u: [dx / L, dz / L], n: [-dz / L, dx / L], openings: w.openings || [] } : null;
    });
    const live = W.filter(Boolean);
    const cross = (a, b) => a[0] * b[1] - a[1] * b[0], dot = (a, b) => a[0] * b[0] + a[1] * b[1];
    const local = (w, p) => [dot([p[0] - w.o[0], p[1] - w.o[1]], w.u), dot([p[0] - w.o[0], p[1] - w.o[1]], w.n)];
    const endPoint = (w, e) => e ? [w.o[0] + w.u[0] * w.L, w.o[1] + w.u[1] * w.L] : [w.o[0], w.o[1]];
    const nodeReach = (a, b) => Math.max(a.t, b.t) / 2 + 0.05;

    /** Coupe du mur `w` sur le nu du mur `host`, côté `sign` de l'axe de `host`. */
    const cutOnFace = (w, host, sign) => {
      const c = cross(w.u, host.u);
      const p0 = [host.o[0] + host.n[0] * sign * host.t / 2, host.o[1] + host.n[1] * sign * host.t / 2];
      const points = [-w.t / 2, 0, w.t / 2].map(side => {
        const q = [w.o[0] + w.n[0] * side, w.o[1] + w.n[1] * side];
        return [cross([p0[0] - q[0], p0[1] - q[1]], host.u) / c, side];
      });
      return { points, joined: true, edges: [true, true] };
    };

    const cuts = new Map(live.map(w => [w, [flat(-w.t / 2, w.t), flat(w.L + w.t / 2, w.t)]]));
    const ends = live.flatMap(w => [0, 1].map(e => ({ w, e, p: endPoint(w, e) })));

    // 1. T : l'extrémité s'arrête au nu du mur traversant
    const free = ends.filter(end => {
      const { w, e, p } = end;
      const host = live.filter(h => h !== w && h.level === w.level && Math.abs(cross(w.u, h.u)) >= MIN_CROSS)
        .filter(h => { const [s, d] = local(h, p), reach = nodeReach(w, h); return s > reach && s < h.L - reach && Math.abs(d) <= (h.t + w.t) / 2 + 1e-6; })
        .sort((a, b) => b.t - a.t)[0];
      if (!host) return true;
      const inward = e ? [-w.u[0], -w.u[1]] : w.u;
      const cut = cutOnFace(w, host, Math.sign(dot(inward, host.n)));
      const depth = cut.points.map(q => e ? w.L - q[0] : q[0]);
      if (Math.max(...depth) > w.L / 2) return false; // mur plus court que l'épaisseur traversée : laissé tel quel
      cuts.get(w)[e] = cut;
      return false;
    });

    // 2. Nœuds : extrémités voisines, coupées suivant l'intersection de leurs nus
    const seen = new Set();
    free.forEach(first => {
      if (seen.has(first)) return;
      const node = [first]; seen.add(first);
      for (let i = 0; i < node.length; i++) free.forEach(o => {
        if (seen.has(o) || o.w === node[i].w || o.w.level !== first.w.level) return;
        if (Math.hypot(o.p[0] - node[i].p[0], o.p[1] - node[i].p[1]) <= nodeReach(o.w, node[i].w)) { seen.add(o); node.push(o); }
      });
      if (node.length < 2 || new Set(node.map(o => o.w)).size < node.length) return;
      const centre = [0, 1].map(k => node.reduce((s, o) => s + o.p[k], 0) / node.length);
      const arms = node.map(o => { const d = o.e ? [-o.w.u[0], -o.w.u[1]] : o.w.u; return { ...o, d, n: [-d[1], d[0]], a: Math.atan2(d[1], d[0]) }; }).sort((p, q) => p.a - q.a);
      // Deux murs partant dans la même direction se recouvrent : aucune coupe ne les sépare
      if (arms.some((a, i) => arms.some((b, j) => j > i && Math.abs(cross(a.d, b.d)) < MIN_CROSS && dot(a.d, b.d) > 0))) return;
      const face = (arm, sign) => [arm.p[0] + arm.n[0] * sign * arm.w.t / 2, arm.p[1] + arm.n[1] * sign * arm.w.t / 2];
      arms.forEach(arm => { arm.corner = {}; arm.edge = {}; });
      arms.forEach((arm, i) => {
        const next = arms[(i + 1) % arms.length], c = cross(arm.d, next.d);
        const p = face(arm, 1), q = face(next, -1);
        const square = a => dot([centre[0] - a.p[0], centre[1] - a.p[1]], a.d);
        let s = square(arm), r = square(next), edge = true;
        if (Math.abs(c) >= MIN_CROSS) {
          const si = cross([q[0] - p[0], q[1] - p[1]], next.d) / c, ri = cross([q[0] - p[0], q[1] - p[1]], arm.d) / c;
          const limit = 3 * Math.max(arm.w.t, next.w.t); // angle très aigu : biseau plutôt qu'une pointe
          if (si > -limit && ri > -limit && si < arm.w.L / 2 && ri < next.w.L / 2) { s = si; r = ri; }
        } else edge = Math.abs(dot([q[0] - p[0], q[1] - p[1]], arm.n)) > 0.002; // murs alignés : pas de couture
        arm.corner[1] = s; next.corner[-1] = r; arm.edge[1] = edge; next.edge[-1] = edge;
      });
      arms.forEach(arm => {
        const { w, e } = arm, t = w.t;
        // Côté « + » du bras sortant = côté « − » du mur quand il part de son extrémité
        const [neg, pos] = e ? [1, -1] : [-1, 1];
        const along = s => e ? w.L - s : s;
        const a0 = along(arm.corner[neg]), a1 = along(arm.corner[pos]);
        let mid = [(a0 + a1) / 2, 0];
        if (arms.length > 2) { const c = local(w, centre); mid = [c[0], Math.max(-t * 0.49, Math.min(t * 0.49, c[1]))]; }
        cuts.get(w)[e] = { points: [[a0, -t / 2], mid, [a1, t / 2]], joined: true, edges: [arm.edge[neg], arm.edge[pos]] };
      });
    });

    const pieces = W.map(w => w ? [{ start: cuts.get(w)[0], end: cuts.get(w)[1] }] : []);

    // 3. X : deux murs qui se croisent en plein milieu ; le plus mince est interrompu par l'autre
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j], c = cross(a.u, b.u);
      if (a.level !== b.level || Math.abs(c) < MIN_CROSS) continue;
      const d = [b.o[0] - a.o[0], b.o[1] - a.o[1]], sa = cross(d, b.u) / c, sb = cross(d, a.u) / c, reach = nodeReach(a, b);
      if (sa <= reach || sa >= a.L - reach || sb <= reach || sb >= b.L - reach) continue;
      const order = a.t < b.t ? [[a, b, sa], [b, a, sb]] : [[b, a, sb], [a, b, sa]];
      for (const [thin, host, s] of order) {
        const sign = Math.sign(dot(thin.u, host.n));
        const before = cutOnFace(thin, host, -sign), after = cutOnFace(thin, host, sign);
        const lo = Math.min(...before.points.map(p => p[0])), hi = Math.max(...after.points.map(p => p[0]));
        if (thin.openings.some(op => op.at + op.w / 2 > lo && op.at - op.w / 2 < hi)) continue;
        const list = pieces[thin.index];
        const k = list.findIndex(p => Math.max(...p.start.points.map(q => q[0])) < lo && Math.min(...p.end.points.map(q => q[0])) > hi && s > 0);
        if (k < 0) continue;
        list.splice(k, 1, { start: list[k].start, end: before }, { start: after, end: list[k].end });
        break;
      }
    }
    return pieces;
  }

  /** Coupe bornée à [lo, hi] le long du mur ; au-delà, coupe droite (bord d'une baie). */
  function clampCut(cut, lo, hi) {
    const alongs = cut.points.map(p => p[0]);
    if (Math.max(...alongs) <= lo + EPS) return { points: cut.points.map(p => [lo, p[1]]), joined: false, edges: [true, true] };
    if (Math.min(...alongs) >= hi - EPS) return { points: cut.points.map(p => [hi, p[1]]), joined: false, edges: [true, true] };
    return { ...cut, points: cut.points.map(p => [Math.max(lo, Math.min(hi, p[0])), p[1]]) };
  }

  /** Tronçons pleins entre deux abscisses d'un mur, coupes d'angle comprises. */
  function wallSpans(pieces, lo = -Infinity, hi = Infinity) {
    return pieces.map(piece => {
      const start = clampCut(piece.start, lo, hi), end = clampCut(piece.end, lo, hi);
      return start.points.some((p, i) => end.points[i][0] - p[0] > 0.02) && start.points.every((p, i) => end.points[i][0] - p[0] > -EPS) ? { start, end } : null;
    }).filter(Boolean);
  }

  /** Emprise au sol d'un tronçon, en coordonnées du plan. */
  function spanFootprint(wall, span) {
    const dx = wall.to[0] - wall.from[0], dz = wall.to[1] - wall.from[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
    return [...span.start.points, ...span.end.points.slice().reverse()].map(([a, s]) => [wall.from[0] + ux * a - uz * s, wall.from[1] + uz * a + ux * s]);
  }

  /**
   * Volumes pleins d'un mur de hauteur `H` : trumeaux, linteaux et allèges.
   * @returns {{ span: object, y: number, height: number }[]} `y` depuis le sol du niveau
   */
  function wallSolids(wall, pieces, H) {
    const solids = [];
    const add = (from, to, y, height) => { if (height > 0.02) wallSpans(pieces, from, to).forEach(span => solids.push({ span, y, height })); };
    let cursor = -Infinity;
    (wall.openings || []).forEach(op => {
      const s = op.at - op.w / 2, e = op.at + op.w / 2, top = op.sill + op.h;
      if (s - cursor > 0.02) add(cursor, s, 0, H);
      add(s, e, top, H - top);
      add(s, e, 0, op.sill);
      cursor = Math.max(cursor, e);
    });
    add(cursor, Infinity, 0, H);
    return solids;
  }

  // Espaces ouverts : leur dessus n'est pas une dalle d'étage
  const OPEN = /terrasse|balcon|v[ée]randa|porche|perron|cour|jardin|all[ée]e|pergola|auvent/i;
  /**
   * Dalle d'un étage : pièces du niveau, dessus des pièces fermées du niveau inférieur, et cloisons (elles
   * comblent l'intervalle entre deux pièces dessinées à leurs nus), moins les trémies.
   */
  function slabParts(project, level, pieces = wallPieces(project.walls)) {
    const outlines = (project.rooms || []).filter(room => levelOf(room) === level || (levelOf(room) === level - 1 && !OPEN.test(room.name || ''))).map(roomPolygon);
    const partitions = (project.walls || []).flatMap((w, i) => w.type !== 'ext' && (levelOf(w) === level || levelOf(w) === level - 1)
      ? wallSpans(pieces[i]).map(span => spanFootprint(w, span)) : []);
    return outlines.length ? region([...outlines, ...partitions], wellsAt(project.stairwells, level)) : [];
  }
  const covers = (parts, x, z) => parts.some(p => contains(p.outer, x, z) && !p.holes.some(h => contains(h, x, z)));

  /** Sections d'un poteau en plan : ses montants s'il est jumelé, sinon un carré. Une taille retouchée à la main l'emporte. */
  function columnParts(c) {
    const size = Number(c.size) || 0.25, parts = Array.isArray(c.parts) ? c.parts.filter(p => p.w > 0 && p.d > 0) : [];
    const read = parts.length && Math.abs(Math.max(...parts.flatMap(p => [p.w, p.d])) - size) < 0.011;
    return (read ? parts : [{ dx: 0, dz: 0, w: size, d: size }]).map(p => ({ x: c.x + (p.dx || 0), z: c.z + (p.dz || 0), w: p.w, d: p.d }));
  }
  /** Marches extérieures : une emprise [xMin, xMax, zMin, zMax] par marche, de la plus haute à la plus basse. */
  function stepTreads(s) {
    return Array.from({ length: Math.max(0, Number(s.count) || 0) }, (_, i) => {
      const xs = [], zs = [];
      for (const p of [s.from, s.to]) for (const k of [i, i + 1]) { xs.push(p[0] + s.out[0] * s.depth * k); zs.push(p[1] + s.out[1] * s.depth * k); }
      return { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...zs), zMax: Math.max(...zs) };
    });
  }

  /** Vantaux d'une porte, chacun comme une petite porte battante : deux pour une porte double, un paquet replié par montant pour une porte pliante. */
  function doorPanels(op) {
    if (!op.fold && Number(op.leaves) !== 2) return [op];
    const w = op.fold ? op.w / 4 : op.w / 2, { fold, leaves, ...rest } = op;
    return [{ ...rest, w, at: op.at - op.w / 2 + w / 2, hinge: 'start' }, { ...rest, w, at: op.at + op.w / 2 - w / 2, hinge: 'end' }];
  }
  /** Porte pliante en plan : deux lignes brisées [u, v], u le long du mur depuis le milieu de la baie, v du côté d'ouverture. */
  function foldLines(op) {
    const step = op.w / 8, up = op.w * 0.14 * ((Number(op.side) || 1) >= 0 ? 1 : -1), half = [0, 1, 2, 3].map(i => [-op.w / 2 + i * step, i % 2 ? up : 0]);
    return [half, half.map(([u, v]) => [-u, v])];
  }

  return { doorPanels, foldLines, columnParts, stepTreads, region, area, signedArea, contains, covers, roomPolygon, wellsAt, unnamedStairFloors, slabParts, wallPieces, wallSpans, wallSolids, spanFootprint };
})();

if (typeof window !== 'undefined') window.PlanGeometry = PlanGeometry;
if (typeof module !== 'undefined') module.exports = PlanGeometry;
