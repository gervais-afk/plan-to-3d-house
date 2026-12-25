/** Géométrie de la présentation (charpente, fondations, terrain, silhouettes) : calcul pur, sans Archicad. Mètres, repère Archicad. */
'use strict';
const inside = (poly, x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if (a.y > y !== b.y > y && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c; } return c; };
const aire = p => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0) / 2;
const ouvert = p => (p.length > 1 && Math.hypot(p[0].x - p.at(-1).x, p[0].y - p.at(-1).y) < 1e-6 ? p.slice(0, -1) : p);

/** Morceaux d'une droite (point o, direction unitaire d) dans un polygone : [début, fin] le long de la droite. */
function traverse(poly, o, d) {
  const t = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], sa = (a.x - o.x) * d.y - (a.y - o.y) * d.x, sb = (b.x - o.x) * d.y - (b.y - o.y) * d.x;
    if (sa > 0 === sb > 0) continue;
    const k = sa / (sa - sb), x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k;
    t.push((x - o.x) * d.x + (y - o.y) * d.y);
  }
  t.sort((p, q) => p - q);
  return t.flatMap((v, i) => (i % 2 ? [] : [[v, t[i + 1]]])).filter(([p, q]) => q - p > 0.01);
}

/** Pan de toit lu dans Archicad -> repère du pan : u le long de l'égout, v vers le faîtage (à plat), z = z0 + v·pente. */
function pan({ polygonOutline, pivotLine, angle, zCoordinate }) {
  const poly = ouvert(polygonOutline), { begin: a, end: b } = pivotLine, L = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  let v = { x: -u.y, y: u.x };
  // le côté montant est celui où le pan s'étend le plus
  const far = side => Math.max(...poly.map(p => ((p.x - a.x) * v.x + (p.y - a.y) * v.y) * side));
  if (far(-1) > far(1)) v = { x: -v.x, y: -v.y };
  const V = poly.map(p => (p.x - a.x) * v.x + (p.y - a.y) * v.y), U = poly.map(p => (p.x - a.x) * u.x + (p.y - a.y) * u.y), pente = Math.tan(angle);
  return { poly, a, u, v, pente, z0: zCoordinate, vMin: Math.min(...V), vMax: Math.max(...V), uMin: Math.min(...U), uMax: Math.max(...U), at: (s, t) => ({ x: a.x + u.x * s + v.x * t, y: a.y + u.y * s + v.y * t }), z: p => zCoordinate + ((p.x - a.x) * v.x + (p.y - a.y) * v.y) * pente };
}

/** Pannes (parallèles à l'égout) et chevrons (dans la pente) de chaque pan. Hauteurs : sous-face de la couverture. */
function charpente(pans, { pas = 0.9, entraxe = 1.2 } = {}) {
  const pannes = [], chevrons = [], egouts = [];
  for (const p of pans) {
    for (let t = p.vMin + 0.12; t < p.vMax - 0.1; t += pas) for (const [s, e] of traverse(p.poly, p.at(0, t), p.u)) if (e - s > 0.4) pannes.push({ a: p.at(s, t), b: p.at(e, t), z: p.z0 + t * p.pente });
    const n = Math.max(1, Math.round((p.uMax - p.uMin) / entraxe));
    for (let i = 0; i < n; i++) { const s = p.uMin + (i + 0.5) * (p.uMax - p.uMin) / n; for (const [t, e] of traverse(p.poly, p.at(s, 0), p.v)) if (e - t > 0.4) chevrons.push({ a: p.at(s, t), b: p.at(s, e), za: p.z0 + t * p.pente, zb: p.z0 + e * p.pente }); }
    for (const [s, e] of traverse(p.poly, p.at(0, p.vMin + 0.005), p.u)) egouts.push({ a: p.at(s, p.vMin), b: p.at(e, p.vMin), z: p.z0 + p.vMin * p.pente, dehors: { x: -p.v.x, y: -p.v.y } });
  }
  return { pannes, chevrons, egouts };
}
/** Hauteur de la sous-face du toit en un point. */
const hauteurToit = (pans, x, y) => { const p = pans.find(q => inside(q.poly, x, y)); return p ? p.z({ x, y }) : null; };

/** Entraits dans le petit sens de la maison, avec un poinçon sous le point le plus haut. */
function fermes(pans, contour, entraxe = 1.5) {
  const X = contour.map(p => p.x), Y = contour.map(p => p.y), w = Math.max(...X) - Math.min(...X), h = Math.max(...Y) - Math.min(...Y), alongX = w <= h;
  const d = alongX ? { x: 1, y: 0 } : { x: 0, y: 1 }, from = alongX ? Math.min(...Y) : Math.min(...X), len = alongX ? h : w, n = Math.max(2, Math.round(len / entraxe)), out = [];
  for (let i = 0; i < n; i++) {
    const c = from + (i + 0.5) * len / n, o = alongX ? { x: 0, y: c } : { x: c, y: 0 };
    for (const [s, e] of traverse(contour, o, d)) {
      const at = t => ({ x: o.x + d.x * t, y: o.y + d.y * t });
      let top = null;
      for (let t = s + 0.1; t < e - 0.1; t += 0.05) { const p = at(t), z = hauteurToit(pans, p.x, p.y); if (z !== null && (!top || z > top.z + 1e-6)) top = { ...p, z }; }
      out.push({ a: at(s), b: at(e), poincon: top });
    }
  }
  return out;
}

/** Contour décalé vers l'extérieur (angles vifs). */
function elargir(poly, m) {
  const p = ouvert(poly), s = Math.sign(aire(p)), n = p.length;
  const q = p.filter((c, i) => { const a = p[(i + n - 1) % n], b = p[(i + 1) % n]; return Math.abs((c.x - a.x) * (b.y - c.y) - (c.y - a.y) * (b.x - c.x)) > 1e-6; });
  return q.map((c, i) => {
    const a = q[(i + q.length - 1) % q.length], b = q[(i + 1) % q.length], L1 = Math.hypot(c.x - a.x, c.y - a.y), L2 = Math.hypot(b.x - c.x, b.y - c.y);
    const n1 = { x: s * (c.y - a.y) / L1, y: -s * (c.x - a.x) / L1 }, n2 = { x: s * (b.y - c.y) / L2, y: -s * (b.x - c.x) / L2 }, k = m / (1 + n1.x * n2.x + n1.y * n2.y);
    return { x: c.x + (n1.x + n2.x) * k, y: c.y + (n1.y + n2.y) * k };
  });
}

/** Bords d'un plancher sans mur au-dessus, hors cage d'escalier : là où il faut un garde-corps. `murs` : { a, b, ep }. */
function bordsLibres(contour, murs, cages = [], min = 0.5) {
  const pres = (x, y) => murs.some(({ a, b, ep }) => { const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)); return Math.hypot(x - a.x - dx * t, y - a.y - dy * t) < ep / 2 + 0.12; });
  const cage = (x, y) => cages.some(c => x > c.xMin - 0.25 && x < c.xMax + 0.25 && y > c.yMin - 1.6 && y < c.yMax + 0.25);
  const s = Math.sign(aire(contour)), out = [];
  contour.forEach((p, i) => {
    const q = contour[(i + 1) % contour.length], L = Math.hypot(q.x - p.x, q.y - p.y), u = { x: (q.x - p.x) / L, y: (q.y - p.y) / L }, n = { x: -s * u.y * 0.06, y: s * u.x * 0.06 }, at = t => ({ x: p.x + u.x * t + n.x, y: p.y + u.y * t + n.y });
    let from = null;
    for (let t = 0; t <= L + 0.05; t += 0.05) { const c = at(Math.min(t, L)), libre = t <= L && !pres(c.x, c.y) && !cage(c.x, c.y); if (libre && from === null) from = t; if (!libre && from !== null) { if (t - from > min) out.push({ a: at(from), b: at(Math.min(t, L)) }); from = null; } }
  });
  return out;
}

/** Coupe la plus parlante : dans une volée de l'escalier s'il y en a un, vers le côté le plus profond de la maison. */
function coupeEscalier(well, box) {
  if (!well) return null;
  const w = { ...well, ...well.bounds }, y0 = -w.zMax, y1 = -w.zMin, along = w.path?.[1] ? (Math.abs(w.path[1][1] - w.path[0][1]) > Math.abs(w.path[1][0] - w.path[0][0]) ? 'y' : 'x') : (y1 - y0 >= w.xMax - w.xMin ? 'y' : 'x');
  const [lo, hi] = along === 'y' ? [w.xMin, w.xMax] : [y0, y1], [bLo, bHi] = along === 'y' ? [box.xMin, box.xMax] : [box.yMin, box.yMax];
  const versBas = (lo + hi) / 2 - bLo >= bHi - (lo + hi) / 2; // on regarde vers la plus grande partie de la maison
  return { u: along, c: versBas ? lo + (hi - lo) * 0.75 : lo + (hi - lo) * 0.25, versBas };
}

/** Hasard reproductible : le même projet donne toujours le même décor. */
const hasard = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
/** Houppier d'arbre en façade : contour souple autour d'une ellipse. */
function houppier(x, z, rx, rz, rnd, n = 180) {
  const f = [2, 3, 5, 9, 14, 23, 37].map(k => ({ k, a: (0.1 / Math.sqrt(k)) * (0.6 + rnd()), p: rnd() * 6.283 }));
  return Array.from({ length: n }, (_, i) => { const t = i / n * 2 * Math.PI, r = 1 + f.reduce((s, g) => s + g.a * Math.sin(g.k * t + g.p), 0); return { x: x + rx * r * Math.cos(t), y: z + rz * r * Math.sin(t) }; });
}
/** Palme : feuille courbe et effilée partant de la tête du palmier. */
function palme(x, z, angle, L, n = 9) {
  const mid = Array.from({ length: n }, (_, i) => { const t = i / (n - 1); return { x: x + Math.cos(angle) * L * t, y: z + Math.sin(angle) * L * t - 0.55 * L * t * t, w: 0.11 * L * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08)) }; });
  return [...mid.map(m => ({ x: m.x, y: m.y + m.w * 0.45 })), ...mid.reverse().map(m => ({ x: m.x, y: m.y - m.w }))];
}
const cote = z => `${z < -0.004 ? '−' : z > 0.004 ? '+' : '±'}${Math.abs(z).toFixed(2).replace('.', ',')}`;

module.exports = { inside, aire, ouvert, traverse, pan, charpente, hauteurToit, fermes, elargir, bordsLibres, coupeEscalier, hasard, houppier, palme, cote };
