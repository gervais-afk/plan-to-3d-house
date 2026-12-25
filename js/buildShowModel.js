/**
 * MAQUETTE DE CHANTIER : la maison du projet, montée étape par étape (mode « Présenter au client »).
 *
 * Même géométrie que la visite (PlanGeometry, FacadeElements, LevelHeights) : rien n'est inventé, hors
 * arbres et socle, simple décor. `build(THREE, project)` rend un groupe et `apply(t)`, qui place chaque
 * élément pour un instant t : 0 = terrain nu, 1 = fondations finies, 2 = murs, 3 = toit, 4 = portes et
 * fenêtres, 5 = finitions, 6 = maison livrée, au soir.
 */
const BuildShowModel = (() => {
  const GROUND = -0.3, SLAB = 0.16, COURSE = 0.2;
  const STAGE = { foundations: 0, walls: 1, roof: 2, openings: 3, finishes: 4, evening: 5 };
  const FLOORS = { parquet: 0xb98a5a, tiles: 0xd9dcd8, stone: 0xb9ae9b, concrete: 0xa9aaa3 };
  const PITCHED = ['hip', 'gable', 'roof'];

  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const ease = k => 1 - (1 - k) ** 3;
  const levelOf = item => Math.max(0, Math.floor(Number(item?.level) || 0));
  const finite = (v, fallback) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback);

  /** Avancement (0 à 1) d'un élément à l'instant t : `from` et `to` sont des parts de son étape. */
  const progress = (part, t) => clamp((t - part.stage - part.from) / Math.max(1e-6, part.to - part.from));

  /** Murs exploitables, ouvertures complètes, bornées et triées, comme PlanGeometry.wallSolids les attend. */
  function cleanWalls(project) {
    return (project.walls || []).filter(w => Array.isArray(w?.from) && Array.isArray(w?.to)
      && [...w.from, ...w.to].every(Number.isFinite) && Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) > 0.05).map(w => {
      const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]), H = LevelHeights.wallHeight(project.config, w.level);
      const openings = (w.openings || []).map(op => {
        const glazed = op.type === 'window' || op.type === 'bay';
        const width = clamp(finite(op.w, 0.9), 0.1, L), sill = clamp(finite(op.sill, 0), 0, H - 0.1);
        return { ...op, w: width, at: clamp(finite(op.at, L / 2), width / 2, L - width / 2), sill,
          h: clamp(finite(op.h, glazed ? 1.25 : 2.1), 0.1, H - sill) };
      }).sort((a, b) => a.at - b.at);
      return { ...w, thick: finite(w.thick, 0) > 0 ? Number(w.thick) : w.type === 'ext' ? 0.25 : 0.15, openings };
    });
  }

  /** Pans d'une toiture en pente : polygones [x, y, z] en coordonnées du projet. */
  function roofFaces(cn, y) {
    if (Array.isArray(cn.faces) && Array.isArray(cn.vertices)) {
      return cn.faces.map(face => face.map(i => cn.vertices[i]).filter(Boolean).map(([vx, vy, vz]) => [vx, y + vy, vz])).filter(f => f.length >= 3);
    }
    const w = cn.xMax - cn.xMin, d = cn.zMax - cn.zMin, cx = (cn.xMin + cn.xMax) / 2, cz = (cn.zMin + cn.zMax) / 2;
    const top = y + (cn.rise || Math.tan(27 * Math.PI / 180) * Math.min(w, d) / 2);
    const a = [cn.xMin, y, cn.zMin], b = [cn.xMax, y, cn.zMin], c = [cn.xMax, y, cn.zMax], e = [cn.xMin, y, cn.zMax];
    if (w > d) {
      const p = [cx - (w - d) / 2, top, cz], q = [cx + (w - d) / 2, top, cz];
      return [[a, p, q, b], [e, c, q, p], [a, e, p], [b, q, c]];
    }
    const n = [cx, top, cz - (d - w) / 2], s = [cx, top, cz + (d - w) / 2];
    return [[a, n, b], [b, n, s, c], [c, s, e], [e, s, n, a]];
  }

  /** Pièces de charpente d'un pan : ses arêtes, puis des chevrons dans le sens de la pente. */
  function timbers(faces, gap = 0.75) {
    const out = [], seen = new Set();
    const key = p => p.map(v => Math.round(v * 100)).join(',');
    const add = (p, q, main) => {
      if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.15) return;
      const id = [key(p), key(q)].sort().join('|');
      if (!seen.has(id)) { seen.add(id); out.push({ from: p, to: q, main }); }
    };
    faces.forEach(face => {
      face.forEach((p, i) => add(p, face[(i + 1) % face.length], true));
      const [a, b] = face, c = face.find(p => Math.hypot(
        (b[1] - a[1]) * (p[2] - a[2]) - (b[2] - a[2]) * (p[1] - a[1]),
        (b[2] - a[2]) * (p[0] - a[0]) - (b[0] - a[0]) * (p[2] - a[2]),
        (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) > 1e-4);
      if (!c) return;
      const u = b.map((v, i) => v - a[i]), v = c.map((w, i) => w - a[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const flat = Math.hypot(n[0], n[2]);
      if (flat < 1e-6 || Math.abs(n[1]) < 1e-6 || flat / Math.abs(n[1]) < 0.05) return; // pan plat ou vertical
      const e = [-n[2] / flat, n[0] / flat]; // le long de l'égout
      const along = face.map(p => p[0] * e[0] + p[2] * e[1]), lo = Math.min(...along), hi = Math.max(...along);
      for (let s = lo + gap / 2; s < hi; s += gap) {
        const hits = [];
        face.forEach((p, i) => {
          const q = face[(i + 1) % face.length], sp = along[i], sq = along[(i + 1) % face.length];
          if ((sp - s) * (sq - s) >= 0) return;
          const k = (s - sp) / (sq - sp);
          hits.push(p.map((v0, j) => v0 + (q[j] - v0) * k));
        });
        hits.sort((p, q) => p[1] - q[1]);
        if (hits.length >= 2) add(hits[0], hits[hits.length - 1], false);
      }
    });
    return out;
  }

  /** Emprise de la maison et hauteur de son point le plus haut. */
  function extent(project) {
    const box = { xMin: Infinity, xMax: -Infinity, zMin: Infinity, zMax: -Infinity };
    const add = (x, z) => { if (Number.isFinite(x) && Number.isFinite(z)) { box.xMin = Math.min(box.xMin, x); box.xMax = Math.max(box.xMax, x); box.zMin = Math.min(box.zMin, z); box.zMax = Math.max(box.zMax, z); } };
    (project.walls || []).forEach(w => { if (w?.from && w?.to) { add(...w.from); add(...w.to); } });
    (project.rooms || []).forEach(r => { if (r?.poly || r?.bounds) PlanGeometry.roomPolygon(r).forEach(p => add(p[0], p[1])); });
    if (!Number.isFinite(box.xMin)) Object.assign(box, { xMin: -4, xMax: 4, zMin: -4, zMax: 4 });
    const top = Math.max(...LevelHeights.usedLevels(project));
    return { ...box, top, eaves: LevelHeights.floorElevation(project.config, top) + LevelHeights.wallHeight(project.config, top) };
  }

  /** Arbres du projet, sinon quatre arbres de décor autour de la maison. */
  function treesOf(project, box) {
    const drawn = (project.exterior?.trees || []).filter(t => Array.isArray(t) && t.slice(0, 2).every(Number.isFinite));
    if (drawn.length) return drawn.slice(0, 12).map(([x, z, s]) => [x, z, finite(s, 1)]);
    return [[box.xMin - 3.4, box.zMin + 1, 1.25], [box.xMax + 3.2, box.zMin - 1.5, 1.4], [box.xMin - 3.8, box.zMax - 1, 1], [box.xMax + 3.6, box.zMax - 2.5, 1.1]];
  }

  function build(T, project) {
    const root = new T.Group(), parts = [], shared = { uFinish: { value: 0 }, uTop: { value: 1 } };
    const box = extent(project), config = project.config, walls = cleanWalls(project), pieces = PlanGeometry.wallPieces(walls);
    const levels = LevelHeights.usedLevels(project), centre = [(box.xMin + box.xMax) / 2, (box.zMin + box.zMax) / 2];
    const span = Math.max(1, box.xMax - box.xMin + box.zMax - box.zMin);
    /** Le chantier avance d'un angle à l'autre : 0 au premier mur, 1 au dernier. */
    const sweep = (x, z) => clamp((x - box.xMin + box.zMax - z) / span);
    shared.uTop.value = box.eaves + 3;

    // ---------- Matériaux ----------
    /** Parpaing ou béton brut, recouvert de bas en haut par l'enduit et la peinture (uFinish). */
    const masonry = (paint, blocks) => {
      const material = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, side: T.DoubleSide });
      const uPaint = { value: new T.Color(paint).convertSRGBToLinear() }, uBlocks = { value: blocks ? 1 : 0 };
      material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, shared, { uPaint, uBlocks });
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBuildPos;\nvarying vec3 vBuildNormal;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvBuildPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvBuildNormal = mat3(modelMatrix) * objectNormal;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec3 uPaint;\nuniform float uBlocks;\nuniform float uFinish;\nuniform float uTop;\nvarying vec3 vBuildPos;\nvarying vec3 vBuildNormal;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            vec3 bn = normalize(vBuildNormal);
            float along = abs(bn.x) > abs(bn.z) ? vBuildPos.z : vBuildPos.x;
            float row = floor(vBuildPos.y / ${COURSE.toFixed(2)});
            vec2 cell = vec2(along / 0.4 + mod(row, 2.0) * 0.5, vBuildPos.y / ${COURSE.toFixed(2)});
            vec2 edge = min(fract(cell), 1.0 - fract(cell)) * vec2(0.4, ${COURSE.toFixed(2)});
            float soft = max(0.004, fwidth(vBuildPos.y) + fwidth(along));
            float joint = 1.0 - smoothstep(0.004, 0.006 + soft, min(edge.x, edge.y));
            float tone = fract(sin(dot(floor(cell), vec2(12.9898, 78.233))) * 43758.5453);
            vec3 raw = vec3(0.23, 0.225, 0.205) * (0.9 + 0.2 * tone * uBlocks);
            raw = mix(raw, vec3(0.42, 0.41, 0.38), joint * uBlocks * step(abs(bn.y), 0.5) * 0.75);
            float front = mix(-0.6, uTop + 0.4, uFinish);
            float coat = 1.0 - smoothstep(front - 0.35, front, vBuildPos.y);
            diffuseColor.rgb = mix(raw, uPaint, coat);`);
      };
      material.customProgramCacheKey = () => 'build-show-masonry';
      material.extensions = { derivatives: true };
      return material;
    };
    const wallColor = (project.facade || []).find(f => f?.kind === 'arch' && f.color)?.color || '#f4efe4';
    const concrete = new T.MeshStandardMaterial({ color: 0x8f8d85, roughness: 0.92 });
    const wallMat = masonry(wallColor, true), innerMat = masonry('#ece6da', true), smoothMat = masonry(wallColor, false);
    const timberMat = new T.MeshStandardMaterial({ color: 0xa9743f, roughness: 0.75 });
    const frameMat = new T.MeshStandardMaterial({ color: 0x2c3330, roughness: 0.42, metalness: 0.35 });
    const glassMat = new T.MeshStandardMaterial({ color: 0x55707a, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.62, emissive: 0xffb45e, emissiveIntensity: 0 });
    const doorMat = new T.MeshStandardMaterial({ color: 0x7a4f2e, roughness: 0.5 });

    // ---------- Outils ----------
    const mesh = (geometry, material, { cast = true, receive = true } = {}) => {
      const m = new T.Mesh(geometry, material);
      m.castShadow = cast; m.receiveShadow = receive;
      root.add(m);
      return m;
    };
    const part = (object, stage, from, to, move) => { parts.push({ object, stage, from, to, move, last: -1 }); return object; };
    /** Monte depuis sa base ; par rangs de parpaings si `courses`. */
    const grow = (height, courses = false) => (object, k) => {
      const shown = height * k, rank = Math.floor(shown / COURSE);
      const h = courses && k < 1 ? Math.min(height, (rank + clamp((shown / COURSE - rank) * 2.5)) * COURSE) : shown;
      object.visible = h > 0.001;
      object.scale.y = Math.max(0.001, h / height);
    };
    /** Descend à sa place, comme posé à la grue. */
    const drop = (y, lift) => (object, k) => { object.visible = k > 0; object.position.y = y + lift * (1 - ease(k)); };
    const pop = (object, k) => { object.visible = k > 0; object.scale.setScalar(Math.max(0.001, ease(k))); };
    const prism = (outer, holes, height) => {
      const points = loop => loop.map(([x, z]) => new T.Vector2(x, -z)), shape = new T.Shape(points(outer));
      holes.forEach(hole => shape.holes.push(new T.Path(points(hole))));
      const geometry = new T.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 });
      geometry.rotateX(-Math.PI / 2);
      return geometry;
    };
    const footprints = (test) => walls.flatMap((w, i) => test(w) ? PlanGeometry.wallSpans(pieces[i]).map(s => PlanGeometry.spanFootprint(w, s)) : []);

    // ---------- 1. Implantation et fondations ----------
    const chalk = [];
    walls.filter(w => levelOf(w) === 0).forEach(w => chalk.push(w.from[0], GROUND + 0.02, w.from[1], w.to[0], GROUND + 0.02, w.to[1]));
    if (chalk.length) {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(chalk, 3));
      const lines = new T.LineSegments(geometry, new T.LineBasicMaterial({ color: 0xf6dfae }));
      root.add(lines);
      part(lines, STAGE.foundations, 0, 0.35, (object, k) => { object.visible = k > 0; geometry.setDrawRange(0, Math.ceil(k * chalk.length / 6) * 2); });
    }
    footprints(w => levelOf(w) === 0).forEach(loop => {
      const m = mesh(prism(loop, [], -GROUND - SLAB), concrete), at = sweep(...loop[0]) * 0.25;
      m.position.y = GROUND;
      part(m, STAGE.foundations, 0.3 + at, 0.5 + at, grow(-GROUND - SLAB));
    });
    const ground = (project.rooms || []).filter(r => levelOf(r) === 0 && (r.poly || r.bounds)).map(PlanGeometry.roomPolygon);
    PlanGeometry.region([...ground, ...footprints(w => levelOf(w) === 0)]).forEach(({ outer, holes }) => {
      // Dallage coulé jusqu'au terrain : pas de vide sous les terrasses, qui n'ont pas de mur de fondation
      const m = mesh(prism(outer, holes, -GROUND), concrete);
      m.position.y = GROUND;
      part(m, STAGE.foundations, 0.68, 1, grow(-GROUND));
    });

    // ---------- 2. Murs, poteaux et dalles, niveau après niveau ----------
    const share = 1 / levels.length;
    const phaseOf = level => Math.max(0, levels.indexOf(level)) * share;
    walls.forEach((w, i) => {
      const level = levelOf(w), y0 = LevelHeights.floorElevation(config, level), H = LevelHeights.wallHeight(config, level);
      const start = phaseOf(level) + share * (level ? 0.22 : 0.02);
      const run = share * (level ? 0.5 : 0.68), delay = share * 0.26 * sweep((w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2);
      PlanGeometry.wallSolids(w, pieces[i], H).forEach(solid => {
        const m = mesh(prism(PlanGeometry.spanFootprint(w, solid.span), [], solid.height), w.type === 'ext' ? wallMat : innerMat);
        m.position.y = y0 + solid.y;
        // Une allège commence avec le mur, un linteau quand le mur atteint sa hauteur
        part(m, STAGE.walls, start + delay + run * solid.y / H, start + delay + run * (solid.y + solid.height) / H, grow(solid.height, true));
      });
    });
    (project.columns || []).filter(c => [c?.x, c?.z].every(Number.isFinite)).forEach(c => {
      const level = levelOf(c), y0 = LevelHeights.floorElevation(config, level), H = LevelHeights.wallHeight(config, level), start = phaseOf(level) + share * (level ? 0.22 : 0.05);
      PlanGeometry.columnParts({ ...c, size: finite(c.size, 0.3) }).forEach(r => {
        const geometry = new T.BoxGeometry(r.w, H, r.d);
        geometry.translate(0, H / 2, 0);
        const m = mesh(geometry, smoothMat);
        m.position.set(r.x, y0, r.z);
        part(m, STAGE.walls, start, start + share * 0.6, grow(H));
      });
    });
    levels.filter(level => level > 0).forEach(level => {
      const y = LevelHeights.floorElevation(config, level) - 0.18, at = phaseOf(level);
      const shell = PlanGeometry.slabParts({ ...project, walls }, level, pieces);
      shell.forEach(({ outer, holes }) => {
        const m = mesh(prism(outer, holes, 0.18), concrete);
        part(m, STAGE.walls, at, at + share * 0.2, drop(y, 2.4));
      });
    });

    // ---------- Façade : arcs et poteaux avec les murs, pignons avec le toit, garde-corps avec les menuiseries ----------
    const facade = typeof FacadeElements === 'undefined' ? [] : FacadeElements.valid(project);
    facade.forEach(e => {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(FacadeElements.triangles(e), 3));
      geometry.computeBoundingBox();
      const foot = geometry.boundingBox.min.y, height = Math.max(0.05, geometry.boundingBox.max.y - foot);
      geometry.translate(0, -foot, 0);
      geometry.computeVertexNormals();
      const metal = ['garde-corps', 'oculus'].includes(e.role);
      const m = mesh(geometry, metal ? new T.MeshStandardMaterial({ color: e.color || '#7f9aa0', roughness: 0.4, metalness: 0.4, side: T.DoubleSide })
        : e.color && e.color !== wallColor ? masonry(e.color, false) : smoothMat);
      m.position.y = foot;
      if (metal) return part(m, STAGE.openings, 0.55, 0.95, (object, k) => { object.visible = k > 0; object.scale.y = Math.max(0.001, ease(k)); });
      if (foot > box.eaves - 0.05) return part(m, STAGE.roof, 0.02, 0.3, grow(height));
      const total = Math.max(1, box.eaves), start = clamp(foot / total, 0, 0.85);
      return part(m, STAGE.walls, start, clamp((foot + height) / total, start + 0.1, 1), grow(height));
    });

    // ---------- 3. Toit ----------
    const roofs = (project.canopies || []).filter(c => [c?.xMin, c?.xMax, c?.zMin, c?.zMax].every(Number.isFinite));
    const canopyY = c => LevelHeights.floorElevation(config, levelOf(c)) + finite(c.y, 0);
    const box3 = (w, h, d, x, y, z, material) => { const m = mesh(new T.BoxGeometry(w, h, d), material); m.position.set(x, y, z); return m; };
    const pitched = roofs.filter(c => PITCHED.includes(c.type));
    pitched.forEach(c => {
      const faces = roofFaces(c, canopyY(c));
      timbers(faces).forEach(beam => {
        const from = new T.Vector3(...beam.from), to = new T.Vector3(...beam.to), size = beam.main ? 0.14 : 0.08;
        const m = mesh(new T.BoxGeometry(size, size, from.distanceTo(to)), timberMat);
        m.position.copy(from).add(to).multiplyScalar(0.5);
        m.position.y -= size / 2 + 0.03;
        m.lookAt(to.x, to.y - size / 2 - 0.03, to.z);
        const at = beam.main ? 0.12 : 0.24 + 0.16 * sweep(m.position.x, m.position.z);
        part(m, STAGE.roof, at, at + 0.2, drop(m.position.y, 3));
      });
      const flat = [];
      faces.forEach(face => { for (let i = 1; i < face.length - 1; i++) flat.push(...face[0], ...face[i], ...face[i + 1]); });
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(flat, 3));
      geometry.computeVertexNormals();
      const ys = faces.flat().map(p => p[1]), low = Math.min(...ys), high = Math.max(...ys), uLaid = { value: low };
      const tiles = new T.MeshStandardMaterial({ color: c.color || '#8a4b34', roughness: 0.62, side: T.DoubleSide });
      // Couverture posée de l'égout au faîtage, avec le relief des rangs
      tiles.onBeforeCompile = shader => {
        shader.uniforms.uLaid = uLaid;
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vTileY;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvTileY = (modelMatrix * vec4(transformed, 1.0)).y;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vTileY;\nuniform float uLaid;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            if (vTileY > uLaid) discard;
            float rank = fract(vTileY / 0.13), blur = clamp(fwidth(vTileY) / 0.13, 0.0, 1.0);
            diffuseColor.rgb *= mix(0.72 + 0.4 * smoothstep(0.0, 0.35, rank), 1.0, blur);`);
      };
      tiles.customProgramCacheKey = () => 'build-show-tiles';
      tiles.extensions = { derivatives: true };
      const cover = mesh(geometry, tiles);
      part(cover, STAGE.roof, 0.55, 1, (object, k) => { object.visible = k > 0; object.castShadow = k > 0.7; uLaid.value = low + (high - low) * k + 0.001; });
    });
    if (!pitched.some(c => levelOf(c) === box.top)) {
      // Aucun toit en pente dessiné sur le dernier niveau : dalle de couverture sur les pièces fermées
      const upper = PlanGeometry.slabParts({ ...project, walls, stairwells: [] }, box.top + 1, pieces).flatMap(p => [p.outer]);
      PlanGeometry.region(upper.length ? [...upper, ...footprints(w => levelOf(w) === box.top && w.type === 'ext')] : []).forEach(({ outer, holes }) => {
        part(mesh(prism(outer, holes, 0.2), smoothMat), STAGE.roof, 0.1, 0.75, drop(box.eaves, 3.2));
      });
    }
    roofs.filter(c => !PITCHED.includes(c.type)).forEach(c => {
      const w = c.xMax - c.xMin, d = c.zMax - c.zMin, cx = (c.xMin + c.xMax) / 2, cz = (c.zMin + c.zMax) / 2, y = canopyY(c);
      if (c.type === 'slab') {
        const thick = finite(c.thick, 0.18);
        const m = mesh(Array.isArray(c.poly) && c.poly.length >= 3 ? prism(c.poly, [], thick) : new T.BoxGeometry(w, thick, d).translate(cx, thick / 2, cz), smoothMat);
        part(m, STAGE.roof, 0.45, 0.95, drop(y, 2.6));
        return;
      }
      const wood = new T.MeshStandardMaterial({ color: c.color || '#5a4a3a', roughness: 0.72 }), gap = Math.max(0.12, finite(c.gap, 0.3));
      const beams = [box3(w, 0.12, 0.1, cx, y, c.zMin + 0.05, wood), box3(w, 0.12, 0.1, cx, y, c.zMax - 0.05, wood)];
      for (let x = c.xMin + 0.15; x < c.xMax - 0.1; x += gap) beams.push(box3(finite(c.slat, 0.06), 0.14, d, x, y + 0.13, cz, wood));
      beams.forEach((m, i) => { const at = 0.5 + 0.3 * i / beams.length; part(m, STAGE.roof, at, at + 0.2, drop(m.position.y, 2)); });
    });

    // ---------- 4. Portes et fenêtres ----------
    walls.forEach(w => {
      const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1], L = Math.hypot(dx, dz), y0 = LevelHeights.floorElevation(config, levelOf(w));
      w.openings.forEach(op => {
        const glazed = op.type === 'window' || op.type === 'bay';
        if (!glazed && op.type !== 'door') return; // simple passage
        const group = new T.Group(), x = w.from[0] + dx / L * op.at, z = w.from[1] + dz / L * op.at;
        group.position.set(x, y0 + op.sill + op.h / 2, z);
        group.rotation.y = -Math.atan2(dz, dx);
        const add = (W, H, D, px, py, material, cast = true) => {
          const m = new T.Mesh(new T.BoxGeometry(W, H, D), material);
          m.position.set(px, py, 0); m.castShadow = cast; m.receiveShadow = true; group.add(m);
        };
        const f = 0.055, depth = Math.min(0.1, w.thick * 0.6);
        add(op.w, f, depth, 0, op.h / 2 - f / 2, frameMat);
        for (const side of [-1, 1]) add(f, op.h, depth, side * (op.w - f) / 2, 0, frameMat);
        if (glazed) {
          add(op.w, f, depth, 0, -op.h / 2 + f / 2, frameMat);
          const leaves = Math.max(1, Math.round(op.w / 0.8));
          for (let i = 1; i < leaves; i++) add(f * 0.8, op.h, depth * 0.8, -op.w / 2 + op.w * i / leaves, 0, frameMat);
          add(op.w - f, op.h - f, 0.02, 0, 0, glassMat, false);
        } else {
          const n = op.fold ? 6 : Number(op.leaves) === 2 ? 2 : 1, W = (op.w - f * 2) / n;
          for (let i = 0; i < n; i++) add(W - (n > 1 ? 0.01 : 0), op.h - f, 0.05, (i - (n - 1) / 2) * W, -f / 2, doorMat);
        }
        root.add(group);
        const at = 0.02 + 0.72 * (levels.indexOf(levelOf(w)) + sweep(x, z)) / levels.length;
        part(group, STAGE.openings, at, at + 0.2, pop);
      });
    });

    // ---------- 5. Finitions : enduit et peinture (uFinish), puis sols ----------
    (project.rooms || []).filter(r => r.poly || r.bounds).forEach(r => {
      const level = levelOf(r), cut = PlanGeometry.region([PlanGeometry.roomPolygon(r)], PlanGeometry.wellsAt(project.stairwells, level));
      cut.forEach(({ outer, holes }) => {
        const m = mesh(prism(outer, holes, 0.015), new T.MeshStandardMaterial({ color: FLOORS[r.floorType] || FLOORS.tiles, roughness: 0.6 }), { cast: false });
        m.position.y = LevelHeights.floorElevation(config, level);
        part(m, STAGE.finishes, 0.6, 0.9, (object, k) => { object.visible = k > 0; object.material.transparent = k < 1; object.material.opacity = k; });
      });
    });

    // ---------- Décor : socle et arbres, présents du début à la fin ----------
    const radius = Math.max(9, Math.hypot(box.xMax - box.xMin, box.zMax - box.zMin) / 2 + 5);
    const plate = mesh(new T.CylinderGeometry(radius, radius, 0.3, 96), new T.MeshStandardMaterial({ color: 0x7c7a63, roughness: 0.97 }), { cast: false });
    plate.position.set(centre[0], GROUND - 0.15, centre[1]);
    const leaf = new T.MeshStandardMaterial({ color: 0x5f7a52, roughness: 0.95, flatShading: true }), trunk = new T.MeshStandardMaterial({ color: 0x5d4a38, roughness: 0.9 });
    treesOf(project, box).forEach(([x, z, s], i) => {
      if (Math.hypot(x - centre[0], z - centre[1]) > radius - 0.8) {
        const k = (radius - 1.4) / Math.hypot(x - centre[0], z - centre[1]);
        x = centre[0] + (x - centre[0]) * k; z = centre[1] + (z - centre[1]) * k;
      }
      const stem = mesh(new T.CylinderGeometry(0.07 * s, 0.1 * s, 1.5 * s, 7), trunk);
      stem.position.set(x, GROUND + 0.75 * s, z);
      [[0, 2.1, 0, 0.95], [0.5, 1.75, 0.2, 0.65], [-0.45, 1.85, -0.25, 0.7]].forEach(([dx, y, dz, r]) => {
        const crown = mesh(new T.IcosahedronGeometry(r * s, 1), leaf);
        crown.position.set(x + dx * s, GROUND + y * s, z + dz * s); crown.rotation.y = i;
      });
    });

    // Couleurs du projet écrites en sRVB : converties une fois pour l'éclairage
    const materials = new Set();
    root.traverse(o => { if (o.material) materials.add(o.material); });
    materials.forEach(m => { m.color.convertSRGBToLinear(); m.emissive?.convertSRGBToLinear(); });

    /** Place toute la maquette à l'instant t ; vrai si une ombre a pu changer. */
    function apply(t) {
      let moved = false;
      for (const p of parts) {
        const k = progress(p, t);
        if (k === p.last) continue;
        p.last = k; p.move(p.object, k); moved = true;
      }
      shared.uFinish.value = clamp((t - STAGE.finishes) / 0.7);
      glassMat.emissiveIntensity = 1.35 * clamp((t - STAGE.evening - 0.25) / 0.5);
      glassMat.opacity = 0.62 + 0.28 * clamp((t - STAGE.evening - 0.25) / 0.5);
      return moved;
    }
    function dispose() {
      const seen = new Set();
      root.traverse(o => { if (o.geometry) seen.add(o.geometry); if (o.material) seen.add(o.material); });
      seen.forEach(item => item.dispose());
    }
    const height = Math.max(box.eaves, ...pitched.flatMap(c => roofFaces(c, canopyY(c)).flat().map(p => p[1])));
    apply(0);
    return { root, parts, apply, dispose, centre, height, radius, size: Math.hypot(box.xMax - box.xMin, height, box.zMax - box.zMin) / 2 };
  }

  return { STAGE, STAGES: 6, build, progress, cleanWalls, roofFaces, timbers, extent };
})();

if (typeof window !== 'undefined') window.BuildShowModel = BuildShowModel;
if (typeof module !== 'undefined') module.exports = BuildShowModel;
