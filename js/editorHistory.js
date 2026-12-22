/**
 * HISTORIQUE ET BROUILLON AUTOMATIQUE de l'éditeur.
 * - commit() : point d'annulation (120 au plus), projet marqué modifié, brouillon programmé ;
 * - undo() / redo() : restauration d'un instantané du niveau actif ;
 * - brouillon automatique 4 s après la dernière modification : copie locale (localStorage) et
 *   serveur (api/projects/<slug>/draft), proposé à la réouverture s'il est plus récent que
 *   l'enregistrement, effacé à l'enregistrement officiel.
 *
 * Extrait de js/editor.js. Fabrique : editor.js lui passe son état et ses fonctions ; il garde
 * des fonctions relais déclarées (commit, undo…) car elles sont appelées dans tout le fichier.
 */
const EditorHistory = (() => {
  /**
   * @param {object} deps
   * @param deps.S, deps.$, deps.allLevelItems, deps.slugify, deps.toProjectJson, deps.setSaveState,
   *        deps.refreshPanel, deps.draw, deps.toast — fonctions de l'éditeur
   * @param deps.LEVEL_ARRAYS — listes propres à chaque niveau (walls, rooms…)
   */
  function create(deps) {
    const { S, $, allLevelItems, slugify, toProjectJson, setSaveState, refreshPanel, draw, toast, LEVEL_ARRAYS } = deps;
    const loadProject = deps.loadProject;
    const syncLevelTabs = deps.syncLevelTabs || (() => {});
    const loadPlanImage = deps.loadPlanImage || (() => {});
    const MAX_UNDO = 120;

    let autoDraftTimer = null;
    function scheduleAutoDraft() {
      clearTimeout(autoDraftTimer);
      autoDraftTimer = setTimeout(() => { void persistAutoDraft(); }, 4000);
    }
    async function persistAutoDraft() {
      if (!S.p || !S.dirty || !allLevelItems('walls').length) return;
      const slug = slugify(S.p.meta?.slug || S.p.meta?.name || 'nouveau-projet');
      const proj = toProjectJson();
      try {
        localStorage.setItem(`archicam_draft_${slug}`, JSON.stringify({ savedAt: new Date().toISOString(), project: proj }));
      } catch { /* quota local facultatif */ }
      if (typeof fetch !== 'function') return;
      try {
        await fetch(`api/projects/${encodeURIComponent(slug)}/draft`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: proj })
        });
      } catch { /* brouillon serveur facultatif */ }
    }
    async function clearServerDraft(slug) {
      const clean = slugify(slug || '');
      if (!clean) return;
      try { localStorage.removeItem(`archicam_draft_${clean}`); } catch { /* ignore */ }
      const banner = $('ed-draft-banner');
      if (banner) banner.hidden = true;
      S.pendingDraft = null;
      if (typeof fetch !== 'function') return;
      try {
        await fetch(`api/projects/${encodeURIComponent(clean)}/draft`, { method: 'DELETE' });
      } catch { /* ignore */ }
    }
    async function checkServerDraft(slug, savedUpdated) {
      const banner = $('ed-draft-banner');
      if (!banner || typeof fetch !== 'function') return;
      banner.hidden = true;
      S.pendingDraft = null;
      try {
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/draft`, { cache: 'no-store' });
        if (!res.ok) return;
        const body = await res.json().catch(() => null);
        const draft = body?.draft;
        if (!draft || !draft.project || !Array.isArray(draft.project.walls) || !draft.project.walls.length) return;
        const draftTime = Date.parse(draft.savedAt || '');
        const savedTime = Date.parse(savedUpdated || '');
        if (Number.isFinite(savedTime) && Number.isFinite(draftTime) && draftTime <= savedTime + 1500) return;
        S.pendingDraft = draft;
        const txt = $('ed-draft-text');
        const when = Number.isFinite(draftTime) ? new Date(draftTime).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
        if (txt) txt.textContent = `Brouillon auto non enregistré${when ? ` (${when})` : ''} : ${draft.wallCount || draft.project.walls.length} murs, ${draft.furnitureCount || 0} meubles.`;
        banner.hidden = false;
      } catch { /* ignore */ }
    }

    function cloneJson(value) {
      const json = JSON.stringify(value);
      if (typeof json !== 'string') throw new TypeError('Instantané de projet non sérialisable.');
      return JSON.parse(json);
    }
    function snapshot() {
      if (!S.p) throw new TypeError('Aucun projet actif à instantanéner.');
      return JSON.stringify({
        editorHistoryVersion: 1,
        project: cloneJson(S.p),
        levelData: cloneJson(S.levelData || {}),
        activeLevel: Number.isInteger(S.activeLevel) ? S.activeLevel : 0,
        extras: S.extras == null ? null : cloneJson(S.extras),
        keepExtras: Boolean(S.keepExtras),
        lastSavedUpdated: S.lastSavedUpdated || null,
        planDataUrl: S.planDataUrl || null,
        levelPlanDataUrls: S.levelPlanDataUrls ? cloneJson(S.levelPlanDataUrls) : {}
      });
    }
    function commit() {
      setSaveState('Modifications non enregistrées');
      S.undo.push(snapshot());
      if (S.undo.length > MAX_UNDO) S.undo.shift();
      S.redo = [];
      S.dirty = true;
      scheduleAutoDraft();
    }
    function decodeSnapshot(json) {
      const value = typeof json === 'string' ? JSON.parse(json) : cloneJson(json);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Instantané de projet invalide.');
      if (value.editorHistoryVersion !== 1) {
        // Rétrocompatibilité : les anciens instantanés ne contenaient que l'étage actif.
        const project = cloneJson(value);
        if (!project.meta || typeof project.meta !== 'object' || !project.config || typeof project.config !== 'object') throw new TypeError('Instantané historique incomplet.');
        const activeLevel = Number.isInteger(S.activeLevel) && S.activeLevel >= 0 ? S.activeLevel : 0;
        const levelData = cloneJson(S.levelData || {});
        if (!levelData[activeLevel]) levelData[activeLevel] = Object.fromEntries(LEVEL_ARRAYS.map(key => [key, []]));
        LEVEL_ARRAYS.forEach(key => { levelData[activeLevel][key] = Array.isArray(project[key]) ? project[key] : []; });
        return { project, levelData, activeLevel, extras: S.extras ?? null, keepExtras: Boolean(S.keepExtras), lastSavedUpdated: S.lastSavedUpdated || null, planDataUrl: S.planDataUrl || null, levelPlanDataUrls: cloneJson(S.levelPlanDataUrls || {}) };
      }
      if (!value.project || typeof value.project !== 'object' || Array.isArray(value.project) ||
        !value.project.meta || typeof value.project.meta !== 'object' || !value.project.config || typeof value.project.config !== 'object' ||
        !Number.isInteger(value.activeLevel) || value.activeLevel < 0 || !value.levelData || typeof value.levelData !== 'object' || Array.isArray(value.levelData)) {
        throw new TypeError('Instantané multiniveau incomplet.');
      }
      const project = cloneJson(value.project);
      const levelData = cloneJson(value.levelData);
      const activeLevel = value.activeLevel;
      if (!levelData[activeLevel] || typeof levelData[activeLevel] !== 'object' || Array.isArray(levelData[activeLevel])) {
        throw new TypeError(`Données de l’étage actif ${activeLevel} absentes.`);
      }
      for (const level of Object.keys(levelData)) {
        if (!/^\d{1,2}$/.test(level) || !levelData[level] || typeof levelData[level] !== 'object' || Array.isArray(levelData[level])) throw new TypeError('Données de niveau invalides.');
        for (const key of LEVEL_ARRAYS) if (!Array.isArray(levelData[level][key])) throw new TypeError(`Liste ${key} invalide au niveau ${level}.`);
      }
      return {
        project, levelData, activeLevel,
        extras: value.extras == null ? null : cloneJson(value.extras),
        keepExtras: Boolean(value.keepExtras),
        lastSavedUpdated: value.lastSavedUpdated || null,
        planDataUrl: value.planDataUrl || null,
        levelPlanDataUrls: cloneJson(value.levelPlanDataUrls || {})
      };
    }
    function restore(json) {
      // Décode et valide l’ensemble avant de remplacer la moindre référence de l’état courant.
      const restored = decodeSnapshot(json);
      const activeData = restored.levelData[restored.activeLevel];
      LEVEL_ARRAYS.forEach(key => { restored.project[key] = activeData[key]; });
      S.p = restored.project;
      S.levelData = restored.levelData;
      S.activeLevel = restored.activeLevel;
      S.extras = restored.extras;
      S.keepExtras = restored.keepExtras;
      S.lastSavedUpdated = restored.lastSavedUpdated;
      S.planDataUrl = restored.planDataUrl;
      S.levelPlanDataUrls = restored.levelPlanDataUrls;
      S.sel = null;
      S.draft = null;
      S.drag = null;
      S.dirty = true;
      setSaveState('Modifications non enregistrées');
      syncLevelTabs();
      const planImage = S.p.config?.planImages?.[String(S.activeLevel)] || S.p.config?.planImage;
      loadPlanImage(planImage?.url || null);
      refreshPanel();
      draw();
      return true;
    }
    function undo() {
      if (!S.undo.length) return false;
      const current = snapshot(), target = S.undo[S.undo.length - 1];
      restore(target);
      S.undo.pop();
      S.redo.push(current);
      if (S.redo.length > MAX_UNDO) S.redo.shift();
      toast('Annulé');
      return true;
    }
    function redo() {
      if (!S.redo.length) return false;
      const current = snapshot(), target = S.redo[S.redo.length - 1];
      restore(target);
      S.redo.pop();
      S.undo.push(current);
      if (S.undo.length > MAX_UNDO) S.undo.shift();
      toast('Rétabli');
      return true;
    }
    function applyProjectToEditorWithUndo(nextProject, label = 'Plan mis à jour par ArchiCam AI') {
      if (typeof loadProject !== 'function' || !nextProject || typeof nextProject !== 'object' || Array.isArray(nextProject)) return false;
      const before = snapshot();
      const undoBefore = Array.isArray(S.undo) ? S.undo.slice() : [];
      const redoBefore = Array.isArray(S.redo) ? S.redo.slice() : [];
      try {
        const next = cloneJson(nextProject);
        if (!next.meta || typeof next.meta !== 'object' || !next.config || typeof next.config !== 'object' || !Array.isArray(next.walls)) return false;
        loadProject(next, { keepExtras: true });
        S.undo = [...undoBefore, before].slice(-MAX_UNDO);
        S.redo = [];
        S.dirty = true;
        setSaveState('Modifications non enregistrées');
        scheduleAutoDraft();
        if (typeof toast === 'function' && label) toast(label);
        return true;
      } catch {
        try { restore(before); } catch { /* l’état sauvegardé a été vérifié avant chargement */ }
        S.undo = undoBefore;
        S.redo = redoBefore;
        return false;
      }
    }

    return { scheduleAutoDraft, persistAutoDraft, clearServerDraft, checkServerDraft, snapshot, commit, restore, undo, redo, applyProjectToEditorWithUndo };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorHistory = EditorHistory;
if (typeof module !== 'undefined') module.exports = EditorHistory;
