/**
 * DIAGNOSTIC DU PROJET de l'éditeur : pièces non reliées à l'entrée, couloirs non dessinés
 * (avec ajout d'une pièce « Dégagement » en un clic) et toiture automatique.
 * Le résultat de HouseAuto.diagnose est mis en cache tant que la géométrie ne change pas.
 *
 * Extrait de js/editor.js. Fabrique sans état propre : editor.js lui passe son état et les fonctions
 * dont elle a besoin. Comportement couvert par tests/editor-behaviour.test.cjs.
 */
const EditorDiagnostic = (() => {
  /**
   * @param {object} deps
   * @param deps.S — état de l'éditeur
   * @param deps.$ — getElementById
   * @param deps.allLevelItems — éléments de tous les niveaux
   * @param deps.toProjectJson — projet complet
   * @param deps.escapeHtml — échappement HTML
   * @param deps.commit — point d'annulation
   * @param deps.refreshPanel — rafraîchit le panneau
   * @param deps.draw — redessine le plan
   * @param deps.toast — message
   * @param deps.HouseAuto — js/projectLoader.js (geometryVersion, diagnose)
   */
  function create(deps) {
    const { S, $, allLevelItems, toProjectJson, escapeHtml, commit, refreshPanel, draw, toast } = deps;
    const HouseAuto = deps.HouseAuto || globalThis.HouseAuto;
    const ArchitectCopilot = deps.ArchitectCopilot || globalThis.ArchitectCopilot;

    let diagCache = null;
    let copilotCache = null;
    function projectDiagnostic() {
      if (!allLevelItems('walls').length) return null;
      const project = toProjectJson();
      const key = HouseAuto.geometryVersion(project) + '|' + (project.config.roofStyle || 'auto') + '|'
        + JSON.stringify(project.canopies.map(c => [c.type, c.xMin, c.xMax, c.zMin, c.zMax, c.level]));
      if (!diagCache || diagCache.key !== key) {
        try { diagCache = { key, result: HouseAuto.diagnose(project) }; } catch (error) { diagCache = { key, result: null }; }
      }
      return diagCache.result;
    }
    function copilotDiagnostic() {
      if (!ArchitectCopilot || typeof ArchitectCopilot.diagnoseProject !== 'function') return null;
      const project = toProjectJson();
      const stableProject = { ...project, meta: { ...(project.meta || {}) } };
      delete stableProject.meta.updated;
      const key = JSON.stringify(stableProject);
      if (!copilotCache || copilotCache.key !== key) {
        try { copilotCache = { key, result: ArchitectCopilot.diagnoseProject(project) }; }
        catch { copilotCache = { key, result: null }; }
      }
      return copilotCache.result;
    }
    const levelName = level => (level ? 'Étage ' + escapeHtml(level) : 'RDC');
    function diagnosticHtml(idPrefix = '') {
      const d = projectDiagnostic();
      const copilot = copilotDiagnostic();
      if (!d && !copilot) return '';
      const items = [];
      if (d) {
        if (d.unreachable.length) {
          items.push(`<p class="ed-note warn"><strong>Pièces non reliées à l’entrée</strong> : ${d.unreachable.map(r => `${escapeHtml(r.name)} (${levelName(r.level)})`).join(', ')}. Ajoutez une porte ou un passage : sinon la visite y saute sans franchir de seuil.</p>`);
        } else {
          items.push(`<p class="ed-note">Aucune anomalie déterministe de liaison des pièces détectée${d.entryRoom ? ` depuis ${escapeHtml(d.entryRoom)}` : ''}.</p>`);
        }
        d.voids.forEach((v, i) => items.push(`<p class="ed-note warn">Couloir non dessiné (${levelName(v.level)}, ≈ ${escapeHtml(String(v.area).replace('.', ','))} m²) : des portes y ouvrent sans pièce. La visite le traverse déjà, mais il manque au tableau des surfaces. <button type="button" data-add-void="${i}">Ajouter la pièce « Dégagement »</button></p>`));
        const roofStyle = S.p.config.roofStyle || 'auto';
        const roofNote = d.roof.length
          ? `Aucune toiture tracée : la 3D pose une ${d.roof[0].type === 'hip' ? 'toiture 4 pans (pente 27°, débord 60 cm)' : 'toiture-terrasse (dalle sur l’emprise exacte)'} automatique.${d.roof[0].type === 'hip' && d.footprintFill < 0.85 ? ' Attention : l’emprise est découpée, le 4 pans couvrira aussi ses creux.' : ''}`
          : roofStyle === 'none' ? 'Toiture automatique désactivée.' : 'Toiture tracée à la main détectée (géométrie non certifiée).';
        const options = { auto: 'Automatique (toit-terrasse)', hip: '4 pans', flat: 'Toit-terrasse', none: 'Aucune' };
        const safePrefix = escapeHtml(idPrefix);
        items.push(`<div class="ed-field"><label for="${safePrefix}sel-roof">Toiture automatique</label><select id="${safePrefix}sel-roof" data-proj="sel-roof">${Object.entries(options).map(([k, l]) => `<option value="${k}"${k === roofStyle ? ' selected' : ''}>${l}</option>`).join('')}</select></div><p class="ed-note">${roofNote}</p>`);
      }
      if (copilot) {
        const findings = Array.isArray(copilot.findings) ? copilot.findings : [];
        const title = copilot.status === 'blocking' ? 'Incohérences bloquantes détectées'
          : copilot.status === 'incomplete' ? 'Contrôles incomplets — certains points sont non vérifiables'
            : copilot.status === 'attention' ? 'Points à examiner' : 'Aucune anomalie déterministe détectée (non assimilable à une conformité)';
        items.push(`<p class="ed-note warn"><strong>Copilote — ${title}</strong></p>`);
        findings.slice(0, 12).forEach(finding => {
          const severity = finding.severity === 'error' ? 'Erreur' : finding.severity === 'unverifiable' ? 'Non vérifiable' : 'À vérifier';
          const message = escapeHtml(finding.evidence?.message || finding.code);
          const ids = finding.entityIds.length ? ` — ${escapeHtml(finding.entityIds.join(', '))}` : '';
          items.push(`<p class="ed-note${finding.severity === 'error' ? ' warn' : ''}"><strong>${severity}</strong>${finding.level !== null ? ` · ${levelName(finding.level)}` : ''} · ${escapeHtml(finding.code)}${ids} : ${message}</p>`);
        });
        items.push(`<p class="ed-note">${escapeHtml(copilot.disclaimer || 'Pré-vérification de maquette, sans valeur de certification réglementaire.')}</p>`);
      }
      return `<fieldset class="ed-sheet-fields ed-diagnostic"><legend>Diagnostic du projet</legend>${items.join('')}</fieldset>`;
    }
    function wireDiagnostic(container = $('ed-props')) {
      const scope = container || document;
      const roof = scope.querySelector('[data-proj="sel-roof"]') || $('sel-roof');
      if (roof) roof.onchange = e => { commit(); if (e.target.value === 'auto') delete S.p.config.roofStyle; else S.p.config.roofStyle = e.target.value; refreshPanel(); };
      scope.querySelectorAll('[data-add-void]').forEach(button => button.addEventListener('click', () => {
        const v = projectDiagnostic()?.voids[+button.dataset.addVoid];
        const rooms = v && S.levelData[v.level] ? S.levelData[v.level].rooms : null;
        if (!rooms) return;
        commit();
        let id = 'degagement', n = 2;
        while (allLevelItems('rooms').some(r => r.id === id)) id = 'degagement-' + n++;
        rooms.push({ id, name: 'DÉGAGEMENT', level: v.level, bounds: { ...v.bounds }, floorType: 'tiles', habitable: true, desc: 'Circulation intérieure' });
        S.dirty = true; refreshPanel(); draw();
        toast(`Pièce « Dégagement » ajoutée (${levelName(v.level)}) — vérifiez ses limites sur le plan.`);
      }));
    }

    return { projectDiagnostic, copilotDiagnostic, levelName, diagnosticHtml, wireDiagnostic };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorDiagnostic = EditorDiagnostic;
if (typeof module !== 'undefined') module.exports = EditorDiagnostic;
