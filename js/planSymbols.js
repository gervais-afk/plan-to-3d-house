/**
 * Mobilier et battants dessinés sur un plan de CAO (mètres, repère X/Z de la feuille).
 * Seul ce qui est dessiné est lu : chaque aplat ou image posé dans la maison est reconnu à sa taille, sa forme,
 * sa pièce et ses voisins. Ce qui n'est pas reconnu est signalé, jamais remplacé par un meuble au hasard.
 */
const PlanSymbols = (() => {
  'use strict';
  const r2 = v => Math.round(v * 100) / 100, dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const WET = /toil|\bwc\b|w\.c|sdb|s\.?\s*d\.?\s*[eb]\b|bain|d['’]eau|douche|sanitaire/i, KITCHEN = /cuisine|kitchen/i, OUTDOOR = /terrasse|v[ée]randa|balcon|porche|patio/i, NIGHT = /cham|\bch\b|suite|dressing|parent/i;
  const KINDS = {
    bed: ['Lit double', 'bed', 0.52, '#dcd6cd'], bedSingle: ['Lit simple', 'bed', 0.5, '#dcd6cd'], nightstand: ['Chevet', 'nightstand', 0.52, '#8d6d4d'], wardrobe: ['Placard / Armoire', 'wardrobe', 2.2, '#ece7df'],
    sofa: ['Canapé', 'sofa', 0.82, '#78716a'], armchair: ['Fauteuil', 'armchair', 0.82, '#8a7f74'], coffeeTable: ['Table basse', 'coffeeTable', 0.4, '#9c7d5a'], tvUnit: ['Meuble TV', 'tvUnit', 0.52, '#35383c'],
    diningTable: ['Table', 'diningTable', 0.76, '#8c6b4a'], diningRound: ['Table ronde', 'diningRound', 0.76, '#8c6b4a'], chair: ['Chaise', 'chair', 0.88, '#3b3d40'], officeChair: ['Fauteuil de bureau', 'chair', 0.95, '#3b3d40'], desk: ['Bureau', 'desk', 0.75, '#8f6f4f'],
    fridge: ['Réfrigérateur', 'fridge', 1.9, '#d6d9dc'], sink: ['Évier inox', 'sink', 0.04, '#b4b9be'], cooktop: ['Plaque cuisson', 'cooktop', 0.05, '#1f2226'], kitchenCounter: ['Plan de travail', 'kitchenCounter', 0.9, '#45494e'],
    toilet: ['Cuvette WC', 'toilet', 0.78, '#f6f6f4'], vanity: ['Lavabo', 'vanity', 0.85, '#f3f1ec'], shower: ['Douche', 'shower', 2.1, '#e6ecef'], bathtub: ['Baignoire', 'bathtub', 0.58, '#f4f6f6'], plantTall: ['Plante', 'plantTall', 1.35, '#4c6b39'], car: ['Voiture', 'car', 1.48, '#5f6b74']
  };
  const ON_COUNTER = new Set(['sink', 'cooktop']);
  /** Couleurs du dessinateur gardées pour les meubles, pas pour les appareils. */
  const TINTED = new Set(['bed', 'bedSingle', 'sofa', 'armchair', 'coffeeTable', 'diningTable', 'diningRound', 'chair', 'officeChair', 'desk', 'wardrobe', 'nightstand']);

  const inPoly = (poly, x, z) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [a, b] = poly[i], [d, e] = poly[j]; if ((b > z) !== (e > z) && x < (d - a) * (z - b) / (e - b) + a) c = !c; } return c; };
  const areaOf = poly => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const boxOf = pts => { const b = [Infinity, -Infinity, Infinity, -Infinity]; for (const [x, z] of pts) { if (x < b[0]) b[0] = x; if (x > b[1]) b[1] = x; if (z < b[2]) b[2] = z; if (z > b[3]) b[3] = z; } return b; };
  const overlap = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[2], b[2]));
  const gapOf = (a, b) => Math.hypot(Math.max(0, a[0] - b[1], b[0] - a[1]), Math.max(0, a[2] - b[3], b[2] - a[3]));

  /** Rectangle le plus serré autour des points : droit, sauf si un rectangle tourné est nettement plus petit. */
  function tightRect(pts) {
    const fit = (ux, uz) => {
      const [a, b, c, d] = boxOf(pts.map(([x, z]) => [x * ux + z * uz, -x * uz + z * ux])), u = (a + b) / 2, v = (c + d) / 2;
      return { x: u * ux - v * uz, z: u * uz + v * ux, axis: [ux, uz], w: b - a, d: d - c };
    };
    let best = fit(1, 0); const straight = best.w * best.d;
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], l = dist(p, q); if (l < 0.12) return; const r = fit((q[0] - p[0]) / l, (q[1] - p[1]) / l); if (r.w * r.d < straight * 0.88 && r.w * r.d < best.w * best.d - 1e-4) best = r; });
    return best;
  }

  function wallFrame(w) {
    const L = dist(w.from, w.to) || 1, ux = (w.to[0] - w.from[0]) / L, uz = (w.to[1] - w.from[1]) / L;
    return { w, L, ux, uz, local: ([x, z]) => [(x - w.from[0]) * ux + (z - w.from[1]) * uz, -(x - w.from[0]) * uz + (z - w.from[1]) * ux] };
  }

  /** Meubles lus : { furniture, unknown }. `fills` : aplats ; `images` : boîtes d'images ; `segments`, `curves` : traits fins. */
  function readFurniture({ fills = [], images = [], segments = [], curves = [], texts = [], walls = [], columns = [], stairs = [], rooms = [] }) {
    if (!walls.length) return { furniture: [], unknown: [] };
    const frames = walls.map(wallFrame), house = boxOf(walls.flatMap(w => [w.from, w.to]));
    const roomAt = (x, z) => rooms.find(r => r.polygon && inPoly(r.polygon, x, z)), nameAt = (x, z) => String(roomAt(x, z)?.name || '');
    const inside = ([x, z]) => x > house[0] - 0.05 && x < house[1] + 0.05 && z > house[2] - 0.05 && z < house[3] + 0.05;
    const inWall = (b, c) => frames.some(f => { const [t, n] = f.local(c); return Math.abs(n) < f.w.thick / 2 + 0.03 && t > -0.12 && t < f.L + 0.12 && Math.min(b[1] - b[0], b[3] - b[2]) < f.w.thick + 0.06; });
    const wallGap = ([x, z], [dx, dz]) => frames.reduce((best, f) => {
      const [t, n] = f.local([x, z]), dn = -dx * f.uz + dz * f.ux, dt = dx * f.ux + dz * f.uz;
      if (Math.abs(dn) < 0.3) return best;
      const s = -n / dn, at = t + dt * s;
      return s > 0 && at > -0.1 && at < f.L + 0.1 ? Math.min(best, s - f.w.thick / 2) : best;
    }, Infinity);

    // 1. Aplats qui ne sont ni mur, ni poteau, ni escalier, ni sol colorié.
    const all = fills.map(poly => ({ poly, rgb: poly.rgb || [255, 255, 255], box: boxOf(poly) })).map(p => ({ ...p, c: [(p.box[0] + p.box[1]) / 2, (p.box[2] + p.box[3]) / 2], area: areaOf(p.poly) })).filter(p => inside(p.c));
    const count = new Map();
    for (const p of all) { p.wall = inWall(p.box, p.c); const k = String(p.rgb); if (p.wall && Math.min(...p.rgb) < 245) count.set(k, (count.get(k) || 0) + 1); }
    const wallInk = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const pieces = all.filter(p => !p.wall && String(p.rgb) !== wallInk && p.area > 0.012 && p.area < 9
      && !columns.some(c => Math.hypot(c.x - p.c[0], c.z - p.c[1]) < 0.35)
      && !stairs.some(s => overlap(p.box, [s.xMin, s.xMax, s.zMin, s.zMax]) > 0.4 * (p.box[1] - p.box[0]) * (p.box[3] - p.box[2])));
    // 2. Aplats superposés : un seul meuble (lit + oreiller + couverture, cuve + réservoir…).
    const sizeOf = b => Math.max(1e-6, (b[1] - b[0]) * (b[3] - b[2])), groups = [];
    for (const p of pieces) {
      const mine = groups.filter(g => g.some(q => overlap(p.box, q.box) > 0.35 * Math.min(sizeOf(p.box), sizeOf(q.box)))), merged = [...mine.flat(), p];
      mine.forEach(g => groups.splice(groups.indexOf(g), 1));
      groups.push(merged);
    }
    let items = groups.map(list => {
      const main = list.reduce((a, b) => (b.area > a.area ? b : a)), pts = list.flatMap(p => p.poly);
      return { list, main, pts, rect: tightRect(list.length > 1 && list.length < 5 ? pts : main.poly.length > 3 ? main.poly : pts), box: boxOf(pts) };
    }).filter(g => g.main.area > 0.025);
    // Modules identiques accolés : un seul canapé.
    const square = g => g.list.length === 1 && g.rect.w > 0.6 && g.rect.w < 1 && g.rect.d > 0.6 && g.rect.d < 1 && g.rect.axis[0] === 1;
    for (let again = true; again;) {
      again = false;
      for (const a of items) for (const b of items) {
        if (again || a === b || !(square(a) || a.modules) || !square(b) || String(a.main.rgb) !== String(b.main.rgb)) continue;
        const row = [0, 2].some(k => Math.abs(a.box[k] - b.box[k]) < 0.03 && Math.abs(a.box[k + 1] - b.box[k + 1]) < 0.03);
        if (!row || gapOf(a.box, b.box) > 0.05) continue;
        const pts = [...a.pts, ...b.pts];
        items = items.filter(g => g !== a && g !== b).concat({ list: [...a.list, ...b.list], main: a.main, pts, rect: tightRect(pts), box: boxOf(pts), modules: true });
        again = true;
      }
    }

    const curvesIn = b => curves.filter(c => c.p0[0] > b[0] - 0.02 && c.p0[0] < b[1] + 0.02 && c.p0[1] > b[2] - 0.02 && c.p0[1] < b[3] + 0.02).length;
    const out = [], unknown = [];
    const put = (kind, g, front, more = {}) => {
      const [name, model, h, color] = KINDS[kind], r = g.rect, along = Math.abs(front[0] * r.axis[0] + front[1] * r.axis[1]) > 0.7;
      // Lit : la couleur de la couverture, pas celle du sommier.
      const cover = /^bed/.test(kind) && g.list.filter(p => p !== g.main).sort((a, b) => b.area - a.area)[0];
      const rgb = (cover || g.main)?.rgb, tint = TINTED.has(kind) && rgb && Math.min(...rgb) < 240;
      const item = { name, symbol: kind === 'officeChair' ? 'chair' : kind, model, w: r2(along ? r.d : r.w), d: r2(along ? r.w : r.d), h, ...(tint ? { planColor: true } : {}), color: tint ? `#${rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}` : color, elev: ON_COUNTER.has(kind) ? 0.9 : 0, x: r.x, z: r.z, rotY: Math.round(Math.atan2(front[0], front[1]) * 1e4) / 1e4, dims: 'local', source: 'pdf-vector', ...more };
      out.push({ kind, g, item, front, box: g.box });
      return item;
    };
    const sides = r => [r.axis, r.axis.map(v => -v), [-r.axis[1], r.axis[0]], [r.axis[1], -r.axis[0]]].map((dir, i) => ({ dir, half: i < 2 ? r.w / 2 : r.d / 2, face: i < 2 ? r.d : r.w }));
    /** Sens « avant » : dos au mur le plus proche, parmi les côtés permis. */
    const fromWall = (r, keep = () => true) => { const s = sides(r).filter(keep).map(o => ({ ...o, gap: wallGap([r.x, r.z], o.dir) - o.half })).sort((a, b) => a.gap - b.gap)[0]; return { front: s.dir.map(v => -v || 0), gap: s.gap }; };
    /** Côté du rectangle qui regarde vers un point. */
    const toward = (r, p) => sides(r).map(s => ({ ...s, dot: s.dir[0] * (p[0] - r.x) + s.dir[1] * (p[1] - r.z) })).sort((a, b) => b.dot - a.dot)[0].dir;
    const turnAway = (r, p) => toward(r, p).map(v => -v || 0);
    /** Pied du lit : dans sa longueur, à l'opposé des oreillers. */
    const footOf = (r, p) => { const ends = sides(r).filter(s => s.half * 2 > Math.max(r.w, r.d) - 0.05).map(s => ({ dir: s.dir, dot: s.dir[0] * (p[0] - r.x) + s.dir[1] * (p[1] - r.z) })).sort((a, b) => a.dot - b.dot); return ends[0].dir; };

    // 3. Reconnaissance, des formes les plus sûres aux plus ambiguës.
    const rest = [];
    for (const g of items) {
      const r = g.rect, L = Math.max(r.w, r.d), S = Math.min(r.w, r.d), room = nameAt(r.x, r.z), n = g.list.length, single = g.main.poly.length, fill = g.main.area / Math.max(1e-6, r.w * r.d);
      const longFace = s => s.face > L - 0.02, white = Math.min(...g.main.rgb) > 245;
      const label = texts.find(t => t.x > g.box[0] && t.x < g.box[1] && t.z > g.box[2] && t.z < g.box[3] && /^(r|f|fr|frigo|r[ée]frig.*)$/i.test(t.str));
      if (label && L < 1.2 && S > 0.45) { put('fridge', g, fromWall(r).front); continue; }
      if (WET.test(room)) {
        if (L > 1.4 && S > 0.6 && S < 1) { put('bathtub', g, fromWall(r, longFace).front); continue; }
        if (n > 1 && L > 0.5 && L < 0.85 && S > 0.3 && S < 0.5 && g.list.some(p => sizeOf(p.box) < sizeOf(g.box) * 0.6)) { const tank = g.list.reduce((a, b) => (sizeOf(b.box) < sizeOf(a.box) ? b : a)); put('toilet', g, turnAway(r, tank.c)); continue; }
        if (S < 0.25 && L > 0.3 && L < 0.7) { rest.push({ g, kind: 'mixer' }); continue; }
        if (L > 0.68 && S > 0.68 && L < 1.4) { put('shower', g, fromWall(r).front); continue; }
        if (L > 0.33 && L < 1.3 && S > 0.3 && S < 0.65) { put('vanity', g, fromWall(r).front); continue; }
      }
      if (KITCHEN.test(room) && white && L > 0.4 && L < 1.3 && S > 0.38 && S < 0.7) { rest.push({ g, kind: 'counterTop' }); continue; }
      if (L > 3.7 && L < 5.3 && S > 1.4 && S < 2.2) { put('car', g, sides(r).find(s => s.face < L - 0.02).dir); continue; }
      if (L > 1.8 && L < 2.3 && S > 0.75 && S < 2.15 && n > 1) { // tête du côté des oreillers : les aplats les plus loin du centre
        const pillow = g.list.filter(p => p !== g.main).reduce((a, b) => (dist(b.c, [r.x, r.z]) > dist(a.c, [r.x, r.z]) ? b : a));
        put(S < 1.15 ? 'bedSingle' : 'bed', g, footOf(r, pillow.c)); continue;
      }
      if (S < 0.32 && L > 0.6 && L < 2 && n > 1 && g.list.some(p => Math.min(p.box[1] - p.box[0], p.box[3] - p.box[2]) < 0.09)) { put('tvUnit', g, fromWall(r, longFace).front); continue; }
      if (single >= 18 && Math.abs(r.w - r.d) < 0.06 && Math.abs(fill - Math.PI / 4) < 0.05 && L > 0.45) { put('diningRound', g, [0, 1]); continue; }
      if (L > 1 && S > 0.22 && S < 0.72 && n === 1) { const back = fromWall(r, longFace); if (back.gap < 0.12) { put('wardrobe', g, back.front); continue; } }
      if ((L > 1.2 || g.modules) && S > 0.65 && S < 1.15 && (g.modules || !NIGHT.test(room) || n > 1)) { put('sofa', g, fromWall(r, longFace).front); continue; }
      rest.push({ g, L, S, n, single, room, fill, r });
    }
    // 4. Ce qui se reconnaît à ses voisins.
    const beds = out.filter(o => /^bed/.test(o.kind)), later = [];
    for (const o of rest) {
      const { g, L, S, n, single, room, r } = o;
      if (o.kind) { later.push(o); continue; }
      const bed = beds.find(b => gapOf(b.box, g.box) < 0.12);
      if (bed && L < 0.7) { put('nightstand', g, bed.front); continue; }
      // Siège : un côté arrondi (le dossier) porte la plupart des sommets.
      if (L > 0.35 && L < 0.57 && S > 0.33 && single >= 8 && n === 1) { const m = g.main.poly.reduce((s, p) => [s[0] + p[0] / single, s[1] + p[1] / single], [0, 0]); put('chair', g, turnAway(r, m)); continue; }
      later.push(o);
    }
    const seats = out.filter(o => o.kind === 'chair'), tops = [];
    for (const o of later) {
      const { g, L, S, n, single, room, r } = o;
      if (o.kind) { tops.push(o); continue; }
      if (n >= 4 && Math.max(g.box[1] - g.box[0], g.box[3] - g.box[2]) > 0.45 && Math.max(g.box[1] - g.box[0], g.box[3] - g.box[2]) < 0.8 && L < 0.8) { const side = Math.min(0.65, g.box[1] - g.box[0], g.box[3] - g.box[2]); put('officeChair', { ...g, rect: { ...r, x: (g.box[0] + g.box[1]) / 2, z: (g.box[2] + g.box[3]) / 2, w: side, d: side } }, [0, 1]); continue; }
      if (L > 0.7 && L < 2.2 && S > 0.35 && S < 1.2 && (n >= 4 || (single > 4 && o.fill < 0.86))) { put('desk', g, [0, 1]); continue; }
      if (L > 0.45 && L < 1.1 && S > 0.45 && S < 1.1 && (single > 4 || !OUTDOOR.test(room)) && L / S < 1.25) {
        const back = fromWall(r); if (OUTDOOR.test(room) && back.gap < 0.4) { put('armchair', g, back.front); continue; }
        const c = roomAt(r.x, r.z)?.polygon, mid = c ? boxOf(c) : g.box; put('armchair', g, toward(r, [(mid[0] + mid[1]) / 2, (mid[2] + mid[3]) / 2])); continue;
      }
      if (single <= 6 && L > 0.6 && L < 3 && S > 0.35 && S < 1.3) { const seated = seats.some(s => gapOf(s.box, g.box) < 0.25); put(seated || L > 1.5 || S > 0.8 ? 'diningTable' : 'coffeeTable', g, r.w >= r.d ? [-r.axis[1], r.axis[0]] : r.axis); continue; }
      if (S > 0.3) unknown.push({ x: r.x, z: r.z, w: r2(L), d: r2(S) });
    }
    // Un bureau et son fauteuil se font face.
    for (const chair of out.filter(o => o.kind === 'officeChair')) {
      const desk = out.filter(o => o.kind === 'desk').sort((a, b) => dist([a.item.x, a.item.z], [chair.item.x, chair.item.z]) - dist([b.item.x, b.item.z], [chair.item.x, chair.item.z]))[0];
      if (!desk) continue;
      const turn = (o, p) => { const f = toward(o.g.rect, p); out.splice(out.indexOf(o), 1); put(o.kind, o.g, f); };
      const a = [desk.item.x, desk.item.z], b = [chair.item.x, chair.item.z];
      turn(desk, b); turn(chair, a);
    }

    // 5. Cuisine : évier et plaque posés sur un plan de travail, dont le nez est un trait fin.
    const worktops = [], plans = tops.filter(o => o.kind === 'counterTop').map(o => o.g), round = g => g.list.filter(p => { const w = p.box[1] - p.box[0], d = p.box[3] - p.box[2]; return p.poly.length > 9 && w > 0.1 && Math.abs(w - d) < 0.03 && Math.abs(p.area / (w * d) - Math.PI / 4) < 0.06; }).length > 2, bowl = g => g.list.some(p => p.poly.length > 9 && sizeOf(p.box) > 0.5 * sizeOf(g.box)), hobs = plans.some(round), most = plans.length > 1 ? Math.max(...plans.filter(g => !bowl(g)).map(g => curvesIn(g.box))) : Infinity;
    for (const { g } of tops.filter(o => o.kind === 'counterTop')) {
      const back = fromWall(g.rect), hob = round(g) || (!hobs && !bowl(g) && curvesIn(g.box) === most && most >= 16); // des feux ronds
      if (back.gap > 0.25) { unknown.push({ x: g.rect.x, z: g.rect.z, w: r2(g.rect.w), d: r2(g.rect.d) }); continue; }
      put(hob ? 'cooktop' : 'sink', g, back.front);
      const k = Math.abs(back.front[0]) > 0.5 ? 0 : 1, sg = Math.sign(back.front[k]) || 1, nose = sg > 0 ? g.box[k * 2 + 1] : g.box[k * 2], wall = (k ? g.rect.z : g.rect.x) - sg * wallGap([g.rect.x, g.rect.z], back.front.map(v => -v)), o = 1 - k;
      let lo = g.box[o * 2], hi = g.box[o * 2 + 1];
      for (let turn = 0; turn < 3; turn++) for (const s of segments) {
        const p = [s.x1, s.z1], q = [s.x2, s.z2]; if (Math.abs(p[k] - nose) > 0.03 || Math.abs(q[k] - nose) > 0.03) continue;
        const a = Math.min(p[o], q[o]), b = Math.max(p[o], q[o]); if (b < lo - 0.08 || a > hi + 0.08 || b - a > 5) continue;
        lo = Math.min(lo, a); hi = Math.max(hi, b);
      }
      const same = worktops.find(w => w.k === k && Math.abs(w.nose - nose) < 0.1 && lo < w.hi + 0.7 && hi > w.lo - 0.7);
      if (same) { same.lo = Math.min(same.lo, lo); same.hi = Math.max(same.hi, hi); } else worktops.push({ k, nose, wall, lo, hi, front: back.front });
    }
    for (const w of worktops) {
      const c = (w.nose + w.wall) / 2, m = (w.lo + w.hi) / 2, d = Math.abs(w.nose - w.wall), len = w.hi - w.lo;
      const rect = w.k ? { x: m, z: c, axis: [1, 0], w: len, d } : { x: c, z: m, axis: [1, 0], w: d, d: len };
      put('kitchenCounter', { rect, box: [rect.x - rect.w / 2, rect.x + rect.w / 2, rect.z - rect.d / 2, rect.z + rect.d / 2] }, w.front);
    }
    // 6. Robinetterie de douche seule : receveur courant de 80 × 80 cm, glissé le long du mur s'il touche un appareil.
    for (const { g } of tops.filter(o => o.kind === 'mixer')) {
      const r = g.rect, back = fromWall(r, s => s.face > Math.max(r.w, r.d) - 0.02), f = back.front, side = [-f[1], f[0]], home = roomAt(r.x, r.z), half = r.axis[0] && Math.abs(f[0]) > 0.5 ? r.w / 2 : r.d / 2, reach = 0.4 - half - Math.max(0, Math.min(0.1, back.gap));
      const spot = [0, 0.1, -0.1, 0.2, -0.2, 0.3, -0.3].map(t => ({ x: r.x + f[0] * reach + side[0] * t, z: r.z + f[1] * reach + side[1] * t })).map(p => ({ ...p, box: [p.x - 0.4, p.x + 0.4, p.z - 0.4, p.z + 0.4] }))
        .map(p => ({ ...p, cost: out.reduce((s, o) => s + overlap(o.box, p.box), 0) + frames.reduce((s, q) => s + overlap(boxOf([q.w.from, q.w.to]).map((v, i) => v + (i % 2 ? 1 : -1) * q.w.thick / 2), p.box), 0) + (home?.polygon && !inPoly(home.polygon, p.x, p.z) ? 1 : 0) })).sort((a, b) => a.cost - b.cost)[0];
      put('shower', { rect: { x: spot.x, z: spot.z, axis: [1, 0], w: 0.8, d: 0.8 }, box: spot.box }, f, { name: 'Douche (receveur supposé)' });
    }
    // 7. Images (plantes) : les petites, posées sur une table, sont de la décoration.
    const shots = [];
    for (const b of images) { const near = shots.filter(s => gapOf(s, b) < 0.03); near.forEach(s => shots.splice(shots.indexOf(s), 1)); shots.push(boxOf([b, ...near].flatMap(s => [[s[0], s[2]], [s[1], s[3]]]))); }
    for (const b of shots) {
      const w = b[1] - b[0], d = b[3] - b[2], x = (b[0] + b[1]) / 2, z = (b[2] + b[3]) / 2;
      if (w < 0.28 || w > 1.3 || d < 0.28 || d > 1.3 || !inside([x, z]) || out.some(o => overlap(o.box, b) > 0.5 * w * d)) continue;
      const m = Math.max(w, d); put('plantTall', { rect: { x, z, axis: [1, 0], w: m, d: m }, box: b }, [0, 1]);
    }
    for (const o of out) { o.item.x = r2(o.item.x); o.item.z = r2(o.item.z); }
    return { furniture: out.map(o => o.item), unknown };
  }

  /**
   * Battants dessinés devant chaque baie : un vantail part d'un montant ; deux vantaux qui se rejoignent font une
   * porte double ; un vantail court qui revient vers le mur fait une porte pliante. Complète les ouvertures en place.
   * Une cloison pliante sans mur (douche, dressing) est rendue à part : { partitions }.
   */
  function readLeaves({ walls = [], segments = [], curves = [] }) {
    const segs = segments.map(s => ({ a: [s.x1, s.z1], b: [s.x2, s.z2] })).map(s => ({ ...s, len: dist(s.a, s.b) })).filter(s => s.len > 0.18 && s.len < 1.7), used = new Set(), changes = [];
    for (const w of walls) {
      const f = wallFrame(w), lim = w.thick / 2 + 0.05;
      for (const o of w.openings || []) {
        if (!['door', 'open'].includes(o.type)) continue;
        const loc = p => { const [t, n] = f.local(p); return [t - o.at, n]; };
        const near = segs.map(s => ({ s, p: loc(s.a), q: loc(s.b) })).filter(e => [e.p, e.q].every(([u, v]) => Math.abs(u) < o.w / 2 + 0.08 && Math.abs(v) < o.w + 0.1)), leaves = [];
        for (const e of near) for (const [p, q] of [[e.p, e.q], [e.q, e.p]]) {
          if (Math.abs(p[1]) > lim || Math.abs(Math.abs(p[0]) - o.w / 2) > 0.12 || Math.abs(q[1]) < Math.max(lim, e.s.len * 0.3) || Math.abs(q[0]) > Math.abs(p[0]) + 0.05) continue;
          // Pli suivant : même longueur, repart de la pointe vers le mur.
          const next = near.find(n => n !== e && Math.abs(n.s.len - e.s.len) < 0.05 && [[n.p, n.q], [n.q, n.p]].some(([a, b]) => dist(a, q) < 0.04 && Math.abs(b[1]) < lim + 0.03 && Math.abs(b[0]) < Math.abs(q[0])));
          leaves.push({ hinge: p[0] < 0 ? 'start' : 'end', side: q[1] > 0 ? 1 : -1, tip: q[0], len: e.s.len, fold: Boolean(next), arc: curves.some(c => [[c.p0, c.p3], [c.p3, c.p0]].some(([a, b]) => dist(loc(a), q) < 0.05 && Math.abs(loc(b)[1]) < lim)), segs: [e.s, next?.s].filter(Boolean) });
        }
        const folds = leaves.filter(l => l.fold), by = h => leaves.filter(l => l.hinge === h && !l.fold).sort((a, b) => b.len - a.len)[0], A = by('start'), B = by('end');
        let read = null, from = [];
        if (folds.length) { from = folds; read = { type: 'door', fold: true, hinge: folds[0].hinge, side: folds[0].side }; }
        else if (A && B && A.side === B.side && Math.abs(A.len - B.len) < 0.12 && A.len > o.w * 0.35 && A.len < o.w * 0.65 && (Math.abs(A.tip - B.tip) < o.w * 0.5 || (A.arc && B.arc))) { from = [A, B]; read = { type: 'door', leaves: 2, hinge: 'start', side: A.side }; }
        else { const l = [A, B].filter(Boolean).filter(x => x.len > o.w * 0.7 && (o.type === 'door' || x.arc)) // sans arc, un trait seul peut être une marche ou un meuble
        .sort((a, b) => b.len - a.len)[0]; if (l) { from = [l]; read = { type: 'door', hinge: l.hinge, side: l.side }; } }
        if (!read) continue;
        const was = o.type;
        if (!read.leaves) delete o.leaves;
        Object.assign(o, read, { sill: 0 });
        from.flatMap(l => l.segs).forEach(s => used.add(s));
        changes.push({ wall: w, opening: o, was });
      }
    }
    // Zigzags restants : trois plis égaux au moins, d'un mur à l'autre.
    const partitions = [], free = segs.filter(s => !used.has(s) && s.len < 0.5), taken = new Set();
    for (const start of free) {
      if (taken.has(start)) continue;
      const chain = [start], pts = [start.a, start.b];
      for (let grown = true; grown && chain.length < 16;) {
        grown = false;
        for (const s of free) {
          if (chain.includes(s) || taken.has(s) || Math.abs(s.len - start.len) > 0.05) continue;
          for (const [a, b] of [[s.a, s.b], [s.b, s.a]]) {
            if (dist(pts.at(-1), a) < 0.03 && dist(pts.at(-2), b) > 0.05) { pts.push(b); chain.push(s); grown = true; break; }
            if (dist(pts[0], a) < 0.03 && dist(pts[1], b) > 0.05) { pts.unshift(b); chain.push(s); grown = true; break; }
          }
          if (grown) break;
        }
      }
      if (chain.length < 3) continue;
      const b = boxOf(pts), k = b[1] - b[0] > b[3] - b[2] ? 0 : 1, o = 1 - k, lo = b[k * 2], hi = b[k * 2 + 1], band = b[o * 2 + 1] - b[o * 2];
      const flips = pts.slice(1).every((p, i) => i === 0 || (p[o] - pts[i][o]) * (pts[i][o] - pts[i - 1][o]) < 0), onward = pts.slice(1).every((p, i) => (p[k] - pts[i][k]) * (pts.at(-1)[k] - pts[0][k]) > 0);
      if (!flips || !onward || band > 0.45 || band < 0.08 || hi - lo < 0.7 || hi - lo > 4) continue;
      // Le rail porte les extrémités de la porte ; il va jusqu'à l'axe des deux murs voisins.
      const rail = Math.abs(pts[0][o] - b[o * 2]) < Math.abs(pts[0][o] - b[o * 2 + 1]) ? b[o * 2] : b[o * 2 + 1], far = rail === b[o * 2] ? 1 : -1;
      const meets = walls.map(wallFrame).filter(f => Math.abs(k ? f.uz : f.ux) < 0.02).map(f => ({ at: f.w.from[k], half: f.w.thick / 2, a: Math.min(f.w.from[o], f.w.to[o]), b: Math.max(f.w.from[o], f.w.to[o]) })).filter(m => rail > m.a - 0.1 && rail < m.b + 0.1);
      const before = meets.filter(m => Math.abs(m.at - lo) < 0.3).sort((x, y) => Math.abs(x.at - lo) - Math.abs(y.at - lo))[0], after = meets.filter(m => Math.abs(m.at - hi) < 0.3).sort((x, y) => Math.abs(x.at - hi) - Math.abs(y.at - hi))[0];
      if (!before || !after || before === after) continue;
      chain.forEach(s => taken.add(s));
      const at = u => { const p = []; p[k] = u; p[o] = rail; return p.map(v => Math.round(v * 1000) / 1000); }, s0 = before.at + before.half, s1 = after.at - after.half, w = s1 - s0;
      partitions.push({ from: at(before.at), to: at(after.at), w: r2(w), at: r2((s0 + s1) / 2 - before.at), side: (k ? -far : far) > 0 ? 1 : -1 });
    }
    // Porte pliante dessinée en deux moitiés, repliées contre deux murs qui se font face, dans un passage sans mur.
    const halves = [], frames = walls.map(wallFrame), cell = p => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`, ends = new Map();
    // un pli est toujours en biais ; les hachures et les flèches de cotes sont écartées par la suite de plis elle-même
    const slanted = free.filter(s => !taken.has(s) && Math.min(Math.abs(s.a[0] - s.b[0]), Math.abs(s.a[1] - s.b[1])) > 0.08);
    for (const s of slanted) for (const p of [s.a, s.b]) { const c = cell(p); if (!ends.has(c)) ends.set(c, []); ends.get(c).push(s); }
    const touching = (p, but) => [-1, 0, 1].flatMap(i => [-1, 0, 1].flatMap(j => ends.get(cell([p[0] + i / 20, p[1] + j / 20])) || [])).filter(s => s !== but && Math.min(dist(s.a, p), dist(s.b, p)) < 0.03);
    for (const s of slanted) for (const [foot, tip] of [[s.a, s.b], [s.b, s.a]]) {
      if (halves.some(h => h.segs.includes(s)) || touching(foot, s).length || !frames.some(f => { const [t, n] = f.local(foot); return Math.abs(n) < 0.3 && t > -0.2 && t < f.L + 0.2; })) continue;
      const chain = [s], pts = [foot, tip];
      for (let next = touching(tip, s); next.length === 1 && chain.length < 5 && Math.abs(next[0].len - s.len) < 0.05 && !chain.includes(next[0]);) { const n = next[0]; pts.push(dist(n.a, pts.at(-1)) < 0.03 ? n.b : n.a); chain.push(n); next = touching(pts.at(-1), n); }
      if (chain.length < 2 || chain.length > 4) continue;
      const box = boxOf(pts), zig = k => pts.slice(1).every((p, i) => Math.abs(Math.abs(p[1 - k] - pts[i][1 - k]) - (box[(1 - k) * 2 + 1] - box[(1 - k) * 2])) < 0.03 && (p[k] - pts[i][k]) * (pts.at(-1)[k] - pts[0][k]) > 0);
      if (zig(0) || zig(1)) halves.push({ segs: chain, len: s.len, box });
    }
    for (const A of halves) for (const B of halves) for (const k of [0, 1]) {
      const o = 1 - k, a = A.box, b = B.box, lo = a[k * 2], hi = b[k * 2 + 1], band = a[o * 2 + 1] - a[o * 2];
      if (A.done || B.done || A === B || A.segs.length + B.segs.length < 4 || a[k * 2 + 1] > b[k * 2] - 0.15 || hi - lo < 1 || hi - lo > 4 || Math.abs(A.len - B.len) > 0.05 || band > 0.45 || band < 0.12 || Math.abs(a[o * 2] - b[o * 2]) > 0.04 || Math.abs(a[o * 2 + 1] - b[o * 2 + 1]) > 0.04) continue;
      const foot = (h, edge) => h.segs.flatMap(s => [s.a, s.b]).sort((p, q) => Math.abs(p[k] - edge) - Math.abs(q[k] - edge))[0][o], rail = foot(A, lo);
      if (Math.abs(rail - foot(B, hi)) > 0.04) continue;
      const sides = walls.map(wallFrame).filter(f => Math.abs(k ? f.uz : f.ux) < 0.02).map(f => ({ at: f.w.from[k], half: f.w.thick / 2, a: Math.min(f.w.from[o], f.w.to[o]), b: Math.max(f.w.from[o], f.w.to[o]) })).filter(m => rail > m.a - 0.15 && rail < m.b + 0.15);
      const near = u => sides.filter(m => Math.abs(m.at - u) < 0.3).sort((x, y) => Math.abs(x.at - u) - Math.abs(y.at - u))[0], before = near(lo), after = near(hi);
      const at = u => { const p = []; p[k] = u; p[o] = rail; return p.map(v => Math.round(v * 1000) / 1000); };
      if (!before || !after || before === after || walls.map(wallFrame).some(f => { const [t, n] = f.local(at((lo + hi) / 2)); return t > 0 && t < f.L && Math.abs(n) < 0.3 && Math.abs(k ? f.uz : f.ux) > 0.9; })) continue;
      A.done = B.done = true;
      const far = Math.abs(rail - a[o * 2]) < Math.abs(rail - a[o * 2 + 1]) ? 1 : -1, s0 = before.at + before.half, s1 = after.at - after.half;
      partitions.push({ from: at(before.at), to: at(after.at), w: r2(s1 - s0), at: r2((s0 + s1) / 2 - before.at), side: (k ? -far : far) > 0 ? 1 : -1 });
    }
    return { changes, partitions };
  }

  return { readFurniture, readLeaves, tightRect };
})();

if (typeof window !== 'undefined') window.PlanSymbols = PlanSymbols;
if (typeof module !== 'undefined') module.exports = PlanSymbols;
