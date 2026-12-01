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

    function snapshot() { return JSON.stringify(S.p); }
    function commit() {
      setSaveState('Modifications non enregistrées');
      S.undo.push(snapshot());
      if (S.undo.length > 120) S.undo.shift();
      S.redo = [];
      S.dirty = true;
      scheduleAutoDraft();
    }
    function restore(json) {
      S.p = JSON.parse(json);
      LEVEL_ARRAYS.forEach(key => { S.levelData[S.activeLevel][key] = S.p[key] || []; });
      S.sel = null;
      S.draft = null;
      refreshPanel();
      draw();
    }
    function undo() { if (!S.undo.length) return; S.redo.push(snapshot()); restore(S.undo.pop()); toast('Annulé'); }
    function redo() { if (!S.redo.length) return; S.undo.push(snapshot()); restore(S.redo.pop()); toast('Rétabli'); }

    return { scheduleAutoDraft, persistAutoDraft, clearServerDraft, checkServerDraft, snapshot, commit, restore, undo, redo };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorHistory = EditorHistory;
if (typeof module !== 'undefined') module.exports = EditorHistory;
