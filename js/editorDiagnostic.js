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

    let diagCache = null;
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
    const levelName = level => (level ? 'Étage ' + level : 'RDC');
    function diagnosticHtml(idPrefix = '') {
      const d = projectDiagnostic();
      if (!d) return '';
      const items = [];
      if (d.unreachable.length) {
        items.push(`<p class="ed-note warn"><strong>Pièces non reliées à l’entrée</strong> : ${d.unreachable.map(r => `${escapeHtml(r.name)} (${levelName(r.level)})`).join(', ')}. Ajoutez une porte ou un passage : sinon la visite y saute sans franchir de seuil.</p>`);
      } else {
        items.push(`<p class="ed-note">✓ Circulation : toutes les pièces habitables sont reliées à l’entrée${d.entryRoom ? ` (${escapeHtml(d.entryRoom)})` : ''}.</p>`);
      }
      d.voids.forEach((v, i) => items.push(`<p class="ed-note warn">Couloir non dessiné (${levelName(v.level)}, ≈ ${String(v.area).replace('.', ',')} m²) : des portes y ouvrent sans pièce. La visite le traverse déjà, mais il manque au tableau des surfaces. <button type="button" data-add-void="${i}">Ajouter la pièce « Dégagement »</button></p>`));
      const roofStyle = S.p.config.roofStyle || 'auto';
      const roofNote = d.roof.length
        ? `Aucune toiture tracée : la 3D pose une ${d.roof[0].type === 'hip' ? 'toiture 4 pans (pente 27°, débord 60 cm)' : 'toiture-terrasse (dalle sur l’emprise exacte)'} automatique.${d.roof[0].type === 'hip' && d.footprintFill < 0.85 ? ' Attention : l’emprise est découpée, le 4 pans couvrira aussi ses creux.' : ''}`
        : roofStyle === 'none' ? 'Toiture automatique désactivée.' : '✓ Toiture tracée à la main : elle est utilisée telle quelle.';
      const options = { auto: 'Automatique (toit-terrasse)', hip: '4 pans', flat: 'Toit-terrasse', none: 'Aucune' };
      items.push(`<div class="ed-field"><label for="${idPrefix}sel-roof">Toiture automatique</label><select id="${idPrefix}sel-roof" data-proj="sel-roof">${Object.entries(options).map(([k, l]) => `<option value="${k}"${k === roofStyle ? ' selected' : ''}>${l}</option>`).join('')}</select></div><p class="ed-note">${roofNote}</p>`);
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

    return { projectDiagnostic, levelName, diagnosticHtml, wireDiagnostic };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorDiagnostic = EditorDiagnostic;
if (typeof module !== 'undefined') module.exports = EditorDiagnostic;
