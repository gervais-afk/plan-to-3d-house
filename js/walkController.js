/**
 * WALK CONTROLLER (Mode Visite Libre à la Première Personne)
 * Clavier : ZQSD / Flèches
 * Souris : Regard libre (Pointer Lock & Drag)
 * Gestion des collisions de cloisons et oscillation de marche (head bobbing)
 */

class WalkController {
  constructor(sceneController, onRoomChangeCallback) {
    this.houseScene = sceneController;
    this.camera = sceneController.camera;
    this.onRoomChange = onRoomChangeCallback;

    this.enabled = false;
    this.speed = 4.2; // m/s
    this.eyeHeight = 1.59; // hauteur d'yeux en mètres
    this.playerRadius = 0.25; // rayon du corps
    this.playerHeight = 1.72;
    this.colliders = [];
    this.furnitureColliders = [];
    this.doorColliders = [];
    this.walkObstacles = [];
    this._probe = new THREE.Vector3();

    this.velocity = new THREE.Vector3();
    this.direction = new THREE.Vector3();

    this.moveForward = false;
    this.moveBackward = false;
    this.moveLeft = false;
    this.moveRight = false;

    this.pitch = 0; // rotation haut/bas
    this.yaw = 0;   // rotation gauche/droite
    this.isPointerLocked = false;

    this.stepTimer = 0;
    this.currentFloorY = 0;
    this.targetFloorY = 0;
    this.lastTime = performance.now();

    this.initEvents();
  }

  initEvents() {
    // Clavier
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));
    window.addEventListener('blur', () => this.clearMovement());

    // Souris
    document.addEventListener('mousemove', (e) => this.onMouseMove(e));
    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = (document.pointerLockElement === this.houseScene.renderer.domElement);
    });

    // Clic pour activer le pointer lock
    this.houseScene.renderer.domElement.addEventListener('click', () => {
      if (this.enabled && !this.isPointerLocked && !this.houseScene.measureActive && !this.houseScene.feedbackActive) {
        try { this.houseScene.renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch { /* navigateur sans verrouillage pointeur */ }
      }
    });
  }

  start(initialPosition = null, level = 0) {
    this.walkLevel = level;
    this.currentFloorY = this.targetFloorY = LevelHeights.floorElevation(HOUSE_DATA.config, level);
    this.eyeHeight = 1.59;
    this.enabled = true;
    this.houseScene.setElevation(1.0); // Murs levés à 100%

    // Boîtes de collision précalculées une fois (murs, vitrages, colonnes)
    const boxes = this.houseScene.colliderBoxes ||
      this.houseScene.wallMeshes.filter(m => m.userData.collide).map(m => new THREE.Box3().setFromObject(m));
    this.colliders = boxes.map(b => b.clone().expandByScalar(this.playerRadius));
    this.furnitureColliders = WalkController.buildFurnitureColliders(HOUSE_DATA);
    this.doorColliders = WalkController.buildDoorColliders(HOUSE_DATA);
    this.walkObstacles = this.furnitureColliders.concat(this.doorColliders);

    const start = HOUSE_DATA.config.walkStart;
    if (initialPosition) {
      this.camera.position.set(initialPosition.x, this.currentFloorY + this.eyeHeight, initialPosition.z);
    } else {
      // Démarrage par défaut face au porche à colonnes
      this.camera.position.set(start.x, this.currentFloorY + this.eyeHeight, start.z);
    }

    this.camera.fov = 65;
    this.camera.updateProjectionMatrix();

    // Orientation initiale : regard vers le Nord (la maison)
    this.yaw = start.yaw || 0;
    this.pitch = 0;
    this.velocity.set(0, 0, 0);
    this.stepTimer = 0;
    this.lastTime = performance.now();
    this.updateCameraRotation();

  }

  clearMovement() {
    this.moveForward = this.moveBackward = this.moveLeft = this.moveRight = false;
  }

  stop() {
    this.enabled = false;
    this.clearMovement();
    if (document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  onKeyDown(e) {
    if (!this.enabled || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('button, a, input, select, textarea, summary, [contenteditable]')) return;
    if (/^Arrow(Up|Down|Left|Right)$/.test(e.code)) e.preventDefault();

    switch (e.code) {
      case 'KeyW':
      case 'KeyZ':
      case 'ArrowUp':
        this.moveForward = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.moveBackward = true;
        break;
      case 'KeyA':
      case 'KeyQ':
      case 'ArrowLeft':
        this.moveLeft = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.moveRight = true;
        break;
    }
  }

  onKeyUp(e) {
    if (!this.enabled) return;

    switch (e.code) {
      case 'KeyW':
      case 'KeyZ':
      case 'ArrowUp':
        this.moveForward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.moveBackward = false;
        break;
      case 'KeyA':
      case 'KeyQ':
      case 'ArrowLeft':
        this.moveLeft = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.moveRight = false;
        break;
    }
  }

  onMouseMove(e) {
    if (!this.enabled || !this.isPointerLocked) return;

    const sensitivity = 0.0022;
    this.yaw -= e.movementX * sensitivity;
    this.pitch -= e.movementY * sensitivity;

    // Limiter le regard vertical (pas de looping)
    this.pitch = Math.max(-Math.PI / 2.3, Math.min(Math.PI / 2.3, this.pitch));

    this.updateCameraRotation();
  }

  updateCameraRotation() {
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    euler.x = this.pitch;
    euler.y = this.yaw;
    this.camera.quaternion.setFromEuler(euler);
  }

  /** Hauteur du dessus de marche (ou du palier) sous le point de déplacement. */
  stairFloorAt(x, z) {
    // Même géométrie que la 3D et le parcours (HouseAuto.stairGeometry) : droit, à retour ou quart tournant.
    const auto = typeof HouseAuto !== 'undefined' ? HouseAuto : window.HouseAuto;
    if (!auto) return null;
    for (const stair of (HOUSE_DATA.stairwells || []).filter(auto.stairFits)) {
      const lower = Math.max(1, Number(stair.level) || 1) - 1;
      const hit = auto.stairFloorAt(stair, x, z, LevelHeights.storeyHeight(HOUSE_DATA.config, lower), this.playerRadius * 0.35);
      if (hit) return { y: LevelHeights.floorElevation(HOUSE_DATA.config, lower) + hit.y, upperLevel: hit.upperLevel, onStair: true };
    }
    return null;
  }

  update() {
    if (!this.enabled) return;

    const now = performance.now();
    const delta = Math.min((now - this.lastTime) / 1000, 0.1);
    this.lastTime = now;

    // Décélération progressive (inertie naturelle)
    this.velocity.x -= this.velocity.x * 10.0 * delta;
    this.velocity.z -= this.velocity.z * 10.0 * delta;

    this.direction.z = Number(this.moveForward) - Number(this.moveBackward);
    this.direction.x = Number(this.moveRight) - Number(this.moveLeft);
    this.direction.normalize();

    if (this.moveForward || this.moveBackward) {
      this.velocity.z -= this.direction.z * this.speed * 12.0 * delta;
    }
    if (this.moveLeft || this.moveRight) {
      this.velocity.x -= this.direction.x * this.speed * 12.0 * delta;
    }

    // Calcul du vecteur de déplacement dans l'espace caméra
    const forward = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    const right = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);

    const moveStep = new THREE.Vector3()
      .addScaledVector(forward, -this.velocity.z * delta)
      .addScaledVector(right, -this.velocity.x * delta);

    const oldPos = this.camera.position.clone();
    const newPos = oldPos.clone().add(moveStep);

    // Déplacement avec glissement séquentiel : les deux axes ne peuvent pas recomposer une pose bloquée.
    if (!this.checkWallCollision(newPos)) {
      this.camera.position.copy(newPos);
    } else {
      const slidePos = oldPos.clone();
      const tryX = slidePos.clone().add(new THREE.Vector3(moveStep.x, 0, 0));
      if (!this.checkWallCollision(tryX)) slidePos.x = tryX.x;
      const tryZ = slidePos.clone().add(new THREE.Vector3(0, 0, moveStep.z));
      if (!this.checkWallCollision(tryZ)) slidePos.z = tryZ.z;
      this.camera.position.copy(slidePos);
    }

    let stairSurface = this.stairFloorAt(this.camera.position.x, this.camera.position.z);
    // Sous l'escalier (toilettes, placard) on reste au sol : une marche au-dessus de la tête ne compte pas.
    if (stairSurface && Math.abs(stairSurface.y - this.currentFloorY) > 0.75) stairSurface = null;
    if (stairSurface) {
      this.targetFloorY = stairSurface.y;
      if (this.targetFloorY >= LevelHeights.floorElevation(HOUSE_DATA.config, stairSurface.upperLevel) * 0.98) this.walkLevel = stairSurface.upperLevel;
    } else {
      const half = LevelHeights.storeyHeight(HOUSE_DATA.config, 0) * 0.5;
      if (this.currentFloorY < half) this.walkLevel = 0;
      else if (this.currentFloorY > half) this.walkLevel = 1;
      this.targetFloorY = LevelHeights.floorElevation(HOUSE_DATA.config, this.walkLevel);
    }
    this.currentFloorY += (this.targetFloorY - this.currentFloorY) * (1 - Math.exp(-delta * 13));

    // Bobbing très léger (2 cm), calé sur la distance parcourue comme une vraie cadence de pas.
    const moved = Math.hypot(this.camera.position.x - oldPos.x, this.camera.position.z - oldPos.z);
    if (moved > 0.0005) this.stepTimer += moved * (Math.PI * 2 / 0.72);
    const bobY = moved > 0.0005 ? Math.sin(this.stepTimer) * 0.02 : 0;
    this.camera.position.y = this.currentFloorY + this.eyeHeight + bobY;

    // Mise à jour de la pièce active pour le HUD
    this.updateActiveRoom();
  }

  static buildFurnitureColliders(project) {
    const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : null;
    const config = project?.config || {};
    const floorAt = level => LH ? LH.floorElevation(config, level) : level * (Number(config.floorHeight) || 3);
    return (Array.isArray(project?.furniture) ? project.furniture : []).filter(item => {
      const kind = String(item?.model || item?.symbol || item?.name || '').toLowerCase();
      return item && item.collide !== false && !item.decor && !/rug|tapis|paillasson/.test(kind)
        && Number(item.w) > 0 && Number(item.d) > 0 && Number(item.h) > 0.08
        && Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.z));
    }).map(item => {
      const level = Math.max(0, Number(item.level) || 0);
      const height = Number(item.h);
      const centerY = Number(item.y);
      const elevation = Number(item.elev);
      const localBase = Number.isFinite(centerY) ? Math.max(0, centerY - height / 2)
        : Number.isFinite(elevation) ? Math.max(0, elevation) : 0;
      const localTop = Number.isFinite(centerY) ? Math.max(localBase, centerY + height / 2) : localBase + height;
      return {
        x: Number(item.x), z: Number(item.z), w: Number(item.w), d: Number(item.d),
        rotY: item.dims === 'local' && Number.isFinite(Number(item.rotY)) ? Number(item.rotY) : 0,
        level, baseY: floorAt(level) + localBase, topY: floorAt(level) + localTop,
        source: item
      };
    });
  }

  static buildDoorColliders(project) {
    const geometry = typeof DoorGeometry !== 'undefined' ? DoorGeometry : null;
    if (!geometry || typeof geometry.leafPose !== 'function') return [];
    const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : null;
    const config = project?.config || {};
    const floorAt = level => LH ? LH.floorElevation(config, level) : level * (Number(config.floorHeight) || 3);
    const colliders = [];
    for (const wall of Array.isArray(project?.walls) ? project.walls : []) {
      const level = Math.max(0, Number(wall?.level) || 0);
      for (const opening of Array.isArray(wall?.openings) ? wall.openings : []) {
        if (opening?.type !== 'door') continue;
        const pose = geometry.leafPose(wall, opening);
        if (!pose) continue;
        colliders.push({
          x: pose.center.x, z: pose.center.z, w: pose.leafWidth, d: 0.06,
          rotY: pose.rotationY, level,
          baseY: floorAt(level), topY: floorAt(level) + pose.height,
          source: opening
        });
      }
    }
    return colliders;
  }

  static circleIntersectsOrientedBox(pos, box, radius = 0.25) {
    if (!pos || !box || ![pos.x, pos.z, box.x, box.z, box.w, box.d, radius].every(Number.isFinite)) return false;
    const angle = Number.isFinite(Number(box.rotY)) ? Number(box.rotY) : 0;
    const c = Math.cos(angle), s = Math.sin(angle);
    const dx = pos.x - box.x, dz = pos.z - box.z;
    const localX = dx * c - dz * s, localZ = dx * s + dz * c;
    const closestX = Math.max(-box.w / 2, Math.min(box.w / 2, localX));
    const closestZ = Math.max(-box.d / 2, Math.min(box.d / 2, localZ));
    const ox = localX - closestX, oz = localZ - closestZ;
    return ox * ox + oz * oz < radius * radius;
  }

  static collidesWithFurniture(pos, floorY, eyeHeight, radius, colliders) {
    const bodyBottom = Number(floorY) || 0;
    const bodyTop = bodyBottom + (Number(eyeHeight) || 1.59);
    return (Array.isArray(colliders) ? colliders : []).some(box =>
      box.topY > bodyBottom + 0.04 && box.baseY < bodyTop &&
      WalkController.circleIntersectsOrientedBox(pos, box, radius));
  }

  checkWallCollision(pos) {
    const b = HOUSE_DATA.config?.walkBounds;
    if (b && [b.xMin, b.xMax, b.zMin, b.zMax].every(Number.isFinite) &&
      (pos.x < b.xMin || pos.x > b.xMax || pos.z < b.zMin || pos.z > b.zMax)) return true;

    this._probe.set(pos.x, this.currentFloorY + this.eyeHeight, pos.z);
    for (let i = 0; i < this.colliders.length; i++) {
      if (this.colliders[i].containsPoint(this._probe)) return true;
    }
    return WalkController.collidesWithFurniture(pos, this.currentFloorY, this.playerHeight || this.eyeHeight,
      this.playerRadius, this.walkObstacles || []);
  }

  updateActiveRoom() {
    const pos = this.camera.position;
    for (let r of HOUSE_DATA.rooms) {
      if ((r.level || 0) === this.walkLevel && roomContains(r, pos.x, pos.z)) {
        if (this.onRoomChange) this.onRoomChange(r);
        return;
      }
    }
    this.onRoomChange?.(null);
  }
}

window.WalkController = WalkController;
