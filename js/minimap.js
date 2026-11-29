/**
 * 2D ARCHITECTURAL MINIMAP & RADAR
 * Dessine le plan d'étage en temps réel dans un canvas avec cône de vision du visiteur
 */

class MiniMap {
  constructor(canvasElement, sceneController, onRoomClick) {
    this.canvas = canvasElement;
    this.ctx = this.canvas.getContext('2d');
    this.houseScene = sceneController;
    this.onRoomClick = onRoomClick;

    this.scale = 12; // pixels par mètre
    this.size = 200;
    this.canvas.width = this.size;
    this.canvas.height = this.size;

    this.offsetX = this.size / 2;
    this.offsetZ = this.size / 2;
    // Échelle et centrage adaptés à l'emprise du projet chargé
    if (window.HouseAuto) {
      const bb = HouseAuto.bbox(HOUSE_DATA);
      this.scale = Math.min(14, (this.size - 24) / Math.max(bb.max, 1));
      this.offsetX = this.size / 2 - bb.cx * this.scale;
      this.offsetZ = this.size / 2 - bb.cz * this.scale;
    }

    this.canvas.addEventListener('click', (e) => this.handleClick(e));
    this.canvas.addEventListener('mousemove', (e) => this.handleHover(e));
    this.canvas.addEventListener('mouseleave', () => { this.canvas.style.cursor = ''; });
  }

  readPalette() {
    const styles = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
    const tok = (name, fallback) => (styles ? styles.getPropertyValue(name).trim() : '') || fallback;
    return {
      paper: tok('--paper', '#F7F5F0'),
      roomFill: tok('--paper-2', '#EFECE4'),
      roomActiveFill: tok('--accent-wash', '#F3ECD8'),
      roomStroke: tok('--rule', '#DED8CB'),
      wall: tok('--ink', '#161C19'),
      window: tok('--accent-ink', '#7B6334'),
      column: tok('--muted', '#5B625C'),
      accent: tok('--accent', '#B89B62'),
      accentInk: tok('--accent-ink', '#7B6334'),
      ring: tok('--paper', '#F7F5F0')
    };
  }

  worldToMap(x, z) {
    return {
      mx: this.offsetX + x * this.scale,
      mz: this.offsetZ + z * this.scale
    };
  }

  mapToWorld(mx, mz) {
    return {
      x: (mx - this.offsetX) / this.scale,
      z: (mz - this.offsetZ) / this.scale
    };
  }

  findRoomAtEvent(e) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.size / Math.max(rect.width, 1);
    const scaleY = this.size / Math.max(rect.height, 1);
    const mx = (e.clientX - rect.left) * scaleX;
    const mz = (e.clientY - rect.top) * scaleY;
    const worldPos = this.mapToWorld(mx, mz);
    for (const r of HOUSE_DATA.rooms) {
      if (roomContains(r, worldPos.x, worldPos.z)) return r;
    }
    return null;
  }

  handleHover(e) {
    const room = this.findRoomAtEvent(e);
    this.canvas.style.cursor = room ? 'pointer' : '';
    if (room) this.canvas.title = `Aller vers : ${room.name}`;
    else this.canvas.removeAttribute('title');
  }

  handleClick(e) {
    const room = this.findRoomAtEvent(e);
    if (room && this.onRoomClick) {
      this.onRoomClick(room);
    }
  }

  buildWallSegments() {
    this.wallSegments = [];
    this.windowSegments = [];
    HOUSE_DATA.walls.forEach(w => {
      const dx = (w.to[0] - w.from[0]) / w.length;
      const dz = (w.to[1] - w.from[1]) / w.length;
      const pt = (d) => this.worldToMap(w.from[0] + dx * d, w.from[1] + dz * d);
      let cursor = 0;
      w.openings.forEach(op => {
        const s = op.at - op.w / 2, e = op.at + op.w / 2;
        if (s > cursor) this.wallSegments.push({ a: pt(cursor), b: pt(s), ext: w.type === 'ext' });
        if (op.type === 'window' || op.type === 'bay') this.windowSegments.push({ a: pt(s), b: pt(e) });
        cursor = e;
      });
      if (w.length > cursor) this.wallSegments.push({ a: pt(cursor), b: pt(w.length), ext: w.type === 'ext' });
    });
  }

  update(activeRoomId) {
    const ctx = this.ctx;
    const palette = this.readPalette();
    ctx.clearRect(0, 0, this.size, this.size);

    // Fond papier de la minimap (aligné sur les jetons éditoriaux)
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, this.size, this.size);

    // 1. Dessiner les pièces
    HOUSE_DATA.rooms.forEach(r => {
      const b = r.bounds;
      const p1 = this.worldToMap(b.xMin, b.zMin);
      const p2 = this.worldToMap(b.xMax, b.zMax);
      const w = p2.mx - p1.mx;
      const h = p2.mz - p1.mz;

      const isActive = (r.id === activeRoomId);

      // Fond de pièce (rectangle ou polygone)
      ctx.beginPath();
      if (r.poly) r.poly.forEach((p, i) => { const m = this.worldToMap(p[0], p[1]); i ? ctx.lineTo(m.mx, m.mz) : ctx.moveTo(m.mx, m.mz); });
      else ctx.rect(p1.mx, p1.mz, w, h);
      ctx.closePath();
      ctx.fillStyle = isActive ? palette.roomActiveFill : palette.roomFill;
      ctx.fill();

      // Lignes de cloisons
      ctx.strokeStyle = isActive ? palette.accent : palette.roomStroke;
      ctx.lineWidth = isActive ? 1.8 : 1;
      ctx.stroke();
    });

    // 2. Murs (pré-calculés : tronçons pleins entre les ouvertures) + fenêtres + colonnes
    if (!this.wallSegments) this.buildWallSegments();
    ctx.strokeStyle = palette.wall;
    this.wallSegments.forEach(seg => {
      ctx.beginPath();
      ctx.moveTo(seg.a.mx, seg.a.mz);
      ctx.lineTo(seg.b.mx, seg.b.mz);
      ctx.lineWidth = seg.ext ? 2.4 : 1.4;
      ctx.stroke();
    });
    ctx.strokeStyle = palette.window;
    ctx.lineWidth = 1.4;
    this.windowSegments.forEach(seg => {
      ctx.beginPath();
      ctx.moveTo(seg.a.mx, seg.a.mz);
      ctx.lineTo(seg.b.mx, seg.b.mz);
      ctx.stroke();
    });
    ctx.fillStyle = palette.column;
    (HOUSE_DATA.columns || []).forEach(c => {
      const p = this.worldToMap(c.x, c.z);
      const s = Math.max(3, c.base * this.scale);
      ctx.fillRect(p.mx - s / 2, p.mz - s / 2, s, s);
    });

    // 3. Position du visiteur & cône de vision (accent or unique)
    const cam = this.houseScene.camera;
    const camPos = cam.position;
    const pPlayer = this.worldToMap(camPos.x, camPos.z);

    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const viewAngle = Math.atan2(dir.z, dir.x);

    const fovAngle = (cam.fov * Math.PI) / 180 * 0.6;
    const coneRadius = 26;

    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.moveTo(pPlayer.mx, pPlayer.mz);
    ctx.arc(pPlayer.mx, pPlayer.mz, coneRadius, viewAngle - fovAngle / 2, viewAngle + fovAngle / 2);
    ctx.closePath();
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.restore();

    // Point de position visiteur
    ctx.beginPath();
    ctx.arc(pPlayer.mx, pPlayer.mz, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = palette.accentInk;
    ctx.fill();
    ctx.strokeStyle = palette.ring;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

window.MiniMap = MiniMap;
