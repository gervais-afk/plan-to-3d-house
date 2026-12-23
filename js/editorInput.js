/**
 * SOURIS, CLAVIER & BARRE D'ÉTAT de l'éditeur :
 * - pointage sur le plan (evtPoint, aimantation et guides), panoramique (clic droit / milieu /
 *   Espace / vide), zoom à la molette recentré sur le curseur ;
 * - interactions de dessin, de sélection, déplacement d'extrémité, translation d'éléments,
 *   poignée de rotation mobilier, caméras du parcours et gestionnaires de clic personnalisés ;
 * - raccourcis clavier (outils, saisie directe de longueur avec #ed-length-hud, H/J porte, R,
 *   Échap, Suppr, Ctrl+Z/Y/S) et barre d'état interactive (calibrage, opacité, menus .ed-menu).
 *
 * Extrait de js/editor.js. Fabrique sans état propre : editor.js lui passe son état et ses
 * fonctions ; il garde des fonctions relais déclarées (evtPoint, syncLengthHud, syncStatusBar…).
 * Comportement couvert par tests/editor-input.test.cjs.
 */
const EditorInput = (() => {
  const TOOL_KEYS = {
    KeyV: 'select', KeyN: 'annotate', KeyK: 'calibrate', KeyM: 'wall-ext', KeyC: 'wall-int',
    KeyD: 'door', KeyF: 'window', KeyB: 'open', KeyA: 'room', KeyW: 'room-auto', KeyP: 'room-poly',
    KeyO: 'column', KeyU: 'slab', KeyG: 'pergola', KeyE: 'furniture', KeyT: 'camera', KeyX: 'measure'
  };

  /**
   * @param {object} deps  S, canvas, $, customClickHandlers, toWorld, snapPoint, wallLen, r2, round,
   *   projectOnWall, commit, undo, redo, endpointAt, hitTest, detectRoomAt, addWall, addOpening,
   *   addRect, addPolyRoom, addFurniture, rotateFurniture, deleteSelection, roomAt, ensureCameras,
   *   cameraHit, addCamera, isEye, finishCalibration, finishScaleControl, finishRectification,
   *   getFurniturePreviewAt, draw, select, setTool, refreshPanel, save, toast, [Furniture2D]
   */
  function create(deps) {
    const {
      S, canvas, $, customClickHandlers,
      toWorld, snapPoint, wallLen, r2, round, projectOnWall,
      commit, undo, redo,
      endpointAt, hitTest, detectRoomAt,
      addWall, addOpening, addRect, addPolyRoom, addFurniture, rotateFurniture, deleteSelection,
      roomAt, ensureCameras, cameraHit, addCamera, isEye,
      finishCalibration, finishScaleControl, finishRectification,
      getFurniturePreviewAt, draw,
      select, setTool, refreshPanel, save, toast
    } = deps;
    const furniture2d = () => deps.Furniture2D || (typeof Furniture2D !== 'undefined' ? Furniture2D : undefined);

    function evtPoint(e) {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const world = toWorld(sx, sy);
      const from = S.draft && S.draft.kind === 'wall' ? S.draft.from : null;
      const snap = snapPoint(world, from, { free: e.shiftKey, diagonal: e.altKey, recordGuides: !!(S.draft || S.drag) });
      return { screen: { x: sx, y: sy }, world, snap };
    }

    function syncLengthHud() {
      const hud = $('ed-length-hud');
      if (!hud) return;
      if (S.draft && S.draft.kind === 'wall' && S.typedLength) {
        hud.textContent = `Longueur mur : ${S.typedLength} m  (Entrée pour valider · Échap pour effacer)`;
        hud.hidden = false;
      } else {
        hud.hidden = true;
      }
    }

    /**
     * Bords de pièces posés sur un mur droit : ils suivent le mur quand on le déplace, donc les surfaces et
     * l'estimation aussi. Un bord n'est lié que si le mur en couvre au moins la moitié.
     */
    function roomsOnWall(w) {
      const vertical = Math.abs(w.from[0] - w.to[0]) < 0.01, horizontal = Math.abs(w.from[1] - w.to[1]) < 0.01;
      if (vertical === horizontal) return [];
      const k = vertical ? 0 : 1, line = w.from[k], tol = (Number(w.thick) || 0.15) / 2 + 0.05;
      const a0 = Math.min(w.from[1 - k], w.to[1 - k]), a1 = Math.max(w.from[1 - k], w.to[1 - k]);
      const level = Number(w.level ?? S.activeLevel) || 0;
      const covered = (p, q) => Math.abs(p - q) > 0.05 && (Math.min(a1, Math.max(p, q)) - Math.max(a0, Math.min(p, q))) >= Math.abs(p - q) / 2;
      const [lo, hi, alo, ahi] = vertical ? ['xMin', 'xMax', 'zMin', 'zMax'] : ['zMin', 'zMax', 'xMin', 'xMax'];
      const links = [];
      (S.p.rooms || []).filter(room => (Number(room.level) || 0) === level).forEach(room => {
        if (Array.isArray(room.poly) && room.poly.length >= 3) {
          const points = new Set();
          room.poly.forEach((p, i) => {
            const j = (i + 1) % room.poly.length, q = room.poly[j];
            if (Math.abs(p[k] - line) <= tol && Math.abs(q[k] - line) <= tol && covered(p[1 - k], q[1 - k])) { points.add(i); points.add(j); }
          });
          if (points.size) links.push({ room, k, points: [...points], poly: room.poly.map(p => p.slice()) });
        } else if (room.bounds && covered(room.bounds[alo], room.bounds[ahi])) {
          const b = { ...room.bounds };
          [lo, hi].filter(side => Math.abs(b[side] - line) <= tol).forEach(side => links.push({ room, k, side, value: b[side], other: b[side === lo ? hi : lo] }));
        }
      });
      return links;
    }
    function moveLinkedRooms(links, dx, dz) {
      links.forEach(l => {
        const d = l.k === 0 ? dx : dz;
        if (l.points) {
          l.room.poly = l.poly.map((p, i) => l.points.includes(i) ? (l.k === 0 ? [r2(p[0] + d), p[1]] : [p[0], r2(p[1] + d)]) : p.slice());
          const xs = l.room.poly.map(p => p[0]), zs = l.room.poly.map(p => p[1]);
          l.room.bounds = { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...zs), zMax: Math.max(...zs) };
          return;
        }
        const keepSide = Math.sign(l.value - l.other), moved = r2(l.value + d);
        if ((moved - l.other) * keepSide >= 0.2) l.room.bounds[l.side] = moved; // une pièce ne se retourne jamais
      });
    }

    canvas.addEventListener('contextmenu', e => e.preventDefault());

    canvas.addEventListener('mousedown', e => {
      S.lastShiftKey = !!e.shiftKey;
      const P = evtPoint(e);
      if (e.button === 2 || e.button === 1 || S.space) {
        S.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: S.view.ox, oy: S.view.oy };
        return;
      }
      if (e.button !== 0) return;
      for (const fn of customClickHandlers) {
        if (fn(P, e) === true) return;
      }
      switch (S.tool) {
        case 'select': {
          // Poignée de rotation interactive d'un meuble déjà sélectionné
          const f2d = furniture2d();
          if (S.sel && S.sel.kind === 'furniture' && f2d && typeof f2d.getRotateHandleWorld === 'function') {
            const rh = f2d.getRotateHandleWorld(S.sel.obj, S.view.scale);
            if (Math.hypot(P.world.x - rh.x, P.world.z - rh.z) < 12 / S.view.scale) {
              S.drag = { kind: 'rotate-furniture', obj: S.sel.obj, moved: false };
              return;
            }
          }
          const ep = endpointAt(P.world);
          if (ep) {
            const ends = [];
            S.p.walls.forEach(w => ['from', 'to'].forEach(key => { if (w[key][0] === ep.x && w[key][1] === ep.z) ends.push({ w, key }); }));
            select({ kind: 'wall', obj: ends[0].w });
            S.drag = { kind: 'endpoint', ends, moved: false };
            return;
          }
          const hit = hitTest(P.world);
          select(hit);
          if (hit) {
            S.drag = { kind: 'move', hit, start: P.world, orig: JSON.parse(JSON.stringify(hit.obj)), moved: false,
              links: hit.kind === 'wall' && !e.altKey ? roomsOnWall(hit.obj) : [] }; // Alt : déplacer le mur seul
          } else {
            S.drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: S.view.ox, oy: S.view.oy };
          }
          break;
        }
        case 'calibrate':
          if (!S.draft) S.draft = { kind: 'calibrate', screenA: P.screen, worldA: P.world };
          else { const a = S.draft.worldA; finishCalibration(a, P.world); S.draft = null; }
          break;
        case 'verify-scale':
          if (!S.draft) S.draft = { kind: 'verify-scale', screenA: P.screen, worldA: P.world };
          else { const a = S.draft.worldA; finishScaleControl(a, P.world); S.draft = null; }
          break;
        case 'rectify':
          if (!S.draft || S.draft.kind !== 'rectify') S.draft = { kind: 'rectify', pts: [] };
          S.draft.pts.push(P.world);
          if (S.draft.pts.length >= 4) {
            const corners = S.draft.pts.slice(0, 4);
            S.draft = null;
            finishRectification(corners);
          }
          break;
        case 'wall-ext':
        case 'wall-int':
          S.typedLength = '';
          syncLengthHud();
          if (!S.draft) S.draft = { kind: 'wall', from: P.snap };
          else { addWall(S.draft.from, P.snap); S.draft.from = P.snap; }
          break;
        case 'door':
        case 'window':
        case 'open':
          addOpening(P.world);
          break;
        case 'room-auto': {
          const poly = detectRoomAt(P.world);
          if (!poly) toast('Aucun espace fermé ici : vérifiez que les murs se rejoignent (ou utilisez Rectangle / Polygone)', true);
          else addPolyRoom(poly);
          break;
        }
        case 'room-poly': {
          const last = S.draft && S.draft.pts.length ? S.draft.pts[S.draft.pts.length - 1] : null;
          const pt = snapPoint(P.world, last ? { x: last[0], z: last[1] } : null, { free: e.shiftKey, diagonal: e.altKey });
          if (!S.draft) S.draft = { kind: 'poly', pts: [] };
          const first = S.draft.pts[0];
          if (first && S.draft.pts.length >= 3 && Math.hypot(pt.x - first[0], pt.z - first[1]) * S.view.scale < 10) { addPolyRoom(S.draft.pts); S.draft = null; }
          else S.draft.pts.push([pt.x, pt.z]);
          break;
        }
        case 'room':
        case 'slab':
        case 'stairwell':
        case 'pergola':
          S.draft = { kind: 'rect', from: snapPoint(P.world, null, { free: e.shiftKey }) };
          break;
        case 'column': {
          commit();
          const c = { name: 'Colonne', level: S.activeLevel, x: P.snap.x, z: P.snap.z, size: 0.35, base: 0.5, capital: 0.5 };
          S.p.columns.push(c);
          select({ kind: 'column', obj: c });
          break;
        }
        case 'furniture': {
          const prev = getFurniturePreviewAt(P.world, { free: e.shiftKey });
          if (prev) addFurniture({ x: prev.x, z: prev.z }, { rotY: prev.rotY });
          break;
        }
        case 'measure': {
          if (!S.measurePts || S.measurePts.b) {
            S.measurePts = { a: P.snap, b: null };
          } else {
            S.measurePts.b = P.snap;
            const dist = Math.hypot(P.snap.x - S.measurePts.a.x, P.snap.z - S.measurePts.a.z);
            toast(`Distance mesurée : ${dist.toFixed(2).replace('.', ',')} m`);
          }
          break;
        }
        case 'camera': {
          ensureCameras();
          const hit = cameraHit(P.world);
          if (hit) {
            select({ kind: 'camera', obj: hit.wp });
            S.drag = { kind: 'camera', hit, moved: false };
          } else addCamera(snapPoint(P.world, null, { free: true }));
          break;
        }
      }
      draw();
    });

    window.addEventListener('mousemove', e => {
      if (!S.p) return;
      S.lastShiftKey = !!e.shiftKey;
      const P = evtPoint(e);
      S.hover = P;
      $('ed-coords').textContent = `x ${P.snap.x.toFixed(2)} · z ${P.snap.z.toFixed(2)} m`;
      const d = S.drag;
      if (d && d.kind === 'pan') {
        S.view.ox = d.ox + (e.clientX - d.sx);
        S.view.oy = d.oy + (e.clientY - d.sy);
      } else if (d && d.kind === 'rotate-furniture') {
        if (!d.moved) { commit(); d.moved = true; }
        const raw = Math.atan2(P.world.x - d.obj.x, P.world.z - d.obj.z);
        const step = e.shiftKey ? (Math.PI / 180) : (Math.PI / 12);
        const snapped = Math.round(raw / step) * step;
        d.obj.rotY = ((snapped % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        d.obj.dims = 'local';
      } else if (d && d.kind === 'endpoint') {
        const pt = snapPoint(P.world, null, { free: e.shiftKey, recordGuides: true });
        const cur = d.ends[0].w[d.ends[0].key];
        if (pt.x !== cur[0] || pt.z !== cur[1]) {
          if (!d.moved) { commit(); d.moved = true; } // historique seulement si ça bouge vraiment
          d.ends.forEach(({ w, key }) => { w[key] = [pt.x, pt.z]; });
        }
      } else if (d && d.kind === 'camera') {
        if (!d.moved) { commit(); d.moved = true; }
        const wp = d.hit.wp, x = r2(P.world.x), z = r2(P.world.z);
        if (d.hit.part === 'pos') {
          const ox = wp.look[0] - wp.pos[0], oz = wp.look[2] - wp.pos[2];
          wp.pos[0] = x; wp.pos[2] = z;
          wp.look[0] = r2(x + ox); wp.look[2] = r2(z + oz);
          const room = roomAt(x, z);
          if (room && isEye(wp)) { wp.room = room; }
        } else {
          const dx = x - wp.pos[0], dz = z - wp.pos[2], l = Math.hypot(dx, dz) || 1;
          wp.look[0] = r2(wp.pos[0] + (dx / l) * 3); wp.look[2] = r2(wp.pos[2] + (dz / l) * 3);
        }
      } else if (d && d.kind === 'move') {
        const step = (e.shiftKey || !S.snapEnabled) ? 0.01 : 0.05;
        const dx = round(P.world.x - d.start.x, step), dz = round(P.world.z - d.start.z, step);
        const o = d.orig, obj = d.hit.obj;
        if (!d.moved && (dx !== 0 || dz !== 0)) { commit(); d.moved = true; }
        if (!d.moved) { draw(); return; }
        if (d.hit.kind === 'furniture') {
          let nx = r2(o.x + dx), nz = r2(o.z + dz);
          const f2d = furniture2d();
          if (S.snapEnabled && S.wallSnapFurniture && !e.shiftKey && f2d && typeof f2d.snapFurnitureToWall === 'function') {
            const snapDistance = Number(f2d.WALL_SNAP_DISTANCE) || 0.48;
            const snapW = f2d.snapFurnitureToWall({ x: nx, z: nz }, obj, S.p.walls, snapDistance);
            if (snapW) { nx = snapW.x; nz = snapW.z; obj.rotY = snapW.rotY; obj.dims = 'local'; }
          }
          obj.x = nx; obj.z = nz;
        } else if (d.hit.kind === 'column') { obj.x = r2(o.x + dx); obj.z = r2(o.z + dz); }
        else if (d.hit.kind === 'room') {
          Object.assign(obj.bounds, { xMin: r2(o.bounds.xMin + dx), xMax: r2(o.bounds.xMax + dx), zMin: r2(o.bounds.zMin + dz), zMax: r2(o.bounds.zMax + dz) });
          if (o.poly) obj.poly = o.poly.map(p => [r2(p[0] + dx), r2(p[1] + dz)]);
        }
        else if (d.hit.kind === 'canopy' || d.hit.kind === 'stairwell') { Object.assign(obj, { xMin: r2(o.xMin + dx), xMax: r2(o.xMax + dx), zMin: r2(o.zMin + dz), zMax: r2(o.zMax + dz) }); }
        else if (d.hit.kind === 'wall') { obj.from = [r2(o.from[0] + dx), r2(o.from[1] + dz)]; obj.to = [r2(o.to[0] + dx), r2(o.to[1] + dz)]; moveLinkedRooms(d.links, dx, dz); }
        else if (d.hit.kind === 'opening') {
          const w = d.hit.wall, L = wallLen(w);
          obj.at = r2(Math.max(obj.w / 2, Math.min(L - obj.w / 2, round(projectOnWall(w, P.world).at, step))));
        }
      }
      draw();
    });

    window.addEventListener('mouseup', e => {
      const d = S.drag;
      S.drag = null;
      S.guides = [];
      if (d && (d.kind === 'camera' || d.kind === 'rotate-furniture') && d.moved) refreshPanel();
      if (d && (d.kind === 'move' || d.kind === 'endpoint') && d.moved) {
        if (d.hit && d.hit.kind === 'furniture') { const room = roomAt(d.hit.obj.x, d.hit.obj.z); if (room) d.hit.obj.room = room; }
        refreshPanel();
      }
      if (S.draft && S.draft.kind === 'rect' && S.hover && e.button === 0) {
        addRect(S.draft.from, snapPoint(S.hover.world, null, { free: e.shiftKey }));
        S.draft = null;
      }
      draw();
    });

    function closePolyDraft() {
      if (S.draft && S.draft.kind === 'poly') { const pts = S.draft.pts; S.draft = null; if (pts.length >= 3) addPolyRoom(pts); draw(); return true; }
      return false;
    }
    canvas.addEventListener('dblclick', () => { if (S.draft && S.draft.kind === 'wall') { S.draft = null; S.typedLength = ''; syncLengthHud(); draw(); } else closePolyDraft(); });

    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const before = toWorld(sx, sy);
      S.view.scale = Math.max(6, Math.min(400, S.view.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      S.view.ox = sx - before.x * S.view.scale;
      S.view.oy = sy - before.z * S.view.scale;
      $('ed-scale').textContent = `${Math.round(S.view.scale)} px/m`;
      draw();
    }, { passive: false });

    // Barre d'état interactive : état du calage d'échelle (clic → outil K) et opacité directe du calque plan
    const edScaleCal = $('ed-scale-cal');
    const edOpacityWrap = $('ed-opacity-wrap');
    const edQuickOpacity = $('ed-quick-opacity');
    const btnBackProject = $('btn-back-project');
    function syncStatusBar() {
      if (btnBackProject) {
        const slug = S.p?.slug;
        btnBackProject.href = slug ? `accueil.html?project=${encodeURIComponent(slug)}` : 'accueil.html';
      }
      const pi = S.p?.config?.planImage;
      if (edScaleCal) {
        const ok = !!(pi && pi.calibrated === true && Number.isFinite(pi.pxPerMeter) && pi.pxPerMeter > 0);
        edScaleCal.textContent = ok
          ? `Échelle calibrée · ${pi.pxPerMeter.toFixed(1)} px/m ${pi.controlCheck?.alert ? '· cotes contradictoires' : pi.controlCheck?.ok ? '· 2 cotes ✓' : '· 1 cote, à contrôler'}`
          : (S.planImg ? 'Échelle : à calibrer (K)' : 'Aucun plan importé');
        edScaleCal.classList.toggle('is-calibrated', ok && !pi.controlCheck?.alert);
        edScaleCal.classList.toggle('is-warn', !!S.planImg && (!ok || !!pi.controlCheck?.alert));
      }
      if (edOpacityWrap && edQuickOpacity) {
        edOpacityWrap.hidden = !S.planImg;
        edQuickOpacity.value = String(S.planOpacity);
      }
    }
    edScaleCal?.addEventListener('click', () => {
      if (!S.planImg) { $('file-plan')?.click(); return; }
      // Une cote posée : la suivante est la cote de contrôle. Deux cotes posées : on recommence le calage.
      const pi = S.p?.config?.planImage;
      if (pi?.calibrated && !pi.controlCheck) {
        setTool('verify-scale');
        toast('Cliquez les deux extrémités d’une 2ᵉ cote connue, de préférence perpendiculaire à la première.');
        return;
      }
      setTool('calibrate');
      toast('Cliquez deux extrémités d’une cote connue sur le plan (K)');
    });
    edQuickOpacity?.addEventListener('input', e => {
      S.planOpacity = parseFloat(e.target.value);
      const panelRng = document.querySelector('[data-proj="rng-opacity"]');
      if (panelRng) panelRng.value = String(S.planOpacity);
      draw();
    });

    // Fermeture automatique des menus déroulants de la barre d'outils au clic extérieur ou sur une action
    const toolbarMenus = [...(document.querySelectorAll?.('.ed-menu') || [])];
    const exportsMenu = toolbarMenus.find(menu => menu.id === 'menu-exports');
    const positionExportsPanel = () => {
      const panel = exportsMenu?.querySelector?.('.ed-menu-panel');
      const trigger = exportsMenu?.querySelector?.('summary');
      if (!panel || !trigger) return;
      if (!exportsMenu.open || window.innerWidth > 640 || !Number.isFinite(window.innerHeight)) {
        panel.style?.removeProperty?.('--ed-menu-top');
        return;
      }
      const triggerBottom = trigger.getBoundingClientRect().bottom;
      const panelHeight = Math.min(panel.scrollHeight || 0, window.innerHeight - 24);
      const maxTop = Math.max(12, window.innerHeight - panelHeight - 12);
      const top = Math.min(Math.max(12, triggerBottom + 6), maxTop);
      panel.style?.setProperty?.('--ed-menu-top', `${top}px`);
    };
    exportsMenu?.addEventListener?.('toggle', positionExportsPanel);
    window.addEventListener?.('resize', positionExportsPanel);
    window.addEventListener?.('orientationchange', positionExportsPanel);
    document.addEventListener?.('click', e => {
      for (const menu of toolbarMenus) {
        if (!menu.open) continue;
        if (!menu.contains?.(e.target) || e.target?.closest?.('.ed-menu-panel button, .ed-menu-panel label')) {
          menu.open = false;
        }
      }
    });

    window.addEventListener('keydown', e => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const typing = e.target.closest?.('input, select, textarea, [contenteditable]');
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); save(); return; }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
      if (e.code === 'Space' && !e.target.closest?.('button, a, summary, label')) { S.space = true; canvas.style.cursor = 'grab'; e.preventDefault(); return; }
      // Saisie directe de longueur en mètres pendant le tracé d'un mur (ex: taper "4.5" puis Entrée)
      if (S.draft && S.draft.kind === 'wall' && !e.ctrlKey && !e.metaKey) {
        if (/^[0-9.,]$/.test(e.key)) {
          e.preventDefault();
          if (S.typedLength.length < 8) {
            S.typedLength += e.key === ',' ? '.' : e.key;
            syncLengthHud();
          }
          return;
        }
        if (e.code === 'Backspace' && S.typedLength) {
          e.preventDefault();
          S.typedLength = S.typedLength.slice(0, -1);
          syncLengthHud();
          return;
        }
        if (e.code === 'Enter' && S.typedLength) {
          e.preventDefault();
          const len = parseFloat(S.typedLength);
          if (Number.isFinite(len) && len >= 0.1 && len <= 100) {
            const ref = S.hover ? S.hover.snap : { x: S.draft.from.x + 1, z: S.draft.from.z };
            let dx = ref.x - S.draft.from.x, dz = ref.z - S.draft.from.z;
            const d = Math.hypot(dx, dz);
            if (d < 1e-4) { dx = 1; dz = 0; } else { dx /= d; dz /= d; }
            const end = { x: r2(S.draft.from.x + dx * len), z: r2(S.draft.from.z + dz * len) };
            addWall(S.draft.from, end);
            S.draft.from = end;
            toast(`Mur de ${len.toFixed(2).replace('.', ',')} m tracé`);
          }
          S.typedLength = '';
          syncLengthHud();
          draw();
          return;
        }
      }
      if (e.code === 'Enter' && closePolyDraft()) return;
      if (e.code === 'Escape') {
        S.typedLength = '';
        syncLengthHud();
        S.measurePts = null;
        S.guides = [];
        if (S.draft) S.draft = null;
        else select(null);
        draw();
        return;
      }
      if (e.code === 'Delete' || e.code === 'Backspace') { deleteSelection(); return; }
      if (e.code === 'KeyR' && S.sel && S.sel.kind === 'furniture') { rotateFurniture(S.sel.obj, e.shiftKey ? -1 : 1); return; }
      if (e.code === 'KeyR' && S.tool === 'furniture') {
        const step = Math.PI / 12;
        S.placeRotY = ((S.placeRotY || 0) + (e.shiftKey ? -step : step) + Math.PI * 2) % (Math.PI * 2);
        draw();
        return;
      }
      if (S.sel && S.sel.kind === 'opening' && S.sel.obj.type === 'door' && (e.code === 'KeyH' || e.code === 'KeyJ')) {
        commit();
        if (e.code === 'KeyH') S.sel.obj.hinge = S.sel.obj.hinge === 'end' ? 'start' : 'end';
        else S.sel.obj.side = (S.sel.obj.side || 1) * -1;
        refreshPanel(); draw(); return;
      }
      if (TOOL_KEYS[e.code] && !e.ctrlKey && !e.metaKey) setTool(TOOL_KEYS[e.code]);
    });
    window.addEventListener('keyup', e => { if (e.code === 'Space') { S.space = false; canvas.style.cursor = 'crosshair'; } });

    return { evtPoint, syncLengthHud, closePolyDraft, syncStatusBar };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorInput = EditorInput;
if (typeof module !== 'undefined') module.exports = EditorInput;
