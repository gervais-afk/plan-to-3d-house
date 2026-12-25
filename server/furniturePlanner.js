'use strict';
// Meublage automatique d'une pièce : type d'après son nom, puis ensembles de meubles (lit et chevets, plan de
// travail avec évier et plaque, canapé et table basse…) posés d'un bloc contre un mur ou au centre.
// Un ensemble n'est retenu que s'il évite murs, portes, trémies, poteaux, fenêtres (meubles hauts) et meubles
// présents. Un élément facultatif qui ne tient pas est omis : il n'est jamais déplacé loin de son ensemble.

const G = require('./furnitureGeometry');
const { autoSignature } = require('../js/furniture2d');

const r2 = v => Math.round(v * 100) / 100;
const WALL_GAP = 0.02;      // jeu entre un meuble et le nu du mur
const TOUCH = -0.015;       // contact toléré avec un mur (arrondi au centimètre)
const TALL = 1.2;           // à partir de cette hauteur, un meuble ne se place pas devant une fenêtre

// ---------------------------------------------------------------------------
// TYPE DE PIÈCE
// ---------------------------------------------------------------------------
// Mots entiers seulement : « bureau » contient « eau », « salle d'eau parents » n'est pas une chambre.
// Quand plusieurs types apparaissent, le premier mot du nom l'emporte (« Véranda cuisine » est une véranda).
const ROOM_TYPES = [
  ['none', /\b(?:degagement|couloir|circulation|passage|hall|palier|escalier|entree|sas|placard|magasin|cellier|buanderie|debarras|local|gaine|balcon|porche|perron|cour|jardin|piscine)\b/],
  ['bath', /\bsalles?\s+(?:d\W?\s*eau|de\s+(?:bains?|douche))\b|\bs\W?\s?d\W?\s?[be]\b|\bdouches?\b|\bbains?\b|\bbath(?:room)?\b|\bshower\b/],
  ['wc', /\bw\W?c\b|\btoil(?:ettes?)?\b|\btoilets?\b|\bsanitaires?\b/],
  ['dressing', /\bdressing\b|\bgarde\W?robe\b/],
  ['office', /\bbureaux?\b|\boffice\b|\bcoworking\b|\bsalle\s+(?:d\W?\s*etudes?|de\s+travail)\b|\betudes?\b/],
  ['kitchen', /\bcuisines?\b|\bkitchen(?:ette)?\b/],
  ['dining', /\bmanger\b|\brepas\b|\bdining\b|\bs\W?a\W?m\b/],
  ['living', /\bsejours?\b|\bsalons?\b|\bliving\b|\bfamily\s+room\b/],
  ['terrace', /\bterrasses?\b|\bverandas?\b|\bpatio\b|\bloggia\b/],
  ['garage', /\bgarages?\b|\bparking\b|\bcarport\b/],
  ['bedroom', /\bchambres?\b|\bcham\b|\bch\b|\bsuite\b|\b(?:master\s+)?bedroom\b/],
];

/** Types d'une pièce, dans l'ordre du nom : « Séjour / salle à manger » en a deux. */
function roomTypes(name) {
  const plain = String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’`]/g, "'");
  const types = [];
  for (const part of plain.split(/\s*[/+&,]\s*|\s+et\s+/)) {
    let best = null;
    for (const [type, pattern] of ROOM_TYPES) {
      const found = pattern.exec(part);
      if (found && (!best || found.index < best.index)) best = { type, index: found.index };
    }
    if (!best && /\bparent(?:s|ale)?\b/.test(part)) best = { type: 'bedroom' };
    if (best && best.type !== 'none' && !types.includes(best.type)) types.push(best.type);
  }
  return types;
}

// ---------------------------------------------------------------------------
// ENSEMBLES : repère local, x le long du mur, z vers la pièce (0 = nu du mur)
// ---------------------------------------------------------------------------
const item = (name, model, w, d, h, color, x, z, more = {}) => ({ name, symbol: model, model, w: r2(w), d: r2(d), h, color, elev: 0, x, z, rot: 0, ...more });
const optional = member => ({ ...member, optional: true });

const bed = w => {
  const name = w >= 1.8 ? 'Lit king 180' : w >= 1.5 ? 'Lit double 160' : 'Lit simple 90';
  const night = x => optional(item('Chevet', 'nightstand', 0.45, 0.42, 0.52, '#8d6d4d', x, 0.21));
  return { at: 'wall', clear: 0.6, items: [
    item(name, 'bed', w, 2.05, 0.52, '#dcd6cd', 0, 1.025, w < 1.2 ? { symbol: 'bedSingle' } : {}),
    night(-w / 2 - 0.29), night(w / 2 + 0.29)] };
};
const wardrobe = w => ({ at: 'wall', clear: 0.6, items: [item('Armoire / Dressing', 'wardrobe', w, 0.6, 2.2, '#ece7df', 0, 0.3)] });
const sofa = (corner, w, d) => ({ at: 'wall', anchor: 'sofa', items: [
  corner ? item('Canapé d’angle', 'sofaCorner', w, d, 0.82, '#6b6560', 0, d / 2) : item('Canapé 3 places', 'sofa', w, d, 0.82, '#78716a', 0, d / 2),
  optional(item('Tapis', 'rug', 2.2, 1.5, 0.02, '#e4dac9', 0, d + 0.55)),
  optional(item('Table basse', 'coffeeTable', 1.1, 0.6, 0.4, '#9c7d5a', 0, d + 0.7))] });
const tv = w => ({ at: 'wall', facing: 'sofa', items: [item('Meuble TV', 'tvUnit', w, 0.46, 0.52, '#35383c', 0, 0.23)] });
const plant = () => ({ at: 'corner', items: [item('Plante haute', 'plantTall', 0.55, 0.55, 1.35, '#4c6b39', 0, 0.3)] });
const table = (w, seats) => {
  const xs = seats === 6 ? [-0.55, 0, 0.55] : [-0.35, 0.35];
  const chair = (x, z, rot) => optional(item('Chaise', 'chair', 0.46, 0.48, 0.88, '#3b3d40', x, z, { rot }));
  return { at: 'center', items: [item(`Table à manger ${seats}p`, 'diningTable', w, 0.95, 0.76, '#8c6b4a', 0, 0),
    ...xs.flatMap(x => [chair(x, -0.76, 0), chair(x, 0.76, Math.PI)])] };
};
const counter = (w, fridgeSide) => {
  const items = [
    item('Plan de travail', 'kitchenCounter', w, 0.62, 0.9, '#45494e', 0, 0.31),
    item('Évier inox', 'sink', Math.min(0.85, w * 0.42), 0.5, 0.04, '#b4b9be', -w * 0.24, 0.31, { elev: 0.9 }),
    item('Plaque cuisson', 'cooktop', Math.min(0.65, w * 0.4), 0.52, 0.05, '#1f2226', w * 0.26, 0.31, { elev: 0.9 })];
  if (fridgeSide) items.push(item('Réfrigérateur', 'fridge', 0.7, 0.68, 1.9, '#d6d9dc', fridgeSide * (w / 2 + 0.39), 0.34));
  return { at: 'wall', clear: 0.9, anchor: 'counter', items };
};
const fridge = () => ({ at: 'wall', clear: 0.6, items: [item('Réfrigérateur', 'fridge', 0.7, 0.68, 1.9, '#d6d9dc', 0, 0.34)] });
const island = w => ({ at: 'center', along: 'counter', items: [item('Îlot central', 'kitchenIsland', w, 0.9, 0.9, '#51565c', 0, 0)] });
const shower = w => ({ at: 'corner', items: [item('Douche italienne', 'shower', w, 0.9, 2.1, '#e6ecef', 0, 0.45)] });
const vanity = w => ({ at: 'wall', clear: 0.5, items: [item('Meuble vasque', 'vanity', w, 0.48, 0.85, '#f3f1ec', 0, 0.24)] });
const toilet = () => ({ at: 'wall', clear: 0.5, items: [item('Cuvette WC', 'toilet', 0.4, 0.66, 0.78, '#f6f6f4', 0, 0.33)] });
const desk = w => ({ at: 'wall', items: [item('Bureau', 'desk', w, 0.68, 0.75, '#8f6f4f', 0, 0.34),
  item('Chaise', 'chair', 0.46, 0.48, 0.88, '#3b3d40', 0, 1.0, { rot: Math.PI })] });
const shelf = w => ({ at: 'wall', clear: 0.5, items: [item('Bibliothèque', 'shelf', w, 0.38, 1.95, '#7c654d', 0, 0.19)] });
const terrace = w => ({ at: 'center', items: [item('Salon terrasse', 'diningTable', w, 0.9, 0.74, '#9c7c58', 0, 0, { symbol: 'terraceSet' })] });
const car = () => ({ at: 'center', items: [item('Voiture (garage)', 'car', 1.85, 4.4, 1.48, '#5f6b74', 0, 0)] });

/** Programme d'une pièce : liste d'ensembles, chacun avec ses variantes de la plus ample à la plus compacte. */
function program(type, w, d) {
  const small = Math.min(w, d), large = Math.max(w, d);
  switch (type) {
    case 'bedroom': return [
      [small >= 3.2 && bed(1.85), small >= 2.5 && bed(1.65), bed(0.95)],
      small >= 2.8 && [wardrobe(1.8), wardrobe(1.2), wardrobe(0.9)]];
    case 'living': return [
      [small >= 3.6 && large >= 4.2 && sofa(true, 2.55, 1.75), sofa(false, 2.1, 0.92), sofa(false, 1.7, 0.9)],
      [tv(1.85), tv(1.4)], [plant()]];
    case 'dining': return [[table(1.8, 6), table(1.4, 4), table(1.2, 4)]];
    case 'kitchen': return [
      [2.8, 2.4, 2, 1.6].flatMap(cw => [counter(cw, 1), counter(cw, -1)]).concat([2.4, 2, 1.6, 1.4].map(cw => counter(cw, 0))),
      [fridge()], small >= 3.2 && large >= 3.4 && [island(2), island(1.6), island(1.2)]];
    case 'bath': return [[small >= 1.6 && shower(1.15), shower(0.9), shower(0.8)], [vanity(0.95), vanity(0.7), vanity(0.5)], [toilet()]];
    case 'wc': return [[toilet()]];
    case 'dressing': return [[wardrobe(1.8), wardrobe(1.2), wardrobe(0.9)], [wardrobe(1.8), wardrobe(1.2), wardrobe(0.9)]];
    case 'office': return [[desk(1.4), desk(1.1)], [shelf(1.2), shelf(0.8)]];
    case 'terrace': return [[terrace(1.5), terrace(1.2)], [plant()]];
    case 'garage': return [[car()]];
    default: return [];
  }
}

// ---------------------------------------------------------------------------
// PIÈCE : côtés, obstacles
// ---------------------------------------------------------------------------
const levelOf = o => Math.max(0, Number(o?.level) || 0);
const wallLine = w => {
  if (!Array.isArray(w?.from) || !Array.isArray(w?.to)) return null;
  const [ax, az, bx, bz] = [...w.from.slice(0, 2), ...w.to.slice(0, 2)].map(Number);
  const L = Math.hypot(bx - ax, bz - az);
  if (!Number.isFinite(L) || L < 0.05) return null;
  return { ax, az, L, ux: (bx - ax) / L, uz: (bz - az) / L, thick: Number(w.thick) > 0 ? Number(w.thick) : 0.15, wall: w };
};

/** Côtés de la pièce : origine, direction, normale intérieure, nu des murs. Nord, sud, ouest puis est en tête. */
function roomEdges(room, lines) {
  const b = G.roomBounds(room);
  const poly = G.polygonOf(room) || [[b.xMin, b.zMin], [b.xMax, b.zMin], [b.xMax, b.zMax], [b.xMin, b.zMax]];
  const edges = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 0.4) return;
    let ux = (q[0] - p[0]) / L, uz = (q[1] - p[1]) / L, nx = -uz, nz = ux, o = p;
    const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
    if (!G.pointInPolygon(poly, mx + nx * 0.03, mz + nz * 0.03)) { nx = -nx; nz = -nz; }
    // Axe x local = (cos r, −sin r) pour une rotation r dont la normale est (sin r, cos r)
    const rot = Math.atan2(nx, nz), lx = Math.cos(rot), lz = -Math.sin(rot);
    if (ux * lx + uz * lz < 0) { ux = -ux; uz = -uz; o = q; }
    const faces = lines.map(w => {
      if (Math.abs(w.ux * ux + w.uz * uz) < 0.996) return null;
      const s = (w.ax - o[0]) * nx + (w.az - o[1]) * nz;
      const t0 = (w.ax - o[0]) * ux + (w.az - o[1]) * uz, t1 = t0 + w.L * (w.ux * ux + w.uz * uz);
      return Math.abs(s) <= 0.3 ? { from: Math.min(t0, t1), to: Math.max(t0, t1), face: Math.max(0, s + w.thick / 2) } : null;
    }).filter(Boolean);
    const side = Math.abs(nz) >= Math.abs(nx) ? (nz > 0 ? 0 : 1) : (nx > 0 ? 2 : 3);
    edges.push({ o, ux, uz, nx, nz, rot, L, faces, side });
  });
  return edges.sort((a, b2) => a.side - b2.side);
}

/** Bandes devant les fenêtres : { box, sill }. */
function windowStrips(lines) {
  const strips = [];
  for (const w of lines) for (const op of Array.isArray(w.wall.openings) ? w.wall.openings : (w.wall.opening ? [w.wall.opening] : [])) {
    if (op?.type !== 'window') continue;
    const width = Number(op.w) > 0 ? Number(op.w) : 1.2, at = G.openingAt(op, w.L);
    strips.push({ sill: Number.isFinite(Number(op.sill)) ? Number(op.sill) : 0.9,
      box: { x: w.ax + w.ux * at, z: w.az + w.uz * at, w: width, d: w.thick + 1.3, rotY: -Math.atan2(w.uz, w.ux), dims: 'local' } });
  }
  return strips;
}

/** Trémie du niveau (vide) et escalier qui part du niveau (au-dessus) ; une pièce « sous escalier » garde son sol. */
function stairObstacles(room, stairwells, level) {
  const underStairs = /sous\W+(?:l\W)?escalier/i.test(String(room.name || ''));
  return (Array.isArray(stairwells) ? stairwells : []).filter(s => {
    const top = Math.max(1, Number(s?.level) || 1);
    return [s?.xMin, s?.xMax, s?.zMin, s?.zMax].every(v => Number.isFinite(Number(v))) && (top === level || (top === level + 1 && !underStairs));
  }).map(s => ({ x: (Number(s.xMin) + Number(s.xMax)) / 2, z: (Number(s.zMin) + Number(s.zMax)) / 2,
    w: Math.abs(s.xMax - s.xMin), d: Math.abs(s.zMax - s.zMin), dims: 'local', rotY: 0 }));
}

const columnBoxes = (columns, level) => (Array.isArray(columns) ? columns : [])
  .filter(c => levelOf(c) === level && Number.isFinite(Number(c?.x)) && Number.isFinite(Number(c?.z)))
  .map(c => { const s = Math.max(Number(c.base) || 0, Number(c.size) || 0) || 0.3; return { x: Number(c.x), z: Number(c.z), w: s, d: s, dims: 'local', rotY: 0 }; });

// ---------------------------------------------------------------------------
// POSE
// ---------------------------------------------------------------------------
const family = o => String(o?.model || o?.symbol || o?.name || '').replace(/(Corner|Single)$/, '');

/**
 * @param {object} room        pièce (bounds ou poly, name, level)
 * @param {object[]} walls     murs du projet
 * @param {object[]} existing  meubles à garder, tous obstacles
 * @param {{ stairwells?: object[], columns?: object[] }} [context]
 * @returns {object[]} meubles prêts à enregistrer
 */
function furnishRoom(room, walls, existing = [], context = {}) {
  const b = G.roomBounds(room);
  if (!b) return [];
  const w = b.xMax - b.xMin, d = b.zMax - b.zMin, level = levelOf(room);
  if (w < 0.8 || d < 0.8 || G.roomArea(room) <= 0) return [];
  const types = roomTypes(room.name);
  if (!types.length) return [];

  const levelWalls = (Array.isArray(walls) ? walls : []).filter(x => levelOf(x) === level);
  const near = l => Math.min(l.ax, l.ax + l.ux * l.L) <= b.xMax + 0.5 && Math.max(l.ax, l.ax + l.ux * l.L) >= b.xMin - 0.5
    && Math.min(l.az, l.az + l.uz * l.L) <= b.zMax + 0.5 && Math.max(l.az, l.az + l.uz * l.L) >= b.zMin - 0.5;
  const lines = levelWalls.map(wallLine).filter(l => l && near(l));
  const edges = roomEdges(room, lines);
  const wallBoxes = lines.map(l => ({ x: l.ax + l.ux * l.L / 2, z: l.az + l.uz * l.L / 2, w: l.L, d: l.thick, rotY: -Math.atan2(l.uz, l.ux), dims: 'local' }));
  const solids = [...stairObstacles(room, context.stairwells, level), ...columnBoxes(context.columns, level)];
  const windows = windowStrips(lines);
  const doors = G.doorClearances(room, walls, level);

  const kept = (Array.isArray(existing) ? existing : []).filter(o => levelOf(o) === level && G.footprint(o));
  const inRoom = kept.filter(o => o.room ? o.room === room.id : G.roomContainsPoint(room, Number(o.x), Number(o.z)));
  const present = new Set(inRoom.map(family));
  const blockers = kept.filter(G.isWalkBlocking);
  const reserved = [];   // espaces d'usage déjà promis (devant une armoire, un plan de travail…)
  const anchors = {};
  const placed = [];

  const free = (box, { walk = true, clears = true } = {}) => {
    if (!G.footprintInsideRoom(G.footprint(box), room, b)) return false;
    if (wallBoxes.some(o => G.overlapsOrientedBoxes(box, o, TOUCH))) return false;
    if (solids.some(o => G.overlapsOrientedBoxes(box, o, 0))) return false;
    if (!walk) return true;
    if (blockers.some(o => G.overlapsOrientedBoxes(box, o))) return false;
    return !clears || !reserved.some(o => G.overlapsOrientedBoxes(box, o, -0.01));
  };
  const awayFromDoors = box => doors.every(o => o.box ? !G.overlapsOrientedBoxes(box, o.box, 0) : !G.polygonsIntersect(G.footprint(box), o.polygon));

  const world = (member, pose) => {
    const c = Math.cos(pose.rot), s = Math.sin(pose.rot);
    const { rot, optional: _optional, ...spec } = member;
    const rotY = Math.atan2(Math.sin(pose.rot + rot), Math.cos(pose.rot + rot));
    return { ...spec, level, room: room.id, x: r2(pose.x + member.x * c + member.z * s), z: r2(pose.z - member.x * s + member.z * c),
      rotY: Math.round(rotY * 10000) / 10000, dims: 'local' };
  };
  const fits = object => {
    const walk = G.isWalkBlocking(object);
    if (!free(object, { walk })) return false;
    if (walk && !awayFromDoors(object)) return false;
    return !(object.h >= TALL && object.model !== 'shower' && object.model !== 'car' && object.model !== 'plantTall'
      && windows.some(o => object.elev + object.h > o.sill && G.overlapsOrientedBoxes(object, o.box, 0)));
  };

  /** Poses candidates d'un ensemble, de la meilleure à la moins bonne. */
  const poses = group => {
    const main = group.items.filter(m => !m.optional);
    const left = Math.min(...main.map(m => m.x - m.w / 2)), right = Math.max(...main.map(m => m.x + m.w / 2));
    const out = [];
    if (group.at === 'center') {
      const cx = (b.xMin + b.xMax) / 2, cz = (b.zMin + b.zMax) / 2;
      const alongX = group.along && anchors[group.along] ? Math.abs(Math.sin(anchors[group.along].rot)) < 0.5
        : (group.items[0].w >= group.items[0].d) === (w >= d);
      const reach = Math.min(4, Math.max(w, d) / 2), n = Math.ceil(reach / 0.2);
      for (const [turn, rot] of [[0, alongX ? 0 : Math.PI / 2], [1.5, alongX ? Math.PI / 2 : 0]]) {
        for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) out.push({ x: cx + i * 0.2, z: cz + j * 0.2, rot, score: Math.hypot(i, j) * 0.2 + turn });
      }
    } else edges.forEach((e, order) => {
      const lo = -left + WALL_GAP, hi = e.L - right - WALL_GAP;
      if (hi < lo) return;
      const steps = Math.max(1, Math.ceil((hi - lo) / 0.1));
      for (let k = 0; k <= steps; k++) {
        const t = lo + (hi - lo) * k / steps;
        const face = Math.max(0, ...e.faces.filter(f => f.to > t + left + 0.02 && f.from < t + right - 0.02).map(f => f.face)) + WALL_GAP;
        const pose = { x: e.o[0] + e.ux * t + e.nx * face, z: e.o[1] + e.uz * t + e.nz * face, rot: e.rot };
        const centre = Math.abs(t + (left + right) / 2 - e.L / 2);
        pose.score = order * 0.06 + (group.at === 'corner' ? Math.min(t - lo, hi - t) : centre);
        const target = group.facing && anchors[group.facing];
        if (target) {
          // Face au canapé : normales opposées, et dans son axe
          const facing = Math.sin(target.rot) * e.nx + Math.cos(target.rot) * e.nz;
          const dx = pose.x - target.x, dz = pose.z - target.z;
          const ahead = dx * Math.sin(target.rot) + dz * Math.cos(target.rot), aside = Math.abs(dx * Math.cos(target.rot) - dz * Math.sin(target.rot));
          pose.score = (1 + facing) * 4 + aside + (ahead < 1.5 ? 6 : 0);
        }
        // Les meubles bas évitent aussi une fenêtre qu'ils masqueraient, sans que ce soit rédhibitoire
        const body = world(group.items[0], pose);
        if (windows.some(o => body.elev + body.h > o.sill + 0.05 && G.overlapsOrientedBoxes(body, o.box, 0))) pose.score += 1.2;
        out.push(pose);
      }
    });
    return out.sort((p, q) => p.score - q.score);
  };

  const tryGroup = (group, withClear) => {
    for (const pose of poses(group)) {
      const main = group.items.filter(m => !m.optional).map(m => world(m, pose));
      if (!main.every(fits)) continue;
      let clear = null;
      if (group.clear) {
        const body = group.items.filter(m => !m.optional && m.elev === 0);
        const l = Math.min(...body.map(m => m.x - m.w / 2)), r = Math.max(...body.map(m => m.x + m.w / 2)), front = Math.max(...body.map(m => m.z + m.d / 2));
        clear = world({ x: (l + r) / 2, z: front + 0.02 + group.clear / 2, w: r - l, d: group.clear, rot: 0 }, pose);
        if (withClear && !free(clear, { clears: false })) continue;
      }
      // Facultatifs : testés un par un, l'ensemble principal posé (ils peuvent le toucher)
      const extras = group.items.filter(m => m.optional).map(m => world(m, pose)).filter(fits);
      const all = [...main, ...extras];
      all.forEach(o => { o.auto = autoSignature(o); placed.push(o); if (G.isWalkBlocking(o)) blockers.push(o); });
      if (clear && withClear) reserved.push(clear);
      if (group.anchor) anchors[group.anchor] = pose;
      return all;
    }
    return null;
  };

  for (const type of types) {
    for (const variants of program(type, w, d)) {
      const list = (variants || []).filter(Boolean);
      // Un canapé, un lit ou un plan de travail déjà présent n'est jamais doublé
      if (!list.length || list[0].items.some(m => !m.optional && m.model !== 'chair' && present.has(family(m)))) continue;
      // Réfrigérateur déjà posé avec le plan de travail
      if (list[0].items[0].model === 'fridge' && placed.some(o => o.model === 'fridge')) continue;
      if (list[0].facing && !anchors[list[0].facing]) { if (present.has('sofa')) continue; }
      list.some(group => tryGroup(group, true)) || list.some(group => tryGroup(group, false));
    }
  }
  return placed;
}

module.exports = { roomTypes, furnishRoom };
