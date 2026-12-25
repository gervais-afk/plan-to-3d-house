/**
 * THREE.JS SCENE BUILDER & PROCEDURAL GENERATOR
 * Univers 3D, lumières, élévation des murs, passage Encre 2D -> Rendu 3D
 */

class HouseScene {
  constructor(canvasContainer) {
    this.container = canvasContainer;
    this.width = window.innerWidth;
    this.height = window.innerHeight;

    this.wallMeshes = [];      // murs, vitrages, menuiseries, colonnes (s'élèvent ; collision si userData.collide)
    this.wallEdges = [];
    this.furnitureMeshes = [];
    this.dimensionLines = [];
    this.labelMaterials = [];
    this.ceilings = [];
    this.canopyMaterials = [];
    this.slabMeshes = [];
    this.foundationMeshes = [];
    this.finishFloorMeshes = [];
    this.vrdGroup = null;
    this.vrdMaterials = [];
    this.clearanceGuidesVisible = false;
    this.clearanceGroup = null;

    this.elevationProgress = 0.0;
    this.ceilingsVisible = false;
    this.ecoMode = typeof SharePack !== 'undefined' && SharePack.isEcoModeEnabled(window);

    this.initThree();
    this.setupLighting();
    this.createFloors();
    this.createSiteVRD();
    this.createWalls();
    this.createColumns();
    this.createArchitecturalContactShadows();
    this.createCanopies();
    this.createFurniture();
    this.createDoors();
    this.createClearanceGuides();
    this.createBlueprintAnnotations();
    this.createLabels();
    this.createCeilings();
    this.ensurePlanOverlay();

    window.addEventListener('resize', () => this.onResize());
    if (window.ResizeObserver) {
      this.containerResizeObserver = new ResizeObserver(() => this.onResize());
      this.containerResizeObserver.observe(this.container);
    }
  }

  initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xF5F2EB);
    this.scene.fog = new THREE.FogExp2(0xF5F2EB, 0.012);

    this.camera = new THREE.PerspectiveCamera(26, this.width / this.height, 0.05, 150);
    this.camera.position.set(0, 30, 0.01);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setSize(this.width, this.height);
    this.renderer.setPixelRatio(this.ecoMode ? 1 : Math.min(window.devicePixelRatio, 1.5));
    if ('outputEncoding' in this.renderer) this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.shadowMap.enabled = !this.ecoMode;
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

    this.container.appendChild(this.renderer.domElement);
  }

  setupLighting() {
    this.ambientLight = new THREE.AmbientLight(0xffedd7, 0.72);
    this.scene.add(this.ambientLight);

    // Golden hour tropicale par défaut : azimut 244° (SO), altitude 45°.
    this.sunLight = new THREE.DirectionalLight(0xffc783, 1.22);
    const azimuth = 244 * Math.PI / 180, altitude = 45 * Math.PI / 180;
    this.sunLight.position.set(Math.sin(azimuth) * Math.cos(altitude), Math.sin(altitude), -Math.cos(azimuth) * Math.cos(altitude)).multiplyScalar(30);
    this.sunLight.castShadow = !this.ecoMode;
    this.sunLight.shadow.mapSize.width = this.ecoMode ? 512 : 2048;
    this.sunLight.shadow.mapSize.height = this.ecoMode ? 512 : 2048;
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = 60;
    const d = window.HouseAuto ? Math.max(10, HouseAuto.bbox(HOUSE_DATA).max * 0.85 + 1) : 10; // emprise du projet
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.018;
    this.sunLight.shadow.radius = 4; // pénombre douce avec PCFSoftShadowMap
    this.scene.add(this.sunLight);

    this.fillLight = new THREE.HemisphereLight(0xffffff, 0xd8d2c4, 0.45);
    this.scene.add(this.fillLight);
  }

  // ---------------------------------------------------------------------------
  // TEXTURES PROCÉDURALES (CanvasTexture : coût quasi nul)
  // ---------------------------------------------------------------------------
  makeCanvas(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return c;
  }

  getFloorTextureBase(type = 'concrete') {
    this._texCache = this._texCache || {};
    const texKey = this.ecoMode ? `${type}:eco` : type;
    if (this._texCache[texKey]) return this._texCache[texKey];

    const S = 1024;
    return this._buildFloorTexture(type, texKey, this.ecoMode ? 256 : S);
  }

  _buildFloorTexture(type, texKey, S) {
    const c = this.makeCanvas(S);
    const g = c.getContext('2d');
    let meters = 2;
    // Keep grain and joints identical between the live visit and catalogue captures.
    let seed = 1709 + type.charCodeAt(0);
    const rnd = (a, b) => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return a + (b - a) * seed / 4294967296; };

    if (type === 'parquet') {
      meters = 2.0; // 1024 px = 2 m, lames de 0,20 m
      const plankW = S / 10;
      for (let row = 0; row < 10; row++) {
        let x = -rnd(0, S * 0.4);
        while (x < S) {
          const len = rnd(0.35, 0.75) * S;
          const l = rnd(-4, 4);
          g.fillStyle = `hsl(${rnd(34, 39)}, ${rnd(29, 38)}%, ${74 + l}%)`;
          g.fillRect(x, row * plankW, len, plankW);
          // veinage fin multi-fibres
          g.strokeStyle = 'rgba(90,60,30,0.10)';
          g.lineWidth = 1.4;
          for (let k = 0; k < 8; k++) {
            const yy = row * plankW + rnd(5, plankW - 5);
            g.beginPath();
            g.moveTo(x, yy);
            g.bezierCurveTo(x + len * 0.3, yy + rnd(-5, 5), x + len * 0.6, yy + rnd(-5, 5), x + len, yy + rnd(-4, 4));
            g.stroke();
          }
          // chanfrein vertical fin
          g.fillStyle = 'rgba(60,40,20,0.38)';
          g.fillRect(x + len - 2, row * plankW, 2.5, plankW);
          x += len;
        }
        // chanfrein horizontal
        g.fillStyle = 'rgba(60,40,20,0.38)';
        g.fillRect(0, row * plankW, S, 2.5);
        g.fillStyle = 'rgba(255,248,235,0.12)';
        g.fillRect(0, row * plankW + 2.5, S, 1.5);
      }
    } else if (type === 'tiles') {
      meters = 1.2; // carreaux 60x60 grès cérame
      const n = 2, t = S / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const l = rnd(-2, 2);
        g.fillStyle = `hsl(40, 6%, ${86 + l}%)`;
        g.fillRect(i * t, j * t, t, t);
        // micro-mouchetis minéral haute résolution
        for (let k = 0; k < 1100; k++) {
          g.fillStyle = `rgba(120,115,105,${rnd(0.018, 0.055)})`;
          g.fillRect(i * t + rnd(0, t), j * t + rnd(0, t), rnd(1.5, 4.5), rnd(1.5, 4.5));
        }
        // léger liseré lumineux de bord de dalle
        g.strokeStyle = 'rgba(255,255,255,0.14)';
        g.lineWidth = 2;
        g.strokeRect(i * t + 4, j * t + 4, t - 8, t - 8);
      }
      g.fillStyle = '#b0aca3';
      for (let i = 0; i <= n; i++) {
        g.fillRect(i * t - 3, 0, 6, S);
        g.fillRect(0, i * t - 3, S, 6);
      }
    } else if (type === 'stone') {
      meters = 1.6; // Pierre calcaire, modules de 80 × 40 cm en quinconce.
      const n = 4, t = S / n;
      g.fillStyle = '#ada493'; g.fillRect(0, 0, S, S);
      for (let j = 0; j < n; j++) for (let i = 0; i < n / 2; i++) {
        const x = (2 * i + j % 2) * t, y = j * t;
        g.fillStyle = `hsl(${rnd(36, 42)}, ${rnd(14, 19)}%, ${rnd(77, 82)}%)`;
        for (const left of [x, x - S]) g.fillRect(left + 2, y + 2, 2 * t - 4, t - 4);
        for (let k = 0; k < 1200; k++) {
          g.fillStyle = `rgba(96,86,67,${rnd(0.025, 0.08)})`;
          g.fillRect((x + rnd(3, 2 * t - 6)) % S, y + rnd(3, t - 6), rnd(1.5, 6), rnd(1.5, 3));
        }
      }
    } else {
      meters = 2.0; // béton ciré / lissé minéral
      g.fillStyle = '#d9d6cf';
      g.fillRect(0, 0, S, S);
      for (let k = 0; k < 6500; k++) {
        g.fillStyle = `rgba(100,95,85,${rnd(0.015, 0.06)})`;
        g.fillRect(rnd(0, S), rnd(0, S), rnd(1.5, 5), rnd(1.5, 5));
      }
      // nuages de talochage subtils
      for (let k = 0; k < 48; k++) {
        const cx = rnd(0, S), cy = rnd(0, S), r = rnd(35, 110);
        const grd = g.createRadialGradient(cx, cy, 4, cx, cy, r);
        const tone = rnd(0, 1) > 0.5 ? '255,252,246' : '125,118,108';
        grd.addColorStop(0, `rgba(${tone},0.032)`);
        grd.addColorStop(1, `rgba(${tone},0)`);
        g.fillStyle = grd;
        g.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
    }

    const tex = new THREE.CanvasTexture(c);
    if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.maxAnisotropy;
    this._texCache[texKey] = { tex, meters };
    return this._texCache[texKey];
  }

  levelOffset(level = 0) {
    return LevelHeights.floorElevation(HOUSE_DATA.config, level);
  }

  getPbrMaps(texture, cacheKey) {
    this._pbrMapCache = this._pbrMapCache || {};
    const pbrKey = this.ecoMode ? `${cacheKey}:eco` : cacheKey;
    if (this._pbrMapCache[pbrKey]) return this._pbrMapCache[pbrKey];
    const source = texture.image;
    const size = 512;
    const mapSize = this.ecoMode ? 64 : size;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = mapSize;
    const cg = canvas.getContext('2d', { willReadFrequently: true });
    cg.drawImage(source, 0, 0, mapSize, mapSize);
    const pixels = cg.getImageData(0, 0, mapSize, mapSize), normal = cg.createImageData(mapSize, mapSize), rough = cg.createImageData(mapSize, mapSize);
    const lum = (x, y) => {
      const i = ((y + mapSize) % mapSize * mapSize + (x + mapSize) % mapSize) * 4;
      return (pixels.data[i] * 0.299 + pixels.data[i + 1] * 0.587 + pixels.data[i + 2] * 0.114) / 255;
    };
    for (let y = 0; y < mapSize; y++) for (let x = 0; x < mapSize; x++) {
      const i = (y * mapSize + x) * 4, dx = (lum(x + 1, y) - lum(x - 1, y)) * 2.1, dy = (lum(x, y + 1) - lum(x, y - 1)) * 2.1;
      const nx = -dx, ny = -dy, nz = 1, n = Math.hypot(nx, ny, nz);
      normal.data[i] = (nx / n * 0.5 + 0.5) * 255; normal.data[i + 1] = (ny / n * 0.5 + 0.5) * 255; normal.data[i + 2] = (nz / n * 0.5 + 0.5) * 255; normal.data[i + 3] = 255;
      const value = Math.max(130, Math.min(240, 214 - Math.abs(lum(x, y) - 0.5) * 44));
      rough.data[i] = rough.data[i + 1] = rough.data[i + 2] = value; rough.data[i + 3] = 255;
    }
    const nc = document.createElement('canvas'); nc.width = nc.height = mapSize; nc.getContext('2d').putImageData(normal, 0, 0);
    const rc = document.createElement('canvas'); rc.width = rc.height = mapSize; rc.getContext('2d').putImageData(rough, 0, 0);
    const normalMap = new THREE.CanvasTexture(nc), roughnessMap = new THREE.CanvasTexture(rc);
    [normalMap, roughnessMap].forEach(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = this.maxAnisotropy; });
    this._pbrMapCache[pbrKey] = { normalMap, roughnessMap };
    return this._pbrMapCache[pbrKey];
  }

  getWallTexture() {
    if (this._wallTexture) return this._wallTexture;
    const S = this.ecoMode ? 256 : 512;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#f6f4ef';
    g.fillRect(0, 0, S, S);
    // Grain minéral d'enduit à la chaux entièrement déterministe (pas de Math.random())
    let seed = 884123;
    const rnd = (a, b) => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return a + (b - a) * seed / 4294967296; };
    for (let k = 0; k < 56; k++) {
      const cx = rnd(0, S), cy = rnd(0, S), r = rnd(28, 92);
      const grd = g.createRadialGradient(cx, cy, 2, cx, cy, r);
      const light = rnd(0, 1) > 0.45;
      grd.addColorStop(0, light ? 'rgba(255,253,249,0.045)' : 'rgba(135,126,112,0.036)');
      grd.addColorStop(1, light ? 'rgba(255,253,249,0)' : 'rgba(135,126,112,0)');
      g.fillStyle = grd;
      g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    for (let i = 0; i < 4200; i++) {
      const v = rnd(0, 1) > 0.5 ? 255 : 96;
      g.fillStyle = `rgba(${v},${v - (v === 255 ? 0 : 4)},${v - (v === 255 ? 0 : 8)},${rnd(0.01, 0.042)})`;
      g.fillRect(rnd(0, S), rnd(0, S), rnd(1, 3), rnd(1, 3));
    }
    const tex = new THREE.CanvasTexture(c);
    if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 2);
    tex.anisotropy = this.maxAnisotropy;
    this._wallTexture = tex;
    return tex;
  }

  // Occlusion ambiante architecturale douce en pied de mur (0–18 cm) et jonction plafond (22 cm)
  applyWallContactAO(material, floorHeight, wallHeight) {
    // Niveaux de hauteurs différentes : sol et plafond du niveau choisis par altitude, dans le shader.
    const cfg = HOUSE_DATA.config;
    const perLevel = LevelHeights.normalize(cfg.levelHeights)
      ? LevelHeights.usedLevels(HOUSE_DATA).map(lv => [LevelHeights.floorElevation(cfg, lv), LevelHeights.wallHeight(cfg, lv)].map(v => v.toFixed(3)))
      : [];
    const levelGlsl = perLevel.length
      ? 'float _wh = uWallH; float _wy = max(vWallWorldY, 0.0); float _wf = 0.0;\n' +
        perLevel.map(([y, h]) => `if (_wy >= ${y} - 0.001) { _wf = ${y}; _wh = ${h}; }\n`).join('') + '_wy -= _wf;\n'
      : 'float _wh = uWallH; float _wy = mod(max(vWallWorldY, 0.0), uWallFloorH);\n';
    if (!material || typeof material !== 'object') return material;
    const fh = Math.max(2.4, Number(floorHeight) || 3.0);
    const wh = Math.max(2.0, Number(wallHeight) || 2.8);
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWallFloorH = { value: fh };
      shader.uniforms.uWallH = { value: wh };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vWallWorldY;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWallWorldY = (modelMatrix * vec4(transformed, 1.0)).y - modelMatrix[3].y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uWallFloorH;\nuniform float uWallH;\nvarying float vWallWorldY;')
        .replace('#include <dithering_fragment>',
          levelGlsl +
          'float _aoBot = mix(0.89, 1.0, smoothstep(0.0, 0.18, _wy));\n' +
          'float _aoTop = mix(0.92, 1.0, smoothstep(0.0, 0.22, max(0.0, _wh - _wy)));\n' +
          'gl_FragColor.rgb *= (_aoBot * _aoTop);\n' +
          '#include <dithering_fragment>');
    };
    material.customProgramCacheKey = () => `wall-ao-${fh.toFixed(2)}-${wh.toFixed(2)}-${perLevel.join('/')}`;
    return material;
  }

  // ---------------------------------------------------------------------------
  // SOLS
  // ---------------------------------------------------------------------------
  createFloors() {
    const baseGeo = new THREE.PlaneGeometry(40, 40);
    this.groundMaterial = new THREE.MeshStandardMaterial({ color: 0xF5F2EB, roughness: 0.95, metalness: 0.0 });
    const baseMesh = new THREE.Mesh(baseGeo, this.groundMaterial);
    baseMesh.rotation.x = -Math.PI / 2;
    baseMesh.position.y = -0.01;
    baseMesh.receiveShadow = true;
    this.groundMesh = baseMesh;
    this.scene.add(baseMesh);

    const grid = new THREE.GridHelper(30, 30, 0xbfb6a4, 0xded8cc);
    grid.position.y = 0.001;
    this.blueprintGrid = grid;
    this.scene.add(grid);

    const roughness = { parquet: 0.34, tiles: 0.18, stone: 0.8, concrete: 0.7 };

    // Une cage d'escalier sans nom sur le plan n'est pas une pièce : son sol manquerait et montrerait la pelouse.
    const underStairs = PlanGeometry.unnamedStairFloors(HOUSE_DATA);
    [...HOUSE_DATA.rooms, ...underStairs].forEach(room => {
      const levelY = this.levelOffset(room.level);
      const b = room.bounds;
      const w = b.xMax - b.xMin;
      const d = b.zMax - b.zMin;
      const cx = (b.xMin + b.xMax) / 2;
      const cz = (b.zMin + b.zMax) / 2;

      const base = this.getFloorTextureBase(room.floorType);
      const map = base.tex.clone();
      map.needsUpdate = true;
      map.repeat.setScalar(1 / base.meters);

      const pbr = this.getPbrMaps(base.tex, `floor-${room.floorType}`);
      const normalMap = pbr.normalMap.clone(), roughnessMap = pbr.roughnessMap.clone();
      normalMap.repeat.copy(map.repeat); roughnessMap.repeat.copy(map.repeat);
      const floorMat = new THREE.MeshStandardMaterial({
        map, normalMap, roughnessMap,
        normalScale: new THREE.Vector2(0.16, 0.16),
        roughness: roughness[room.floorType] || 0.6,
        metalness: room.floorType === 'tiles' ? 0.045 : room.floorType === 'parquet' ? 0.025 : 0.0,
        envMapIntensity: room.floorType === 'parquet' || room.floorType === 'tiles' ? 0.55 : 0.2,
        transparent: true, opacity: 0
      });

      let floorMesh, line;
      // Trémies percées dans le sol, quelle que soit la forme de la pièce et même si elles touchent un mur
      const wells = PlanGeometry.wellsAt(HOUSE_DATA.stairwells, Number(room.level) || 0)
        .filter(([[x0, z0], , [x1, z1]]) => x1 > b.xMin && x0 < b.xMax && z1 > b.zMin && z0 < b.zMax);
      if (wells.length) {
        const parts = PlanGeometry.region([PlanGeometry.roomPolygon(room)], wells);
        if (!parts.length) return; // pièce entièrement occupée par la trémie : pas de sol
        floorMesh = new THREE.Mesh(new THREE.ShapeGeometry(this.planShapes(parts)), floorMat);
        floorMesh.rotation.x = -Math.PI / 2; floorMesh.position.y = levelY + .005;
        line = new THREE.LineSegments(new THREE.EdgesGeometry(floorMesh.geometry), new THREE.LineBasicMaterial({ color: 0x34423a }));
        line.rotation.copy(floorMesh.rotation); line.position.copy(floorMesh.position);
      } else if (room.poly) {
        // Pièce polygonale : forme exacte (UV en mètres → répétition 1/m)
        const shape = new THREE.Shape(room.poly.map(p => new THREE.Vector2(p[0], -p[1])));
        floorMesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), floorMat);
        floorMesh.rotation.x = -Math.PI / 2;
        floorMesh.position.y = levelY + 0.005;
        const pts = room.poly.concat([room.poly[0]]).map(p => new THREE.Vector3(p[0], levelY + 0.01, p[1]));
        line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x1a2128 }));
      } else {
        const geometry = new THREE.PlaneGeometry(w, d);
        const uv = geometry.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
        floorMesh = new THREE.Mesh(geometry, floorMat);
        floorMesh.rotation.x = -Math.PI / 2;
        floorMesh.position.set(cx, levelY + 0.005, cz);
        // Liseré d'encre autour de chaque pièce (plan 2D)
        line = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.01, d)), new THREE.LineBasicMaterial({ color: 0x1a2128 }));
        line.position.set(cx, levelY + 0.01, cz);
      }
      floorMesh.receiveShadow = true;
      floorMesh.userData = { room };
      this.scene.add(floorMesh);
      this.finishFloorMeshes.push(floorMesh);
      this.scene.add(line);
      this.dimensionLines.push(line);
    });

    // Dalle intermédiaire sous les pièces d'étage, évidée par les trémies déclarées.
    const slabThickness = 0.18;
    const concrete = this.getFloorTextureBase('concrete');
    const concretePbr = this.getPbrMaps(concrete.tex, 'floor-concrete');
    const slabMat = new THREE.MeshStandardMaterial({ map: concrete.tex, normalMap: concretePbr.normalMap, roughnessMap: concretePbr.roughnessMap, roughness: 0.82, metalness: 0.01, normalScale: new THREE.Vector2(0.12, 0.12) });
    const foundationMat = slabMat.clone(); foundationMat.transparent = true; foundationMat.opacity = 0;
    const rooms = HOUSE_DATA.rooms || [], levelOf = item => Number(item.level) || 0;
    const plate = (parts, depth, material) => {
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(this.planShapes(parts), { depth, bevelEnabled: false, curveSegments: 1 }), material);
      mesh.rotation.x = -Math.PI / 2; mesh.castShadow = true; mesh.receiveShadow = true;
      this.scene.add(mesh);
      return mesh;
    };
    const ground = PlanGeometry.region([...rooms, ...underStairs].filter(room => !(levelOf(room) > 0)).map(PlanGeometry.roomPolygon));
    if (ground.length) {
      const mesh = plate(ground, 0.16, foundationMat);
      mesh.position.set(0, -0.2, 0); mesh.visible = false;
      this.foundationMeshes.push(mesh);
    }
    // Dalle d'étage : sous chaque pièce de l'étage ET au-dessus de chaque pièce fermée de l'étage inférieur.
    // Un espace oublié à l'étage (dégagement non dessiné) ne laisse ainsi plus de trou au plafond du dessous.
    // Une seule dalle par niveau, percée par ses trémies : deux plaques superposées scintilleraient.
    const pieces = PlanGeometry.wallPieces(HOUSE_DATA.walls);
    [...new Set(rooms.map(levelOf))].filter(level => level > 0).sort((a, b) => a - b).forEach(level => {
      const parts = PlanGeometry.slabParts(HOUSE_DATA, level, pieces);
      if (!parts.length) return;
      const mesh = plate(parts, slabThickness, slabMat);
      mesh.userData = { baseY: this.levelOffset(level) - slabThickness, nominalHeight: slabThickness, room: { level } };
      this.slabMeshes.push(mesh);
    });
    this.placeSlabs();
  }

  /** Contours du plan (x, z) → formes three.js couchées : y = −z. */
  planShapes(parts) {
    const points = loop => loop.map(([x, z]) => new THREE.Vector2(x, -z));
    return parts.map(({ outer, holes }) => {
      const shape = new THREE.Shape(points(outer));
      holes.forEach(hole => shape.holes.push(new THREE.Path(points(hole))));
      return shape;
    });
  }

  /** Parcelle, mur de clôture, portail, pavés et fosse septique en 3D (conditionnels à HOUSE_DATA.site). */
  createSiteVRD() {
    if (!HOUSE_DATA?.site || typeof SiteVrd === 'undefined') return;
    const site = SiteVrd.normalizeSite(HOUSE_DATA.site);
    if (!site) return;
    this.vrdGroup = new THREE.Group();
    const fenceMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d4, roughness: 0.86, transparent: true, opacity: 0 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0x6f6c64, roughness: 0.65, transparent: true, opacity: 0 });
    const gateMat = new THREE.MeshStandardMaterial({ color: 0x2c3438, roughness: 0.35, metalness: 0.72, transparent: true, opacity: 0 });
    const pavingMat = new THREE.MeshStandardMaterial({ color: 0xbeb5a4, roughness: 0.88, transparent: true, opacity: 0 });
    this.vrdMaterials = [fenceMat, capMat, gateMat, pavingMat];

    (site.paving || []).forEach(pv => {
      const w = pv.xMax - pv.xMin, d = pv.zMax - pv.zMin;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), pavingMat);
      mesh.position.set((pv.xMin + pv.xMax) / 2, 0.02, (pv.zMin + pv.zMax) / 2);
      mesh.receiveShadow = true;
      this.vrdGroup.add(mesh);
    });

    const fg = SiteVrd.fenceSegments(site);
    const h = site.fence.height, t = site.fence.thick;
    fg.segments.forEach(seg => {
      const dx = seg.to[0] - seg.from[0], dz = seg.to[1] - seg.from[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.05) return;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(len, h, t), fenceMat);
      wall.position.set((seg.from[0] + seg.to[0]) / 2, h / 2, (seg.from[1] + seg.to[1]) / 2);
      wall.rotation.y = -Math.atan2(dz, dx);
      wall.castShadow = true; wall.receiveShadow = true;
      this.vrdGroup.add(wall);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(len + 0.04, 0.06, t + 0.06), capMat);
      cap.position.set(wall.position.x, h + 0.03, wall.position.z);
      cap.rotation.y = wall.rotation.y;
      this.vrdGroup.add(cap);
    });
    if (fg.gate) {
      const dx = fg.gate.to[0] - fg.gate.from[0], dz = fg.gate.to[1] - fg.gate.from[1];
      const angle = -Math.atan2(dz, dx), gh = Math.min(2.1, h);
      [fg.gate.from, fg.gate.to].forEach(pt => {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(0.35, h + 0.15, 0.35), capMat);
        pil.position.set(pt[0], (h + 0.15) / 2, pt[1]);
        pil.castShadow = true;
        this.vrdGroup.add(pil);
      });
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(fg.gate.width - 0.12, gh - 0.15, 0.06), gateMat);
      leaf.position.set((fg.gate.from[0] + fg.gate.to[0]) / 2, gh / 2, (fg.gate.from[1] + fg.gate.to[1]) / 2);
      leaf.rotation.y = angle;
      leaf.castShadow = true;
      this.vrdGroup.add(leaf);
    }
    if (site.sanitation.septicTank) {
      const cover = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 1.4), capMat);
      cover.position.set(site.sanitation.x, 0.03, site.sanitation.z);
      cover.receiveShadow = true;
      this.vrdGroup.add(cover);
    }
    this.vrdGroup.visible = false;
    this.scene.add(this.vrdGroup);
  }

  // ---------------------------------------------------------------------------
  // MURS PROCÉDURAUX AVEC OUVERTURES MULTIPLES
  // ---------------------------------------------------------------------------
  createWalls() {
    const baseH = LevelHeights.wallHeight(HOUSE_DATA.config, 0);
    const floorH = LevelHeights.storeyHeight(HOUSE_DATA.config, 0);

    const wallTexture = this.getWallTexture();
    const wallPbr = this.getPbrMaps(wallTexture, 'plaster');
    this.wallPBRMaterial = this.applyWallContactAO(
      new THREE.MeshStandardMaterial({ color: 0xffffff, map: wallTexture, normalMap: wallPbr.normalMap, roughnessMap: wallPbr.roughnessMap, normalScale: new THREE.Vector2(0.09, 0.09), roughness: 0.84, metalness: 0.0 }),
      floorH, baseH
    );
    this.facadeMaterial = this.applyWallContactAO(this.wallPBRMaterial.clone(), floorH, baseH);
    this.facadeMaterial.userData.keepBatch = true;
    this.inkEdgeMaterial = new THREE.LineBasicMaterial({ color: 0x11161d });
    this.glassMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xb9cbd0, transparent: true, opacity: 0.28, roughness: 0.04, metalness: 0.06,
      reflectivity: 0.9, clearcoat: 1.0, clearcoatRoughness: 0.03, depthWrite: false
    });
    this.glassMaterial.userData = { isGlass: true, baseEnv: 1.15 };
    this.frameMaterial = new THREE.MeshStandardMaterial({ color: 0x35393f, roughness: 0.4, metalness: 0.48 });
    this.sillMaterial = new THREE.MeshStandardMaterial({ color: 0xe6e0d5, roughness: 0.62, metalness: 0.02 });

    const bb = HouseAuto.bbox(HOUSE_DATA);
    const pieces = PlanGeometry.wallPieces(HOUSE_DATA.walls);
    HOUSE_DATA.walls.forEach((w, index) => {
      if (!w.length) return;
      const side = w.type === 'ext' ? HouseAuto.exteriorSide(HOUSE_DATA, w, bb) : 0;
      const levelY = this.levelOffset(w.level);
      const H = LevelHeights.wallHeight(HOUSE_DATA.config, w.level);
      const p1 = new THREE.Vector2(w.from[0], w.from[1]);
      const dir = new THREE.Vector2(w.to[0] - w.from[0], w.to[1] - w.from[1]).normalize();
      const angle = Math.atan2(dir.y, dir.x);
      const t = w.thick;

      // Aux angles, chaque tronçon s'arrête sur la coupe partagée avec le mur voisin (PlanGeometry)
      PlanGeometry.wallSolids(w, pieces[index], H)
        .forEach(({ span, y, height }) => this.buildWallSection(p1, dir, span, angle, t, height, levelY + y, side));
      w.openings.forEach(op => {
        if (op.type !== 'window' && op.type !== 'bay') return;
        const s = op.at - op.w / 2;
        this.buildGlassSection(p1, dir, s, op.w, angle, op.h, levelY + op.sill);
        this.buildWindowFrame(p1, dir, s, op.w, angle, op.h, op.sill, t, levelY, side);
      });
    });
  }

  // Ajoute une boîte qui s'élève avec setElevation (et collision optionnelle)
  addElevated(geo, material, x, z, baseY, height, rotY = 0, opts = {}) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = opts.castShadow !== false;
    mesh.receiveShadow = true;
    mesh.position.set(x, baseY + height / 2, z);
    mesh.rotation.y = rotY;
    mesh.userData = { baseY, nominalHeight: height, collide: opts.collide !== false };
    this.scene.add(mesh);
    this.wallMeshes.push(mesh);
    if (opts.edges !== false) {
      const edgeLine = new THREE.LineSegments(opts.edgeGeometry || new THREE.EdgesGeometry(geo), this.inkEdgeMaterial);
      mesh.add(edgeLine);
      this.wallEdges.push(edgeLine);
    }
    return mesh;
  }

  alongWall(startP2, dirNorm, dist) {
    return { x: startP2.x + dirNorm.x * dist, z: startP2.y + dirNorm.y * dist };
  }

  /**
   * Volume d'un tronçon de mur, extrémités coupées suivant `span`, centré sur l'abscisse `centre`.
   * `spread` élargit la section (plinthe) en prolongeant les mêmes lignes de coupe.
   */
  wallSectionGeometry(span, centre, thickness, height, spread = 0) {
    const width = Math.max(...span.end.points.map(p => p[0])) - Math.min(...span.start.points.map(p => p[0]));
    // Deux segments en profondeur : la rangée centrale porte la pointe des jonctions à trois murs et plus
    const geometry = new THREE.BoxGeometry(width, height, thickness + spread, 1, 1, 2);
    const k = (thickness + spread) / thickness, position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const row = Math.round(position.getZ(i) / (thickness + spread) * 2) + 1; // 0, 1, 2 : nu négatif, axe, nu positif
      const { points } = position.getX(i) < 0 ? span.start : span.end, mid = points[1];
      position.setX(i, mid[0] + (points[row][0] - mid[0]) * k - centre);
      position.setZ(i, mid[1] + (points[row][1] - mid[1]) * k);
    }
    return geometry;
  }

  /** Traits d'encre d'un tronçon : pas de trait sur les coupes internes entre deux murs. */
  wallSectionEdges(span, centre, height) {
    const lines = [], h = height / 2;
    const add = (a, b, ya, yb) => lines.push(a[0] - centre, ya, a[1], b[0] - centre, yb, b[1]);
    [0, 2].forEach(row => [-h, h].forEach(y => add(span.start.points[row], span.end.points[row], y, y)));
    [span.start, span.end].forEach(cut => {
      [0, 2].forEach((row, i) => { if (cut.edges[i]) add(cut.points[row], cut.points[row], -h, h); });
      if (!cut.joined) [-h, h].forEach(y => add(cut.points[0], cut.points[2], y, y));
    });
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  }

  buildWallSection(startP2, dirNorm, span, angle, thickness, height, yOffset, facadeSide) {
    const centre = (span.start.points[1][0] + span.end.points[1][0]) / 2;
    const p = this.alongWall(startP2, dirNorm, centre);
    const box = this.wallSectionGeometry(span, centre, thickness, height);
    const wall = this.addElevated(box, this.wallPBRMaterial, p.x, p.z, yOffset, height, -angle, { edgeGeometry: this.wallSectionEdges(span, centre, height) });
    wall.userData.section = { span, centre, thickness };
    if (!facadeSide) return wall;

    // Séparer uniquement la face extérieure sans géométrie superposée ; les deux
    // matériaux restent fusionnables dans des lots statiques distincts.
    const face = box.groups[facadeSide > 0 ? 4 : 5]; // normales locales +Z / -Z
    const indices = Array.from(box.index.array);
    const skin = box.clone();
    skin.setIndex(indices.splice(face.start, face.count));
    box.setIndex(indices);
    box.clearGroups();
    skin.clearGroups();
    const uv = skin.attributes.uv, positions = skin.attributes.position;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, centre + positions.getX(i), yOffset + height / 2 + positions.getY(i));
    }
    this.addElevated(skin, this.facadeMaterial, p.x, p.z, yOffset, height, -angle, { edges: false, collide: false });
    return wall;
  }

  buildGlassSection(startP2, dirNorm, offsetAlong, length, angle, height, yOffset) {
    const p = this.alongWall(startP2, dirNorm, offsetAlong + length / 2);
    return this.addElevated(new THREE.BoxGeometry(length, height, 0.02), this.glassMaterial, p.x, p.z, yOffset, height, -angle,
      { edges: false, castShadow: false });
  }

  buildWindowFrame(startP2, dirNorm, s, w, angle, h, sill, thick, levelY = 0, exteriorSide = 0) {
    const f = 0.055, depth = Math.min(0.09, thick);
    const sash = 0.028, sashDepth = depth * 0.52;
    const mat = this.frameMaterial;
    const opt = { edges: false, collide: false };
    const at = (d) => this.alongWall(startP2, dirNorm, d);
    // Dormants extérieurs (montants gauche / droit + traverses haute / basse)
    let p = at(s + f / 2);
    this.addElevated(new THREE.BoxGeometry(f, h, depth), mat, p.x, p.z, levelY + sill, h, -angle, opt);
    p = at(s + w - f / 2);
    this.addElevated(new THREE.BoxGeometry(f, h, depth), mat, p.x, p.z, levelY + sill, h, -angle, opt);
    p = at(s + w / 2);
    this.addElevated(new THREE.BoxGeometry(w, f, depth), mat, p.x, p.z, levelY + sill + h - f, f, -angle, opt);
    this.addElevated(new THREE.BoxGeometry(w, f, depth), mat, p.x, p.z, levelY + sill, f, -angle, opt);

    // Ouvrant intérieur en retrait pour la lecture architecturale des châssis
    const innerW = Math.max(0.1, w - 2 * f);
    const innerH = Math.max(0.1, h - 2 * f);
    if (innerW > 0.16 && innerH > 0.24) {
      let sp = at(s + f + sash / 2);
      this.addElevated(new THREE.BoxGeometry(sash, innerH, sashDepth), mat, sp.x, sp.z, levelY + sill + f, innerH, -angle, opt);
      sp = at(s + w - f - sash / 2);
      this.addElevated(new THREE.BoxGeometry(sash, innerH, sashDepth), mat, sp.x, sp.z, levelY + sill + f, innerH, -angle, opt);
      this.addElevated(new THREE.BoxGeometry(innerW, sash, sashDepth), mat, p.x, p.z, levelY + sill + h - f - sash, sash, -angle, opt);
      this.addElevated(new THREE.BoxGeometry(innerW, sash, sashDepth), mat, p.x, p.z, levelY + sill + f, sash, -angle, opt);
    }

    // Meneaux verticaux : 2 vantaux (>= 0,90 m) ou 3 vantaux coulissants (>= 2,20 m)
    if (w >= 2.2) {
      for (const frac of [1 / 3, 2 / 3]) {
        const mp = at(s + w * frac);
        this.addElevated(new THREE.BoxGeometry(0.045, innerH, depth * 0.85), mat, mp.x, mp.z, levelY + sill + f, innerH, -angle, opt);
      }
    } else if (w >= 0.9) {
      this.addElevated(new THREE.BoxGeometry(0.04, innerH, depth * 0.82), mat, p.x, p.z, levelY + sill + f, innerH, -angle, opt);
    }

    // Appui de fenêtre en pierre claire débordant côté façade pour toutes les fenêtres sur allège
    if (sill > 0.15 && this.sillMaterial) {
      const sillH = 0.045;
      const sillW = w + 0.10;
      const extProj = exteriorSide ? 0.04 : 0.02;
      const sillD = thick + extProj + 0.02;
      const nx = -dirNorm.y, nz = dirNorm.x;
      const shift = exteriorSide ? exteriorSide * (extProj - 0.02) / 2 : 0;
      this.addElevated(
        new THREE.BoxGeometry(sillW, sillH, sillD),
        this.sillMaterial,
        p.x + nx * shift,
        p.z + nz * shift,
        levelY + Math.max(0.01, sill - sillH * 0.55),
        sillH,
        -angle,
        opt
      );
    }
  }

  // Halos diffus de contact pour les soubassements et les appuis : AO légère sans post-process.
  contactShadowMaterial() {
    if (this._contactShadowMaterial) return this._contactShadowMaterial;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(27,25,20,.48)');
    gradient.addColorStop(.55, 'rgba(27,25,20,.2)');
    gradient.addColorStop(1, 'rgba(27,25,20,0)');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 128, 128);
    const texture = new THREE.CanvasTexture(canvas);
    this._contactShadowMaterial = new THREE.MeshBasicMaterial({ map: texture, color: 0x8b806c, transparent: true, opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, side: THREE.DoubleSide });
    return this._contactShadowMaterial;
  }

  createContactPatch(parent, width, depth, x, y, z, rotationY = 0, opacity = 0.72) {
    const material = this.contactShadowMaterial();
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material);
    patch.rotation.order = 'YXZ';
    patch.rotation.set(-Math.PI / 2, rotationY, 0);
    patch.position.set(x, y, z);
    patch.material = material.clone();
    patch.material.opacity = opacity;
    patch.renderOrder = 1;
    patch.userData.nominalY = y;
    if (parent) parent.add(patch); else { this.scene.add(patch); this.furnitureMeshes.push(patch); }
    return patch;
  }

  createArchitecturalContactShadows() {
    (HOUSE_DATA.walls || []).forEach(wall => {
      const dx = wall.to[0] - wall.from[0], dz = wall.to[1] - wall.from[1];
      const length = Math.hypot(dx, dz);
      if (length < 0.5) return;
      const levelY = this.levelOffset(wall.level);
      this.createContactPatch(null, length + 0.12, 0.11,
        (wall.from[0] + wall.to[0]) / 2, levelY + 0.012,
        (wall.from[1] + wall.to[1]) / 2, -Math.atan2(dz, dx), 0.58);
    });
    (HOUSE_DATA.columns || []).forEach(column => {
      const y = this.levelOffset(column.level) + 0.01;
      this.createContactPatch(null, column.base + 0.22, column.base + 0.22, column.x, y, column.z, 0, 0.8);
    });
  }

  // ---------------------------------------------------------------------------
  // COLONNES DU PORCHE & POTEAU DE TERRASSE
  // ---------------------------------------------------------------------------
  createColumns() {
    this.columnMaterial = new THREE.MeshStandardMaterial({ color: 0xf2eee6, roughness: 0.7 });
    (HOUSE_DATA.columns || []).forEach(c => {
      const H = LevelHeights.wallHeight(HOUSE_DATA.config, c.level);
      const baseH = 0.15, capH = 0.15, levelY = this.levelOffset(c.level);
      const parts = PlanGeometry.columnParts(c);
      if (parts.length > 1) { // poteau jumelé : deux montants droits, sans base ni chapiteau
        parts.forEach(r => this.addElevated(new THREE.BoxGeometry(r.w, H, r.d), this.columnMaterial, r.x, r.z, levelY, H));
        return;
      }
      this.addElevated(new THREE.BoxGeometry(c.base, baseH, c.base), this.columnMaterial, c.x, c.z, levelY, baseH);
      this.addElevated(new THREE.BoxGeometry(c.size, H - baseH - capH, c.size), this.columnMaterial, c.x, c.z, levelY + baseH, H - baseH - capH);
      this.addElevated(new THREE.BoxGeometry(c.capital, capH, c.capital), this.columnMaterial, c.x, c.z, levelY + H - capH, capH);
    });
  }

  // ---------------------------------------------------------------------------
  // AUVENT DU PORCHE & PERGOLA DE TERRASSE (fondu en fin d'élévation)
  // ---------------------------------------------------------------------------
  createCanopies() {
    this.canopyGroup = new THREE.Group();
    (HOUSE_DATA.canopies || []).forEach(cn => {
      const mat = new THREE.MeshStandardMaterial({ color: cn.color, roughness: 0.7, transparent: true, opacity: 0 });
      this.canopyMaterials.push(mat);
      const w = cn.xMax - cn.xMin, d = cn.zMax - cn.zMin;
      const cx = (cn.xMin + cn.xMax) / 2, cz = (cn.zMin + cn.zMax) / 2, levelY = this.levelOffset(cn.level), canopyY = (cn.y || 0) + levelY;
      const add = (geo, x, y, z, rotationX = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.x = rotationX;
        m.userData.explodeBaseY = y;
        m.userData.level = Number(cn.level) || 0;
        m.userData.explodable = cn.type === 'slab' || cn.type === 'hip';
        m.castShadow = true;
        m.receiveShadow = true;
        this.canopyGroup.add(m);
      };
      if (cn.type === 'hip' && cn.faces && cn.vertices) {
        // Project coordinates: x/z in metres, height above the eaves.
        const triangles = [];
        for (const face of cn.faces) for (let i = 1; i < face.length - 1; i++) {
          triangles.push(...cn.vertices[face[0]], ...cn.vertices[face[i]], ...cn.vertices[face[i + 1]]);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(triangles, 3));
        geo.computeVertexNormals(); mat.side = THREE.DoubleSide; add(geo, 0, canopyY, 0);
      } else if (cn.type === 'hip') {
        const a = [-w/2,0,-d/2], b = [w/2,0,-d/2], c = [w/2,0,d/2], e = [-w/2,0,d/2];
        // Faîtage dans le sens le plus long (avant : toujours en profondeur, d'où une pyramide si w > d).
        const rise = cn.rise || Math.tan(27 * Math.PI / 180) * Math.min(w, d) / 2;
        const geo = new THREE.BufferGeometry();
        if (w > d) {
          const half = (w - d) / 2, wR = [-half, rise, 0], eR = [half, rise, 0];
          geo.setAttribute('position', new THREE.Float32BufferAttribute([a,wR,eR,a,eR,b, e,eR,wR,e,c,eR, a,e,wR, b,eR,c].flat(), 3));
        } else {
          const ridge = (d - w) / 2, n = [0, rise, -ridge], s = [0, rise, ridge];
          geo.setAttribute('position',new THREE.Float32BufferAttribute([a,n,b,b,n,s,b,s,c,c,s,e,e,s,n,e,n,a].flat(),3));
        }
        geo.computeVertexNormals(); mat.side = THREE.DoubleSide; add(geo,cx,canopyY,cz);
      } else if (cn.type === 'slab' && Array.isArray(cn.poly) && cn.poly.length >= 3) {
        const shape = new THREE.Shape();
        cn.poly.forEach((p, i) => i ? shape.lineTo(p[0], -p[1]) : shape.moveTo(p[0], -p[1]));
        shape.closePath();
        add(new THREE.ExtrudeGeometry(shape, { depth: cn.thick, bevelEnabled: false, curveSegments: 1 }), 0, canopyY, 0, -Math.PI / 2);
      } else if (cn.type === 'slab') {
        add(new THREE.BoxGeometry(w, cn.thick, d), cx, canopyY + cn.thick / 2, cz);
      } else {
        // poutres de rive + lames
        add(new THREE.BoxGeometry(w, 0.12, 0.1), cx, canopyY, cn.zMin + 0.05);
        add(new THREE.BoxGeometry(w, 0.12, 0.1), cx, canopyY, cn.zMax - 0.05);
        add(new THREE.BoxGeometry(0.1, 0.12, d), cn.xMin + 0.05, canopyY, cz);
        for (let x = cn.xMin + 0.15; x < cn.xMax - 0.1; x += cn.gap) {
          add(new THREE.BoxGeometry(cn.slat, 0.14, d), x, canopyY + 0.13, cz);
        }
      }
    });
    // Arcs, pignons, balcons et colonnes de façade : ils apparaissent avec la toiture.
    if (typeof FacadeElements !== 'undefined') {
      FacadeElements.meshes(THREE, HOUSE_DATA, { transparent: true }).forEach(mesh => {
        this.canopyMaterials.push(mesh.material);
        // Vue éclatée : chaque élément suit l'étage où il commence ; un pignon posé sur les murs suit la toiture
        mesh.geometry.computeBoundingBox();
        const foot = mesh.geometry.boundingBox.min.y, top = Math.max(...LevelHeights.usedLevels(HOUSE_DATA));
        const eaves = this.levelOffset(top) + LevelHeights.wallHeight(HOUSE_DATA.config, top);
        Object.assign(mesh.userData, { explodeBaseY: mesh.position.y, explodable: foot > eaves - 0.05,
          level: Math.min(top, LevelHeights.levelAt(HOUSE_DATA.config, foot + 0.25)) });
        this.canopyGroup.add(mesh);
      });
    }
    this.canopyGroup.visible = false;
    this.scene.add(this.canopyGroup);
  }

  // ---------------------------------------------------------------------------
  // MOBILIER
  // ---------------------------------------------------------------------------
  createFurniture() {
    // Un escalier à retour par trémie d'étage, pour tout projet (la trémie doit être assez grande).
    const fits = window.HouseAuto?.stairFits || (() => true);
    const wells = (HOUSE_DATA.stairwells || []).filter(fits);
    (HOUSE_DATA.stairwells || []).filter(s => !fits(s)).forEach(s => console.warn('Trémie trop petite pour un escalier à retour :', s));
    this.stairPath = null;
    wells.forEach(well => {
      const first = this.stairPath, firstType = this.stairType, firstSteps = this.stairSteps, firstLevel = this.stairLevel;
      this.createStair(well);
      if (first) { this.stairPath = first; this.stairType = firstType; this.stairSteps = firstSteps; this.stairLevel = firstLevel; } // « Prendre l’escalier » suit le premier escalier
    });
    // Les marches posées à la main comme mobilier font doublon avec un escalier construit dans la même trémie.
    const inWell = item => wells.some(s => item.x >= s.xMin - 0.3 && item.x <= s.xMax + 0.3 && item.z >= s.zMin - 0.3 && item.z <= s.zMax + 0.3);
    HOUSE_DATA.furniture.forEach(item => {
      if (item.model === 'step' && inWell(item)) return;
      const levelY = this.levelOffset(item.level);
      // Mobilier composé (realism.js) si disponible pour ce type
      const comp = this.buildComposite ? this.buildComposite(item) : null;
      if (comp) {
        comp.position.y += levelY;
        comp.userData.nominalY = (comp.userData.nominalY || 0) + levelY;
        this.scene.add(comp);
        this.furnitureMeshes.push(comp);
        return;
      }
      const geo = new THREE.BoxGeometry(item.w, item.h, item.d);
      const mat = new THREE.MeshStandardMaterial({
        color: item.color,
        roughness: 0.6,
        metalness: 0.05,
        transparent: !!item.transparent,
        opacity: item.opacity || 1.0,
        wireframe: !!item.wireframe
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(item.x, item.y + levelY, item.z);
      if (item.dims === 'local') mesh.rotation.y = item.rotY || 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      this.furnEdgeMaterial = this.furnEdgeMaterial || new THREE.LineBasicMaterial({ color: 0x222a33, opacity: 0.5, transparent: true });
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(geo), this.furnEdgeMaterial);
      mesh.add(line);

      mesh.userData = { nominalY: item.y + levelY, item };
      this.scene.add(mesh);
      this.furnitureMeshes.push(mesh);
    });
  }

  /**
   * Escalier d'une trémie (droit, à retour ou quart tournant) d'après HouseAuto.stairGeometry :
   * marches bois, paliers, garde-corps acier côté vide, et trajectoire de « Prendre l'escalier ».
   */
  createStair(s) {
    const group = new THREE.Group();
    const fh = LevelHeights.storeyHeight(HOUSE_DATA.config, (Number(s.level) || 1) - 1);
    const g = HouseAuto.stairGeometry(s, fh);
    const base = this.levelOffset(g.lower);
    const wood = new THREE.MeshStandardMaterial({ color: 0xceab80, map: this.getFloorTextureBase('parquet').tex, roughness: .52 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x485449, metalness: .48, roughness: .38 });
    const plaster = new THREE.MeshStandardMaterial({ color: 0xf1ede4, roughness: .9 });
    const v = (x, y, z) => new THREE.Vector3(x, y, z);
    const box = (w, h, d, x, y, z, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; group.add(m); return m; };
    const bar = (a, b, size) => { const delta = b.clone().sub(a), mid = a.clone().lerp(b, .5); const m = box(size, delta.length(), size, mid.x, mid.y, mid.z, steel); m.quaternion.setFromUnitVectors(v(0, 1, 0), delta.normalize()); };
    const wellX = (s.xMin + s.xMax) / 2, wellZ = (s.zMin + s.zMax) / 2;
    // Marche tournante : polygone extrudé de 9 cm (dessus à la hauteur de la marche).
    const polyStep = (r, y) => {
      const shape = new THREE.Shape();
      r.poly.forEach((p, i) => i ? shape.lineTo(p[0], -p[1]) : shape.moveTo(p[0], -p[1]));
      shape.closePath();
      const m = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: .09, bevelEnabled: false, curveSegments: 1 }), wood);
      m.rotation.x = -Math.PI / 2; m.position.set(0, y - .09, 0); m.castShadow = m.receiveShadow = true; group.add(m);
    };
    g.flights.forEach(flight => {
      const treads = flight.treads;
      if (flight.helical) {
        // Poteau central sur toute la hauteur, garde-corps hélicoïdal sur le bord extérieur.
        const c = flight.centre;
        box(.12, g.rise + .95, .12, c.x, base + (g.rise + .95) / 2, c.z, steel);
        let prev = null;
        treads.forEach((r, i) => {
          polyStep(r, base + r.y);
          const mid = r.poly[3]; // milieu de l'arc extérieur
          const dx = c.x - mid[0], dz = c.z - mid[1], l = Math.hypot(dx, dz) || 1;
          const post = v(mid[0] + dx / l * .05, base + r.y, mid[1] + dz / l * .05);
          if (i % 2 === 0 || i === treads.length - 1) bar(post, post.clone().add(v(0, .91, 0)), .03);
          const rail = post.clone().add(v(0, .91, 0));
          if (prev) bar(prev, rail, .045);
          prev = rail;
        });
        return;
      }
      if (flight.winder) {
        // Marches dansantes, noyau (poteau) à l'angle intérieur.
        treads.forEach(r => polyStep(r, base + r.y));
        const p = flight.pivot, top = treads[treads.length - 1].y;
        box(.1, top + .95, .1, p.x, base + (top + .95) / 2, p.z, steel);
        return;
      }
      const runsAlongX = Math.abs(treads[0].xMin - treads[treads.length - 1].xMin) > Math.abs(treads[0].zMin - treads[treads.length - 1].zMin);
      const posts = [];
      treads.forEach((r, i) => {
        const w = r.xMax - r.xMin, d = r.zMax - r.zMin, cx = (r.xMin + r.xMax) / 2, cz = (r.zMin + r.zMax) / 2, y = base + r.y;
        box(w + (runsAlongX ? .008 : 0), .09, d + (runsAlongX ? 0 : .008), cx, y - .045, cz, wood);
        // AO de contact très douce sous le nez de chaque marche, complémentaire aux ombres PCF.
        this.createContactPatch(group, w * 0.9, d * 0.9, cx, y + 0.006, cz, 0, 0.3);
        // Garde-corps côté vide : le bord de la marche le plus proche du centre de la trémie.
        const edge = runsAlongX
          ? v(cx, y, Math.abs(r.zMin - wellZ) < Math.abs(r.zMax - wellZ) ? r.zMin + .045 : r.zMax - .045)
          : v(Math.abs(r.xMin - wellX) < Math.abs(r.xMax - wellX) ? r.xMin + .045 : r.xMax - .045, y, cz);
        const last = treads.length - 1;
        if (i === 0 || i === last || i === Math.round(last / 2)) bar(edge, edge.clone().add(v(0, .91, 0)), .032);
        if (i === 0 || i === last) posts.push(edge);
      });
      // Paillasse : dessous plein de la volée (aucun jour entre les marches, pièce possible sous l'escalier).
      const r0 = treads[0], r1 = treads[treads.length - 1], drop = .3;
      const mid = k => [(r0[k + 'Min'] + r0[k + 'Max']) / 2, (r1[k + 'Min'] + r1[k + 'Max']) / 2];
      const [ax, bx] = mid('x'), [az, bz] = mid('z');
      const run = runsAlongX ? Math.abs(bx - ax) : Math.abs(bz - az), climb = r1.y - r0.y;
      const treadLen = runsAlongX ? r0.xMax - r0.xMin : r0.zMax - r0.zMin;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(run, climb) + treadLen, .14, (runsAlongX ? r0.zMax - r0.zMin : r0.xMax - r0.xMin) - .01), plaster);
      slab.rotation.order = 'YXZ';
      slab.rotation.y = -Math.atan2(bz - az, bx - ax);
      slab.rotation.z = Math.atan2(climb, run);
      slab.position.set((ax + bx) / 2, base + Math.max((r0.y + r1.y) / 2 - drop, .12), (az + bz) / 2);
      slab.castShadow = slab.receiveShadow = true; group.add(slab);
      // Contremarches.
      treads.forEach((r, i) => {
        const prev = i ? treads[i - 1].y : r.y - climb / Math.max(1, treads.length - 1), h = r.y - prev - .05;
        if (h <= .02) return;
        const first = treads[Math.min(i + 1, treads.length - 1)], from = treads[Math.max(0, i - 1)];
        const up = runsAlongX ? Math.sign(first.xMin - from.xMin) : Math.sign(first.zMin - from.zMin);
        if (runsAlongX) box(.02, h, r.zMax - r.zMin, up > 0 ? r.xMin + .01 : r.xMax - .01, base + prev + h / 2, (r.zMin + r.zMax) / 2, plaster);
        else box(r.xMax - r.xMin, h, .02, (r.xMin + r.xMax) / 2, base + prev + h / 2, up > 0 ? r.zMin + .01 : r.zMax - .01, plaster);
      });
      for (const dy of [-.14, .91]) bar(...posts.map(p => p.clone().add(v(0, dy, 0))), dy < 0 ? .14 : .052);
    });
    g.landings.forEach(r => box(r.xMax - r.xMin, .14, r.zMax - r.zMin, (r.xMin + r.xMax) / 2, base + r.y - .07, (r.zMin + r.zMax) / 2, wood));
    this.stairPath = g.path.map(p => v(p.x, base + p.y, p.z));
    this.stairType = g.type;
    this.stairSteps = g.risers;
    this.stairLevel = g.upper;
    group.userData.nominalY = 0; group.userData.level = g.lower; this.scene.add(group); this.furnitureMeshes.push(group);
  }
  // Compatibilité : ancien nom.
  createReturnStair(s) { this.createStair(s); }

  // ---------------------------------------------------------------------------
  // PORTES : arcs de débattement (plan 2D) + vantaux entrouverts (3D)
  // ---------------------------------------------------------------------------
  createDoors() {
    this.annotationGroup = this.annotationGroup || new THREE.Group();
    const arcMat = new THREE.LineBasicMaterial({ color: 0x2b3440 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0xa88560, roughness: 0.55 });
    const entryMat = new THREE.MeshStandardMaterial({ color: 0x5b3e28, roughness: 0.45 });
    const geometry = typeof DoorGeometry !== 'undefined' ? DoorGeometry : null;

    (HOUSE_DATA.walls || []).forEach(w => {
      const levelY = this.levelOffset(w.level);
      const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1], length = Math.hypot(dx, dz);
      if (length < 0.05) return;
      const ux = dx / length, uz = dz / length, nx = -uz, nz = ux;

      (w.openings || []).filter(op => op.type === 'door').forEach(opening => PlanGeometry.doorPanels(opening).forEach(op => {
        const pose = geometry?.leafPose(w, op);
        if (!pose) return;
        const hLeaf = Math.max(0.5, pose.height - 0.02);
        const hinge = pose.hinge;

        // Arc réel du débattement et vantail monté sur un groupe pivot placé à la paumelle.
        const pts = [];
        for (let i = 0; i <= 24; i++) {
          const angle = pose.angle * i / 24;
          const vx = ux * pose.sign * Math.cos(angle) + nx * pose.side * Math.sin(angle);
          const vz = uz * pose.sign * Math.cos(angle) + nz * pose.side * Math.sin(angle);
          pts.push(new THREE.Vector3(hinge.x + vx * pose.width, levelY + 0.03, hinge.z + vz * pose.width));
        }
        pts.push(new THREE.Vector3(hinge.x, levelY + 0.03, hinge.z));
        this.annotationGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), arcMat));

        const pivot = new THREE.Group();
        pivot.position.set(hinge.x, levelY, hinge.z);
        pivot.rotation.y = pose.rotationY;
        const leaf = new THREE.Mesh(
          new THREE.BoxGeometry(pose.leafWidth, hLeaf, 0.04),
          w.type === 'ext' && pose.width >= 1 ? entryMat : leafMat
        );
        leaf.position.set(pose.leafWidth / 2, hLeaf / 2, 0);
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        pivot.add(leaf);
        pivot.userData = {
          nominalY: levelY,
          item: { name: 'Porte battante', level: w.level, decor: true },
          isDoorPivot: true,
          hinge: { ...hinge },
          opening
        };
        this.scene.add(pivot);
        this.furnitureMeshes.push(pivot);
      }));
    });
  }

  // Gabarits visuels indicatifs, distincts d'une vérification de conformité ou de circulation.
  createClearanceGuides() {
    this.clearanceGroup = new THREE.Group();
    const material = new THREE.LineBasicMaterial({ color: 0xB38646, transparent: true, opacity: 0.78, depthTest: false });
    const buffer = 0.90; // bande de 90 cm théorique autour de l'empreinte, non vérifiée contre murs ou obstacles
    (HOUSE_DATA.furniture || []).filter(item => ['bed', 'diningTable', 'sofa'].includes(item.model)).forEach(item => {
      const halfW = Math.max(0.15, Number(item.w) || 0.8) / 2 + buffer;
      const halfD = Math.max(0.15, Number(item.d) || 0.8) / 2 + buffer;
      const angle = item.dims === 'local' ? Number(item.rotY) || 0 : 0;
      const c = Math.cos(angle), s = Math.sin(angle), y = this.levelOffset(item.level) + 0.025;
      const points = [[-halfW,-halfD],[halfW,-halfD],[halfW,halfD],[-halfW,halfD]].map(([x,z]) =>
        new THREE.Vector3(item.x + x*c + z*s, y, item.z - x*s + z*c));
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), material);
      line.renderOrder = 3;
      this.clearanceGroup.add(line);
    });
    // Arcs de portes déjà présents dans le plan : redessinés en bronze comme repère de débattement.
    (HOUSE_DATA.walls || []).forEach(w => {
      const levelY = this.levelOffset(w.level) + 0.03;
      const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1], length = Math.hypot(dx, dz) || 1;
      const ux = dx / length, uz = dz / length, nx = -uz, nz = ux;
      (w.openings || []).filter(op => op.type === 'door').flatMap(PlanGeometry.doorPanels).forEach(op => {
        const hingeEnd = op.hinge === 'end', sign = hingeEnd ? -1 : 1, side = op.side || 1;
        const hx = hingeEnd ? op.at + op.w / 2 : op.at - op.w / 2;
        const hxw = w.from[0] + ux * hx, hzw = w.from[1] + uz * hx;
        const arc = [];
        for (let i = 0; i <= 20; i++) {
          const a = i / 20 * Math.PI / 2;
          const vx = ux * sign * Math.cos(a) + nx * side * Math.sin(a);
          const vz = uz * sign * Math.cos(a) + nz * side * Math.sin(a);
          arc.push(new THREE.Vector3(hxw + vx * op.w, levelY, hzw + vz * op.w));
        }
        this.clearanceGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(arc), material));
      });
    });
    this.clearanceGroup.visible = false;
    this.scene.add(this.clearanceGroup);
  }

  setClearanceGuides(visible) {
    this.clearanceGuidesVisible = Boolean(visible);
    if (this.clearanceGroup) this.clearanceGroup.visible = this.clearanceGuidesVisible;
    return this.clearanceGuidesVisible;
  }

  // ---------------------------------------------------------------------------
  // COTES & TEXTES DU PLAN 2D
  // ---------------------------------------------------------------------------
  makeTextPlane(lines, heightM, opts = {}) {
    const fontPx = 64;
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    const fonts = lines.map((l, i) => `${i === 0 ? (opts.weight || 700) : 500} ${i === 0 ? fontPx : fontPx * 0.62}px Inter, Arial, sans-serif`);
    let maxW = 0;
    lines.forEach((l, i) => { g.font = fonts[i]; maxW = Math.max(maxW, g.measureText(l).width); });
    const lineH = [fontPx * 1.15, fontPx * 0.8];
    const totalH = lines.reduce((s, l, i) => s + lineH[Math.min(i, 1)], 0);
    c.width = Math.ceil(maxW + 24);
    c.height = Math.ceil(totalH + 16);
    let y = 8;
    lines.forEach((l, i) => {
      g.font = fonts[i];
      g.fillStyle = i === 0 ? (opts.color || '#1a2128') : (opts.subColor || '#5b6470');
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.fillText(l, c.width / 2, y);
      y += lineH[Math.min(i, 1)];
    });
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = this.maxAnisotropy;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    this.labelMaterials.push(mat);
    const hM = heightM * (totalH / lineH[0]);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(hM * c.width / c.height, hM), mat);
    mesh.renderOrder = 2;
    return mesh;
  }

  createBlueprintAnnotations() {
    this.annotationGroup = this.annotationGroup || new THREE.Group();
    const lineMat = new THREE.LineBasicMaterial({ color: 0x4a5568 });

    HOUSE_DATA.dimensions.forEach(dim => {
      const p1 = new THREE.Vector3(dim.from[0], 0.04, dim.from[2]);
      const p2 = new THREE.Vector3(dim.to[0], 0.04, dim.to[2]);
      this.annotationGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([p1, p2]), lineMat));
      [p1, p2].forEach(p => {
        this.annotationGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(p.x - 0.15, 0.04, p.z + 0.15), new THREE.Vector3(p.x + 0.15, 0.04, p.z - 0.15)
        ]), lineMat));
      });

      if (dim.text) {
        const vertical = Math.abs(p2.z - p1.z) > Math.abs(p2.x - p1.x);
        const label = this.makeTextPlane([dim.text], 0.26, { weight: 600, color: '#4a5568' });
        label.position.set((p1.x + p2.x) / 2, 0.045, (p1.z + p2.z) / 2);
        label.rotation.set(-Math.PI / 2, 0, vertical ? Math.PI / 2 : 0);
        if (vertical) label.position.x += (p1.x > 0 ? 0.22 : -0.22);
        else label.position.z += (p1.z > 0 ? 0.2 : -0.2);
        this.annotationGroup.add(label);
      }
    });

    this.scene.add(this.annotationGroup);
  }

  createLabels() {
    HOUSE_DATA.rooms.forEach(r => {
      const b = r.bounds;
      const w = b.xMax - b.xMin;
      const h = Math.min(0.36, (w * 0.85) / (r.name.length * 0.62));
      const label = this.makeTextPlane([r.name, r.surface], h);
      label.rotation.x = -Math.PI / 2;
      label.position.set(r.center.x, this.levelOffset(r.level) + 0.035, r.center.z);
      this.annotationGroup.add(label);
    });
  }

  // ---------------------------------------------------------------------------
  // PLAFONDS (visibles seulement à hauteur d'homme : intérieur réaliste)
  // ---------------------------------------------------------------------------
  createCeilings() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xfbfaf7, roughness: 0.95 });
    // Les cages d'escalier ont un plafond comme les autres pièces : sans lui, on voyait un trou au dernier étage.
    const inside = r => r.habitable || /escalier|cage|palier/i.test(r.name || '');
    HOUSE_DATA.rooms.filter(inside).forEach(r => {
      const levelY = this.levelOffset(r.level);
      const upper = HOUSE_DATA.rooms.some(o => (Number(o.level) || 0) === (Number(r.level) || 0) + 1);
      // Sous un étage, le plafond se colle à la sous-face de la dalle (0,18 m) : une seule hauteur visible.
      const ceilingY = upper ? Math.min(levelY + LevelHeights.wallHeight(HOUSE_DATA.config, r.level), this.levelOffset(Number(r.level) + 1) - 0.183)
        : levelY + LevelHeights.wallHeight(HOUSE_DATA.config, r.level);
      const b = r.bounds;
      let m;
      // Seul passage ouvert : l'escalier qui monte de cette pièce vers l'étage au-dessus.
      const wells = (HOUSE_DATA.stairwells || []).filter(s => (Number(s.level) || 1) === (Number(r.level) || 0) + 1
        && s.xMax > b.xMin && s.xMin < b.xMax && s.zMax > b.zMin && s.zMin < b.zMax);
      if (wells.some(s => s.xMin <= b.xMin + 0.1 && s.xMax >= b.xMax - 0.2 && s.zMin <= b.zMin + 0.1 && s.zMax >= b.zMax - 0.1)) return; // sous l'escalier : la paillasse sert de plafond
      if (wells.length) {
        const outline = r.poly || [[b.xMin, b.zMin], [b.xMax, b.zMin], [b.xMax, b.zMax], [b.xMin, b.zMax]];
        const xs = [...new Set([...outline.map(p => p[0]), ...wells.flatMap(s => [s.xMin, s.xMax])])].sort((p, q) => p - q);
        const zs = [...new Set([...outline.map(p => p[1]), ...wells.flatMap(s => [s.zMin, s.zMax])])].sort((p, q) => p - q);
        const inPoly = (x, z) => outline.reduce((on, [xi, zi], i) => { const [xj, zj] = outline[(i + 1) % outline.length]; return (zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi ? !on : on; }, false);
        for (let i = 1; i < xs.length; i++) for (let j = 1; j < zs.length; j++) {
          const cx = (xs[i - 1] + xs[i]) / 2, cz = (zs[j - 1] + zs[j]) / 2;
          if (!inPoly(cx, cz) || wells.some(s => cx > s.xMin && cx < s.xMax && cz > s.zMin && cz < s.zMax)) continue;
          const piece = new THREE.Mesh(new THREE.PlaneGeometry(xs[i] - xs[i - 1], zs[j] - zs[j - 1]), mat);
          piece.rotation.x = Math.PI / 2; piece.position.set(cx, ceilingY, cz);
          piece.castShadow = true; piece.visible = false;
          this.scene.add(piece); this.ceilings.push(piece);
        }
        return;
      }
      if (r.poly) {
        m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(r.poly.map(p => new THREE.Vector2(p[0], p[1])))), mat);
        m.rotation.x = Math.PI / 2; // (x, z) → face vers le bas
        m.position.set(0, ceilingY, 0);
      } else {
        m = new THREE.Mesh(new THREE.PlaneGeometry(b.xMax - b.xMin, b.zMax - b.zMin), mat);
        m.rotation.x = Math.PI / 2; // face vers le bas
        m.position.set((b.xMin + b.xMax) / 2, ceilingY, (b.zMin + b.zMax) / 2);
      }
      m.castShadow = true;
      m.visible = false;
      this.scene.add(m);
      this.ceilings.push(m);
      if (!r.poly) this.createLuxuryCeiling(r, ceilingY);
    });
  }

  /**
   * Plafond de standing, visible seulement à l'intérieur (avec les plafonds) :
   * faux plafond en gypse avec gorge LED, spots encastrés et luminaire choisi selon l'usage de la pièce.
   * Rien ne descend sous 2,10 m, sauf la suspension au-dessus de la table, comme dans un vrai projet.
   */
  createLuxuryCeiling(r, ceilingY) {
    const b = r.bounds, w = b.xMax - b.xMin, d = b.zMax - b.zMin;
    if (!(w > 0.8 && d > 0.8)) return;
    const name = String(r.name || '').toLowerCase();
    const wet = /toilette|\bwc\b|douche|salle d.eau|bain/.test(name);
    const passage = /dégagement|degagement|couloir|hall|dressing|escalier|palier|cage/.test(name);
    const living = /séjour|sejour|salon/.test(name), dining = /manger|repas/.test(name);
    const bedroom = /chambre/.test(name), kitchen = /cuisine/.test(name);
    const floorY = this.levelOffset(r.level);
    const L = this._lux || (this._lux = (() => {
      const glow = document.createElement('canvas'); glow.width = 4; glow.height = 64;
      const gx = glow.getContext('2d'), gr = gx.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, 'rgba(255,214,160,0.85)'); gr.addColorStop(1, 'rgba(255,214,160,0)');
      gx.fillStyle = gr; gx.fillRect(0, 0, 4, 64);
      return {
        gypsum: new THREE.MeshStandardMaterial({ color: 0xf7f4ee, roughness: 0.92 }),
        led: new THREE.MeshStandardMaterial({ color: 0xfff1d6, emissive: 0xffd49a, emissiveIntensity: 1.6, roughness: 0.4 }),
        wash: new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(glow), transparent: true, depthWrite: false, side: THREE.DoubleSide }),
        spot: new THREE.MeshStandardMaterial({ color: 0xfff6e6, emissive: 0xffe2b8, emissiveIntensity: 1.2, roughness: 0.3 }),
        brass: new THREE.MeshStandardMaterial({ color: 0xb48a4e, roughness: 0.28, metalness: 0.85 }),
        opal: new THREE.MeshStandardMaterial({ color: 0xfff6ea, emissive: 0xffdcae, emissiveIntensity: 0.9, roughness: 0.5 }),
        wood: new THREE.MeshStandardMaterial({ color: 0x7b5236, roughness: 0.6 })
      };
    })());
    const add = (geo, mat, x, y, z, ry = 0) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry;
      m.visible = this.ceilingsVisible; this.scene.add(m); this.ceilings.push(m); return m;
    };
    const box = (sx, sy, sz, x, y, z, mat) => add(new THREE.BoxGeometry(sx, sy, sz), mat, x, y, z);
    const spot = (x, z, y) => {
      add(new THREE.CylinderGeometry(0.055, 0.055, 0.012, 16), L.brass, x, y - 0.004, z);
      add(new THREE.CylinderGeometry(0.04, 0.04, 0.014, 16), L.spot, x, y - 0.008, z);
    };
    const cx = (b.xMin + b.xMax) / 2, cz = (b.zMin + b.zMax) / 2;
    const spotGrid = (x0, x1, z0, z1, y, step = 1.2) => {
      const nx = Math.max(1, Math.round((x1 - x0) / step)), nz = Math.max(1, Math.round((z1 - z0) / step));
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) spot(x0 + (x1 - x0) * (i + 0.5) / nx, z0 + (z1 - z0) * (j + 0.5) / nz, y);
    };

    // Salles d'eau, passages et petites pièces : spots encastrés seulement.
    if (wet || passage || Math.min(w, d) < 2.6) { spotGrid(b.xMin + 0.3, b.xMax - 0.3, b.zMin + 0.3, b.zMax - 0.3, ceilingY, wet ? 0.9 : 1.3); return; }

    // Faux plafond périphérique (bandeau de gypse) et gorge lumineuse vers la partie haute.
    const bw = Math.max(0.35, Math.min(0.6, Math.min(w, d) * 0.14)), dh = 0.15, yb = ceilingY - dh / 2;
    box(w, dh, bw, cx, yb, b.zMin + bw / 2, L.gypsum); box(w, dh, bw, cx, yb, b.zMax - bw / 2, L.gypsum);
    box(bw, dh, d - 2 * bw, b.xMin + bw / 2, yb, cz, L.gypsum); box(bw, dh, d - 2 * bw, b.xMax - bw / 2, yb, cz, L.gypsum);
    const iw = w - 2 * bw, id = d - 2 * bw, ledY = ceilingY - 0.03;
    [[iw, 0.012, b.zMin + bw, 0], [iw, 0.012, b.zMax - bw, Math.PI], [id, 0.012, b.xMin + bw, -Math.PI / 2], [id, 0.012, b.xMax - bw, Math.PI / 2]].forEach(([len, t, p, ry], k) => {
      const alongX = k < 2;
      box(alongX ? len : t, 0.035, alongX ? t : len, alongX ? cx : p, ledY, alongX ? p : cz, L.led);
      // Halo de la gorge sur la partie haute du plafond (dégradé chaud qui s'éteint vers le centre).
      const halo = add(new THREE.PlaneGeometry(len, 0.42), L.wash, alongX ? cx : p + (k === 2 ? 0.21 : -0.21), ceilingY - 0.004, alongX ? p + (k === 0 ? 0.21 : -0.21) : cz);
      halo.rotation.set(-Math.PI / 2, 0, alongX ? (k === 0 ? 0 : Math.PI) : (k === 2 ? Math.PI / 2 : -Math.PI / 2));
    });
    // Spots dans le bandeau, tous les 1,2 m environ.
    const by = ceilingY - dh;
    [[b.xMin + 0.5, b.xMax - 0.5, b.zMin + bw / 2, true], [b.xMin + 0.5, b.xMax - 0.5, b.zMax - bw / 2, true],
     [b.zMin + bw + 0.4, b.zMax - bw - 0.4, b.xMin + bw / 2, false], [b.zMin + bw + 0.4, b.zMax - bw - 0.4, b.xMax - bw / 2, false]].forEach(([a0, a1, c, alongX]) => {
      if (a1 - a0 < 0.3) return;
      const n = Math.max(1, Math.round((a1 - a0) / 1.2));
      for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * (n === 1 ? 0.5 : i / (n - 1)); alongX ? spot(a, c, by) : spot(c, a, by); }
    });

    // Luminaire principal selon l'usage.
    const hangTo = (x, z, bottom) => { const len = ceilingY - bottom; add(new THREE.CylinderGeometry(0.004, 0.004, len, 4), L.brass, x, bottom + len / 2, z); add(new THREE.CylinderGeometry(0.07, 0.07, 0.025, 16), L.brass, x, ceilingY - 0.012, z); };
    const chandelier = (x, z) => {
      const y = floorY + 2.25; hangTo(x, z, y + 0.06);
      const ring = add(new THREE.TorusGeometry(0.42, 0.018, 8, 48), L.brass, x, y, z); ring.rotation.x = Math.PI / 2;
      const ring2 = add(new THREE.TorusGeometry(0.28, 0.014, 8, 40), L.brass, x, y + 0.14, z); ring2.rotation.x = Math.PI / 2;
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; add(new THREE.SphereGeometry(0.045, 12, 8), L.opal, x + Math.cos(a) * 0.42, y + 0.04, z + Math.sin(a) * 0.42); }
      for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2; add(new THREE.CylinderGeometry(0.003, 0.003, 0.2, 4), L.brass, x + Math.cos(a) * 0.35, y + 0.1, z + Math.sin(a) * 0.35); }
    };
    const inRoom = f => (Number(f.level) || 0) === (Number(r.level) || 0) && f.x > b.xMin && f.x < b.xMax && f.z > b.zMin && f.z < b.zMax;
    if (living) {
      // Un lustre par coin salon : les canapés de la pièce donnent les zones, sinon le centre.
      const seats = (HOUSE_DATA.furniture || []).filter(f => inRoom(f) && /coffeeTable/.test(f.model || ''));
      (seats.length ? seats : [{ x: cx, z: cz }]).forEach(s => chandelier(s.x, s.z));
    } else if (dining) {
      const t = (HOUSE_DATA.furniture || []).find(f => inRoom(f) && /diningTable|diningRound/.test(f.model || '')) || { x: cx, z: cz, w: 1.6, rotY: 0 };
      const len = Math.max(0.8, (t.w || 1.6) * 0.72), y = floorY + 1.72, ry = t.rotY || 0;
      const bar = add(new THREE.BoxGeometry(len, 0.05, 0.09), L.brass, t.x, y, t.z, ry);
      add(new THREE.BoxGeometry(len - 0.04, 0.012, 0.07), L.opal, t.x, y - 0.03, t.z, ry);
      [-0.4, 0.4].forEach(k => hangTo(t.x + Math.cos(ry) * len * k, t.z - Math.sin(ry) * len * k, y + 0.025));
      bar.castShadow = true;
    } else if (bedroom) {
      // Lattes de bois dans la partie haute et plafonnier en tambour au centre.
      const longX = iw >= id;
      for (let i = 0; i < Math.floor((longX ? iw : id) / 0.12); i++) {
        const a = (longX ? b.xMin : b.zMin) + bw + 0.06 + i * 0.12;
        if (longX) box(0.045, 0.03, id - 0.1, a, ceilingY - 0.02, cz, L.wood); else box(iw - 0.1, 0.03, 0.045, cx, ceilingY - 0.02, a, L.wood);
      }
      add(new THREE.CylinderGeometry(0.32, 0.32, 0.09, 32), L.brass, cx, ceilingY - 0.08, cz);
      add(new THREE.CylinderGeometry(0.3, 0.3, 0.012, 32), L.opal, cx, ceilingY - 0.128, cz);
    } else if (kitchen) {
      spotGrid(b.xMin + bw + 0.4, b.xMax - bw - 0.4, b.zMin + bw + 0.4, b.zMax - bw - 0.4, ceilingY - 0.002, 1.4);
    } else {
      add(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 32), L.opal, cx, ceilingY - 0.03, cz);
    }
  }

  setCeilingsVisible(v) {
    if (v === this.ceilingsVisible) return;
    this.ceilingsVisible = v;
    this.ceilings.forEach(m => { m.visible = v; });
    this._atmoDirty = true;
  }

  // ---------------------------------------------------------------------------
  // CALQUE DU PLAN ORIGINAL : fondation visuelle, puis fondu pendant l'élévation
  // ---------------------------------------------------------------------------
  ensurePlanOverlay() {
    const cfg = HOUSE_DATA.config && HOUSE_DATA.config.planImage;
    if (!cfg || !cfg.url) return null;
    if (this.planOverlay) return this.planOverlay;
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    this.planOverlay = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    this.planOverlay.rotation.x = -Math.PI / 2;
    this.planOverlay.position.y = 0.075;
    this.planOverlay.renderOrder = 5;
    this.planOverlay.visible = false;
    this.scene.add(this.planOverlay);
    new THREE.TextureLoader().load(encodeURI(cfg.url), tex => {
      const img = tex.image;
      const k = Number(cfg.pxPerMeter);
      if (!img || !img.width || !img.height || !(k > 0)) {
        tex.dispose();
        console.warn('Calque du plan ignoré : dimensions ou échelle invalides.', cfg.url);
        return;
      }
      tex.encoding = THREE.sRGBEncoding;
      tex.anisotropy = Math.min(4, this.maxAnisotropy);
      mat.map = tex;
      mat.needsUpdate = true;
      const origin = Array.isArray(cfg.originPx) && cfg.originPx.length >= 2 && cfg.originPx.every(Number.isFinite)
        ? cfg.originPx : [img.width / 2, img.height / 2];
      this.planOverlay.scale.set(img.width / k, img.height / k, 1);
      this.planOverlay.position.set((img.width / 2 - origin[0]) / k, 0.075, (img.height / 2 - origin[1]) / k);
      this.updatePlanOverlay();
    }, undefined, () => console.warn('Calque du plan introuvable :', cfg.url));
    return this.planOverlay;
  }

  updatePlanOverlay() {
    if (!this.planOverlay) return;
    const e = this.elevationProgress || 0;
    const t = Math.max(0, Math.min(1, (e - 0.04) / 0.24));
    const fade = t * t * (3 - 2 * t);
    const opacity = this.planOverlayManualVisible === undefined
      ? 0.94 * (1 - fade)
      : (this.planOverlayManualVisible ? 0.82 : 0);
    this.planOverlay.material.opacity = opacity;
    this.planOverlay.visible = opacity > 0.01;
  }

  togglePlanOverlay() {
    if (!this.ensurePlanOverlay()) return false;
    this.planOverlayManualVisible = !this.planOverlay.visible;
    this.updatePlanOverlay();
    return this.planOverlay.visible;
  }

  /**
   * Élévation de 0 (plan à plat) à 1 (murs à 2,80 m) — tout monte depuis le sol
   */
  setElevation(progress) {
    this.elevationProgress = Math.max(0, Math.min(1, progress));
    const e = this.elevationProgress;

    const foundationProgress = Math.max(0, Math.min(1, e / 0.12));
    this.foundationMeshes.forEach(mesh => { mesh.visible = foundationProgress > 0.01; mesh.material.opacity = foundationProgress; });
    if (this.vrdGroup) {
      const vrdProgress = Math.max(0, Math.min(1, (e - 0.72) / 0.2));
      this.vrdGroup.visible = vrdProgress > 0.01;
      (this.vrdMaterials || []).forEach(mat => { mat.opacity = vrdProgress; });
    }
    const wallProgress = Math.max(0, Math.min(1, (e - 0.10) / 0.36));
    this.buildingProgress = wallProgress;
    const s = Math.max(0.015, wallProgress);
    this.wallMeshes.forEach(mesh => {
      const u = mesh.userData;
      mesh.scale.y = s;
      mesh.position.y = (u.baseY + u.nominalHeight / 2) * s;
    });
    const joineryProgress = Math.max(0, Math.min(1, (e - 0.43) / 0.12));
    if (this.glassMaterial) this.glassMaterial.opacity = 0.26 * joineryProgress;
    if (this.frameMaterial) { this.frameMaterial.transparent = true; this.frameMaterial.opacity = joineryProgress; }

    this.placeSlabs();

    const floorProgress = Math.max(0, Math.min(1, (e - 0.66) / 0.12));
    this.finishFloorMeshes.forEach(mesh => { mesh.material.opacity = floorProgress; });
    this.finishFloorMeshes.forEach(mesh => { mesh.visible = floorProgress > 0.01; });
    const furnScale = Math.max(0.01, Math.min(1, (e - 0.78) / 0.16));
    this.furnitureProgress = furnScale;
    this.furnitureMeshes.forEach(mesh => {
      mesh.scale.set(furnScale > 0.01 ? 1 : 0.01, furnScale, furnScale > 0.01 ? 1 : 0.01);
      mesh.position.y = mesh.userData.nominalY * furnScale;
    });

    // Auvents : descendent et apparaissent en fin d'élévation
    const rawCanopyProgress = Math.max(0, Math.min(1, (e - 0.90) / 0.10));
    const k = rawCanopyProgress * rawCanopyProgress * (3 - 2 * rawCanopyProgress);
    this.canopyGroup.visible = k > 0.01;
    this.canopyGroup.position.y = (1 - k) * 1.2;
    this.canopyMaterials.forEach(m => { m.opacity = k; });

    // Textes, cotes et grille 2D s'estompent
    const alpha2D = Math.max(0, 1 - e * 2.2);
    this.annotationGroup.visible = alpha2D > 0.02;
    this.labelMaterials.forEach(m => { m.opacity = alpha2D; });
    if (this.blueprintGrid) this.blueprintGrid.visible = alpha2D > 0.05;
    this.updatePlanOverlay();
  }

  /** Hauteur dont un niveau s'écarte en vue éclatée (0 maquette fermée, 1 ouverte). */
  levelLift(level) { return 2.4 * Math.max(0, Number(level) || 0) * (this.exploded || 0); }

  /**
   * Vue éclatée : chaque étage monte d'un bloc, avec sa dalle, ses murs, ses sols et ses meubles. Seuls les
   * objets déjà fusionnés par niveau (realism.js) sont déplacés ; leur position fermée est mémorisée.
   */
  placeLevels() {
    if (!(this.exploded || this._lifted)) return;
    this._lifted = !!this.exploded;
    const shift = (object, level) => {
      if (object.userData.restY === undefined) object.userData.restY = object.position.y;
      object.position.y = object.userData.restY + this.levelLift(level);
    };
    [this.elevatedGroup, this.furnGroup].forEach(group => group?.children.forEach(mesh => shift(mesh, mesh.userData.level)));
    (this.finishFloorMeshes || []).forEach(mesh => shift(mesh, mesh.userData.room?.level));
    const byHeight = object => LevelHeights.levelAt(HOUSE_DATA.config, (object.userData.restY ?? object.position.y) + 0.001);
    [...(this.dimensionLines || []), ...(this.ceilings || []), ...(this.animatedPeople || [])].forEach(object => shift(object, byHeight(object)));
  }

  /** Coulage des dalles puis écart de la vue éclatée : seule formule de leur position, à chaque image. */
  placeSlabs() {
    const poured = Math.max(0, Math.min(1, ((this.elevationProgress || 0) - 0.53) / 0.12));
    this.slabMeshes.forEach(mesh => {
      const { baseY, nominalHeight = 0.18, room } = mesh.userData;
      mesh.visible = poured > 0.01;
      mesh.scale.z = Math.max(0.01, poured);
      mesh.position.y = baseY + nominalHeight * (1 - poured) + this.levelLift(room?.level);
    });
  }

  /** Hauteur de coupe d'un plan d'architecte au-dessus du sol du niveau : au-dessus des allèges, sous les linteaux. */
  static get SECTION_HEIGHT() { return 1.2; }

  /** Murs et poteaux tranchés par la coupe d'un niveau, en aplat (poché). */
  buildSectionCap(level) {
    const cut = HouseScene.SECTION_HEIGHT, H = LevelHeights.wallHeight(HOUSE_DATA.config, level);
    const pieces = PlanGeometry.wallPieces(HOUSE_DATA.walls);
    const outlines = (HOUSE_DATA.walls || []).flatMap((w, i) => (Number(w.level) || 0) === level && w.length
      ? PlanGeometry.wallSolids(w, pieces[i], H).filter(s => s.y < cut && s.y + s.height > cut).map(s => PlanGeometry.spanFootprint(w, s.span)) : []);
    (HOUSE_DATA.columns || []).filter(c => (Number(c.level) || 0) === level).flatMap(PlanGeometry.columnParts).forEach(({ x, z, w, d }) => {
      outlines.push([[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]]);
    });
    const parts = PlanGeometry.region(outlines);
    if (!parts.length) return null;
    this.sectionCapMaterial = this.sectionCapMaterial || new THREE.MeshBasicMaterial({ color: 0x11161d, side: THREE.DoubleSide });
    const cap = new THREE.Mesh(new THREE.ShapeGeometry(this.planShapes(parts), 1), this.sectionCapMaterial);
    cap.rotation.x = -Math.PI / 2;
    cap.userData.sectionCap = true;
    return cap;
  }

  /** Plan de coupe et poché, à la hauteur du niveau coupé (éclaté compris). */
  placeSection() {
    if (!this.sectionEnabled || !this.sectionPlane) return;
    const y = this.levelOffset(this.sectionLevel) + HouseScene.SECTION_HEIGHT + this.levelLift(this.sectionLevel);
    this.sectionPlane.constant = y;
    if (this.sectionCap) { this.sectionCap.position.y = y - 0.002; this.sectionCap.visible = (this.buildingProgress ?? 1) >= 1; }
  }

  /** Active ou retire la coupe horizontale ; `level` : niveau coupé (le dernier choisi, sinon le rez-de-chaussée). */
  toggleSectionCut(level = this.sectionLevel || 0) {
    this.sectionEnabled = !this.sectionEnabled;
    if (this.sectionCap) { this.scene.remove(this.sectionCap); this.sectionCap.geometry.dispose(); this.sectionCap = null; }
    if (this.sectionEnabled) {
      this.sectionLevel = Math.max(0, Number(level) || 0);
      this.sectionPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
      this.sectionCap = this.buildSectionCap(this.sectionLevel);
      if (this.sectionCap) this.scene.add(this.sectionCap);
      this.placeSection();
    }
    const planes = this.sectionEnabled ? [this.sectionPlane] : [];
    this.scene.traverse(obj => {
      if (!obj.material || obj.userData.sectionCap) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      materials.forEach(material => { material.clippingPlanes = planes; material.clipShadows = this.sectionEnabled; material.needsUpdate = true; });
    });
    return this.sectionEnabled;
  }

  playConstruction(duration = 9000) {
    if (this._constructionFrame) cancelAnimationFrame(this._constructionFrame);
    const start = performance.now();
    // Mouvement réduit : le chantier avance par quatre états fixes au lieu d'un mouvement continu.
    const stepped = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.setElevation(0);
    const tick = now => {
      const raw = Math.min(1, (now - start) / duration);
      const t = stepped ? Math.floor(raw * 4) / 4 : raw;
      this.setElevation(t);
      if (t < 1) this._constructionFrame = requestAnimationFrame(tick);
      else this._constructionFrame = 0;
    };
    this._constructionFrame = requestAnimationFrame(tick);
  }

  setExploded(enabled) {
    const hasExplodableRoof = !!(this.canopyGroup && this.canopyGroup.children.some(mesh => mesh.userData.explodable));
    if (enabled && this.slabMeshes.length === 0 && !hasExplodableRoof) {
      this.explodedTarget = 0;
      return false;
    }
    this.explodedTarget = enabled ? 1 : 0;
    return !!this.explodedTarget;
  }

  updateTechnicalAnimations(dt = 1 / 60) {
    const target = this.explodedTarget || 0;
    this.exploded = this.exploded === undefined ? 0 : this.exploded;
    const delta = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 1 / 60;
    const blend = 1 - Math.exp(-5 * delta); // conserve ≈ 0.08 à 60 FPS, sans dépendre du taux d’image
    this.exploded += (target - this.exploded) * blend;
    if (Math.abs(target - this.exploded) < 0.001) this.exploded = target;
    if (this.canopyGroup) this.canopyGroup.children.forEach(mesh => {
      const { explodable, explodeBaseY, level } = mesh.userData;
      if (explodeBaseY === undefined) return;
      // La toiture passe au-dessus du dernier étage, lui-même écarté
      const lift = this.levelLift(level);
      mesh.position.y = explodeBaseY + (explodable ? Math.max(5 * this.exploded, lift + 2.6 * this.exploded) : lift);
    });
    this.placeSlabs();
    this.placeLevels();
    this.placeSection();
  }

  onResize() {
    if (this.fixedSize) return; // film en cours : la définition ne suit pas la fenêtre
    const bounds = this.container.getBoundingClientRect();
    this.width = Math.max(1, Math.round(bounds.width || window.innerWidth));
    this.height = Math.max(1, Math.round(bounds.height || window.innerHeight));
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
  }

  render(dt = 1 / 60) {
    this.updateTechnicalAnimations(dt);
    this.renderer.render(this.scene, this.camera);
  }
}

window.HouseScene = HouseScene;
