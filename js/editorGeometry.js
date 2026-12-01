/**
 * Géométrie pure de l'éditeur de plan : arrondis, murs, pièces, aimantation.
 * Aucune dépendance au DOM ni à l'état de l'éditeur : tout passe en paramètre, ce qui permet de
 * la tester sous Node (tests/editor-geometry.test.cjs). editor.js l'utilise via `EditorGeometry`.
 * Unités : mètres. X = Est, Z = Sud.
 */
const EditorGeometry = (() => {
  const round = (v, s = 0.01) => Math.round(Math.round(v / s) * s * 1000) / 1000;
  const r2 = v => Math.round(v * 100) / 100;
  const wallLen = w => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
  const slugify = s => (s || 'projet').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'projet';

  /** Projection d'un point sur un mur : position t (0–1), abscisse `at` (m), distance et point projeté. */
  function projectOnWall(w, pt) {
    const ax = w.from[0], az = w.from[1];
    const dx = w.to[0] - ax, dz = w.to[1] - az;
    const L2 = dx * dx + dz * dz || 1;
    let t = ((pt.x - ax) * dx + (pt.z - az) * dz) / L2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t, pz = az + dz * t;
    return { t, at: t * Math.sqrt(L2), dist: Math.hypot(pt.x - px, pt.z - pz), x: px, z: pz };
  }

  /** Mur le plus proche d'un point, à moins de maxDist : { w, pr } ou null. */
  function nearestWall(walls, pt, maxDist) {
    let best = null;
    for (const w of walls) {
      const pr = projectOnWall(w, pt);
      if (pr.dist <= maxDist && (!best || pr.dist < best.pr.dist)) best = { w, pr };
    }
    return best;
  }

  function polyBounds(poly) {
    const xs = poly.map(p => p[0]), zs = poly.map(p => p[1]);
    return { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...zs), zMax: Math.max(...zs) };
  }

  /**
   * Aimantation d'un point : extrémités de murs (tolérance en mètres), sinon grille de 5 cm,
   * alignement sur les extrémités existantes (guides) et murs orthogonaux depuis `from`.
   * Renvoie { point: { x, z }, guides }.
   */
  function snapPoint(pt, from, { walls = [], tolerance = 0.1, free = false, diagonal = false } = {}) {
    let x = pt.x, z = pt.z;
    const guides = [];
    if (free) return { point: { x: r2(x), z: r2(z) }, guides };
    let snapped = false;
    for (const w of walls) {
      for (const e of [w.from, w.to]) {
        if (Math.hypot(e[0] - x, e[1] - z) < tolerance) { x = e[0]; z = e[1]; snapped = true; break; }
      }
      if (snapped) break;
    }
    if (!snapped) {
      x = round(x, 0.05);
      z = round(z, 0.05);
      // Alignement sur les extrémités existantes (même X ou même Z)
      for (const w of walls) for (const e of [w.from, w.to]) {
        if (Math.abs(e[0] - pt.x) < tolerance) { x = e[0]; guides.push({ axis: 'x', v: e[0], from: e[1], to: pt.z }); }
        if (Math.abs(e[1] - pt.z) < tolerance) { z = e[1]; guides.push({ axis: 'z', v: e[1], from: e[0], to: pt.x }); }
      }
      // Murs orthogonaux par défaut
      if (from && !diagonal) { if (Math.abs(x - from.x) > Math.abs(z - from.z)) z = from.z; else x = from.x; }
    }
    return { point: { x: r2(x), z: r2(z) }, guides };
  }

  return { round, r2, wallLen, slugify, projectOnWall, nearestWall, polyBounds, snapPoint };
})();

if (typeof window !== 'undefined') window.EditorGeometry = EditorGeometry;
if (typeof module !== 'undefined') module.exports = EditorGeometry;
