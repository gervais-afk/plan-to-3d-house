/**
 * FLUX DE CONCEPTION DE L'ASSISTANT (js/aiAssistant.js) : ce que les actions agent déclenchent côté serveur.
 *
 * - Sécurisation des documents (Porte E, cartouche) et révision datée du dossier.
 * - Avant-projet depuis un brief, modification du plan en langage naturel, correction PMR / RE2020 :
 *   proposition d'abord, application seulement sur confirmation, avec point de restauration serveur
 *   et Ctrl+Z dans l'éditeur.
 * - Notice éditoriale (sous-titre, parti, description), variantes A / B chiffrées.
 * - Studio IA : onglets, Bible de Style, contrôle VLM 5 points, caméras canoniques, PV, film HD,
 *   comparaison de deux dossiers.
 *
 * Fabrique à dépendances : le navigateur (win, fetch) et l'état du chat (dossier actif, zone de saisie,
 * affichage des messages) sont passés à create(), ce qui la rend testable sous Node.
 * Le texte des réponses peut contenir des balises [[ACTION:…]] : elles passent par la liste blanche
 * du catalogue (js/assistantCatalog.js) au moment de l'affichage.
 */
const AssistantFlows = (() => {
  /**
   * @param {object} deps
   * @param {Window} deps.win                       EditorAPI, documents, location, CustomEvent, Studio IA
   * @param {Function} deps.fetch
   * @param {Function} deps.isClientPortalMode      vrai pour un invité du portail : aucun flux ne s'exécute
   * @param {Function} deps.detectPage              'editor' | 'viewer' | 'accueil' | 'studio' | 'portal'
   * @param {Function} deps.detectProjectSlug       dossier de l'URL, du portail ou du dernier ouvert
   * @param {Function} deps.getActiveSlug           dossier actif du chat (lu à chaque appel)
   * @param {Function} deps.getCompactLiveProject   plan en cours dans l'éditeur, allégé, ou null
   * @param {Function} deps.getTextarea             zone de saisie du message
   * @param {Function} deps.pushSystemAssistantMessage (texte, estUneErreur)
   * @param {Function} deps.buildCrossPageUrl       (page, dossier, action, paramètre) → URL
   * @param {Set<string>} deps.studioTabs           onglets du Studio IA autorisés
   */
  function create(deps) {
    const required = ['win', 'fetch', 'isClientPortalMode', 'detectPage', 'detectProjectSlug', 'getActiveSlug',
      'getCompactLiveProject', 'getTextarea', 'pushSystemAssistantMessage', 'buildCrossPageUrl', 'studioTabs'];
    const missing = required.filter(k => !deps || deps[k] == null);
    if (missing.length) throw new Error(`AssistantFlows : dépendances manquantes (${missing.join(', ')})`);
    const {
      win, fetch, isClientPortalMode, detectPage, detectProjectSlug, getActiveSlug,
      getCompactLiveProject, getTextarea, pushSystemAssistantMessage, buildCrossPageUrl, studioTabs
    } = deps;

    // --- Exécution de la passe de sécurité documentaire & cartouche explicite (architecte) ---
    async function runDocumentSafetyPass(rawSlug, extraOpts = null) {
      if (isClientPortalMode()) return false;
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (!slug) {
        pushSystemAssistantMessage(
          'Aucun dossier projet n’est actuellement ouvert. Ouvrez d’abord un projet pour lancer la sécurisation des documents PDF.\n\n[[ACTION:open_index|Ouvrir un dossier]]'
        );
        return false;
      }

      try {
        const payload = {
          mode: 'resolve',
          applyCartouche: true,
          enforceDeliverableGate: true,
          ...(extraOpts && typeof extraOpts === 'object' ? extraOpts : {})
        };
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/document-safety`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          pushSystemAssistantMessage(`Sécurisation interrompue : ${data.error || `erreur HTTP ${res.status}`}.`, true);
          return false;
        }

        win.dispatchEvent(new win.CustomEvent('archicam:document-safety-resolved', { detail: data }));

        const lines = [`**Contrôle & sécurisation des documents — ${data.projectName || slug}**`];
        if (Array.isArray(data.resolved) && data.resolved.length) {
          lines.push('\n**Résolu automatiquement par le dispositif :**');
          for (const item of data.resolved) lines.push(`- ${item}`);
        } else {
          lines.push('\n- Aucune correction automatique supplémentaire n’était nécessaire : le profil cabinet, les métadonnées et le verrou Porte E sont déjà propres.');
        }

        if (Array.isArray(data.remaining) && data.remaining.length) {
          lines.push('\n**Reste sous validation explicite de l’architecte (non inventé / non contourné) :**');
          for (const item of data.remaining) lines.push(`- ${item}`);
        } else {
          lines.push('\n- Tous les contrôles cartouche, Porte E et conformité vérifiés sont au vert.');
        }

        if (Array.isArray(data.readyGenerators) && data.readyGenerators.length) {
          lines.push('\n**État des générateurs de documents :**');
          for (const gen of data.readyGenerators) {
            lines.push(`- **${gen.label}** : ${gen.ready ? 'Prêt' : 'En attente'} — ${gen.note}`);
          }
        }

        const actionTags = [];
        if (data.missingCartouche?.length) actionTags.push('[[ACTION:open_project_info|Compléter le cartouche PDF]]');
        const readyIds = new Set((data.readyGenerators || []).filter(g => g.ready).map(g => g.id));
        if (readyIds.has('generate_aps')) actionTags.push('[[ACTION:generate_aps|Générer APS Auto PDF]]');
        if (readyIds.has('generate_apd')) actionTags.push('[[ACTION:generate_apd|Ouvrir Dossier APD / Permis]]');
        if (readyIds.has('generate_catalog')) actionTags.push('[[ACTION:generate_catalog|Catalogue Premium PDF]]');
        if (actionTags.length) lines.push('\n' + actionTags.slice(0, 3).join('\n'));

        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Impossible d’exécuter le contrôle sécurité serveur : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function saveRevisionSnapshot(rawSlug, customLabel) {
      if (isClientPortalMode()) return false;
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (!slug) {
        pushSystemAssistantMessage('Ouvrez un dossier projet avant d’enregistrer une révision datée.');
        return false;
      }
      try {
        const projRes = await fetch(`projects/${encodeURIComponent(slug)}/project.json`, { cache: 'no-store' });
        if (!projRes.ok) throw new Error(`Impossible de lire le dossier (${projRes.status})`);
        const snapshot = await projRes.json();
        const label = String(customLabel || '').trim().slice(0, 80) || 'Instantané enregistré via Assistant IA';
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/revisions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            label,
            note: 'Enregistrement déclenché depuis l’Assistant IA',
            snapshot
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.item) throw new Error(data.error || `Erreur HTTP ${res.status}`);
        const tag = data.item.tag || data.item.version || 'V?';
        pushSystemAssistantMessage(
          `**Révision ${tag} enregistrée** pour **${slug}** (${data.item.label || label}).\n\n[[ACTION:open_revisions|Ouvrir le journal des révisions]]`
        );
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Échec de l’enregistrement de révision : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    // --- Conception générative, Patch naturel, Auto-fix PMR/RE2020, Éditorial & Variantes A/B ---
    let pendingGeneratedPlan = null;
    let pendingPlanPatch = null;
    let pendingComplianceFix = null;
    let pendingEditorialDraft = null;

    function applyProjectToEditorWithUndo(nextProject, toastText) {
      const api = win.EditorAPI;
      if (!api || !api.S) return false;
      const label = toastText || 'Plan mis à jour par ArchiCam AI (Ctrl+Z pour annuler)';
      if (typeof api.applyProjectToEditorWithUndo === 'function') {
        const applied = api.applyProjectToEditorWithUndo(nextProject, label);
        if (applied) win.dispatchEvent(new win.CustomEvent('archicam:ai-plan-applied', { detail: { project: nextProject } }));
        return applied;
      }
      // Compatibilité avec les intégrations éditoriales antérieures; l’éditeur de production expose
      // toujours la restauration atomique complète via applyProjectToEditorWithUndo ci-dessus.
      if (typeof api.loadProject !== 'function') return false;
      const prevUndo = Array.isArray(api.S.undo) ? api.S.undo.slice() : [];
      const prevSnap = api.S.p ? JSON.stringify(api.S.p) : null;
      api.loadProject(nextProject, { keepExtras: true });
      if (prevSnap) { prevUndo.push(prevSnap); if (prevUndo.length > 120) prevUndo.shift(); }
      api.S.undo = prevUndo; api.S.redo = []; api.S.dirty = true;
      if (typeof api.fitView === 'function') api.fitView();
      if (typeof api.toast === 'function') api.toast(label);
      win.dispatchEvent(new win.CustomEvent('archicam:ai-plan-applied', { detail: { project: nextProject } }));
      return true;
    }

    async function runGeneratePlanBriefFlow(briefParam) {
      if (isClientPortalMode()) return false;
      const brief = String(briefParam || '').trim();
      const textareaEl = getTextarea();
      if (!brief) {
        if (textareaEl) {
          textareaEl.value = 'Génère un plan : Villa plain-pied 140 m² à Douala, 3 chambres, séjour-cuisine, bureau et véranda';
          textareaEl.style.height = 'auto';
          textareaEl.style.height = `${Math.min(126, textareaEl.scrollHeight)}px`;
          textareaEl.focus();
        }
        pushSystemAssistantMessage(
          'Décrivez votre programme dans la zone de saisie (surface, nombre de chambres, véranda, bureau, ville…) ou lancez directement un premier modèle de test :\n\n[[ACTION:generate_plan_brief:Villa plain-pied 140 m2 a Douala 3 chambres bureau veranda|Générer Villa 140 m² (3 ch. + véranda)]]'
        );
        return true;
      }
      try {
        const res = await fetch('api/ai/generate-plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brief })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok || !data.project) {
          pushSystemAssistantMessage(`Génération de plan impossible : ${data.error || `erreur HTTP ${res.status}`}.`, true);
          return false;
        }
        pendingGeneratedPlan = { brief, project: data.project, summary: data.summary };
        const sum = data.summary || {};
        const roomList = (data.project.rooms || [])
          .map(r => `${r.name}${r.area ? ` (${r.area} m²)` : ''}`)
          .slice(0, 12)
          .join(', ');
        const lines = [
          `**Avant-projet généré — ${data.project.meta?.name || 'Nouveau projet'}**`,
          `- **Emprise** : ${sum.width || '—'} × ${sum.depth || '—'} m · **${sum.habitableM2 || '—'} m² habitables**${sum.annexM2 ? ` + ${sum.annexM2} m² annexes` : ''}`,
          `- **Structure** : ${sum.walls || 0} murs (HSP ${data.project.config?.wallHeight || 2.8} m), ${sum.openings || 0} ouvertures (portes PMR ≥ 0,90 m & baies RE2020)`,
          roomList ? `- **Pièces** : ${roomList}` : '',
          '\nValidez pour charger cette esquisse 2D + 3D directement dans l’éditeur (annulable avec **Ctrl+Z**) :',
          '[[ACTION:confirm_load_generated_plan|Charger ce plan dans l’éditeur 2D/3D]]'
        ].filter(Boolean);
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Erreur lors de la génération du plan : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function confirmLoadGeneratedPlan() {
      if (isClientPortalMode() || !pendingGeneratedPlan?.project) {
        pushSystemAssistantMessage('Aucun plan généré en attente. Décrivez d’abord un programme pour générer un avant-projet.');
        return false;
      }
      const { brief, project } = pendingGeneratedPlan;
      if (detectPage() === 'editor' && win.EditorAPI) {
        const targetSlug = (getActiveSlug() || detectProjectSlug() || '').trim();
        const revTag = targetSlug
          ? await createSafetyRevisionBeforeMutation(targetSlug, 'Avant chargement avant-projet IA')
          : null;
        const ok = applyProjectToEditorWithUndo(project, 'Avant-projet chargé dans l’éditeur (Ctrl+Z pour annuler)');
        if (ok) {
          pendingGeneratedPlan = null;
          const revNote = revTag ? ` (révision **${revTag}** sauvegardée)` : '';
          pushSystemAssistantMessage(
            `**Plan 2D + maquette 3D chargés dans l’éditeur**${revNote}. Utilisez **Ctrl+Z** à tout moment pour revenir au tracé précédent.\n\n[[ACTION:auto_furnish|Meubler automatiquement]]\n[[ACTION:view_split|Passer en vue 2D + 3D]]`
          );
        }
        return ok;
      }
      // Hors éditeur (accueil / studio / visite 3D) : crée le dossier sur le serveur et ouvre l'éditeur
      try {
        const res = await fetch('api/ai/generate-plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brief, saveAsNew: true })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok || !data.savedSlug) {
          throw new Error(data.error || `Erreur HTTP ${res.status}`);
        }
        pendingGeneratedPlan = null;
        win.location.href = `editor.html?project=${encodeURIComponent(data.savedSlug)}`;
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Impossible de créer le nouveau dossier : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function runPlanPatchFlow(rawSlug, instructionParam) {
      if (isClientPortalMode()) return false;
      const instruction = String(instructionParam || '').trim();
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      const liveProject = getCompactLiveProject();
      if (!instruction) {
        pushSystemAssistantMessage('Précisez la modification souhaitée (ex. « Passe la hauteur sous plafond à 3,10 m », « Ajoute une pergola 4×3 m », « Agrandis les fenêtres de 25 % »).');
        return false;
      }
      if (!liveProject && !slug) {
        pushSystemAssistantMessage('Ouvrez un dossier ou tracez un plan dans l’éditeur avant d’appliquer une modification géométrique.');
        return false;
      }
      try {
        const res = await fetch('api/ai/plan-patch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: liveProject || undefined, slug: slug || undefined, instruction })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          pushSystemAssistantMessage(`Modification non préparée : ${data.error || `erreur HTTP ${res.status}`}.`, true);
          return false;
        }
        const actions = win.AssistantActions;
        const proposalCheck = actions?.validateCopilotProposal?.(data.proposal);
        if (!proposalCheck?.ok || !data.patchedProject || !Array.isArray(data.changes)) {
          pushSystemAssistantMessage('Réponse du moteur refusée : le contrat JSON versionné ou sa simulation est absent/invalide. Aucune action n’a été appliquée.', true);
          return false;
        }
        if (data.noOp || !data.changes.length) {
          pushSystemAssistantMessage(`Aucune modification directe à appliquer pour « ${instruction} ». Le projet n’a pas été modifié.`);
          return false;
        }
        pendingPlanPatch = {
          slug,
          proposal: data.proposal,
          patchedProject: data.patchedProject,
          changes: data.changes,
          simulation: data.simulation || null,
          requiresStructuralConfirmation: Boolean(data.requiresStructuralConfirmation)
        };
        const delta = data.simulation?.diagnostics?.delta;
        const added = Array.isArray(delta?.added) ? delta.added : [];
        const resolved = Array.isArray(delta?.resolved) ? delta.resolved : [];
        const lines = [
          '**Aperçu simulé — proposition JSON v1**',
          `Révision de base : \`${data.proposal.baseRevision}\` · ID : \`${data.proposal.proposalId}\``,
          ...data.changes.map(change => `- ${change}`),
          `\nRevalidation avant/après : ${added.length} constat(s) ajouté(s), ${resolved.length} résolu(s).`,
          ...added.slice(0, 5).map(finding => `- Nouveau ${finding.severity} · ${finding.code} : ${finding.evidence?.message || ''}`),
          ...resolved.slice(0, 5).map(finding => `- Résolu · ${finding.code} : ${finding.evidence?.message || ''}`),
          data.requiresStructuralConfirmation ? '\n⚠️ Modification structurelle : une seconde confirmation explicite sera demandée.' : '',
          '\nPré-vérification de maquette uniquement — aucune certification réglementaire n’est délivrée.',
          'Confirmez pour appliquer le résultat revalidé (**Ctrl+Z** restaure tout le projet multiniveau) :',
          '[[ACTION:confirm_apply_plan_patch|Vérifier et appliquer la proposition]]'
        ].filter(Boolean);
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Impossible de calculer la modification : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function createSafetyRevisionBeforeMutation(slug, label) {
      if (isClientPortalMode() || !slug) return null;
      try {
        const snap = (detectPage() === 'editor' && win.EditorAPI?.toProjectJson)
          ? win.EditorAPI.toProjectJson()
          : null;
        const body = { label: String(label || 'Instantané avant modification IA').slice(0, 80), note: 'Point de restauration automatique créé par ArchiCam AI' };
        if (snap) body.snapshot = snap;
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/revisions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        return res.ok && data?.item ? (data.item.tag || data.item.version || 'V*') : null;
      } catch {
        return null;
      }
    }

    async function confirmApplyPlanPatch() {
      if (isClientPortalMode() || !pendingPlanPatch?.proposal) {
        pushSystemAssistantMessage('Aucune proposition JSON v1 en attente de confirmation.');
        return false;
      }
      const { slug, proposal } = pendingPlanPatch;
      const actions = win.AssistantActions;
      const proposalCheck = actions?.validateCopilotProposal?.(proposal);
      if (!proposalCheck?.ok || typeof actions?.computeBaseRevision !== 'function' || typeof actions?.simulateCopilotProposal !== 'function') {
        pendingPlanPatch = null;
        pushSystemAssistantMessage('Contrat de proposition invalide ou moteur de validation absent. Aucune mutation effectuée ; relancez le diagnostic.', true);
        return false;
      }

      const editorApi = detectPage() === 'editor' ? win.EditorAPI : null;
      let currentProject = null;
      const targetSlug = (slug || getActiveSlug() || detectProjectSlug() || '').trim();
      try {
        if (editorApi && typeof editorApi.toProjectJson === 'function') {
          currentProject = editorApi.toProjectJson();
        } else if (targetSlug) {
          const res = await fetch(`projects/${encodeURIComponent(targetSlug)}/project.json`, { cache: 'no-store' });
          if (!res.ok) throw new Error(`Lecture du projet impossible (${res.status}).`);
          currentProject = await res.json();
        }
      } catch (error) {
        pushSystemAssistantMessage(`Impossible de relire le projet avant application : ${error.message || 'erreur réseau'}. Aucune mutation effectuée.`, true);
        return false;
      }
      if (!currentProject || typeof currentProject !== 'object') {
        pushSystemAssistantMessage('Projet courant introuvable. La proposition n’a pas été appliquée ; rechargez le projet et relancez le diagnostic.', true);
        return false;
      }

      let currentRevision;
      try { currentRevision = await actions.computeBaseRevision(currentProject); }
      catch (error) {
        pendingPlanPatch = null;
        pushSystemAssistantMessage(`Révision du projet non vérifiable : ${error.message || 'SHA-256 indisponible'}. Proposition refusée sans mutation ; relancez le diagnostic.`, true);
        return false;
      }
      if (currentRevision !== proposal.baseRevision) {
        pendingPlanPatch = null;
        pushSystemAssistantMessage('Règle proposal.stale : le projet a changé depuis la proposition. Elle est refusée sans mutation ; relancez le diagnostic pour obtenir une nouvelle proposition.', true);
        return false;
      }

      const diagnose = win.ArchitectCopilot?.diagnoseProject;
      const revalidated = await actions.simulateCopilotProposal(currentProject, proposal, { diagnoseProject: diagnose });
      if (!revalidated.ok) {
        pendingPlanPatch = null;
        pushSystemAssistantMessage(`${revalidated.error || `Règle ${revalidated.failedRule || 'revalidation.failed'} : revalidation refusée`}. Aucune mutation effectuée ; relancez le diagnostic après correction.`, true);
        return false;
      }

      const structural = actions.requiresStructuralConfirmation(proposal.operations);
      if (structural) {
        if (proposal.constraints?.requireStructuralConfirmation !== true) {
          pendingPlanPatch = null;
          pushSystemAssistantMessage('Règle proposal.structural_confirmation : consentement structurel absent. Aucune mutation effectuée.', true);
          return false;
        }
        const operationNames = [...new Set(proposal.operations.filter(operation => actions.STRUCTURAL_OPERATIONS.has(operation.type)).map(operation => operation.type))].join(', ');
        const ask = win.ConfirmDialog?.ask;
        let accepted = false;
        if (typeof ask === 'function') {
          accepted = await ask.call(win.ConfirmDialog, {
            title: 'Confirmation structurelle explicite',
            eyebrow: 'ARCHICAM STUDIO · COPILOTE',
            message: `Vous confirmez les opérations structurelles suivantes : ${operationNames || 'modification du bâti'} ?`,
            detail: 'La proposition a été simulée et revalidée. Cette pré-vérification ne constitue pas une certification réglementaire ni une validation par un architecte.',
            confirmLabel: 'Confirmer la modification structurelle',
            cancelLabel: 'Annuler',
            tone: 'danger'
          });
        } else if (typeof win.confirm === 'function') {
          accepted = win.confirm(`Confirmer explicitement les opérations structurelles : ${operationNames} ?`);
        }
        if (!accepted) {
          pushSystemAssistantMessage('Modification structurelle non confirmée : aucun changement appliqué.');
          return false;
        }
      }

      const revTag = targetSlug
        ? await createSafetyRevisionBeforeMutation(targetSlug, `Avant patch IA : ${String(proposal.summary || 'maquette').slice(0, 48)}`)
        : null;
      const revNote = revTag ? ` (point de restauration **${revTag}** enregistré automatiquement)` : '';
      if (editorApi) {
        const ok = applyProjectToEditorWithUndo(revalidated.project, 'Modification appliquée par ArchiCam AI (Ctrl+Z pour annuler)');
        if (ok) {
          pendingPlanPatch = null;
          pushSystemAssistantMessage(`**Modification appliquée dans l’éditeur 2D/3D**${revNote}. L’historique conserve le projet complet multiniveau et ses métadonnées : **Ctrl+Z** pour annuler.\n\n[[ACTION:save_project|Enregistrer le dossier]]\n[[ACTION:open_revisions|Voir le journal des révisions]]`);
        }
        return ok;
      }
      if (!targetSlug) {
        pushSystemAssistantMessage('Ouvrez l’éditeur 2D/3D pour appliquer cette modification sur un brouillon.');
        return false;
      }
      try {
        const res = await fetch('api/save-project', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug: targetSlug, project: revalidated.project, expectedBaseRevision: proposal.baseRevision })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          if (res.status === 409) {
            pendingPlanPatch = null;
            throw new Error('Règle proposal.stale : le dossier a été modifié sur le serveur ; proposition refusée sans mutation, relancez le diagnostic.');
          }
          throw new Error(data.error || `Erreur HTTP ${res.status}`);
        }
        pendingPlanPatch = null;
        pushSystemAssistantMessage(
          `**Modification revalidée et enregistrée sur le dossier ${targetSlug}**${revNote}. Pré-vérification de maquette uniquement, sans certification réglementaire.\n\n[[ACTION:view_2d|Ouvrir dans l’éditeur 2D/3D]]\n[[ACTION:view_3d|Voir la visite 3D]]\n[[ACTION:open_ai_studio:repro|Vérifier la reproductibilité IA]]`
        );
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Échec de l’application : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function runComplianceAutoFixFlow(rawSlug) {
      if (isClientPortalMode()) return false;
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (!slug) {
        pushSystemAssistantMessage('Ouvrez un dossier projet avant de lancer la correction automatique PMR / RE2020.');
        return false;
      }
      try {
        const liveProject = getCompactLiveProject();
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/compliance-autofix`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: liveProject || undefined, apply: false })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          pushSystemAssistantMessage(`Analyse PMR / RE2020 impossible : ${data.error || `erreur HTTP ${res.status}`}.`, true);
          return false;
        }
        if (!data.fixedCount) {
          const m = data.after || {};
          pushSystemAssistantMessage(
            `**Conformité PMR / RE2020 — ${slug} : aucune correction géométrique requise.**\n- Hauteur sous plafond : **${m.wallHeight ?? '—'} m** (min. 2,20 m)\n- Portes < 0,90 m : **${m.narrowDoors ?? 0}**\n- Ratio vitrage RE2020 : **${m.glazingRatioPct ?? '—'} %** (cible ≥ 16,7 %)`
          );
          return true;
        }
        pendingComplianceFix = { slug, patchedProject: data.patchedProject, fixes: data.fixes, before: data.before, after: data.after };
        const lines = [
          `**Correction automatique PMR / RE2020 prête — ${slug}**`,
          `- **Avant** : HSP ${data.before?.wallHeight ?? '—'} m · ${data.before?.narrowDoors ?? 0} porte(s) < 0,90 m · vitrage ${data.before?.glazingRatioPct ?? '—'} %`,
          `- **Après** : HSP ${data.after?.wallHeight ?? '—'} m · ${data.after?.narrowDoors ?? 0} porte(s) < 0,90 m · vitrage ${data.after?.glazingRatioPct ?? '—'} %`,
          '\n**Corrections proposées :**',
          ...(data.fixes || []).map(f => `- ${f}`),
          '\n[[ACTION:confirm_apply_compliance_fix|Appliquer les corrections PMR / RE2020]]'
        ];
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Impossible d’analyser la conformité : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function confirmApplyComplianceFix() {
      if (isClientPortalMode() || !pendingComplianceFix?.patchedProject) {
        pushSystemAssistantMessage('Aucune correction PMR / RE2020 en attente.');
        return false;
      }
      const { slug, patchedProject } = pendingComplianceFix;
      const targetSlug = (slug || getActiveSlug() || detectProjectSlug() || '').trim();
      const revTag = targetSlug
        ? await createSafetyRevisionBeforeMutation(targetSlug, 'Avant auto-fix PMR / RE2020')
        : null;
      const revNote = revTag ? ` (révision **${revTag}** sauvegardée)` : '';

      if (detectPage() === 'editor' && win.EditorAPI) {
        const ok = applyProjectToEditorWithUndo(patchedProject, 'Corrections PMR / RE2020 appliquées (Ctrl+Z pour annuler)');
        if (ok) {
          pendingComplianceFix = null;
          pushSystemAssistantMessage(`**Corrections PMR & RE2020 appliquées sur le plan actif**${revNote} (annulables avec **Ctrl+Z**).\n\n[[ACTION:save_project|Enregistrer le dossier]]\n[[ACTION:run_compliance|Relancer le contrôle complet]]`);
        }
        return ok;
      }
      try {
        const res = await fetch(`api/projects/${encodeURIComponent(targetSlug)}/compliance-autofix`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apply: true })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || `Erreur HTTP ${res.status}`);
        pendingComplianceFix = null;
        pushSystemAssistantMessage(`**Corrections PMR / RE2020 enregistrées dans ${targetSlug}**${revNote}.\n\n[[ACTION:view_2d|Vérifier dans l’éditeur 2D/3D]]`);
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Échec de l’enregistrement des corrections : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    // --- NOUVEAUX FLUX LOT 1 & LOT 3 : Studio IA 7 onglets, Bible de Style, VLM 5 pts, Caméras canoniques, PV, Film HD, Comparaison multi-projets ---
    function openAiStudioTabFlow(rawSlug, rawTab) {
      if (isClientPortalMode()) return false;
      const tab = studioTabs.has(String(rawTab || '').trim()) ? String(rawTab).trim() : 'repro';
      if (typeof win.__archicamOpenAiStudio === 'function') {
        win.__archicamOpenAiStudio(tab);
        return true;
      }
      const targetSlug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      win.location.href = buildCrossPageUrl('index.html', targetSlug, 'open_ai_studio', tab);
      return true;
    }

    async function runSyncStyleBibleFlow(rawSlug) {
      if (isClientPortalMode()) return false;
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (!slug) {
        pushSystemAssistantMessage('Ouvrez un dossier projet pour consulter ou synchroniser sa Bible de Style.');
        return false;
      }
      try {
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/style-bible`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || `Erreur HTTP ${res.status}`);
        const sb = data.styleBible || {};
        const camCount = Array.isArray(sb.cameras) ? sb.cameras.length : 0;
        const lines = [
          `**Bible de Style — ${sb.paletteName || slug}**`,
          `- **Version Bible** : \`${data.version || '—'}\` · **Version plan** : \`${data.planVersion || '—'}\` · **Caméras canoniques** : ${camCount}`,
          `- **Façades** : ${sb.facadeFinish || sb.facade || 'enduit chaux blanc chaud'}`,
          `- **Bois & Sols** : ${sb.woodTone || sb.wood || 'teck naturel'} · ${sb.floorFinish || sb.floor || 'travertin adouci'}`,
          `- **Lumière** : ${sb.lightingMood || sb.lighting || 'lumière équatoriale douce'}`,
          '\n[[ACTION:open_ai_studio:repro|Modifier dans Stabilité & Reproductibilité]]',
          '[[ACTION:run_semantic_check|Lancer le contrôle VLM 5 points]]'
        ];
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Impossible de lire la Bible de Style : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function runSemanticCheckFlow(rawSlug, targetFileParam) {
      if (isClientPortalMode()) return false;
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (!slug) {
        pushSystemAssistantMessage('Ouvrez un dossier projet avant de lancer un contrôle sémantique VLM 5 points.');
        return false;
      }
      try {
        let mediaRes = await fetch(`api/gallery/media?project=${encodeURIComponent(slug)}`, { cache: 'no-store' });
        const media = await mediaRes.json().catch(() => ({}));
        const images = Array.isArray(media?.images) ? media.images : [];
        const targetParam = String(targetFileParam || '').trim();
        const targetItem = (targetParam
          ? images.find(it => it && (it.id === targetParam || it.file === targetParam))
          : [...images].reverse().find(it => it && (it.ai || it.model || /photor|ia|serena|veranda/i.test(String(it.id || '')))))
          || images[images.length - 1];

        if (!targetItem || !targetItem.file) {
          pushSystemAssistantMessage('Aucun rendu IA trouvé dans la galerie de ce dossier pour le contrôle VLM 5 points.\n\n[[ACTION:open_ai_studio:repro|Ouvrir Stabilité & Reproductibilité]]');
          return false;
        }
        const refImage = targetItem.sourceRender || targetItem.reference || targetItem.baseRender || (Array.isArray(media?.renders) && media.renders[0]) || '';
        const res = await fetch('api/ai/semantic-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project: slug,
            generatedUrl: targetItem.file,
            referenceUrl: refImage || targetItem.file,
            label: targetItem.label || targetItem.id || 'Rendu IA',
            shotId: targetItem.id || ''
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = data.error || `Erreur HTTP ${res.status}`;
          pushSystemAssistantMessage(`**Contrôle sémantique VLM indisponible** (${msg}). Vous pouvez aussi lancer et suivre les vérifications depuis l’onglet dédié :\n\n[[ACTION:open_ai_studio:repro|Ouvrir Stabilité & Reproductibilité]]`);
          return false;
        }
        const issues = Array.isArray(data.issues) && data.issues.length ? data.issues : [];
        const lines = [
          `**Contrôle sémantique VLM 5 points — ${targetItem.label || targetItem.id}**`,
          `- **Verdict** : ${data.verdict || (data.pass ? 'PASS' : 'FAIL')} · **Score** : ${data.score ?? '—'}/100`,
          ...(issues.length ? issues.slice(0, 5).map(i => `- Point à corriger : ${i}`) : ['- Aucune hallucination structurelle détectée sur les 5 critères (façades, ouvertures, toiture, niveaux, garde-corps).']),
          '\n[[ACTION:open_ai_studio:repro|Voir le tableau Reproductibilité]]',
          '[[ACTION:resolve_document_safety|Synchroniser Porte E & cartouche]]'
        ];
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Contrôle sémantique VLM interrompu : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function runCanonicalSuiteFlow(rawSlug) {
      if (isClientPortalMode()) return false;
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (detectPage() !== 'viewer' || !win.__archicamRenderStudio || typeof win.__archicamRenderStudio.captureCanonicalSuite !== 'function') {
        win.location.href = buildCrossPageUrl('index.html', slug, 'capture_canonical_suite', '');
        return true;
      }
      try {
        pushSystemAssistantMessage('**Capture de la suite de caméras canoniques 3D en cours…** (contrôle preflight anti-écrêtage inclus)');
        const suite = await win.__archicamRenderStudio.captureCanonicalSuite(win.HOUSE_DATA || {}, { width: 1280, height: 720 });
        const items = Array.isArray(suite) ? suite : (suite?.shots || []);
        const okCount = items.filter(it => it && it.preflight?.ok !== false).length;
        const lines = [
          `**Suite de caméras canoniques prête (${items.length} vue(s), ${okCount} preflight OK)**`,
          ...items.slice(0, 6).map(it => `- **${it.label || it.id}** : ${it.preflight?.ok === false ? `vigilance (${it.preflight.reason || 'cadrage'})` : 'cadrage & contraste validés'}`),
          '\n[[ACTION:open_ai_studio:repro|Ouvrir Stabilité & Reproductibilité]]',
          '[[ACTION:open_gallery|Ouvrir la Galerie de vues]]'
        ];
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Capture canonique impossible : ${err.message || 'scène 3D indisponible'}.`, true);
        return false;
      }
    }

    async function runExportValidationPvFlow(rawSlug) {
      if (isClientPortalMode()) return false;
      const pvBtn = win.document.querySelector('[data-export-pv], #btn-export-pv, .cd-pv-btn');
      if (pvBtn && !pvBtn.hidden && !pvBtn.disabled) {
        pvBtn.click();
        return true;
      }
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (detectPage() !== 'viewer') {
        win.location.href = buildCrossPageUrl('index.html', slug, 'export_validation_pv', '');
        return true;
      }
      pushSystemAssistantMessage('Ouvrez le panneau **Décisions / Annotations client** dans la visite 3D pour sélectionner une proposition et générer son **PV de validation PDF**.\n\n[[ACTION:open_annotations|Ouvrir les annotations client]]\n[[ACTION:open_meeting|Passer en mode Réunion client]]');
      return true;
    }

    async function runPlayHeroFilmFlow(rawSlug) {
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (!slug) {
        pushSystemAssistantMessage('Ouvrez un dossier projet pour lire son film architectural HD.');
        return false;
      }
      try {
        const res = await fetch(`api/gallery/media?project=${encodeURIComponent(slug)}`, { cache: 'no-store' });
        const media = await res.json().catch(() => ({}));
        const videos = Array.isArray(media?.videos) ? media.videos : [];
        const hero = [...videos].reverse().find(v => /film-realiste/i.test(String(v?.id || '')) || /FFmpeg/i.test(String(v?.generator || '')) || /\.mp4$/i.test(String(v?.file || ''))) || videos[videos.length - 1];
        if (!hero) {
          pushSystemAssistantMessage('Aucun film architectural HD MP4 n’est encore enregistré pour ce dossier.\n\n[[ACTION:open_ai_studio:transition|Créer un film dans Studio IA]]\n[[ACTION:export_video|Exporter une vidéo 3D]]');
          return false;
        }
        if (detectPage() === 'viewer') {
          const gBtn = win.document.getElementById('btn-renders');
          if (gBtn) gBtn.click();
        }
        pushSystemAssistantMessage(`**Film architectural HD disponible** : *${hero.label || hero.id || 'Film HD MP4'}*${hero.duration ? ` (${hero.duration} s)` : ''}.\n\n[[ACTION:open_meeting|Visionner en mode Réunion client]]\n[[ACTION:open_gallery|Ouvrir la Galerie média]]`);
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Impossible de charger le film HD : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function runCompareProjectsFlow(rawSlug, param) {
      if (isClientPortalMode()) return false;
      const parts = String(param || '').split(/[,;|]/).map(s => s.trim()).filter(Boolean);
      let slugA = parts[0] || (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      let slugB = parts[1] || '';

      if (!slugA || !slugB) {
        try {
          const listRes = await fetch('api/projects', { cache: 'no-store' });
          const listData = await listRes.json().catch(() => ({}));
          const all = Array.isArray(listData?.projects) ? listData.projects.map(p => p.slug || p.id).filter(Boolean) : [];
          if (!slugA) slugA = all[0] || '';
          if (!slugB) slugB = all.find(s => s.toLowerCase() !== slugA.toLowerCase()) || '';
        } catch { /* ignore */ }
      }

      if (!slugA || !slugB || slugA.toLowerCase() === slugB.toLowerCase()) {
        pushSystemAssistantMessage('Il faut au moins deux dossiers distincts dans le cabinet pour établir un tableau comparatif.');
        return false;
      }

      try {
        const res = await fetch(`api/projects/compare?a=${encodeURIComponent(slugA)}&b=${encodeURIComponent(slugB)}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok || !Array.isArray(data.projects) || data.projects.length < 2) {
          throw new Error(data.error || `Erreur HTTP ${res.status}`);
        }
        const [a, b] = data.projects;
        const d = data.deltas || {};
        const fmtMoney = (n, cur = 'FCFA') => (n != null ? `${Math.round(n).toLocaleString('fr-FR')} ${cur}` : '—');
        const fmtDelta = (n, unit = '') => {
          if (n == null) return '—';
          const sign = n > 0 ? '+' : '';
          return `${sign}${Math.round(n).toLocaleString('fr-FR')}${unit ? ` ${unit}` : ''}`;
        };
        const lines = [
          `**Comparatif Multi-Projets : ${a.name} vs ${b.name}**`,
          `- **Surface habitable** : ${a.habitableM2 ?? '—'} m² vs ${b.habitableM2 ?? '—'} m² *(écart : ${d.areaDeltaM2 != null ? `${d.areaDeltaM2 > 0 ? '+' : ''}${d.areaDeltaM2} m²` : '—'})*`,
          `- **Programme** : ${a.roomsCount} pièces (${a.wallsCount} murs, HSP ${a.wallHeight} m) vs ${b.roomsCount} pièces (${b.wallsCount} murs, HSP ${b.wallHeight} m)`,
          `- **Confort bioclimatique** : ${a.bioclimaticScore ?? '—'}/100 (vitrage ${a.glazingRatioPct ?? '—'} %) vs ${b.bioclimaticScore ?? '—'}/100 (vitrage ${b.glazingRatioPct ?? '—'} %)`,
          `- **Budget estimatif** : ${fmtMoney(a.estimateTotalFcfa, a.currency)} (${fmtMoney(a.estimatePerM2Fcfa, a.currency)}/m²) vs ${fmtMoney(b.estimateTotalFcfa, b.currency)} (${fmtMoney(b.estimatePerM2Fcfa, b.currency)}/m²) *(écart : ${fmtDelta(d.budgetDeltaFcfa, a.currency)})*`,
          `- **Reproductibilité & Porte E** : ${a.eligibleAi}/${a.totalAi} IA conformes${a.staleAi ? ` (${a.staleAi} obsolète)` : ''} · ${a.hasHeroFilm ? 'Film HD' : 'Sans film'} **vs** ${b.eligibleAi}/${b.totalAi} IA conformes${b.staleAi ? ` (${b.staleAi} obsolète)` : ''} · ${b.hasHeroFilm ? 'Film HD' : 'Sans film'}`,
          '\n[[ACTION:open_ai_studio:repro|Tableau Stabilité & Reproductibilité]]',
          '[[ACTION:open_index|Ouvrir l’index des dossiers]]'
        ];
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Comparaison impossible : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function runEditorialBriefFlow(rawSlug) {
      if (isClientPortalMode()) return false;
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (!slug) {
        pushSystemAssistantMessage('Ouvrez un dossier projet pour rédiger et injecter son sous-titre, son parti architectural et sa description.');
        return false;
      }
      try {
        const liveProject = getCompactLiveProject();
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/editorial-brief`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'preview', project: liveProject || undefined })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok || !data.draft) {
          pushSystemAssistantMessage(`Rédaction éditoriale impossible : ${data.error || `erreur HTTP ${res.status}`}.`, true);
          return false;
        }
        pendingEditorialDraft = { slug, draft: data.draft };
        const lines = [
          `**Proposition éditoriale prête pour ${slug}**`,
          `- **Sous-titre** : ${data.draft.subtitle || '—'}`,
          `- **Parti architectural** : ${data.draft.parti || '—'}`,
          `- **Description** : ${data.draft.description || '—'}`,
          '\n*Les mentions légales du cartouche (maître d’ouvrage, localisation, phase, indice, date) ne sont jamais modifiées.*',
          '\n[[ACTION:confirm_inject_editorial_brief|Injecter dans le dossier & les PDF]]'
        ];
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Impossible de préparer la notice éditoriale : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function confirmInjectEditorialBrief() {
      if (isClientPortalMode() || !pendingEditorialDraft?.draft) {
        pushSystemAssistantMessage('Aucun texte éditorial en attente d’injection.');
        return false;
      }
      const { slug, draft } = pendingEditorialDraft;
      try {
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/editorial-brief`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'apply', draft })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || `Erreur HTTP ${res.status}`);

        // Synchronise immédiatement l'éditeur en mémoire si ouvert sur ce dossier
        const api = win.EditorAPI;
        if (detectPage() === 'editor' && api?.S?.p) {
          if (typeof api.commit === 'function') api.commit();
          if (!api.S.p.meta || typeof api.S.p.meta !== 'object') api.S.p.meta = {};
          if (draft.subtitle) api.S.p.meta.subtitle = draft.subtitle;
          if (draft.parti) api.S.p.meta.parti = draft.parti;
          if (draft.description) api.S.p.meta.description = draft.description;
          if (typeof api.refreshPanel === 'function') api.refreshPanel();
          if (typeof api.draw === 'function') api.draw();
          if (typeof api.toast === 'function') api.toast('Sous-titre, parti architectural et description injectés');
        }

        pendingEditorialDraft = null;
        pushSystemAssistantMessage(
          `**Textes éditoriaux injectés dans ${slug}.** Ils alimenteront immédiatement la page de couverture, l’APS Auto PDF et le dossier APD.\n\n[[ACTION:generate_aps|Générer APS Auto PDF]]\n[[ACTION:generate_catalog|Catalogue Premium PDF]]`
        );
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Échec de l’injection éditoriale : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    async function runCreateAbVariantsFlow(rawSlug) {
      if (isClientPortalMode()) return false;
      const slug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      if (!slug) {
        pushSystemAssistantMessage('Ouvrez un dossier projet avant de créer automatiquement les Variantes A et B.');
        return false;
      }
      try {
        const liveProject = getCompactLiveProject();
        const res = await fetch(`api/projects/${encodeURIComponent(slug)}/generate-ab-variants`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: liveProject || undefined })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          pushSystemAssistantMessage(`Création des variantes A/B impossible : ${data.error || `erreur HTTP ${res.status}`}.`, true);
          return false;
        }
        const mA = data.variantA?.metrics || {};
        const mB = data.variantB?.metrics || {};
        const delta = data.delta || {};
        const sign = (delta.budgetFCFA || 0) >= 0 ? '+' : '';
        const lines = [
          `**Variantes A & B créées et enregistrées — ${slug}**`,
          `- **${data.variantA?.label || 'Variante A'}** : ${mA.habitableM2 ?? '—'} m² hab., HSP ${mA.wallHeight ?? '—'} m · **~${Math.round(mA.budgetFCFA || 0).toLocaleString('fr-FR')} FCFA**`,
          `- **${data.variantB?.label || 'Variante B'}** : ${mB.habitableM2 ?? '—'} m² hab.${mB.annexM2 ? ` + ${mB.annexM2} m² annexes` : ''}, HSP ${mB.wallHeight ?? '—'} m · **~${Math.round(mB.budgetFCFA || 0).toLocaleString('fr-FR')} FCFA**`,
          `- **Écart B vs A** : **${sign}${Math.round(delta.budgetFCFA || 0).toLocaleString('fr-FR')} FCFA** (${sign}${delta.budgetPct ?? 0} %)${delta.wallHeightDeltaM ? ` · HSP +${delta.wallHeightDeltaM} m` : ''}`,
          '\n[[ACTION:open_variants|Ouvrir le Comparateur A / B]]\n[[ACTION:open_meeting|Présenter en mode Réunion]]'
        ];
        pushSystemAssistantMessage(lines.join('\n'));
        return true;
      } catch (err) {
        pushSystemAssistantMessage(`Erreur lors de la création des variantes A/B : ${err.message || 'erreur réseau'}.`, true);
        return false;
      }
    }

    return {
      runDocumentSafetyPass,
      saveRevisionSnapshot,
      applyProjectToEditorWithUndo,
      runGeneratePlanBriefFlow,
      confirmLoadGeneratedPlan,
      runPlanPatchFlow,
      confirmApplyPlanPatch,
      runComplianceAutoFixFlow,
      confirmApplyComplianceFix,
      openAiStudioTabFlow,
      runSyncStyleBibleFlow,
      runSemanticCheckFlow,
      runCanonicalSuiteFlow,
      runExportValidationPvFlow,
      runPlayHeroFilmFlow,
      runCompareProjectsFlow,
      runEditorialBriefFlow,
      confirmInjectEditorialBrief,
      runCreateAbVariantsFlow
    };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.AssistantFlows = AssistantFlows;
if (typeof module !== 'undefined') module.exports = AssistantFlows;
