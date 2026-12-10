/**
 * PANNEAU PROJET & DOSSIER de l'éditeur : générateur de formulaire générique, cartouche PDF et
 * détection des champs manquants, résumé Projet (onglet Inspecteur sans sélection), panneau Projet
 * complet (onglet Dossier et dialogue d'informations), vérifications d'habitabilité et métriques
 * de la barre d'état.
 *
 * Extrait de js/editor.js. Fabrique sans état propre : editor.js lui passe son état et ses
 * fonctions ; il garde des fonctions relais déclarées (form, projectPanel, projectSummaryPanel…).
 * Comportement couvert par tests/editor-panel.test.cjs.
 */
const EditorPanelProject = (() => {
  /**
   * @param {object} deps  S, $, escapeHtml, slugify, roomArea, allLevelItems, commit, refreshPanel,
   *   draw, fitView, centerProject, setTool, setPanelTab, select, switchLevel,
   *   restoreOriginalPlanImage, autoFurnishRooms, diagnosticHtml, wireDiagnostic, toast,
   *   getCabinetProfile, [PdfIdentity], [Habitability]
   */
  function create(deps) {
    const {
      S, $, escapeHtml, slugify, roomArea, allLevelItems, commit, refreshPanel, draw,
      fitView, centerProject, setTool, setPanelTab, select, switchLevel,
      restoreOriginalPlanImage, autoFurnishRooms, diagnosticHtml, wireDiagnostic, toast,
      getCabinetProfile
    } = deps;

    /** Hauteur propre à l'étage affiché ; vide = celle du projet. */
    function levelHeightField() {
      if (!S.activeLevel) return '';
      const own = LevelHeights.ownHeight(S.p.config, S.activeLevel);
      return `<div class="ed-field"><label>Hauteur sous plafond — Étage ${S.activeLevel} (m)</label><input type="number" data-proj="num-level-height" step="0.05" value="${own ?? ''}" placeholder="${S.p.config.wallHeight}" title="Laisser vide pour reprendre la hauteur du projet"></div>`;
    }
    function wireLevelHeight(container) {
      const input = container.querySelector('[data-proj="num-level-height"]');
      if (!input) return;
      input.onchange = e => {
        const text = String(e.target.value).trim(), v = parseFloat(text);
        if (text && !(v > 2)) { refreshPanel(); return; }
        commit();
        LevelHeights.setLevel(S.p.config, S.activeLevel, text ? v : null);
        refreshPanel();
        draw();
      };
    }

    // Génère un formulaire à partir d'un schéma [{key, label, type, options, step, pdf, rows}]
    function form(title, obj, fields, onChange, extraHtml = '', target = $('ed-props'), prependHtml = '') {
      const el = target || $('ed-props');
      if (!el) return;
      el.innerHTML = (title ? `<h3>${title}</h3>` : '') + prependHtml + fields.map(f => {
        const v = f.get ? f.get(obj) : obj[f.key];
        let input;
        if (f.type === 'select') input = `<select data-key="${f.key}">${Object.entries(f.options).map(([k, l]) => `<option value="${k}" ${String(v ?? '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
        else if (f.type === 'checkbox') input = `<input type="checkbox" data-key="${f.key}" ${v ? 'checked' : ''}>`;
        else if (f.type === 'textarea') input = `<textarea data-key="${f.key}" rows="${f.rows || 3}">${escapeHtml(v ?? '')}</textarea>`;
        else if (f.type === 'readonly') input = `<span>${v}</span>`;
        else input = `<input type="${f.type || 'text'}" data-key="${f.key}" value="${v === undefined || v === null ? '' : String(v).replace(/"/g, '&quot;')}" ${f.step ? `step="${f.step}"` : ''}>`;
        const pdfTag = f.pdf ? '<br><span class="ed-pdf-tag" title="Champ repris dans le cartouche des exports PDF">utilisé dans les PDF</span>' : '';
        return `<div class="ed-field"${f.pdf ? ' data-pdf-field="true"' : ''}><label>${f.label}${pdfTag}</label>${input}</div>`;
      }).join('') + extraHtml;
      el.querySelectorAll('[data-key]').forEach(inp => {
        const f = fields.find(x => x.key === inp.dataset.key);
        if (f && f.pdf && inp.type !== 'checkbox') {
          inp.addEventListener('input', () => {
            const previewMeta = Object.assign({}, S.p.meta, { [f.key]: inp.value });
            updatePdfMissingBanners(previewMeta);
          });
        }
        inp.addEventListener('change', () => {
          let val = inp.type === 'checkbox' ? inp.checked : inp.value;
          if (f.type === 'number') { val = parseFloat(String(val).replace(',', '.')); if (!isFinite(val)) return; }
          commit();
          if (f.set) f.set(obj, val); else obj[f.key] = val;
          if (onChange) onChange();
          refreshPanel();
          draw();
        });
      });
    }

    function pdfMissingInfo(metaOverride) {
      const api = deps.PdfIdentity || (typeof PdfIdentity !== 'undefined' ? PdfIdentity : undefined);
      if (!api || typeof api.missingFields !== 'function') {
        return { missing: [], message: '' };
      }
      return api.missingFields({ meta: metaOverride || S.p.meta }, { cabinet: getCabinetProfile() });
    }

    function pdfMissingBannerHtml(metaOverride) {
      const info = pdfMissingInfo(metaOverride);
      if (!info.missing.length) {
        return '<div class="ed-pdf-missing is-ok" data-pdf-missing role="status">Cartouche PDF complet : tous les champs administratifs sont renseignés.</div>';
      }
      return `<div class="ed-pdf-missing" data-pdf-missing role="status"><strong>Champs vides du cartouche PDF (${info.missing.length}) :</strong> ${escapeHtml(info.missing.join(', '))}.</div>`;
    }

    function updatePdfMissingBanners(metaOverride) {
      const info = pdfMissingInfo(metaOverride);
      document.querySelectorAll('[data-pdf-missing]').forEach(node => {
        node.classList.toggle('is-ok', !info.missing.length);
        if (!info.missing.length) {
          node.textContent = 'Cartouche PDF complet : tous les champs administratifs sont renseignés.';
        } else {
          node.innerHTML = `<strong>Champs vides du cartouche PDF (${info.missing.length}) :</strong> ${escapeHtml(info.missing.join(', '))}.`;
        }
      });
    }

    function syncProjectInfoDialog() {
      const dlg = $('dlg-project-info');
      const body = $('dlg-project-info-body');
      if (dlg && dlg.open && body) projectPanel(body, { inDialog: true });
    }

    function openProjectInfoDialog() {
      const dlg = $('dlg-project-info');
      const body = $('dlg-project-info-body');
      if (!dlg || !body) return;
      projectPanel(body, { inDialog: true });
      if (!dlg.open && typeof dlg.showModal === 'function') dlg.showModal();
    }

    function syncDossierPane() {
      const pane = $('ed-dossier-pane');
      if (pane && S.panelTab === 'dossier' && S.p) projectPanel(pane, { inDialog: false, inDossier: true });
    }

    function projectSummaryPanel() {
      const container = $('ed-props');
      if (!container || !S.p) return;
      const p = S.p;
      const hab = p.rooms.filter(r => r.habitable).reduce((s, r) => s + roomArea(r), 0);
      const nOps = p.walls.reduce((s, w) => s + w.openings.length, 0);
      const pi = p.config.planImage;
      const missing = pdfMissingInfo().missing;
      const warn = !p.walls.some(w => w.openings.some(o => o.type === 'door' && w.type === 'ext')) && p.walls.length
        ? '<p class="ed-note warn">Aucune porte sur un mur extérieur : l\'entrée de la visite sera devinée.</p>' : '';

      container.innerHTML = `<div class="ed-inspector-summary">
      <div class="ed-inspector-head">
        <h3>Projet</h3>
        <button type="button" id="btn-open-dossier-tab" title="Compléter le cartouche PDF et les métadonnées">Cartouche PDF${missing.length ? ` (${missing.length})` : ' ✓'}</button>
      </div>
      <div class="ed-field"><label>Nom du projet</label><input type="text" id="sum-proj-name" value="${escapeHtml(p.meta.name || '')}"></div>
      <div class="ed-stats">
        <div class="ed-stat"><strong>${p.walls.length}</strong><span>murs</span></div>
        <div class="ed-stat"><strong>${nOps}</strong><span>ouvertures</span></div>
        <div class="ed-stat"><strong>${p.rooms.length}</strong><span>pièces</span></div>
        <div class="ed-stat"><strong>${hab.toFixed(1).replace('.', ',')} m²</strong><span>habitables</span></div>
      </div>
      <div class="ed-inspector-actions">
        <button type="button" id="sum-btn-split" class="ed-primary">Aperçu 2D + 3D</button>
        <button type="button" id="sum-btn-autofurnish">Meubler auto</button>
      </div>
      <div class="ed-field"><label>Hauteur sous plafond (m)</label><input type="number" data-proj="num-height" step="0.05" value="${p.config.wallHeight}"></div>
      ${levelHeightField()}
      ${S.planImg ? `<div class="ed-field"><label>Opacité du plan</label><input type="range" data-proj="rng-opacity" min="0" max="1" step="0.05" value="${S.planOpacity}"></div>` : ''}
      <p class="ed-note">${pi && S.planImg ? `Échelle du plan : <strong>${pi.pxPerMeter} px/m</strong>${pi.calibrated ? ' (calibré)' : ' (non calibré)'}${pi.rectified ? ' · redressé' : ''}` : 'Sélectionnez un élément sur le plan ou ouvrez l’onglet Mobilier pour aménager en direct.'}</p>
      ${pi && S.planImg ? `<div class="ed-row"><button type="button" data-proj="btn-rectify">Redresser (4 pts)</button>${pi.calibrated ? '<button type="button" data-proj="btn-verify-scale">Contrôler 2ᵉ cote</button>' : ''}${pi.originalUrl ? '<button type="button" data-proj="btn-restore-plan">Plan d’origine</button>' : ''}</div>` : ''}
      ${warn}
      ${diagnosticHtml('sum-')}
      <div class="ed-row"><button type="button" data-proj="btn-fit">Cadrer la vue</button><button type="button" data-proj="btn-center">Centrer sur l'origine</button></div>
      <section class="ed-checks" aria-labelledby="ed-checks-title"><h4 id="ed-checks-title" data-checks-title>Vérifications</h4><ul id="ed-checks-list" data-checks-list></ul>
        <p class="ed-note">Repères d'habitabilité indicatifs, non réglementaires : ils signalent, ils ne bloquent pas.</p></section>
    </div>`;

      const nameInp = $('sum-proj-name');
      if (nameInp) nameInp.onchange = () => {
        commit();
        p.meta.name = String(nameInp.value).toUpperCase();
        if (!p.meta.slugLocked) p.meta.slug = slugify(p.meta.name);
        refreshPanel();
      };
      const btnDossier = $('btn-open-dossier-tab');
      if (btnDossier) btnDossier.onclick = () => setPanelTab('dossier');
      const btnSplit = $('sum-btn-split');
      if (btnSplit) {
        const curMode = window.EditorLive3D?.getMode?.() || '2d';
        btnSplit.textContent = curMode === 'split' ? 'Revenir en 2D' : 'Aperçu 2D + 3D';
        btnSplit.onclick = () => {
          if (!window.EditorLive3D) return;
          window.EditorLive3D.setMode(window.EditorLive3D.getMode() === 'split' ? '2d' : 'split');
          refreshPanel();
        };
      }
      const btnFurn = $('sum-btn-autofurnish');
      if (btnFurn) btnFurn.onclick = () => void autoFurnishRooms();
      const rngOpacity = container.querySelector('[data-proj="rng-opacity"]');
      if (rngOpacity) rngOpacity.oninput = e => {
        S.planOpacity = parseFloat(e.target.value);
        const quick = $('ed-quick-opacity');
        if (quick) quick.value = String(S.planOpacity);
        draw();
      };
      wireLevelHeight(container);
      const numHeight = container.querySelector('[data-proj="num-height"]');
      if (numHeight) numHeight.onchange = e => { const v = parseFloat(e.target.value); if (v > 2) { commit(); p.config.wallHeight = v; refreshPanel(); draw(); } };
      const btnFit = container.querySelector('[data-proj="btn-fit"]');
      if (btnFit) btnFit.onclick = () => { fitView(); draw(); };
      const btnCenter = container.querySelector('[data-proj="btn-center"]');
      if (btnCenter) btnCenter.onclick = () => { commit(); centerProject(); fitView(); draw(); toast('Projet recentré sur l\'origine'); };
      const btnRectify = container.querySelector('[data-proj="btn-rectify"]');
      if (btnRectify) btnRectify.onclick = () => { setTool('rectify'); toast('Cliquez les 4 coins du cadre/plan (haut-gauche → sens horaire).'); };
      const btnVerifyScale = container.querySelector('[data-proj="btn-verify-scale"]');
      if (btnVerifyScale) btnVerifyScale.onclick = () => { setTool('verify-scale'); toast('Cliquez les 2 extrémités d’une 2ᵉ cote connue (loupe active).'); };
      const btnRestorePlan = container.querySelector('[data-proj="btn-restore-plan"]');
      if (btnRestorePlan) btnRestorePlan.onclick = () => restoreOriginalPlanImage();
      renderChecks(container);
      wireDiagnostic(container);
    }

    function updateStatusMetrics() {
      const metricsEl = $('ed-status-metrics');
      if (!metricsEl) return;
      const rooms = allLevelItems('rooms');
      const walls = allLevelItems('walls');
      let habitable = 0;
      for (const r of rooms) {
        if (r.habitable === false) continue;
        let a = 0;
        if (Array.isArray(r.poly) && r.poly.length >= 3) {
          for (let i = 0; i < r.poly.length; i++) {
            const [x1, z1] = r.poly[i];
            const [x2, z2] = r.poly[(i + 1) % r.poly.length];
            a += x1 * z2 - x2 * z1;
          }
          a = Math.abs(a) / 2;
        } else if (r.bounds) {
          a = Math.max(0, (r.bounds.xMax - r.bounds.xMin) * (r.bounds.zMax - r.bounds.zMin));
        }
        habitable += a;
      }
      const rCount = rooms.length;
      const wCount = walls.length;
      metricsEl.textContent = `${habitable.toFixed(1).replace('.', ',')} m² hab. · ${rCount} pièce${rCount > 1 ? 's' : ''} · ${wCount} mur${wCount > 1 ? 's' : ''}`;
    }

    // Contrôles d'habitabilité (js/habitability.js) : un avertissement cliquable par point à vérifier.
    function renderChecks(container = $('ed-props')) {
      const list = container?.querySelector('[data-checks-list]') || $('ed-checks-list');
      const title = container?.querySelector('[data-checks-title]') || $('ed-checks-title');
      const habApi = deps.Habitability || (typeof Habitability !== 'undefined' ? Habitability : undefined);
      if (!list || !habApi) return;
      const warnings = habApi.check({ config: S.p.config, walls: allLevelItems('walls'), rooms: allLevelItems('rooms') });
      if (title) title.textContent = warnings.length ? `Vérifications (${warnings.length})` : 'Vérifications';
      if (!warnings.length) {
        const ok = document.createElement('li');
        ok.className = 'is-ok';
        ok.textContent = 'Aucun point à signaler sur les repères vérifiés.';
        list.replaceChildren(ok);
        return;
      }
      list.replaceChildren(...warnings.map(warning => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = warning.message;
        if (warning.level !== S.activeLevel) button.textContent += warning.level ? ` (étage ${warning.level})` : ' (rez-de-chaussée)';
        button.disabled = !warning.target;
        button.onclick = () => {
          if (warning.level !== S.activeLevel) switchLevel(warning.level);
          select(warning.target);
        };
        item.append(button);
        return item;
      }));
    }

    function projectPanel(target = $('ed-props'), options = {}) {
      const container = target || $('ed-props');
      const inDialog = Boolean(options.inDialog || container !== $('ed-props'));
      const p = S.p;
      const hab = p.rooms.filter(r => r.habitable).reduce((s, r) => s + roomArea(r), 0);
      const nOps = p.walls.reduce((s, w) => s + w.openings.length, 0);
      const pi = p.config.planImage;
      const sheet = p.meta.sheets?.[S.activeLevel] || {};
      const idPrefix = inDialog ? 'dlg-proj-' : '';
      const extrasNote = S.extras ? `<div class="ed-field"><label>Garder caméras & abords</label><input type="checkbox" id="${idPrefix}chk-extras" data-proj="chk-extras" ${S.keepExtras ? 'checked' : ''}></div>
      <p class="ed-note">Décochez pour régénérer automatiquement le parcours caméra, les vues de rendu, les lampes et le jardin après des modifications importantes.</p>` : '';
      const siteApi = typeof SiteVrd !== 'undefined' ? SiteVrd : null;
      const siteNorm = p.site && siteApi ? siteApi.normalizeSite(p.site) : null;
      const siteSetbacks = siteNorm && siteApi ? siteApi.computeSetbacks(siteNorm, p) : null;
      const siteVrd = siteNorm && siteApi ? siteApi.computeQuantities(siteNorm) : null;
      const siteHtml = siteNorm ? `
      <fieldset class="ed-sheet-fields" data-site-fieldset><legend>Parcelle, clôture &amp; VRD</legend>
        <p class="ed-note">Parcelle <strong>${Math.round(siteSetbacks.plotArea)} m²</strong>${siteSetbacks.ces != null ? ` · CES <strong>${Math.round(siteSetbacks.ces * 100)} %</strong>` : ''}${siteVrd ? ` · VRD env. <strong>${siteVrd.totalCost.toLocaleString('fr-FR')} FCFA</strong>` : ''}</p>
        <div class="ed-row">
          <div class="ed-field"><label>X min (m)</label><input type="number" step="0.5" data-site="xMin" value="${siteNorm.parcel.xMin}"></div>
          <div class="ed-field"><label>X max (m)</label><input type="number" step="0.5" data-site="xMax" value="${siteNorm.parcel.xMax}"></div>
        </div>
        <div class="ed-row">
          <div class="ed-field"><label>Z min (m)</label><input type="number" step="0.5" data-site="zMin" value="${siteNorm.parcel.zMin}"></div>
          <div class="ed-field"><label>Z max (m)</label><input type="number" step="0.5" data-site="zMax" value="${siteNorm.parcel.zMax}"></div>
        </div>
        <div class="ed-row">
          <div class="ed-field"><label><input type="checkbox" data-site="fenceEnabled" ${siteNorm.fence.enabled ? 'checked' : ''}> Clôture</label></div>
          <div class="ed-field"><label>Hauteur clôture (m)</label><input type="number" step="0.1" min="1" max="3.5" data-site="fenceHeight" value="${siteNorm.fence.height}"></div>
        </div>
        <div class="ed-row">
          <div class="ed-field"><label>Portail (côté)</label><select data-site="gateSide">
            <option value="south" ${siteNorm.fence.gateSide === 'south' ? 'selected' : ''}>Sud (avant)</option>
            <option value="north" ${siteNorm.fence.gateSide === 'north' ? 'selected' : ''}>Nord (arrière)</option>
            <option value="west" ${siteNorm.fence.gateSide === 'west' ? 'selected' : ''}>Ouest (gauche)</option>
            <option value="east" ${siteNorm.fence.gateSide === 'east' ? 'selected' : ''}>Est (droite)</option>
          </select></div>
          <div class="ed-field"><label>Largeur portail (m)</label><input type="number" step="0.2" min="0" max="8" data-site="gateWidth" value="${siteNorm.fence.gateWidth}"></div>
        </div>
        <div class="ed-row">
          <div class="ed-field"><label><input type="checkbox" data-site="septicTank" ${siteNorm.sanitation.septicTank ? 'checked' : ''}> Fosse septique</label></div>
          <div class="ed-field"><label><input type="checkbox" data-site="soakaway" ${siteNorm.sanitation.soakaway ? 'checked' : ''}> Puisard</label></div>
        </div>
        <div class="ed-row">
          <div class="ed-field"><label>Fosse X (m)</label><input type="number" step="0.5" data-site="sanX" value="${siteNorm.sanitation.x}"></div>
          <div class="ed-field"><label>Fosse Z (m)</label><input type="number" step="0.5" data-site="sanZ" value="${siteNorm.sanitation.z}"></div>
        </div>
        <div class="ed-row">
          <button type="button" data-site-action="add-paving">+ Zone pavée</button>
          <button type="button" data-site-action="reset">Recadrer</button>
          <button type="button" data-site-action="remove">Désactiver</button>
        </div>
        ${siteNorm.paving.length ? `<ul class="ed-note" style="margin:6px 0 0;padding-left:16px;">${siteNorm.paving.map((pv, idx) => `<li>${escapeHtml(pv.name)} (${((pv.xMax - pv.xMin) * (pv.zMax - pv.zMin)).toFixed(1)} m²) <button type="button" data-site-del-paving="${idx}" style="margin-left:4px;">×</button></li>`).join('')}</ul>` : ''}
      </fieldset>` : `
      <fieldset class="ed-sheet-fields" data-site-fieldset><legend>Parcelle, clôture &amp; VRD</legend>
        <p class="ed-note">Ajoutez les limites de parcelle, le mur de clôture, le portail, les pavés et la fosse septique pour le plan de masse 3D et le métré VRD FCFA.</p>
        <button type="button" data-site-action="enable">Activer la parcelle &amp; VRD</button>
      </fieldset>`;
      const warn = !p.walls.some(w => w.openings.some(o => o.type === 'door' && w.type === 'ext')) && p.walls.length
        ? '<p class="ed-note warn">Aucune porte sur un mur extérieur : l\'entrée de la visite sera devinée.</p>' : '';
      form(inDialog ? '' : 'Projet', p.meta, [
        { key: 'name', label: 'Nom du projet', pdf: true, set: (o, v) => { o.name = String(v).toUpperCase(); if (!o.slugLocked) o.slug = slugify(v); } },
        { key: 'slug', label: 'Dossier', set: (o, v) => { o.slug = slugify(v); o.slugLocked = true; } },
        { key: 'subtitle', label: 'Sous-titre', pdf: true },
        { key: 'description', label: 'Description', type: 'textarea', rows: 3, set: (o, v) => { o.description = String(v).slice(0, 2000); } },
        { key: 'client', label: 'Client / maître d’ouvrage', pdf: true },
        { key: 'clientVisible', label: 'Afficher le client sur les couvertures partagées', type: 'checkbox' },
        { key: 'budgetShared', label: 'Partager l’enveloppe budgétaire avec le client invité', type: 'checkbox' },
        { key: 'reference', label: 'Référence projet', set: (o, v) => { o.reference = String(v).slice(0, 80); } },
        // Cartouche du cahier de plans.
        { key: 'architect', label: 'Architecte responsable', pdf: true, set: (o, v) => { o.architect = String(v).slice(0, 120); } },
        { key: 'location', label: 'Lieu', pdf: true, set: (o, v) => { o.location = String(v).slice(0, 80); } },
        { key: 'phase', label: 'Phase', pdf: true, type: 'select', options: { '': '—', ESQ: 'Esquisse', APS: 'Avant-projet sommaire', APD: 'Avant-projet définitif', PC: 'Permis de construire', DCE: 'Dossier de consultation', EXE: 'Exécution' } },
        { key: 'revision', label: 'Indice du dossier', pdf: true, set: (o, v) => { o.revision = String(v).toUpperCase().slice(0, 4); } },
        { key: 'issueDate', label: 'Date d’édition', pdf: true, type: 'date' },
        { key: 'status', label: 'Statut du dossier', set: (o, v) => { o.status = String(v).slice(0, 80); } },
        // Accueil et signature : parti architectural et contact de l'agence.
        { key: 'concept', label: 'Parti architectural', type: 'textarea', rows: 2, set: (o, v) => { o.concept = String(v).slice(0, 600); } },
        { key: 'contact', label: 'Contact agence', set: (o, v) => { o.contact = String(v).slice(0, 120); } }
      ], null, `
      <fieldset class="ed-sheet-fields"><legend>Métadonnées manuelles — feuille ${S.activeLevel + 1}</legend>
        <div class="ed-field"><label for="${idPrefix}sheet-title">Titre du plan</label><input id="${idPrefix}sheet-title" data-sheet="title" maxlength="160" value="${escapeHtml(sheet.title)}"></div>
        <div class="ed-field"><label for="${idPrefix}sheet-number">Numéro de feuille</label><input id="${idPrefix}sheet-number" data-sheet="number" maxlength="80" value="${escapeHtml(sheet.number)}"></div>
        <div class="ed-field"><label for="${idPrefix}sheet-level">Niveau indiqué</label><input id="${idPrefix}sheet-level" data-sheet="level" maxlength="80" value="${escapeHtml(sheet.level)}"></div>
        <div class="ed-field"><label for="${idPrefix}sheet-revision">Révision</label><input id="${idPrefix}sheet-revision" data-sheet="revision" maxlength="80" value="${escapeHtml(sheet.revision)}"></div>
        <div class="ed-field"><label for="${idPrefix}sheet-date">Date</label><input id="${idPrefix}sheet-date" data-sheet="date" type="date" value="${escapeHtml(sheet.date)}"></div>
        <div class="ed-field"><label for="${idPrefix}sheet-status">Statut</label><input id="${idPrefix}sheet-status" data-sheet="status" maxlength="80" value="${escapeHtml(sheet.status)}"></div>
        <div class="ed-field"><label for="${idPrefix}sheet-scale">Échelle connue (saisie manuelle)</label><input id="${idPrefix}sheet-scale" data-sheet="scale" maxlength="80" placeholder="Ex. 1:100" value="${escapeHtml(sheet.scale)}"></div>
        <p class="ed-note">Aucune échelle n’est déduite du nom du fichier. Les champs laissés vides restent absents du cartouche.</p>
      </fieldset>
      <div class="ed-field"><label>Opacité du plan</label><input type="range" id="${idPrefix}rng-opacity" data-proj="rng-opacity" min="0" max="1" step="0.05" value="${S.planOpacity}"></div>
      <div class="ed-field"><label>Hauteur sous plafond</label><input type="number" id="${idPrefix}num-height" data-proj="num-height" step="0.05" value="${p.config.wallHeight}"></div>
      ${levelHeightField()}
      ${extrasNote}
      ${siteHtml}
      <p class="ed-note">${pi && S.planImg ? `Échelle du plan : <strong>${pi.pxPerMeter} px/m</strong>${pi.calibrated ? ' (calibré)' : ' (non calibré)'}${pi.rectified ? ' · redressé' : ''}` : 'Commencez par importer l\'image du plan, puis calibrez l\'échelle (K).'}</p>
      ${pi && pi.controlCheck ? `<p class="ed-note ${pi.controlCheck.alert ? 'warn' : ''}">${escapeHtml(pi.controlCheck.message)}</p>` : ''}
      ${pi && S.planImg ? `<div class="ed-row"><button type="button" data-proj="btn-rectify">Redresser perspective (4 pts)</button>${pi.calibrated ? '<button type="button" data-proj="btn-verify-scale">Contrôler sur 2ᵉ cote</button>' : ''}${pi.originalUrl ? '<button type="button" data-proj="btn-restore-plan">Plan d’origine</button>' : ''}</div>` : ''}
      ${warn}
      ${diagnosticHtml(idPrefix)}
      <div class="ed-stats">
        <div class="ed-stat"><strong>${p.walls.length}</strong><span>murs</span></div>
        <div class="ed-stat"><strong>${nOps}</strong><span>ouvertures</span></div>
        <div class="ed-stat"><strong>${p.rooms.length}</strong><span>pièces</span></div>
        <div class="ed-stat"><strong>${hab.toFixed(1).replace('.', ',')} m²</strong><span>habitables</span></div>
      </div>
      <div class="ed-row"><button id="${idPrefix}btn-fit" data-proj="btn-fit" type="button">Cadrer la vue</button><button id="${idPrefix}btn-center" data-proj="btn-center" type="button">Centrer sur l'origine</button></div>
      <section class="ed-checks" aria-labelledby="${idPrefix}ed-checks-title"><h4 id="${idPrefix}ed-checks-title" data-checks-title>Vérifications</h4><ul id="${idPrefix}ed-checks-list" data-checks-list></ul>
        <p class="ed-note">Repères d'habitabilité indicatifs, non réglementaires : ils signalent, ils ne bloquent pas.</p></section>`, container, pdfMissingBannerHtml());
      ['title', 'number', 'level', 'revision', 'date', 'status', 'scale'].forEach(key => {
        const input = container.querySelector(`[data-sheet="${key}"]`);
        if (!input) return;
        input.onchange = () => {
          commit();
          const sheets = p.meta.sheets || (p.meta.sheets = []);
          const current = Object.assign({}, sheets[S.activeLevel] || {});
          if (input.value.trim()) current[key] = input.value.trim(); else delete current[key];
          sheets[S.activeLevel] = current;
          if (!Object.keys(current).length && sheets.every(value => !value || !Object.keys(value).length)) delete p.meta.sheets;
          refreshPanel();
        };
      });
      renderChecks(container);
      const rngOpacity = container.querySelector('[data-proj="rng-opacity"]');
      if (rngOpacity) rngOpacity.oninput = e => {
        S.planOpacity = parseFloat(e.target.value);
        const quick = $('ed-quick-opacity');
        if (quick) quick.value = String(S.planOpacity);
        draw();
      };
      wireLevelHeight(container);
      const numHeight = container.querySelector('[data-proj="num-height"]');
      if (numHeight) numHeight.onchange = e => { const v = parseFloat(e.target.value); if (v > 2) { commit(); p.config.wallHeight = v; refreshPanel(); } };
      const chk = container.querySelector('[data-proj="chk-extras"]');
      if (chk) chk.onchange = e => { S.keepExtras = e.target.checked; };
      if (siteApi) {
        const updateSite = mutator => {
          commit();
          if (!p.site) p.site = siteApi.suggestSite({ walls: allLevelItems('walls'), rooms: allLevelItems('rooms') });
          mutator(p.site);
          p.site = siteApi.normalizeSite(p.site) || p.site;
          refreshPanel();
          draw();
        };
        container.querySelector('[data-site-action="enable"]')?.addEventListener('click', () => {
          commit();
          p.site = siteApi.suggestSite({ walls: allLevelItems('walls'), rooms: allLevelItems('rooms') });
          refreshPanel(); fitView(); draw();
        });
        container.querySelector('[data-site-action="reset"]')?.addEventListener('click', () => {
          commit();
          p.site = siteApi.suggestSite({ walls: allLevelItems('walls'), rooms: allLevelItems('rooms') });
          refreshPanel(); fitView(); draw();
        });
        container.querySelector('[data-site-action="remove"]')?.addEventListener('click', () => {
          commit(); delete p.site; refreshPanel(); draw();
        });
        container.querySelector('[data-site-action="add-paving"]')?.addEventListener('click', () => updateSite(st => {
          st.paving = st.paving || [];
          st.paving.push({ name: `Terrasse / allée ${st.paving.length + 1}`, xMin: st.parcel.xMin + 1, xMax: st.parcel.xMin + 5, zMin: st.parcel.zMax - 4, zMax: st.parcel.zMax - 0.2 });
        }));
        container.querySelectorAll('[data-site-del-paving]').forEach(btn => btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.siteDelPaving);
          updateSite(st => { if (Array.isArray(st.paving)) st.paving.splice(idx, 1); });
        }));
        const bindSiteInput = (attr, fn) => {
          const el = container.querySelector(`[data-site="${attr}"]`);
          if (el) el.onchange = () => updateSite(st => fn(st, el));
        };
        bindSiteInput('xMin', (st, el) => { const v = parseFloat(el.value); if (Number.isFinite(v) && v < st.parcel.xMax - 2) st.parcel.xMin = v; });
        bindSiteInput('xMax', (st, el) => { const v = parseFloat(el.value); if (Number.isFinite(v) && v > st.parcel.xMin + 2) st.parcel.xMax = v; });
        bindSiteInput('zMin', (st, el) => { const v = parseFloat(el.value); if (Number.isFinite(v) && v < st.parcel.zMax - 2) st.parcel.zMin = v; });
        bindSiteInput('zMax', (st, el) => { const v = parseFloat(el.value); if (Number.isFinite(v) && v > st.parcel.zMin + 2) st.parcel.zMax = v; });
        bindSiteInput('fenceEnabled', (st, el) => { st.fence.enabled = el.checked; });
        bindSiteInput('fenceHeight', (st, el) => { const v = parseFloat(el.value); if (Number.isFinite(v)) st.fence.height = v; });
        bindSiteInput('gateSide', (st, el) => { st.fence.gateSide = el.value; });
        bindSiteInput('gateWidth', (st, el) => { const v = parseFloat(el.value); if (Number.isFinite(v)) st.fence.gateWidth = v; });
        bindSiteInput('septicTank', (st, el) => { st.sanitation.septicTank = el.checked; });
        bindSiteInput('soakaway', (st, el) => { st.sanitation.soakaway = el.checked; });
        bindSiteInput('sanX', (st, el) => { const v = parseFloat(el.value); if (Number.isFinite(v)) st.sanitation.x = v; });
        bindSiteInput('sanZ', (st, el) => { const v = parseFloat(el.value); if (Number.isFinite(v)) st.sanitation.z = v; });
      }
      const btnFit = container.querySelector('[data-proj="btn-fit"]');
      if (btnFit) btnFit.onclick = () => { fitView(); draw(); };
      const btnCenter = container.querySelector('[data-proj="btn-center"]');
      if (btnCenter) btnCenter.onclick = () => { commit(); centerProject(); fitView(); draw(); toast('Projet recentré sur l\'origine'); };
      const btnRectify = container.querySelector('[data-proj="btn-rectify"]');
      if (btnRectify) btnRectify.onclick = () => { if (inDialog) $('dlg-project-info')?.close(); setTool('rectify'); toast('Cliquez les 4 coins du cadre/plan (haut-gauche → sens horaire).'); };
      const btnVerifyScale = container.querySelector('[data-proj="btn-verify-scale"]');
      if (btnVerifyScale) btnVerifyScale.onclick = () => { if (inDialog) $('dlg-project-info')?.close(); setTool('verify-scale'); toast('Cliquez les 2 extrémités d’une 2ᵉ cote connue (loupe active).'); };
      const btnRestorePlan = container.querySelector('[data-proj="btn-restore-plan"]');
      if (btnRestorePlan) btnRestorePlan.onclick = () => restoreOriginalPlanImage();
      wireDiagnostic(container);
    }

    return {
      form,
      pdfMissingInfo,
      pdfMissingBannerHtml,
      updatePdfMissingBanners,
      syncProjectInfoDialog,
      openProjectInfoDialog,
      syncDossierPane,
      projectSummaryPanel,
      updateStatusMetrics,
      renderChecks,
      projectPanel
    };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorPanelProject = EditorPanelProject;
if (typeof module !== 'undefined') module.exports = EditorPanelProject;
