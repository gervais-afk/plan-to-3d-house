/**
 * DESSIN DU PLAN de l'éditeur sur le canvas 2D : image du plan, grille, pièces, murs et ouvertures,
 * cotes, mobilier, poteaux, auvents, trémies, niveau fantôme, sélection, tracés en cours (mur,
 * rectangle, polygone, mesure, calibrage et sa loupe), guides d'alignement, calque de relecture,
 * caméras du parcours, ainsi que le redimensionnement et le cadrage de la vue.
 *
 * Extrait de js/editor.js. Fabrique : editor.js lui passe son état, son contexte de dessin et ses
 * fonctions ; il garde des fonctions relais déclarées (draw, label…) appelées dans tout le fichier.
 * Filet : tests/editor-draw.test.cjs compare chaque instruction de dessin à une empreinte de
 * référence, sur 17 scénarios.
 */
const EditorDraw = (() => {
  /** @param {object} deps  S, canvas, ctx, $, FLOOR_COLORS, OPENINGS, customOverlays, allLevelItems, round, r2, wallLen, toScreen, toWorld, roomArea, roomLabelPoint, roomPath, nearestWall, snapPoint, syncStatusBar, select, form, syncQuickBar, drawCameras */
  function create(deps) {
    const { S, canvas, ctx, $, FLOOR_COLORS, OPENINGS, customOverlays, allLevelItems, round, r2, wallLen, toScreen, toWorld, roomArea, roomLabelPoint, roomPath, nearestWall, snapPoint, syncStatusBar, select, form, syncQuickBar } = deps;
    // Fourni par js/editorTour.js, créé plus loin dans editor.js : lu au moment de l'appel.
    const drawCameras = (...args) => deps.drawCameras(...args);

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    }

    function wallQuad(w, s, e) {
      const L = wallLen(w) || 1;
      const dx = (w.to[0] - w.from[0]) / L, dz = (w.to[1] - w.from[1]) / L;
      const nx = -dz * w.thick / 2, nz = dx * w.thick / 2;
      const ax = w.from[0] + dx * s, az = w.from[1] + dz * s, bx = w.from[0] + dx * e, bz = w.from[1] + dz * e;
      return [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]].map(p => toScreen(p[0], p[1]));
    }
    function poly(pts) { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); }
    const isSel = (kind, obj) => S.sel && S.sel.kind === kind && S.sel.obj === obj;

    function label(text, x, y, size = 12, color = '#1d252c', weight = 700) {
      ctx.font = `${weight} ${size}px Inter, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    }

    function draw() {
      if (!S.p) return;
      if (typeof syncStatusBar === 'function') syncStatusBar();
      const rect = canvas.getBoundingClientRect();
      const W = rect.width, H = rect.height, k = S.view.scale;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#ece8df';
      ctx.fillRect(0, 0, W, H);

      // Image du plan
      const pi = S.p.config.planImage;
      if (S.planImg && pi && pi.originPx) {
        const tl = toScreen(-pi.originPx[0] / pi.pxPerMeter, -pi.originPx[1] / pi.pxPerMeter);
        ctx.globalAlpha = S.planOpacity;
        ctx.drawImage(S.planImg, tl.x, tl.y, S.planImg.width / pi.pxPerMeter * k, S.planImg.height / pi.pxPerMeter * k);
        ctx.globalAlpha = 1;
      }

      // Grille (1 m, 0,5 m si zoom fort)
      if (S.showGrid) {
        const step = k > 70 ? 0.5 : 1;
        const a = toWorld(0, 0), b = toWorld(W, H);
        ctx.lineWidth = 1;
        for (let x = Math.floor(a.x / step) * step; x <= b.x; x += step) {
          const sx = Math.round(toScreen(x, 0).x) + 0.5;
          ctx.strokeStyle = Math.abs(x % 5) < 1e-6 ? 'rgba(17,24,39,0.16)' : 'rgba(17,24,39,0.06)';
          ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, H); ctx.stroke();
        }
        for (let z = Math.floor(a.z / step) * step; z <= b.z; z += step) {
          const sy = Math.round(toScreen(0, z).y) + 0.5;
          ctx.strokeStyle = Math.abs(z % 5) < 1e-6 ? 'rgba(17,24,39,0.16)' : 'rgba(17,24,39,0.06)';
          ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(W, sy); ctx.stroke();
        }
      }
      // Origine
      const o = toScreen(0, 0);
      ctx.strokeStyle = 'rgba(23,121,110,0.5)';
      ctx.beginPath(); ctx.moveTo(o.x - 8, o.y); ctx.lineTo(o.x + 8, o.y); ctx.moveTo(o.x, o.y - 8); ctx.lineTo(o.x, o.y + 8); ctx.stroke();

      // Parcelle, clôture & VRD (uniquement si S.p.site.parcel est défini : zéro changement sinon)
      const siteApi = typeof SiteVrd !== 'undefined' ? SiteVrd : null;
      const siteNorm = S.p.site && siteApi ? siteApi.normalizeSite(S.p.site) : null;
      if (siteNorm) {
        const sp = siteNorm.parcel;
        const pTL = toScreen(sp.xMin, sp.zMin), pBR = toScreen(sp.xMax, sp.zMax);
        ctx.save();
        ctx.fillStyle = 'rgba(130,152,118,0.08)';
        ctx.fillRect(pTL.x, pTL.y, pBR.x - pTL.x, pBR.y - pTL.y);
        ctx.setLineDash([8, 5]);
        ctx.strokeStyle = '#3f6246';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(pTL.x, pTL.y, pBR.x - pTL.x, pBR.y - pTL.y);
        ctx.setLineDash([]);
        // Zones pavées / voirie
        (siteNorm.paving || []).forEach(pv => {
          const a = toScreen(pv.xMin, pv.zMin), b = toScreen(pv.xMax, pv.zMax);
          ctx.fillStyle = 'rgba(186,174,150,0.42)';
          ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
          ctx.strokeStyle = '#7c725e';
          ctx.lineWidth = 1;
          ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
        });
        // Clôture et portail
        const fg = siteApi.fenceSegments(siteNorm);
        if (fg.segments.length) {
          ctx.strokeStyle = '#2d3330';
          ctx.lineWidth = Math.max(2, siteNorm.fence.thick * k);
          fg.segments.forEach(seg => {
            const a = toScreen(seg.from[0], seg.from[1]), b = toScreen(seg.to[0], seg.to[1]);
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          });
        }
        if (fg.gate) {
          const ga = toScreen(fg.gate.from[0], fg.gate.from[1]), gb = toScreen(fg.gate.to[0], fg.gate.to[1]);
          ctx.strokeStyle = '#b45309';
          ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(ga.x, ga.y); ctx.lineTo(gb.x, gb.y); ctx.stroke();
          label('PORTAIL', (ga.x + gb.x) / 2, (ga.y + gb.y) / 2 - 10, 9, '#9a6f2a', 700);
        }
        // Fosse septique & puisard
        if (siteNorm.sanitation.septicTank) {
          const fsPt = toScreen(siteNorm.sanitation.x, siteNorm.sanitation.z);
          ctx.fillStyle = 'rgba(85,107,95,0.22)';
          ctx.strokeStyle = '#2d4a3e';
          ctx.lineWidth = 1.4;
          ctx.fillRect(fsPt.x - Math.max(8, 0.9 * k), fsPt.y - Math.max(6, 0.6 * k), Math.max(16, 1.8 * k), Math.max(12, 1.2 * k));
          ctx.strokeRect(fsPt.x - Math.max(8, 0.9 * k), fsPt.y - Math.max(6, 0.6 * k), Math.max(16, 1.8 * k), Math.max(12, 1.2 * k));
          label(siteNorm.sanitation.soakaway ? 'FS + P' : 'FS', fsPt.x, fsPt.y, 9, '#1f3a2e', 700);
        }
        const plotArea = (sp.xMax - sp.xMin) * (sp.zMax - sp.zMin);
        label(`PARCELLE ${plotArea.toFixed(0)} m²`, (pTL.x + pBR.x) / 2, pTL.y - 10, 10, '#3f6246', 700);
        ctx.restore();
      }

      // Calque fantôme du niveau inférieur : rendu seul, exclu du hit-test et de l'aimantation.
      const ghostToggle = $('ed-ghost-toggle');
      S.ghostLevel = !!(ghostToggle && ghostToggle.checked);
      const ghostSource = S.activeLevel >= 1 && S.ghostLevel ? S.levelData[S.activeLevel - 1] : null;
      if (ghostSource) {
        ctx.save();
        ctx.globalAlpha = 0.24;
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#9a6f2a';
        ctx.lineWidth = 1.5;
        (ghostSource.rooms || []).forEach(r => { roomPath(r); ctx.stroke(); });
        (ghostSource.walls || []).forEach(w => {
          const a = toScreen(w.from[0], w.from[1]), b = toScreen(w.to[0], w.to[1]);
          ctx.lineWidth = Math.max(2, (w.thick || 0.15) * k);
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        });
        ctx.restore();
      }

      // Pièces
      S.p.rooms.forEach(r => {
        roomPath(r);
        ctx.fillStyle = FLOOR_COLORS[r.floorType] || FLOOR_COLORS.parquet;
        ctx.fill();
        ctx.setLineDash(isSel('room', r) ? [] : [4, 3]);
        ctx.strokeStyle = isSel('room', r) ? '#d97706' : 'rgba(17,24,39,0.35)';
        ctx.lineWidth = isSel('room', r) ? 2 : 1;
        ctx.stroke();
        ctx.setLineDash([]);
        if (r.poly && isSel('room', r)) r.poly.forEach(p => { const s = toScreen(p[0], p[1]); ctx.fillStyle = '#d97706'; ctx.fillRect(s.x - 3, s.y - 3, 6, 6); });
        const area = roomArea(r);
        const lp = roomLabelPoint(r), lc = toScreen(lp.x, lp.z);
        const cx = lc.x, cy = lc.y;
        label(r.name, cx, cy - 7, Math.max(9, Math.min(13, k * 0.28)));
        label(`${area.toFixed(1).replace('.', ',')} m²`, cx, cy + 8, Math.max(8, Math.min(11, k * 0.22)), '#4b5563', 500);
      });

      // Réservation d'escalier au niveau d'étage, affichée en tirets.
      (S.p.stairwells || []).forEach(s => {
        const p1 = toScreen(s.xMin, s.zMin), p2 = toScreen(s.xMax, s.zMax);
        ctx.fillStyle = 'rgba(217,119,6,0.12)'; ctx.fillRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
        ctx.setLineDash([5, 3]); ctx.strokeStyle = '#d97706'; ctx.lineWidth = 2;
        ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y); ctx.setLineDash([]);
        if (HouseAuto.stairFits(s)) {
          // Marches et ligne de foulée avec flèche de montée, comme sur un plan d'architecte.
          const g = HouseAuto.stairGeometry(s, LevelHeights.storeyHeight(S.p.config, (Number(s.level) || 1) - 1));
          ctx.strokeStyle = 'rgba(180,83,9,0.55)'; ctx.lineWidth = 1;
          [...g.flights.flatMap(f => f.treads), ...g.landings].forEach(r => {
            if (r.poly) { // marche tournante (balancée, hélicoïdale)
              ctx.beginPath();
              r.poly.forEach((p, i) => { const q = toScreen(p[0], p[1]); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
              ctx.closePath(); ctx.stroke();
              return;
            }
            const a = toScreen(r.xMin, r.zMin), b = toScreen(r.xMax, r.zMax);
            ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
          });
          const pts = g.path.map(p => toScreen(p.x, p.z));
          ctx.strokeStyle = '#b45309'; ctx.lineWidth = 1.5; ctx.beginPath();
          pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke();
          const end = pts[pts.length - 1], prev = pts[pts.length - 2], ang = Math.atan2(end.y - prev.y, end.x - prev.x);
          ctx.fillStyle = '#b45309'; ctx.beginPath(); ctx.moveTo(end.x, end.y);
          ctx.lineTo(end.x - 9 * Math.cos(ang - 0.45), end.y - 9 * Math.sin(ang - 0.45));
          ctx.lineTo(end.x - 9 * Math.cos(ang + 0.45), end.y - 9 * Math.sin(ang + 0.45)); ctx.closePath(); ctx.fill();
          ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, 3.5, 0, Math.PI * 2); ctx.fill();
          label('M', pts[0].x, pts[0].y - 10, 9, '#b45309', 700);
        } else label('TRÉMIE TROP PETITE', (p1.x + p2.x) / 2, (p1.y + p2.y) / 2, 9, '#b91c1c');
      });

      // Auvents / pergolas
      S.p.canopies.forEach(c => {
        const p1 = toScreen(c.xMin, c.zMin), p2 = toScreen(c.xMax, c.zMax);
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = isSel('canopy', c) ? '#d97706' : (c.type === 'pergola' ? '#6b4f35' : '#4b5563');
        ctx.lineWidth = 1.5;
        ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
        ctx.setLineDash([]);
        if (c.type === 'pergola') {
          ctx.strokeStyle = 'rgba(107,79,53,0.45)';
          for (let x = c.xMin + 0.15; x < c.xMax - 0.1; x += c.gap || 0.3) {
            const sx = toScreen(x, 0).x;
            ctx.beginPath(); ctx.moveTo(sx, p1.y); ctx.lineTo(sx, p2.y); ctx.stroke();
          }
        }
      });

      // Mobilier : symboles architecturaux CAO 2D réalistes (+ poignée de rotation si sélectionné)
      S.p.furniture.forEach(f => {
        const c = toScreen(f.x, f.z);
        const sel = isSel('furniture', f);
        if (typeof Furniture2D !== 'undefined' && typeof Furniture2D.drawFurniture2D === 'function') {
          Furniture2D.drawFurniture2D(ctx, f, c, k, { selected: sel });
        } else {
          ctx.save();
          ctx.translate(c.x, c.y);
          ctx.rotate(-(f.rotY || 0));
          ctx.fillStyle = (f.color || '#999') + 'cc';
          ctx.strokeStyle = sel ? '#d97706' : 'rgba(17,24,39,0.55)';
          ctx.lineWidth = sel ? 2 : 1;
          ctx.fillRect(-f.w * k / 2, -f.d * k / 2, f.w * k, f.d * k);
          ctx.strokeRect(-f.w * k / 2, -f.d * k / 2, f.w * k, f.d * k);
          ctx.restore();
        }
        if (k > 44 && f.w * k > 44) label(f.name, c.x, c.y + (sel ? -f.d * k * 0.5 - 12 : 0), 9, sel ? '#9a6f2a' : '#26302b', 600);
      });

      // Murs (pleins + ouvertures)
      S.p.walls.forEach(w => {
        const L = wallLen(w);
        const ops = w.openings.slice().sort((p, q) => p.at - q.at);
        let cursor = -w.thick / 2;
        const sel = isSel('wall', w);
        ctx.fillStyle = sel ? '#d97706' : (w.type === 'ext' ? '#22252a' : '#4a4f57');
        ops.forEach(op => {
          const s = op.at - op.w / 2, e = op.at + op.w / 2;
          if (s > cursor) { poly(wallQuad(w, cursor, s)); ctx.fill(); }
          cursor = Math.max(cursor, e);
        });
        if (L + w.thick / 2 > cursor) { poly(wallQuad(w, cursor, L + w.thick / 2)); ctx.fill(); }

        ops.forEach(op => {
          const opSel = isSel('opening', op);
          const q = wallQuad(w, op.at - op.w / 2, op.at + op.w / 2);
          if (op.type === 'window' || op.type === 'bay') {
            poly(q);
            ctx.fillStyle = opSel ? 'rgba(217,119,6,0.5)' : '#dcebf3';
            ctx.fill();
            ctx.strokeStyle = '#3d7fae'; ctx.lineWidth = 1.2; ctx.stroke();
          } else if (op.type === 'open') {
            ctx.setLineDash([3, 3]);
            poly(q); ctx.strokeStyle = opSel ? '#d97706' : 'rgba(17,24,39,0.5)'; ctx.lineWidth = 1; ctx.stroke();
            ctx.setLineDash([]);
          } else {
            // Porte : arc de débattement
            const dx = (w.to[0] - w.from[0]) / L, dz = (w.to[1] - w.from[1]) / L;
            const nx = -dz, nz = dx;
            if (op.fold) {
              ctx.strokeStyle = opSel ? '#d97706' : '#2b3440'; ctx.lineWidth = Math.max(2, k * 0.03);
              PlanGeometry.foldLines(op).forEach(line => {
                ctx.beginPath();
                line.forEach(([u, v], i) => { const p = toScreen(w.from[0] + dx * (op.at + u) + nx * v, w.from[1] + dz * (op.at + u) + nz * v); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
                ctx.stroke();
              });
              return;
            }
            const opening = op;
            PlanGeometry.doorPanels(opening).forEach(op => {
            const sgn = op.hinge === 'end' ? -1 : 1, side = op.side || 1;
            const hx = op.hinge === 'end' ? op.at + op.w / 2 : op.at - op.w / 2;
            const hX = w.from[0] + dx * hx, hZ = w.from[1] + dz * hx;
            ctx.strokeStyle = opSel ? '#d97706' : (op.entry ? '#9a6f2a' : '#2b3440');
            ctx.lineWidth = opSel || op.entry ? 2 : 1.2;
            ctx.beginPath();
            for (let i = 0; i <= 20; i++) {
              const th = (i / 20) * Math.PI / 2;
              const vx = dx * sgn * Math.cos(th) + nx * side * Math.sin(th), vz = dz * sgn * Math.cos(th) + nz * side * Math.sin(th);
              const p = toScreen(hX + vx * op.w, hZ + vz * op.w);
              i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
            }
            const leaf = toScreen(hX + nx * side * op.w, hZ + nz * side * op.w), hs = toScreen(hX, hZ);
            ctx.lineTo(hs.x, hs.y);
            ctx.stroke();
            ctx.lineWidth = Math.max(2, k * 0.04);
            ctx.beginPath(); ctx.moveTo(hs.x, hs.y); ctx.lineTo(leaf.x, leaf.y); ctx.stroke();
            });
          }
        });
        if (sel) {
          [w.from, w.to].forEach(e => { const s = toScreen(e[0], e[1]); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#d97706'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
          const m = toScreen((w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2);
          label(`${L.toFixed(2)} m`, m.x, m.y - 14, 11, '#d97706');
        }
      });

      // Colonnes
      S.p.columns.forEach(c => {
        const p = toScreen(c.x - c.base / 2, c.z - c.base / 2);
        ctx.fillStyle = '#e8e4dc';
        ctx.fillRect(p.x, p.y, c.base * k, c.base * k);
        ctx.fillStyle = isSel('column', c) ? '#d97706' : '#22252a';
        PlanGeometry.columnParts(c).forEach(r => {
          const q = toScreen(r.x - r.w / 2, r.z - r.d / 2);
          ctx.fillRect(q.x, q.y, r.w * k, r.d * k);
        });
      });

      // Marches extérieures lues sur le plan
      if (S.extras?.steps?.length) S.extras.steps.filter(s => (Number(s.level) || 0) === (S.activeLevel || 0)).flatMap(PlanGeometry.stepTreads).forEach(t => {
        const q = toScreen(t.xMin, t.zMin);
        ctx.strokeStyle = '#6b7280'; ctx.lineWidth = 1;
        ctx.strokeRect(q.x, q.y, (t.xMax - t.xMin) * k, (t.zMax - t.zMin) * k);
      });

      if (S.showDims && k >= 18) drawWallDimensions();
      if (S.guides && S.guides.length && (S.draft || S.drag)) drawAlignmentGuides();
      if (S.tool === 'camera' || (S.sel && S.sel.kind === 'camera')) drawCameras();
      if (S.reviewOverlay) drawReviewOverlay();
      drawDraft();
      syncEmptyState();
      syncQuickBar();
      if (window.EditorLive3D && typeof window.EditorLive3D.sync === 'function') window.EditorLive3D.sync();
    }

    function drawWallDimensions() {
      const k = S.view.scale;
      const walls = S.p.walls || [];
      if (!walls.length) return;
      let cx = 0, cz = 0;
      walls.forEach(w => { cx += (w.from[0] + w.to[0]) / 2; cz += (w.from[1] + w.to[1]) / 2; });
      cx /= walls.length; cz /= walls.length;

      ctx.save();
      walls.forEach(w => {
        if (isSel('wall', w)) return;
        const L = wallLen(w);
        if (L < 0.4 || L * k < 34) return;
        if (w.type !== 'ext' && k < 36) return;
        const a = toScreen(w.from[0], w.from[1]);
        const b = toScreen(w.to[0], w.to[1]);
        const dx = b.x - a.x, dy = b.y - a.y;
        const lenPx = Math.hypot(dx, dy) || 1;
        let nx = -dy / lenPx, ny = dx / lenPx;
        // Oriente la cote vers l'extérieur du centre moyen pour les murs extérieurs
        const midW = { x: (w.from[0] + w.to[0]) / 2, z: (w.from[1] + w.to[1]) / 2 };
        const outDot = (midW.x - cx) * nx + (midW.z - cz) * ny;
        if (w.type === 'ext' && outDot < 0) { nx = -nx; ny = -ny; }
        const off = (w.thick * k) / 2 + (w.type === 'ext' ? 16 : 11);
        const ax = a.x + nx * off, ay = a.y + ny * off;
        const bx = b.x + nx * off, by = b.y + ny * off;

        ctx.strokeStyle = w.type === 'ext' ? 'rgba(34, 42, 38, 0.36)' : 'rgba(74, 79, 87, 0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
        // Petits traits d'attache aux extrémités
        ctx.moveTo(ax - nx * 4, ay - ny * 4); ctx.lineTo(ax + nx * 3, ay + ny * 3);
        ctx.moveTo(bx - nx * 4, by - ny * 4); ctx.lineTo(bx + nx * 3, by + ny * 3);
        ctx.stroke();

        const mx = (ax + bx) / 2 + nx * 8;
        const my = (ay + by) / 2 + ny * 8;
        label(`${L.toFixed(2).replace('.', ',')} m`, mx, my, w.type === 'ext' ? 10 : 9, w.type === 'ext' ? '#2c3530' : '#57605c', 600);
      });
      ctx.restore();
    }

    function drawAlignmentGuides() {
      ctx.save();
      ctx.strokeStyle = 'rgba(179, 134, 70, 0.78)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      S.guides.forEach(g => {
        if (g.axis === 'x') {
          const p1 = toScreen(g.v, g.from), p2 = toScreen(g.v, g.to);
          ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        } else {
          const p1 = toScreen(g.from, g.v), p2 = toScreen(g.to, g.v);
          ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        }
      });
      ctx.restore();
    }

    function syncEmptyState() {
      const empty = $('ed-empty-start');
      if (!empty) return;
      const hasContent = allLevelItems('walls').length > 0 || allLevelItems('rooms').length > 0 || !!S.planImg;
      empty.hidden = hasContent || S.tool !== 'select';
    }

    function getFurniturePreviewAt(worldPt, opts = {}) {
      const it = S.libItem;
      if (!it || !worldPt) return null;
      const free = !!opts.free;
      let x = worldPt.x, z = worldPt.z, rotY = S.placeRotY || 0, snapped = false;
      if (!free && S.snapEnabled && S.wallSnapFurniture && typeof Furniture2D !== 'undefined' && typeof Furniture2D.snapFurnitureToWall === 'function') {
        const snapDistance = Number(Furniture2D.WALL_SNAP_DISTANCE) || 0.48;
        // Le catalogue n’a pas encore de `level` : le meuble en prévisualisation sera posé sur l’étage actif.
        const snapItem = { ...it, level: Number.isInteger(Number(S.activeLevel)) ? Number(S.activeLevel) : 0 };
        const hit = Furniture2D.snapFurnitureToWall(worldPt, snapItem, S.p.walls, snapDistance);
        if (hit) { x = hit.x; z = hit.z; rotY = hit.rotY; snapped = true; }
      }
      if (!snapped) {
        const sp = snapPoint(worldPt, null, { free });
        x = sp.x; z = sp.z;
      }
      return { ...it, x: r2(x), z: r2(z), rotY, dims: 'local', snapped };
    }

    function setReviewOverlay(overlay) {
      S.reviewOverlay = overlay || null;
      if (!overlay) S.reviewFocus = null;
      draw();
    }

    function focusWorldPoint(x, z, targetScale = 95, coveredRight = 0) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      const rect = canvas.getBoundingClientRect();
      const scale = Math.max(S.view.scale, Number(targetScale) || 95);
      S.view.scale = Math.min(240, Math.max(12, scale));
      S.view.ox = (rect.width - coveredRight) / 2 - x * S.view.scale;
      S.view.oy = rect.height / 2 - z * S.view.scale;
      S.reviewFocus = { x, z };
      draw();
    }

    function drawReviewOverlay() {
      const ov = S.reviewOverlay;
      if (!ov) return;
      const k = S.view.scale;
      const COLORS = {
        green: { stroke: '#15803d', fill: 'rgba(21,128,61,0.16)' },
        orange: { stroke: '#d97706', fill: 'rgba(217,119,6,0.20)' },
        red: { stroke: '#dc2626', fill: 'rgba(220,38,38,0.22)' },
        muted: { stroke: '#6b7280', fill: 'rgba(107,114,128,0.10)' }
      };
      ctx.save();
      (ov.rooms || []).forEach(r => {
        const palette = COLORS[r.color] || COLORS.green;
        ctx.fillStyle = palette.fill;
        ctx.strokeStyle = palette.stroke;
        ctx.lineWidth = r.color === 'green' ? 1.5 : 2.2;
        ctx.setLineDash(r.color === 'green' ? [5, 3] : [3, 3]);
        if (r.poly && r.poly.length >= 3) {
          ctx.beginPath();
          r.poly.forEach((p, idx) => { const s = toScreen(p[0], p[1]); idx ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); });
          ctx.closePath();
          ctx.fill(); ctx.stroke();
        } else if (r.bounds) {
          const p1 = toScreen(r.bounds.xMin, r.bounds.zMin);
          const p2 = toScreen(r.bounds.xMax, r.bounds.zMax);
          ctx.fillRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
          ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
        }
      });
      ctx.setLineDash([]);
      (ov.walls || []).forEach(w => {
        if (!w.from || !w.to) return;
        const palette = COLORS[w.color] || COLORS.green;
        const a = toScreen(w.from[0], w.from[1]);
        const b = toScreen(w.to[0], w.to[1]);
        ctx.strokeStyle = palette.stroke;
        ctx.lineWidth = Math.max(3.5, (w.thick || 0.2) * k);
        ctx.lineCap = 'round';
        ctx.globalAlpha = w.color === 'muted' ? 0.35 : 0.85;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1;
        (w.openings || []).forEach(o => {
          const at = t => [a.x + (b.x - a.x) * t / L, a.y + (b.y - a.y) * t / L];
          const width = ctx.lineWidth;
          ctx.lineCap = 'butt';
          [['#ffffff', width], [(COLORS[o.color] || COLORS.green).stroke, Math.max(2, width * 0.35)]].forEach(([color, w2]) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = w2;
            ctx.beginPath();
            ctx.moveTo(...at(o.at - o.w / 2));
            ctx.lineTo(...at(o.at + o.w / 2));
            ctx.stroke();
          });
          ctx.lineWidth = width;
        });
      });
      ctx.globalAlpha = 1;
      (ov.markers || []).forEach(m => {
        if (!m.position || !Number.isFinite(m.position.x) || !Number.isFinite(m.position.z)) return;
        const palette = COLORS[m.color] || COLORS.orange;
        const s = toScreen(m.position.x, m.position.z);
        ctx.fillStyle = palette.fill;
        ctx.strokeStyle = palette.stroke;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        label(m.label || m.type, s.x, s.y - 16, 10, palette.stroke, 700);
      });
      if (S.reviewFocus && Number.isFinite(S.reviewFocus.x) && Number.isFinite(S.reviewFocus.z)) {
        const f = toScreen(S.reviewFocus.x, S.reviewFocus.z);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(f.x, f.y, 20, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    function drawDraft() {
      const k = S.view.scale;
      const h = S.hover;
      if (S.draft && (S.draft.kind === 'wall' || S.draft.kind === 'calibrate' || S.draft.kind === 'verify-scale') && h) {
        const isCal = S.draft.kind === 'calibrate' || S.draft.kind === 'verify-scale';
        const a = isCal ? S.draft.screenA : toScreen(S.draft.from.x, S.draft.from.z);
        const bpt = isCal ? h.screen : toScreen(h.snap.x, h.snap.z);
        ctx.strokeStyle = S.draft.kind === 'verify-scale' ? '#2563eb' : (S.draft.kind === 'calibrate' ? '#d97706' : 'rgba(23,121,110,0.9)');
        ctx.lineWidth = isCal ? 2 : Math.max(3, (S.tool === 'wall-ext' ? 0.25 : 0.15) * k);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(bpt.x, bpt.y); ctx.stroke();
        if (S.draft.kind === 'wall') {
          const L = Math.hypot(h.snap.x - S.draft.from.x, h.snap.z - S.draft.from.z);
          label(`${L.toFixed(2)} m`, (a.x + bpt.x) / 2, (a.y + bpt.y) / 2 - 14, 12, '#9a6f2a');
        }
      }
      if (S.draft && S.draft.kind === 'rectify' && S.draft.pts.length) {
        ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 2;
        ctx.fillStyle = 'rgba(37,99,235,0.10)';
        ctx.beginPath();
        S.draft.pts.forEach((p, i) => { const s = toScreen(p.x, p.z); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); });
        if (h) ctx.lineTo(h.screen.x, h.screen.y);
        ctx.stroke();
        S.draft.pts.forEach((p, idx) => {
          const s = toScreen(p.x, p.z);
          ctx.fillStyle = '#2563eb';
          ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI * 2); ctx.fill();
          label(`C${idx + 1}`, s.x + 10, s.y - 10, 11, '#1d4ed8');
        });
      }
      if (S.draft && S.draft.kind === 'poly' && S.draft.pts.length) {
        ctx.strokeStyle = '#9a6f2a'; ctx.lineWidth = 1.5;
        ctx.fillStyle = 'rgba(23,121,110,0.12)';
        ctx.beginPath();
        S.draft.pts.forEach((p, i) => { const s = toScreen(p[0], p[1]); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); });
        if (h) { const last = S.draft.pts[S.draft.pts.length - 1]; const sp = snapPoint(h.world, { x: last[0], z: last[1] }, {}); const s = toScreen(sp.x, sp.z); ctx.lineTo(s.x, s.y); }
        ctx.fill(); ctx.stroke();
        S.draft.pts.forEach(p => { const s = toScreen(p[0], p[1]); ctx.fillStyle = '#9a6f2a'; ctx.fillRect(s.x - 3, s.y - 3, 6, 6); });
      }
      if (h && S.tool === 'room-auto') {
        ctx.fillStyle = 'rgba(23,121,110,0.85)';
        const s = toScreen(h.world.x, h.world.z);
        ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI * 2); ctx.fill();
      }
      if (S.draft && S.draft.kind === 'rect' && h) {
        const p1 = toScreen(Math.min(S.draft.from.x, h.snap.x), Math.min(S.draft.from.z, h.snap.z));
        const p2 = toScreen(Math.max(S.draft.from.x, h.snap.x), Math.max(S.draft.from.z, h.snap.z));
        ctx.fillStyle = 'rgba(23,121,110,0.12)';
        ctx.fillRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
        ctx.strokeStyle = '#9a6f2a'; ctx.lineWidth = 1.5;
        ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
        const w = Math.abs(h.snap.x - S.draft.from.x), d = Math.abs(h.snap.z - S.draft.from.z);
        label(`${w.toFixed(2)} × ${d.toFixed(2)} m · ${(w * d).toFixed(1)} m²`, (p1.x + p2.x) / 2, p1.y - 12, 11, '#9a6f2a');
      }
      // Aperçu ouverture sur le mur survolé
      if (h && ['door', 'window', 'open'].includes(S.tool)) {
        const nw = nearestWall(h.world, 0.5);
        if (nw) {
          const def = OPENINGS[S.tool];
          const L = wallLen(nw.w);
          const at = Math.max(def.w / 2, Math.min(L - def.w / 2, round(nw.pr.at, 0.05)));
          poly(wallQuad(nw.w, at - def.w / 2, at + def.w / 2));
          ctx.fillStyle = 'rgba(23,121,110,0.55)';
          ctx.fill();
          const m = toScreen(nw.pr.x, nw.pr.z);
          label(`${at.toFixed(2)} m depuis le début du mur`, m.x, m.y - 16, 10, '#9a6f2a', 600);
        }
      }
      if (h && S.tool === 'furniture' && S.libItem) {
        const prev = getFurniturePreviewAt(h.world, { free: S.lastShiftKey });
        if (prev) {
          const c = toScreen(prev.x, prev.z);
          if (typeof Furniture2D !== 'undefined' && typeof Furniture2D.drawFurniture2D === 'function') {
            Furniture2D.drawFurniture2D(ctx, prev, c, k, { ghost: true });
          } else {
            ctx.strokeStyle = '#9a6f2a'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.5;
            ctx.strokeRect(c.x - prev.w * k / 2, c.y - prev.d * k / 2, prev.w * k, prev.d * k);
            ctx.setLineDash([]);
          }
          const deg = Math.round(((prev.rotY || 0) * 180 / Math.PI + 360) % 360);
          label(`${prev.name}${prev.snapped ? ' · Aimanté au mur' : ` · ${deg}°`}`, c.x, c.y - Math.max(prev.w, prev.d) * k * 0.5 - 14, 10, '#9a6f2a', 700);
          if (window.EditorLive3D && typeof window.EditorLive3D.updateGhost === 'function') {
            window.EditorLive3D.updateGhost(prev);
          }
        }
      } else if (window.EditorLive3D && typeof window.EditorLive3D.updateGhost === 'function') {
        window.EditorLive3D.updateGhost(null);
      }
      // Outil Mesurer (X)
      if (S.tool === 'measure' && S.measurePts && S.measurePts.a) {
        const a = S.measurePts.a;
        const b = S.measurePts.b || (h ? h.snap : a);
        const sa = toScreen(a.x, a.z), sb = toScreen(b.x, b.z);
        ctx.save();
        ctx.strokeStyle = '#b45309';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(sa.x, sa.y); ctx.lineTo(sb.x, sb.y); ctx.stroke();
        ctx.setLineDash([]);
        [sa, sb].forEach(p => { ctx.fillStyle = '#b45309'; ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.fill(); });
        const dist = Math.hypot(b.x - a.x, b.z - a.z);
        const dx = Math.abs(b.x - a.x), dz = Math.abs(b.z - a.z);
        label(`${dist.toFixed(2).replace('.', ',')} m  (Δx ${dx.toFixed(2)} · Δz ${dz.toFixed(2)})`, (sa.x + sb.x) / 2, (sa.y + sb.y) / 2 - 15, 11, '#9a3412', 700);
        ctx.restore();
      }
      if (h && S.tool !== 'select' && S.tool !== 'furniture') {
        const s = toScreen(h.snap.x, h.snap.z);
        ctx.strokeStyle = '#9a6f2a'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(s.x, s.y, 4, 0, Math.PI * 2); ctx.stroke();
      }
      // Loupe de précision lors du calibrage, du contrôle 2e cote ou du redressement 4 points
      if (h && S.planImg && S.p?.config?.planImage && ['calibrate', 'verify-scale', 'rectify'].includes(S.tool)) {
        drawCalibrationLoupe(h);
      }
      for (const fn of customOverlays) {
        try { fn(ctx, toScreen, S); } catch { /* overlay isolé */ }
      }
    }

    function drawCalibrationLoupe(h) {
      const pi = S.p.config.planImage;
      if (!pi || !pi.originPx || !pi.pxPerMeter || !S.planImg) return;
      const imgX = h.world.x * pi.pxPerMeter + pi.originPx[0];
      const imgY = h.world.z * pi.pxPerMeter + pi.originPx[1];
      const radius = 58;
      const zoom = 3;
      const rect = canvas.getBoundingClientRect();
      let cx = h.screen.x + radius + 24;
      let cy = h.screen.y - radius - 24;
      if (cx + radius + 8 > rect.width) cx = h.screen.x - radius - 24;
      if (cy - radius - 8 < 0) cy = h.screen.y + radius + 24;

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.clip();
      const srcHalf = (radius / zoom) * (pi.pxPerMeter / Math.max(1, S.view.scale));
      ctx.drawImage(
        S.planImg,
        imgX - srcHalf, imgY - srcHalf, srcHalf * 2, srcHalf * 2,
        cx - radius, cy - radius, radius * 2, radius * 2
      );
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - radius, cy); ctx.lineTo(cx + radius, cy);
      ctx.moveTo(cx, cy - radius); ctx.lineTo(cx, cy + radius);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = '#1b2320';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    return { resize, wallQuad, poly, isSel, label, draw, drawWallDimensions, drawAlignmentGuides, syncEmptyState, getFurniturePreviewAt, setReviewOverlay, focusWorldPoint, drawReviewOverlay, drawDraft, drawCalibrationLoupe };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorDraw = EditorDraw;
if (typeof module !== 'undefined') module.exports = EditorDraw;
