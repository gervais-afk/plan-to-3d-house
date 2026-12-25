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
    this.furnitureColliders = [];
    this.doorColliders = [];
    this.walkObstacles = [];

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

    // Obstacles calculés une fois, orientés comme les murs : un mur oblique n'est plus entouré d'un mur invisible
    this.furnitureColliders = WalkController.buildFurnitureColliders(HOUSE_DATA);
    this.doorColliders = WalkController.buildDoorColliders(HOUSE_DATA);
    this.wallColliders = WalkController.buildWallColliders(HOUSE_DATA);
    this.walkObstacles = this.furnitureColliders.concat(this.doorColliders, this.wallColliders);
    this.floors = WalkController.buildFloors(HOUSE_DATA);

    const start = HOUSE_DATA.config.walkStart;
    if (initialPosition) {
      this.camera.position.set(initialPosition.x, this.currentFloorY + this.eyeHeight, initialPosition.z);
    } else {
      // Démarrage par défaut face au porche à colonnes
      this.camera.position.set(start.x, this.currentFloorY + this.eyeHeight, start.z);
    }

    this.freePosition(level);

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

  /** Hauteur du dessus de marche (ou du palier) sous le point ; escaliers superposés : la plus proche de `near`. */
  stairFloorAt(x, z, near = this.currentFloorY) {
    // Même géométrie que la 3D et le parcours (HouseAuto.stairGeometry) : droit, à retour ou quart tournant.
    const auto = typeof HouseAuto !== 'undefined' ? HouseAuto : window.HouseAuto;
    if (!auto) return null;
    let best = null;
    for (const stair of (HOUSE_DATA.stairwells || []).filter(auto.stairFits)) {
      const lower = Math.max(1, Number(stair.level) || 1) - 1;
      const hit = auto.stairFloorAt(stair, x, z, LevelHeights.storeyHeight(HOUSE_DATA.config, lower), this.playerRadius * 0.35);
      if (!hit) continue;
      const y = LevelHeights.floorElevation(HOUSE_DATA.config, lower) + hit.y;
      if (!best || Math.abs(y - near) < Math.abs(best.y - near)) best = { y, upperLevel: hit.upperLevel, onStair: true };
    }
    return best;
  }

  /**
   * Sol qui porte le visiteur en (x, z), pour des pieds à l'altitude `y` : une marche à portée, sinon la dalle
   * du niveau. Null au-dessus du vide (trémie, bord de terrasse, côté d'une volée) ou sous une marche trop basse.
   */
  groundAt(x, z, y = this.currentFloorY) {
    const STEP = 0.75, config = HOUSE_DATA.config, stair = this.stairFloorAt(x, z, y);
    if (stair && Math.abs(stair.y - y) <= STEP) {
      const top = LevelHeights.floorElevation(config, stair.upperLevel);
      return { y: stair.y, level: stair.y >= top - 0.05 ? stair.upperLevel : null };
    }
    if (stair && stair.y > y && stair.y < y + (this.playerHeight || 1.72)) return null;
    // Sol le plus proche des pieds, quel que soit le nombre d'étages
    const below = LevelHeights.levelAt(config, y), gap = level => Math.abs(LevelHeights.floorElevation(config, level) - y);
    const level = gap(below + 1) < gap(below) ? below + 1 : below;
    if (gap(level) > STEP || !WalkController.hasFloor(this.floors, level, x, z)) return null;
    return { y: LevelHeights.floorElevation(config, level), level };
  }

  /** Départ coincé dans un meuble, un mur ou au-dessus du vide : position libre la plus proche dans la même pièce. */
  freePosition(level) {
    const from = this.camera.position.clone();
    if (!this.checkWallCollision(from)) return;
    const roomAt = (x, z) => HOUSE_DATA.rooms.find(r => (Number(r.level) || 0) === (Number(level) || 0) && roomContains(r, x, z));
    const room = roomAt(from.x, from.z);
    for (let radius = 0.1; radius <= 2.5; radius += 0.1) for (let k = 0; k < 16; k++) {
      const spot = from.clone();
      spot.x += Math.cos(k * Math.PI / 8) * radius; spot.z += Math.sin(k * Math.PI / 8) * radius;
      if (roomAt(spot.x, spot.z) === room && !this.checkWallCollision(spot)) { this.camera.position.copy(spot); return; }
    }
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
      // Mur oblique : aucun des deux axes n'est libre, on glisse le long de la première direction dégagée
      if (slidePos.x === oldPos.x && slidePos.z === oldPos.z) {
        for (const turn of [0.35, -0.35, 0.79, -0.79, 1.22, -1.22]) {
          const c = Math.cos(turn), s = Math.sin(turn);
          const along = oldPos.clone().add(new THREE.Vector3((moveStep.x * c - moveStep.z * s) * c, 0, (moveStep.x * s + moveStep.z * c) * c));
          if (!this.checkWallCollision(along)) { slidePos.copy(along); break; }
        }
      }
      this.camera.position.copy(slidePos);
    }

    const ground = this.groundAt(this.camera.position.x, this.camera.position.z);
    if (ground) {
      this.targetFloorY = ground.y;
      if (ground.level !== null) this.walkLevel = ground.level;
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
        for (const panel of typeof PlanGeometry !== 'undefined' ? PlanGeometry.doorPanels(opening) : [opening]) {
        const pose = geometry.leafPose(wall, panel);
        if (!pose) continue;
        colliders.push({
          x: pose.center.x, z: pose.center.z, w: pose.leafWidth, d: 0.06,
          rotY: pose.rotationY, level,
          baseY: floorAt(level), topY: floorAt(level) + pose.height,
          source: opening
        });
        }
      }
    }
    return colliders;
  }

  /** Murs, vitrages et poteaux : boîtes orientées, linteaux et allèges à leur hauteur réelle. */
  static buildWallColliders(project) {
    const config = project?.config || {}, walls = project?.walls || [], pieces = PlanGeometry.wallPieces(walls), boxes = [];
    walls.forEach((wall, index) => {
      const dx = wall.to[0] - wall.from[0], dz = wall.to[1] - wall.from[1], L = Math.hypot(dx, dz);
      if (L < 0.01) return;
      const level = Math.max(0, Number(wall.level) || 0), floor = LevelHeights.floorElevation(config, level);
      const add = (from, to, d, y, height) => {
        const mid = (from + to) / 2;
        boxes.push({ x: wall.from[0] + dx / L * mid, z: wall.from[1] + dz / L * mid, w: to - from, d, rotY: -Math.atan2(dz, dx),
          level, baseY: floor + y, topY: floor + y + height, source: wall });
      };
      PlanGeometry.wallSolids(wall, pieces[index], LevelHeights.wallHeight(config, level)).forEach(({ span, y, height }) =>
        add(Math.min(...span.start.points.map(p => p[0])), Math.max(...span.end.points.map(p => p[0])), wall.thick, y, height));
      (wall.openings || []).filter(op => op.type === 'window' || op.type === 'bay')
        .forEach(op => add(op.at - op.w / 2, op.at + op.w / 2, 0.02, op.sill, op.h));
    });
    (project?.columns || []).forEach(column => {
      const level = Math.max(0, Number(column.level) || 0), floor = LevelHeights.floorElevation(config, level);
      boxes.push({ x: column.x, z: column.z, w: column.base, d: column.base, rotY: 0, level, baseY: floor,
        topY: floor + LevelHeights.wallHeight(config, level), source: column });
    });
    return boxes;
  }

  /** Dalles praticables par niveau : contour percé des trémies, et emprise des murs (seuils de portes). */
  static buildFloors(project) {
    const walls = project?.walls || [], pieces = PlanGeometry.wallPieces(walls), floors = new Map();
    const levels = new Set([...(project?.rooms || []), ...(project?.stairwells || []).map(s => ({ level: Number(s.level) || 1 }))].map(r => Number(r.level) || 0));
    levels.forEach(level => {
      if (level <= 0) return;
      floors.set(level, {
        slab: PlanGeometry.slabParts(project, level, pieces),
        wells: PlanGeometry.wellsAt(project.stairwells, level),
        sills: walls.flatMap((w, i) => (Number(w.level) || 0) === level && Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) > 0.01
          ? PlanGeometry.wallSpans(pieces[i]).map(span => PlanGeometry.spanFootprint(w, span)) : [])
      });
    });
    return floors;
  }

  static hasFloor(floors, level, x, z) {
    const floor = floors?.get(level);
    if (level <= 0 || !floor) return true;
    if (floor.wells.some(well => PlanGeometry.contains(well, x, z))) return false;
    if (!floor.slab.length) return true; // étage sans pièce dessinée : seule la trémie est un vide connu
    // 6 cm de tolérance : interstice entre deux pièces dessinées à leurs nus
    return floor.sills.some(poly => PlanGeometry.contains(poly, x, z))
      || [[0, 0], [0.06, 0], [-0.06, 0], [0, 0.06], [0, -0.06]].some(([dx, dz]) => PlanGeometry.covers(floor.slab, x + dx, z + dz));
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

    if (!this.groundAt(pos.x, pos.z)) return true;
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
