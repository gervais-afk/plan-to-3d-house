/**
 * SÉQUENCE POUR L'IA — export image par image du parcours guidé, prêt pour un modèle « vidéo vers vidéo »
 * (Runway Aleph / Gen-4, Luma Modify, Wan VACE dans ComfyUI…).
 *
 * Pourquoi pas l'enregistrement d'écran ? Il est filmé en temps réel et peut sauter des images ; les modèles
 * vidéo, eux, traitent des clips courts (5 à 10 s). On rend donc chaque image à cadence exacte, segment par
 * segment, avec trois passes qui verrouillent la géométrie :
 *   - couleur    : le rendu de la maquette (JPEG) ;
 *   - profondeur : niveaux de gris linéaires, proche = blanc (convention ControlNet « depth ») ;
 *   - contours   : arêtes de la géométrie, blanc sur noir (convention « canny / lineart ») ;
 *   - clay       : maquette blanche mate éclairée, sans matière ni végétation colorée (référence de volumes).
 * L'IA ne doit changer que la matière et la lumière : murs, ouvertures et cadrage restent ceux du plan.
 */
const AiSequence = (() => {
  /**
   * Découpe le parcours en segments courts, en suivant les étapes (waypoints) du parcours guidé.
   * Sur la courbe du parcours, l'étape i se trouve à la progression i / (n − 1).
   * Une étape plus longue que le maximum est coupée en parts égales ; un reste trop court rejoint son voisin.
   * @param {Array} waypoints   HOUSE_DATA.tourWaypoints
   * @param {object} o          { totalSeconds, fps, maxSegmentSeconds, skipBefore }
   */
  const MODEL_FRAMES = { min: 17, max: 241 }; // bornes de num_frames du modèle (server/routes/depthVideo.js)
  function plan(waypoints, { totalSeconds = 24, fps = 24, maxSegmentSeconds = 5, skipBefore = 0 } = {}) {
    const n = Array.isArray(waypoints) ? waypoints.length : 0;
    if (n < 2) return [];
    const spans = n - 1, spanSeconds = totalSeconds / spans;
    const perSegment = Math.max(1, Math.floor(maxSegmentSeconds / spanSeconds + 1e-9));
    const groups = [];
    for (let i = 0; i < spans; i += perSegment) {
      const j = Math.min(spans, i + perSegment);
      if (j / spans <= skipBefore + 1e-9) continue; // phase « élévation des murs » écartée par défaut
      groups.push({ i, j, start: Math.max(i / spans, skipBefore), end: j / spans });
    }
    const framesOf = g => Math.round((g.end - g.start) * totalSeconds * fps);
    for (let g = 0; g < groups.length && groups.length > 1;) {
      if (framesOf(groups[g]) >= MODEL_FRAMES.min) { g++; continue; }
      const k = g + 1 < groups.length ? g : g - 1, [a, b] = groups.slice(k, k + 2);
      groups.splice(k, 2, { i: a.i, j: b.j, start: a.start, end: b.end });
      g = k;
    }
    const height = u => { const f = u * spans, a = Math.min(spans - 1, Math.floor(f)); return waypoints[a].pos[1] + (waypoints[a + 1].pos[1] - waypoints[a].pos[1]) * (f - a); };
    const segments = [];
    groups.forEach(({ i, j, start, end }) => {
      const parts = Math.max(1, Math.ceil((end - start) * totalSeconds / maxSegmentSeconds - 1e-6), Math.ceil(framesOf({ start, end }) / MODEL_FRAMES.max));
      const labels = waypoints.slice(i, j + 1).map(w => w.label).filter(Boolean);
      const name = [...new Set(labels)].slice(0, 2).join(' → ');
      for (let part = 0; part < parts; part++) {
        const from = part ? start + (end - start) * part / parts : start, to = part + 1 < parts ? start + (end - start) * (part + 1) / parts : end;
        const seconds = (to - from) * totalSeconds, index = segments.length + 1;
        const heights = [height(from), height(to), ...waypoints.filter((_, w) => w / spans > from && w / spans < to).map(w => w.pos[1])];
        segments.push({ index, start: from, end: to, seconds: Math.round(seconds * 100) / 100, frames: Math.max(2, Math.round(seconds * fps)),
          label: `${name || `Segment ${index}`}${parts > 1 ? ` (${part + 1}/${parts})` : ''}`, aerial: heights.some(y => y > 5.5) });
      }
    });
    return segments;
  }

  /** Progression de chaque image d'un segment (première et dernière incluses). */
  const frameProgress = (segment, k) => segment.start + (segment.end - segment.start) * (segment.frames === 1 ? 0 : k / (segment.frames - 1));

  /** Arêtes (Sobel) d'images en niveaux de gris : blanc sur noir, seuil adaptatif. */
  function edgesFromGray(sources, width, height) {
    const out = new Uint8ClampedArray(width * height);
    const mag = new Float32Array(width * height);
    let max = 0;
    for (const g of sources) {
      for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const gx = g[i - width + 1] + 2 * g[i + 1] + g[i + width + 1] - g[i - width - 1] - 2 * g[i - 1] - g[i + width - 1];
        const gy = g[i + width - 1] + 2 * g[i + width] + g[i + width + 1] - g[i - width - 1] - 2 * g[i - width] - g[i - width + 1];
        const m = Math.hypot(gx, gy);
        if (m > mag[i]) mag[i] = m;
        if (m > max) max = m;
      }
    }
    const threshold = max * 0.12;
    for (let i = 0; i < mag.length; i++) out[i] = mag[i] >= threshold ? 255 : 0;
    return out;
  }

  // ------------------------------------------------------------------------------------------------
  // Navigateur : rendu des passes depuis la scène Three.js
  // ------------------------------------------------------------------------------------------------
  let depthMaterial = null, normalMaterial = null, clayMaterial = null;
  function materials(far) {
    if (!depthMaterial) {
      depthMaterial = new THREE.ShaderMaterial({
        uniforms: { uNear: { value: 0.3 }, uFar: { value: far } },
        vertexShader: 'varying float vViewZ; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vViewZ = -mv.z; gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform float uNear; uniform float uFar; varying float vViewZ; void main(){ float d = clamp(1.0 - (vViewZ - uNear) / (uFar - uNear), 0.0, 1.0); gl_FragColor = vec4(vec3(d), 1.0); }',
        side: THREE.DoubleSide
      });
      normalMaterial = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
      // Plâtre mat : les volumes se lisent par la seule lumière de la scène. Lambert et non Standard : avec l'environnement
      // PMREM et les nombreuses lampes de pièce de la scène, un MeshStandardMaterial en surcharge rend une image noire.
      clayMaterial = new THREE.MeshLambertMaterial({ color: 0xf2efe9, side: THREE.DoubleSide });
    }
    depthMaterial.uniforms.uFar.value = far;
    return { depthMaterial, normalMaterial, clayMaterial };
  }

  /** Pose la caméra du parcours à la progression p (même courbe que la visite guidée). */
  function shotAt(tour, p) {
    const pos = tour.posCurve.getPoint(p), look = tour.lookCurve.getPoint(p);
    const f = p * (tour.fovValues.length - 1), i0 = Math.floor(f), i1 = Math.min(tour.fovValues.length - 1, i0 + 1);
    const fov = tour.fovValues[i0] + (tour.fovValues[i1] - tour.fovValues[i0]) * (f - i0);
    // Intérieur : sous le toit du dernier niveau et à hauteur d'œil d'un étage (plafonds visibles).
    const cfg = (typeof HOUSE_DATA !== 'undefined' && HOUSE_DATA.config) || {};
    const levels = typeof HOUSE_DATA !== 'undefined' ? 1 + Math.max(0, ...(HOUSE_DATA.walls || []).map(w => Number(w.level) || 0)) : 1;
    const level = LevelHeights.levelAt(cfg, pos.y);
    const interior = pos.y > 0 && level < levels && pos.y - LevelHeights.floorElevation(cfg, level) < LevelHeights.wallHeight(cfg, level) - 0.05;
    return { pos: pos.toArray(), look: look.toArray(), fov, interior };
  }

  /** Rend une passe « technique » (profondeur ou normales) dans un canevas, puis rétablit la scène. */
  // Éclairage de studio propre à la passe clay : ciel doux + lumière orientée depuis l'épaule de la caméra.
  let clayRig = null;
  function clayLights() {
    if (!clayRig) {
      clayRig = new THREE.Group();
      clayRig.add(new THREE.HemisphereLight(0xffffff, 0x5f646b, 0.42));
      const key = new THREE.DirectionalLight(0xffffff, 0.55);
      clayRig.add(key, key.target);
      clayRig.userData.key = key;
    }
    return clayRig;
  }

  function technicalPass(hs, shot, width, height, material, { background = 0x000000, studioLight = false } = {}) {
    const r = hs.renderer, cam = hs.camera, scene = hs.scene;
    const saved = { pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov, aspect: cam.aspect, ratio: r.getPixelRatio(),
      size: r.getSize(new THREE.Vector2()), bg: scene.background, fog: scene.fog, override: scene.overrideMaterial, elev: hs.elevationProgress,
      ceilings: hs.ceilingsVisible, env: scene.environment, toneMapping: r.toneMapping };
    const hidden = [];
    let rig = null;
    try {
      hs.setElevation(1);
      hs.setCeilingsVisible(shot.interior);
      // Exclure vitrages transparents, traits d'encre et halos de contact pour que les baies restent traversantes en profondeur.
      scene.traverse(obj => {
        if (!obj.visible) return;
        const isGlass = obj.isMesh && (obj.material === hs.glassMaterial || obj.material?.userData?.isGlass || (obj.material?.transparent && obj.material?.depthWrite === false));
        const isLine = obj.isLine || obj.isLineSegments || obj.isSprite;
        if (isGlass || isLine || (studioLight && obj.isLight)) {
          hidden.push(obj);
          obj.visible = false;
        }
      });
      cam.position.fromArray(shot.pos);
      cam.lookAt(new THREE.Vector3().fromArray(shot.look));
      cam.fov = shot.fov; cam.aspect = width / height; cam.updateProjectionMatrix();
      if (studioLight) {
        // Les lampes de la scène (soleil, pièces, rebonds) saturent un matériau uni : on les éteint le temps de la passe.
        rig = clayLights();
        const key = rig.userData.key;
        const forward = new THREE.Vector3().fromArray(shot.look).sub(cam.position).normalize();
        const right = new THREE.Vector3().crossVectors(forward, cam.up).normalize();
        key.position.copy(cam.position).addScaledVector(right, -2).add(new THREE.Vector3(0, 3, 0));
        key.target.position.fromArray(shot.look);
        scene.add(rig);
        scene.environment = null;
        r.toneMapping = THREE.NoToneMapping;
      }
      scene.background = new THREE.Color(background);
      scene.fog = null;
      scene.overrideMaterial = material;
      r.setPixelRatio(1);
      r.setSize(width, height, false);
      r.render(scene, cam);
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d').drawImage(r.domElement, 0, 0, width, height);
      return canvas;
    } finally {
      hidden.forEach(obj => { obj.visible = true; });
      if (rig) scene.remove(rig);
      scene.environment = saved.env; r.toneMapping = saved.toneMapping;
      scene.overrideMaterial = saved.override;
      scene.background = saved.bg; scene.fog = saved.fog;
      cam.position.copy(saved.pos); cam.quaternion.copy(saved.quat); cam.fov = saved.fov; cam.aspect = saved.aspect; cam.updateProjectionMatrix();
      r.setPixelRatio(saved.ratio); r.setSize(saved.size.x, saved.size.y, false);
      hs.setElevation(saved.elev); hs.setCeilingsVisible(saved.ceilings);
    }
  }

  const grayOf = (canvas, channel = -1) => {
    const { width, height } = canvas;
    const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
    const g = new Float32Array(width * height);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = channel >= 0 ? px[p + channel] : (px[p] + px[p + 1] + px[p + 2]) / 3;
    return g;
  };

  /**
   * Rend une image du parcours dans les passes demandées.
   * Si frameDt > 0, fait progresser l'animation vivante de la scène (arbres, nuages, eau, personnages).
   * @returns {{ color?: string, depth?: string, edges?: string, clay?: string }} images en data URL
   */
  function captureFrame({ hs, studio, tour }, p, { width = 1280, height = 720, passes = ['color', 'depth', 'edges'], far = 20, frameDt = 0, dwell = false, time = null } = {}) {
    // Instant du parcours imposé : le vent et les personnages sont identiques si l'image est rendue de nouveau
    if (time !== null && hs) hs._windTime = time - frameDt;
    if (frameDt > 0 && hs && typeof hs.updateRealism === 'function') hs.updateRealism(frameDt);
    const curveP = dwell && tour && typeof tour.remapProgress === 'function' ? tour.remapProgress(p) : p;
    const shot = shotAt(tour, curveP);
    const out = {};
    if (passes.includes('color')) out.color = studio.capture({ ...shot, night: false }, width, height, 1.25, { clean: true });
    if (passes.includes('clay')) {
      const { clayMaterial: cm } = materials(far);
      out.clay = technicalPass(hs, shot, width, height, cm, { background: 0xd9dde2, studioLight: true }).toDataURL('image/png');
    }
    if (passes.includes('depth') || passes.includes('edges')) {
      const { depthMaterial: dm, normalMaterial: nm } = materials(far);
      const depth = technicalPass(hs, shot, width, height, dm);
      if (passes.includes('depth')) out.depth = depth.toDataURL('image/png');
      if (passes.includes('edges')) {
        const normals = technicalPass(hs, shot, width, height, nm);
        const lines = edgesFromGray([grayOf(depth), grayOf(normals, 0), grayOf(normals, 1), grayOf(normals, 2)], width, height);
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d'), img = ctx.createImageData(width, height);
        for (let i = 0, q = 0; i < lines.length; i++, q += 4) { img.data[q] = img.data[q + 1] = img.data[q + 2] = lines[i]; img.data[q + 3] = 255; }
        ctx.putImageData(img, 0, 0);
        out.edges = canvas.toDataURL('image/png');
      }
    }
    return out;
  }

  return { MODEL_FRAMES, plan, frameProgress, edgesFromGray, shotAt, captureFrame };
})();

if (typeof module !== 'undefined') module.exports = AiSequence;
