/**
 * RENDER STUDIO — rendus « grandeur nature » haute définition depuis la scène 3D
 * Sur-échantillonnage ×1,5 puis réduction (anti-crénelage), ombres 4096, vignettage photo léger.
 * Les images s'affichent dans une galerie et sont enregistrées dans le dossier generated/ du projet actif.
 * 
 * AXE 2 : Sublimation IA fidèle avec Depth Map et boucle de rétroaction automatique.
 */

// Import de FidelityCheck (disponible en navigateur via <script> ou en Node.js via module)
// La classe FidelityCheck est définie dans js/fidelityCheck.js

class RenderStudio {
  constructor(houseScene) {
    this.hs = houseScene;
    this.shots = HOUSE_DATA.renderShots || [];
    this.results = [];
    this.generating = null;
  }

  /**
   * Positionne la caméra pour un shot, avec redressement optionnel des verticales (perspective à 2 points,
   * type objectif tilt-shift architectural) lorsque l'inclinaison reste inférieure à 28° (hors vues aériennes).
   */
  applyArchitecturalCamera(cam, shot, width, height, straightenVerticals = false) {
    const pos = new THREE.Vector3().fromArray(shot.pos);
    const look = new THREE.Vector3().fromArray(shot.look);
    cam.position.copy(pos);
    cam.fov = shot.fov;
    cam.aspect = width / height;
    const dx = look.x - pos.x, dy = look.y - pos.y, dz = look.z - pos.z;
    const horiz = Math.hypot(dx, dz);
    const pitch = Math.atan2(dy, Math.max(1e-4, horiz));
    if (straightenVerticals && horiz > 0.5 && Math.abs(pitch) < 0.48 && pos.y < 6.5) {
      // Niveau horizontal strict : toutes les verticales architecturales restent rigoureusement droites
      cam.lookAt(look.x, pos.y, look.z);
      cam.updateProjectionMatrix();
      // Décalage vertical (lens shift) dans la matrice de projection pour conserver le cadrage demandé
      const halfTan = Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5));
      const shiftY = Math.max(-0.55, Math.min(0.55, -(dy / horiz) / Math.max(0.05, halfTan)));
      cam.projectionMatrix.elements[9] = shiftY;
      if (cam.projectionMatrixInverse) cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    } else {
      cam.lookAt(look);
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);
  }

  capture(shot, width = 1920, height = 1080, ss = 1.5, { clean = false, solar = null, noVignette = false, straightenVerticals = false } = {}) {
    const hs = this.hs, r = hs.renderer, cam = hs.camera;
    const saved = {
      pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov, aspect: cam.aspect,
      night: hs.night, nightTarget: hs.nightTarget, solarHour: hs.solarHour, solarGeo: hs.solarGeo,
      elev: hs.elevationProgress, quality: hs.quality, ceilings: hs.ceilingsVisible,
      ratio: r.getPixelRatio(), size: r.getSize(new THREE.Vector2()), bg: hs.scene.background,
      section: hs.sectionEnabled, exploded: hs.exploded, explodedTarget: hs.explodedTarget,
      planOverlay: hs.planOverlayManualVisible, notesVisible: hs.clientMeasureGroup?.visible,
      inkVisible: hs.inkEdgeMaterial?.visible, furnEdgeVisible: hs.furnEdgeMaterial?.visible
    };
    try {
      if (hs.quality !== 'high') hs.setQuality('high');
      if (hs.clientMeasureGroup) hs.clientMeasureGroup.visible = false;
      if (clean) {
        if (saved.section) hs.toggleSectionCut();
        hs.exploded = hs.explodedTarget = 0;
        hs.planOverlayManualVisible = false;
      }
      hs.setElevation(1);
      if (clean) hs.updateTechnicalAnimations();
      hs.solarHour = clean ? solar?.hour ?? SolarStudy.day : null;
      hs.solarGeo = solar?.solar || null;
      hs.night = hs.nightTarget = shot.night ? 1 : 0;
      this.applyArchitecturalCamera(cam, shot, width, height, straightenVerticals);
      hs.setCeilingsVisible(shot.interior ?? (Boolean(shot.room) || cam.position.y < 2.7));
      hs.applyAtmosphere();
      hs.scene.background = this.skyTexture(solar ? SolarStudy.position(solar.hour, hs.northDegrees, solar.solar).dusk > 0.5 : !!shot.night);
      if (hs.inkEdgeMaterial) hs.inkEdgeMaterial.visible = false;
      if (hs.furnEdgeMaterial) hs.furnEdgeMaterial.visible = false;

      r.setPixelRatio(1);
      r.setSize(width * ss, height * ss, false);
      r.render(hs.scene, cam);
      const out = document.createElement('canvas');
      out.width = width;
      out.height = height;
      const g = out.getContext('2d');
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(r.domElement, 0, 0, width, height);
      if (!noVignette) {
        const vignette = g.createRadialGradient(width / 2, height / 2, height * 0.45, width / 2, height / 2, height * 0.95);
        vignette.addColorStop(0, 'rgba(0,0,0,0)');
        vignette.addColorStop(1, shot.night ? 'rgba(0,0,0,0.35)' : 'rgba(30,20,10,0.18)');
        g.fillStyle = vignette;
        g.fillRect(0, 0, width, height);
      }
      return out.toDataURL('image/jpeg', 0.92);
    } finally {
      hs.scene.background = saved.bg;
      hs.night = saved.night;
      hs.nightTarget = saved.nightTarget;
      hs.solarHour = saved.solarHour;
      hs.solarGeo = saved.solarGeo;
      cam.position.copy(saved.pos);
      cam.quaternion.copy(saved.quat);
      cam.fov = saved.fov;
      if (saved.quality !== 'high') hs.setQuality(saved.quality);
      r.setPixelRatio(saved.ratio);
      r.setSize(saved.size.x, saved.size.y, false);
      cam.aspect = saved.aspect;
      cam.updateProjectionMatrix();
      if (clean) {
        if (saved.section) hs.toggleSectionCut();
        hs.planOverlayManualVisible = saved.planOverlay;
        hs.exploded = saved.exploded || 0;
        hs.explodedTarget = hs.exploded;
      }
      hs.setElevation(saved.elev);
      if (clean) {
        hs.updateTechnicalAnimations();
        hs.explodedTarget = saved.explodedTarget;
      }
      hs.setCeilingsVisible(saved.ceilings);
      if (hs.clientMeasureGroup) hs.clientMeasureGroup.visible = saved.notesVisible;
      if (hs.inkEdgeMaterial && saved.inkVisible !== undefined) hs.inkEdgeMaterial.visible = saved.inkVisible;
      if (hs.furnEdgeMaterial && saved.furnEdgeVisible !== undefined) hs.furnEdgeMaterial.visible = saved.furnEdgeVisible;
      hs.applyAtmosphere();
    }
  }

  /** Calibre uNear/uFar linéaires à partir de l'emprise du projet relative à la caméra. */
  calibratedDepthRange(shot) {
    const camPos = new THREE.Vector3().fromArray(shot.pos);
    const interior = Boolean(shot.interior ?? (Boolean(shot.room) || camPos.y < 2.7));
    const bb = typeof HouseAuto !== 'undefined' && typeof HOUSE_DATA !== 'undefined' ? HouseAuto.bbox(HOUSE_DATA) : null;
    if (!bb) return { near: 0.3, far: interior ? 14 : 36 };
    const cx = (bb.xMin + bb.xMax) / 2, cz = (bb.zMin + bb.zMax) / 2;
    const radius = Math.max(4, Math.hypot(bb.xMax - bb.xMin, bb.zMax - bb.zMin) * 0.6);
    const distCenter = Math.hypot(camPos.x - cx, camPos.z - cz);
    const near = Math.max(0.25, interior ? 0.3 : Math.max(0.5, distCenter - radius));
    const far = Math.max(near + 6, interior ? Math.min(20, radius * 1.6) : distCenter + radius * 1.4);
    return { near, far };
  }

  /** Rend une passe technique (profondeur linéaire calibrée ou normales) en excluant vitrages, lignes et halos. */
  _renderTechnicalCanvas(shot, width, height, material, { straightenVerticals = false } = {}) {
    const hs = this.hs, r = hs.renderer, cam = hs.camera, scene = hs.scene;
    const saved = {
      pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov, aspect: cam.aspect,
      bg: scene.background, fog: scene.fog, override: scene.overrideMaterial,
      ratio: r.getPixelRatio(), size: r.getSize(new THREE.Vector2()),
      elev: hs.elevationProgress, ceilings: hs.ceilingsVisible,
      notesVisible: hs.clientMeasureGroup?.visible, section: hs.sectionEnabled,
      exploded: hs.exploded, planOverlay: hs.planOverlayManualVisible
    };
    const hidden = [];
    try {
      if (hs.clientMeasureGroup) hs.clientMeasureGroup.visible = false;
      if (saved.section) hs.toggleSectionCut();
      hs.exploded = 0;
      hs.planOverlayManualVisible = false;
      hs.setElevation(1);
      if (hs.updateTechnicalAnimations) hs.updateTechnicalAnimations();
      hs.setCeilingsVisible(shot.interior ?? (Boolean(shot.room) || shot.pos[1] < 2.7));
      this.applyArchitecturalCamera(cam, shot, width, height, straightenVerticals);
      scene.traverse(obj => {
        if (!obj.visible) return;
        const isGlass = obj.isMesh && (obj.material === hs.glassMaterial || obj.material?.userData?.isGlass || (obj.material?.transparent && obj.material?.depthWrite === false));
        const isOverlay = obj.isLine || obj.isLineSegments || obj.isSprite;
        if (isGlass || isOverlay) {
          hidden.push(obj);
          obj.visible = false;
        }
      });
      scene.background = new THREE.Color(0x000000);
      scene.fog = null;
      scene.overrideMaterial = material;
      r.setPixelRatio(1);
      r.setSize(width, height, false);
      r.render(scene, cam);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(r.domElement, 0, 0, width, height);
      return canvas;
    } finally {
      hidden.forEach(obj => { obj.visible = true; });
      scene.overrideMaterial = saved.override;
      scene.background = saved.bg;
      scene.fog = saved.fog;
      cam.position.copy(saved.pos);
      cam.quaternion.copy(saved.quat);
      cam.fov = saved.fov;
      cam.aspect = saved.aspect;
      cam.updateProjectionMatrix();
      r.setPixelRatio(saved.ratio);
      r.setSize(saved.size.x, saved.size.y, false);
      if (saved.section) hs.toggleSectionCut();
      hs.exploded = saved.exploded || 0;
      hs.planOverlayManualVisible = saved.planOverlay;
      hs.setElevation(saved.elev);
      if (hs.updateTechnicalAnimations) hs.updateTechnicalAnimations();
      hs.setCeilingsVisible(saved.ceilings);
      if (hs.clientMeasureGroup) hs.clientMeasureGroup.visible = saved.notesVisible;
    }
  }

  /**
   * Génère une Depth Map linéaire calibrée de la scène 3D (convention ControlNet Depth : proche = blanc, loin = noir).
   * Les vitrages transparents et annotations sont masqués afin que les ouvertures apparaissent traversantes.
   */
  captureDepthMap(shot, width = 1280, height = 720, { straightenVerticals = false } = {}) {
    const { near, far } = this.calibratedDepthRange(shot);
    const customDepthMaterial = new THREE.ShaderMaterial({
      uniforms: { uNear: { value: near }, uFar: { value: far } },
      vertexShader: `
        varying float vViewZ;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewZ = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uNear;
        uniform float uFar;
        varying float vViewZ;
        void main() {
          float d = clamp(1.0 - (vViewZ - uNear) / max(0.001, uFar - uNear), 0.0, 1.0);
          gl_FragColor = vec4(vec3(d), 1.0);
        }
      `,
      side: THREE.DoubleSide
    });
    try {
      const canvas = this._renderTechnicalCanvas(shot, width, height, customDepthMaterial, { straightenVerticals });
      return canvas.toDataURL('image/png');
    } finally {
      customDepthMaterial.dispose();
    }
  }

  /**
   * Calcule l'inventaire géométrique exact visible dans le frustum de la caméra et projette les boîtes 2D
   * normalisées des ouvertures (fenêtres, baies, portes) pour le prompt chiffré et FidelityCheck v3.
   */
  computeFrustumInventory(shot, width = 1280, height = 720, { straightenVerticals = false } = {}) {
    const data = typeof HOUSE_DATA !== 'undefined' ? HOUSE_DATA : null;
    if (!data || typeof THREE === 'undefined') return { inventory: null, projectedZones: { openings: [] } };
    const cam = new THREE.PerspectiveCamera(shot.fov || 45, width / height, 0.05, 150);
    this.applyArchitecturalCamera(cam, shot, width, height, straightenVerticals);
    const frustum = new THREE.Frustum();
    const projScreen = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);

    const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : typeof require === 'function' ? require('./levelHeights.js') : null;
    const wallHAt = lv => LH.wallHeight(data.config, lv);
    const levelOffset = lv => LH.floorElevation(data.config, lv);
    const camPos = cam.position;
    const interior = Boolean(shot.interior ?? (Boolean(shot.room) || camPos.y < 2.7));
    const shotLevel = LH.levelAt(data.config, Math.max(0, camPos.y - 0.2));

    const projectBox = corners => {
      let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity, inFront = 0;
      for (const c of corners) {
        const v = c.clone().project(cam);
        if (v.z >= -1 && v.z <= 1) inFront++;
        const sx = (v.x + 1) * 0.5;
        const sy = (1 - v.y) * 0.5;
        if (sx < xMin) xMin = sx;
        if (sx > xMax) xMax = sx;
        if (sy < yMin) yMin = sy;
        if (sy > yMax) yMax = sy;
      }
      if (inFront < 2) return null;
      const cx0 = Math.max(0, Math.min(1, xMin)), cy0 = Math.max(0, Math.min(1, yMin));
      const cx1 = Math.max(0, Math.min(1, xMax)), cy1 = Math.max(0, Math.min(1, yMax));
      if (cx1 - cx0 < 0.03 || cy1 - cy0 < 0.03) return null;
      return [Math.round(cx0 * 1000) / 1000, Math.round(cy0 * 1000) / 1000, Math.round(cx1 * 1000) / 1000, Math.round(cy1 * 1000) / 1000];
    };

    const walls = Array.isArray(data.walls) ? data.walls : [];
    const segCross = (ax, az, bx, bz, cx, cz, dx, dz) => {
      const rX = bx - ax, rZ = bz - az, sX = dx - cx, sZ = dz - cz;
      const denom = rX * sZ - rZ * sX;
      if (Math.abs(denom) < 1e-6) return null;
      const qpx = cx - ax, qpz = cz - az;
      const t = (qpx * sZ - qpz * sX) / denom;
      const u = (qpx * rZ - qpz * rX) / denom;
      return (t > 0.04 && t < 0.96 && u >= 0 && u <= 1) ? { t, u } : null;
    };
    const isOccluded = (tx, ty, tz, lv, ignoreWallIdx = -1) => {
      for (let j = 0; j < walls.length; j++) {
        if (j === ignoreWallIdx) continue;
        const ow = walls[j];
        if ((Number(ow.level) || 0) !== lv) continue;
        const hit = segCross(camPos.x, camPos.z, tx, tz, ow.from[0], ow.from[1], ow.to[0], ow.to[1]);
        if (!hit) continue;
        const wLen = Math.hypot(ow.to[0] - ow.from[0], ow.to[1] - ow.from[1]);
        const along = hit.u * wLen;
        const yAtHit = camPos.y + (ty - camPos.y) * hit.t;
        const yRel = yAtHit - levelOffset(lv);
        if (yRel < 0 || yRel > wallHAt(lv)) continue;
        const inOpening = (ow.openings || []).some(op => {
          const half = (Number(op.w) || 0.9) * 0.5;
          const s = Number(op.sill) || 0;
          const h = Number(op.h) || (op.type === 'door' ? 2.1 : 1.25);
          return Math.abs(along - (Number(op.at) || 0)) <= half && yRel >= s && yRel <= s + h;
        });
        if (!inOpening) return true;
      }
      return false;
    };

    let windows = 0, doors = 0, bays = 0, columns = 0, blankWalls = 0;
    const projectedOpenings = [];
    for (let wi = 0; wi < walls.length; wi++) {
      const w = walls[wi];
      const lv = Number(w.level) || 0;
      if (interior && lv !== shotLevel) continue;
      const y0 = levelOffset(lv);
      const p1 = new THREE.Vector3(w.from[0], y0 + wallHAt(lv) * 0.5, w.from[1]);
      const p2 = new THREE.Vector3(w.to[0], y0 + wallHAt(lv) * 0.5, w.to[1]);
      const mid = p1.clone().lerp(p2, 0.5);
      const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.1) continue;
      const ux = dx / len, uz = dz / len;
      const wallVisible = (frustum.containsPoint(mid) && !isOccluded(mid.x, mid.y, mid.z, lv, wi))
        || (frustum.containsPoint(p1) && !isOccluded(p1.x, p1.y, p1.z, lv, wi))
        || (frustum.containsPoint(p2) && !isOccluded(p2.x, p2.y, p2.z, lv, wi));
      const ops = Array.isArray(w.openings) ? w.openings : [];
      if (wallVisible && ops.length === 0 && mid.distanceTo(camPos) < (interior ? 10 : 28)) blankWalls++;
      for (const op of ops) {
        const at = Number(op.at) || 0, ow = Number(op.w) || 0.9, oh = Number(op.h) || (op.type === 'door' ? 2.1 : 1.25), sill = Number(op.sill) || 0;
        const ox = w.from[0] + ux * at, oz = w.from[1] + uz * at;
        const oy = y0 + sill + oh * 0.5;
        const center = new THREE.Vector3(ox, oy, oz);
        if (center.distanceTo(camPos) > (interior ? 11 : 30)) continue;
        if (!frustum.containsPoint(center)) continue;
        if (isOccluded(ox, oy, oz, lv, wi)) continue;
        if (op.type === 'door') doors++;
        else if (op.type === 'bay' || ow >= 2.0) bays++;
        else windows++;
        const half = ow * 0.5;
        const corners = [
          new THREE.Vector3(ox - ux * half, y0 + sill, oz - uz * half),
          new THREE.Vector3(ox + ux * half, y0 + sill, oz + uz * half),
          new THREE.Vector3(ox - ux * half, y0 + sill + oh, oz - uz * half),
          new THREE.Vector3(ox + ux * half, y0 + sill + oh, oz + uz * half)
        ];
        const box = projectBox(corners);
        if (box) projectedOpenings.push({ type: op.type || 'window', box });
      }
    }
    for (const c of (data.columns || [])) {
      const lv = Number(c.level) || 0;
      if (interior && lv !== shotLevel) continue;
      const cy = levelOffset(lv) + wallHAt(lv) * 0.5;
      const pt = new THREE.Vector3(c.x, cy, c.z);
      if (frustum.containsPoint(pt) && pt.distanceTo(camPos) < (interior ? 10 : 28) && !isOccluded(c.x, cy, c.z, lv)) columns++;
    }
    const furnitureNames = [];
    if (interior) {
      for (const f of (data.furniture || [])) {
        if ((Number(f.level) || 0) !== shotLevel || !f.name) continue;
        const fy = levelOffset(f.level) + (Number(f.y) || 0.5);
        const pt = new THREE.Vector3(f.x, fy, f.z);
        if (frustum.containsPoint(pt) && pt.distanceTo(camPos) < 9.5 && !isOccluded(f.x, fy, f.z, shotLevel) && !furnitureNames.includes(f.name)) {
          furnitureNames.push(f.name);
        }
      }
    }
    return {
      inventory: { wallHeight: wallHAt(interior ? shotLevel : 0), windows, bays, doors, columns, blankWalls, furnitureNames },
      projectedZones: { openings: projectedOpenings }
    };
  }

  /**
   * Capture synchronisée multi-passes pour la génération IA anti-hallucination :
   * - color : capture RGB 16:9 propre (sans vignettage, verticales redressées)
   * - depth : profondeur linéaire calibrée (vitrages exclus)
   * - edges : arêtes géométriques pures blanc sur noir (profondeur + normales, zéro ombre portée)
   * - inventory & projectedZones : inventaire exact du frustum caméra
   */
  captureStructuralPasses(shot, width = 1280, height = 720, { solar = null, straightenVerticals = true } = {}) {
    const straighten = Boolean(straightenVerticals && !shot.aerial && shot.pos[1] < 6.5);
    const color = this.capture(shot, width, height, 1.25, { clean: true, solar, noVignette: true, straightenVerticals: straighten });
    const { near, far } = this.calibratedDepthRange(shot);
    const depthMat = new THREE.ShaderMaterial({
      uniforms: { uNear: { value: near }, uFar: { value: far } },
      vertexShader: 'varying float vViewZ; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vViewZ = -mv.z; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform float uNear; uniform float uFar; varying float vViewZ; void main(){ float d = clamp(1.0 - (vViewZ - uNear) / max(0.001, uFar - uNear), 0.0, 1.0); gl_FragColor = vec4(vec3(d), 1.0); }',
      side: THREE.DoubleSide
    });
    const normalMat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
    let depth = null, edges = null;
    try {
      const depthCanvas = this._renderTechnicalCanvas(shot, width, height, depthMat, { straightenVerticals: straighten });
      const normalCanvas = this._renderTechnicalCanvas(shot, width, height, normalMat, { straightenVerticals: straighten });
      depth = depthCanvas.toDataURL('image/png');
      const grayOf = (canvas, ch = -1) => {
        const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
        const g = new Float32Array(width * height);
        for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = ch >= 0 ? px[p + ch] : (px[p] + px[p + 1] + px[p + 2]) / 3;
        return g;
      };
      const edgeFn = typeof AiSequence !== 'undefined' && typeof AiSequence.edgesFromGray === 'function'
        ? AiSequence.edgesFromGray
        : (sources, w, h) => {
          const out = new Uint8ClampedArray(w * h), mag = new Float32Array(w * h);
          let max = 0;
          for (const g of sources) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
            const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
            const m = Math.hypot(gx, gy);
            if (m > mag[i]) mag[i] = m;
            if (m > max) max = m;
          }
          const cut = max * 0.12;
          for (let i = 0; i < mag.length; i++) out[i] = mag[i] >= cut ? 255 : 0;
          return out;
        };
      const lines = edgeFn([grayOf(depthCanvas), grayOf(normalCanvas, 0), grayOf(normalCanvas, 1), grayOf(normalCanvas, 2)], width, height);
      const edgeCanvas = document.createElement('canvas');
      edgeCanvas.width = width;
      edgeCanvas.height = height;
      const ctx = edgeCanvas.getContext('2d'), img = ctx.createImageData(width, height);
      for (let i = 0, q = 0; i < lines.length; i++, q += 4) { img.data[q] = img.data[q + 1] = img.data[q + 2] = lines[i]; img.data[q + 3] = 255; }
      ctx.putImageData(img, 0, 0);
      edges = edgeCanvas.toDataURL('image/png');
    } finally {
      depthMat.dispose();
      normalMat.dispose();
    }
    const { inventory, projectedZones } = this.computeFrustumInventory(shot, width, height, { straightenVerticals: straighten });
    return { color, depth, edges, inventory, projectedZones };
  }

  /**
   * Génère un rendu avec passes structurelles anti-hallucination et contrôle FidelityCheck.
   * Respecte la règle métier de maîtrise des coûts : un éventuel ré-essai exige l'accord explicite
   * via `options.confirmRetry` (aucune boucle facturée silencieuse).
   */
  async renderWithFidelityLoop(shot, aiEnhanceFn, maxRetries = 2, options = {}) {
    const passes = this.captureStructuralPasses(shot, options.width || 1280, options.height || 720, { solar: options.solar || null });
    const isInterior = Boolean(shot.interior ?? (Boolean(shot.room) || shot.pos[1] < 2.7));
    const room = shot.room && typeof HOUSE_DATA !== 'undefined' ? (HOUSE_DATA.rooms || []).find(r => r.id === shot.room) : null;
    const buildPrompt = (retryHint = '') => (typeof AiPrompt !== 'undefined' && typeof AiPrompt.build === 'function')
      ? AiPrompt.build({
        kind: isInterior ? 'interior' : 'exterior',
        room,
        styling: typeof HOUSE_DATA !== 'undefined' && HOUSE_DATA.config?.aiStyling === 'sober' ? 'sober' : 'showcase',
        city: typeof HOUSE_DATA !== 'undefined' ? (HOUSE_DATA.estimate?.city || 'douala') : 'douala',
        inventory: passes.inventory,
        hasStructuralGuide: true,
        retryHint
      }).prompt
      : 'Preserve exact architectural geometry, camera framing, walls, doors, windows, and proportions from reference image 1 and structural guide reference image 2.';

    let attempts = 0;
    let bestResult = null;
    let bestScore = -1;
    let retryHint = '';
    const cap = Math.max(1, Math.min(2, Number(maxRetries) || 1));

    while (attempts < cap) {
      if (attempts > 0) {
        const allow = typeof options.confirmRetry === 'function'
          ? await options.confirmRetry({ attempt: attempts + 1, lastScore: bestScore, details: bestResult?.details })
          : false;
        if (!allow) break;
      }
      attempts++;
      const prompt = buildPrompt(retryHint);
      const generatedImage = await aiEnhanceFn(passes.color, passes.edges || passes.depth, prompt, passes);
      const fidelity = await FidelityCheck.checkFidelity(passes.color, generatedImage, {
        structuralEdges: passes.edges,
        projectedZones: passes.projectedZones
      });
      if (fidelity.score > bestScore) {
        bestScore = fidelity.score;
        bestResult = { image: generatedImage, score: fidelity.score, details: fidelity.details, passed: fidelity.passed };
      }
      if (fidelity.passed) return { ...bestResult, attempts };
      retryHint = typeof FidelityCheck.retryGuidance === 'function' ? FidelityCheck.retryGuidance(fidelity.details) : '';
    }
    return { ...bestResult, attempts, warning: bestResult?.passed ? undefined : `Contrôle géométrique ${bestScore}% après ${attempts} tentative(s)` };
  }
  
  skyTexture(night) {
    this._sky = this._sky || {};
    if (this._sky[night]) return this._sky[night];
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 512;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 512);
    if (night) {
      grd.addColorStop(0, '#070c18'); grd.addColorStop(0.5, '#1a2540'); grd.addColorStop(1, '#3a3f52');
    } else {
      grd.addColorStop(0, '#6f9fcf'); grd.addColorStop(0.45, '#b9d3e8'); grd.addColorStop(0.56, '#eef2ee'); grd.addColorStop(1, '#dfe6df');
    }
    g.fillStyle = grd;
    g.fillRect(0, 0, 4, 512);
    return (this._sky[night] = new THREE.CanvasTexture(c));
  }

  async loadManifest() {
    try {
      const slug = window.ACTIVE_PROJECT_SLUG || HOUSE_DATA.meta?.slug || 'villa-serena';
      const res = await fetch(`projects/${encodeURIComponent(slug)}/generated/manifest.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error('Manifest not found');
      this.manifest = await res.json();
      return (this.manifest && Array.isArray(this.manifest.items)) ? this.manifest.items : [];
    } catch (e) {
      this.manifest = { version: 1, items: [] };
      return [];
    }
  }

  getExisting3DShots() {
    const slug = window.ACTIVE_PROJECT_SLUG || HOUSE_DATA.meta?.slug || 'villa-serena';
    const renderPath = `projects/${encodeURIComponent(slug)}/generated/renders`;
    const list = [
      { id: 'plan-2d-presentation', label: 'Plan 2D de présentation', url: `${renderPath}/plan-2d-presentation.png`, ext: 'png' }
    ];
    for (const shot of this.shots) {
      list.push({
        id: shot.id,
        label: shot.label,
        url: `${renderPath}/${shot.id}.jpg`,
        ext: 'jpg',
        shot
      });
    }
    return list;
  }

  save(name, dataUrl) {
    const slug = window.ACTIVE_PROJECT_SLUG || HOUSE_DATA.meta?.slug || 'villa-serena';
    return fetch(`api/save-render?project=${encodeURIComponent(slug)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, data: dataUrl })
    }).then(r => r.ok).catch(() => false);
  }

  // Génère le plan de présentation + tous les rendus (un par image d'animation pour garder l'UI fluide)
  generateAll(onItem) {
    if (this.generating) return this.generating;
    const frame = () => new Promise(res => requestAnimationFrame(() => res()));
    this.generating = (async () => {
      this.results = [];
      if (this.hs.presentationCanvas) {
        const url = this.hs.presentationCanvas.toDataURL('image/png');
        const item = { id: 'plan-2d-presentation', label: 'Plan 2D de présentation', url, ext: 'png' };
        this.results.push(item);
        await this.save('plan-2d-presentation.png', url);
        onItem && onItem(item);
      }
      for (const shot of this.shots) {
        await frame();
        const url = this.capture(shot);
        const item = { id: shot.id, label: shot.label, url, ext: 'jpg', shot };
        this.results.push(item);
        await this.save(shot.id + '.jpg', url);
        onItem && onItem(item);
      }
      return this.results;
    })();
    this.generating.finally(() => { this.generating = null; });
    return this.generating;
  }

  /**
   * Pré-contrôle déterministe d'une capture Three.js avant envoi à l'IA :
   * vérifie la luminosité moyenne, le contraste, l'absence de mur obstruant >65% du cadre
   * et le respect strict du ratio demandé (16:9 / 4:3) pour éviter tout recadrage ou hallucination.
   */
  static preflightRgba(rgba, width, height, { targetRatio = 16 / 9, ratioTolerance = 0.03 } = {}) {
    const issues = [];
    if (!rgba || !width || !height) {
      return { ok: false, issues: ['Capture vide ou illisible'], metrics: { meanLuma: 0, contrast: 0, flatWallShare: 1, aspect: 0 } };
    }
    const aspect = width / height;
    const ratioDrift = Math.abs(aspect - targetRatio) / Math.max(0.01, targetRatio);
    if (ratioDrift > ratioTolerance) {
      issues.push(`Ratio d’image (${aspect.toFixed(2)}) différent de la cible (${targetRatio.toFixed(2)})`);
    }
    const n = width * height;
    let sum = 0, sumSq = 0;
    const bins = new Uint32Array(16);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const luma = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      sum += luma;
      sumSq += luma * luma;
      bins[Math.min(15, (luma / 16) | 0)]++;
    }
    const meanLuma = sum / n;
    const variance = Math.max(0, sumSq / n - meanLuma * meanLuma);
    const contrast = Math.sqrt(variance);
    let dominantBin = 0;
    for (let b = 0; b < 16; b++) if (bins[b] > dominantBin) dominantBin = bins[b];
    const flatWallShare = dominantBin / n;

    if (meanLuma < 32) issues.push('Capture trop sombre : augmentez l’exposition ou la lumière avant envoi IA');
    if (meanLuma > 236) issues.push('Capture surexposée : réduisez la luminosité avant envoi IA');
    if (contrast < 16) issues.push('Contraste trop faible (possible mur obstruant le champ caméra)');
    if (flatWallShare > 0.68) issues.push('Plus de 68 % du cadre est uniforme (obstacle ou mur trop proche de la caméra)');

    return {
      ok: issues.length === 0,
      issues,
      metrics: {
        meanLuma: Math.round(meanLuma * 10) / 10,
        contrast: Math.round(contrast * 10) / 10,
        flatWallShare: Math.round(flatWallShare * 1000) / 1000,
        aspect: Math.round(aspect * 1000) / 1000
      }
    };
  }

  static async preflightCapture(source, options = {}) {
    if (typeof document === 'undefined') {
      return { ok: true, issues: [], metrics: null };
    }
    if (source && typeof source.getContext === 'function') {
      const ctx = source.getContext('2d', { willReadFrequently: true });
      const data = ctx.getImageData(0, 0, source.width, source.height).data;
      return RenderStudio.preflightRgba(data, source.width, source.height, options);
    }
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Capture 3D illisible'));
      el.src = String(source || '');
    });
    const w = Math.min(320, img.naturalWidth || 320);
    const h = Math.max(16, Math.round(w * (img.naturalHeight / Math.max(1, img.naturalWidth))));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return RenderStudio.preflightRgba(ctx.getImageData(0, 0, w, h).data, w, h, options);
  }

  /** Cadre planimétrique partagé : même centre et même emprise pour le plan 2D et les vues 3D. */
  static canonicalFrame(project) {
    const xs = [], zs = [];
    const add = (x, z) => {
      x = Number(x); z = Number(z);
      if (Number.isFinite(x) && Number.isFinite(z)) { xs.push(x); zs.push(z); }
    };
    (Array.isArray(project?.walls) ? project.walls : []).forEach(w => {
      add(w.from?.[0], w.from?.[1]); add(w.to?.[0], w.to?.[1]);
    });
    (Array.isArray(project?.rooms) ? project.rooms : []).forEach(room => {
      const b = room?.bounds;
      if (b && [b.xMin, b.xMax, b.zMin, b.zMax].every(value => Number.isFinite(Number(value)))) {
        add(b.xMin, b.zMin); add(b.xMax, b.zMax);
      } else if (Array.isArray(room?.poly)) {
        room.poly.forEach(point => Array.isArray(point) ? add(point[0], point[1]) : add(point?.x, point?.z ?? point?.y));
      }
    });
    if (!xs.length) { xs.push(-5, 5); zs.push(-5, 5); }
    const xMin = Math.min(...xs), xMax = Math.max(...xs), zMin = Math.min(...zs), zMax = Math.max(...zs);
    const cx = (xMin + xMax) * 0.5, cz = (zMin + zMax) * 0.5;
    const span = Math.max(10, xMax - xMin, zMax - zMin);
    const size = Math.max(14, Math.ceil(span + 2.5));
    return { cx, cz, span, size, xMin: cx - size / 2, xMax: cx + size / 2, zMin: cz - size / 2, zMax: cz + size / 2, aspectRatio: 1 };
  }

  /**
   * Construit un jeu déterministe de caméras canoniques pour tout projet (façade, vue aérienne,
   * et pièces habitables principales à hauteur d'œil 1,55 m), fusionné avec `project.styleBible.cameras`.
   */
  static canonicalCameras(project) {
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const saved = Array.isArray(project?.styleBible?.cameras) ? project.styleBible.cameras : [];
    const byId = new Map();
    const frame = RenderStudio.canonicalFrame(project);
    const cx = frame.cx, cz = frame.cz, span = frame.size;
    const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : typeof require === 'function' ? require('./levelHeights.js') : null;
    const maxLevel = rooms.reduce((m, r) => Math.max(m, Number(r.level) || 0), 0);
    const midY = LH.floorElevation(project?.config, maxLevel + 1) * 0.55;

    byId.set('facade', {
      id: 'facade', label: 'Façade principale', kind: 'exterior', aspectRatio: '16:9', fov: 42,
      pos: [cx + span * 0.48, 2.2, cz + span * 1.15],
      look: [cx, midY, cz]
    });
    byId.set('vue-aerienne', {
      id: 'vue-aerienne', label: 'Vue aérienne trois-quarts', kind: 'exterior', aerial: true, aspectRatio: '16:9', fov: 40,
      pos: [cx + span * 1.15, span * 0.85, cz + span * 1.1],
      look: [cx, midY * 0.6, cz]
    });

    const priorityRooms = rooms
      .filter(r => r && r.bounds && r.habitable !== false)
      .map(r => ({
        ...r,
        _area: Number.isFinite(r.area) ? r.area : Math.max(0, r.bounds.xMax - r.bounds.xMin) * Math.max(0, r.bounds.zMax - r.bounds.zMin)
      }))
      .sort((a, b) => b._area - a._area)
      .slice(0, 6);

    for (const r of priorityRooms) {
      const b = r.bounds;
      const w = b.xMax - b.xMin, d = b.zMax - b.zMin;
      const lv = Number(r.level) || 0;
      const eyeY = LH.floorElevation(project?.config, lv) + 1.55;
      const id = String(r.id || r.name || 'piece').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-');
      // Place la caméra en retrait dans un angle dégagé visant le centre opposé de la pièce
      const px = b.xMin + w * 0.18;
      const pz = b.zMin + d * 0.18;
      const lx = b.xMin + w * 0.78;
      const lz = b.zMin + d * 0.78;
      byId.set(id, {
        id, label: r.name || id, kind: 'interior', room: r.id || id, aspectRatio: '16:9', fov: 56,
        pos: [Math.round(px * 100) / 100, Math.round(eyeY * 100) / 100, Math.round(pz * 100) / 100],
        look: [Math.round(lx * 100) / 100, Math.round((eyeY - 0.15) * 100) / 100, Math.round(lz * 100) / 100]
      });
    }

    // Les caméras personnalisées enregistrées dans styleBible priment par identifiant
    for (const cam of saved) {
      if (!cam || typeof cam.id !== 'string' || !Array.isArray(cam.pos) || !Array.isArray(cam.look)) continue;
      byId.set(cam.id, { ...byId.get(cam.id), ...cam });
    }
    return [...byId.values()];
  }

  /** Capture la suite canonique complète avec passes structurelles + pré-contrôle avant envoi IA. */
  async captureCanonicalSuite(project, { width = 1280, height = 720, solar = null } = {}) {
    const cams = RenderStudio.canonicalCameras(project);
    const out = [];
    for (const cam of cams) {
      const passes = this.captureStructuralPasses(cam, width, height, { solar });
      const preflight = await RenderStudio.preflightCapture(passes.color, { targetRatio: width / height });
      out.push({ camera: cam, passes, preflight });
    }
    return out;
  }
}

if (typeof window !== 'undefined') window.RenderStudio = RenderStudio;
if (typeof module !== 'undefined' && module.exports) module.exports = RenderStudio;
