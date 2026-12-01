/**
 * CAMÉRAS DU PARCOURS de l'éditeur (project.tourWaypoints) : génération automatique, fraîcheur
 * par rapport au plan, dessin sur le plan, test de clic et ajout d'un point de vue.
 *
 * Extrait de js/editor.js. Fabrique sans état propre : editor.js lui passe son état (S), son
 * contexte de dessin et les fonctions dont elle a besoin. Testable sous Node
 * (tests/editor-tour.test.cjs) ; le comportement dans l'éditeur est couvert par
 * tests/editor-behaviour.test.cjs.
 */
const EditorTour = (() => {
  /**
   * @param {object} deps
   * @param {object} deps.S                 état de l'éditeur (S.p : projet du niveau actif, S.view, S.sel)
   * @param {CanvasRenderingContext2D} deps.ctx
   * @param {Function} deps.toScreen        (x, z) → { x, y } à l'écran
   * @param {Function} deps.isSel           (kind, obj) → booléen
   * @param {Function} deps.label           texte sur le plan
   * @param {Function} deps.toProjectJson   projet complet (tous niveaux)
   * @param {Function} deps.commit          point d'annulation
   * @param {Function} deps.select          sélection
   * @param {Function} deps.roomAt          (x, z) → identifiant de pièce
   * @param {Function} deps.r2              arrondi au centimètre
   * @param {object}   [deps.HouseAuto]     js/projectLoader.js
   * @param {Function} [deps.normalizeHouseData] js/houseDataCore.js
   */
  function create(deps) {
    const { S, ctx, toScreen, isSel, label, toProjectJson, commit, select, roomAt, r2 } = deps;
    const HouseAuto = deps.HouseAuto || globalThis.HouseAuto;
    const normalizeHouseData = deps.normalizeHouseData || globalThis.normalizeHouseData;

    const isEye = wp => wp.pos[1] < 3;
    function generateCameras() {
      const clone = JSON.parse(JSON.stringify(toProjectJson()));
      delete clone.tourWaypoints;
      delete clone.renderShots;
      clone.config = Object.assign({ doorHeight: 2.1, windowHeight: 1.25, windowSill: 0.95 }, clone.config);
      normalizeHouseData(clone);
      HouseAuto.complete(clone);
      return clone.tourWaypoints;
    }
    /** Empreinte actuelle du plan (tous niveaux), à comparer à celle mémorisée avec le parcours. */
    const planVersionNow = () => HouseAuto.geometryVersion(toProjectJson());
    /** 'fresh' : parcours fait sur ce plan ; 'stale' : le plan a changé depuis ; 'unknown' : parcours ancien, jamais daté. */
    function tourState() {
      if (!S.p.tourWaypoints || !S.p.tourWaypoints.length) return 'none';
      if (!S.p.tourPlanVersion) return 'unknown';
      return S.p.tourPlanVersion === planVersionNow() ? 'fresh' : 'stale';
    }
    function setGeneratedTour() {
      S.p.tourWaypoints = generateCameras();
      S.p.tourPlanVersion = planVersionNow();
    }
    function ensureCameras() {
      if (S.p.tourWaypoints && S.p.tourWaypoints.length) return;
      if (!S.p.walls.length) return;
      setGeneratedTour();
    }
    function cameraHandles(wp) {
      const dx = wp.look[0] - wp.pos[0], dz = wp.look[2] - wp.pos[2], l = Math.hypot(dx, dz) || 1;
      const r = Math.min(1.6, Math.max(0.9, l));
      return { pos: { x: wp.pos[0], z: wp.pos[2] }, look: { x: wp.pos[0] + (dx / l) * r, z: wp.pos[2] + (dz / l) * r }, dir: { x: dx / l, z: dz / l } };
    }
    function drawCameras() {
      const list = S.p.tourWaypoints;
      if (!list) return;
      const k = S.view.scale;
      // trajet (étapes à hauteur d'homme)
      ctx.strokeStyle = 'rgba(37,99,235,0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      let started = false;
      list.forEach(wp => { if (!isEye(wp)) return; const s = toScreen(wp.pos[0], wp.pos[2]); started ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); started = true; });
      ctx.stroke();
      ctx.setLineDash([]);
      list.forEach((wp, i) => {
        const hnd = cameraHandles(wp);
        const s = toScreen(hnd.pos.x, hnd.pos.z);
        const sel = isSel('camera', wp);
        if (isEye(wp)) {
          // cône de vision
          const half = ((wp.fov || 60) * Math.PI) / 360 * 1.3;
          const ang = Math.atan2(hnd.dir.z, hnd.dir.x);
          ctx.fillStyle = sel ? 'rgba(217,119,6,0.22)' : 'rgba(37,99,235,0.14)';
          ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.arc(s.x, s.y, 1.3 * k, ang - half, ang + half); ctx.closePath(); ctx.fill();
          const l = toScreen(hnd.look.x, hnd.look.z);
          ctx.strokeStyle = sel ? '#d97706' : '#2563eb'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(l.x, l.y); ctx.stroke();
          ctx.fillStyle = sel ? '#d97706' : '#2563eb';
          ctx.beginPath(); ctx.moveTo(l.x, l.y - 6); ctx.lineTo(l.x + 6, l.y); ctx.lineTo(l.x, l.y + 6); ctx.lineTo(l.x - 6, l.y); ctx.closePath(); ctx.fill();
          ctx.beginPath(); ctx.arc(s.x, s.y, 9, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = '700 10px Inter, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(String(i + 1), s.x, s.y + 0.5);
        } else {
          ctx.fillStyle = sel ? '#d97706' : 'rgba(75,85,99,0.75)';
          ctx.beginPath(); ctx.arc(s.x, s.y, 6, 0, Math.PI * 2); ctx.fill();
          label(`${i + 1} ↑ ${wp.label || ''}`, s.x, s.y - 14, 9, '#4b5563', 600);
        }
      });
    }
    function cameraHit(pt) {
      const list = S.p.tourWaypoints || [];
      const tol = 11 / S.view.scale;
      for (let i = list.length - 1; i >= 0; i--) {
        const hnd = cameraHandles(list[i]);
        if (isEye(list[i]) && Math.hypot(pt.x - hnd.look.x, pt.z - hnd.look.z) < tol) return { wp: list[i], part: 'look' };
        if (Math.hypot(pt.x - hnd.pos.x, pt.z - hnd.pos.z) < tol) return { wp: list[i], part: 'pos' };
      }
      return null;
    }
    function addCamera(pt) {
      ensureCameras();
      const list = S.p.tourWaypoints;
      if (!list) return;
      commit();
      let idx = S.sel && S.sel.kind === 'camera' ? list.indexOf(S.sel.obj) + 1 : list.findIndex(w => /ENVOL/i.test(w.label || ''));
      if (idx < 0) idx = list.length;
      const prev = list[idx - 1] || list[0];
      const dx = pt.x - prev.pos[0], dz = pt.z - prev.pos[2], l = Math.hypot(dx, dz) || 1;
      const room = roomAt(pt.x, pt.z);
      const r = room && S.p.rooms.find(x => x.id === room);
      const wp = { pos: [r2(pt.x), 1.65, r2(pt.z)], look: [r2(pt.x + (dx / l) * 3), 1.3, r2(pt.z + (dz / l) * 3)], fov: 62, label: r ? r.name : 'ÉTAPE' };
      if (room) wp.room = room;
      list.splice(idx, 0, wp);
      select({ kind: 'camera', obj: wp });
    }

    return { isEye, generateCameras, planVersionNow, tourState, setGeneratedTour, ensureCameras, cameraHandles, drawCameras, cameraHit, addCamera };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorTour = EditorTour;
if (typeof module !== 'undefined') module.exports = EditorTour;
