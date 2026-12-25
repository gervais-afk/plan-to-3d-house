/**
 * GÉOMÉTRIE DU DOSSIER D'ARCHITECTURE : où passer les cotes, les coupes et les façades. Calcul pur, sans Archicad.
 *
 * Mur : { a:{x,y}, b:{x,y}, ep, ext, baies:[{ centre, largeur }] }   (centre : distance depuis a, en mètres)
 * Pièce : { nom, poly:[{x,y}] }      Poteau : { x, y }
 */
'use strict';
const EPS = 0.02, r3 = v => Math.round(v * 1000) / 1000;
/** Les quatre côtés : axe des cotes (u), axe de l'éloignement (v) et sens vers l'extérieur. */
const COTES = { bas: { u: 'x', v: 'y', s: -1 }, haut: { u: 'x', v: 'y', s: 1 }, gauche: { u: 'y', v: 'x', s: -1 }, droite: { u: 'y', v: 'x', s: 1 } };
const along = (w, u) => { const v = u === 'x' ? 'y' : 'x'; return Math.abs(w.a[v] - w.b[v]) < EPS; };
const span = (w, u) => [Math.min(w.a[u], w.b[u]), Math.max(w.a[u], w.b[u])];
const sorted = list => [...list].sort((p, q) => p - q).filter((p, i, all) => !i || p - all[i - 1] > EPS).map(r3);
const inside = (poly, x, y) => {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i].y > y) !== (poly[j].y > y) && x < (poly[j].x - poly[i].x) * (y - poly[i].y) / (poly[j].y - poly[i].y) + poly[i].x) on = !on;
  return on;
};
const openings = (w, u) => w.baies.map(b => { const sign = w.b[u] > w.a[u] ? 1 : -1, c = w.a[u] + sign * b.centre; return [c - b.largeur / 2, c + b.largeur / 2]; });

/** Murs extérieurs vus depuis un côté : une suite d'intervalles, le mur le plus en avant à chaque endroit. */
function facade(walls, side) {
  const { u, v, s } = COTES[side], ext = walls.filter(w => w.ext && along(w, u));
  const cuts = sorted(ext.flatMap(w => span(w, u))), out = [];
  for (let i = 1; i < cuts.length; i++) {
    const mid = (cuts[i - 1] + cuts[i]) / 2;
    const front = ext.filter(w => span(w, u)[0] < mid && span(w, u)[1] > mid).sort((p, q) => s * (q.a[v] - p.a[v]))[0];
    if (!front) continue;
    const last = out.at(-1);
    if (last && Math.abs(last.v - front.a[v]) < EPS && Math.abs(last.fin - cuts[i - 1]) < EPS) { last.fin = cuts[i]; last.murs.add(front); }
    else out.push({ v: front.a[v], debut: cuts[i - 1], fin: cuts[i], murs: new Set([front]) });
  }
  return out;
}

/** Chaînes de cotes d'un côté, de la plus proche de la maison à la plus éloignée, de nu extérieur à nu extérieur. */
function chainesExterieures(walls, side) {
  const { u, s } = COTES[side], parts = facade(walls, side);
  if (!parts.length) return [];
  const half = Math.max(...walls.filter(w => w.ext).map(w => w.ep)) / 2;
  const breaks = [parts[0].debut - half];
  for (let i = 1; i < parts.length; i++) breaks.push(parts[i].debut + (s * parts[i - 1].v > s * parts[i].v ? half : -half));
  breaks.push(parts.at(-1).fin + half);
  const holes = parts.flatMap(p => [...p.murs].flatMap(w => openings(w, u)).filter(([a, b]) => (a + b) / 2 > p.debut && (a + b) / 2 < p.fin)).flat();
  const list = [sorted([...breaks, ...holes]), sorted(breaks), sorted([breaks[0], breaks.at(-1)])];
  return list.filter((c, i) => i === list.length - 1 || c.length > list[i + 1].length);
}

/** Murs traversés par une ligne, avec la position de leurs deux faces. `u` : axe de la ligne ; `c` : sa position. */
function traverses(walls, u, c) {
  const v = u === 'x' ? 'y' : 'x';
  return walls.filter(w => along(w, v) && span(w, v)[0] - w.ep / 2 < c && span(w, v)[1] + w.ep / 2 > c)
    .map(w => ({ w, faces: [w.a[u] - w.ep / 2, w.a[u] + w.ep / 2], perce: openings(w, v).some(([p, q]) => c > p + 0.05 && c < q - 0.05) })).sort((p, q) => p.faces[0] - q.faces[0]);
}
const at = (u, p, c) => (u === 'x' ? [p, c] : [c, p]);
/** Portions d'une ligne qui sont dans une pièce fermée : { piece, debut, fin }. */
function portions(walls, rooms, u, c) {
  const hits = traverses(walls, u, c), out = [];
  for (let i = 1; i < hits.length; i++) {
    const debut = hits[i - 1].faces[1], fin = hits[i].faces[0];
    if (fin - debut < 0.3) continue;
    const piece = rooms.find(r => inside(r.poly, ...at(u, (debut + fin) / 2, c)));
    if (piece) out.push({ piece, debut, fin });
  }
  return out;
}
/** Une ligne ne doit ni longer un mur, ni tomber sur l'étiquette d'une pièce. */
const clear = (walls, u, c, gap) => walls.every(w => !along(w, u) || Math.abs(w.a[u === 'x' ? 'y' : 'x'] - c) > w.ep / 2 + gap);
const candidates = (walls, u) => {
  const v = u === 'x' ? 'y' : 'x', all = walls.flatMap(w => [w.a[v], w.b[v]]), from = Math.min(...all), to = Math.max(...all), out = [];
  for (let c = from + 0.25; c < to; c += 0.05) out.push(r3(c));
  return out;
};
const middle = (rooms, v) => rooms.map(r => { const p = r.poly.map(q => q[v]); return { r, c: (Math.min(...p) + Math.max(...p)) / 2 }; });

/** Cotes intérieures : au plus `max` lignes par sens, choisies pour donner la largeur et la profondeur du plus de pièces possible. */
function chainesInterieures(walls, rooms, eviter = {}, max = 3) {
  const out = [];
  for (const u of ['x', 'y']) {
    const v = u === 'x' ? 'y' : 'x', stamps = middle(rooms, v), todo = new Set(rooms);
    const lines = candidates(walls, u).filter(c => clear(walls, u, c, 0.15) && Math.abs(c - (eviter[u] ?? 1e9)) > 0.3)
      .map(c => ({ c, parts: portions(walls, rooms, u, c) }))
      .map(l => ({ ...l, gene: l.parts.filter(p => Math.abs(stamps.find(s => s.r === p.piece).c - l.c) < 0.55).length + (clear(walls, u, l.c, 0.45) ? 0 : 1) }));
    for (let n = 0; todo.size && n < max; n++) {
      const gain = l => new Set(l.parts.map(p => p.piece).filter(p => todo.has(p))).size;
      const best = lines.reduce((m, l) => (gain(l) - 0.3 * l.gene > (m ? gain(m) - 0.3 * m.gene : 0) ? l : m), null);
      if (!best || !gain(best)) break;
      // une ligne qui sort de la maison donne plusieurs chaînes
      let run = [];
      const flush = () => { if (run.length) out.push({ u, c: best.c, points: sorted(run.flatMap(p => [p.debut, p.fin])) }); run = []; };
      for (const p of best.parts) { if (run.length && p.debut - run.at(-1).fin > 0.35) flush(); run.push(p); }
      flush();
      best.parts.forEach(p => todo.delete(p.piece));
    }
  }
  return out;
}

/** Position de la coupe la plus parlante : beaucoup de pièces et de baies traversées, près du centre, sans longer un mur. */
function ligneDeCoupe(walls, rooms, u) {
  const all = candidates(walls, u), center = (all[0] + all.at(-1)) / 2, width = all.at(-1) - all[0] || 1;
  const note = c => new Set(portions(walls, rooms, u, c).map(p => p.piece)).size + 0.7 * traverses(walls, u, c).filter(t => t.perce).length - Math.abs(c - center) / width;
  const free = all.filter(c => clear(walls, u, c, 0.2));
  return (free.length ? free : all).reduce((m, c) => (note(c) > note(m) ? c : m));
}

/** À quoi accrocher chaque point d'une cote, pour qu'elle suive une retouche : face d'un mur en travers, bord d'une baie, axe d'un poteau.
 *  `ref` : hauteur où l'on mesure ; à valeur égale, l'élément le plus proche l'emporte. Rend { id, line, inIndex } ou null (point fixe).
 *  Indices relevés dans Archicad 30 : face à droite du mur 11, à gauche 21 ; bord de fin de la baie 2, bord de début 3. */
function accroches(walls, columns, u, points, ref) {
  const v = u === 'x' ? 'y' : 'x', far = (lo, hi) => Math.max(0, lo - ref, ref - hi), all = [];
  for (const w of walls) {
    if (!w.id) continue;
    if (along(w, v)) {
      const [lo, hi] = span(w, v), forward = w.b[v] > w.a[v] ? 1 : -1, left = u === 'x' ? -forward : forward;
      for (const s of [-1, 1]) all.push({ p: w.a[u] + s * w.ep / 2, d: far(lo, hi), id: w.id, line: true, inIndex: s === left ? 21 : 11 });
    }
    if (along(w, u)) for (const b of w.baies) if (b.id) {
      const s = w.b[u] > w.a[u] ? 1 : -1, c = w.a[u] + s * b.centre;
      for (const [end, inIndex] of [[1, 2], [-1, 3]]) all.push({ p: c + s * end * b.largeur / 2, d: far(w.a[v], w.a[v]), id: b.id, line: false, inIndex });
    }
  }
  for (const c of columns) if (c.id) all.push({ p: c[u], d: far(c[v], c[v]), id: c.id, line: false, inIndex: 0 });
  return points.map(p => {
    const best = all.filter(a => Math.abs(a.p - p) < 0.0015).sort((a, b) => a.d - b.d)[0];
    return best ? { id: best.id, line: best.line, inIndex: best.inIndex } : null;
  });
}

/** Place d'une étiquette (centre) dans une pièce : au plus près du milieu, sans sortir de la pièce, ni couvrir un chiffre
 *  de cote { x, y, l, h }, ni si possible une ligne { u, c }. */
function placeEtiquette(poly, lignes, chiffres, largeur, hauteur) {
  const xs = poly.map(p => p.x), ys = poly.map(p => p.y), min = { x: Math.min(...xs), y: Math.min(...ys) }, max = { x: Math.max(...xs), y: Math.max(...ys) };
  const mid = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 };
  const note = (x, y) => {
    let n = 0.3 * Math.hypot(x - mid.x, y - mid.y);
    for (const i of [-1, 1]) for (const j of [-1, 1]) if (!inside(poly, x + i * (largeur / 2 + 0.05), y + j * (hauteur / 2 + 0.05))) n += 4;
    for (const l of lignes) { const d = l.u === 'x' ? Math.abs(l.c - y) - hauteur / 2 : Math.abs(l.c - x) - largeur / 2; if (d < 0.03) n += 1; }
    for (const t of chiffres) if (Math.abs(t.x - x) < (t.l + largeur) / 2 + 0.03 && Math.abs(t.y - y) < (t.h + hauteur) / 2 + 0.03) n += 3;
    return n;
  };
  let best = { ...mid, n: note(mid.x, mid.y) };
  for (let x = min.x; x <= max.x; x += 0.1) for (let y = min.y; y <= max.y; y += 0.1) { const n = note(x, y); if (n < best.n - 1e-9) best = { x, y, n }; }
  return { x: r3(best.x), y: r3(best.y), note: best.n };
}

/** Façade de la porte la plus large ; au-delà de 2 m, c'est une véranda ouverte, pas une entrée. */
function coteEntree(walls) {
  let best = null;
  for (const side of Object.keys(COTES)) for (const part of facade(walls, side)) for (const w of part.murs) for (const b of w.baies) if (b.porte && b.largeur <= 2 && (!best || b.largeur > best.l)) best = { side, l: b.largeur };
  return best?.side || 'bas';
}

/** Plus grande échelle usuelle où le dessin (en mètres) tient dans le cadre (en millimètres). */
const echelle = (w, h, frameW, frameH) => [50, 75, 100, 125, 150, 200, 250, 500].find(e => w * 1000 / e <= frameW && h * 1000 / e <= frameH) || 1000;

/**
 * Cage d'escalier d'un étage, élargie jusqu'aux murs qui l'entourent (repère ArchiCam x, z). Un plan n'y écrit souvent
 * aucun nom de pièce : sans elle, il manquerait le sol au pied de l'escalier et le palier d'arrivée.
 */
function cageEscalier(well, walls, portee = 2.5) {
  const b = { ...well, ...well.bounds }, out = { xMin: b.xMin, xMax: b.xMax, zMin: b.zMin, zMax: b.zMax };
  for (const [k, o] of [[0, 1], [1, 0]]) {
    const [lo, hi, olo, ohi] = k ? ['zMin', 'zMax', 'xMin', 'xMax'] : ['xMin', 'xMax', 'zMin', 'zMax'], from = [out[lo], out[hi]];
    for (const w of walls) {
      if (Math.abs(w.from[k] - w.to[k]) > 0.05 || Math.min(w.from[o], w.to[o]) > out[ohi] - 0.3 || Math.max(w.from[o], w.to[o]) < out[olo] + 0.3) continue;
      const c = w.from[k];
      if (c >= from[1] - 0.2 && c - from[1] <= portee) out[`${hi}`] = out[hi] === from[1] ? Math.max(c, from[1]) : Math.min(out[hi], Math.max(c, from[1]));
      if (c <= from[0] + 0.2 && from[0] - c <= portee) out[`${lo}`] = out[lo] === from[0] ? Math.min(c, from[0]) : Math.max(out[lo], Math.min(c, from[0]));
    }
  }
  return out;
}

/** Surface entre les murs : le contour de la pièce suit l'axe des murs, chaque côté recule de la moitié de son mur. */
function surfaceNette(polygon, walls) {
  const pts = polygon.filter((p, i) => { const q = polygon[(i + 1) % polygon.length]; return Math.hypot(p.x - q.x, p.y - q.y) > 0.01; }), aire = l => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2, sens = Math.sign(aire(pts)) || 1;
  const cotes = pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length], L = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const ep = Math.max(0, ...walls.map(w => {
      const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1, v = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l }, t = (m.x - w.a.x) * v.x + (m.y - w.a.y) * v.y, n = (m.y - w.a.y) * v.x - (m.x - w.a.x) * v.y;
      return Math.abs(u.x * v.y - u.y * v.x) < 0.1 && Math.abs(n) < w.ep / 2 + 0.02 && t > -0.05 && t < l + 0.05 ? w.ep : 0;
    })), r = sens * ep / 2, d = { x: -u.y * r, y: u.x * r };
    return { u, a: { x: a.x + d.x, y: a.y + d.y }, b: { x: b.x + d.x, y: b.y + d.y } };
  });
  return Math.abs(aire(cotes.flatMap((c, i) => {
    const p = cotes[(i + cotes.length - 1) % cotes.length], k = p.u.x * c.u.y - p.u.y * c.u.x;
    if (Math.abs(k) < 0.1) return [p.b, c.a]; // deux côtés dans le prolongement l'un de l'autre
    const t = ((c.a.x - p.a.x) * c.u.y - (c.a.y - p.a.y) * c.u.x) / k;
    return [{ x: p.a.x + p.u.x * t, y: p.a.y + p.u.y * t }];
  })));
}

module.exports = { surfaceNette, cageEscalier, COTES, facade, chainesExterieures, chainesInterieures, ligneDeCoupe, coteEntree, placeEtiquette, accroches, echelle, traverses, portions };
