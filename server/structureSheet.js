/**
 * Lecture d'un plan de FONDATION ou de COFFRAGE dessiné sur ordinateur (PDF vectoriel).
 *
 * Règles de dessin : connaissances/dessin/fondation.md et coffrage.md. Trois principes :
 *  1. un trait interrompu ou mixte est recollé avant d'être interprété (beaucoup de logiciels l'exportent en petits traits) ;
 *  2. chaque trait et chaque texte reçoit une explication, sinon il est rendu dans `inexpliques`, jamais jeté en silence ;
 *  3. on recopie ce qui est dessiné : aucune section, armature ni semelle n'est calculée ici.
 */
'use strict';

const NUM = /^[+±-]?\s*(\d{0,2})\s*[.,]\s*(\d{2})$|^(\d{1,3})$/;
const SECTION = /^\(?\s*(\d{2,3})\s*[x×X]\s*(\d{2,3})\s*\)?$/;
const FOOTING = /^S\s?\d{1,2}$/;
const SLAB = /^(\d{2})\s*\+\s*(\d{1,2})$/;
const LEVEL = /^[+±-]\s*\d{1,2}[.,]\d{2}$/;
const round = (v, n = 2) => +v.toFixed(n);
const between = (v, a, b, t = 0) => v >= Math.min(a, b) - t && v <= Math.max(a, b) + t;
/** Centimètres mesurés ; à 1 cm près d'un multiple de 5 on rend le multiple (précision du tracé d'un PDF). */
const cm = m => { const v = Math.round(m * 100), five = Math.round(m * 20) * 5; return `${five >= 10 && Math.abs(m * 100 - five) <= 1.3 ? five : v}`; };

/** Cote écrite en mètres : « 3,15 » = 3,15 m ; « 85 » et « .80 » = centimètres. */
function dimension(str) {
  const m = String(str).trim().match(NUM);
  if (!m) return null;
  return m[3] !== undefined ? Number(m[3]) / 100 : Number(`${m[1] || 0}.${m[2]}`);
}

/** Traits horizontaux et verticaux regroupés par droite et par stylo, morceaux jointifs soudés. */
function groupLines(segments) {
  const groups = new Map();
  segments.forEach((s, i) => {
    if (!s.stroked) return;
    const v = Math.abs(s.x1 - s.x2) < 0.13, h = Math.abs(s.y1 - s.y2) < 0.13;
    if (v === h) return;
    const at = v ? (s.x1 + s.x2) / 2 : (s.y1 + s.y2) / 2, pen = `${s.lw}|${s.rgb || ''}`;
    const key = `${v ? 'V' : 'H'}|${pen}|${Math.round(at * 5)}`;
    if (!groups.has(key)) groups.set(key, { dir: v ? 'V' : 'H', at, pen, raw: [] });
    const [a, b] = v ? [s.y1, s.y2] : [s.x1, s.x2];
    groups.get(key).raw.push({ a: Math.min(a, b), b: Math.max(a, b), ids: [i] });
  });
  for (const g of groups.values()) {
    g.raw.sort((p, q) => p.a - q.a);
    g.pieces = [];
    for (const p of g.raw) {
      const last = g.pieces.at(-1);
      if (last && p.a - last.b < 0.5) { last.b = Math.max(last.b, p.b); last.ids.push(...p.ids); } else g.pieces.push({ ...p, ids: [...p.ids] });
    }
  }
  return [...groups.values()];
}

/**
 * Sépare les droites en traits continus et en suites de tirets.
 * Suite de tirets : au moins quatre morceaux de suite espacés de 1 à 9 points. « mixte » (axe) si long et court alternent.
 */
function splitDashes(groups) {
  const solid = [], dashed = [];
  for (const g of groups) {
    let run = [];
    const close = () => {
      const length = run.length ? run.at(-1).b - run[0].a : 0;
      if (run.length >= 4 && length > 25) {
        const inner = run.slice(1, -1).map(p => p.b - p.a);
        dashed.push({ dir: g.dir, at: g.at, pen: g.pen, a: run[0].a, b: run.at(-1).b, count: run.length,
          kind: Math.max(...inner) > Math.max(0.4, Math.min(...inner)) * 2.5 ? 'mixte' : 'interrompu', ids: run.flatMap(p => p.ids) });
      } else solid.push(...run.map(p => ({ dir: g.dir, at: g.at, pen: g.pen, a: p.a, b: p.b, ids: p.ids })));
      run = [];
    };
    for (const p of g.pieces) {
      // Une face de poutre coupée à chaque croisement fait de longs morceaux : ce ne sont pas des tirets.
      if (p.b - p.a > 45) { close(); solid.push({ dir: g.dir, at: g.at, pen: g.pen, a: p.a, b: p.b, ids: p.ids }); continue; }
      if (run.length && p.a - run.at(-1).b > 9) close();
      run.push(p);
    }
    close();
  }
  return { solid, dashed };
}

/** Cercles : quatre courbes ou plus qui se suivent et se referment. */
function findCircles(curves) {
  const circles = [], others = [];
  let chain = [];
  const flush = () => {
    if (!chain.length) return;
    const pts = chain.flatMap(i => [curves[i].p0, curves[i].p3]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), a = curves[chain[0]].p0, b = curves[chain.at(-1)].p3;
    if (chain.length >= 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5 && Math.abs(w - h) < Math.max(1, w * 0.2)) {
      circles.push({ x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2, d: (w + h) / 2, ids: chain });
    } else others.push(...chain);
    chain = [];
  };
  curves.forEach((c, i) => {
    const prev = chain.length && curves[chain.at(-1)].p3;
    if (prev && Math.hypot(prev[0] - c.p0[0], prev[1] - c.p0[1]) > 0.6) flush();
    chain.push(i);
    const first = curves[chain[0]].p0;
    if (chain.length >= 3 && Math.hypot(first[0] - c.p3[0], first[1] - c.p3[1]) < 0.3) flush();
  });
  flush();
  return { circles, others };
}

const boxOf = pts => {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
const inBox = (b, x, y, t = 0) => x >= b.x0 - t && x <= b.x1 + t && y >= b.y0 - t && y <= b.y1 + t;
const distBox = (b, x, y) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1));

/** @param input {segments, curves, filledPolys:[{pts,rgb}], texts:[{str,x,y,w,h,a}], ptsPerMeter, type} */
function analyze(input) {
  const { segments, curves, filledPolys, ptsPerMeter: k, type } = input;
  if (!(k > 0)) throw new Error('Échelle illisible : pas assez de cotes sur la feuille.');
  if (!['fondation', 'coffrage'].includes(type)) throw new Error(`Type de plan non pris en charge : ${type}`);
  const isFoundation = type === 'fondation', m = v => v / k;
  const texts = input.texts.map((t, i) => {
    const r = t.a * Math.PI / 180;
    return { ...t, i, cx: t.x + Math.cos(r) * t.w / 2 - Math.sin(r) * t.h * 0.35, cy: t.y + Math.sin(r) * t.w / 2 + Math.cos(r) * t.h * 0.35, vertical: Math.abs(Math.abs(t.a) - 90) < 20 };
  });
  const segWhy = new Array(segments.length).fill(null), curveWhy = new Array(curves.length).fill(null), textWhy = new Array(texts.length).fill(null);
  const mark = (ids, why, list = segWhy) => ids.forEach(i => { list[i] ||= why; });
  const controles = [];
  const say = (id, niveau, message, points = []) => controles.push({ id, niveau, message, points });

  const { solid, dashed } = splitDashes(groupLines(segments));
  const { circles, others: openCurves } = findCircles(curves);

  // Traits invisibles (blanc) et contours des aplats : ils n'apportent pas d'information à eux seuls.
  segments.forEach((s, i) => {
    if (!s.stroked) segWhy[i] = 'aplat';
    else if (s.rgb && s.rgb.every(v => v > 245)) segWhy[i] = 'masque blanc';
  });

  // --- Cadre et cartouche
  const spanX = input.w * 0.8, spanY = input.h * 0.8;
  const frame = solid.filter(l => l.b - l.a > (l.dir === 'H' ? spanX : spanY));
  frame.forEach(l => mark(l.ids, 'cadre'));
  const lowLines = frame.filter(l => l.dir === 'H' && l.at < input.h * 0.3);
  const cartoucheTop = lowLines.length ? Math.max(...lowLines.map(l => l.at)) : 0;
  texts.forEach((t, i) => { if (t.cy < cartoucheTop) textWhy[i] = 'cartouche'; });
  solid.forEach(l => { if (l.dir === 'H' && l.at < cartoucheTop) mark(l.ids, 'cartouche'); });
  segments.forEach((s, i) => { if (Math.max(s.y1, s.y2) < cartoucheTop + 0.5) segWhy[i] ||= 'cartouche'; });
  curves.forEach((c, i) => { if (Math.max(c.p0[1], c.p3[1]) < cartoucheTop) curveWhy[i] ||= 'cartouche'; });

  // --- Axes : trait mixte dont un bout touche une bulle portant une lettre ou un chiffre
  const bubbles = circles.filter(c => c.d > 9).map(c => {
    let inside = texts.filter(t => Math.hypot(t.cx - c.x, t.cy - c.y) < c.d * 0.42 && !textWhy[t.i]);
    // Une cote peut passer sur la bulle : le repère est la lettre la plus proche du centre.
    const own = inside.filter(t => /^[A-Za-z]\d?'?$/.test(t.str)).sort((a, b) => Math.hypot(a.cx - c.x, a.cy - c.y) - Math.hypot(b.cx - c.x, b.cy - c.y))[0];
    if (inside.length > 1 && own) inside = [own];
    return { ...c, texts: inside, label: inside.map(t => t.str).join('') };
  });
  const axes = [];
  for (const tolerance of [5, 14]) for (const d of dashed.filter(x => x.kind === 'mixte' && x.b - x.a > 60).sort((p, q) => q.b - q.a - p.b + p.a)) {
    if (axes.some(a => a.dir === d.dir && Math.abs(a.at - d.at) < 1.5)) continue; // axe d'une poutre posé sur l'axe de la trame
    let best = null;
    for (const c of bubbles) {
      if (c.axis || !/^[A-Za-z0-9]{1,3}'?$/.test(c.label)) continue;
      const off = Math.abs((d.dir === 'H' ? c.y : c.x) - d.at), along = d.dir === 'H' ? c.x : c.y;
      const gap = Math.min(Math.abs(along - d.a), Math.abs(along - d.b));
      const outside = along < d.a + c.d * 0.6 || along > d.b - c.d * 0.6;
      if (off < tolerance && outside && gap < c.d * 2 && (!best || off < best.off)) best = { c, off };
    }
    if (best) {
      axes.push({ dir: d.dir, at: d.at, label: best.c.label, a: d.a, b: d.b });
      best.c.axis = true;
      mark(d.ids, 'axe'); mark(best.c.ids, 'axe', curveWhy); best.c.texts.forEach(t => { textWhy[t.i] = 'axe'; });
    }
  }
  const axesV = axes.filter(a => a.dir === 'V').sort((p, q) => p.at - q.at), axesH = axes.filter(a => a.dir === 'H').sort((p, q) => p.at - q.at);
  const twin = new Map();
  for (const a of axes) { const key = a.dir + a.label; if (twin.has(key)) say('axes-uniques', 'alerte', `Deux axes portent le même repère « ${a.label} ».`); twin.set(key, a); }
  const gridPens = new Set(dashed.filter(d => axes.some(a => a.at === d.at && a.dir === d.dir)).map(d => d.pen));
  for (const d of dashed) {
    if (axes.some(a => a.dir === d.dir && Math.abs(a.at - d.at) < 1.5)) { mark(d.ids, 'axe'); continue; }
    if (gridPens.has(d.pen) && d.b - d.a > input.w * 0.4) {
      mark(d.ids, 'axe sans repère');
      say('axes-reperes', 'alerte', `Un axe ${d.dir === 'H' ? 'horizontal' : 'vertical'} est dessiné sans lettre ni numéro.`, [d.dir === 'H' ? [d.a, d.at] : [d.at, d.a]]);
    }
  }
  /** « près de 4/f » : c'est ainsi qu'on désigne un point sur un chantier. */
  const near = (x, y) => {
    const close = (list, v) => list.reduce((b, a) => !b || Math.abs(a.at - v) < Math.abs(b.at - v) ? a : b, null);
    const v = close(axesV, x), h = close(axesH, y);
    return v && h ? `${v.label}/${h.label}` : `x ${Math.round(x)}, y ${Math.round(y)}`;
  };

  // --- Trait de coupe : bande de moins de 3 points, faite d'au moins trois lignes de tirets de même longueur
  const cutBands = [];
  for (const d of dashed) {
    if (cutBands.some(b => b.dir === d.dir && Math.abs(b.at - d.at) < 3.2 && Math.abs(b.a - d.a) < 2 && Math.abs(b.b - d.b) < 2)) continue;
    const twins = dashed.filter(o => o.dir === d.dir && Math.abs(o.at - d.at) < 3.2 && Math.abs(o.a - d.a) < 2 && Math.abs(o.b - d.b) < 2);
    if (twins.length < 3) continue;
    const band = { dir: d.dir, at: twins.reduce((n, t) => n + t.at, 0) / twins.length, a: d.a, b: d.b };
    cutBands.push(band);
    [...twins, ...solid.filter(l => l.dir === d.dir && Math.abs(l.at - band.at) < 2 && l.a >= d.a - 9 && l.b <= d.b + 9)].forEach(l => mark(l.ids, 'trait de coupe'));
  }
  const cutLabels = [];
  for (const c of bubbles.filter(c => !c.axis && /^[A-Z]{1,2}'?$/.test(c.label) && cutBands.some(b => Math.abs((b.dir === 'V' ? c.x : c.y) - b.at) < 4))) {
    const b = { x0: c.x - c.d, x1: c.x + c.d, y0: c.y - c.d, y1: c.y + c.d };
    cutLabels.push(c.label); mark(c.ids, 'trait de coupe', curveWhy); c.texts.forEach(t => { textWhy[t.i] = 'trait de coupe'; });
    segments.forEach((s, i) => { if (!segWhy[i] && inBox(b, (s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, 3)) segWhy[i] = 'trait de coupe'; });
    solid.forEach(l => { if (l.ids.some(n => segWhy[n] === 'trait de coupe')) mark(l.ids, 'trait de coupe'); });
  }
  segments.forEach((s, i) => { if (!segWhy[i] && cutBands.some(b => [[s.x1, s.y1], [s.x2, s.y2]].every(([x, y]) => b.dir === 'H' ? Math.abs(y - b.at) < 5 && between(x, b.a, b.b, 5) : Math.abs(x - b.at) < 5 && between(y, b.a, b.b, 5)))) segWhy[i] = 'trait de coupe'; });
  const odd = [...new Set(cutLabels)].filter(l => cutLabels.filter(x => x === l).length !== 2);
  if (odd.length) say('coupe-deux-bouts', 'alerte', `Trait de coupe ${odd.join(', ')} : il faut un repère à chaque bout.`);

  // --- Poteaux : petits rectangles pleins
  const poteaux = [];
  filledPolys.forEach(q => {
    const pts = q.pts, b = boxOf(pts), w = m(b.x1 - b.x0), h = m(b.y1 - b.y0);
    const corners = new Set(pts.map(p => `${Math.round(p[0])}|${Math.round(p[1])}`)).size;
    if (corners !== 4 || Math.min(w, h) < 0.09 || Math.max(w, h) > 0.9 || (q.rgb && q.rgb.every(v => v > 245))) return;
    if (!pts.every(p => (Math.abs(p[0] - b.x0) < 0.6 || Math.abs(p[0] - b.x1) < 0.6) && (Math.abs(p[1] - b.y0) < 0.6 || Math.abs(p[1] - b.y1) < 0.6))) return;
    const x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2;
    if (!poteaux.some(p => Math.hypot(p.x - x, p.y - y) < 2)) poteaux.push({ ...b, x, y, w: round(w), h: round(h), ref: near(x, y) });
  });
  segments.forEach((s, i) => {
    if (segWhy[i]) return;
    const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2, len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (len < 0.45 * k && poteaux.some(p => inBox(p, mx, my, 1.2) || (inBox(p, mx, my, 5) && len < 9 && s.rgb && Math.max(...s.rgb) > 60))) segWhy[i] = 'poteau';
  });
  poteaux.forEach(p => {
    if (axes.length && !(axesV.some(a => between(a.at, p.x0, p.x1, 1)) || axesH.some(a => between(a.at, p.y0, p.y1, 1)))) say('poteau-sur-axe', 'alerte', `Le poteau vers ${p.ref} n'est sur aucun axe.`, [[p.x, p.y]]);
  });

  // --- Semelles : rectangle fermé, plus grand que le poteau qu'il contient
  const H = solid.filter(l => l.dir === 'H'), V = solid.filter(l => l.dir === 'V');
  const semelles = [];
  if (isFoundation) {
    for (const p of poteaux) {
      let best = null;
      const over = H.filter(l => l.at > p.y1 - 0.5 && l.a < p.x0 && l.b > p.x1 && m(l.b - l.a) < 4), under = H.filter(l => l.at < p.y0 + 0.5 && l.a < p.x0 && l.b > p.x1 && m(l.b - l.a) < 4);
      for (const t of over) for (const u of under) {
        if (Math.abs(t.a - u.a) > 1.5 || Math.abs(t.b - u.b) > 1.5) continue;
        const h = t.at - u.at, w = t.b - t.a;
        if (m(h) < 0.3 || m(h) > 4 || m(w) < 0.3) continue;
        const sides = [t.a, t.b].map(x => V.find(l => Math.abs(l.at - x) < 1 && l.a <= u.at + 1.5 && l.b >= t.at - 1.5));
        if (sides[0] && sides[1] && (!best || w * h < best.area)) best = { area: w * h, x0: t.a, x1: t.b, y0: u.at, y1: t.at, lines: [t, u, ...sides] };
      }
      if (!best) { say('poteau-semelle', 'bloquant', `Poteau ${p.ref} : aucune semelle fermée trouvée autour.`, [[p.x, p.y]]); continue; }
      let s = semelles.find(o => Math.abs(o.x0 - best.x0) < 1 && Math.abs(o.y0 - best.y0) < 1);
      if (!s) {
        s = { x0: best.x0, x1: best.x1, y0: best.y0, y1: best.y1, x: (best.x0 + best.x1) / 2, y: (best.y0 + best.y1) / 2, w: round(m(best.x1 - best.x0)), h: round(m(best.y1 - best.y0)), poteaux: 0, repere: null };
        s.ref = near(s.x, s.y);
        semelles.push(s);
        best.lines.forEach(l => { l.used = 'semelle'; mark(l.ids, 'semelle'); });
      }
      s.poteaux++;
    }
    const pairs = [];
    for (const t of texts.filter(t => FOOTING.test(t.str) && !textWhy[t.i])) for (const s of semelles) { const d = distBox(s, t.cx, t.cy); if (m(d) < 1) pairs.push({ t, s, d }); }
    pairs.sort((a, b) => a.d - b.d);
    for (const { t, s } of pairs) if (!s.repere && !textWhy[t.i]) { s.repere = t.str.replace(/\s/g, ''); textWhy[t.i] = 'repère de semelle'; }
    texts.filter(t => FOOTING.test(t.str) && !textWhy[t.i]).forEach(t => { textWhy[t.i] = 'repère de semelle'; say('repere-semelle', 'bloquant', `Le repère ${t.str} vers ${near(t.cx, t.cy)} n'a pas de semelle.`, [[t.cx, t.cy]]); });
    const kinds = new Map();
    semelles.filter(s => s.repere).forEach(s => { const list = kinds.get(s.repere) || []; list.push(s); kinds.set(s.repere, list); });
    const sig = s => [Math.max(s.w, s.h), Math.min(s.w, s.h)];
    const same = (a, b) => sig(a).every((v, i) => Math.abs(v - sig(b)[i]) < 0.04);
    for (const [name, list] of kinds) list.forEach(s => { if (!same(s, list[0])) say('type-semelle', 'bloquant', `${name} n'a pas partout la même taille : ${cm(list[0].w)} × ${cm(list[0].h)} et ${cm(s.w)} × ${cm(s.h)} vers ${s.ref}.`, [[s.x, s.y]]); });
    const orphan = semelles.filter(s => !s.repere);
    for (const s of orphan) { const found = [...kinds].filter(([, l]) => same(s, l[0])).map(([n]) => n); s.propose = found.length === 1 ? found[0] : null; }
    if (orphan.length) say('semelle-reperee', 'alerte', `${orphan.length} semelle${orphan.length > 1 ? 's' : ''} sans repère écrit. Même taille qu'un type connu : ${orphan.filter(s => s.propose).map(s => `${s.ref} = ${s.propose}`).join(', ') || 'aucune'}.`, orphan.map(s => [s.x, s.y]));
    if (kinds.size && !/(tableau|nomenclature).{0,20}semelle/i.test(texts.map(t => t.str).join(' '))) say('tableau-semelles', 'manque', `Pas de tableau des semelles (${[...kinds.keys()].sort().join(', ')}) : hauteur, ferraillage et profondeur sont à demander à l'ingénieur.`);
  }

  // --- Longrines ou poutres : deux traits continus parallèles, 10 à 45 cm d'écart
  const porteurs = [];
  for (const list of [H, V]) {
    const cand = list.filter(l => !l.used && m(l.b - l.a) > 0.3 && !frame.includes(l) && !dashed.some(d => d.dir === l.dir && d.pen === l.pen && Math.abs(d.at - l.at) < 0.5) && l.ids.some(i => segWhy[i] !== 'trait de coupe')).sort((p, q) => p.at - q.at);
    const pairs = [];
    for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) {
      const p = cand[i], q = cand[j], e = m(q.at - p.at);
      if (e > 0.45) break;
      const a = Math.max(p.a, q.a), b = Math.min(p.b, q.b);
      if (e < 0.1 || p.pen !== q.pen || m(b - a) < 0.35) continue;
      if (cand.some(o => o !== p && o !== q && o.at > p.at + 0.5 && o.at < q.at - 0.5 && o.pen === p.pen && Math.min(o.b, b) - Math.max(o.a, a) > (b - a) * 0.5)) continue;
      pairs.push({ dir: p.dir, lo: p.at, hi: q.at, a, b, lines: [p, q] });
    }
    // Un fût sans poteau ni axe entre ses deux faces n'est pas un élément porteur sûr : il reste « à expliquer ».
    const real = pairs.filter(q => dashed.some(d => d.dir === q.dir && d.at > q.lo && d.at < q.hi && Math.min(d.b, q.b) - Math.max(d.a, q.a) > (q.b - q.a) * 0.4)
      || poteaux.some(p => q.dir === 'H' ? between(p.y, q.lo, q.hi) && between(p.x, q.a, q.b, 0.4 * k) : between(p.x, q.lo, q.hi) && between(p.y, q.a, q.b, 0.4 * k)));
    for (const q of real.sort((x, y) => x.lo - y.lo || x.a - y.a)) {
      q.lines.forEach(l => { l.used = 'porteur'; mark(l.ids, isFoundation ? 'longrine' : 'poutre'); });
      const prev = porteurs.find(o => o.dir === q.dir && Math.abs(o.lo - q.lo) < 1 && Math.abs(o.hi - q.hi) < 1 && q.a - o.b < 0.95 * k && o.a - q.b < 0.95 * k);
      if (prev) { prev.a = Math.min(prev.a, q.a); prev.b = Math.max(prev.b, q.b); } else porteurs.push({ dir: q.dir, lo: q.lo, hi: q.hi, a: q.a, b: q.b, section: null });
    }
  }
  for (const b of porteurs) {
    b.largeur = round(m(b.hi - b.lo)); b.longueur = round(m(b.b - b.a));
    Object.assign(b, b.dir === 'H' ? { x0: b.a, x1: b.b, y0: b.lo, y1: b.hi } : { x0: b.lo, x1: b.hi, y0: b.a, y1: b.b });
    const mid = (b.lo + b.hi) / 2, name = (b.dir === 'H' ? axesH : axesV).find(a => Math.abs(a.at - mid) < 0.25 * k);
    b.ref = name ? `file ${name.label}` : `vers ${near((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2)}`;
    // Tout ce qui est tracé entre les deux faces (axe, abouts, reprises) appartient à l'élément.
    dashed.forEach(d => { if (d.dir === b.dir && d.at > b.lo && d.at < b.hi && Math.min(d.b, b.b) - Math.max(d.a, b.a) > 0) mark(d.ids, 'axe d’élément'); });
    segments.forEach((s, i) => { if (!segWhy[i] && [[s.x1, s.y1], [s.x2, s.y2]].every(p => inBox(b, ...p, 1.5))) segWhy[i] = isFoundation ? 'longrine' : 'poutre'; });
  }

  // --- Grand arc : poutre courbe (deux faces et un axe)
  const bigArcs = openCurves.filter(i => !curveWhy[i] && m(Math.hypot(curves[i].p3[0] - curves[i].p0[0], curves[i].p3[1] - curves[i].p0[1])) > 0.5);
  const arcPoints = bigArcs.flatMap(i => Array.from({ length: 41 }, (_, n) => { const t = n / 40, u = 1 - t, c = curves[i]; return [0, 1].map(j => u ** 3 * c.p0[j] + 3 * u * u * t * c.p1[j] + 3 * u * t * t * c.p2[j] + t ** 3 * c.p3[j]); }));
  const courbes = [];
  if (bigArcs.length) {
    const b = boxOf(arcPoints);
    courbes.push({ ...b, ref: near((b.x0 + b.x1) / 2, b.y0), section: null, arcs: bigArcs.length });
    mark(bigArcs, 'poutre courbe', curveWhy);
    const close = (x, y) => arcPoints.some(p => Math.hypot(p[0] - x, p[1] - y) < 0.2 * k);
    segments.forEach((s, i) => { if (!segWhy[i] && close((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2)) segWhy[i] = 'poutre courbe'; });
    openCurves.forEach(i => { if (!curveWhy[i] && close(...curves[i].p0)) curveWhy[i] = 'poutre courbe'; });
    say('element-courbe', 'alerte', `Poutre courbe vers ${courbes[0].ref} : reconnue, rayon et appuis à confirmer.`, [[(b.x0 + b.x1) / 2, b.y0]]);
  }

  // --- Sections écrites : chacune doit désigner une poutre de la même largeur
  for (const t of texts) {
    const s = !textWhy[t.i] && t.str.match(SECTION);
    if (!s) continue;
    textWhy[t.i] = 'section';
    const width = Number(s[1]) / 100;
    const best = porteurs.filter(b => (b.dir === 'V') === t.vertical).map(b => ({ b, d: distBox(b, t.cx, t.cy) })).filter(o => m(o.d) < 0.8).sort((a, b) => a.d - b.d)[0];
    const arc = arcPoints.length ? Math.min(...arcPoints.map(p => Math.hypot(p[0] - t.cx, p[1] - t.cy))) : Infinity;
    if (arc < (best?.d ?? Infinity) && m(arc) < 0.8) { courbes[0].section = `${s[1]} × ${s[2]}`; continue; }
    if (!best) { say('section-poutre', 'bloquant', `La section ${t.str} vers ${near(t.cx, t.cy)} n'a pas de poutre.`, [[t.cx, t.cy]]); continue; }
    best.b.section = `${s[1]} × ${s[2]}`;
    if (Math.abs(best.b.largeur - width) > 0.025) say('largeur-poutre', 'bloquant', `Poutre ${best.b.ref} : ${s[1]} cm écrits, ${cm(best.b.largeur)} cm dessinés.`, [[t.cx, t.cy]]);
  }
  if (!isFoundation) {
    const bare = porteurs.filter(b => !b.section);
    if (bare.length) say('poutre-section', 'alerte', `${bare.length} poutre${bare.length > 1 ? 's' : ''} sans section écrite : ${bare.map(b => b.ref).join(', ')}.`, bare.map(b => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]));
  } else if (porteurs.length && !texts.some(t => SECTION.test(t.str))) say('longrine-section', 'manque', `Largeur des longrines lue sur le dessin (${[...new Set(porteurs.map(b => cm(b.largeur)))].join(', ')} cm), mais aucune hauteur écrite.`);

  // --- Dalles : panneaux fermés entre poutres
  const dalles = [], tremies = [];
  if (!isFoundation && porteurs.length) {
    const all = boxOf([...porteurs.flatMap(b => [[b.x0, b.y0], [b.x1, b.y1]]), ...arcPoints]), step = 0.05 * k;
    const nx = Math.ceil((all.x1 - all.x0) / step) + 6, ny = Math.ceil((all.y1 - all.y0) / step) + 6, grid = new Int16Array(nx * ny);
    const cell = (x, y) => [Math.round((x - all.x0) / step) + 3, Math.round((y - all.y0) / step) + 3];
    const block = b => { const [a, c] = cell(b.x0, b.y0), [d, e] = cell(b.x1, b.y1); for (let i = a; i <= d; i++) for (let j = c; j <= e; j++) grid[j * nx + i] = -1; };
    [...porteurs, ...poteaux].forEach(block);
    bigArcs.flatMap(i => [curves[i].p0, curves[i].p3]).forEach(p => block({ x0: p[0] - 4 * step, x1: p[0] + 4 * step, y0: p[1] - 4 * step, y1: p[1] + 4 * step })); // raccord de l'arc
    arcPoints.forEach(p => block({ x0: p[0] - step, x1: p[0] + step, y0: p[1] - step, y1: p[1] + step }));
    const fill = (start, id) => {
      const stack = [start], out = { n: 0, x0: 1e9, x1: -1, y0: 1e9, y1: -1 };
      grid[start] = id;
      while (stack.length) {
        const c = stack.pop(), x = c % nx, y = (c - x) / nx;
        out.n++; out.x0 = Math.min(out.x0, x); out.x1 = Math.max(out.x1, x); out.y0 = Math.min(out.y0, y); out.y1 = Math.max(out.y1, y);
        for (const [i, j] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (i >= 0 && j >= 0 && i < nx && j < ny && !grid[j * nx + i]) { grid[j * nx + i] = id; stack.push(j * nx + i); }
      }
      return out;
    };
    fill(0, 1);
    let id = 1;
    const back = (i, j) => [(i - 3) * step + all.x0, (j - 3) * step + all.y0];
    const panelOf = (x, y) => { const [i, j] = cell(x, y); return i >= 0 && j >= 0 && i < nx && j < ny ? dalles.find(d => d.id === grid[j * nx + i]) : null; };
    for (let c = 0; c < grid.length; c++) if (!grid[c]) {
      const r = fill(c, ++id), area = r.n * 0.0025;
      if (area < 0.4) continue;
      const [x0, y0] = back(r.x0, r.y0), [x1, y1] = back(r.x1, r.y1);
      dalles.push({ id, x0, y0, x1, y1, x: (x0 + x1) / 2, y: (y0 + y1) / 2, surface: round(area, 1), portees: [round(m(x1 - x0) + 0.05), round(m(y1 - y0) + 0.05)], repere: null, epaisseur: null, sens: null });
    }
    // Trémie : aplat noir en coin (triangle d'ombre) dans un panneau
    for (const q of filledPolys) {
      const b = boxOf(q.pts);
      if (!q.rgb || !q.rgb.every(v => v < 40) || m(b.x1 - b.x0) < 0.4 || m(b.y1 - b.y0) < 0.4) continue;
      const p = panelOf(q.pts.reduce((s, a) => s + a[0], 0) / q.pts.length, q.pts.reduce((s, a) => s + a[1], 0) / q.pts.length);
      if (p && !p.tremie) { p.tremie = true; tremies.push(p); }
    }
    // Sens de portée : trait isolé dans un panneau, avec un crochet oblique à chaque bout
    for (const l of solid) {
      const len = m(l.b - l.a);
      if (l.used || len < 0.4 || len > 3) continue;
      const ends = l.dir === 'H' ? [[l.a, l.at], [l.b, l.at]] : [[l.at, l.a], [l.at, l.b]];
      const hooks = ends.map(e => segments.findIndex((s, i) => (!segWhy[i] || segWhy[i] === 'sens de portée') && Math.abs(s.x1 - s.x2) > 1 && Math.abs(s.y1 - s.y2) > 1 && Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.6 * k
        && [[s.x1, s.y1], [s.x2, s.y2]].some(p => Math.hypot(p[0] - e[0], p[1] - e[1]) < 1.5)));
      if (hooks.some(h => h < 0)) continue;
      mark([...l.ids, ...hooks], 'sens de portée'); l.used = 'sens';
      const p = panelOf((ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2);
      if (p) p.sens = l.dir === 'H' ? 'horizontal' : 'vertical';
    }
    // Diagonale cerclée : sa bulle peut déborder, on suit la diagonale jusqu'au panneau.
    for (const c of bubbles.filter(c => !c.axis && c.texts.every(t => !textWhy[t.i]) && /^[a-zA-Z]\d?$/.test(c.label))) {
      mark(c.ids, 'repère de dalle', curveWhy); c.texts.forEach(t => { textWhy[t.i] = 'repère de dalle'; });
      const p = panelOf(c.x, c.y);
      if (p) p.repere ||= c.label; else say('repere-dalle', 'bloquant', `Le repère de dalle « ${c.label} » vers ${near(c.x, c.y)} n'est dans aucun panneau.`, [[c.x, c.y]]);
      segments.forEach((s, i) => {
        if (segWhy[i] || Math.abs(s.x1 - s.x2) < 1 || Math.abs(s.y1 - s.y2) < 1) return;
        if ([[s.x1, s.y1], [s.x2, s.y2]].some(e => Math.abs(Math.hypot(e[0] - c.x, e[1] - c.y) - c.d / 2) < 2.5) && Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > c.d * 0.3) {
          segWhy[i] = 'diagonale de dalle';
          // La diagonale peut couvrir plusieurs travées : elles portent toutes le même repère.
          for (let n = 1; n < 20; n++) { const q = panelOf(s.x1 + (s.x2 - s.x1) * n / 20, s.y1 + (s.y2 - s.y1) * n / 20); if (q && !q.repere) q.herite = c.label; }
        }
      });
    }
    for (const t of texts) if (!textWhy[t.i] && SLAB.test(t.str)) { textWhy[t.i] = 'épaisseur de dalle'; const p = panelOf(t.cx, t.cy); if (p) p.epaisseur = t.str.replace(/\s/g, ''); }
    dalles.forEach(d => { d.repere ||= d.tremie ? null : d.herite || null; });
    const known = [...new Set(dalles.map(d => d.epaisseur).filter(Boolean))];
    const asked = new Set(), panels = dalles.filter(d => { if (d.repere && asked.has(d.repere)) return false; asked.add(d.repere); return true; });
    dalles.forEach(d => { const twin = d.repere && dalles.filter(o => o.repere === d.repere); if (twin) { d.sens ||= twin.find(o => o.sens)?.sens || null; d.epaisseur ||= twin.find(o => o.epaisseur)?.epaisseur || null; } });
    for (const d of panels) {
      const pt = [[d.x, d.y]], nom = d.repere ? `Dalle ${d.repere}` : `Panneau vers ${near(d.x, d.y)} (${d.surface} m²)`;
      if (d.tremie) continue;
      if (!d.repere) say('dalle-repere', 'alerte', `${nom} : ni repère de dalle ni trémie. Que devient cette zone ?`, pt);
      if (!d.sens) say('dalle-sens', 'alerte', `${nom} : sens de portée non dessiné.`, pt);
      else {
        const [lx, ly] = d.portees, porte = d.sens === 'horizontal' ? lx : ly, autre = d.sens === 'horizontal' ? ly : lx;
        if (porte > autre * 1.1) say('dalle-petite-portee', 'alerte', `${nom} : elle porte sur ${porte} m alors que l'autre sens fait ${autre} m. À faire confirmer par l'ingénieur.`, pt);
      }
      if (!d.epaisseur && known.length === 1) d.epaisseurProposee = known[0];
    }
    const thin = panels.filter(d => !d.tremie && !d.epaisseur);
    if (thin.length && known.length) say('dalle-epaisseur', 'alerte', `Épaisseur non écrite dans : ${thin.map(d => d.repere || near(d.x, d.y)).join(', ')}.${known.length === 1 ? ` Partout ailleurs : ${known[0]}.` : ''}`, thin.map(d => [d.x, d.y]));
    if (!known.length) say('dalle-epaisseur', 'manque', 'Aucune épaisseur de dalle écrite.');
    segments.forEach((s, i) => { if (!segWhy[i] && s.rgb && tremies.some(d => inBox(d, s.x1, s.y1, 2) && inBox(d, s.x2, s.y2, 2)) && !between(s.x1, s.x2, s.x2) ) segWhy[i] = 'trémie'; });
  }

  // --- Niveaux
  const niveaux = [];
  for (const t of texts) if (!textWhy[t.i] && LEVEL.test(t.str)) {
    textWhy[t.i] = 'niveau'; niveaux.push({ valeur: Number(t.str.replace(/\s/g, '').replace(',', '.').replace('±', '')), x: t.cx, y: t.cy });
    circles.filter(c => Math.hypot(c.x - t.cx, c.y - t.cy) < c.d * 0.6 && c.d < 30).forEach(c => mark(c.ids, 'niveau', curveWhy));
  }
  circles.forEach(c => { if (texts.some(t => ['épaisseur de dalle', 'niveau'].includes(textWhy[t.i]) && Math.hypot(c.x - t.cx, c.y - t.cy) < c.d * 0.5)) mark(c.ids, 'repère cerclé', curveWhy); });
  if (!niveaux.length) say('niveau', 'manque', isFoundation ? 'Aucun niveau écrit.' : 'Aucun niveau de plancher écrit.');
  if (isFoundation && !niveaux.some(n => n.valeur < 0)) say('niveau-assise', 'manque', 'Aucun niveau d’assise (profondeur) écrit : il vient de l’étude de sol.');

  // --- Cotes : un nombre le long d'un trait qui lui est parallèle
  const cotes = [], coteLines = [];
  for (const t of texts) {
    if (textWhy[t.i]) continue;
    const v = dimension(t.str);
    if (v === null) continue;
    const dir = t.vertical ? 'V' : 'H', across = t.vertical ? t.cx : t.cy, along = t.vertical ? t.cy : t.cx;
    const line = solid.filter(l => l.dir === dir && !l.used && !frame.includes(l) && Math.abs(l.at - across) < Math.max(11, t.h * 1.4) && between(along, l.a, l.b, 14)).sort((p, q) => Math.abs(p.at - across) - Math.abs(q.at - across))[0];
    const axis = axes.find(a => (a.dir === 'H') === !t.vertical && Math.abs(a.at - across) < 12 && (Math.abs(along - a.a) < 45 || Math.abs(along - a.b) < 45));
    if (!line && !axis) continue;
    textWhy[t.i] = 'cote';
    cotes.push({ v, x: t.cx, y: t.cy, axis: axis?.label });
    if (axis && (axis.cote === undefined)) axis.cote = v;
    if (line) { coteLines.push(line); mark(line.ids, 'cote'); }
  }
  // Cotes cumulées portées sur les axes
  for (const list of [axesV, axesH]) {
    const written = list.filter(a => a.cote !== undefined);
    if (written.length < 3 || written.some((a, i) => i && a.cote <= written[i - 1].cote)) continue;
    for (const a of written) {
      const real = m(a.at - written[0].at) + written[0].cote;
      if (Math.abs(real - a.cote) > 0.06) say('cote-axe', 'bloquant', `Axe ${a.label} : ${a.cote.toFixed(2)} m écrits, ${real.toFixed(2)} m dessinés.`, [a.dir === 'H' ? [a.a, a.at] : [a.at, a.a]]);
    }
  }
  const dots = circles.filter(c => c.d < 6);
  const isCote = (x, y) => coteLines.some(l => l.dir === 'H' ? Math.abs(y - l.at) < 7 && between(x, l.a, l.b, 7) : Math.abs(x - l.at) < 7 && between(y, l.a, l.b, 7));
  dots.forEach(c => { if (isCote(c.x, c.y)) mark(c.ids, 'cote', curveWhy); });
  // Ligne de cote sans nombre au milieu : reconnue à ses points, flèches ou à son stylo.
  const cotePens = new Set(coteLines.map(l => l.pen).filter(p => !porteurs.length || !solid.some(l => l.used === 'porteur' && l.pen === p)));
  solid.forEach(l => {
    if (l.used || l.ids.every(i => segWhy[i])) return;
    if (cotePens.has(l.pen) || dots.filter(c => l.dir === 'H' ? Math.abs(c.y - l.at) < 1.5 && between(c.x, l.a, l.b, 5) : Math.abs(c.x - l.at) < 1.5 && between(c.y, l.a, l.b, 5)).length >= 2) { coteLines.push(l); mark(l.ids, 'cote'); }
  });
  dots.forEach(c => { if (isCote(c.x, c.y)) mark(c.ids, 'cote', curveWhy); });
  segments.forEach((s, i) => { if (!segWhy[i] && Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 12 && isCote(s.x1, s.y1) && isCote(s.x2, s.y2)) segWhy[i] = 'cote'; });
  // Aplats (triangle « avant », flèches) : leur contour est expliqué par l'aplat.
  segments.forEach((s, i) => {
    if (segWhy[i]) return;
    if (filledPolys.some(q => { const b = boxOf(q.pts); return b.x1 - b.x0 < 40 && b.y1 - b.y0 < 40 && inBox(b, s.x1, s.y1, 1.2) && inBox(b, s.x2, s.y2, 1.2); })) segWhy[i] = 'aplat';
  });
  curves.forEach((c, i) => { if (!curveWhy[i] && filledPolys.some(q => { const b = boxOf(q.pts); return b.x1 - b.x0 < 40 && inBox(b, ...c.p0, 1) && inBox(b, ...c.p3, 1); })) curveWhy[i] = 'aplat'; });
  texts.forEach(t => { if (!textWhy[t.i] && /^(avant|arri[eè]re|nord|N|sud)$/i.test(t.str)) textWhy[t.i] = 'orientation'; });

  // Bout d'axe laissé entre deux poteaux ; ligne de cote générale qui traverse la trame hors du bâtiment.
  const hull = poteaux.length ? boxOf(poteaux.flatMap(p => [[p.x0, p.y0], [p.x1, p.y1]])) : null;
  for (const l of [...solid, ...dashed]) {
    if (l.ids.every(i => segWhy[i])) continue;
    if (m(l.b - l.a) < 0.6 && [...axes, ...dashed].some(a => a.dir === l.dir && Math.abs(a.at - l.at) < 0.8)) mark(l.ids, 'axe');
    else if (hull && (l.dir === 'H' ? l.at < hull.y0 - 10 || l.at > hull.y1 + 10 : l.at < hull.x0 - 10 || l.at > hull.x1 + 10) && (l.dir === 'H' ? axesV : axesH).some(a => between(a.at, l.a, l.b, 9))) { mark(l.ids, 'cote'); coteLines.push(l); }
  }

  dots.forEach(c => { if (isCote(c.x, c.y)) mark(c.ids, 'cote', curveWhy); });

  // --- Ce que personne n'a expliqué
  const left = [];
  segments.forEach((s, i) => { if (!segWhy[i]) left.push({ x: (s.x1 + s.x2) / 2, y: (s.y1 + s.y2) / 2, len: Math.hypot(s.x2 - s.x1, s.y2 - s.y1), kind: 'trait', b: [s.x1, s.y1, s.x2, s.y2] }); });
  curves.forEach((c, i) => { if (!curveWhy[i]) left.push({ x: (c.p0[0] + c.p3[0]) / 2, y: (c.p0[1] + c.p3[1]) / 2, len: Math.hypot(c.p3[0] - c.p0[0], c.p3[1] - c.p0[1]), kind: 'trait', b: [...c.p0, ...c.p3] }); });
  texts.forEach(t => { if (!textWhy[t.i]) left.push({ x: t.cx, y: t.cy, len: t.w, kind: 'texte', str: t.str, b: [t.cx - t.w / 2, t.cy, t.cx + t.w / 2, t.cy] }); });
  const zones = [];
  for (const o of left) {
    let z = { x0: Math.min(o.b[0], o.b[2]), x1: Math.max(o.b[0], o.b[2]), y0: Math.min(o.b[1], o.b[3]), y1: Math.max(o.b[1], o.b[3]), traits: o.kind === 'trait' ? 1 : 0, textes: o.str ? [o.str] : [], longueur: o.kind === 'trait' ? o.len : 0 };
    for (let i = zones.length - 1; i >= 0; i--) {
      const q = zones[i];
      if (q.x0 - 14 < z.x1 && q.x1 + 14 > z.x0 && q.y0 - 14 < z.y1 && q.y1 + 14 > z.y0) {
        z = { x0: Math.min(z.x0, q.x0), x1: Math.max(z.x1, q.x1), y0: Math.min(z.y0, q.y0), y1: Math.max(z.y1, q.y1), traits: z.traits + q.traits, textes: [...q.textes, ...z.textes], longueur: z.longueur + q.longueur };
        zones.splice(i, 1);
      }
    }
    zones.push(z);
  }
  zones.forEach(z => { z.ref = near((z.x0 + z.x1) / 2, (z.y0 + z.y1) / 2); z.longueur = round(m(z.longueur)); });
  zones.sort((a, b) => b.longueur - a.longueur);
  for (const z of zones) say('rien-oublie', z.textes.length || z.longueur >= 0.2 ? 'bloquant' : 'alerte', `Vers ${z.ref} : ${z.traits ? `${z.traits} trait${z.traits > 1 ? 's' : ''} (${z.longueur.toFixed(2)} m)` : ''}${z.traits && z.textes.length ? ' et ' : ''}${z.textes.length ? `texte « ${z.textes.slice(0, 4).join(' », « ')} »` : ''} non expliqué${z.traits + z.textes.length > 1 ? 's' : ''}.`, [[(z.x0 + z.x1) / 2, (z.y0 + z.y1) / 2]]);

  const tally = {};
  [...segWhy, ...curveWhy].forEach(w => { const n = w || 'inexpliqué'; tally[n] = (tally[n] || 0) + 1; });
  const total = segWhy.length + curveWhy.length + texts.length;
  if (!axes.length) say('axes', 'bloquant', 'Aucun axe repéré : impossible de situer les éléments.');
  if (!poteaux.length) say('poteaux', 'bloquant', 'Aucun poteau reconnu.');
  return {
    type, ptsPerMeter: k, page: { w: input.w, h: input.h }, axes, poteaux, semelles, porteurs, courbes, dalles, tremies, niveaux, coupes: [...new Set(cutLabels)], cotes: cotes.length,
    tirets: { mixtes: dashed.filter(d => d.kind === 'mixte').length, interrompus: dashed.filter(d => d.kind === 'interrompu').length },
    controles, inexpliques: zones, comptes: tally, explique: round(100 * (1 - left.length / total), 1),
    pret: !controles.some(c => c.niveau === 'bloquant')
  };
}

/** Superpose deux feuilles par leurs poteaux, puis compare poteaux, sections et noms d'axes. */
function compare(fondation, coffrage) {
  const pos = s => s.poteaux.map(p => ({ ...p, mx: p.x / s.ptsPerMeter, my: p.y / s.ptsPerMeter }));
  const A = pos(fondation), B = pos(coffrage), controles = [];
  let best = { n: 0, dx: 0, dy: 0 };
  for (const a of A) for (const b of B) {
    const dx = a.mx - b.mx, dy = a.my - b.my;
    let n = 0, ex = 0, ey = 0;
    for (const c of B) { const t = A.find(q => Math.abs(q.mx - c.mx - dx) < 0.13 && Math.abs(q.my - c.my - dy) < 0.13); if (t) { n++; ex += t.mx - c.mx; ey += t.my - c.my; } }
    if (n > best.n) best = { n, dx: ex / n, dy: ey / n };
  }
  if (best.n < 3) return { superposes: 0, controles: [{ id: 'superposition', niveau: 'bloquant', message: 'Les deux plans ne se superposent pas : poteaux trop différents.', points: [] }] };
  const used = new Set(), pairs = [];
  for (const b of B) {
    const a = A.filter(q => !used.has(q)).map(q => ({ q, d: Math.hypot(q.mx - b.mx - best.dx, q.my - b.my - best.dy) })).sort((x, y) => x.d - y.d)[0];
    if (a && a.d < 0.25) { used.add(a.q); pairs.push({ a: a.q, b, d: a.d }); } else controles.push({ id: 'poteau-sans-fondation', niveau: 'bloquant', message: `Poteau ${b.ref} du coffrage : rien en dessous sur le plan de fondation.`, points: [[b.x, b.y]] });
  }
  const stop = A.filter(a => !used.has(a));
  if (stop.length) controles.push({ id: 'poteau-arrete', niveau: 'alerte', message: `${stop.length} poteau${stop.length > 1 ? 'x' : ''} de la fondation ${stop.length > 1 ? 'ne montent' : 'ne monte'} pas jusqu'au coffrage : ${stop.map(p => p.ref).join(', ')} (repères de la fondation).`, points: [] });
  const moved = pairs.filter(p => p.d > 0.06);
  if (moved.length) controles.push({ id: 'poteau-decale', niveau: 'alerte', message: `Poteaux décalés entre les deux plans : ${moved.map(p => `${p.a.ref} (${cm(p.d)} cm)`).join(', ')}.`, points: [] });
  const sizes = new Map();
  const size = p => [p.w, p.h].sort((x, y) => x - y).map(cm).join(' × ');
  pairs.forEach(p => { if (Math.abs(p.a.w * p.a.h - p.b.w * p.b.h) > 0.004) { const key = `${size(p.a)} en fondation, ${size(p.b)} au coffrage`; sizes.set(key, [...(sizes.get(key) || []), p.a.ref]); } });
  for (const [key, refs] of sizes) controles.push({ id: 'poteau-section', niveau: 'alerte', message: `${refs.length} poteau${refs.length > 1 ? 'x changent' : ' change'} de section : ${key}. À faire confirmer.`, points: [] });
  const turned = pairs.filter(p => Math.abs(p.a.w - p.a.h) > 0.03 && Math.abs(p.b.w - p.b.h) > 0.03 && (p.a.w - p.a.h) * (p.b.w - p.b.h) < 0);
  if (turned.length) controles.push({ id: 'poteau-tourne', niveau: 'alerte', message: `Poteaux tournés d'un quart de tour entre les deux plans : ${turned.map(p => p.a.ref).join(', ')}.`, points: [] });
  const renamed = [];
  for (const b of coffrage.axes) {
    const at = b.at / coffrage.ptsPerMeter + (b.dir === 'H' ? best.dy : best.dx);
    const a = fondation.axes.find(x => x.dir === b.dir && Math.abs(x.at / fondation.ptsPerMeter - at) < 0.12);
    if (a && a.label !== b.label) renamed.push(`${a.label} → ${b.label}`);
  }
  if (renamed.length) controles.push({ id: 'axes-meme-nom', niveau: 'bloquant', message: `Le même axe ne porte pas le même nom sur les deux plans (fondation → coffrage) : ${renamed.join(', ')}. Risque d'erreur sur le chantier.`, points: [] });
  return { superposes: pairs.length, controles };
}

/** Ouvre une page de PDF, reconnaît son type et la lit. */
async function readPdf(file, { page = 1, type } = {}) {
  const fs = require('node:fs'), path = require('node:path');
  const pdfjs = require('../assets/vendor/pdf.min.js'), Extract = require('../js/pdfVectorExtract.js'), Sheets = require('../js/sheetClassifier.js');
  pdfjs.GlobalWorkerOptions.workerSrc = path.join(__dirname, '../assets/vendor/pdf.worker.min.js');
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const pg = await pdf.getPage(page), items = (await pg.getTextContent()).items.filter(t => t.str.trim());
  const sheet = Sheets.classify({ text: items.map(t => t.str).join('\n'), fileName: path.basename(file) });
  const ops = Extract.parseOperatorList(await pg.getOperatorList(), pdfjs.OPS);
  const scale = Extract.measureScaleFromDimensions(ops.segments, items) || Extract.detectScaleProposal(items);
  const input = {
    w: pg.view[2] - pg.view[0], h: pg.view[3] - pg.view[1], segments: ops.segments, curves: ops.curves,
    filledPolys: ops.filledPolys.map(q => ({ pts: [...q], rgb: q.rgb })), ptsPerMeter: scale?.ptsPerMeter, type: type || sheet.type,
    texts: items.map(t => ({ str: t.str.trim(), x: t.transform[4], y: t.transform[5], w: t.width, h: Math.hypot(t.transform[2], t.transform[3]), a: Math.round(Math.atan2(t.transform[1], t.transform[0]) * 180 / Math.PI) }))
  };
  return { input, lecture: analyze(input), sheet, scale };
}

module.exports = { analyze, compare, readPdf, dimension, splitDashes, groupLines };
