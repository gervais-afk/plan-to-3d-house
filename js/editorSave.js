/**
 * ENREGISTREMENT de l'éditeur : état « enregistré / modifié » affiché, export du fichier
 * project.json, enregistrement sur le serveur (api/save-project, avec recentrage et contrôle du
 * parcours) et dialogue « Ouvrir un projet ».
 *
 * Extrait de js/editor.js. Fabrique : editor.js lui passe son état et ses fonctions.
 * Un seul enregistrement à la fois (le dialogue « Ouvrir » attend aussi qu'il se termine).
 */
const EditorSave = (() => {
  /**
   * @param {object} deps
   * @param deps.S, deps.$, deps.allLevelItems, deps.slugify, deps.tourState, deps.planVersionNow,
   *        deps.centerProject, deps.draw, deps.toast, deps.toProjectJson, deps.clearServerDraft,
   *        deps.confirmLose, deps.loadProject — fonctions de l'éditeur
   */
  function create(deps) {
    const { S, $, allLevelItems, slugify, tourState, planVersionNow, centerProject, draw, toast, toProjectJson,
      clearServerDraft, confirmLose, loadProject } = deps;

    let saving = false;
    function setSaveState(message, error = false) {
      const state = $('ed-save-state');
      state.classList.toggle('is-error', error);
      state.dataset.state = error
        ? 'error'
        : !message
          ? 'clean'
          : /non enregistr|brouillon|attente/i.test(message)
            ? 'dirty'
            : /enregistr/i.test(message)
              ? 'saved'
              : 'info';
      // Retour animé : coche à l'enregistrement, secousse en cas de refus (css/motion.css).
      if (!message || !window.Motion) { state.textContent = message; return; }
      if (error) Motion.error(state, message, $('btn-save'));
      else if (/enregistr/i.test(message) && !/non enregistr/i.test(message)) Motion.success(state, message);
      else Motion.swap(state, message);
    }

    function downloadProject() {
      const blob = new Blob([JSON.stringify(toProjectJson(), null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = 'project.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('project.json exporté. Le fichier image du plan n’est pas inclus.');
    }

    async function save() {
      if (saving) return null;
      if (!allLevelItems('walls').length) { setSaveState('Tracez au moins un mur avant d’enregistrer.', true); return null; }
      const slug = slugify(S.p.meta.slug || S.p.meta.name);
      S.p.meta.slug = slug;
      const tourBefore = tourState();
      const shift = centerProject();
      if (shift.dx || shift.dz) {
        S.keepExtras = false; draw();
        // Le recentrage déplace plan et caméras ensemble : un parcours à jour le reste.
        if (tourBefore === 'fresh') S.p.tourPlanVersion = planVersionNow();
      }
      if (tourBefore === 'stale') toast('Attention : le parcours caméra ne correspond plus au plan (outil Caméras).', true);
      const project = toProjectJson();
      const submitted = JSON.stringify(project);
      const planImage = S.planDataUrl;
      saving = true;
      const locks = ['btn-save', 'btn-preview', 'btn-new', 'btn-open', 'btn-import-villa'];
      locks.forEach(id => { $(id).disabled = true; });
      setSaveState('Enregistrement…');
      try {
        const res = await fetch('api/save-project', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, project, planImage })
        });
        const result = await res.json().catch(() => null);
        if (!res.ok || !result?.ok) {
          if (res.status === 401 || res.status === 403) throw new Error('Session non autorisée. Reconnectez-vous dans l’espace privé.');
          if ([404, 405, 501].includes(res.status)) throw new Error('Enregistrement serveur indisponible. Utilisez « Exporter le JSON ».');
          throw new Error(result?.error || `Impossible d’enregistrer le projet (${res.status}).`);
        }
        const newerEdits = submitted !== JSON.stringify(toProjectJson(project.meta.updated)) || planImage !== S.planDataUrl;
        if (result.planImage?.url && planImage && planImage === S.planDataUrl && S.p.config.planImage) {
          S.p.config.planImage.url = result.planImage.url;
          S.planDataUrl = null;
        }
        try { localStorage.setItem('lastProject', slug); } catch { /* stockage facultatif */ }
        void clearServerDraft(slug);
        S.dirty = newerEdits;
        setSaveState(newerEdits ? 'Version enregistrée · nouvelles modifications en attente' : 'Projet enregistré');
        return slug;
      } catch (error) {
        setSaveState(error instanceof TypeError ? 'Connexion au serveur perdue. Réessayez ou exportez le JSON.' : error.message, true);
        S.dirty = true;
        return null;
      } finally {
        saving = false;
        locks.forEach(id => { $(id).disabled = false; });
        $('ed-project-name').textContent = S.p.meta.name + (S.dirty ? ' •' : '');
      }
    }

    async function openDialog() {
      if (saving) return;
      const dlg = $('dlg-open');
      const list = $('dlg-open-list');
      const status = $('dlg-open-status');
      list.replaceChildren();
      status.textContent = 'Chargement des projets…';
      dlg.showModal();
      try {
        const response = await fetch('api/projects', { cache: 'no-store' });
        if (!response.ok) throw new Error();
        const items = await response.json();
        status.textContent = items.length ? '' : 'Aucun projet enregistré pour l’instant.';
        items.forEach(it => {
          const button = document.createElement('button');
          const title = document.createElement('span');
          title.textContent = it.name;
          const details = document.createElement('small');
          details.textContent = `${it.slug} · ${new Date(it.updated).toLocaleDateString('fr-FR')}`;
          button.append(title, details);
          button.onclick = async () => {
            if (list.getAttribute('aria-busy') === 'true' || !(await confirmLose())) return;
            list.setAttribute('aria-busy', 'true');
            status.textContent = 'Ouverture du projet…';
            try {
              const reply = await fetch(`projects/${encodeURIComponent(it.slug)}/project.json`, { cache: 'no-store' });
              if (!reply.ok) throw new Error();
              const data = await reply.json();
              if (!dlg.open || !list.contains(button)) return;
              data.meta = { ...data.meta, slug: it.slug, slugLocked: true };
              loadProject(data, { keepExtras: true });
              try { localStorage.setItem('lastProject', it.slug); } catch { /* stockage facultatif */ }
              dlg.close();
              toast('Projet ouvert : ' + it.name);
            } catch { status.textContent = 'Impossible d’ouvrir ce projet. Réessayez ou importez un fichier.'; }
            finally { list.removeAttribute('aria-busy'); }
          };
          list.appendChild(button);
        });
      } catch {
        status.textContent = 'Liste indisponible. Réessayez ou importez un fichier project.json.';
      }
    }

    return { setSaveState, downloadProject, save, openDialog, isSaving: () => saving };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorSave = EditorSave;
if (typeof module !== 'undefined') module.exports = EditorSave;
