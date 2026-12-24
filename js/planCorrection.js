/**
 * CONFIANCE ET CORRECTION D'UN PLAN IMPORTÉ — géométrie pure, sans DOM ni appel réseau.
 *
 * - score : indice de cohérence (0–100) de chaque mur, ouverture et pièce, avec ses motifs. Il est
 *   calculé sur des faits vérifiables (jonctions, encre retrouvée sous le tracé, pièce bordée…) et
 *   non demandé au modèle IA, dont l'assurance n'est pas une mesure ;
 * - inkCoverage : part d'un mur réellement dessinée sur l'image du plan ;
 * - fixesFor / applyFix : corrections qui modifient vraiment la proposition ;
 * - inspect : contrôles topologiques rejoués sur la proposition corrigée.
 *
 * Les murs sont en mètres : { from:[x,z], to:[x,z], thick, type, openings }. Le champ `review`
 * porte les indices de lecture ; `strip` le retire avant l'entrée dans le projet.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.PlanCorrection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const topology = () => (typeof AITopology !== 'undefined' ? AITopology : typeof require === 'function' ? require('./aiTopology.js') : null);
  const spatial = () => (typeof EditorSpatial !== 'undefined' ? EditorSpatial : typeof require === 'function' ? require('./editorSpatial.js') : null);

  const RELIABLE = 75;   // au-dessus : fiable
  const DOUBTFUL = 45;   // en dessous : douteux
  const JOIN_REACH = 1;  // un bout de mur ne se prolonge jamais de plus d'un mètre
  const ATTACH_REACH = 1.5;

  const r2 = v => Math.round(v * 100) / 100;
  const m = v => v.toFixed(2).replace('.', ',');
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const len = w => dist(w.from, w.to);
  const isWall = w => !!w && Array.isArray(w.from) && Array.isArray(w.to);
  const wallMid = w => ({ x: r2((w.from[0] + w.to[0]) / 2), z: r2((w.from[1] + w.to[1]) / 2) });

  function roomPoly(room) {
    if (Array.isArray(room?.poly) && room.poly.length >= 3) return room.poly;
    const b = room?.bounds;
    return b ? [[b.xMin, b.zMin], [b.xMax, b.zMin], [b.xMax, b.zMax], [b.xMin, b.zMax]] : null;
  }
  function roomMid(room) {
    const b = room?.bounds;
    return b ? { x: r2((b.xMin + b.xMax) / 2), z: r2((b.zMin + b.zMax) / 2) } : null;
  }
  function openingPoint(wall, opening) {
    const L = len(wall) || 1, t = (opening.at || 0) / L;
    return { x: r2(wall.from[0] + (wall.to[0] - wall.from[0]) * t), z: r2(wall.from[1] + (wall.to[1] - wall.from[1]) * t) };
  }
  const roomArea = room => { const p = roomPoly(room); return p ? topology().polygonArea(p) : 0; };
  const segDist = (p, w) => topology().pointToSegmentDist(p, w.from, w.to);
  const touches = (p, w) => segDist(p, w) <= Math.max(0.12, (w.thick || 0.2) / 2 + 0.05);

  function freeEnds(wall, walls) {
    return ['from', 'to'].filter(end => !walls.some(o => o !== wall && isWall(o) && touches(wall[end], o)));
  }

  /** Part de la surface de `a` recouverte par `b`, estimée sur une grille. */
  function overlapShare(a, b) {
    const pa = roomPoly(a), pb = roomPoly(b);
    if (!pa || !pb) return 0;
    const xs = pa.map(p => p[0]), zs = pa.map(p => p[1]);
    const x0 = Math.min(...xs), z0 = Math.min(...zs), dx = (Math.max(...xs) - x0) / 20, dz = (Math.max(...zs) - z0) / 20;
    const T = topology();
    let inside = 0, both = 0;
    for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) {
      const x = x0 + (i + 0.5) * dx, z = z0 + (j + 0.5) * dz;
      if (!T.pointInPolygon(pa, x, z)) continue;
      inside++;
      if (T.pointInPolygon(pb, x, z)) both++;
    }
    return inside ? both / inside : 0;
  }

  /** Part du contour d'une pièce longée par un mur. */
  function enclosedShare(room, walls) {
    const poly = roomPoly(room);
    if (!poly) return 0;
    let total = 0, held = 0;
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length], n = Math.max(1, Math.ceil(dist(a, b) / 0.25));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        total++;
        if (walls.some(w => segDist(p, w) <= (w.thick || 0.2) / 2 + 0.2)) held++;
      }
    });
    return total ? held / total : 0;
  }

  function bordersRoom(wall, rooms) {
    const L = len(wall) || 1, nx = -(wall.to[1] - wall.from[1]) / L, nz = (wall.to[0] - wall.from[0]) / L;
    const off = (wall.thick || 0.2) / 2 + 0.15, T = topology();
    return [0.25, 0.5, 0.75].some(t => [off, -off].some(o => {
      const x = wall.from[0] + (wall.to[0] - wall.from[0]) * t + nx * o, z = wall.from[1] + (wall.to[1] - wall.from[1]) * t + nz * o;
      return rooms.some(r => { const p = roomPoly(r); return p && T.pointInPolygon(p, x, z); });
    }));
  }

  const levelOf = score => (score >= RELIABLE ? 'fiable' : score >= DOUBTFUL ? 'à vérifier' : 'douteux');

  function rate(kind, target, position, label, penalties) {
    const hits = penalties.filter(p => p && p[0]);
    const score = Math.max(0, 100 - hits.reduce((s, p) => s + p[1], 0));
    return { kind, target, key: target.review?.key || null, position, label, score, level: levelOf(score), reasons: hits.map(p => p[2]) };
  }

  /** Indice de cohérence de chaque élément de la proposition. */
  function score(proposal) {
    const walls = (proposal?.walls || []).filter(isWall), rooms = proposal?.rooms || [], out = [];
    walls.forEach(w => {
      const e = w.review || {}, free = freeEnds(w, walls).length, L = len(w);
      const gap = free ? joinMoves(w, walls).filter(mv => mv.wall === w).reduce((g, mv) => Math.max(g, dist(w[mv.end], mv.point)), 0) : 0;
      const rating = rate('mur', w, wallMid(w), w.type === 'ext' ? 'Mur extérieur' : 'Cloison', [
        [w.uncertain === true, 40, 'signalé incertain à la lecture'],
        [free > 0, 20 * free, free > 1 ? 'aucune extrémité ne rejoint un autre mur' : 'une extrémité ne rejoint aucun mur'],
        [gap > 0, 15, `s’arrête à ${m(gap)} m du mur voisin : l’espace reste ouvert`],
        [w.type === 'ext' && rooms.length > 0 && !bordersRoom(w, rooms), 25, 'mur extérieur qui ne borde aucune pièce'],
        [Number.isFinite(e.ink) && e.ink < 0.6, 45, `trait retrouvé sur ${Math.round(e.ink * 100)} % du mur seulement`],
        [Number.isFinite(e.ink) && e.ink >= 0.6 && e.ink < 0.85, 15, `trait interrompu (${Math.round(e.ink * 100)} % du mur)`],
        [e.straightened > 2, 15, `redressé de ${String(r2(e.straightened)).replace('.', ',')}°`],
        [L < 0.5, 10, `mur très court (${m(L)} m)`]
      ]);
      out.push(rating);
      (w.openings || []).forEach(o => {
        const oe = o.review || {};
        const names = { door: 'Porte', window: 'Fenêtre', bay: 'Baie' };
        out.push(rate('ouverture', o, openingPoint(w, o), names[o.type] || 'Passage', [
          [o.uncertain === true, 40, 'signalée incertaine à la lecture'],
          [oe.defaultWidth === true, 20, 'largeur non lue, valeur courante appliquée'],
          [oe.snapped > 0.25, 20, `ramenée de ${m(oe.snapped || 0)} m sur le mur`],
          [o.type === 'door' && (o.w > 1.8 || o.w < 0.6), 20, `largeur inhabituelle pour une porte (${m(o.w || 0)} m)`],
          [rating.score < DOUBTFUL, 20, 'posée sur un mur douteux']
        ]));
      });
    });
    rooms.forEach(r => {
      if (!roomPoly(r)) return;
      const share = enclosedShare(r, walls);
      const twin = rooms.find(o => o !== r && overlapShare(r, o) > 0.1);
      out.push(rate('pièce', r, roomMid(r), String(r.name || 'Pièce'), [
        [r.uncertain === true, 40, 'signalée incertaine à la lecture'],
        [share < 0.35, 40, `contour longé par des murs sur ${Math.round(share * 100)} % seulement`],
        [share >= 0.35 && share < 0.7, 20, `contour ouvert (${Math.round(share * 100)} % de murs)`],
        [!!twin, 40, twin ? `recouvre « ${twin.name || 'une autre pièce'} »` : ''],
        [r.review?.unnamed === true, 30, 'nom à renseigner']
      ]));
    });
    return out;
  }

  function summary(ratings) {
    const count = level => ratings.filter(r => r.level === level).length;
    return { reliable: count('fiable'), check: count('à vérifier'), doubtful: count('douteux'), total: ratings.length };
  }

  /**
   * Part d'un mur (hors ouvertures) sous laquelle l'image porte de l'encre. Un mur plein, un mur
   * hachuré et un double trait donnent tous ≈ 1 ; un mur inventé sur du papier blanc donne ≈ 0.
   * @param {{data:Uint8Array|Uint8ClampedArray,width:number,height:number}} gray luminance, 1 octet/pixel
   */
  function inkCoverage(gray, a, b, halfPx, skips = []) {
    const hist = new Uint32Array(256), { data, width, height } = gray;
    if (gray.dark === undefined) {
      for (let i = 0; i < data.length; i++) hist[data[i]]++;
      const at = q => { let n = 0; for (let v = 0; v < 256; v++) { n += hist[v]; if (n >= q * data.length) return v; } return 255; };
      const paper = at(0.9), ink = at(0.005);
      gray.dark = paper - ink < 30 ? -1 : paper - (paper - ink) * 0.35;
    }
    const L = dist(a, b);
    if (gray.dark < 0 || L < 2) return null;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    let seen = 0, total = 0;
    for (let t = 1; t < L; t += 2) {
      if (skips.some(s => t >= s[0] && t <= s[1])) continue;
      total++;
      for (let o = -halfPx; o <= halfPx; o++) {
        const x = Math.round(a[0] + ux * t - uy * o), y = Math.round(a[1] + uy * t + ux * o);
        if (x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] <= gray.dark) { seen++; break; }
      }
    }
    return total ? seen / total : null;
  }

  // ---------------------------------------------------------------------------
  // CORRECTIONS
  // ---------------------------------------------------------------------------

  const findKey = (proposal, key) => {
    for (const w of proposal.walls) {
      if (w.review?.key === key) return { kind: 'mur', list: proposal.walls, target: w };
      const o = (w.openings || []).find(x => x.review?.key === key);
      if (o) return { kind: 'ouverture', list: w.openings, target: o, wall: w };
    }
    const r = proposal.rooms.find(x => x.review?.key === key);
    return r ? { kind: 'pièce', list: proposal.rooms, target: r } : null;
  };

  /** Déplace une extrémité en gardant les ouvertures à leur place réelle. */
  function moveEnd(wall, end, point) {
    if (end === 'from') {
      const L = len(wall) || 1, ux = (wall.to[0] - wall.from[0]) / L, uz = (wall.to[1] - wall.from[1]) / L;
      const added = (wall.from[0] - point[0]) * ux + (wall.from[1] - point[1]) * uz;
      (wall.openings || []).forEach(o => { o.at = r2(o.at + added); });
    }
    wall[end] = [r2(point[0]), r2(point[1])];
  }

  /** Prolongements qui ferment les bouts libres d'un mur sur le mur voisin le plus proche. */
  function joinMoves(wall, walls) {
    const moves = [];
    freeEnds(wall, walls).forEach(end => {
      const p = wall[end], q = wall[end === 'from' ? 'to' : 'from'], L = len(wall) || 1;
      const d = [(p[0] - q[0]) / L, (p[1] - q[1]) / L];
      let best = null;
      walls.forEach(o => {
        if (o === wall || !isWall(o)) return;
        const OL = len(o) || 1, e = [(o.to[0] - o.from[0]) / OL, (o.to[1] - o.from[1]) / OL];
        const cross = d[0] * e[1] - d[1] * e[0];
        if (Math.abs(cross) < 0.2) return;
        const vx = o.from[0] - p[0], vz = o.from[1] - p[1];
        const t = (vx * e[1] - vz * e[0]) / cross, s = (vx * d[1] - vz * d[0]) / cross;
        const gap = Math.max(0, -s, s - OL); // l'autre mur est lui aussi trop court : angle ouvert
        if (t < -0.3 || t > JOIN_REACH || gap > JOIN_REACH) return;
        const cost = Math.abs(t) + gap;
        if (!best || cost < best.cost) best = { cost, wall: o, gap, side: s < 0 ? 'from' : 'to', point: [p[0] + d[0] * t, p[1] + d[1] * t] };
      });
      if (!best) return;
      moves.push({ wall, end, point: best.point });
      if (best.gap > 0.02) moves.push({ wall: best.wall, end: best.side, point: best.point });
    });
    return moves;
  }

  const KINDS = { Porte: { type: 'door', w: 0.85, h: 2.1, sill: 0, hinge: 'start', side: 1 }, 'Fenêtre': { type: 'window', w: 1.2, h: 1.25, sill: 0.95 }, Passage: { type: 'open', w: 1.4, h: 2.4, sill: 0 } };

  function attachPlan(item, proposal) {
    const base = KINDS[item.label], p = item.position;
    if (!base || !p) return null;
    let best = null;
    proposal.walls.forEach(w => { const d = segDist([p.x, p.z], w); if (d <= ATTACH_REACH && len(w) >= 0.7 && (!best || d < best.d)) best = { d, w }; });
    if (!best) return null;
    const { w } = best, L = len(w);
    const width = r2(Math.min(Number(item.raw?.width) || base.w, L - 0.1));
    const along = ((p.x - w.from[0]) * (w.to[0] - w.from[0]) + (p.z - w.from[1]) * (w.to[1] - w.from[1])) / L;
    const at = r2(Math.max(width / 2, Math.min(L - width / 2, along)));
    if ((w.openings || []).some(o => Math.abs(o.at - at) < (o.w + width) / 2)) return null;
    return { wall: w, d: best.d, opening: Object.assign({}, base, { w: width, at, review: { snapped: r2(best.d) } }) };
  }

  /** Contour fermé par les murs autour d'un point ; les sommets d'un mur en biais sont recalés sur les angles. */
  function contourAt(walls, pos) {
    const S = spatial();
    if (!S || !pos) return null;
    let poly = null;
    for (const [dx, dz] of [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) {
      poly = S.detectRoomAt(walls, { x: pos.x + dx, z: pos.z + dz });
      if (poly) break;
    }
    if (!poly) return null;
    if (walls.some(w => Math.abs(w.from[0] - w.to[0]) > 0.02 && Math.abs(w.from[1] - w.to[1]) > 0.02)) {
      const corners = [];
      walls.forEach((a, i) => walls.slice(i + 1).forEach(b => {
        const ax = a.to[0] - a.from[0], az = a.to[1] - a.from[1], bx = b.to[0] - b.from[0], bz = b.to[1] - b.from[1], c = ax * bz - az * bx;
        if (Math.abs(c) < 1e-6) return;
        const t = ((b.from[0] - a.from[0]) * bz - (b.from[1] - a.from[1]) * bx) / c, p = [a.from[0] + ax * t, a.from[1] + az * t];
        if (touches(p, a) && touches(p, b)) corners.push(p.map(r2));
      }));
      const snapped = [];
      poly.forEach(p => {
        const near = corners.filter(c => dist(c, p) <= 0.35).sort((a, b) => dist(a, p) - dist(b, p))[0];
        if (near && !snapped.some(q => dist(q, near) < 0.02)) snapped.push(near);
      });
      if (snapped.length >= 3 && Math.abs(topology().polygonArea(snapped) / topology().polygonArea(poly) - 1) < 0.35) poly = snapped;
    }
    const T = topology();
    return poly.length >= 3 && T.polygonArea(poly) >= 1 && !T.hasSelfIntersection(poly) ? poly : null;
  }

  function setContour(room, poly) {
    const xs = poly.map(p => p[0]), zs = poly.map(p => p[1]);
    const b = { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...zs), zMax: Math.max(...zs) };
    room.bounds = b;
    const rect = poly.length === 4 && poly.every(p => (p[0] === b.xMin || p[0] === b.xMax) && (p[1] === b.zMin || p[1] === b.zMax));
    if (rect) delete room.poly; else room.poly = poly;
    if (room.polygon) room.polygon = poly;
    delete room.uncertain;
  }

  function freeId(proposal, name) {
    const used = new Set([...(proposal.reservedIds || []), ...proposal.rooms.map(r => r.id)]);
    const base = String(name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'piece';
    let id = base, n = 2;
    while (used.has(id)) id = `${base}-${n++}`;
    return id;
  }

  function nameRoom(proposal, room, name) {
    if (room.review?.unnamed) { room.id = freeId(proposal, name); delete room.review.unnamed; } // rien ne la référence encore
    room.name = String(name).toUpperCase();
  }

  function addRoom(proposal, poly, name, key) {
    const id = freeId(proposal, name);
    const like = proposal.walls[0] || {};
    const room = { id, name: String(name).toUpperCase(), floorType: 'parquet', habitable: true, desc: '', review: { key } };
    if (Number.isInteger(like.level)) room.level = like.level;
    if (like.source) room.source = like.source;
    setContour(room, poly);
    proposal.rooms.push(room);
    return room;
  }

  // Recherche coûteuse sur un grand plan, demandée plusieurs fois pour la même géométrie.
  let lastSearch = { key: '', found: [] };
  function missingContours(proposal) {
    const key = JSON.stringify([proposal.walls.map(w => [w.from, w.to, w.thick]), proposal.rooms.map(roomPoly)]);
    if (lastSearch.key !== key) lastSearch = { key, found: searchContours(proposal) };
    return lastSearch.found.map(poly => poly.map(p => [...p]));
  }

  function searchContours(proposal) {
    const T = topology(), found = [], xs = [], zs = [];
    proposal.walls.forEach(w => { xs.push(w.from[0], w.to[0]); zs.push(w.from[1], w.to[1]); });
    if (!xs.length) return found;
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const step = Math.max(0.6, Math.sqrt((x1 - x0) * (z1 - z0) / 300)); // 300 essais au plus
    const polys = proposal.rooms.map(roomPoly).filter(Boolean);
    for (let x = x0 + step / 2; x < x1; x += step) for (let z = z0 + step / 2; z < z1; z += step) {
      if (polys.some(p => T.pointInPolygon(p, x, z))) continue;
      const poly = spatial()?.detectRoomAt(proposal.walls, { x, z }) ? contourAt(proposal.walls, { x, z }) : null;
      if (!poly) continue;
      polys.push(poly);
      if (!proposal.rooms.some(r => overlapShare({ poly }, r) > 0.2)) found.push(poly);
    }
    return found;
  }

  function duplicateRooms(proposal) {
    const drop = new Set(), rooms = proposal.rooms;
    rooms.forEach((a, i) => rooms.slice(i + 1).forEach(b => {
      if (drop.has(a) || drop.has(b)) return;
      const small = roomArea(b) <= roomArea(a) ? b : a, large = small === a ? b : a;
      if (overlapShare(small, large) > 0.5) drop.add(small);
    }));
    return [...drop];
  }

  /** Contrôles topologiques rejoués sur la proposition en mètres. */
  function inspect(proposal) {
    const T = topology();
    if (!T) return null;
    return T.validate({
      walls: proposal.walls.map(w => ({ x1: w.from[0], y1: w.from[1], x2: w.to[0], y2: w.to[1], kind: w.type === 'ext' ? 'exterior' : 'interior' })),
      rooms: proposal.rooms.map(r => ({ name: r.name, polygon: roomPoly(r) || [] })),
      openings: [], columns: []
    }, 1);
  }
  const isolatedWalls = proposal => (inspect(proposal)?.isolatedWalls || []).map(i => proposal.walls[i]).filter(Boolean);
  /** L'écart entre surface tracée et surface inscrite (seuil de js/pdfVectorExtract.js). */
  const areaMatches = (room, declared) => Math.abs(roomArea(room) - declared) <= Math.max(0.05, declared * 0.02);

  /** Corrections réellement applicables à un point de revue, dans l'état actuel de la proposition. */
  function fixesFor(item, proposal) {
    const fixes = [], add = (id, label, input) => fixes.push(input ? { id, label, input } : { id, label });
    if (item.code === 'coverage-low' || item.code === 'space-empty') { if (missingContours(proposal).length) add('add-rooms', 'Créer les pièces manquantes'); return fixes; }
    if (item.code === 'coverage-high') { if (duplicateRooms(proposal).length) add('drop-duplicates', 'Retirer les pièces en double'); return fixes; }
    if (item.code === 'walls-isolated') { if (isolatedWalls(proposal).length) add('drop-isolated', 'Retirer ces murs'); return fixes; }
    const hit = item.key ? findKey(proposal, item.key) : null;
    if (hit?.kind === 'mur') {
      if (joinMoves(hit.target, proposal.walls).length) add('join', 'Prolonger jusqu’au mur voisin');
      add('switch-type', hit.target.type === 'ext' ? 'Passer en cloison' : 'Passer en mur extérieur');
    } else if (hit?.kind === 'pièce') {
      if (contourAt(proposal.walls, roomMid(hit.target))) add('reclose', 'Recaler sur les murs');
      add('rename', 'Renommer', hit.target.name || '');
    } else if (!item.key && item.type === 'pièce') {
      if (contourAt(proposal.walls, item.position)) add('reclose', 'Tracer d’après les murs');
    } else if (!item.key && item.type === 'ouverture' && attachPlan(item, proposal)) {
      add('attach', 'Poser sur le mur voisin');
    }
    return fixes;
  }

  /** Applique une correction sur place. Renvoie { ok, message }. */
  function applyFix(proposal, item, fixId, value) {
    const done = message => ({ ok: true, message }), fail = message => ({ ok: false, message });
    const hit = item.key ? findKey(proposal, item.key) : null;
    const drop = (list, target) => list.splice(list.indexOf(target), 1);
    switch (fixId) {
      case 'remove':
        if (!hit) return fail('élément déjà retiré');
        drop(hit.list, hit.target);
        return done(`${hit.kind} retiré${hit.kind === 'mur' ? '' : 'e'} du tracé`);
      case 'join': {
        const moves = hit ? joinMoves(hit.target, proposal.walls) : [];
        if (!moves.length) return fail('aucun mur voisin à moins de 1 m');
        moves.forEach(mv => moveEnd(mv.wall, mv.end, mv.point));
        return done('mur prolongé jusqu’à son voisin');
      }
      case 'switch-type':
        if (!hit) return fail('mur introuvable');
        hit.target.type = hit.target.type === 'ext' ? 'int' : 'ext';
        if (!hit.target.source) hit.target.thick = hit.target.type === 'ext' ? 0.25 : 0.15; // épaisseur mesurée d'un PDF : conservée
        return done(hit.target.type === 'ext' ? 'passé en mur extérieur' : 'passé en cloison');
      case 'rename': {
        const name = String(value || '').trim();
        if (!hit || !name) return fail('nom vide');
        nameRoom(proposal, hit.target, name);
        delete hit.target.uncertain;
        return done(`pièce nommée « ${hit.target.name} »`);
      }
      case 'reclose': {
        const poly = contourAt(proposal.walls, hit ? roomMid(hit.target) : item.position);
        if (!poly) return fail('aucun espace fermé par des murs à cet endroit');
        // Un contour qui avale une autre pièce passe par un mur resté ouvert : on le refuse.
        const swallowed = proposal.rooms.find(r => r !== hit?.target && overlapShare(r, { poly }) > 0.5 && overlapShare({ poly }, r) <= 0.5);
        if (swallowed) return fail(`le contour déborde sur « ${swallowed.name} » : un mur est ouvert entre les deux, prolongez-le d’abord`);
        if (hit) setContour(hit.target, poly);
        else {
          const there = proposal.rooms.find(r => overlapShare({ poly }, r) > 0.5);
          if (there && !there.review?.unnamed) return fail('cet espace porte déjà une pièce');
          if (there) { // pièce créée sans nom à cet endroit : elle reçoit celui qui a été lu
            nameRoom(proposal, there, item.label || there.name);
            return done(`pièce nommée « ${there.name} »`);
          }
          addRoom(proposal, poly, item.label || 'Pièce', `fix-${item.id}`);
        }
        return done(`contour de ${m(topology().polygonArea(poly))} m² tracé d’après les murs`);
      }
      case 'attach': {
        const plan = attachPlan(item, proposal);
        if (!plan) return fail('aucun mur libre à proximité');
        plan.opening.review.key = `fix-${item.id}`;
        (plan.wall.openings ||= []).push(plan.opening);
        return done(`posée sur le mur voisin, à ${m(plan.d)} m`);
      }
      case 'add-rooms': {
        const found = missingContours(proposal);
        found.forEach((poly, i) => { addRoom(proposal, poly, `Pièce à nommer ${i + 1}`, `fix-${item.id}-${i}`).review.unnamed = true; });
        return found.length ? done(`${found.length} pièce(s) créée(s), à nommer`) : fail('aucun autre espace fermé par des murs');
      }
      case 'drop-duplicates': {
        const list = duplicateRooms(proposal);
        list.forEach(r => drop(proposal.rooms, r));
        return list.length ? done(`retiré : ${list.map(r => r.name).join(', ')}`) : fail('aucune pièce en double nette');
      }
      case 'drop-isolated': {
        const list = isolatedWalls(proposal);
        list.forEach(w => drop(proposal.walls, w));
        return list.length ? done(`${list.length} mur(s) retiré(s)`) : fail('aucun mur isolé');
      }
      default: return fail('correction inconnue');
    }
  }

  /** Copie de travail : chaque élément reçoit une clé stable. */
  function workingCopy(proposal) {
    const src = proposal || {};
    const copy = JSON.parse(JSON.stringify(Object.assign({}, src, { topology: null })));
    copy.topology = src.topology || null;
    ['walls', 'rooms', 'columns', 'furniture'].forEach(k => { copy[k] = Array.isArray(copy[k]) ? copy[k] : []; });
    copy.walls = copy.walls.filter(isWall);
    const tag = (el, key) => { el.review = Object.assign({}, el.review, { key }); };
    copy.walls.forEach((w, i) => { tag(w, `m${i}`); (w.openings || []).forEach((o, j) => tag(o, `m${i}o${j}`)); });
    copy.rooms.forEach((r, i) => tag(r, `p${i}`));
    return copy;
  }

  /** Retire les indices de lecture : ils n'entrent jamais dans le projet. */
  function strip(proposal) {
    const clean = el => { const { review, ...rest } = el; return rest; };
    return Object.assign({}, proposal, {
      walls: (proposal.walls || []).map(w => Object.assign(clean(w), { openings: (w.openings || []).map(clean) })),
      rooms: (proposal.rooms || []).map(clean)
    });
  }

  return {
    RELIABLE, DOUBTFUL, score, summary, inkCoverage, fixesFor, applyFix, inspect, areaMatches,
    missingContours, workingCopy, strip, findKey, wallMid, roomMid, openingPoint, freeEnds
  };
});
