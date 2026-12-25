/**
 * PANNEAU INSPECTEUR, ONGLETS & OUTILS de l'éditeur : bascule des onglets (Inspecteur, Mobilier,
 * Dossier), changement d'outil actif, sélection d'élément, barre d'actions rapide (ed-quick-bar),
 * formulaires d'édition pour mur / ouverture / pièce / colonne / trémie / auvent / meuble / caméra,
 * gestion du parcours caméra et ajustement d'une pièce aux murs.
 *
 * Extrait de js/editor.js. Fabrique sans état propre : editor.js lui passe son état et ses
 * fonctions ; il garde des fonctions relais déclarées (setPanelTab, setTool, select, refreshPanel…).
 * Comportement couvert par tests/editor-panel.test.cjs.
 */
const EditorPanelInspect = (() => {
  /**
   * @param {object} deps  S, $, HINTS, FLOORS, wallLen, roomArea, polyBounds, r2, commit, draw,
   *   toast, syncLengthHud, deleteSelection, rotateFurniture, save, ensureCameras, tourState,
   *   planVersionNow, setGeneratedTour, isEye, form, projectPanel, projectSummaryPanel,
   *   syncDossierPane, syncProjectInfoDialog, updateStatusMetrics, autoFurnishRooms,
   *   [HouseAuto], [Furniture2D]
   */
  function create(deps) {
    const {
      S, $, HINTS, FLOORS, wallLen, roomArea, polyBounds, r2, commit, draw, toast,
      syncLengthHud, deleteSelection, rotateFurniture, save,
      ensureCameras, tourState, planVersionNow, setGeneratedTour, isEye,
      form, projectPanel, projectSummaryPanel, syncDossierPane, syncProjectInfoDialog,
      updateStatusMetrics, autoFurnishRooms
    } = deps;

    function setPanelTab(tab) {
      if (!['inspect', 'furniture', 'dossier'].includes(tab)) return;
      S.panelTab = tab;
      const propsEl = $('ed-props');
      const libEl = $('ed-library');
      const dossierEl = $('ed-dossier-pane');
      if (dossierEl) {
        if (propsEl) propsEl.classList.toggle('hidden', tab !== 'inspect');
        if (libEl) libEl.classList.toggle('hidden', tab !== 'furniture');
        dossierEl.classList.toggle('hidden', tab !== 'dossier');
        document.querySelectorAll('#ed-panel-tabs [data-panel-tab]').forEach(btn => {
          const isCurrent = btn.dataset.panelTab === tab;
          btn.classList.toggle('active', isCurrent);
          btn.setAttribute('aria-selected', String(isCurrent));
        });
        if (tab === 'dossier' && S.p) projectPanel(dossierEl, { inDialog: false, inDossier: true });
      } else if (libEl) {
        libEl.classList.toggle('hidden', tab !== 'furniture' && S.tool !== 'furniture');
      }
    }

    function setTool(t) {
      S.tool = t;
      S.draft = null;
      S.typedLength = '';
      S.measurePts = null;
      S.guides = [];
      syncLengthHud();
      if (window.EditorLive3D && typeof window.EditorLive3D.updateGhost === 'function') {
        window.EditorLive3D.updateGhost(null);
      }
      document.querySelectorAll('#ed-tools button').forEach(b => {
        const active = b.dataset.tool === t;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      $('ed-hint').textContent = HINTS[t] || '';
      if (t === 'furniture') setPanelTab('furniture');
      else if (S.panelTab === 'furniture') setPanelTab('inspect');
      if (t === 'camera') { ensureCameras(); if (!S.sel || S.sel.kind !== 'camera') { S.sel = null; } refreshPanel(); }
      else if (S.sel && S.sel.kind === 'camera') { S.sel = null; refreshPanel(); }
      draw();
    }

    function select(s) {
      S.sel = s;
      if (s && $('ed-dossier-pane') && S.panelTab !== 'inspect') setPanelTab('inspect');
      refreshPanel();
      draw();
    }

    function syncQuickBar() {
      const bar = $('ed-quick-bar');
      if (!bar) return;
      const s = S.sel;
      if (!s || S.tool === 'measure') {
        bar.hidden = true;
        bar.replaceChildren();
        return;
      }
      const items = [];
      let title = '';
      if (s.kind === 'furniture') {
        title = s.obj.name || 'Meuble';
        items.push(
          { label: 'Pivoter +90°', onClick: () => { commit(); s.obj.rotY = ((s.obj.rotY || 0) + Math.PI / 2) % (Math.PI * 2); s.obj.dims = 'local'; refreshPanel(); draw(); } },
          { label: 'Coller au mur', onClick: () => snapSelectedFurnitureToWall(s.obj) },
          { label: 'Dupliquer', onClick: () => { commit(); const c = JSON.parse(JSON.stringify(s.obj)); c.x = r2(c.x + 0.35); c.z = r2(c.z + 0.35); S.p.furniture.push(c); select({ kind: 'furniture', obj: c }); } },
          { label: 'Supprimer', onClick: deleteSelection }
        );
      } else if (s.kind === 'room') {
        title = s.obj.name || 'Pièce';
        items.push(
          { label: 'Meubler cette pièce', onClick: () => void autoFurnishRooms(s.obj.id) },
          ...(!s.obj.poly ? [{ label: 'Ajuster aux murs', onClick: () => { commit(); fitRoomToWalls(s.obj); refreshPanel(); draw(); } }] : []),
          { label: 'Supprimer', onClick: deleteSelection }
        );
      } else if (s.kind === 'opening' && s.obj.type === 'door') {
        title = 'Porte';
        items.push(
          { label: 'Gonds (H)', onClick: () => { commit(); s.obj.hinge = s.obj.hinge === 'end' ? 'start' : 'end'; refreshPanel(); draw(); } },
          { label: 'Sens (J)', onClick: () => { commit(); s.obj.side = (s.obj.side || 1) * -1; refreshPanel(); draw(); } },
          { label: 'Supprimer', onClick: deleteSelection }
        );
      } else if (s.kind === 'wall') {
        title = `Mur ${wallLen(s.obj).toFixed(2).replace('.', ',')} m`;
        items.push(
          { label: s.obj.type === 'ext' ? 'Passer en cloison' : 'Passer en mur ext.', onClick: () => { commit(); s.obj.type = s.obj.type === 'ext' ? 'int' : 'ext'; s.obj.thick = s.obj.type === 'ext' ? 0.25 : 0.15; refreshPanel(); draw(); } },
          { label: 'Supprimer', onClick: deleteSelection }
        );
      } else {
        bar.hidden = true;
        bar.replaceChildren();
        return;
      }

      const nodes = [];
      const lbl = document.createElement('span');
      lbl.className = 'ed-qb-label';
      lbl.textContent = title;
      nodes.push(lbl);
      items.forEach(it => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = it.label;
        b.onclick = it.onClick;
        nodes.push(b);
      });
      bar.replaceChildren(...nodes);
      bar.hidden = false;
    }

    function snapSelectedFurnitureToWall(obj) {
      const f2d = deps.Furniture2D || (typeof Furniture2D !== 'undefined' ? Furniture2D : undefined);
      if (!obj || !f2d || typeof f2d.snapFurnitureToWall !== 'function') return;
      const actionDistance = Number(f2d.WALL_SNAP_ACTION_DISTANCE) || 2.5;
      const hit = f2d.snapFurnitureToWall({ x: obj.x, z: obj.z }, obj, S.p.walls, actionDistance);
      if (!hit) { toast('Aucun mur proche pour aimanter ce meuble.', true); return; }
      commit();
      obj.x = hit.x;
      obj.z = hit.z;
      obj.rotY = hit.rotY;
      obj.dims = 'local';
      refreshPanel();
      draw();
      toast('Meuble aligné contre le mur.');
    }

    // Ajuste une pièce aux faces intérieures des murs qui l'entourent (centre des murs)
    function fitRoomToWalls(r) {
      const b = r.bounds, cx = (b.xMin + b.xMax) / 2, cz = (b.zMin + b.zMax) / 2;
      const best = { xMin: b.xMin, xMax: b.xMax, zMin: b.zMin, zMax: b.zMax };
      const dist = { xMin: Infinity, xMax: Infinity, zMin: Infinity, zMax: Infinity };
      S.p.walls.forEach(w => {
        const vertical = Math.abs(w.from[0] - w.to[0]) < 0.01, horizontal = Math.abs(w.from[1] - w.to[1]) < 0.01;
        if (vertical) {
          const x = w.from[0], z0 = Math.min(w.from[1], w.to[1]), z1 = Math.max(w.from[1], w.to[1]);
          if (cz < z0 || cz > z1) return;
          if (x <= cx && Math.abs(x - b.xMin) < dist.xMin && Math.abs(x - b.xMin) < 0.8) { dist.xMin = Math.abs(x - b.xMin); best.xMin = x; }
          if (x >= cx && Math.abs(x - b.xMax) < dist.xMax && Math.abs(x - b.xMax) < 0.8) { dist.xMax = Math.abs(x - b.xMax); best.xMax = x; }
        } else if (horizontal) {
          const z = w.from[1], x0 = Math.min(w.from[0], w.to[0]), x1 = Math.max(w.from[0], w.to[0]);
          if (cx < x0 || cx > x1) return;
          if (z <= cz && Math.abs(z - b.zMin) < dist.zMin && Math.abs(z - b.zMin) < 0.8) { dist.zMin = Math.abs(z - b.zMin); best.zMin = z; }
          if (z >= cz && Math.abs(z - b.zMax) < dist.zMax && Math.abs(z - b.zMax) < 0.8) { dist.zMax = Math.abs(z - b.zMax); best.zMax = z; }
        }
      });
      Object.assign(r.bounds, best);
    }

    function camerasPanel() {
      const list = S.p.tourWaypoints || [];
      const el = $('ed-props');
      const state = tourState();
      const freshness = {
        fresh: '<p class="ed-note ed-tour-fresh">✓ Parcours à jour avec le plan actuel.</p>',
        stale: '<p class="ed-note warn ed-tour-stale" role="status"><strong>Le plan a changé depuis ce parcours</strong> (murs, portes, pièces ou escalier). Certaines caméras peuvent traverser un mur ou viser une pièce disparue : régénérez-le, ou vérifiez chaque étape puis gardez-le.</p>',
        unknown: '<p class="ed-note warn ed-tour-stale" role="status">Ce parcours a été enregistré avant le suivi des versions : on ne sait pas s’il correspond au plan actuel. Vérifiez-le en aperçu 3D, puis marquez-le comme à jour.</p>',
        none: ''
      }[state];
      el.innerHTML = `<h3>Parcours caméra</h3>
      ${freshness}
      <p class="ed-note">${list.length ? list.length + ' étapes. Cliquez une caméra pour la régler, glissez-la sur le plan.' : 'Aucun parcours : il sera généré automatiquement (passage par les portes et l’escalier).'}</p>
      ${state === 'stale' || state === 'unknown' ? '<div class="ed-row"><button id="btn-cam-keep">Garder ce parcours : il est à jour</button></div>' : ''}
      <div class="ed-list">${list.map((wp, i) => `<button data-wp="${i}"><span>${i + 1}. ${wp.label || 'Étape'}</span><small>${isEye(wp) ? 'intérieur' : 'vue aérienne'}</small></button>`).join('')}</div>
      <div class="ed-row"><button id="btn-cam-gen">${list.length ? 'Régénérer automatiquement' : 'Générer le parcours'}</button><button id="btn-cam-preview">Aperçu 3D ↗</button></div>`;
      el.querySelectorAll('[data-wp]').forEach(b => { b.onclick = () => select({ kind: 'camera', obj: list[+b.dataset.wp] }); });
      $('btn-cam-gen').onclick = async () => {
        if (list.length) {
          const ok = window.ConfirmDialog
            ? await window.ConfirmDialog.ask({
              eyebrow: 'PARCOURS CAMÉRA',
              title: 'Remplacer le parcours actuel ?',
              message: 'Un parcours automatique sera recalculé en passant par les portes et l’escalier.',
              detail: 'Vous pourrez toujours annuler cette opération avec Ctrl+Z.',
              confirmLabel: 'Régénérer le parcours',
              cancelLabel: 'Annuler'
            })
            : false;
          if (!ok) return;
        }
        commit(); setGeneratedTour(); refreshPanel(); draw(); toast('Parcours généré : passage par les portes et l’escalier');
      };
      const keep = $('btn-cam-keep');
      if (keep) keep.onclick = () => {
        commit(); S.p.tourPlanVersion = planVersionNow(); refreshPanel(); toast('Parcours marqué à jour avec le plan actuel');
      };
      $('btn-cam-preview').onclick = () => previewAt(0);
    }

    function cameraPanel(wp) {
      const list = S.p.tourWaypoints;
      const i = list.indexOf(wp);
      const rooms = { '': '— aucune —' };
      S.p.rooms.forEach(r => { rooms[r.id] = r.name; });
      form(`Caméra ${i + 1} / ${list.length}`, wp, [
        { key: 'label', label: 'Titre (HUD)', set: (o, v) => { o.label = String(v).toUpperCase(); } },
        { key: 'room', label: 'Pièce (minimap)', type: 'select', options: rooms, set: (o, v) => { if (v) o.room = v; else delete o.room; } },
        { key: 'fov', label: 'Champ (°)', type: 'number', step: 1, set: (o, v) => { o.fov = Math.max(20, Math.min(90, v)); } },
        { key: 'y', label: 'Hauteur œil (m)', type: 'number', step: 0.05, get: o => o.pos[1], set: (o, v) => { o.pos[1] = v; } },
        { key: 'ly', label: 'Hauteur visée (m)', type: 'number', step: 0.05, get: o => o.look[1], set: (o, v) => { o.look[1] = v; } }
      ], null, `<div class="ed-row"><button id="btn-cam-up">▲ Avant</button><button id="btn-cam-down">▼ Après</button><button id="btn-cam-preview">Aperçu 3D ↗</button><button id="btn-del">Supprimer</button></div>
      <div class="ed-row"><button id="btn-cam-list">← Toutes les caméras</button></div>`);
      const move = d => { const j = i + d; if (j < 0 || j >= list.length) return; commit(); list.splice(i, 1); list.splice(j, 0, wp); refreshPanel(); draw(); };
      $('btn-cam-up').onclick = () => move(-1);
      $('btn-cam-down').onclick = () => move(1);
      $('btn-cam-preview').onclick = () => previewAt(i);
      $('btn-cam-list').onclick = () => select(null);
      $('btn-del').onclick = deleteSelection;
    }

    async function previewAt(i) {
      const win = window.open('about:blank', '_blank');
      const slug = await save();
      if (slug && win) win.location = `index.html?project=${slug}#wp=${i}`;
      else if (win) win.close();
      else if (slug) location.assign(`index.html?project=${slug}`);
    }

    function refreshPanel() {
      $('ed-project-name').textContent = S.p.meta.name + (S.dirty ? ' •' : '');
      updateStatusMetrics();
      const s = S.sel;
      if (!s && S.tool === 'camera') { camerasPanel(); syncDossierPane(); syncProjectInfoDialog(); return; }
      if (!s) {
        if ($('ed-dossier-pane')) projectSummaryPanel();
        else projectPanel();
        syncDossierPane();
        syncProjectInfoDialog();
        return;
      }
      if (s.kind === 'camera') { cameraPanel(s.obj); syncDossierPane(); syncProjectInfoDialog(); return; }
      const del = '<div class="ed-row"><button id="btn-del">Supprimer</button></div>';
      if (s.kind === 'wall') {
        form('Mur', s.obj, [
          { key: 'type', label: 'Type', type: 'select', options: { ext: 'Mur extérieur', int: 'Cloison' }, set: (o, v) => { o.type = v; o.thick = v === 'ext' ? 0.25 : 0.15; } },
          { key: 'thick', label: 'Épaisseur (m)', type: 'number', step: 0.01 },
          { key: 'len', label: 'Longueur', type: 'readonly', get: o => wallLen(o).toFixed(2) + ' m' },
          { key: 'ops', label: 'Ouvertures', type: 'readonly', get: o => o.openings.length }
        ], null, del);
      } else if (s.kind === 'opening') {
        const isDoor = s.obj.type === 'door';
        form(isDoor ? 'Porte' : s.obj.type === 'open' ? 'Passage libre' : 'Fenêtre', s.obj, [
          { key: 'type', label: 'Type', type: 'select', options: { door: 'Porte', window: 'Fenêtre', bay: 'Baie vitrée', open: 'Passage libre' } },
          { key: 'w', label: 'Largeur (m)', type: 'number', step: 0.05 },
          { key: 'h', label: 'Hauteur (m)', type: 'number', step: 0.05 },
          { key: 'sill', label: 'Allège (m)', type: 'number', step: 0.05 },
          { key: 'at', label: 'Position (m)', type: 'number', step: 0.05 },
          ...(isDoor ? [
            { key: 'hinge', label: 'Gonds', type: 'select', options: { start: 'Côté début', end: 'Côté fin' } },
            { key: 'side', label: 'Ouverture', type: 'select', options: { 1: 'Côté A', '-1': 'Côté B' }, set: (o, v) => { o.side = parseInt(v, 10); } },
            { key: 'entry', label: 'Entrée principale', type: 'checkbox', set: (o, v) => { S.p.walls.forEach(w => w.openings.forEach(x => { delete x.entry; })); if (v) o.entry = true; } }
          ] : [])
        ], null, (isDoor ? '<p class="ed-note"><kbd>H</kbd> inverse les gonds · <kbd>J</kbd> le sens d\'ouverture</p>' : '') + del);
      } else if (s.kind === 'room' && s.obj.poly) {
        form('Pièce (polygone)', s.obj, [
          { key: 'name', label: 'Nom', set: (o, v) => { o.name = String(v).toUpperCase(); } },
          { key: 'floorType', label: 'Sol', type: 'select', options: FLOORS },
          { key: 'habitable', label: 'Habitable', type: 'checkbox' },
          { key: 'desc', label: 'Description' },
          { key: 'area', label: 'Surface', type: 'readonly', get: o => roomArea(o).toFixed(2).replace('.', ',') + ' m²' },
          { key: 'nv', label: 'Sommets', type: 'readonly', get: o => o.poly.length }
        ], null, '<div class="ed-row"><button id="btn-furnish-room" class="ed-primary">Meubler cette pièce</button><button id="btn-to-rect">Rectangle</button><button id="btn-del">Supprimer</button></div>');
        const bf = $('btn-furnish-room');
        if (bf) bf.onclick = () => void autoFurnishRooms(s.obj.id);
        $('btn-to-rect').onclick = () => { commit(); s.obj.bounds = polyBounds(s.obj.poly); delete s.obj.poly; refreshPanel(); draw(); };
      } else if (s.kind === 'room') {
        const b = s.obj.bounds;
        form('Pièce', s.obj, [
          { key: 'name', label: 'Nom', set: (o, v) => { o.name = String(v).toUpperCase(); } },
          { key: 'floorType', label: 'Sol', type: 'select', options: FLOORS },
          { key: 'habitable', label: 'Habitable', type: 'checkbox' },
          { key: 'desc', label: 'Description' },
          { key: 'dims', label: 'Dimensions', type: 'readonly', get: () => `${(b.xMax - b.xMin).toFixed(2)} × ${(b.zMax - b.zMin).toFixed(2)} m` },
          { key: 'xMin', label: 'Ouest (x min)', type: 'number', step: 0.05, get: o => o.bounds.xMin, set: (o, v) => { o.bounds.xMin = v; } },
          { key: 'xMax', label: 'Est (x max)', type: 'number', step: 0.05, get: o => o.bounds.xMax, set: (o, v) => { o.bounds.xMax = v; } },
          { key: 'zMin', label: 'Nord (z min)', type: 'number', step: 0.05, get: o => o.bounds.zMin, set: (o, v) => { o.bounds.zMin = v; } },
          { key: 'zMax', label: 'Sud (z max)', type: 'number', step: 0.05, get: o => o.bounds.zMax, set: (o, v) => { o.bounds.zMax = v; } }
        ], null, '<div class="ed-row"><button id="btn-furnish-room" class="ed-primary">Meubler cette pièce</button><button id="btn-fit-room">Ajuster aux murs</button><button id="btn-del">Supprimer</button></div>');
        const bf = $('btn-furnish-room');
        if (bf) bf.onclick = () => void autoFurnishRooms(s.obj.id);
        const fit = $('btn-fit-room');
        if (fit) fit.onclick = () => { commit(); fitRoomToWalls(s.obj); refreshPanel(); draw(); };
      } else if (s.kind === 'column') {
        form('Colonne / poteau', s.obj, [
          { key: 'name', label: 'Nom' },
          { key: 'size', label: 'Fût (m)', type: 'number', step: 0.05 },
          { key: 'base', label: 'Base (m)', type: 'number', step: 0.05 },
          { key: 'capital', label: 'Chapiteau (m)', type: 'number', step: 0.05 }
        ], null, del);
      } else if (s.kind === 'stairwell') {
        const houseAuto = deps.HouseAuto || (typeof HouseAuto !== 'undefined' ? HouseAuto : undefined);
        const fitsNote = (!houseAuto || houseAuto.stairFits(s.obj)) ? '' : '<p class="ed-note warn">Trémie trop petite pour ce type d’escalier : agrandissez-la ou changez de type (aucun escalier ne sera construit en 3D).</p>';
        form('Trémie d’escalier', s.obj, [
          { key: 'name', label: 'Nom' },
          { key: 'stairType', label: 'Type d’escalier', type: 'select', get: o => o.stairType || 'return',
            options: { return: 'À retour (deux volées, palier)', returnWinder: 'À retour, marches tournantes', straight: 'Droit (une volée)', quarter: 'Quart tournant (palier d’angle)', winder: 'Quart tournant balancé (marches dansantes)', helical: 'Hélicoïdal (poteau central)' } },
          { key: 'dir', label: 'Sens de montée', type: 'select', get: o => o.dir || '-x',
            options: { '-x': '← vers l’ouest (−X)', '+x': '→ vers l’est (+X)', '-z': '↑ vers le nord (−Z)', '+z': '↓ vers le sud (+Z)' } },
          { key: 'xMin', label: 'X min (m)', type: 'number', step: 0.05 },
          { key: 'xMax', label: 'X max (m)', type: 'number', step: 0.05 },
          { key: 'zMin', label: 'Z min (m)', type: 'number', step: 0.05 },
          { key: 'zMax', label: 'Z max (m)', type: 'number', step: 0.05 }
        ], null, fitsNote + del);
      } else if (s.kind === 'canopy') {
        form(s.obj.type === 'pergola' ? 'Pergola' : 'Auvent', s.obj, [
          { key: 'name', label: 'Nom' },
          { key: 'type', label: 'Type', type: 'select', options: { slab: 'Dalle (auvent)', pergola: 'Pergola à lames' } },
          { key: 'y', label: 'Hauteur (m)', type: 'number', step: 0.05 },
          { key: 'color', label: 'Couleur', type: 'color' }
        ], null, del);
      } else if (s.kind === 'furniture') {
        form('Meuble', s.obj, [
          { key: 'name', label: 'Nom' },
          {
            key: 'model',
            label: 'Modèle 2D / 3D',
            type: 'select',
            options: {
              '': '— volume simple —',
              sofa: 'Canapé',
              sofaCorner: 'Canapé d’angle',
              armchair: 'Fauteuil',
              coffeeTable: 'Table basse',
              tvUnit: 'Meuble TV',
              rug: 'Tapis',
              diningTable: 'Table à manger',
              diningRound: 'Table ronde',
              chair: 'Chaise',
              buffet: 'Buffet / Console',
              kitchenCounter: 'Plan de travail',
              kitchenIsland: 'Îlot central',
              cooktop: 'Plaque cuisson',
              sink: 'Évier inox',
              upperCabinet: 'Meuble haut',
              fridge: 'Réfrigérateur',
              bed: 'Lit',
              nightstand: 'Chevet',
              wardrobe: 'Armoire / Dressing',
              toilet: 'Cuvette WC',
              vanity: 'Meuble vasque',
              shower: 'Douche italienne',
              bathtub: 'Baignoire',
              desk: 'Bureau',
              lounger: 'Transat',
              car: 'Voiture (garage)',
              plantTall: 'Plante haute',
              plantBush: 'Plante basse',
              shelf: 'Bibliothèque / Étagères'
            },
            set: (o, v) => {
              if (v) { o.model = v; o.symbol = v; }
              else { delete o.model; delete o.symbol; }
            }
          },
          { key: 'w', label: 'Largeur (m)', type: 'number', step: 0.05 },
          { key: 'd', label: 'Profondeur (m)', type: 'number', step: 0.05 },
          { key: 'h', label: 'Hauteur (m)', type: 'number', step: 0.05 },
          { key: 'elev', label: 'Élévation (m)', type: 'number', step: 0.05 },
          { key: 'angle', label: 'Angle (°)', type: 'number', step: 1, get: o => Math.round((o.rotY || 0) * 180 / Math.PI * 100) / 100, set: (o, v) => { o.rotY = v * Math.PI / 180; o.dims = 'local'; } },
          { key: 'color', label: 'Couleur', type: 'color' }
        ], null, '<div class="ed-row"><button id="btn-rot">Pivoter +15° (R)</button><button id="btn-snap-wall">Coller au mur</button><button id="btn-dup">Dupliquer</button><button id="btn-del">Supprimer</button></div>');
        $('btn-rot').onclick = () => rotateFurniture(s.obj);
        const bSnap = $('btn-snap-wall');
        if (bSnap) bSnap.onclick = () => snapSelectedFurnitureToWall(s.obj);
        $('btn-dup').onclick = () => { commit(); const c = JSON.parse(JSON.stringify(s.obj)); c.x = r2(c.x + 0.3); c.z = r2(c.z + 0.3); S.p.furniture.push(c); select({ kind: 'furniture', obj: c }); };
      }
      const d = $('btn-del');
      if (d) d.onclick = deleteSelection;
      syncDossierPane();
      syncProjectInfoDialog();
    }

    return {
      setPanelTab,
      setTool,
      select,
      syncQuickBar,
      snapSelectedFurnitureToWall,
      fitRoomToWalls,
      camerasPanel,
      cameraPanel,
      previewAt,
      refreshPanel
    };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorPanelInspect = EditorPanelInspect;
if (typeof module !== 'undefined') module.exports = EditorPanelInspect;
