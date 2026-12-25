/**
 * Cahier de plans A3 paysage, composé dans le navigateur à partir de la maquette 3D et du projet :
 * couverture avec cartouche, axonométrie, écorché, plans cotés à l’échelle, vues, descriptif sommaire,
 * estimation facultative et, en annexe, les PDF fournis par l’architecte (rendus page par page).
 * Rien n’est envoyé au serveur : le PDF est assemblé et téléchargé localement.
 */
const PlanBook = (() => {
  const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : typeof require === 'function' ? require('./levelHeights.js') : null;
  const Plans = typeof PlanGeometry !== 'undefined' ? PlanGeometry : typeof require === 'function' ? require('./planGeometry.js') : null;
  const W = 420, H = 297, M = 12, STRIP = 17;
  const C = {
    ink: '#1b2320', muted: '#5f6a63', paper: '#f4f2eb', rule: '#c9cbbf', dark: '#1d2620', sand: '#d8c7a0',
    gold: '#b78a3c', white: '#ffffff', room: '#ebe8de', annex: '#dfe5d8', glass: '#5b8ea0', cut: '#e6dfcd'
  };
  const SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250, 500, 1000];
  const FLOORS = { parquet: 'Parquet', oak: 'Parquet chêne', wood: 'Parquet', tiles: 'Carrelage', tile: 'Carrelage', stone: 'Pierre naturelle',
    concrete: 'Béton ciré', marble: 'Marbre', grass: 'Gazon', deck: 'Platelage bois', carpet: 'Moquette' };
  const MAX_ANNEX_PAGES = 30;
  const fr = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
  const fr1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fr2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pending = new Map();

  function identityModule() {
    if (typeof PdfIdentity !== 'undefined') return PdfIdentity;
    if (typeof globalThis !== 'undefined' && globalThis.PdfIdentity) return globalThis.PdfIdentity;
    if (typeof module !== 'undefined' && typeof require === 'function') {
      try { return require('./pdfIdentity.js'); } catch (_) { return null; }
    }
    return null;
  }
  function gateModule() {
    if (typeof DeliverableGate !== 'undefined') return DeliverableGate;
    if (typeof globalThis !== 'undefined' && globalThis.DeliverableGate) return globalThis.DeliverableGate;
    if (typeof module !== 'undefined' && typeof require === 'function') {
      try { return require('./deliverableGate.js'); } catch (_) { return null; }
    }
    return null;
  }

  // ---------- Bibliothèques chargées à la demande ----------
  function script(src, ready, integrity) {
    if (ready()) return Promise.resolve();
    if (pending.has(src)) return pending.get(src);
    const promise = new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = src;
      tag.crossOrigin = 'anonymous';
      if (integrity) tag.integrity = integrity;
      const fail = () => { tag.remove(); pending.delete(src); reject(new Error(`Bibliothèque indisponible (${new URL(src, location.href).pathname.split("/").pop()}). Vérifiez la connexion puis réessayez.`)); };
      const timer = setTimeout(fail, 15000);
      tag.onload = () => { clearTimeout(timer); ready() ? resolve() : fail(); };
      tag.onerror = () => { clearTimeout(timer); fail(); };
      document.head.append(tag);
    });
    pending.set(src, promise);
    return promise;
  }
  const loadJsPDF = () => script('assets/vendor/jspdf-4.2.1.umd.min.js', () => !!window.jspdf?.jsPDF, // copie locale vérifiée : fonctionne hors ligne
    'sha384-qovJwSBbRDPP5cEjCp8S0UP66wrvnjaa60XMOGzTNanrThcrGfXfnZkvgY8N1KT3').then(() => window.jspdf.jsPDF);
  const PDFJS = 'assets/vendor/';
  const loadPdfJs = () => script(`${PDFJS}pdf.min.js`, () => !!window.pdfjsLib).then(() => {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS}pdf.worker.min.js`;
    return window.pdfjsLib;
  });

  // ---------- Texte et formes (charte commune : js/pdfIdentity.js) ----------
  const ID = identityModule();
  const clean = value => ID.pdfSafe(value);
  const roomArea = room => ID.roomArea(room);
  const isHabitable = room => room.habitable !== false;
  // Aucun texte imprimé sous 6 points : en dessous, un tirage A3 réduit en A4 devient illisible.
  const text = (doc, value, x, y, size = 9, options = {}) => ID.text(doc, value, x, y, Math.max(6, size), options);
  function paragraph(doc, value, x, y, width, size = 9, lineHeight = 1.45, color = C.ink, maxLines = 99) {
    return ID.paragraph(doc, value, x, y, width, { size, lineHeight, color, maxLines });
  }
  function polygon(doc, points, style = 'F') {
    if (points.length < 3) return;
    const [x0, y0] = points[0];
    doc.lines(points.slice(1).map(([x, y], i) => [x - points[i][0], y - points[i][1]]), x0, y0, [1, 1], style, true);
  }
  const kicker = (doc, value, x, y, color = C.muted) => ID.caps(doc, value, x, y, { size: 7, color });
  const dashed = (doc, pattern, draw) => { doc.setLineDashPattern(pattern, 0); draw(); doc.setLineDashPattern([], 0); };

  // ---------- Images ----------
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Image illisible : ${src}`));
      img.src = src;
    });
  }
  /** Recadre (cover) ou ajuste (contain) une image au format demandé, en JPEG. */
  function jpeg(img, width, height, { fit = 'cover', background = C.paper, quality = 0.88 } = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d');
    g.fillStyle = background; g.fillRect(0, 0, width, height);
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const scale = fit === 'cover' ? Math.max(width / iw, height / ih) : Math.min(width / iw, height / ih);
    const w = iw * scale, h = ih * scale;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  }
  /**
   * Image préparée pour un cadre imprimé : 220 dpi au plus, et jamais agrandie au-delà de ses pixels réels
   * (un agrandissement alourdit le fichier sans rien ajouter à la netteté).
   */
  function printJpeg(img, widthMm, heightMm, { dpi = 220, quality = 0.86 } = {}) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, ratio = widthMm / heightMm;
    const native = iw / ih > ratio ? ih * ratio : iw; // largeur utile une fois l'image recadrée
    const width = Math.max(1, Math.round(Math.min(native, widthMm / 25.4 * dpi)));
    return jpeg(img, width, Math.max(1, Math.round(width / ratio)), { quality });
  }

  // ---------- Prises de vue de la maquette ----------
  function sceneHeight(data, hs) {
    const top = Math.max(0, ...data.rooms.map(r => Number(r.level) || 0), ...data.walls.map(w => Number(w.level) || 0));
    return hs.levelOffset(top) + LH.wallHeight(data.config, top);
  }
  /**
   * Vue quasi axonométrique : téléobjectif lointain, 35° au-dessus de l’horizon, depuis l’angle de l’entrée.
   * La distance et le point visé sont calculés pour que toute la maison (toiture et terrasses comprises)
   * remplisse le cadre de proportions `aspect` sans jamais en sortir.
   */
  function axonometric(data, hs, turn = 0, aspect = W / H, { height: cutHeight = null } = {}) {
    const bb = HouseAuto.bbox(data);
    const { out } = HouseAuto.findEntry(data, bb);
    const drawn = (data.canopies || []).filter(c => Number.isFinite(c.xMin) && Number.isFinite(c.zMax));
    const x0 = Math.min(bb.xMin ?? bb.cx - bb.w / 2, ...drawn.map(c => c.xMin)), x1 = Math.max(bb.xMax ?? bb.cx + bb.w / 2, ...drawn.map(c => c.xMax));
    const z0 = Math.min(bb.zMin ?? bb.cz - bb.d / 2, ...drawn.map(c => c.zMin)), z1 = Math.max(bb.zMax ?? bb.cz + bb.d / 2, ...drawn.map(c => c.zMax));
    const rise = Math.max(0, ...drawn.map(c => Number(c.rise) || 0));
    const height = cutHeight || sceneHeight(data, hs) + Math.max(0.6, rise);
    const base = Math.atan2(out.z, out.x) + Math.PI / 4 + turn;
    const elevation = 35 * Math.PI / 180, fov = 18, half = Math.tan(fov * Math.PI / 360);
    const back = [Math.cos(base) * Math.cos(elevation), Math.sin(elevation), Math.sin(base) * Math.cos(elevation)]; // de la maison vers l'appareil
    const right = [Math.sin(base), 0, -Math.cos(base)];
    const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const corners = [x0, x1].flatMap(x => [0, height].flatMap(y => [z0, z1].map(z => [x, y, z])));
    const look = [(x0 + x1) / 2, height / 2, (z0 + z1) / 2];
    let distance = 60;
    for (let i = 0; i < 8; i++) {
      const seen = corners.map(c => {
        const d = c.map((v, n) => v - look[n]), depth = distance - dot(d, back);
        return [dot(d, right) / depth, dot(d, up) / depth];
      });
      const [uMin, uMax] = [Math.min(...seen.map(s => s[0])), Math.max(...seen.map(s => s[0]))];
      const [vMin, vMax] = [Math.min(...seen.map(s => s[1])), Math.max(...seen.map(s => s[1]))];
      for (let n = 0; n < 3; n++) look[n] += (right[n] * (uMin + uMax) + up[n] * (vMin + vMax)) / 2 * distance;
      distance *= Math.max((uMax - uMin) / 2 / (half * aspect), (vMax - vMin) / 2 / half) * 1.06;
    }
    return { fov, look, interior: false, pos: look.map((v, n) => v + back[n] * distance) };
  }
  /** Rendu sur fond papier, arêtes encrées visibles ; coupe horizontale facultative (écorché). */
  function render(hs, shot, width, height, { section = false } = {}) {
    const r = hs.renderer, cam = hs.camera;
    const saved = {
      pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov, aspect: cam.aspect, bg: hs.scene.background,
      ratio: r.getPixelRatio(), exposure: r.toneMappingExposure, size: r.getSize(new THREE.Vector2()), section: hs.sectionEnabled, quality: hs.quality,
      overlay: hs.planOverlayManualVisible, exploded: hs.exploded, explodedTarget: hs.explodedTarget, ceilings: hs.ceilingsVisible, elevation: hs.elevationProgress,
      night: hs.night, nightTarget: hs.nightTarget, solarHour: hs.solarHour, notes: hs.clientMeasureGroup?.visible, fog: hs.scene.fog
    };
    try {
      if (hs.quality !== 'high') hs.setQuality('high');
      if (hs.clientMeasureGroup) hs.clientMeasureGroup.visible = false;
      if (Boolean(hs.sectionEnabled) !== section) hs.toggleSectionCut();
      hs.exploded = hs.explodedTarget = 0;
      hs.planOverlayManualVisible = false;
      hs.setElevation(1);
      hs.updateTechnicalAnimations?.();
      hs.night = hs.nightTarget = 0;
      hs.solarHour = SolarStudy.day;
      hs.setCeilingsVisible(!section);
      hs.applyAtmosphere();
      hs.scene.background = new THREE.Color(C.paper);
      hs.scene.fog = null; // la brume atmosphérique délave une vue prise de loin
      if (Number.isFinite(saved.exposure)) r.toneMappingExposure = saved.exposure * 0.62; // maquette claire sur papier clair : sans cela, les volumes s'effacent
      cam.position.fromArray(shot.pos);
      cam.lookAt(new THREE.Vector3().fromArray(shot.look));
      cam.fov = shot.fov;
      cam.aspect = width / height;
      cam.updateProjectionMatrix();
      r.setPixelRatio(1);
      r.setSize(width, height, false);
      r.render(hs.scene, cam);
      const out = document.createElement('canvas');
      out.width = width; out.height = height;
      const g = out.getContext('2d');
      g.filter = 'contrast(1.12) saturate(1.08)';
      g.drawImage(r.domElement, 0, 0, width, height);
      return out.toDataURL('image/jpeg', 0.92);
    } finally {
      if (Boolean(hs.sectionEnabled) !== Boolean(saved.section)) hs.toggleSectionCut();
      hs.scene.background = saved.bg;
      hs.scene.fog = saved.fog;
      hs.planOverlayManualVisible = saved.overlay;
      hs.exploded = saved.exploded || 0; hs.explodedTarget = hs.exploded;
      if (Number.isFinite(saved.elevation)) hs.setElevation(saved.elevation);
      hs.updateTechnicalAnimations?.();
      hs.explodedTarget = saved.explodedTarget;
      hs.night = saved.night; hs.nightTarget = saved.nightTarget; hs.solarHour = saved.solarHour;
      if (hs.clientMeasureGroup) hs.clientMeasureGroup.visible = saved.notes;
      hs.setCeilingsVisible(saved.ceilings ?? true);
      cam.position.copy(saved.pos); cam.quaternion.copy(saved.quat); cam.fov = saved.fov; cam.aspect = saved.aspect;
      cam.updateProjectionMatrix();
      if (saved.quality !== 'high') hs.setQuality(saved.quality);
      r.toneMappingExposure = saved.exposure;
      r.setPixelRatio(saved.ratio);
      r.setSize(saved.size.x, saved.size.y, false);
      hs.applyAtmosphere();
    }
  }

  // ---------- Cartouche et habillage ----------
  function info(data, sheet, options = {}) {
    const meta = ID.extractMeta(data, { cabinet: options.cabinet, date: options.date });
    return {
      project: meta.displayProject || nameForDisplay(meta.project),
      client: meta.client,
      architect: meta.agency,
      location: meta.location,
      phase: meta.phase,
      revision: meta.revision,
      date: meta.date,
      year: meta.year,
      meta,
      sheet
    };
  }
  // Nom de projet saisi en capitales : « VILLA SERENA » → « Villa Serena » (petits mots en minuscules).
  const SMALL_WORDS = /^(?:à|a|au|aux|de|du|des|d|la|le|les|l|et|en|sur|sous|avec)$/;
  function nameForDisplay(name) {
    if (name !== name.toLocaleUpperCase('fr-FR')) return name;
    return name.toLocaleLowerCase('fr-FR').replace(/\p{L}+/gu, (word, offset) =>
      offset && SMALL_WORDS.test(word) ? word : word[0].toLocaleUpperCase('fr-FR') + word.slice(1));
  }
  // Pièce saisie en capitales : « SALLE À MANGER » → « Salle à manger », sigles courts conservés (WC, SDB).
  function roomName(name = '') {
    if (name !== name.toLocaleUpperCase('fr-FR')) return name;
    const lower = name.replace(/\p{L}+/gu, word => (word.length <= 3 && !SMALL_WORDS.test(word.toLocaleLowerCase('fr-FR')) && !/[aeiouyàâéèêëîïôöûü]/i.test(word.slice(1)))
      ? word : word.toLocaleLowerCase('fr-FR'));
    return lower.charAt(0).toLocaleUpperCase('fr-FR') + lower.slice(1);
  }
  /** Bandeau-cartouche en pied de chaque planche : seules les mentions renseignées ont une case. */
  function strip(doc, data, sheet) {
    const i = info(data, sheet), y = H - M - STRIP, brandW = 62, codeW = 30;
    const cells = [
      ['Projet', i.project, 1.7], ['Planche', sheet.title, 1.9], ['Maître d’ouvrage', i.client, 1.4], ['Maître d’œuvre', i.architect, 1.5],
      ['Phase', i.phase, 1.3], ['Échelle', sheet.scale, 0.9], ['Date', i.date, 0.8], ['Indice', i.revision, 0.5]
    ].filter(([, value]) => String(value || '').trim());
    doc.setFillColor(C.white).rect(M, y, W - 2 * M, STRIP, 'F');
    doc.setFillColor(C.dark).rect(M, y, brandW, STRIP, 'F');
    ID.caps(doc, i.meta?.brand || 'ArchiCam Studio', M + 5, y + 7, { size: 8, color: C.white, maxWidth: brandW - 10 });
    text(doc, 'Cahier de plans', M + 5, y + 12, 7, { color: C.sand });
    const free = W - 2 * M - brandW - codeW, total = cells.reduce((sum, cell) => sum + cell[2], 0);
    let x = M + brandW;
    cells.forEach(([label, value, weight], index) => {
      const w = free * weight / total;
      if (index) doc.setDrawColor(C.rule).setLineWidth(0.18).line(x, y + 3, x, y + STRIP - 3);
      ID.caps(doc, label, x + 5, y + 6, { size: 6, maxWidth: w - 8 });
      ID.text(doc, value, x + 5, y + 11.6, 9, { bold: label === 'Planche', maxWidth: w - 8, minSize: 6.6 });
      x += w;
    });
    doc.setFillColor(C.dark).rect(W - M - codeW, y, codeW, STRIP, 'F');
    text(doc, sheet.code, W - M - codeW / 2, y + 7.6, 12, { bold: true, color: C.white, align: 'center' });
    if (sheet.page) text(doc, `${sheet.page} / ${sheet.pages}`, W - M - codeW / 2, y + 12.6, 7, { color: C.sand, align: 'center' });
    doc.setDrawColor(C.ink).setLineWidth(0.35).line(M, y, W - M, y);
  }
  function sheetFrame(doc, data, sheet) {
    doc.setFillColor(C.paper).rect(0, 0, W, H, 'F');
    strip(doc, data, sheet);
    doc.setDrawColor(C.ink).setLineWidth(0.35).rect(M, M, W - 2 * M, H - 2 * M);
    text(doc, sheet.title, M + 8, M + 14, 21, { serif: true, bold: true, maxWidth: W - 2 * M - 110 });
    ID.caps(doc, sheet.section, W - M - 8, M + 13.4, { size: 7, color: ID.PALETTE.goldInk, align: 'right', maxWidth: 100 });
    doc.setDrawColor(C.gold).setLineWidth(0.5).line(M + 8, M + 19, W - M - 8, M + 19);
  }
  const content = { x: M + 8, y: M + 26, w: W - 2 * M - 16, h: H - 2 * M - STRIP - 33 };

  // ---------- Plan coté à l’échelle ----------
  const levelTitle = level => level === 0 ? 'Rez-de-chaussée' : `Étage ${level}`;
  function levelBounds(data, level) {
    const walls = data.walls.filter(w => (Number(w.level) || 0) === level);
    const rooms = data.rooms.filter(r => (Number(r.level) || 0) === level && r.bounds);
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    const add = (x, z) => { xMin = Math.min(xMin, x); xMax = Math.max(xMax, x); zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); };
    walls.forEach(w => { add(...w.from); add(...w.to); });
    rooms.forEach(r => { add(r.bounds.xMin, r.bounds.zMin); add(r.bounds.xMax, r.bounds.zMax); });
    return { walls, rooms, xMin, xMax, zMin, zMax, valid: Number.isFinite(xMin) };
  }
  // Marges du dessin (mm) : deux lignes de cotes à gauche et en bas, nord à droite, échelle graphique en pied.
  const PLAN_MARGIN = { left: 21, right: 15, top: 5, bottom: 33 };
  function planScale(bounds, box) {
    const w = box.w - PLAN_MARGIN.left - PLAN_MARGIN.right, h = box.h - PLAN_MARGIN.top - PLAN_MARGIN.bottom;
    return SCALES.find(s => (bounds.xMax - bounds.xMin) * 1000 / s <= w && (bounds.zMax - bounds.zMin) * 1000 / s <= h) || SCALES.at(-1);
  }
  /** Positions des axes de murs perpendiculaires qui aboutissent à la façade cotée (cotes partielles). */
  function axisStops(walls, horizontal, edge) {
    const along = horizontal ? 0 : 1, across = 1 - along;
    const reaches = w => edge.sign > 0 ? Math.max(w.from[across], w.to[across]) > edge.at - 1.2 : Math.min(w.from[across], w.to[across]) < edge.at + 1.2;
    const stops = walls.filter(w => Math.abs(w.from[along] - w.to[along]) < 0.02 && reaches(w)).map(w => w.from[along]).sort((a, b) => a - b);
    return stops.filter((v, i) => !i || v - stops[i - 1] > 0.02).reduce((out, v) => (out.length && v - out.at(-1) < 0.3 ? out : [...out, v]), []);
  }
  /** Échelle graphique et mention d'échelle exacte. */
  function graphicScale(doc, x, y, k, denominator, note = '') {
    const bar = [1, 2, 5, 10, 20].filter(m => m * k <= 55).at(-1) || 1;
    for (let i = 0; i < 5; i++) doc.setFillColor(i % 2 ? C.white : C.ink).rect(x + i * bar * k / 5, y - 1.4, bar * k / 5, 1.4, 'F');
    doc.setDrawColor(C.ink).setLineWidth(0.18).rect(x, y - 1.4, bar * k, 1.4);
    text(doc, '0', x, y + 3.2, 6.4, { color: C.muted });
    text(doc, `${bar} m`, x + bar * k, y + 3.2, 6.4, { align: 'center', color: C.muted });
    text(doc, `Échelle 1:${denominator}`, x + bar * k + 8, y, 7.6, { bold: true });
    if (note) text(doc, note, x + bar * k + 30, y, 6.8, { color: C.muted });
  }
  /** Nom et surface d'une pièce, toujours tenus à l'intérieur de ses murs. */
  function roomLabel(doc, room, cx, cy, w, h, avoid = []) {
    const name = roomName(room.name || ''), area = `${fr.format(roomArea(room))} m²`;
    const turned = h > w * 1.35 && w < 17, run = (turned ? h : w) - 2.4, depth = (turned ? w : h) - 1.6;
    const fits = (lines, size) => { ID.face(doc, { bold: true }).setFontSize(size); return Math.max(...lines.map(l => doc.getTextWidth(l))) <= run && (lines.length + 1) * size * 0.42 <= depth; };
    const words = name.split(' '), layouts = [[name]];
    for (let i = 1; i < words.length; i++) layouts.push([words.slice(0, i).join(' '), words.slice(i).join(' ')]);
    let chosen = null;
    for (let size = 7.6; size >= 5 && !chosen; size -= 0.4) {
      const lines = layouts.filter(l => fits(l, size)).sort((a, b) => a.length - b.length || Math.max(...a.map(s => s.length)) - Math.max(...b.map(s => s.length)))[0];
      if (lines) chosen = { lines, size };
    }
    if (!chosen) return false;
    const { lines, size } = chosen, step = size * 0.42, all = [...lines, area];
    // Le nom glisse dans sa pièce s'il tomberait sur une porte ouverte.
    ID.face(doc, { bold: true }).setFontSize(size);
    const long = Math.max(...all.map(l => doc.getTextWidth(l))) / 2, tall = all.length * step / 2;
    const [hw, hh] = turned ? [tall, long] : [long, tall], fx = Math.max(0, w / 2 - hw - 1), fy = Math.max(0, h / 2 - hh - 1);
    const clear = ([dx, dy]) => avoid.every(([x1, y1, x2, y2]) => cx + dx + hw < x1 || cx + dx - hw > x2 || cy + dy + hh < y1 || cy + dy - hh > y2);
    const spots = [0, 0.35, -0.35, 0.7, -0.7, 1, -1].flatMap(p => [0, 0.35, -0.35, 0.7, -0.7, 1, -1].map(q => [p * fx, q * fy])).sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
    const [dx, dy] = (!room.poly && spots.find(clear)) || [0, 0];
    if (!clear([dx, dy])) doc.setFillColor(isHabitable(room) ? C.white : C.annex).rect(cx - hw - 0.4, cy - hh - 0.6, 2 * hw + 0.8, 2 * hh + 1, 'F');
    cx += dx; cy += dy;
    const top = -(all.length - 1) * step / 2 + size * 0.12;
    all.forEach((line, i) => {
      const last = i === all.length - 1;
      ID.face(doc, { bold: !last }).setFontSize(size).setTextColor(last ? C.muted : C.ink);
      const tw = doc.getTextWidth(line), d = top + i * step;
      if (turned) doc.text(line, cx + d, cy + tw / 2, { angle: 90 });
      else doc.text(line, cx - tw / 2, cy + d);
    });
    return true;
  }
  /**
   * Plan d'un niveau, à l'échelle exacte 1:`denominator`. Trois épaisseurs de trait : murs pochés,
   * menuiseries et contours, puis cotes et mouvements de porte. Cotes en mètres, entre axes des murs.
   */
  function drawPlan(doc, data, level, box, denominator, { note = 'Impression à 100 %, cotes en mètres entre axes des murs' } = {}) {
    const b = levelBounds(data, level), k = 1000 / denominator; // mm par mètre
    const inner = { x: box.x + PLAN_MARGIN.left, y: box.y + PLAN_MARGIN.top, w: box.w - PLAN_MARGIN.left - PLAN_MARGIN.right, h: box.h - PLAN_MARGIN.top - PLAN_MARGIN.bottom };
    const ox = inner.x + (inner.w - (b.xMax - b.xMin) * k) / 2, oz = inner.y + (inner.h - (b.zMax - b.zMin) * k) / 2;
    const X = x => ox + (x - b.xMin) * k, Z = z => oz + (z - b.zMin) * k, P = ([x, z]) => [X(x), Z(z)];

    b.rooms.forEach(room => {
      const rb = room.bounds, pts = room.poly || [[rb.xMin, rb.zMin], [rb.xMax, rb.zMin], [rb.xMax, rb.zMax], [rb.xMin, rb.zMax]];
      doc.setFillColor(isHabitable(room) ? C.white : C.annex).setDrawColor(C.rule).setLineWidth(0.12);
      polygon(doc, pts.map(P), isHabitable(room) ? 'F' : 'FD');
    });

    const swings = []; // débattements de porte et marches : à laisser libres de texte
    // Escaliers : les marches réelles de la maquette et la ligne de foulée, fléchée dans le sens de la montée.
    if (typeof HouseAuto !== 'undefined' && HouseAuto.stairGeometry) {
      (data.stairwells || []).filter(s => [level, level + 1].includes(Number(s.level) || 1) && HouseAuto.stairFits(s)).forEach(s => {
        const g = HouseAuto.stairGeometry(s, LH.storeyHeight(data.config, Math.max(0, (Number(s.level) || 1) - 1)));
        doc.setDrawColor(C.muted).setLineWidth(0.13);
        [...g.flights.flatMap(f => f.treads), ...(g.landings || [])].forEach(t => {
          if (t.poly) polygon(doc, t.poly.map(P), 'S');
          else {
            doc.rect(X(t.xMin), Z(t.zMin), (t.xMax - t.xMin) * k, (t.zMax - t.zMin) * k, 'S');
            swings.push([X(t.xMin), Z(t.zMin), X(t.xMax), Z(t.zMax)]);
          }
        });
        const path = (g.path || []).map(p => P([p.x, p.z]));
        if (path.length > 1) {
          doc.setDrawColor(ID.PALETTE.terra).setLineWidth(0.22);
          for (let i = 1; i < path.length; i++) doc.line(...path[i - 1], ...path[i]);
          const [x2, y2] = path.at(-1), [x1, y1] = path.at(-2), a = Math.atan2(y2 - y1, x2 - x1);
          [0.45, -0.45].forEach(d => doc.line(x2, y2, x2 - Math.cos(a + d) * 1.8, y2 - Math.sin(a + d) * 1.8));
        }
      });
    }

    b.walls.forEach(wall => {
      const length = wall.length || Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1]);
      if (length < 1e-3) return;
      const ux = (wall.to[0] - wall.from[0]) / length, uz = (wall.to[1] - wall.from[1]) / length;
      const nx = -uz, nz = ux, t = (wall.thick || 0.2) / 2;
      const at = s => [wall.from[0] + ux * s, wall.from[1] + uz * s];
      const solid = (s, e) => {
        const a = s <= 1e-6 ? -t : s, c = e >= length - 1e-6 ? length + t : e; // angles fermés aux extrémités
        const [x1, z1] = at(a), [x2, z2] = at(c);
        doc.setFillColor(C.ink);
        polygon(doc, [[x1 + nx * t, z1 + nz * t], [x2 + nx * t, z2 + nz * t], [x2 - nx * t, z2 - nz * t], [x1 - nx * t, z1 - nz * t]].map(P));
      };
      let last = 0;
      (wall.openings || []).slice().sort((p, q) => p.at - q.at).forEach(op => {
        const s = Math.max(0, op.at - op.w / 2), e = Math.min(length, op.at + op.w / 2);
        if (s > last) solid(last, s);
        const [x1, z1] = at(s), [x2, z2] = at(e);
        if (op.type === 'window' || op.type === 'bay') {
          doc.setFillColor(C.white);
          polygon(doc, [[x1 + nx * t, z1 + nz * t], [x2 + nx * t, z2 + nz * t], [x2 - nx * t, z2 - nz * t], [x1 - nx * t, z1 - nz * t]].map(P));
          doc.setDrawColor(C.ink).setLineWidth(0.18);
          [t, -t].forEach(a => doc.line(...P([x1 + nx * a, z1 + nz * a]), ...P([x2 + nx * a, z2 + nz * a])));
          doc.setDrawColor(C.glass).setLineWidth(0.3).line(...P([x1, z1]), ...P([x2, z2]));
        } else if (op.type === 'door' && op.fold) {
          doc.setDrawColor(C.ink).setLineWidth(0.3);
          Plans.foldLines(op).forEach(line => line.slice(1).forEach((q, i) => { const pt = ([u, v]) => { const [x, z] = at(op.at + u); return P([x + nx * v, z + nz * v]); }; doc.line(...pt(line[i]), ...pt(q)); }));
        } else if (op.type === 'door') Plans.doorPanels({ ...op, at: (s + e) / 2, w: e - s }).forEach(leaf => {
          const side = (leaf.side || 1) >= 0 ? 1 : -1, lw = leaf.w, end = leaf.hinge === 'end', [hx, hz] = at(leaf.at + (end ? lw : -lw) / 2), dir = end ? -1 : 1;
          doc.setDrawColor(C.ink).setLineWidth(0.3).line(...P([hx, hz]), ...P([hx + nx * side * lw, hz + nz * side * lw]));
          const tip = [hx + ux * dir * lw + nx * side * lw, hz + uz * dir * lw + nz * side * lw];
          swings.push([Math.min(X(hx), X(tip[0])), Math.min(Z(hz), Z(tip[1])), Math.max(X(hx), X(tip[0])), Math.max(Z(hz), Z(tip[1]))]);
          doc.setLineWidth(0.12);
          const pt = a => P([hx + (ux * dir * Math.cos(a) + nx * side * Math.sin(a)) * lw, hz + (uz * dir * Math.cos(a) + nz * side * Math.sin(a)) * lw]);
          for (let i = 0; i < 10; i++) doc.line(...pt(i * Math.PI / 20), ...pt((i + 1) * Math.PI / 20));
        });
        last = Math.max(last, e);
      });
      if (last < length) solid(last, length);
    });

    (data.columns || []).filter(c => (Number(c.level) || 0) === level).forEach(c => {
      Plans.columnParts(c).forEach(r => doc.setFillColor(C.ink).rect(X(r.x) - r.w * k / 2, Z(r.z) - r.d * k / 2, r.w * k, r.d * k, 'F'));
    });
    (data.steps || []).filter(s => (Number(s.level) || 0) === level).flatMap(Plans.stepTreads).forEach(t => {
      doc.setDrawColor(C.ink).setLineWidth(0.13).rect(X(t.xMin), Z(t.zMin), (t.xMax - t.xMin) * k, (t.zMax - t.zMin) * k, 'S');
    });
    // Auvents et pergolas au-dessus du plan de coupe : tireté.
    const footprint = (b.xMax - b.xMin) * (b.zMax - b.zMin);
    (data.canopies || []).filter(c => !c.auto && (Number(c.level) || 0) === level && (c.xMax - c.xMin) * (c.zMax - c.zMin) < footprint * 0.5).forEach(c => {
      doc.setDrawColor(C.muted).setLineWidth(0.15);
      dashed(doc, [1.4, 1], () => doc.rect(X(c.xMin), Z(c.zMin), (c.xMax - c.xMin) * k, (c.zMax - c.zMin) * k, 'S'));
    });

    b.rooms.forEach(room => {
      const c = room.center || { x: (room.bounds.xMin + room.bounds.xMax) / 2, z: (room.bounds.zMin + room.bounds.zMax) / 2 };
      const wall = 0.16; // demi-épaisseurs de murs à déduire de l'emprise
      if (/^escalier/i.test(room.name || '') && (data.stairwells || []).length) return; // le dessin des marches le dit déjà
      roomLabel(doc, room, X(c.x), Z(c.z), (room.bounds.xMax - room.bounds.xMin - wall) * k, (room.bounds.zMax - room.bounds.zMin - wall) * k, swings);
    });

    // Cotes : partielles (axes des murs), puis totale. Un segment trop court pour son chiffre le porte en retrait.
    const dimension = (stops, offset, horizontal) => {
      const base = horizontal ? Z(b.zMax) + offset : X(b.xMin) - offset, at = horizontal ? X : Z;
      doc.setDrawColor(C.muted).setLineWidth(0.13);
      const line = (a, c) => horizontal ? doc.line(a, base, c, base) : doc.line(base, a, base, c);
      line(at(stops[0]), at(stops.at(-1)));
      stops.forEach(v => {
        const p = at(v);
        if (horizontal) { doc.line(p, base - 2.4, p, base + 1.2); doc.line(p - 0.9, base + 0.9, p + 0.9, base - 0.9); }
        else { doc.line(base - 1.2, p, base + 2.4, p); doc.line(base - 0.9, p + 0.9, base + 0.9, p - 0.9); }
      });
      stops.slice(1).forEach((v, i) => {
        const label = fr2.format(v - stops[i]), mid = (at(v) + at(stops[i])) / 2, room = (v - stops[i]) * k;
        ID.face(doc).setFontSize(7).setTextColor(C.ink);
        const tw = doc.getTextWidth(label);
        if (tw + 0.8 > room) { doc.setFontSize(Math.max(5, 7 * room / (tw + 0.8))); }
        const used = doc.getTextWidth(label);
        if (used > room + 0.4) return; // illisible à cette échelle : la cote totale reste juste
        if (horizontal) doc.text(label, mid - used / 2, base - 1.1);
        else doc.text(label, base - 1.1, mid + used / 2, { angle: 90 });
      });
    };
    if (b.walls.length) {
      const xs = b.walls.flatMap(w => [w.from[0], w.to[0]]), zs = b.walls.flatMap(w => [w.from[1], w.to[1]]);
      const wx = [Math.min(...xs), Math.max(...xs)], wz = [Math.min(...zs), Math.max(...zs)];
      const chain = (stops, [lo, hi]) => [lo, ...stops.filter(v => v > lo + 0.3 && v < hi - 0.3), hi];
      const bottom = chain(axisStops(b.walls, true, { at: wz[1], sign: 1 }), wx), left = chain(axisStops(b.walls, false, { at: wx[0], sign: -1 }), wz);
      if (bottom.length > 2) dimension(bottom, 8, true);
      dimension(wx, bottom.length > 2 ? 14.5 : 8, true);
      if (left.length > 2) dimension(left, 7, false);
      dimension(wz, left.length > 2 ? 13.5 : 7, false);
    }
    ID.northArrow(doc, data, box.x + box.w - 7, box.y + 10, 5, { color: C.ink, note: false });
    graphicScale(doc, box.x + 4, box.y + box.h - 5, k, denominator, [note, ID.north(data).known ? '' : 'nord à confirmer'].filter(Boolean).join(' · '));
  }

  // ---------- Planches ----------
  /** Tableau des surfaces ; les lignes se resserrent pour tenir dans `maxHeight`. Renvoie l'ordonnée finale. */
  function roomTable(doc, rooms, x, y, w, maxHeight = 180, { title = 'Surfaces', notes = false, rowMax = 6.6 } = {}) {
    const annexes = rooms.filter(r => !isHabitable(r)), main = rooms.filter(isHabitable);
    const ordered = [...main, ...annexes].map(r => ({ ...r, size: roomArea(r) }));
    const rowH = Math.min(rowMax, (maxHeight - 22) / Math.max(1, ordered.length)), size = Math.min(9.6, Math.max(7.4, rowH * 1.24));
    text(doc, title, x, y + 2, 13, { serif: true, bold: true });
    let row = y + 6;
    doc.setDrawColor(C.ink).setLineWidth(0.3).line(x, row, x + w, row);
    ordered.forEach(room => {
      const base = row + rowH * 0.66;
      const color = isHabitable(room) ? C.ink : C.muted;
      text(doc, roomName(room.name), x, base, size, { maxWidth: notes ? w * 0.24 : w - 44, color });
      text(doc, FLOORS[room.floorType] || '', x + w - 20, base, size - 1, { color: C.muted, align: 'right', maxWidth: 26 });
      text(doc, `${fr1.format(room.size)} m²`, x + w, base, size, { align: 'right', bold: isHabitable(room), color });
      if (notes && room.desc) text(doc, room.desc, x + w * 0.26, base, size - 1, { color: C.muted, maxWidth: w * 0.74 - 48 });
      row += rowH;
      doc.setDrawColor(ID.PALETTE.hair).setLineWidth(0.15).line(x, row, x + w, row);
    });
    const sum = list => list.reduce((s, r) => s + roomArea(r), 0);
    doc.setFillColor('#e9e5d8').rect(x, row, w, 8, 'F');
    text(doc, 'Surface habitable', x + 2.5, row + 5.3, 8.6, { bold: true });
    text(doc, `${fr1.format(sum(main))} m²`, x + w - 2.5, row + 5.3, 8.6, { bold: true, align: 'right' });
    row += 8;
    if (annexes.length) {
      text(doc, 'Annexes', x + 2.5, row + 5, 8, { color: C.muted });
      text(doc, `${fr1.format(sum(annexes))} m²`, x + w - 2.5, row + 5, 8, { align: 'right', color: C.muted });
      row += 7;
    }
    return row;
  }

  // ---------- Libellés des vues ----------
  const ACCENTS = { aerienne: 'aérienne', aerien: 'aérien', facade: 'façade', facades: 'façades', sejour: 'séjour', etage: 'étage', entree: 'entrée', veranda: 'véranda',
    verandas: 'vérandas', detail: 'détail', arriere: 'arrière', degagement: 'dégagement', interieur: 'intérieur', exterieur: 'extérieur' };
  /** « vue aerienne (4 décembre 2026) » → « Vue aérienne » : accents, capitale initiale, ni date ni parenthèse technique. */
  function viewLabel(view) {
    const label = roomName(String(view?.label || '').replace(/\s*\([^)]*(?:\d{4}|maquette|capture|\bIA\b)[^)]*\)/gi, '').replace(/\s*[—-]\s*(?:vue (?:int[ée]rieure |ext[ée]rieure )?de r[ée]f[ée]rence|rendu IA)\s*$/i, '').replace(/\s+/g, ' ').trim() || 'Vue du projet')
      .replace(/\p{L}+/gu, word => ACCENTS[word] || (ACCENTS[word.toLowerCase()] ? ACCENTS[word.toLowerCase()].replace(/^./, c => c.toUpperCase()) : word));
    return label.charAt(0).toLocaleUpperCase('fr-FR') + label.slice(1);
  }
  /** Note rédigée pour l'image ; les remarques de fabrication (logiciel, capture, IA) ne regardent pas le client. */
  function viewNote(view) {
    const note = String(view?.notes || '').trim();
    return /three\.?js|webgl|capture|maquette|rendu|\bIA\b|prompt|r[ée]f[ée]rence|planche|g[ée]n[ée]r/i.test(note) ? '' : note;
  }
  /** Pièce de la maquette montrée par une vue, si elle est identifiable sans ambiguïté. */
  function viewRoom(view, data) {
    if (view?.category === 'plan' || view?.category === 'facade' || view?.category === 'aerial') return null;
    const rooms = data?.rooms || [], label = String(view?.label || '').toLowerCase();
    if (view?.room) return (typeof roomById === 'function' ? roomById(rooms, view.room) : rooms.find(r => r.id === view.room)) || null;
    const named = rooms.filter(r => r.name && label.includes(String(r.name).toLowerCase())).sort((a, b) => b.name.length - a.name.length);
    return named[0] && named.filter(r => r.name === named[0].name).length === 1 ? named[0] : null;
  }
  /** Faits tirés du projet pour la pièce montrée : surface, niveau, sol. */
  function viewFacts(view, data) {
    if (CATALOG_GROUPS[0].has(view)) return []; // une façade ou un jardin n'a pas la surface de la pièce voisine
    const room = viewRoom(view, data);
    if (!room) return [];
    const several = new Set((data.rooms || []).map(r => Number(r.level) || 0)).size > 1;
    return [['Surface', `${fr1.format(roomArea(room))} m²`], ...(several ? [['Niveau', levelTitle(Number(room.level) || 0)]] : []),
      ...(FLOORS[room.floorType] ? [['Sol', FLOORS[room.floorType]]] : [])];
  }
  const projectLevels = data => [...new Set((data.walls || []).map(w => Number(w.level) || 0))].sort((a, b) => a - b);
  /** Chiffres clés communs aux couvertures : les mêmes définitions que dans l'APS et le devis. */
  function keyFacts(data) {
    const rooms = data.rooms || [], levels = projectLevels(data).length || 1;
    const habitable = rooms.filter(isHabitable).reduce((s, r) => s + roomArea(r), 0);
    return [[`${fr.format(habitable)} m²`, 'Surface habitable'], [String(rooms.filter(ID.isMainRoom).length), 'Pièces principales'], [levels === 1 ? 'Plain-pied' : `R+${levels - 1}`, 'Niveaux']];
  }

  async function projectMedia(data) {
    const slug = window.ACTIVE_PROJECT_SLUG || data.meta?.slug;
    if (!slug) return { images: [], renders: [] };
    try {
      const response = await fetch(`api/gallery/media?project=${encodeURIComponent(slug)}`, { cache: 'no-store' });
      return response.ok ? await response.json() : { images: [], renders: [] };
    } catch { return { images: [], renders: [] }; }
  }

  async function publishedViews(data, options = {}, preloadedMedia = null) {
    const slug = window.ACTIVE_PROJECT_SLUG || data.meta?.slug;
    if (!slug || typeof ViewOrder === 'undefined') return [];
    const media = preloadedMedia || await projectMedia(data);
    return ViewOrder.views(media, slug, Infinity, options).filter(view =>
      view.published
      && (options.includePlans || view.category !== 'plan')
      && (typeof DeliverableGate === 'undefined' || DeliverableGate.isEligible(view))
    );
  }

  function defaultDeliverableScreen(view) {
    if (typeof DeliverableGate === 'undefined') return null;
    const verdict = DeliverableGate.evaluate(view);
    return verdict.eligible ? null : { exclude: true, reason: verdict.reason };
  }

  function viewSourceCaption(view, data, { fallbackKind = 'unknown', plural = false } = {}) {
    const G = gateModule();
    if (G && typeof G.imageCaption === 'function') {
      return view ? G.imageCaption(view, { project: data, plural }) : G.imageCaption(fallbackKind, { plural });
    }
    if (view?.ai === true) return plural ? 'Images générées par IA — non contractuelles' : 'Image générée par IA — non contractuelle';
    return plural ? 'Illustrations du projet' : 'Illustration du projet';
  }

  /**
   * Lit les PDF de l'architecte : chaque page est rendue en haute définition, son texte vectoriel est extrait
   * et la planche est identifiée (SheetClassifier) : distribution, coffrage, façade, coupe… L'architecte
   * peut corriger chaque proposition avant l'assemblage. `paperMm` donne le format d'origine de la page.
   */
  async function readSheets(files, onStatus = () => {}) {
    const list = Array.from(files || []).filter(file => file.type === 'application/pdf' || /\.pdf$/i.test(file.name));
    if (!list.length) return [];
    onStatus('Lecture de vos PDF…');
    const pdfjs = await loadPdfJs();
    const pages = [];
    for (const file of list) {
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      try {
        for (let n = 1; n <= pdf.numPages && pages.length < MAX_ANNEX_PAGES; n++) {
          onStatus(`Lecture de « ${file.name} » — page ${n}/${pdf.numPages}…`);
          const page = await pdf.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(4, 2600 / Math.max(base.width, base.height)) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
          const g = canvas.getContext('2d');
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: g, viewport }).promise;
          let text = '';
          try { text = (await page.getTextContent()).items.map(item => item.str).join(' '); } catch { /* page sans texte */ }
          const thumb = document.createElement('canvas');
          const k = 220 / Math.max(canvas.width, canvas.height);
          thumb.width = Math.round(canvas.width * k); thumb.height = Math.round(canvas.height * k);
          thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height);
          const guess = typeof SheetClassifier !== 'undefined' ? SheetClassifier.classify({ text, fileName: file.name })
            : { type: 'autre', level: null, label: file.name, discipline: 'annexe', confidence: 'none', reasons: [], scale: '' };
          const facadeArches = guess.type === 'facade' && typeof FacadeElements !== 'undefined' ? await FacadeElements.readFacadePage(page, pdfjs.OPS) : null;
          pages.push({ ...(facadeArches ? { facadeArches } : {}), name: file.name, page: n, total: pdf.numPages, width: canvas.width, height: canvas.height,
            paperMm: { w: base.width * 25.4 / 72, h: base.height * 25.4 / 72 },
            data: canvas.toDataURL('image/jpeg', 0.86), thumb: thumb.toDataURL('image/jpeg', 0.8), text,
            guess, type: guess.type, level: guess.level, label: guess.label, include: true, replaceGenerated: true });
        }
      } finally { pdf.destroy(); }
      if (pages.length >= MAX_ANNEX_PAGES) break;
    }
    return pages;
  }
  const annexPages = readSheets;

  /**
   * Échelle réellement imprimée d'une planche réduite (ou agrandie) pour tenir dans le cadre A3 :
   * `cell` pour la case Échelle du cartouche, `note` pour la ligne de source.
   */
  function printedScale(page, drawnWidthMm) {
    const declared = Number(String(page.scale || page.guess?.scale || '').split(/[/:]/)[1]);
    if (!declared || !page.paperMm?.w) return { cell: '', note: '' };
    const ratio = drawnWidthMm / page.paperMm.w;
    if (Math.abs(ratio - 1) < 0.03) return { cell: `1/${declared}`, note: `dessiné et imprimé au 1/${declared}` };
    const printed = Math.round(declared / ratio);
    return { cell: `1/${printed}`, note: `dessiné au 1/${declared}, imprimé au 1/${printed} (${ratio < 1 ? 'réduit' : 'agrandi'} pour l’A3)` };
  }

  // Couleur d'onglet par discipline : or (architecture), ardoise (structure), terre cuite (lots techniques).
  const DISCIPLINE_TONE = { architecture: C.gold, structure: '#5b6f7c', technique: '#a0583a', annexe: C.muted };
  /** Format ISO le plus proche d'une page (mm), quelle que soit son orientation. */
  function paperFormat(mm) {
    if (!mm?.w) return '';
    const long = Math.max(mm.w, mm.h), short = Math.min(mm.w, mm.h);
    const iso = [['A0', 1189, 841], ['A1', 841, 594], ['A2', 594, 420], ['A3', 420, 297], ['A4', 297, 210]];
    const [name, L, S] = iso.reduce((best, f) => Math.abs(f[1] - long) + Math.abs(f[2] - short) < Math.abs(best[1] - long) + Math.abs(best[2] - short) ? f : best);
    return Math.abs(L - long) < 25 && Math.abs(S - short) < 25 ? `${name} ${long > short && mm.w > mm.h ? 'paysage' : 'portrait'}` : `${Math.round(mm.w)} × ${Math.round(mm.h)} mm`;
  }
  const IDENTIFIED = { title: 'Lue dans le cartouche', likely: 'Déduite du contenu', low: 'À confirmer', none: 'Choisie par l’architecte' };

  /**
   * Planche fournie par l'architecte, mise en valeur comme un tirage : feuille blanche montée avec ombre
   * et filet d'or, onglet de discipline, colonne d'informations (échelles, format d'origine, source),
   * nord, et — pour un plan de distribution — le tableau des surfaces de la maquette au même niveau.
   */
  function architectSheet(doc, data, sheet) {
    const page = sheet.annex;
    const discipline = (typeof SheetClassifier !== 'undefined' && SheetClassifier.TYPES[page.type]?.discipline) || 'annexe';
    const tone = DISCIPLINE_TONE[discipline] || C.muted;
    const side = 88, area = { x: content.x, y: content.y + 2, w: content.w - side - 10, h: content.h - 4 };
    const pad = 5, ratio = Math.min((area.w - 2 * pad) / page.width, (area.h - 2 * pad) / page.height);
    const w = page.width * ratio, h = page.height * ratio;
    const ix = area.x + (area.w - w) / 2, iy = area.y + (area.h - h) / 2;
    // Échelle honnête : celle du cartouche d'origine, corrigée de la réduction au format A3.
    const scale = printedScale(page, w);
    sheet.scale = scale.cell;
    sheetFrame(doc, data, sheet);

    // Tirage monté : feuille blanche et filet à la couleur de la discipline.
    doc.setFillColor(C.white).rect(ix - pad, iy - pad, w + 2 * pad, h + 2 * pad, 'F');
    doc.setDrawColor(tone).setLineWidth(0.35).rect(ix - pad, iy - pad, w + 2 * pad, h + 2 * pad);
    doc.addImage(page.data, 'JPEG', ix, iy, w, h);

    // Colonne d'informations.
    const sx = area.x + area.w + 10, sw = side;
    doc.setFillColor(tone).rect(sx, content.y, sw, 2.2, 'F');
    const DISC = typeof SheetClassifier !== 'undefined' ? SheetClassifier.DISCIPLINES : {};
    text(doc, (DISC[discipline] || 'Document').toUpperCase(), sx, content.y + 9, 6.2, { bold: true, color: tone, space: 0.8 });
    text(doc, 'Planche de l’architecte', sx, content.y + 16, 12.5, { serif: true, bold: true, color: C.ink });
    const levelLabel = Number.isInteger(page.level) && typeof SheetClassifier !== 'undefined' ? SheetClassifier.levelName(page.level) : '';
    const rows = [
      ['Niveau', levelLabel],
      ['Échelle dessinée', page.scale || page.guess?.scale ? (page.scale || page.guess.scale) : 'non indiquée'],
      ['Échelle imprimée', scale.cell],
      ['Format d’origine', paperFormat(page.paperMm)],
      ['Source', `${page.name}${page.total > 1 ? ` · p. ${page.page}/${page.total}` : ''}`],
      ['Identification', page.type !== page.guess?.type || page.level !== page.guess?.level ? 'Choisie par l’architecte' : IDENTIFIED[page.guess?.confidence]]
    ].filter(([, value]) => value);
    let ry = content.y + 22;
    rows.forEach(([label, value]) => {
      doc.setDrawColor(C.rule).setLineWidth(0.2).line(sx, ry, sx + sw, ry);
      text(doc, label.toUpperCase(), sx, ry + 4.6, 5.2, { bold: true, color: C.muted, space: 0.5 });
      text(doc, value, sx + sw, ry + 4.6, 7.4, { align: 'right', maxWidth: sw - 30 });
      ry += 7.2;
    });
    doc.setDrawColor(C.rule).line(sx, ry, sx + sw, ry);
    if (scale.note) ry = paragraph(doc, `Plan ${scale.note}. Les cotes inscrites font foi.`, sx, ry + 6, sw, 6.8, 1.4, C.muted, 3) + 2;
    // Barre d'échelle graphique réelle si l'échelle imprimée 1/N est connue.
    const printedDen = Number(String(scale.cell || '').split(/[/:]/)[1]);
    if (Number.isFinite(printedDen) && printedDen > 0) {
      const kScale = 1000 / printedDen;
      const barM = [1, 2, 5, 10, 20].filter(m => m * kScale <= sw - 18).at(-1) || 1;
      const barW = barM * kScale;
      if (barW >= 8 && barW <= sw) {
        const by = ry + 6;
        for (let b = 0; b < 5; b++) {
          doc.setFillColor(b % 2 ? C.white : C.ink).rect(sx + b * barW / 5, by, barW / 5, 1.4, 'F');
        }
        doc.setDrawColor(C.ink).setLineWidth(0.2).rect(sx, by, barW, 1.4);
        text(doc, '0', sx, by + 4.4, 5.6, { color: C.muted });
        text(doc, `${barM} m`, sx + barW, by + 4.4, 5.6, { align: 'center', color: C.muted });
        text(doc, scale.cell, sx + sw, by + 4.2, 6, { bold: true, align: 'right', color: tone });
        ry = by + 9;
      }
    }
    // Nord, pour les plans d'implantation et de niveau.
    if (['masse', 'situation', 'distribution', 'coffrage', 'fondation', 'toiture'].includes(page.type)) {
      ID.northArrow(doc, data, sx + sw - 6, ry + 10, 4.2, { note: false });
      text(doc, ID.north(data).known ? 'Orientation de la maquette' : 'Nord à confirmer', sx, ry + 11, 7, { color: C.muted });
      ry += 20;
    }
    // Surfaces de la maquette au même niveau : la planche et le modèle se contrôlent mutuellement.
    const rooms = page.type === 'distribution' && Number.isInteger(page.level) ? data.rooms.filter(r => (Number(r.level) || 0) === page.level) : [];
    if (rooms.length && ry < content.y + content.h - 70) roomTable(doc, rooms, sx, ry + 6, sw, content.y + content.h - ry - 18);
    // Mentions d'authenticité en pied de colonne.
    const footY = content.y + content.h - 4;
    doc.setDrawColor(tone).setLineWidth(0.2).line(sx, footY - 4.2, sx + 14, footY - 4.2);
    text(doc, 'Planche originale, reproduite sans retouche', sx, footY, 7, { color: C.muted, maxWidth: sw });
  }

  /** Niveau d'une planche de référence d'après son titre (« Rez-de-chaussée », « Étage 2 »…), sinon null. */
  function sheetLevel(title) {
    if (/rez|\brdc\b/i.test(title)) return 0;
    const match = /[ée]tage\s*(\d+)?/i.exec(title);
    return match ? Number(match[1]) || 1 : null;
  }
  /**
   * Planches de référence du projet. Un plan calé (config.planImage) est imprimé à une échelle exacte ;
   * les autres sont annoncées « sans échelle ». Un plan de niveau reçoit le tableau de ses surfaces ;
   * deux planches en hauteur se partagent une page.
   */
  function artSheet(doc, data, sheet) {
    const plates = sheet.plates, plan = data.config?.planImage;
    const level = plates.length === 1 ? sheetLevel(plates[0].title) : null;
    const rooms = level === null ? [] : data.rooms.filter(r => (Number(r.level) || 0) === level);
    const side = rooms.length ? 100 : 0, gap = 12, area = { w: content.w - (side ? side + gap : 0), h: content.h };
    const cellW = (area.w - gap * (plates.length - 1)) / plates.length, name = url => String(url || '').split('/').pop();
    const calibrated = plates.length === 1 && plan?.calibrated && plan.pxPerMeter > 0 && name(plan.url) === name(plates[0].source);
    const metres = calibrated ? { w: plates[0].img.naturalWidth / plan.pxPerMeter, h: plates[0].img.naturalHeight / plan.pxPerMeter } : null;
    const denominator = metres && SCALES.find(s => metres.w * 1000 / s <= cellW - 6 && metres.h * 1000 / s <= area.h - 6);
    sheet.scale = denominator ? `1:${denominator}` : 'Sans échelle';
    sheetFrame(doc, data, sheet);
    const captionH = plates.length > 1 ? 9 : 0;
    plates.forEach(({ img, title }, n) => {
      const iw = img.naturalWidth, ih = img.naturalHeight, pad = 3;
      const k = denominator ? 1000 / denominator / plan.pxPerMeter : Math.min((cellW - 2 * pad) / iw, (area.h - captionH - 2 * pad) / ih);
      const w = iw * k, h = ih * k, x = content.x + n * (cellW + gap) + (cellW - w) / 2, y = content.y + (area.h - captionH - h) / 2;
      doc.setFillColor(C.white).setDrawColor(C.rule).setLineWidth(0.2).rect(x - pad, y - pad, w + 2 * pad, h + 2 * pad, 'FD');
      const px = Math.min(iw, Math.round(w / 25.4 * 300));
      doc.addImage(jpeg(img, px, Math.round(px * ih / iw), { quality: 0.9, background: C.white }), 'JPEG', x, y, w, h);
      if (captionH) text(doc, title, x - pad, content.y + area.h - 1, 9.5, { serif: true, bold: true });
    });
    if (!rooms.length) return;
    const x = content.x + area.w + gap;
    const y = roomTable(doc, rooms, x, content.y, side, 170);
    ID.northArrow(doc, data, x + 7, y + 18, 5, { note: false });
    paragraph(doc, [denominator ? `Planche imprimée au 1:${denominator}, impression à 100 %.` : 'Planche reproduite sans échelle garantie.', 'Les cotes inscrites sur la planche font foi. Les surfaces sont celles de la maquette.', ID.north(data).known ? '' : 'Nord à confirmer.'].filter(Boolean).join(' '), x + 18, y + 13, side - 18, 7.6, 1.45, C.muted, 6);
  }

  /**
   * Diptyque : la planche technique de l'architecte et sa version d'ambiance IA, montées côte à côte à la
   * même taille, sur fond lin. Légendes, contrôle géométrique et mention « non contractuel ».
   */
  async function diptychSheet(doc, data, sheet) {
    const page = sheet.annex, s = page.sublimed;
    sheet.scale = 'Sans échelle';
    sheetFrame(doc, data, sheet);
    const img = await loadImage(s.data);
    const gap = 14, cellW = (content.w - gap) / 2, cellH = content.h - 22;
    const mount = (data64, iw, ih, x, caption, note, tone) => {
      const k = Math.min((cellW - 12) / iw, (cellH - 12) / ih), w = iw * k, h = ih * k;
      const ix = x + (cellW - w) / 2, iy = content.y + 4 + (cellH - h) / 2;
      doc.setFillColor(C.white).rect(ix - 5, iy - 5, w + 10, h + 10, 'F');
      doc.setDrawColor(tone).setLineWidth(0.3).rect(ix - 5, iy - 5, w + 10, h + 10);
      doc.addImage(data64, 'JPEG', ix, iy, w, h);
      text(doc, caption, x + cellW / 2, content.y + cellH + 14, 9, { serif: true, bold: true, align: 'center' });
      text(doc, note, x + cellW / 2, content.y + cellH + 19.5, 6.6, { align: 'center', color: C.muted, maxWidth: cellW - 10 });
    };
    mount(page.data, page.width, page.height, content.x, 'Planche technique de l’architecte',
      `${page.name}${page.guess?.scale ? ` · dessinée au ${page.guess.scale}` : ''} · les cotes font foi`, C.ink);
    mount(jpeg(img, img.naturalWidth, img.naturalHeight, { background: C.white, quality: 0.92 }), img.naturalWidth, img.naturalHeight,
      content.x + cellW + gap, 'Version d’ambiance', `Rendu d’ambiance illustratif non contractuel${s.fidelity ? ` · ${typeof FidelityCheck !== 'undefined' ? FidelityCheck.describe(s.fidelity) : ''}` : ''}`, C.gold);
    // Filet d'or central, comme la pliure d'un portfolio.
    doc.setDrawColor(C.gold).setLineWidth(0.25).line(content.x + cellW + gap / 2, content.y + 8, content.x + cellW + gap / 2, content.y + cellH - 4);
  }

  /**
   * Répartit les planches de référence en pages : une page par planche, sauf les planches en hauteur qui
   * n'ont pas de tableau de surfaces, montées par deux (elles n'occuperaient sinon qu'un tiers de la feuille).
   */
  async function composeArtSheets(plates) {
    const loaded = [];
    for (const plate of plates) {
      try { loaded.push({ ...plate, img: await loadImage(plate.source) }); } catch { /* planche illisible ignorée */ }
    }
    const sheets = [], section = 'Planches de référence';
    let waiting = null;
    loaded.forEach(plate => {
      const upright = plate.img.naturalHeight > plate.img.naturalWidth && sheetLevel(plate.title) === null;
      if (upright && waiting) {
        waiting.plates.push(plate);
        waiting.title = `${waiting.title} · ${plate.title}`;
        waiting = null;
        return;
      }
      const sheet = { id: 'art', title: plate.title, section, plates: [plate] };
      sheets.push(sheet);
      if (upright) waiting = sheet;
    });
    return sheets;
  }

  /** Titre de planche d'architecte : libellé choisi (ou proposé), complété par le niveau si besoin. */
  function architectTitle(page) {
    if (typeof SheetClassifier === 'undefined') return page.label || page.name;
    const custom = page.label && page.label !== page.guess?.label ? page.label : null;
    return custom || SheetClassifier.label(page.type, page.level, {
      orientation: page.type === page.guess?.type ? (page.guess.label.match(/^Façade (.+)$/) || [])[1] : '',
      cut: page.type === page.guess?.type ? (page.guess.label.match(/^Coupe (.+)$/) || [])[1] : ''
    });
  }

  /** Planches proposées dans la fenêtre de composition, dans l’ordre du cahier. */
  const SECTIONS = [
    { id: 'synth', label: 'Planche de synthèse', hint: 'Le projet en une page : plan à l’échelle, vues principales, chiffres clés et surfaces' },
    { id: 'axo', label: 'Axonométrie', hint: 'Vue d’ensemble de la maquette' },
    { id: 'cut', label: 'Écorché — vue en coupe', hint: 'Coupe horizontale, mobilier visible' },
    { id: 'plans', label: 'Plans cotés à l’échelle', hint: 'Une planche par niveau' },
    { id: 'sections2d', label: 'Coupes 2D (maquette)', hint: 'Coupes A–A et B–B vectorielles exactes (si aucune coupe architecte)' },
    { id: 'roof2d', label: 'Plan de toiture (maquette)', hint: 'Tracé vectoriel exact des pentes et débords (si aucun plan de toiture)' },
    { id: 'views', label: 'Ambiances', hint: 'Les images ajoutées au cahier (4 au plus)' },
    { id: 'spec', label: 'Descriptif sommaire', hint: 'Pièces, surfaces, revêtements' },
    { id: 'estimate', label: 'Estimation indicative (FCFA)', hint: 'Fourchette et métré', off: true }
  ];

  /**
   * Compose et télécharge le cahier selon la composition approuvée.
   * @param {object} options { data, studio, files (PDF d’annexe, facultatif), sections ({ axo: true, … }), onStatus }
   * Les images d’ambiance sont celles explicitement ajoutées au cahier ; aucune n’est incluse par défaut.
   */
  async function exportBook({ data, studio, files = null, annexes: prepared = null, sections = {}, includeEstimate, cabinet: explicitCabinet, screen = null, onStatus = () => {} }) {
    const JsPDF = await loadJsPDF();
    await ID.loadFonts();
    const cabinet = explicitCabinet !== undefined ? explicitCabinet : await ID.loadCabinetProfile();
    const bookData = cabinet ? { ...data, cabinet } : data;
    const hs = studio?.hs || null;
    const on = id => (id === 'estimate' && includeEstimate !== undefined ? includeEstimate : sections[id] ?? !SECTIONS.find(s => s.id === id)?.off);
    // Planches de l'architecte : déjà lues et vérifiées dans la fenêtre de composition, sinon lues ici.
    const rawAnnexes = (prepared || await readSheets(files, onStatus)).filter(page => page.include !== false);
    const annexes = await Promise.all(rawAnnexes.map(async page => {
      if (typeof page.data === 'string' && page.data.startsWith('data:image/jpeg')) return page;
      const src = page.data || page.imageUrl;
      if (!src) return page;
      const img = await loadImage(src);
      const width = page.width || img.naturalWidth || img.width;
      const height = page.height || img.naturalHeight || img.height;
      return { ...page, width, height, data: jpeg(img, width, height, { background: C.white, quality: 0.9 }) };
    }));
    const TYPES = typeof SheetClassifier !== 'undefined' ? SheetClassifier.TYPES : {};
    const DISCIPLINES = typeof SheetClassifier !== 'undefined' ? SheetClassifier.DISCIPLINES : {};
    const architect = annexes.flatMap(page => {
      const info = TYPES[page.type] || { discipline: 'annexe', order: 900 };
      const sheet = { id: 'annex', annex: page, title: architectTitle(page), type: page.type, level: page.level, order: info.order,
        section: page.type === 'autre' || !TYPES[page.type] ? 'Annexe architecte' : `${DISCIPLINES[info.discipline]} · planche de l’architecte` };
      // Version d'ambiance IA retenue : soumise à la Porte E (fidèle v2 ou forçage tracé).
      const sublimedAllowed = page.sublimed?.data && page.sublimedInclude && (typeof DeliverableGate === 'undefined'
        || DeliverableGate.isEligible({ id: page.sublimed.id || 'photor-planche', ai: true, fidelity: page.sublimed.fidelity, fidelityOverride: page.sublimed.fidelityOverride }));
      const diptych = sublimedAllowed
        ? [{ ...sheet, id: 'diptych', title: `${sheet.title} — technique et ambiance`, section: `${DISCIPLINES[info.discipline] || 'Architecture'} · version d’ambiance` }] : [];
      return [sheet, ...diptych];
    }).sort((a, b) => a.order - b.order || (a.level ?? 0) - (b.level ?? 0));
    // Un plan de distribution fourni par l'architecte remplace le plan généré du même niveau (sauf avis contraire).
    const replacedLevels = new Set(annexes.filter(p => p.type === 'distribution' && p.replaceGenerated !== false && Number.isInteger(p.level)).map(p => p.level));
    const byOrder = (min, max) => architect.filter(s => s.order >= min && s.order < max);
    onStatus('Prises de vue de la maquette…');
    const media = await projectMedia(data);
    const allViews = await publishedViews(data, {}, media);
    const gateScreen = typeof screen === 'function' ? screen : defaultDeliverableScreen;
    const { kept: views, excluded } = await screenViews(allViews.filter(view => view.book), gateScreen, onStatus);
    const eligibleEditionSheets = (data.edition?.sheets || []).map(s => {
      const resolved = typeof DeliverableGate !== 'undefined'
        ? DeliverableGate.resolveSheetSource(s, media.images || [])
        : { source: s.art || s.preview, fallback: false, reason: '' };
      if (resolved.fallback && s.art) excluded.push({ view: { label: `${s.title} (version IA)` }, reason: resolved.reason || 'écart géométrique' });
      return { title: s.title, source: resolved.source };
    }).filter(s => Boolean(s.source));
    const artSheets = on('plans') ? await composeArtSheets(eligibleEditionSheets) : [];
    const levels = [...new Set(data.walls.map(w => Number(w.level) || 0))].sort((a, b) => a - b).filter(level => levelBounds(data, level).valid);
    const estimate = on('estimate') && typeof CostEstimate !== 'undefined' ? CostEstimate.estimate(data, data.estimate) : null;

    // Sommaire établi d’avance : les numéros de planche figurent dans les cartouches.
    // Plans : ceux de l'architecte et ceux tirés de la maquette, rangés ensemble par niveau.
    const generatedPlans = on('plans') && !eligibleEditionSheets.length
      ? levels.filter(level => !replacedLevels.has(level)).map(level => ({ id: 'plan', level, title: `Plan — ${levelTitle(level)}`, section: 'Plans · tirés de la maquette', order: 30 }))
      : [];
    const plans = [...generatedPlans, ...architect.filter(s => s.type === 'distribution')].sort((a, b) => (a.level ?? 99) - (b.level ?? 99));
    const hasTechMod = typeof TechnicalDrawings !== 'undefined';
    const hasArchitectSection = architect.some(s => s.type === 'coupe') || eligibleEditionSheets.some(s => /\bcoupe\b/i.test(s.title || ''));
    const hasArchitectRoof = architect.some(s => s.type === 'toiture') || eligibleEditionSheets.some(s => /\btoiture\b/i.test(s.title || ''));
    const generatedSections2d = hasTechMod && on('sections2d') && !hasArchitectSection && levels.length
      ? (levels.length === 1
        ? [{ id: 'section2d', axes: ['x', 'z'], title: 'Coupes A–A et B–B', section: 'Coupes · tirées de la maquette' }]
        : [{ id: 'section2d', axes: ['x'], title: 'Coupe longitudinale A–A', section: 'Coupes · tirées de la maquette' },
          { id: 'section2d', axes: ['z'], title: 'Coupe transversale B–B', section: 'Coupes · tirées de la maquette' }])
      : [];
    const generatedRoof2d = hasTechMod && on('roof2d') && !hasArchitectRoof && levels.length
      ? [{ id: 'roof2d', title: 'Plan de toiture', section: 'Toiture · tiré de la maquette' }]
      : [];
    // Ordre d'un dossier d'architecte : situation et masse, plans, façades et coupes, toiture, volumétrie,
    // images et notice, puis structure (BET) et lots techniques, enfin les documents non identifiés.
    const sheets = [{ id: 'cover', title: 'Couverture', section: 'Présentation' },
      ...(on('synth') ? [{ id: 'synth', title: 'Planche de synthèse', section: 'Synthèse du projet' }] : []),
      ...byOrder(0, 30),
      ...artSheets,
      ...plans,
      ...byOrder(31, 100),
      ...generatedSections2d,
      ...generatedRoof2d,
      ...(on('axo') && hs ? [{ id: 'axo', title: 'Axonométrie', section: 'Volumétrie' }] : []),
      ...(on('cut') && hs ? [{ id: 'cut', title: 'Écorché — vue en coupe', section: 'Volumétrie' }] : []),
      ...(on('views') && (views.length || hs)
        ? (views.length > 4
          ? Array.from({ length: Math.ceil(views.length / 4) }, (_, pageIdx) => ({
              id: 'views',
              viewsPage: pageIdx,
              title: `Ambiances · ${pageIdx + 1}/${Math.ceil(views.length / 4)}`,
              section: 'Images'
            }))
          : [{ id: 'views', viewsPage: 0, title: views.length ? 'Ambiances' : 'Vues de la maquette', section: 'Images' }])
        : []),
      ...(on('spec') ? [{ id: 'spec', title: 'Descriptif sommaire', section: 'Notice' }] : []),
      ...(estimate ? [{ id: 'estimate', title: 'Estimation indicative', section: 'Économie' }] : []),
      ...byOrder(100, 900),
      ...byOrder(900, Infinity)];
    sheets.forEach((sheet, i) => Object.assign(sheet, { code: `PL-${String(i).padStart(2, '0')}`, page: i + 1, pages: sheets.length }));
    const planBox = { x: content.x - 4, y: content.y, w: content.w - 100, h: content.h + 2 };
    sheets.filter(s => s.id === 'plan').forEach(s => { s.denominator = planScale(levelBounds(data, s.level), planBox); s.scale = `1:${s.denominator}`; });
    const topBounds = levelBounds(data, levels[levels.length - 1] || 0);
    const defaultTechScale = topBounds.valid ? planScale(topBounds, planBox) : 100;
    sheets.filter(s => s.id === 'roof2d').forEach(s => { s.denominator = defaultTechScale; s.scale = `1:${defaultTechScale}`; });
    sheets.filter(s => s.id === 'section2d').forEach(s => {
      const cuts = s.axes.map(axis => TechnicalDrawings.computeSection(data, { axis })).filter(c => c.valid), room = planBox.h / s.axes.length - 26;
      s.denominator = SCALES.find(d => cuts.every(c => (c.uMax - c.uMin) * 1000 / d <= planBox.w - 36 && (c.maxY - c.groundY) * 1000 / d <= room)) || SCALES.at(-1);
      s.scale = `1:${s.denominator}`;
    });

    const doc = ID.newDocument(JsPDF, { format: 'a3', orientation: 'landscape', title: `${nameForDisplay(data.meta?.name || 'Projet')} — Cahier de plans`,
      subject: 'Cahier de plans et présentation du projet', author: cabinet?.name || '' });

    // Couverture : meilleure vue éligible (façade/cover d’abord), sinon capture éligible, sinon axonométrie 3D (si scène active).
    const heroSize = ID.coverPictureSize(W, H);
    const pickedCover = typeof DeliverableGate !== 'undefined' ? DeliverableGate.pickCover(media) : null;
    const heroView = views[0] || (pickedCover
      ? { ...(pickedCover.item || {}), file: pickedCover.file, source: pickedCover.file, label: pickedCover.item?.label || 'Vue du projet',
          ...(pickedCover.kind === 'render' ? { sourceKind: 'render3d' } : {}) }
      : null);
    const heroSource = heroView?.source || null;
    const hero = heroSource
      ? printJpeg(await loadImage(heroSource), heroSize.w, heroSize.h)
      : (hs ? render(hs, axonometric(data, hs, 0, heroSize.w / heroSize.h), 2200, Math.round(2200 * heroSize.h / heroSize.w)) : null);

    for (const [index, sheet] of sheets.entries()) {
      if (index) doc.addPage('a3', 'landscape');
      onStatus(`Composition — ${sheet.code} ${sheet.title}…`);
      if (sheet.id === 'cover') cover(doc, bookData, sheet, hero, sheets, heroView, { cabinet });
      else if (sheet.id === 'synth') await drawSynthesisBoard(doc, bookData, sheet, studio, views);
      else if (sheet.id === 'axo') {
        sheetFrame(doc, bookData, sheet);
        const w = content.w - 96, h = content.h;
        doc.addImage(render(hs, axonometric(data, hs, 0, w / h), 2400, Math.round(2400 * h / w)), 'JPEG', content.x, content.y, w, h);
        sideNote(doc, content.x + w + 8, content.y, 88, 'Volumétrie d’ensemble',
          'Vue tirée de la maquette 3D du projet : volumes, toiture, ouvertures et abords dans leurs proportions réelles.',
          [['Hauteur sous plafond', LH.label(data, v => fr2.format(v))], ['Niveaux', levels.length === 1 ? 'Plain-pied' : `R+${levels.length - 1}`],
            ['Emprise', `${fr.format(HouseAuto.bbox(data).w)} × ${fr.format(HouseAuto.bbox(data).d)} m`]]);
      } else if (sheet.id === 'cut') {
        sheetFrame(doc, bookData, sheet);
        const w = content.w - 96, h = content.h;
        doc.addImage(render(hs, axonometric(data, hs, -Math.PI / 2, w / h, { height: sceneHeight(data, hs) * 0.5 }), 2400, Math.round(2400 * h / w), { section: true }), 'JPEG', content.x, content.y, w, h);
        sideNote(doc, content.x + w + 8, content.y, 88, 'La maison ouverte',
          `La maquette coupée à ${fr2.format(sceneHeight(data, hs) * 0.5)} m du sol : organisation des pièces, circulations et ameublement.`,
          data.rooms.filter(ID.isMainRoom).sort((a, b) => roomArea(b) - roomArea(a)).slice(0, 10).map(r => [roomName(r.name), `${fr1.format(roomArea(r))} m²`]));
      } else if (sheet.id === 'art') {
        artSheet(doc, bookData, sheet);
      } else if (sheet.id === 'plan') {
        sheetFrame(doc, bookData, sheet);
        drawPlan(doc, data, sheet.level, planBox, sheet.denominator);
        roomTable(doc, data.rooms.filter(r => (Number(r.level) || 0) === sheet.level), planBox.x + planBox.w + 6, content.y, content.x + content.w - planBox.x - planBox.w - 6, content.h - 10);
      } else if (sheet.id === 'section2d' && typeof TechnicalDrawings !== 'undefined') {
        sheetFrame(doc, bookData, sheet);
        const boxH = planBox.h / sheet.axes.length, x = planBox.x + planBox.w + 8;
        let y = content.y;
        sheet.axes.forEach((axis, n) => {
          const label = axis === 'x' ? 'Coupe longitudinale A–A' : 'Coupe transversale B–B';
          const sec = TechnicalDrawings.drawSectionPDF(doc, data, { ...planBox, y: planBox.y + n * boxH, h: boxH }, sheet.denominator, { axis, label });
          y = sideNote(doc, x, y, 92, label, n ? '' : 'Tracée depuis la maquette : murs coupés, dalles, niveaux, ouvertures vues au fond et toiture. Les fondations ne sont pas représentées.',
            [...(n ? [] : [['Hauteur sous plafond', sec.wallHLabel], ['Épaisseur de dalle', `${fr2.format(sec.slabThick || 0)} m`], ['Toiture', sec.roofTypeLabel]]),
              ...[...new Set((sec.cutRooms || []).map(r => roomName(r.name)))].slice(0, 9).map((name, i) => [i ? ' ' : 'Pièces traversées', name])]) + 12;
        });
      } else if (sheet.id === 'roof2d' && typeof TechnicalDrawings !== 'undefined') {
        sheetFrame(doc, bookData, sheet);
        const roof = TechnicalDrawings.drawRoofPlanPDF(doc, data, planBox, sheet.denominator);
        sideNote(doc, planBox.x + planBox.w + 8, content.y, 92, 'Plan de toiture',
          'Tracé depuis l’emprise de la maquette : débords, lignes de toiture et sens des pentes. À confirmer par l’étude de charpente ou d’étanchéité.',
          [['Type', roof.typeLabel || 'Toiture'],
            ['Pente', `${fr.format(roof.slopePercent || 0)} %${roof.type === 'flat' ? ' (à confirmer)' : ` (${roof.pitchDeg || 0}°)`}`],
            ...(roof.type === 'flat' ? [['Niveau de la terrasse', `+${fr2.format(roof.eaveY || 0)} m`]] : [['Égout', `+${fr2.format(roof.eaveY || 0)} m`], ['Faîtage', `+${fr2.format(roof.ridgeY || 0)} m`]]),
            ['Débord', `${fr2.format(roof.overhang || 0)} m`],
            ['Surface couverte', `${fr1.format(roof.roofArea || 0)} m²`]]);
      } else if (sheet.id === 'views') await viewsSheet(doc, bookData, sheet, views, studio);
      else if (sheet.id === 'spec') specification(doc, bookData, sheet);
      else if (sheet.id === 'estimate') estimateSheet(doc, bookData, sheet, estimate);
      else if (sheet.id === 'annex') architectSheet(doc, bookData, sheet);
      else if (sheet.id === 'diptych') await diptychSheet(doc, bookData, sheet);
    }
    const slug = (data.meta?.slug || window.ACTIVE_PROJECT_SLUG || 'projet').replace(/[^a-z0-9-]/gi, '-');
    doc.save(`${slug}-cahier-de-plans.pdf`);
    const missing = ID.missingFields(bookData, { cabinet });
    return { pages: sheets.length, annexes: annexes.length, excluded: excluded.map(e => ({ label: e.view.label, reason: e.reason })), missingFields: missing };
  }

  /**
   * Planche de synthèse A3 : le projet lu d'un seul regard. À gauche le plan du rez-de-chaussée à
   * l'échelle et les chiffres clés ; à droite la vue principale, jusqu'à trois vues complémentaires et
   * les surfaces par niveau. Rien n'y est affiché qui ne vienne du projet.
   */
  async function drawSynthesisBoard(doc, data, sheet, studio, views = []) {
    const hs = studio?.hs, levels = projectLevels(data), level = levels[0] ?? 0;
    const colW = 172, gap = 9, planBox = { x: content.x - 4, y: content.y, w: colW + 4, h: 158 };
    const bounds = levelBounds(data, level), denominator = planScale(bounds, planBox);
    sheet.section ||= 'Synthèse du projet';
    sheet.scale = bounds.valid ? `Plan 1:${denominator}` : '';
    sheetFrame(doc, data, sheet);
    if (bounds.valid) drawPlan(doc, data, level, planBox, denominator, { note: '' });

    // Chiffres clés et sols, sous le plan.
    const rooms = data.rooms || [], sum = list => list.reduce((s, r) => s + roomArea(r), 0);
    const bb = HouseAuto.bbox(data), annexes = sum(rooms.filter(r => !isHabitable(r)));
    let y = content.y + 164;
    const facts = [...keyFacts(data), [`${fr.format(annexes)} m²`, 'Annexes']];
    facts.forEach(([value, label], n) => {
      const x = content.x + n * colW / facts.length;
      ID.text(doc, value, x, y + 6, 17, { serif: true, bold: true, maxWidth: colW / facts.length - 4, minSize: 11 });
      ID.caps(doc, label, x, y + 11.5, { size: 6.2, color: ID.PALETTE.goldInk, maxWidth: colW / facts.length - 4 });
    });
    y += 21;
    const floors = [...rooms.reduce((map, r) => FLOORS[r.floorType] ? map.set(FLOORS[r.floorType], (map.get(FLOORS[r.floorType]) || 0) + roomArea(r)) : map, new Map())].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const details = [['Emprise au sol', `${fr1.format(bb.w)} × ${fr1.format(bb.d)} m`], ['Hauteur sous plafond', LH.label(data, v => fr2.format(v))], ...floors.map(([label, area]) => [`Sol : ${label.toLowerCase()}`, `${fr1.format(area)} m²`])];
    const cw = (colW - gap) / 2;
    details.slice(0, 6).forEach(([label, value], n) => {
      const x = content.x + (n % 2) * (cw + gap), ry = y + Math.floor(n / 2) * 8;
      doc.setDrawColor(ID.PALETTE.hair).setLineWidth(0.15).line(x, ry, x + cw, ry);
      text(doc, label, x, ry + 5.2, 8, { color: C.muted });
      text(doc, value, x + cw, ry + 5.2, 8.4, { bold: true, align: 'right', maxWidth: cw * 0.6 });
    });

    // Images : celles du projet d'abord, complétées par la maquette 3D puis par les coupes vectorielles.
    const rx = content.x + colW + 12, rw = content.w - colW - 12;
    const shots = [];
    for (const view of views.filter(v => v.source && v.category !== 'plan')) {
      if (shots.length === 4) break;
      try { const img = await loadImage(view.source); shots.push({ label: viewLabel(view), source: viewSourceCaption(view, data), draw: (x, yy, w, h) => doc.addImage(printJpeg(img, w, h), 'JPEG', x, yy, w, h) }); } catch { /* image illisible ignorée */ }
    }
    if (hs) {
      const shoot = (label, turn, section) => ({ label, source: viewSourceCaption(null, data, { fallbackKind: 'render3d' }),
        draw: (x, yy, w, h) => doc.addImage(render(hs, axonometric(data, hs, turn, w / h, section ? { height: sceneHeight(data, hs) * 0.5 } : {}), Math.round(w * 8), Math.round(h * 8), { section }), 'JPEG', x, yy, w, h) });
      shots.push(...[shoot('Axonométrie', 0, false), shoot('Écorché', -Math.PI / 2, true), shoot('Axonométrie opposée', Math.PI, false)].slice(0, Math.max(0, 4 - shots.length)));
    } else if (typeof TechnicalDrawings !== 'undefined') {
      ['x', 'z'].slice(0, Math.max(0, 3 - shots.length)).forEach(axis => shots.push({ label: axis === 'x' ? 'Coupe longitudinale' : 'Coupe transversale', source: 'Tracé de la maquette',
        draw: (x, yy, w, h) => TechnicalDrawings.drawSectionPDF(doc, data, { x, y: yy, w, h: h + 8 }, 150, { axis, compact: true }) }));
    }
    const caption = (shot, x, yy, w) => {
      text(doc, shot.label, x, yy + 4.8, 8.4, { bold: true, maxWidth: w });
      text(doc, shot.source, x, yy + 8.8, 6.4, { color: C.muted, maxWidth: w });
    };
    const tableH = 12 + levels.length * 7 + 9, small = shots.slice(1, 4), smallH = small.length ? 44 : 0;
    const heroH = content.h - tableH - (small.length ? smallH + 14 : 0) - 14;
    if (shots[0]) { shots[0].draw(rx, content.y, rw, heroH); caption(shots[0], rx, content.y + heroH, rw); }
    const smallY = content.y + heroH + 14, sw = (rw - 6 * (small.length - 1)) / Math.max(1, small.length);
    small.forEach((shot, n) => { shot.draw(rx + n * (sw + 6), smallY, sw, smallH); caption(shot, rx + n * (sw + 6), smallY + smallH, sw); });
    let ty = content.y + content.h - tableH + 6;
    const cols = [rx, rx + rw * 0.52, rx + rw * 0.76, rx + rw];
    [['Niveau', cols[0]], ['Habitable', cols[1], 'right'], ['Annexes', cols[2], 'right'], ['Total', cols[3], 'right']].forEach(([label, x, align]) => ID.caps(doc, label, x, ty, { size: 6.4, align }));
    doc.setDrawColor(C.ink).setLineWidth(0.3).line(rx, ty + 2, rx + rw, ty + 2);
    ty += 2;
    const row = (label, list, bold = false) => {
      const h = sum(list.filter(isHabitable)), a = sum(list.filter(r => !isHabitable(r)));
      text(doc, label, cols[0] + (bold ? 2.5 : 0), ty + 4.9, 8.4, { bold });
      [h, a, h + a].forEach((v, n) => text(doc, `${fr1.format(v)} m²`, cols[n + 1] - (bold && n === 2 ? 2.5 : 0), ty + 4.9, 8.4, { align: 'right', bold }));
      ty += 7;
      if (!bold) doc.setDrawColor(ID.PALETTE.hair).setLineWidth(0.15).line(rx, ty, rx + rw, ty);
    };
    levels.forEach(l => row(levelTitle(l), rooms.filter(r => (Number(r.level) || 0) === l)));
    doc.setFillColor('#e9e5d8').rect(rx, ty, rw, 7.2, 'F');
    row('Ensemble du projet', rooms, true);
  }

  async function exportSynthesisBoard({ data, studio, screen = null, onStatus = () => {} }) {
    const JsPDF = await loadJsPDF();
    await ID.loadFonts();
    const doc = ID.newDocument(JsPDF, { format: 'a3', orientation: 'landscape', title: `${nameForDisplay(data.meta?.name || 'Projet')} — Planche de synthèse`, subject: 'Planche de synthèse du projet' });
    onStatus('Composition de la planche de synthèse…');
    const rawViews = await publishedViews(data);
    const gateScreen = typeof screen === 'function' ? screen : defaultDeliverableScreen;
    const { kept: views } = await screenViews(rawViews, gateScreen, onStatus);
    await drawSynthesisBoard(doc, data, { code: 'PL-01', title: 'Planche de synthèse', section: 'Synthèse du projet' }, studio, views);
    const slug = (window.ACTIVE_PROJECT_SLUG || data.meta?.slug || 'projet').replace(/[^a-z0-9-]/gi, '-');
    doc.save(`${slug}-planche-de-synthese.pdf`);
    return { success: true };
  }

  /**
   * Contrôle des rendus avant un livrable : `screen(view)` (fourni par l'application, contrôle de fidélité)
   * renvoie { exclude, reason } ; les vues écartées sont rendues pour être annoncées à l'architecte.
   */
  async function screenViews(views, screen, onStatus = () => {}) {
    const activeScreen = typeof screen === 'function' ? screen : defaultDeliverableScreen;
    const kept = [], excluded = [];
    for (const [n, view] of views.entries()) {
      onStatus(`Contrôle géométrique ${n + 1}/${views.length}…`);
      let verdict = null;
      try { verdict = await activeScreen(view); } catch { verdict = null; }
      if (verdict?.exclude) excluded.push({ view, reason: verdict.reason || 'écart géométrique' });
      else kept.push(view);
    }
    return { kept, excluded };
  }
  /** Définition d'impression (dpi) d'une image posée sur `widthMm`. */
  const printDpi = (img, widthMm) => Math.round(img.naturalWidth / (widthMm / 25.4));

  // ---------- Catalogue d'images (A4 paysage) ----------
  const CATALOG = { w: 297, h: 210, m: 14 };
  const OUTDOOR = /fa[çc]ade|jardin|terrasse|v[ée]randa|porche|portique|ext[ée]rieur|a[ée]rienne|piscine|perron/i;
  const CATALOG_GROUPS = [
    { id: 'ext', title: 'Extérieurs', has: v => ['facade', 'aerial'].includes(v.category) || (!['living', 'room', 'plan'].includes(v.category) && OUTDOOR.test(v.label || '')) },
    { id: 'int', title: 'Intérieurs', has: v => ['living', 'room'].includes(v.category) },
    { id: 'other', title: 'Autres vues', has: v => !['facade', 'aerial', 'living', 'room', 'plan'].includes(v.category) && !OUTDOOR.test(v.label || '') },
    { id: 'plan', title: 'Plans et coupes', has: v => v.category === 'plan' }
  ];
  /** « Catalogue des intérieurs » n'est exact que si toutes les vues sont des intérieurs. */
  const catalogTitle = views => (views.length && views.every(CATALOG_GROUPS[1].has) ? 'Catalogue des intérieurs' : 'Catalogue d’images');

  function catalogPage(doc, meta, kind) {
    const { w, h, m } = CATALOG;
    doc.addPage('a4', 'landscape');
    doc.setFillColor(C.paper).rect(0, 0, w, h, 'F');
    return { footer: (page, pages) => {
      text(doc, [meta.displayProject, kind, meta.revision && `indice ${meta.revision}`, meta.date].filter(Boolean).join(' · '), m, h - 7, 7, { color: C.muted, maxWidth: 180 });
      text(doc, `Page ${page} / ${pages}`, w - m, h - 7, 7, { bold: true, align: 'right' });
    } };
  }

  /** Planches-index : une vignette, un numéro et une page par vue, sur autant de pages que nécessaire. */
  const INDEX = { cols: 5, rows: 4 };
  /** Peu de vues : des vignettes plus grandes, plutôt qu'une page aux trois quarts vide. */
  const indexColumns = count => (count <= 4 ? 2 : (count <= 6 ? 3 : (count <= 12 ? 4 : INDEX.cols)));
  function catalogIndex(doc, images, firstPage, cols = INDEX.cols) {
    const { w, h, m } = CATALOG, gap = 5, cw = (w - 2 * m - gap * (cols - 1)) / cols, lines = Math.ceil(images.length / cols);
    const ch = Math.min(cw * 0.62, (h - 50) / lines - 9.5);
    text(doc, 'Index des vues', m, 23, 21, { serif: true, bold: true });
    doc.setDrawColor(C.gold).setLineWidth(0.5).line(m, 28, w - m, 28);
    images.forEach(({ view, img, number }, n) => {
      const x = m + (n % cols) * (cw + gap), y = 33 + Math.floor(n / cols) * (ch + 9.5);
      doc.addImage(printJpeg(img, cw, ch, { dpi: 200, quality: 0.8 }), 'JPEG', x, y, cw, ch);
      text(doc, String(number).padStart(2, '0'), x, y + ch + 4.6, 7.4, { bold: true, color: ID.PALETTE.goldInk });
      ID.text(doc, viewLabel(view), x + 6, y + ch + 4.6, 7.4, { maxWidth: cw - 16, minSize: 6.2 });
      text(doc, `p. ${firstPage + number - 1}`, x + cw, y + ch + 4.6, 6.8, { color: C.muted, align: 'right' });
    });
  }

  /**
   * Une vue par page. L'image n'est jamais étirée ni assombrie : pleine largeur si sa définition le permet
   * (150 dpi), sinon posée à la taille où elle reste nette, avec son cartel à côté.
   */
  function catalogPlate(doc, data, { view, img, number }, group) {
    const { w, h, m } = CATALOG, iw = img.naturalWidth, ih = img.naturalHeight, ratio = iw / ih;
    const label = viewLabel(view), facts = viewFacts(view, data), note = viewNote(view), source = viewSourceCaption(view, data);
    const bandH = 34;
    if (printDpi(img, w) >= 150 && ratio >= 1.35) {
      doc.addImage(printJpeg(img, w, h - bandH), 'JPEG', 0, 0, w, h - bandH);
      const y = h - bandH + 11;
      text(doc, String(number).padStart(2, '0'), m, y, 17, { serif: true, color: C.gold });
      ID.text(doc, label, m + 13, y, 17, { serif: true, bold: true, maxWidth: 150, minSize: 11 });
      text(doc, source, m + 13, y + 6, 7.4, { color: C.muted });
      facts.forEach(([name, value], n) => {
        const x = w - m - (facts.length - n) * 34;
        ID.caps(doc, name, x, y - 4.4, { size: 6 });
        text(doc, value, x, y + 1, 9, { bold: true, maxWidth: 32 });
      });
      if (note && !facts.length) paragraph(doc, note, w - m - 100, y - 4, 100, 8, 1.4, C.muted, 3);
      return;
    }
    const area = { x: m, y: m, w: 206, h: h - 2 * m - 6 };
    let pw = Math.min(area.w, iw / 150 * 25.4), ph = pw / ratio;
    if (ph > area.h) { ph = area.h; pw = ph * ratio; }
    const x = area.x + (area.w - pw) / 2, y = area.y + (area.h - ph) / 2;
    doc.addImage(jpeg(img, Math.min(iw, Math.round(pw / 25.4 * 220)), Math.min(ih, Math.round(ph / 25.4 * 220)), { quality: 0.88 }), 'JPEG', x, y, pw, ph);
    const sx = area.x + area.w + 9, sw = w - m - sx;
    let cy = area.y + area.h / 2 - 28;
    ID.caps(doc, group, sx, cy, { size: 6.4, color: ID.PALETTE.goldInk });
    text(doc, String(number).padStart(2, '0'), sx, cy + 13, 26, { serif: true, color: C.gold });
    ID.face(doc, { serif: true, bold: true }).setFontSize(16);
    const lines = doc.splitTextToSize(clean(label), sw).slice(0, 4);
    doc.setTextColor(C.ink);
    lines.forEach((line, n) => doc.text(line, sx, cy + 24 + n * 6.6));
    cy += 24 + lines.length * 6.6;
    if (note) cy = paragraph(doc, note, sx, cy + 1, sw, 8, 1.45, C.muted, 6) + 1;
    facts.forEach(([name, value]) => {
      doc.setDrawColor(C.rule).setLineWidth(0.15).line(sx, cy, sx + sw, cy);
      text(doc, name, sx, cy + 5, 7.6, { color: C.muted });
      text(doc, value, sx + sw, cy + 5, 7.6, { bold: true, align: 'right', maxWidth: sw - 18 });
      cy += 7.2;
    });
    doc.setDrawColor(C.rule).setLineWidth(0.15).line(sx, cy, sx + sw, cy);
    paragraph(doc, source, sx, cy + 5, sw, 7, 1.4, C.muted, 3);
  }

  async function exportCatalog({ data, cabinet: explicitCabinet, screen = null, onStatus = () => {} }) {
    const JsPDF = await loadJsPDF();
    await ID.loadFonts();
    const cabinet = explicitCabinet !== undefined ? explicitCabinet : await ID.loadCabinetProfile();
    onStatus('Lecture du catalogue…');
    const listed = (await publishedViews(data, { keepDuplicates: true, includePlans: true })).filter(view => view.catalog);
    if (!listed.length) throw new Error('Le catalogue est vide : ajoutez-y des rendus depuis la galerie.');
    // Porte E : aucun rendu IA non fidèle n'entre dans un document remis au client sans forçage tracé.
    const { kept: items, excluded } = await screenViews(listed, screen, onStatus);
    if (!items.length) throw new Error('Toutes les images du catalogue s’écartent de la géométrie du projet : régénérez-les avant d’exporter.');
    const loaded = [];
    for (const [n, view] of items.entries()) {
      onStatus(`Préparation de l’image ${n + 1}/${items.length}…`);
      try { loaded.push({ view, img: await loadImage(view.source) }); } catch { /* image manquante ignorée */ }
    }
    if (!loaded.length) throw new Error('Les images du catalogue sont illisibles.');
    // Définition insuffisante pour une pleine page (150 dpi) : l'image est imprimée plus petite et signalée à l'écran.
    const lowRes = loaded.filter(({ img }) => printDpi(img, CATALOG.w) < 150).map(({ view, img }) => ({ label: viewLabel(view), dpi: printDpi(img, CATALOG.w) }));
    const groups = CATALOG_GROUPS.map(group => ({ ...group, images: loaded.filter(({ view }) => group.has(view)) })).filter(group => group.images.length);
    const images = groups.flatMap(group => group.images.map(entry => ({ ...entry, group: group.title })));
    images.forEach((entry, n) => { entry.number = n + 1; });

    const kind = catalogTitle(images.map(entry => entry.view)), title = nameForDisplay(data.meta?.name || 'Projet');
    const doc = ID.newDocument(JsPDF, { orientation: 'landscape', title: `${title} — ${kind}`, subject: 'Catalogue d’images', author: cabinet?.name || '' });
    const perPage = INDEX.cols * INDEX.rows, indexPages = Math.ceil(images.length / perPage), firstPage = 2 + indexPages;
    const hero = loaded[0], size = ID.coverPictureSize(CATALOG.w, CATALOG.h);
    const toc = drawCatalogCover(doc, data, printJpeg(hero.img, size.w, size.h), hero.view, images.length, { cabinet, kind });
    const meta = info(data, {}, { cabinet }).meta, footers = [];
    for (let n = 0; n < indexPages; n++) {
      footers.push(catalogPage(doc, meta, kind).footer);
      catalogIndex(doc, images.slice(n * perPage, (n + 1) * perPage), firstPage, indexColumns(images.length));
    }
    images.forEach(entry => {
      onStatus(`Composition — vue ${entry.number}/${images.length}…`);
      footers.push(catalogPage(doc, meta, kind).footer);
      catalogPlate(doc, data, entry, entry.group);
    });
    const pages = doc.getNumberOfPages();
    footers.forEach((footer, n) => { doc.setPage(n + 2); footer(n + 2, pages); });
    doc.setPage(1);
    ID.drawToc(doc, toc, [{ title: 'Index des vues', page: 2 }, ...groups.map(group => ({ title: `${group.title} (${group.images.length})`, page: firstPage + images.find(e => e.group === group.title).number - 1 }))], { scale: toc.scale });
    const slug = (window.ACTIVE_PROJECT_SLUG || data.meta?.slug || 'projet').replace(/[^a-z0-9-]/gi, '-');
    doc.save(`${slug}-${kind === 'Catalogue des intérieurs' ? 'catalogue-interieurs' : 'catalogue-images'}.pdf`);
    return { images: images.length, excluded: excluded.map(e => ({ label: e.view.label, reason: e.reason })), lowRes, missingFields: ID.missingFields(data, { cabinet }) };
  }

  /** Colonne d'information d'une planche : titre, une phrase, puis des lignes étiquette / valeur. */
  function sideNote(doc, x, y, w, heading, body, rows) {
    text(doc, heading, x, y + 5, 14, { serif: true, bold: true, maxWidth: w });
    let row = (body ? paragraph(doc, body, x, y + 13, w, 8.6, 1.5, C.muted) : y + 9) + 3;
    rows.filter(([, value]) => String(value || '').trim()).forEach(([label, value]) => {
      doc.setDrawColor(C.rule).setLineWidth(0.15).line(x, row, x + w, row);
      text(doc, label, x, row + 5, 8, { color: C.muted, maxWidth: w * 0.55 });
      text(doc, value, x + w, row + 5, 8, { bold: true, align: 'right', maxWidth: w * 0.6 });
      row += 7.4;
    });
    doc.setDrawColor(C.rule).setLineWidth(0.15).line(x, row, x + w, row);
    return row;
  }

  /** Couverture du catalogue ; renvoie l'emplacement du sommaire. */
  function drawCatalogCover(doc, data, coverJpeg, coverView, plateCount = 1, options = {}) {
    const i = info(data, { code: 'CAT-00' }, options);
    return ID.drawCover(doc, {
      width: CATALOG.w, height: CATALOG.h, data, meta: i.meta, kind: options.kind || 'Catalogue d’images', code: ID.documentCode('catalog', 0),
      title: i.project, subtitle: i.meta.subtitle,
      facts: [[String(plateCount), plateCount > 1 ? 'Vues' : 'Vue'], ...keyFacts(data).filter(([, label]) => label !== 'Pièces principales')],
      image: coverJpeg ? { data: coverJpeg } : null, caption: coverJpeg ? viewLabel(coverView) : '', source: coverJpeg ? viewSourceCaption(coverView, data) : ''
    });
  }

  /** Couverture du cahier A3 ; le sommaire liste les planches par leur numéro. */
  function cover(doc, data, sheet, hero, sheets, view, options = {}) {
    const i = info(data, sheet, options), annexCount = sheets.filter(s => s.id === 'annex').length;
    const toc = ID.drawCover(doc, {
      width: W, height: H, data, meta: i.meta, kind: 'Cahier de plans', code: sheet.code || ID.documentCode('book', 0),
      title: i.project, subtitle: i.meta.subtitle, facts: [...keyFacts(data), [String(Math.max(1, sheets.length - 1)), sheets.length > 2 ? 'Planches' : 'Planche']],
      image: hero ? { data: hero } : null, caption: hero ? (view ? viewLabel(view) : 'Axonométrie de la maquette') : '', source: hero ? viewSourceCaption(view, data, { fallbackKind: 'render3d' }) : '',
      note: annexCount ? `Dont ${annexCount} planche${annexCount > 1 ? 's' : ''} fournie${annexCount > 1 ? 's' : ''} par l’architecte` : ''
    });
    ID.drawToc(doc, toc, sheets.slice(1).map(s => ({ code: s.code, title: s.title, page: s.page || '' })), { scale: toc.scale });
  }

  async function viewsSheet(doc, data, sheet, views, studio) {
    sheetFrame(doc, data, sheet);
    let shots = [];
    const start = Math.max(0, Number(sheet.viewsPage) || 0) * 4;
    for (const view of views.slice(start, start + 4)) {
      try { shots.push({ label: viewLabel(view), source: viewSourceCaption(view, data), facts: viewFacts(view, data), image: await loadImage(view.source) }); } catch { /* vue illisible ignorée */ }
    }
    if (!shots.length && studio && typeof studio.capture === 'function') {
      shots = (data.renderShots || []).filter(s => !s.night).slice(0, 4).map(shot => ({ label: viewLabel(shot), source: viewSourceCaption(null, data, { fallbackKind: 'render3d' }), facts: [], capture: shot }));
    }
    const gap = 9, cols = shots.length > 1 ? 2 : 1, rowsCount = Math.ceil(shots.length / cols) || 1, captionH = 11;
    const cw = (content.w - gap * (cols - 1)) / cols, ch = (content.h - 5 * (rowsCount - 1)) / rowsCount - captionH;
    shots.forEach((shot, n) => {
      const x = content.x + (n % cols) * (cw + gap), y = content.y + Math.floor(n / cols) * (ch + captionH + 5);
      const px = Math.round(cw / 25.4 * 200);
      doc.addImage(shot.image ? printJpeg(shot.image, cw, ch) : studio.capture(shot.capture, px, Math.round(px * ch / cw), 1, { clean: true }), 'JPEG', x, y, cw, ch);
      text(doc, shot.label, x, y + ch + 5.4, 10.5, { serif: true, bold: true, maxWidth: cw * 0.55 });
      text(doc, shot.facts.map(f => f[1]).join(' · '), x, y + ch + 9.8, 7.4, { color: C.muted, maxWidth: cw * 0.6 });
      text(doc, shot.source, x + cw, y + ch + 5.4, 7.2, { color: C.muted, align: 'right', maxWidth: cw * 0.42 });
    });
    if (!shots.length) text(doc, 'Aucune vue disponible : générez des rendus depuis la galerie de la visite.', content.x, content.y + 10, 10, { color: C.muted });
  }

  /** Descriptif sommaire : un tableau de surfaces par niveau, puis l'enveloppe. */
  function specification(doc, data, sheet) {
    sheetFrame(doc, data, sheet);
    const levels = projectLevels(data), cols = Math.min(4, levels.length + 1), gap = 14, cw = (content.w - gap * (cols - 1)) / cols;
    const described = data.rooms.some(r => r.desc);
    // Plain-pied décrit pièce par pièce : le tableau prend deux colonnes et reçoit les observations.
    const wide = levels.length === 1 && described ? content.w * 0.62 : cw;
    let x = content.x;
    levels.slice(0, cols - 1).forEach(level => {
      const rooms = data.rooms.filter(r => (Number(r.level) || 0) === level);
      roomTable(doc, rooms, x, content.y, wide, content.h - 14, { title: levels.length > 1 ? levelTitle(level) : 'Pièces et surfaces', notes: wide !== cw, rowMax: 11 });
      x += wide + gap;
    });
    const walls = data.walls, openings = walls.flatMap(wall => wall.openings || []), count = type => openings.filter(op => op.type === type).length;
    const length = list => list.reduce((s, wall) => s + (wall.length || Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1])), 0);
    const ext = walls.filter(wall => wall.type === 'ext'), int = walls.filter(wall => wall.type !== 'ext');
    const thicknesses = list => [...new Set(list.map(w => Number(w.thick)).filter(Number.isFinite))].sort((a, b) => a - b).map(v => fr2.format(v)).join(' / ');
    const sw = content.x + content.w - x;
    let y = sideNote(doc, x, content.y, sw, 'Enveloppe et ouvertures', '', [
      ['Murs extérieurs', `${fr1.format(length(ext))} m`], ['Épaisseur', thicknesses(ext) && `${thicknesses(ext)} m`],
      ['Cloisons', `${fr1.format(length(int))} m`], ['Hauteur sous plafond', LH.label(data, v => fr2.format(v))],
      ['Portes', String(count('door'))], ['Fenêtres', String(count('window'))], ['Baies vitrées', count('bay') ? String(count('bay')) : '']
    ]);
    const floors = [...data.rooms.reduce((map, r) => FLOORS[r.floorType] ? map.set(FLOORS[r.floorType], (map.get(FLOORS[r.floorType]) || 0) + roomArea(r)) : map, new Map())].sort((a, b) => b[1] - a[1]);
    if (floors.length) y = sideNote(doc, x, y + 12, sw, 'Sols', '', floors.map(([label, area]) => [label, `${fr1.format(area)} m²`]));
    paragraph(doc, 'Notice indicative établie depuis la maquette, à compléter par le descriptif technique par lots.', x, y + 10, sw, 7.6, 1.45, C.muted, 3);
  }

  function estimateSheet(doc, data, sheet, e) {
    sheetFrame(doc, data, sheet);
    const fmt = CostEstimate.formatXAF, x = content.x, w = 250;
    const s = e.settings;
    paragraph(doc, `Méthode : surface de référence (${fr.format(e.reference)} m², annexes à ${Math.round(s.annexWeight * 100)} %) × ${fmt(e.rate.low)} à ${fmt(e.rate.high)}/m². Référence : ${e.rate.label}.`, x, content.y + 4, w, 9, 1.5, C.muted);
    let y = content.y + 24;
    kicker(doc, 'Poste', x, y);
    ID.caps(doc, 'Bas', x + w - 60, y, { size: 7, align: 'right' });
    ID.caps(doc, 'Haut', x + w, y, { size: 7, align: 'right' });
    doc.setDrawColor(C.ink).setLineWidth(0.4).line(x, y + 2.5, x + w, y + 2.5);
    y += 9;
    const line = (label, low, high, size = 9) => {
      text(doc, label, x, y, size, { maxWidth: w - 125 });
      text(doc, fmt(low), x + w - 60, y, size, { align: 'right' });
      text(doc, fmt(high), x + w, y, size, { align: 'right' });
      doc.setDrawColor(C.rule).setLineWidth(0.15).line(x, y + 3.2, x + w, y + 3.2);
      y += 8.6;
    };
    const total = (label, low, high) => {
      doc.setDrawColor(C.ink).setLineWidth(0.6).line(x, y - 3.6, x + w, y - 3.6);
      text(doc, label, x, y + 2.5, 10.5, { bold: true });
      text(doc, fmt(low), x + w - 60, y + 2.5, 10.5, { bold: true, align: 'right' });
      text(doc, fmt(high), x + w, y + 2.5, 10.5, { bold: true, align: 'right' });
      y += 14;
    };
    e.lots.forEach(lot => line(lot.label, lot.low, lot.high));
    total('Enveloppe travaux', e.total.low, e.total.high);
    if (e.overall) {
      e.annexes.forEach(a => line(a.label, a.low, a.high, 8.6));
      total('Budget global du projet', e.overall.low, e.overall.high);
    }
    paragraph(doc, `${e.excluded} Estimation indicative (${CostEstimate.SOURCES.map(src => src.label).join(' ; ')}). Ce document n’est ni un devis ni un engagement de prix.`, x, y, w, 7.6, 1.5, C.muted, 5);
    const side = x + w + 20, sw = content.w - w - 20;
    const q = e.quantities;
    const block = (title, rows, top) => {
      kicker(doc, title, side, top);
      rows.forEach(([label, value], n) => {
        const ry = top + 9 + n * 7.4;
        text(doc, label, side, ry, 8, { maxWidth: sw - 40 });
        text(doc, value, side + sw, ry, 8, { bold: true, align: 'right' });
        doc.setDrawColor(C.rule).setLineWidth(0.15).line(side, ry + 2.4, side + sw, ry + 2.4);
      });
      return top + 9 + rows.length * 7.4 + 8;
    };
    const next = block('Métré issu du plan', [
      ['Surface habitable', `${fr.format(q.habitable)} m²`], ['Annexes', `${fr.format(q.annexes)} m²`],
      ['Murs extérieurs / cloisons', `${fr.format(q.extLength)} / ${fr.format(q.intLength)} m`],
      ['Maçonnerie nette', `${fr.format(q.extArea + q.intArea)} m²`], ['Portes · fenêtres et baies', `${q.doors} · ${q.windows + q.bays}`]
    ], content.y + 4);
    // Repère partiel : le second œuvre est chiffré dans l'enveloppe, le détail des quantités est dans le métré.
    // Les prix que le cabinet a complétés poste par poste restent internes : ils ne sortent pas dans le cahier.
    const purchases = e.materials.filter(m => CostEstimate.isPriced(m) && !m.internal);
    block('Repère d’achats partiel, déjà compris dans l’enveloppe', [
      ...purchases.map(m => [m.label, `${fr.format(m.quantity)} ${m.unit} · ${fmt(m.cost)}`]),
      ['Total de ce repère partiel', fmt(purchases.reduce((sum, m) => sum + m.cost, 0))]
    ], next);
  }

  return { exportBook, exportCatalog, readSheets, printedScale, exportSynthesisBoard, drawSynthesisBoard, publishedViews, SECTIONS, axonometric, planScale, levelBounds, drawPlan, info, cover, drawCatalogCover, catalogIndex, catalogPlate, catalogTitle, viewLabel, viewFacts, roomName };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PlanBook;
}
