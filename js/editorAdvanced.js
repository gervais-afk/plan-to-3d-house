/**
 * EDITOR ADVANCED — Intégration des modules stratégiques dans l'éditeur
 * 
 * Connecte les modules (vectorization, structuralAnalysis, bimExport,
 * bioclimaticAnalysis, codeCompliance, variantGenerator, architectCopilot,
 * versionComparison) à l'interface de l'éditeur.
 */
(function() {
  'use strict';

  // =====================================================================
  // UTILITAIRES
  // =====================================================================

  function getProject() {
    // Projet complet tel que l'éditeur l'enregistre (tous niveaux).
    if (typeof window !== 'undefined' && window.EditorAPI?.toProjectJson) {
      const project = window.EditorAPI.toProjectJson();
      return { ...project, name: project.name || project.meta?.name || 'Projet' };
    }
    if (typeof window !== 'undefined' && window.EDITOR_STATE) {
      return window.EDITOR_STATE;
    }
    // Fallback : construire un projet minimal depuis les données disponibles
    return {
      name: document.getElementById('ed-project-name')?.textContent || 'Projet sans nom',
      rooms: (typeof getAllRooms === 'function') ? getAllRooms() : [],
      walls: (typeof getAllWalls === 'function') ? getAllWalls() : [],
      levels: (typeof window !== 'undefined' && window.LEVELS) ? window.LEVELS : []
    };
  }

  function showToast(message, duration = 3000) {
    const toast = document.getElementById('ed-toast');
    if (toast) {
      toast.textContent = message;
      toast.classList.add('show');
      setTimeout(() => toast.classList.remove('show'), duration);
    }
  }

  function formatResult(containerId, data) {
    const container = document.getElementById(containerId);
    if (!container) return;
    
    if (typeof data === 'string') {
      container.innerHTML = data;
    } else if (data && data.html) {
      container.innerHTML = data.html;
    } else {
      container.innerHTML = '<pre>' + JSON.stringify(data, null, 2) + '</pre>';
    }
    container.style.display = 'block';
  }

  // =====================================================================
  // DIALOGUE OUTILS AVANCÉS
  // =====================================================================

  const dlgAdvanced = document.getElementById('dlg-advanced');
  const btnAdvanced = document.getElementById('btn-advanced');
  const advClose = document.getElementById('adv-close');

  if (btnAdvanced && dlgAdvanced) {
    btnAdvanced.addEventListener('click', () => {
      dlgAdvanced.showModal();
    });
  }

  if (advClose && dlgAdvanced) {
    advClose.addEventListener('click', () => {
      dlgAdvanced.close();
    });
  }

  // =====================================================================
  // VECTORIZATION
  // =====================================================================

  const btnImportDXF = document.getElementById('btn-import-dxf');
  const fileDXF = document.getElementById('file-dxf');
  const btnRunVectorize = document.getElementById('btn-run-vectorize');
  const btnExportDXF = document.getElementById('btn-export-dxf');
  const btnExportSVG = document.getElementById('btn-export-svg');

  let lastVectors = null;

  function escapeText(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function applyDxfImport(text, filename) {
    if (typeof DxfImport === 'undefined') {
      showToast('Module DxfImport non chargé');
      return;
    }
    const E = window.EditorAPI;
    if (!E || !E.S || !E.S.p) {
      showToast('Éditeur non initialisé');
      return;
    }
    try {
      const level = Number(E.S.activeLevel) || 0;
      const parsed = DxfImport.parseDXF(text, { level });
      if (!parsed.walls.length) {
        throw new Error('Aucun mur exploitable n’a été détecté dans ce fichier DXF.');
      }
      if (E.S.p.walls.length > 0) {
        const ok = window.ConfirmDialog
          ? await window.ConfirmDialog.ask({
            eyebrow: 'IMPORT CAO · DXF',
            title: 'Remplacer le tracé du niveau courant ?',
            message: `Ce niveau contient déjà ${E.S.p.walls.length} mur(s). Il sera remplacé par les ${parsed.stats.wallsCreated} mur(s) du fichier « ${filename} ».`,
            detail: 'Ctrl+Z reste disponible immédiatement après l’import pour revenir en arrière.',
            confirmLabel: 'Remplacer le niveau',
            cancelLabel: 'Annuler',
            tone: 'danger'
          })
          : false;
        if (!ok) return;
      }

      const importedRooms = parsed.rooms.map(r => ({
        id: r.id,
        name: r.name,
        level,
        bounds: Object.assign({}, r.bounds),
        ...(Array.isArray(r.poly) && r.poly.length >= 3 ? { poly: r.poly.map(q => [q[0], q[1]]) } : {}),
        floorType: r.habitable ? 'parquet' : 'stone',
        habitable: r.habitable !== false,
        desc: ''
      }));

      E.S.p.walls.splice(0, E.S.p.walls.length, ...parsed.walls);
      E.S.p.rooms.splice(0, E.S.p.rooms.length, ...importedRooms);
      if (E.S.levelData && E.S.levelData[level]) {
        E.S.levelData[level].walls = E.S.p.walls;
        E.S.levelData[level].rooms = E.S.p.rooms;
      }
      if (!E.S.p.meta.name || E.S.p.meta.name === 'Nouveau projet') {
        E.S.p.meta.name = filename.replace(/\.dxf$/i, '').slice(0, 60) || 'Plan DXF importé';
      }
      E.commit();
      E.refreshPanel();
      E.fitView();
      E.draw();

      const summary = `${parsed.stats.wallsCreated} murs, ${parsed.stats.openingsSnapped} ouvertures, ${parsed.stats.roomsDetected} pièces (${parsed.stats.widthM} × ${parsed.stats.depthM} m, unité : ${parsed.unit})`;
      E.toast(`DXF importé : ${summary}`);

      const warnHtml = parsed.warnings.length
        ? `<div style="margin-top:6px;font-size:12px;">${parsed.warnings.map(w => `• ${escapeText(w)}`).join('<br>')}</div>`
        : '';
      formatResult('vec-result', {
        html: `<div class="ed-advanced-success">
          <strong>Import DXF réussi : ${escapeText(filename)}</strong><br>
          <strong>${parsed.stats.wallsCreated}</strong> murs (${parsed.stats.collapsedDoubleWalls} doubles traits fusionnés),
          <strong>${parsed.stats.openingsSnapped}</strong> ouvertures,
          <strong>${parsed.stats.roomsDetected}</strong> pièces —
          emprise <strong>${parsed.stats.widthM} × ${parsed.stats.depthM} m</strong> (unité : ${escapeText(parsed.unit)})
          ${warnHtml}
        </div>`
      });
    } catch (e) {
      showToast('Import DXF : ' + e.message, 4500);
      formatResult('vec-result', {
        html: `<div class="ed-advanced-error">Import DXF impossible : ${escapeText(e.message)}</div>`
      });
    }
  }

  if (btnImportDXF && fileDXF) {
    btnImportDXF.addEventListener('click', () => fileDXF.click());
  }

  if (fileDXF) {
    fileDXF.addEventListener('change', async () => {
      const file = fileDXF.files && fileDXF.files[0];
      fileDXF.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        await applyDxfImport(text, file.name || 'plan.dxf');
      } catch (e) {
        showToast('Lecture du fichier DXF impossible : ' + e.message, 4500);
      }
    });
  }

  if (btnRunVectorize) {
    btnRunVectorize.addEventListener('click', () => {
      if (typeof Vectorization === 'undefined') {
        showToast('Module Vectorization non chargé');
        return;
      }

      const project = getProject();
      const sketchData = {
        walls: project.walls || [],
        openings: (project.rooms || []).flatMap(r => r.openings || []),
        strokes: []
      };

      try {
        const result = Vectorization.vectorize(sketchData, { tolerance: 5, simplify: true });
        lastVectors = result.vectors;
        
        formatResult('vec-result', {
          html: `<div class="ed-advanced-success">
            Vectorisation réussie :<br>
            <strong>${result.stats.wallCount}</strong> murs,
            <strong>${result.stats.openingCount}</strong> ouvertures,
            longueur totale : <strong>${result.stats.totalLength.toFixed(2)} m</strong>
          </div>`
        });

        if (btnExportDXF) btnExportDXF.disabled = false;
        if (btnExportSVG) btnExportSVG.disabled = false;
      } catch (e) {
        formatResult('vec-result', { html: `<div class="ed-advanced-error">Erreur : ${escapeText(e.message)}</div>` });
      }
    });
  }

  if (btnExportDXF) {
    btnExportDXF.addEventListener('click', () => {
      if (!lastVectors) { showToast('Vectorisez d\'abord le plan'); return; }
      
      try {
        const dxf = Vectorization.exportToDXF(lastVectors, { unit: 'm' });
        downloadFile(dxf, 'plan.dxf', 'application/dxf');
        showToast('DXF exporté !');
      } catch (e) {
        showToast('Erreur export DXF : ' + e.message);
      }
    });
  }

  if (btnExportSVG) {
    btnExportSVG.addEventListener('click', () => {
      if (!lastVectors) { showToast('Vectorisez d\'abord le plan'); return; }
      
      try {
        const svg = Vectorization.exportToSVG(lastVectors, { width: 1200, height: 800 });
        downloadFile(svg, 'plan.svg', 'image/svg+xml');
        showToast('SVG exporté !');
      } catch (e) {
        showToast('Erreur export SVG : ' + e.message);
      }
    });
  }

  // =====================================================================
  // ANALYSE STRUCTURELLE
  // =====================================================================

  const btnRunStructural = document.getElementById('btn-run-structural');

  if (btnRunStructural) {
    btnRunStructural.addEventListener('click', () => {
      if (typeof StructuralAnalysis === 'undefined') {
        showToast('Module StructuralAnalysis non chargé');
        return;
      }

      const project = getProject();
      try {
        const result = StructuralAnalysis.analyzeStructure(project);
        
        let html = '<div class="ed-advanced-success">';
        html += '<strong>Analyse structurelle terminée</strong><br><br>';
        html += `<strong>Murs porteurs :</strong> ${result.structure.loadBearingWalls.length}<br>`;
        html += `<strong>Chemin de charge :</strong> ${result.analysis.loadPaths?.length || 0} chemins<br>`;
        
        if (result.analysis.adequacy?.isValid) {
          html += '<br><strong>Statut :</strong> Structure adéquate';
        } else {
          html += '<br><strong>Points de vigilance détectés :</strong><br>';
          (result.analysis.adequacy?.errors || []).forEach(e => {
            html += `• ${e}<br>`;
          });
        }
        
        if (result.recommendations && result.recommendations.length > 0) {
          html += '<br><strong>Recommandations :</strong><br>';
          result.recommendations.forEach(r => {
            html += `• ${r}<br>`;
          });
        }
        
        html += '</div>';
        formatResult('struct-result', { html });
      } catch (e) {
        formatResult('struct-result', { html: `<div class="ed-advanced-error">Erreur : ${e.message}</div>` });
      }
    });
  }

  // =====================================================================
  // ANALYSE BIOCLIMATIQUE
  // =====================================================================

  const escapeHtml = value => String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  const btnRunBioclimatic = document.getElementById('btn-run-bioclimatic');

  if (btnRunBioclimatic) {
    btnRunBioclimatic.addEventListener('click', () => {
      if (typeof BioclimaticAnalysis === 'undefined') {
        showToast('Module BioclimaticAnalysis non chargé');
        return;
      }

      const project = getProject();
      try {
        const result = BioclimaticAnalysis.analyzeBioclimatic(project);
        const trop = result.tropical;

        let html = '<div class="ed-advanced-success">';
        html += `<strong>Analyse bioclimatique — ${escapeHtml(result.city || 'Cameroun')}</strong><br>`;
        html += `Zone : ${escapeHtml(result.climateZone || '')}<br>`;
        html += `<strong>Note globale :</strong> ${result.globalScore}/100${trop?.grade ? ` (${escapeHtml(trop.grade)})` : ''}<br>`;

        if (trop?.metrics) {
          html += `<strong>Ventilation traversante :</strong> ${trop.metrics.crossVentPct}% des pièces · `;
          html += `<strong>Débord toiture :</strong> ${trop.metrics.overhangM.toFixed(2)} m · `;
          html += `<strong>HSP :</strong> ${trop.metrics.wallHeightM.toFixed(2)} m<br>`;
        } else if (result.ventilation) {
          html += `<strong>Ventilation traversante :</strong> ${result.ventilation.crossVentilationRatio}%<br>`;
        }

        if (trop?.facades?.length) {
          html += '<br><strong>Exposition par façade :</strong><br>';
          trop.facades.forEach(f => {
            html += `${escapeHtml(f.orientation)} : ${f.glazingRatioPct}% vitré (${f.openingsCount} ouv.) — risque ${escapeHtml(f.exposureRisk)}<br>`;
          });
        }

        if (result.inertia) {
          html += `<br><strong>Inertie thermique :</strong> ${escapeHtml(result.inertia.inertiaClass)} (${result.inertia.massPerArea} kg/m²)<br>`;
        }

        if (Array.isArray(result.recommendations) && result.recommendations.length > 0) {
          html += '<br><strong>Recommandations :</strong><br>';
          result.recommendations.forEach(r => {
            html += `- ${escapeHtml(r)}<br>`;
          });
        }

        html += '</div>';
        formatResult('bioclim-result', { html });
      } catch (e) {
        formatResult('bioclim-result', { html: `<div class="ed-advanced-error">Erreur : ${escapeHtml(e.message)}</div>` });
      }
    });
  }

  // =====================================================================
  // IMPORT / EXPORT BIM
  // =====================================================================

  const btnImportIFC = document.getElementById('btn-import-ifc');
  const fileIFC = document.getElementById('file-ifc');
  const btnExportIFC = document.getElementById('btn-export-ifc');
  const btnExportGbXML = document.getElementById('btn-export-gbxml');

  async function applyIfcImport(text, filename) {
    if (typeof IfcImport === 'undefined') {
      showToast('Module IfcImport non chargé');
      return;
    }
    const E = window.EditorAPI;
    if (!E || !E.S || !E.S.p) {
      showToast('Éditeur non initialisé');
      return;
    }
    try {
      const parsed = IfcImport.parseIFC(text, { filename });
      if (!parsed.walls.length) {
        throw new Error('Aucun mur exploitable n’a été détecté dans ce fichier IFC.');
      }
      const existingWalls = typeof E.allLevelItems === 'function' ? E.allLevelItems('walls').length : E.S.p.walls.length;
      if (existingWalls > 0) {
        const ok = window.ConfirmDialog
          ? await window.ConfirmDialog.ask({
            eyebrow: 'IMPORT BIM · IFC',
            title: 'Remplacer le projet ouvert par la maquette IFC ?',
            message: `Le projet ouvert contient ${existingWalls} mur(s). Il sera remplacé par les ${parsed.stats.wallsCreated} mur(s) sur ${parsed.stats.levelsCount} niveau(x) de « ${filename} ».`,
            detail: 'Les étages, ouvertures, pièces, poteaux et escaliers détectés seront chargés.',
            confirmLabel: 'Importer l’IFC',
            cancelLabel: 'Annuler',
            tone: 'danger'
          })
          : false;
        if (!ok) return;
      }

      const incoming = {
        meta: {
          name: parsed.meta.name || filename.replace(/\.ifc$/i, '').slice(0, 60) || 'Maquette IFC',
          subtitle: `Maquette ${parsed.schema} importée (${parsed.stats.levelsCount} niveau(x))`
        },
        config: parsed.config,
        levels: parsed.levels,
        walls: parsed.walls,
        rooms: parsed.rooms,
        columns: parsed.columns,
        canopies: [],
        stairwells: parsed.stairwells,
        furniture: []
      };
      E.loadProject(incoming, { keepExtras: false });
      E.S.dirty = true;
      E.fitView();
      E.draw();

      const summary = `${parsed.stats.wallsCreated} murs, ${parsed.stats.openingsImported} ouvertures, ${parsed.stats.roomsCreated} pièces, ${parsed.stats.levelsCount} niveau(x) (${parsed.stats.widthM} × ${parsed.stats.depthM} m, ${parsed.schema})`;
      E.toast(`IFC importé : ${summary}`);
      const warnHtml = parsed.warnings.length
        ? `<div style="margin-top:6px;font-size:12px;">${parsed.warnings.map(w => `• ${escapeText(w)}`).join('<br>')}</div>`
        : '';
      formatResult('bim-result', {
        html: `<div class="ed-advanced-success">
          <strong>Import IFC réussi : ${escapeText(filename)}</strong><br>
          <strong>${parsed.stats.wallsCreated}</strong> murs,
          <strong>${parsed.stats.openingsImported}</strong> ouvertures,
          <strong>${parsed.stats.roomsCreated}</strong> pièces,
          <strong>${parsed.stats.columnsCreated}</strong> poteaux,
          <strong>${parsed.stats.stairwellsCreated}</strong> escalier(s)/trémie(s) —
          emprise <strong>${parsed.stats.widthM} × ${parsed.stats.depthM} m</strong> (${escapeText(parsed.schema)}, unité : ${escapeText(parsed.unit)})
          ${warnHtml}
        </div>`
      });
    } catch (e) {
      showToast('Import IFC : ' + e.message, 4500);
      formatResult('bim-result', {
        html: `<div class="ed-advanced-error">Import IFC impossible : ${escapeText(e.message)}</div>`
      });
    }
  }

  if (btnImportIFC && fileIFC) {
    btnImportIFC.addEventListener('click', () => fileIFC.click());
  }
  if (fileIFC) {
    fileIFC.addEventListener('change', async () => {
      const file = fileIFC.files && fileIFC.files[0];
      fileIFC.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        await applyIfcImport(text, file.name || 'maquette.ifc');
      } catch (e) {
        showToast('Lecture du fichier IFC impossible : ' + e.message, 4500);
      }
    });
  }

  if (btnExportIFC) {
    btnExportIFC.addEventListener('click', () => {
      if (typeof BIMExport === 'undefined') {
        showToast('Module BIMExport non chargé');
        return;
      }

      const project = getProject();
      try {
        const ifc = BIMExport.exportToIFC(project, {
          projectName: project.name || 'Projet',
          siteName: 'Site',
          buildingName: 'Bâtiment'
        });

        downloadFile(ifc, `${project.name || 'projet'}.ifc`, 'application/step');

        formatResult('bim-result', {
          html: `<div class="ed-advanced-success">Fichier IFC exporté (${(ifc.length / 1024).toFixed(1)} Ko)</div>`
        });
      } catch (e) {
        formatResult('bim-result', { html: `<div class="ed-advanced-error">Erreur : ${escapeHtml(e.message)}</div>` });
      }
    });
  }

  if (btnExportGbXML) {
    btnExportGbXML.addEventListener('click', () => {
      if (typeof BIMExport === 'undefined') {
        showToast('Module BIMExport non chargé');
        return;
      }

      const project = getProject();
      try {
        const gbxml = BIMExport.exportToGbXML(project);

        downloadFile(gbxml, `${project.name || 'projet'}.gbxml`, 'application/xml');

        formatResult('bim-result', {
          html: `<div class="ed-advanced-success">Fichier gbXML exporté (${(gbxml.length / 1024).toFixed(1)} Ko)</div>`
        });
      } catch (e) {
        formatResult('bim-result', { html: `<div class="ed-advanced-error">Erreur : ${escapeHtml(e.message)}</div>` });
      }
    });
  }

  // =====================================================================
  // VÉRIFICATION RÉGLEMENTAIRE (PERMIS CAMEROUN, HABITABILITÉ & PMR)
  // =====================================================================

  const btnRunCompliance = document.getElementById('btn-run-compliance');

  if (btnRunCompliance) {
    btnRunCompliance.addEventListener('click', () => {
      if (typeof CodeCompliance === 'undefined') {
        showToast('Module CodeCompliance non chargé');
        return;
      }

      const project = getProject();
      try {
        const report = CodeCompliance.generateComplianceReport(project, {
          checkCameroon: true,
          checkRE2020: false,
          checkPMR: true
        });
        const cm = report.checks.cameroon;
        const violations = report.summary?.violations || [];
        const warnings = report.summary?.warnings || [];

        let html = '<div class="ed-advanced-success">';
        html += `<strong>Pré-audit réglementaire — ${escapeHtml(cm?.standard || 'Cameroun')}</strong><br>`;
        if (cm?.metrics) {
          html += `Niveaux : R+${Math.max(0, cm.metrics.levelsCount - 1)} · Surface totale : ${cm.metrics.totalAreaM2} m² · HSP : ${cm.metrics.ceilingHeightM} m<br><br>`;
        }

        if (violations.length > 0) {
          html += `<strong>Points bloquants (${violations.length}) :</strong><br>`;
          violations.forEach(v => { html += `- ${escapeHtml(v.message || v)}<br>`; });
          html += '<br>';
        }

        if (warnings.length > 0) {
          html += `<strong>Points de vigilance (${warnings.length}) :</strong><br>`;
          warnings.forEach(w => { html += `- ${escapeHtml(w.message || w)}<br>`; });
          html += '<br>';
        }

        if (violations.length === 0 && warnings.length === 0) {
          html += '<strong>Aucun point bloquant détecté sur le plan.</strong><br><br>';
        }

        if (cm?.checklist?.length) {
          const labels = { pret: 'Prêt', 'a-completer': 'À compléter', 'a-joindre': 'À joindre', recommande: 'Recommandé', optionnel: 'Optionnel' };
          html += '<strong>Pièces du dossier de permis de bâtir :</strong><br>';
          cm.checklist.forEach(item => {
            html += `- [${escapeHtml(labels[item.status] || item.status)}] ${escapeHtml(item.label)}<br>`;
          });
          if (cm.disclaimer) html += `<br><small>${escapeHtml(cm.disclaimer)}</small>`;
        }

        html += '</div>';
        formatResult('compliance-result', { html });
      } catch (e) {
        formatResult('compliance-result', { html: `<div class="ed-advanced-error">Erreur : ${escapeHtml(e.message)}</div>` });
      }
    });
  }

  // =====================================================================
  // GÉNÉRATEUR DE VARIANTES
  // =====================================================================

  const btnGenerateVariants = document.getElementById('btn-generate-variants');

  if (btnGenerateVariants) {
    btnGenerateVariants.addEventListener('click', () => {
      if (typeof VariantGenerator === 'undefined') {
        showToast('Module VariantGenerator non chargé');
        return;
      }

      const project = getProject();
      try {
        const variants = VariantGenerator.generateVariants ? 
          VariantGenerator.generateVariants(project, { count: 3 }) :
          VariantGenerator.generate(project);
        
        let html = '<div class="ed-advanced-success">';
        html += `<strong>${variants.length || 0} variante(s) générée(s)</strong><br><br>`;
        
        (variants || []).forEach((v, i) => {
          html += `<strong>Variante ${i + 1} : ${v.name || 'Sans nom'}</strong><br>`;
          if (v.description) html += `${v.description}<br>`;
          if (v.changes) html += `<em>${v.changes.length} modification(s)</em><br>`;
          html += '<br>';
        });
        
        html += '</div>';
        formatResult('variants-result', { html });
      } catch (e) {
        formatResult('variants-result', { html: `<div class="ed-advanced-error">Erreur : ${e.message}</div>` });
      }
    });
  }

  // =====================================================================
  // COPILOT IA (UNIFIÉ AVEC ARCHICAM AI)
  // =====================================================================

  const btnRunCopilot = document.getElementById('btn-run-copilot');

  if (btnRunCopilot) {
    btnRunCopilot.addEventListener('click', () => {
      const container = document.getElementById('copilot-result');
      const project = getProject();
      try {
        const suggestions = (typeof ArchitectCopilot !== 'undefined' && typeof ArchitectCopilot.analyze === 'function')
          ? ArchitectCopilot.analyze(project)
          : [];

        if (container) {
          container.replaceChildren();
          const box = document.createElement('div');
          box.className = 'ed-advanced-success';

          const heading = document.createElement('strong');
          heading.textContent = 'Diagnostic rapide — ArchiCam AI';
          box.appendChild(heading);

          const list = document.createElement('ul');
          list.style.margin = '8px 0 10px';
          list.style.paddingLeft = '18px';
          for (const s of (Array.isArray(suggestions) ? suggestions : [])) {
            const li = document.createElement('li');
            li.style.marginBottom = '6px';
            const t = document.createElement('strong');
            t.textContent = String(s?.title || s?.type || 'Recommandation');
            li.appendChild(t);
            const desc = String(s?.description || s?.message || '').trim();
            if (desc) {
              li.appendChild(document.createElement('br'));
              li.appendChild(document.createTextNode(desc));
            }
            list.appendChild(li);
          }
          box.appendChild(list);

          if (window.__archicamAssistant?.ask) {
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'ed-btn';
            openBtn.textContent = 'Poursuivre dans ArchiCam AI (⌘J)';
            openBtn.addEventListener('click', () => {
              window.__archicamAssistant.ask('Fais un diagnostic complet de ce plan (bioclimatique, conformité PMR, budget FCFA et reproductibilité IA) et propose les actions prioritaires.');
            });
            box.appendChild(openBtn);
          }

          container.appendChild(box);
          container.classList.add('has-content');
        } else if (window.__archicamAssistant?.open) {
          window.__archicamAssistant.open();
        }
      } catch (e) {
        if (container) {
          container.replaceChildren();
          const errDiv = document.createElement('div');
          errDiv.className = 'ed-advanced-error';
          errDiv.textContent = `Erreur : ${e?.message || 'diagnostic indisponible'}`;
          container.appendChild(errDiv);
          container.classList.add('has-content');
        }
      }
    });
  }

  // =====================================================================
  // COMPARAISON DE VERSIONS
  // =====================================================================

  const btnCompareVersions = document.getElementById('btn-compare-versions');

  if (btnCompareVersions) {
    btnCompareVersions.addEventListener('click', () => {
      if (typeof VersionComparison === 'undefined') {
        showToast('Module VersionComparison non chargé');
        return;
      }

      const project = getProject();
      
      // Charger la dernière version sauvegardée depuis localStorage
      const savedVersions = JSON.parse(localStorage.getItem('plan-to-3d-versions') || '[]');
      if (savedVersions.length === 0) {
        formatResult('compare-result', { 
          html: '<div class="ed-advanced-warning">Aucune version sauvegardée trouvée. Enregistrez le projet d\'abord.</div>' 
        });
        return;
      }

      const lastSaved = savedVersions[savedVersions.length - 1];
      
      try {
        const comparison = VersionComparison.compareVersions(lastSaved, project);
        const impacts = VersionComparison.computeImpacts(comparison);
        
        let html = '<div class="ed-advanced-success">';
        html += '<strong>Comparaison terminée</strong><br><br>';
        
        if (comparison.wallsDiff) {
          const wd = comparison.wallsDiff;
          html += `<strong>Murs :</strong> `;
          html += `+${wd.added?.length || 0} ajoutés, `;
          html += `-${wd.removed?.length || 0} supprimés, `;
          html += `~${wd.modified?.length || 0} modifiés<br>`;
        }
        
        if (comparison.roomsDiff) {
          const rd = comparison.roomsDiff;
          html += `<strong>Pièces :</strong> `;
          html += `+${rd.added?.length || 0} ajoutées, `;
          html += `-${rd.removed?.length || 0} supprimées, `;
          html += `~${rd.modified?.length || 0} modifiées<br>`;
        }
        
        if (impacts) {
          html += '<br><strong>Impacts :</strong><br>';
          if (impacts.areaDelta !== undefined) {
            html += `• Surface : ${impacts.areaDelta > 0 ? '+' : ''}${impacts.areaDelta.toFixed(1)} m²<br>`;
          }
        }
        
        html += '</div>';
        formatResult('compare-result', { html });
      } catch (e) {
        formatResult('compare-result', { html: `<div class="ed-advanced-error">Erreur : ${e.message}</div>` });
      }
    });
  }

  // =====================================================================
  // UTILITAIRE DE TÉLÉCHARGEMENT
  // =====================================================================

  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // =====================================================================
  // SAUVEGARDE AUTOMATIQUE DES VERSIONS
  // =====================================================================

  // Hook sur le bouton Enregistrer pour sauvegarder une version
  const btnSave = document.getElementById('btn-save');
  if (btnSave) {
    const originalClick = btnSave.onclick;
    btnSave.addEventListener('click', () => {
      // Après un court délai (pour laisser l'éditeur sauvegarder), stocker une version
      setTimeout(() => {
        const project = getProject();
        const versions = JSON.parse(localStorage.getItem('plan-to-3d-versions') || '[]');
        versions.push({
          timestamp: Date.now(),
          data: JSON.parse(JSON.stringify(project))
        });
        // Garder seulement les 10 dernières versions
        if (versions.length > 10) versions.shift();
        localStorage.setItem('plan-to-3d-versions', JSON.stringify(versions));
      }, 500);
    });
  }

  console.log('[EditorAdvanced] Module chargé — 8 outils stratégiques disponibles');

})();
