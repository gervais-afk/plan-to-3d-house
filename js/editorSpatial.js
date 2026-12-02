/**
 * GÉOMÉTRIE DE SÉLECTION ET DE DÉTECTION de l'éditeur, sans état :
 * - hitTest : élément sous le pointeur, par priorité (ouverture, poteau, meuble — orientation
 *   comprise —, mur, trémie, auvent, pièce) ;
 * - endpointAt : extrémité de mur sous le pointeur ;
 * - simplifyPoly : retire les sommets doublons et alignés ;
 * - detectRoomAt : contour de l'espace fermé qui contient un point (murs rastérisés à 5 cm,
 *   remplissage, contour, recalage sur les axes des murs) ; null si l'espace est ouvert.
 *
 * Extrait de js/editor.js ; testé seul (tests/editor-spatial.test.cjs) et dans l'éditeur
 * (tests/editor-create.test.cjs).
 */
const EditorSpatial = (() => {
  const G = typeof EditorGeometry !== 'undefined' ? EditorGeometry : require('./editorGeometry.js');
  // polygonArea et roomContains : js/houseDataCore.js, chargé avant (globals du navigateur).
  const core = () => ({ polygonArea: globalThis.polygonArea, roomContains: globalThis.roomContains });
  const { projectOnWall, wallLen, r2 } = G;
  const polygonAreaOf = poly => core().polygonArea(poly);
  const roomContainsOf = (room, x, z) => core().roomContains(room, x, z);

    function hitTest(project, pt, tol) {
      // Ouvertures
      for (const w of project.walls) {
        const pr = projectOnWall(w, pt);
        if (pr.dist > w.thick / 2 + tol) continue;
        for (const op of w.openings) if (Math.abs(pr.at - op.at) <= op.w / 2) return { kind: 'opening', obj: op, wall: w };
      }
      for (const c of project.columns) if (Math.abs(pt.x - c.x) <= c.base / 2 && Math.abs(pt.z - c.z) <= c.base / 2) return { kind: 'column', obj: c };
      for (let i = project.furniture.length - 1; i >= 0; i--) {
        const f = project.furniture[i];
        const dx = pt.x - f.x, dz = pt.z - f.z, r = f.rotY || 0;
        const lx = dx * Math.cos(r) - dz * Math.sin(r);
        const lz = dx * Math.sin(r) + dz * Math.cos(r);
        if (Math.abs(lx) <= f.w / 2 && Math.abs(lz) <= f.d / 2) return { kind: 'furniture', obj: f };
      }
      for (const w of project.walls) {
        const pr = projectOnWall(w, pt);
        if (pr.dist <= w.thick / 2 + tol) return { kind: 'wall', obj: w };
      }
      for (const s of project.stairwells || []) if (pt.x >= s.xMin && pt.x <= s.xMax && pt.z >= s.zMin && pt.z <= s.zMax) return { kind: 'stairwell', obj: s };
      for (const c of project.canopies) if (pt.x >= c.xMin && pt.x <= c.xMax && pt.z >= c.zMin && pt.z <= c.zMax) return { kind: 'canopy', obj: c };
      for (let i = project.rooms.length - 1; i >= 0; i--) {
        const r = project.rooms[i];
        if (roomContainsOf(r, pt.x, pt.z)) return { kind: 'room', obj: r };
      }
      return null;
    }

    function endpointAt(walls, pt, tol) {
      for (const w of walls) for (const key of ['from', 'to']) {
        const e = w[key];
        if (Math.hypot(e[0] - pt.x, e[1] - pt.z) < tol) return { x: e[0], z: e[1] };
      }
      return null;
    }

    function simplifyPoly(pts) {
      let out = pts.filter((p, i) => { const q = pts[(i + 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
      let changed = true;
      while (changed && out.length > 3) {
        changed = false;
        for (let i = 0; i < out.length; i++) {
          const a = out[(i - 1 + out.length) % out.length], b = out[i], c = out[(i + 1) % out.length];
          const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
          if (Math.abs(cross) < 1e-6) { out.splice(i, 1); changed = true; break; }
        }
      }
      return out;
    }

    // Détection d'un espace fermé : murs rastérisés (portes comprises), remplissage, contour, recalage sur les axes des murs
    function detectRoomAt(walls, pt) {
      if (!walls.length) return null;
      const res = 0.05;
      let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
      walls.forEach(w => [w.from, w.to].forEach(e => { xMin = Math.min(xMin, e[0]); xMax = Math.max(xMax, e[0]); zMin = Math.min(zMin, e[1]); zMax = Math.max(zMax, e[1]); }));
      xMin -= 0.6; zMin -= 0.6; xMax += 0.6; zMax += 0.6;
      if (pt.x < xMin || pt.x > xMax || pt.z < zMin || pt.z > zMax) return null;
      const nx = Math.ceil((xMax - xMin) / res), nz = Math.ceil((zMax - zMin) / res);
      const blocked = new Uint8Array(nx * nz);
      const mark = (x, z) => { const i = Math.floor((x - xMin) / res), j = Math.floor((z - zMin) / res); if (i >= 0 && j >= 0 && i < nx && j < nz) blocked[j * nx + i] = 1; };
      walls.forEach(w => {
        const L = wallLen(w) || 1, dx = (w.to[0] - w.from[0]) / L, dz = (w.to[1] - w.from[1]) / L;
        const half = Math.max(w.thick / 2, 0.06);
        for (let t = -w.thick / 2; t <= L + w.thick / 2; t += res / 2)
          for (let o = -half; o <= half; o += res / 2) mark(w.from[0] + dx * t - dz * o, w.from[1] + dz * t + dx * o);
      });
      const si = Math.floor((pt.x - xMin) / res), sj = Math.floor((pt.z - zMin) / res);
      if (blocked[sj * nx + si]) return null;
      const filled = new Uint8Array(nx * nz);
      const stack = [sj * nx + si];
      filled[stack[0]] = 1;
      while (stack.length) {
        const c = stack.pop();
        const i = c % nx, j = (c - i) / nx;
        if (i === 0 || j === 0 || i === nx - 1 || j === nz - 1) return null; // fuite vers l'extérieur : espace non fermé
        for (const nb of [c - 1, c + 1, c - nx, c + nx]) if (!blocked[nb] && !filled[nb]) { filled[nb] = 1; stack.push(nb); }
      }
      // Arêtes de contour orientées (sens horaire autour de chaque cellule remplie)
      const key = (i, j) => i + ',' + j;
      const out = new Map();
      const addEdge = (a, b) => { const k = key(a[0], a[1]); if (!out.has(k)) out.set(k, []); out.get(k).push(b); };
      for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
        if (!filled[j * nx + i]) continue;
        if (!filled[(j - 1) * nx + i]) addEdge([i, j], [i + 1, j]);
        if (!filled[j * nx + i + 1]) addEdge([i + 1, j], [i + 1, j + 1]);
        if (!filled[(j + 1) * nx + i]) addEdge([i + 1, j + 1], [i, j + 1]);
        if (!filled[j * nx + i - 1]) addEdge([i, j + 1], [i, j]);
      }
      let best = null;
      while (out.size) {
        const [k0, list0] = out.entries().next().value;
        const start = k0.split(',').map(Number);
        const loop = [start];
        let cur = list0.pop();
        if (!list0.length) out.delete(k0);
        let guard = 0;
        while (key(cur[0], cur[1]) !== k0 && guard++ < 200000) {
          loop.push(cur);
          const k = key(cur[0], cur[1]);
          const l = out.get(k);
          if (!l) break;
          const nxt = l.pop();
          if (!l.length) out.delete(k);
          cur = nxt;
        }
        const poly = loop.map(([i, j]) => [xMin + i * res, zMin + j * res]);
        const a = polygonAreaOf(poly);
        if (!best || a > best.a) best = { poly, a };
      }
      if (!best) return null;
      // Recalage des sommets sur les axes des murs voisins (le remplissage s'arrête aux faces des murs)
      const vx = [], hz = [];
      walls.forEach(w => {
        if (Math.abs(w.from[0] - w.to[0]) < 1e-6) vx.push({ v: w.from[0], t: w.thick });
        if (Math.abs(w.from[1] - w.to[1]) < 1e-6) hz.push({ v: w.from[1], t: w.thick });
      });
      const snapAxis = (v, list) => {
        let bestV = v, bd = Infinity;
        list.forEach(c => { const d = Math.abs(c.v - v); if (d <= c.t / 2 + res * 1.5 && d < bd) { bd = d; bestV = c.v; } });
        return bestV;
      };
      return simplifyPoly(simplifyPoly(best.poly).map(p => [r2(snapAxis(p[0], vx)), r2(snapAxis(p[1], hz))]));
    }

  return { hitTest, endpointAt, simplifyPoly, detectRoomAt };
})();

if (typeof window !== 'undefined') window.EditorSpatial = EditorSpatial;
if (typeof module !== 'undefined') module.exports = EditorSpatial;
