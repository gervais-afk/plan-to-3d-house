/**
 * CHAÎNE COMPLÈTE DE L'ASSISTANT (js/aiAssistant.js) : carte « Conception → Dossier » dans le fil.
 *
 * Six étapes, dans l'éditeur : 1. conception (brief → plan, ou plan actif) · 2. meublage automatique ·
 * 3. conformité PMR / RE2020 et notice · 4. enregistrement du dossier et révision datée ·
 * 5. sécurité Porte E et jalon cartouche (mentions légales demandées, jamais inventées) ·
 * 6. livrables cochés : APS, devis (PDF + .xlsx), cahier A3, catalogue, dossier APD.
 * Bouton Stopper entre deux étapes, retour au plan d'avant la chaîne en un clic.
 * Hors éditeur, la consigne est confiée à l'éditeur (sessionStorage + ?autoAction=run_studio_pipeline).
 *
 * Fabrique à dépendances : le navigateur (win, fetch) et l'état du chat (dossier actif, fenêtre,
 * fil des messages, actions agent) sont passés à create(), ce qui la rend testable sous Node.
 */
const AssistantPipeline = (() => {
  /**
   * @param {object} deps
   * @param {Window} deps.win                       EditorAPI, EditorPremiumAPI, document, location, history, stockages
   * @param {Function} deps.fetch
   * @param {Function} deps.isClientPortalMode      vrai pour un invité du portail : la chaîne ne s'ouvre pas
   * @param {Function} deps.detectPage
   * @param {Function} deps.detectProjectSlug
   * @param {Function} deps.getActiveSlug           dossier actif du chat
   * @param {Function} deps.setActiveSlug           appelé quand la chaîne enregistre un nouveau dossier
   * @param {Function} deps.getCompactLiveProject
   * @param {Function} deps.applyProjectToEditorWithUndo (projet, message) — js/assistantFlows.js
   * @param {Function} deps.buildCrossPageUrl
   * @param {Function} deps.ensureDrawer            construit la fenêtre du chat si besoin
   * @param {Function} deps.openDrawer
   * @param {Function} deps.isDrawerOpen
   * @param {Function} deps.getMessagesEl           fil des messages (où la carte est ajoutée)
   * @param {Function} deps.runAgentAction          (id, dossier) — actions du catalogue, après la chaîne
   * @param {string} deps.pipelineKey               clé sessionStorage de la consigne confiée à l'éditeur
   */
  function create(deps) {
    const required = ['win', 'fetch', 'isClientPortalMode', 'detectPage', 'detectProjectSlug', 'getActiveSlug', 'setActiveSlug',
      'getCompactLiveProject', 'applyProjectToEditorWithUndo', 'buildCrossPageUrl', 'ensureDrawer', 'openDrawer',
      'isDrawerOpen', 'getMessagesEl', 'runAgentAction', 'pipelineKey'];
    const missing = required.filter(k => !deps || deps[k] == null);
    if (missing.length) throw new Error(`AssistantPipeline : dépendances manquantes (${missing.join(', ')})`);
    const {
      win, fetch, isClientPortalMode, detectPage, detectProjectSlug, getActiveSlug, setActiveSlug,
      getCompactLiveProject, applyProjectToEditorWithUndo, buildCrossPageUrl, ensureDrawer, openDrawer,
      isDrawerOpen, getMessagesEl, runAgentAction, pipelineKey
    } = deps;

    function sleepMs(ms) {
      return new Promise(resolve => win.setTimeout(resolve, ms));
    }

    // Les modules d'export (costEstimate.js, xlsxExport.js, planBook.js) déclarent leur API en `const`
    // de portée globale : la liaison est lexicale et ne crée aucune propriété sur `window`.
    // On résout donc d'abord l'identifiant global, puis, à défaut, la propriété de `window`.
    const GLOBAL_LIB_RESOLVERS = {
      CostEstimate: () => (typeof CostEstimate !== 'undefined' ? CostEstimate : null),
      XlsxExport: () => (typeof XlsxExport !== 'undefined' ? XlsxExport : null),
      PlanBook: () => (typeof PlanBook !== 'undefined' ? PlanBook : null)
    };

    function resolveGlobalLib(name) {
      const resolver = GLOBAL_LIB_RESOLVERS[name];
      if (resolver) {
        try {
          const lexical = resolver();
          if (lexical) return lexical;
        } catch { /* liaison globale non déclarée sur cette page */ }
      }
      try {
        return win[name] || null;
      } catch {
        return null;
      }
    }

    function makePipelineSlug(project, fallbackSlug) {
      const raw = String(fallbackSlug || project?.meta?.slug || project?.meta?.name || 'projet-atelier')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
      return raw || `projet-${Date.now().toString(36).slice(-5)}`;
    }

    function openStudioPipelineCard(rawSlug, briefParam = '', opts = {}) {
      if (isClientPortalMode()) return false;
      const initialSlug = (rawSlug || getActiveSlug() || detectProjectSlug() || '').trim();
      const initialBrief = String(briefParam || '').trim();
      const defaultOutputs = {
        aps: opts.outputs?.aps !== false,
        estimate: opts.outputs?.estimate !== false,
        planbook: opts.outputs?.planbook !== false,
        catalog: opts.outputs?.catalog !== false,
        // Le dossier APD / Permis reste décoché par défaut : il suppose toutes les pièces PC-01 → PC-08 réunies.
        apd: opts.outputs?.apd === true
      };

      // Si hors éditeur 2D/3D : bascule directement vers l'onglet Conception avec reprise automatique
      if (detectPage() !== 'editor') {
        try {
          win.sessionStorage.setItem(pipelineKey, JSON.stringify({
            brief: initialBrief,
            outputs: defaultOutputs,
            autoStart: Boolean(opts.autoStart || initialBrief)
          }));
        } catch { /* ignore */ }
        win.location.href = buildCrossPageUrl('editor.html', initialSlug, 'run_studio_pipeline');
        return true;
      }

      ensureDrawer();
      if (!isDrawerOpen()) openDrawer();
      const messagesEl = getMessagesEl();

      // Si le fil est encore sur l'écran d'accueil, on garde un espace propre au-dessus de la carte
      const existingWelcome = messagesEl?.querySelector('.ai-chat-welcome');
      if (existingWelcome) existingWelcome.remove();

      const card = win.document.createElement('section');
      card.className = 'ai-pipeline-card';
      card.setAttribute('aria-label', 'Chaîne complète ArchiCam AI');

      const head = win.document.createElement('div');
      head.className = 'ai-pipeline-head';
      const titleWrap = win.document.createElement('div');
      const title = win.document.createElement('strong');
      title.textContent = 'Chaîne complète — Conception → Dossier';
      const sub = win.document.createElement('span');
      sub.className = 'ai-pipeline-sub';
      sub.textContent = 'Trace dans l’éditeur, meuble, sécurise puis génère APS, Devis (PDF + Excel), Cahier A3, Catalogue et Dossier APD.';
      titleWrap.append(title, sub);
      const undoBadge = win.document.createElement('span');
      undoBadge.className = 'ai-pipeline-badge';
      undoBadge.textContent = 'Ctrl+Z';
      head.append(titleWrap, undoBadge);

      const briefInput = win.document.createElement('textarea');
      briefInput.className = 'ai-pipeline-brief';
      briefInput.rows = 2;
      briefInput.value = initialBrief;
      briefInput.placeholder = 'Brief programme (ex. Villa plain-pied 140 m² à Douala, 3 chambres, bureau et véranda) — laissez vide pour traiter le plan actif';

      const outputsRow = win.document.createElement('div');
      outputsRow.className = 'ai-pipeline-outputs';
      const outputDefs = [
        { key: 'aps', label: 'APS Auto PDF' },
        { key: 'estimate', label: 'Devis & Métré (PDF + .xlsx)' },
        { key: 'planbook', label: 'Cahier A3 PDF' },
        { key: 'catalog', label: 'Catalogue PDF' },
        { key: 'apd', label: 'Dossier APD / Permis PDF' }
      ];
      const outputChecks = {};
      for (const def of outputDefs) {
        const lbl = win.document.createElement('label');
        lbl.className = 'ai-pipeline-check';
        const cb = win.document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(defaultOutputs[def.key]);
        outputChecks[def.key] = cb;
        const txt = win.document.createElement('span');
        txt.textContent = def.label;
        lbl.append(cb, txt);
        outputsRow.append(lbl);
      }

      const controls = win.document.createElement('div');
      controls.className = 'ai-pipeline-controls';
      const startBtn = win.document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'ai-pipeline-btn ai-pipeline-btn--primary';
      startBtn.textContent = '▶ Lancer dans l’éditeur';

      const stopPipeBtn = win.document.createElement('button');
      stopPipeBtn.type = 'button';
      stopPipeBtn.className = 'ai-pipeline-btn ai-pipeline-btn--danger';
      stopPipeBtn.textContent = '■ Stopper';
      stopPipeBtn.hidden = true;

      const undoPipeBtn = win.document.createElement('button');
      undoPipeBtn.type = 'button';
      undoPipeBtn.className = 'ai-pipeline-btn';
      undoPipeBtn.textContent = '↩ Annuler (Ctrl+Z)';
      undoPipeBtn.hidden = true;

      controls.append(startBtn, stopPipeBtn, undoPipeBtn);

      const stepDefs = [
        { id: 'design', label: '1. Conception 2D/3D dans l’éditeur' },
        { id: 'furnish', label: '2. Meublage automatique des pièces' },
        { id: 'polish', label: '3. Conformité PMR/RE2020 & notice' },
        { id: 'save', label: '4. Enregistrement dossier & révision' },
        { id: 'safety', label: '5. Sécurité Porte E & jalon cartouche' },
        { id: 'deliverables', label: '6. Production APS · Devis · Cahier · Catalogue · APD' }
      ];
      const stepList = win.document.createElement('ol');
      stepList.className = 'ai-pipeline-steps';
      const stepEls = {};
      for (const st of stepDefs) {
        const li = win.document.createElement('li');
        li.className = 'ai-pipeline-step is-idle';
        const icon = win.document.createElement('span');
        icon.className = 'ai-pipeline-step-icon';
        icon.textContent = '○';
        const body = win.document.createElement('div');
        body.className = 'ai-pipeline-step-body';
        const stTitle = win.document.createElement('strong');
        stTitle.textContent = st.label;
        const stNote = win.document.createElement('span');
        stNote.className = 'ai-pipeline-step-note';
        body.append(stTitle, stNote);
        li.append(icon, body);
        stepList.append(li);
        stepEls[st.id] = { li, icon, note: stNote };
      }

      const gateHost = win.document.createElement('div');
      gateHost.className = 'ai-pipeline-gate';
      gateHost.hidden = true;

      const footerHost = win.document.createElement('div');
      footerHost.className = 'ai-pipeline-footer';
      footerHost.hidden = true;

      card.append(head, briefInput, outputsRow, controls, stepList, gateHost, footerHost);
      messagesEl.append(card);
      messagesEl.scrollTop = messagesEl.scrollHeight;

      let running = false;
      let cancelled = false;
      let pipelineSlug = initialSlug;
      let undoSnapshotBeforeRun = null;

      function setStep(id, state, noteText = '') {
        const row = stepEls[id];
        if (!row) return;
        row.li.className = `ai-pipeline-step is-${state}`;
        const glyphs = { idle: '○', running: '…', done: '✓', warn: '!', error: '×', skipped: '–' };
        row.icon.textContent = glyphs[state] || '○';
        row.note.textContent = noteText;
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }

      function setRunningUi(active) {
        running = active;
        startBtn.disabled = active;
        briefInput.disabled = active;
        for (const cb of Object.values(outputChecks)) cb.disabled = active;
        stopPipeBtn.hidden = !active;
      }

      undoPipeBtn.addEventListener('click', () => {
        const api = win.EditorAPI;
        if (undoSnapshotBeforeRun && api && typeof api.loadProject === 'function') {
          try {
            api.loadProject(JSON.parse(undoSnapshotBeforeRun), { keepExtras: true });
            api.S.dirty = true;
            api.toast?.('Chaîne complète annulée — plan précédent restauré');
            undoPipeBtn.hidden = true;
            return;
          } catch { /* fallback bouton undo */ }
        }
        win.document.getElementById('btn-undo')?.click();
      });

      stopPipeBtn.addEventListener('click', () => {
        cancelled = true;
        stopPipeBtn.disabled = true;
        stopPipeBtn.textContent = 'Arrêt…';
      });

      async function persistCurrentEditorProject(slugCandidate) {
        const api = win.EditorAPI;
        if (!api || typeof api.toProjectJson !== 'function') throw new Error('Éditeur 2D/3D indisponible.');
        const snapshot = api.toProjectJson();
        const targetSlug = makePipelineSlug(snapshot, slugCandidate);
        if (!snapshot.meta || typeof snapshot.meta !== 'object') snapshot.meta = {};
        snapshot.meta.slug = targetSlug;
        if (api.S?.p) {
          if (!api.S.p.meta || typeof api.S.p.meta !== 'object') api.S.p.meta = {};
          api.S.p.meta.slug = targetSlug;
        }
        const res = await fetch('api/save-project', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug: targetSlug, project: snapshot })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || `Enregistrement refusé (${res.status})`);
        api.S.dirty = false;
        setActiveSlug(targetSlug);
        pipelineSlug = targetSlug;
        try {
          win.localStorage.setItem('lastProject', targetSlug);
          const qs = new URLSearchParams(win.location.search);
          if (qs.get('project') !== targetSlug) {
            qs.set('project', targetSlug);
            win.history.replaceState(null, '', `${win.location.pathname}?${qs.toString()}`);
          }
        } catch { /* ignore */ }
        return { slug: targetSlug, snapshot };
      }

      async function runDeliverablesStep() {
        if (cancelled) return;
        setRunningUi(true);
        gateHost.hidden = true;
        gateHost.replaceChildren();
        footerHost.hidden = true;
        footerHost.replaceChildren();

        const selected = {
          aps: outputChecks.aps.checked,
          estimate: outputChecks.estimate.checked,
          planbook: outputChecks.planbook.checked,
          catalog: outputChecks.catalog.checked,
          apd: outputChecks.apd.checked
        };
        const chosenList = Object.entries(selected).filter(([, v]) => v).map(([k]) => k);
        if (!chosenList.length) {
          setStep('deliverables', 'skipped', 'Aucun livrable coché.');
          setRunningUi(false);
          return;
        }

        setStep('deliverables', 'running', 'Préparation des documents sélectionnés…');
        const produced = [];
        const errors = [];
        const api = win.EditorAPI;
        const snap = api?.toProjectJson ? api.toProjectJson() : null;
        if (snap) {
          snap.meta = { ...(snap.meta || {}), slug: pipelineSlug };
        }

        // 1) APS Auto PDF
        if (selected.aps && !cancelled) {
          setStep('deliverables', 'running', 'Génération de l’APS Auto PDF…');
          try {
            const premium = win.EditorPremiumAPI;
            if (premium && typeof premium.generateAPS === 'function') {
              // generateAPS renvoie false si le PDF n'a pas pu être composé (plan vide, module absent).
              const ok = await premium.generateAPS();
              if (ok === false) throw new Error('composition impossible (plan vide ou module APS absent)');
              produced.push('APS Auto PDF');
            } else if (win.document.getElementById('btn-aps')) {
              win.document.getElementById('btn-aps').click();
              produced.push('APS Auto PDF');
            } else {
              throw new Error('module APS indisponible dans l’éditeur');
            }
          } catch (err) {
            errors.push(`APS PDF : ${err.message || 'échec'}`);
          }
          await sleepMs(450);
        }

        // 2) Devis & Métré complet FCFA (Excel .xlsx avec formules)
        let estimateSummaryText = '';
        if (selected.estimate && !cancelled) {
          setStep('deliverables', 'running', 'Calcul du devis FCFA et export Excel (.xlsx)…');
          try {
            const CostEstimateLib = resolveGlobalLib('CostEstimate');
            const XlsxExportLib = resolveGlobalLib('XlsxExport');
            if (snap && CostEstimateLib && XlsxExportLib) {
              const est = CostEstimateLib.estimate(snap, snap.estimate);
              if (est?.total) {
                const low = Math.round(est.total.low || 0).toLocaleString('fr-FR');
                const high = Math.round(est.total.high || 0).toLocaleString('fr-FR');
                estimateSummaryText = `Enveloppe travaux : ${low} – ${high} FCFA`;
              }
              await XlsxExportLib.downloadXlsx(snap, est, { slug: pipelineSlug });
              produced.push('Devis & Métré (.xlsx)');
            } else {
              win.document.getElementById('btn-estimate')?.click();
              produced.push('Fenêtre Devis & Métré');
            }

            // Devis estimatif PDF remis au client, même estimation que le classeur.
            const premium = win.EditorPremiumAPI;
            if (premium && typeof premium.exportDevisPdf === 'function') {
              const ok = await premium.exportDevisPdf();
              if (ok === false) errors.push('Devis PDF : composition refusée');
              else produced.push('Devis estimatif PDF');
            }
            // Métré à chiffrer par les entreprises : quantités seules, sans aucun montant du cabinet.
            if (premium && typeof premium.exportMetrePdf === 'function') {
              const ok = await premium.exportMetrePdf();
              if (ok === false) errors.push('Métré entreprises PDF : composition refusée');
              else produced.push('Métré entreprises PDF');
            }
          } catch (err) {
            errors.push(`Devis & Métré : ${err.message || 'échec'}`);
          }
          await sleepMs(450);
        }

        // 3) Cahier de plans A3 PDF (avec coupes, toiture et page estimation)
        if (selected.planbook && !cancelled) {
          setStep('deliverables', 'running', 'Composition du Cahier de plans A3 PDF…');
          try {
            const PlanBookLib = resolveGlobalLib('PlanBook');
            if (snap && PlanBookLib && typeof PlanBookLib.exportBook === 'function') {
              await PlanBookLib.exportBook({
                data: snap,
                studio: win.studio || win.RENDER_STUDIO || null,
                includeEstimate: true
              });
              produced.push('Cahier de plans A3 PDF');
            } else {
              errors.push('Cahier A3 : ouvrez la fiche projet pour le composer');
            }
          } catch (err) {
            errors.push(`Cahier A3 : ${err.message || 'échec'}`);
          }
          await sleepMs(450);
        }

        // 4) Catalogue Premium PDF
        if (selected.catalog && !cancelled) {
          setStep('deliverables', 'running', 'Export du Catalogue Premium PDF…');
          try {
            const premium = win.EditorPremiumAPI;
            if (premium && typeof premium.exportCatalog === 'function') {
              const ok = await premium.exportCatalog();
              if (ok === false) throw new Error('composition impossible (plan vide ou module catalogue absent)');
              produced.push('Catalogue Premium PDF');
            } else if (win.document.getElementById('btn-export-premium')) {
              win.document.getElementById('btn-export-premium').click();
              produced.push('Catalogue Premium PDF');
            } else {
              throw new Error('module catalogue indisponible dans l’éditeur');
            }
          } catch (err) {
            errors.push(`Catalogue PDF : ${err.message || 'échec'}`);
          }
          await sleepMs(450);
        }

        // 5) Dossier APD / Permis de construire (pièces PC-01 → PC-08 reliées)
        if (selected.apd && !cancelled) {
          setStep('deliverables', 'running', 'Assemblage du Dossier APD / Permis de construire…');
          try {
            const premium = win.EditorPremiumAPI;
            if (premium && typeof premium.exportApdDossier === 'function') {
              const ok = await premium.exportApdDossier();
              if (ok === false) throw new Error('pièces réglementaires incomplètes pour l’export');
              produced.push('Dossier APD / Permis PDF');
            } else if (win.document.getElementById('btn-apd-dossier')) {
              win.document.getElementById('btn-apd-dossier').click();
              produced.push('Dossier APD / Permis (fenêtre)');
            } else {
              throw new Error('module APD indisponible dans l’éditeur');
            }
          } catch (err) {
            errors.push(`Dossier APD : ${err.message || 'échec'}`);
          }
        }

        if (cancelled) {
          setStep('deliverables', 'warn', `Interrompu (${produced.length} livrable(s) déjà produit(s)).`);
        } else if (errors.length && !produced.length) {
          setStep('deliverables', 'error', errors.join(' · '));
        } else {
          const summaryParts = [];
          if (produced.length) summaryParts.push(`Téléchargés : ${produced.join(', ')}`);
          if (estimateSummaryText) summaryParts.push(estimateSummaryText);
          if (errors.length) summaryParts.push(`Alertes : ${errors.join(' · ')}`);
          setStep('deliverables', errors.length ? 'warn' : 'done', summaryParts.join(' · '));
        }

        // Actions rapides post-chaîne
        const postActions = [
          { label: 'Ouvrir Devis détaillé', onClick: () => runAgentAction('generate_estimate', pipelineSlug) },
          { label: 'Dossier APD / Permis', onClick: () => runAgentAction('generate_apd', pipelineSlug) },
          { label: 'Visite 3D', onClick: () => runAgentAction('view_3d', pipelineSlug) },
          { label: 'Mode Réunion', onClick: () => runAgentAction('open_meeting', pipelineSlug) }
        ];
        for (const pa of postActions) {
          const b = win.document.createElement('button');
          b.type = 'button';
          b.className = 'ai-chat-agent-btn';
          b.textContent = pa.label;
          b.addEventListener('click', pa.onClick);
          footerHost.append(b);
        }
        footerHost.hidden = false;
        setRunningUi(false);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }

      function renderCartoucheValidationGate(safetyData) {
        gateHost.replaceChildren();
        const missingList = Array.isArray(safetyData?.missingCartouche) ? safetyData.missingCartouche : [];
        const curMeta = { ...(win.EditorAPI?.S?.p?.meta || {}), ...(safetyData?.meta || {}) };

        const titleEl = win.document.createElement('strong');
        titleEl.className = 'ai-pipeline-gate-title';
        titleEl.textContent = 'Jalon cartouche requis avant export PDF';
        const descEl = win.document.createElement('p');
        descEl.className = 'ai-pipeline-gate-desc';
        descEl.textContent = `Mentions légales absentes (${missingList.join(', ')}). Renseignez-les ci-dessous (jamais inventées automatiquement) puis poursuivez :`;

        const form = win.document.createElement('form');
        form.className = 'ai-pipeline-gate-form';

        function addField(labelTxt, inputEl) {
          const wrap = win.document.createElement('label');
          wrap.className = 'ai-pipeline-field';
          const span = win.document.createElement('span');
          span.textContent = labelTxt;
          wrap.append(span, inputEl);
          form.append(wrap);
        }

        const clientIn = win.document.createElement('input');
        clientIn.type = 'text';
        clientIn.maxLength = 120;
        clientIn.placeholder = 'Ex. M. & Mme Ndongo';
        clientIn.value = String(curMeta.client || '');
        addField('Maître d’ouvrage', clientIn);

        const locIn = win.document.createElement('input');
        locIn.type = 'text';
        locIn.maxLength = 140;
        locIn.placeholder = 'Ex. Douala — Bonapriso';
        locIn.value = String(curMeta.location || '');
        addField('Localisation', locIn);

        const phaseSel = win.document.createElement('select');
        for (const ph of ['', 'ESQ', 'APS', 'APD', 'PC', 'DCE', 'EXE']) {
          const opt = win.document.createElement('option');
          opt.value = ph;
          opt.textContent = ph || '— Choisir phase —';
          if (String(curMeta.phase || '').toUpperCase() === ph) opt.selected = true;
          phaseSel.append(opt);
        }
        addField('Phase', phaseSel);

        const revIn = win.document.createElement('input');
        revIn.type = 'text';
        revIn.maxLength = 16;
        revIn.placeholder = 'Ex. A ou V1';
        revIn.value = String(curMeta.revision || '');
        addField('Indice', revIn);

        const dateWrap = win.document.createElement('div');
        dateWrap.className = 'ai-pipeline-date-row';
        const dateIn = win.document.createElement('input');
        dateIn.type = 'date';
        dateIn.value = String(curMeta.issueDate || '');
        const todayBtn = win.document.createElement('button');
        todayBtn.type = 'button';
        todayBtn.className = 'ai-pipeline-btn';
        todayBtn.textContent = 'Aujourd’hui';
        todayBtn.addEventListener('click', () => { dateIn.value = new Date().toISOString().slice(0, 10); });
        dateWrap.append(dateIn, todayBtn);
        addField('Date d’émission', dateWrap);

        const budgetLbl = win.document.createElement('label');
        budgetLbl.className = 'ai-pipeline-check ai-pipeline-check--full';
        const budgetCb = win.document.createElement('input');
        budgetCb.type = 'checkbox';
        budgetCb.checked = curMeta.budgetShared === true;
        const budgetTxt = win.document.createElement('span');
        budgetTxt.textContent = 'Partager l’enveloppe budgétaire (devis PDF) avec le client invité';
        budgetLbl.append(budgetCb, budgetTxt);
        form.append(budgetLbl);

        const visLbl = win.document.createElement('label');
        visLbl.className = 'ai-pipeline-check ai-pipeline-check--full';
        const visCb = win.document.createElement('input');
        visCb.type = 'checkbox';
        visCb.checked = curMeta.clientVisible === true;
        const visTxt = win.document.createElement('span');
        visTxt.textContent = 'Afficher le maître d’ouvrage sur les couvertures partagées';
        visLbl.append(visCb, visTxt);
        form.append(visLbl);

        const gateBtns = win.document.createElement('div');
        gateBtns.className = 'ai-pipeline-gate-actions';
        const confirmBtn = win.document.createElement('button');
        confirmBtn.type = 'submit';
        confirmBtn.className = 'ai-pipeline-btn ai-pipeline-btn--primary';
        confirmBtn.textContent = '✓ Valider le cartouche & produire les livrables';

        const skipBtn = win.document.createElement('button');
        skipBtn.type = 'button';
        skipBtn.className = 'ai-pipeline-btn';
        skipBtn.textContent = 'Continuer sans compléter';
        skipBtn.addEventListener('click', () => {
          setStep('safety', 'done', 'Porte E appliquée · mentions manquantes masquées sur les PDF.');
          void runDeliverablesStep();
        });

        gateBtns.append(confirmBtn, skipBtn);
        form.append(gateBtns);

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          confirmBtn.disabled = true;
          confirmBtn.textContent = 'Validation…';
          try {
            const metaUpdates = { clientVisible: visCb.checked, budgetShared: budgetCb.checked };
            if (clientIn.value.trim()) metaUpdates.client = clientIn.value.trim();
            if (locIn.value.trim()) metaUpdates.location = locIn.value.trim();
            if (phaseSel.value) metaUpdates.phase = phaseSel.value;
            if (revIn.value.trim()) metaUpdates.revision = revIn.value.trim();
            if (dateIn.value) metaUpdates.issueDate = dateIn.value;

            const res = await fetch(`api/projects/${encodeURIComponent(pipelineSlug)}/document-safety`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mode: 'resolve', applyCartouche: true, enforceDeliverableGate: true, metaUpdates })
            });
            const updated = await res.json().catch(() => ({}));
            if (!res.ok || !updated.ok) throw new Error(updated.error || `Erreur HTTP ${res.status}`);

            // Synchronise le cartouche validé dans l'éditeur en mémoire
            const api = win.EditorAPI;
            if (api?.S?.p) {
              api.S.p.meta = { ...(api.S.p.meta || {}), ...(updated.meta || {}), ...metaUpdates };
              api.refreshPanel?.();
              api.draw?.();
            }
            const rem = updated.missingCartouche?.length ? ` (${updated.missingCartouche.length} champ(s) masqué(s))` : ' (cartouche 100 % complet)';
            setStep('safety', 'done', `Profil cabinet & Porte E vérifiés${rem}.`);
            await runDeliverablesStep();
          } catch (err) {
            confirmBtn.disabled = false;
            confirmBtn.textContent = '✓ Valider le cartouche & produire les livrables';
            setStep('safety', 'error', err.message || 'Validation cartouche impossible.');
          }
        });

        gateHost.append(titleEl, descEl, form);
        gateHost.hidden = false;
        setRunningUi(false);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }

      async function executePipeline() {
        if (running) return;
        const api = win.EditorAPI;
        if (!api || !api.S) {
          setStep('design', 'error', 'Éditeur 2D/3D non prêt. Réessayez dans un instant.');
          return;
        }
        cancelled = false;
        stopPipeBtn.disabled = false;
        stopPipeBtn.textContent = '■ Stopper';
        gateHost.hidden = true;
        gateHost.replaceChildren();
        footerHost.hidden = true;
        footerHost.replaceChildren();
        for (const st of stepDefs) setStep(st.id, 'idle', '');
        setRunningUi(true);

        // Mémorise l'état exact avant chaîne pour un retour arrière 1 clic / Ctrl+Z
        try {
          undoSnapshotBeforeRun = api.S.p ? JSON.stringify(api.S.p) : null;
        } catch {
          undoSnapshotBeforeRun = null;
        }

        try {
          // ÉTAPE 1 : Conception directe dans l'éditeur 2D/3D
          const brief = briefInput.value.trim();
          if (brief) {
            setStep('design', 'running', 'Génération du plan 2D + 3D depuis votre brief…');
            const res = await fetch('api/ai/generate-plan', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ brief })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.ok || !data.project) throw new Error(data.error || `Génération refusée (${res.status})`);
            applyProjectToEditorWithUndo(data.project, 'Plan 2D/3D conçu dans l’éditeur (Ctrl+Z pour annuler)');
            undoPipeBtn.hidden = false;
            pipelineSlug = makePipelineSlug(data.project, '');
            // Active la vue partagée 2D + 3D pour voir la maquette se construire en direct
            win.document.querySelector('[data-view-mode="split"]')?.click();
            const s = data.summary || {};
            setStep('design', 'done', `${data.project.meta?.name || 'Avant-projet'} · ${s.habitableM2 || '—'} m² hab. · ${s.roomsCount || 0} pièces.`);
          } else {
            const cur = api.toProjectJson();
            if (!cur?.rooms?.length && !cur?.walls?.length) {
              throw new Error('Le plan est vide : saisissez un brief programme ci-dessus ou tracez d’abord des pièces.');
            }
            pipelineSlug = makePipelineSlug(cur, pipelineSlug);
            win.document.querySelector('[data-view-mode="split"]')?.click();
            setStep('design', 'done', `Plan actif conservé (${cur.rooms?.length || 0} pièces, ${cur.walls?.length || 0} murs).`);
          }
          if (cancelled) { setRunningUi(false); return; }

          // ÉTAPE 2 : Meublage automatique
          setStep('furnish', 'running', 'Aménagement automatique des pièces…');
          if (typeof api.autoFurnishRooms === 'function') {
            await Promise.resolve(api.autoFurnishRooms());
            const count = Array.isArray(api.S.p?.furniture) ? api.S.p.furniture.length : 0;
            setStep('furnish', 'done', `${count} élément(s) de mobilier implanté(s).`);
          } else {
            setStep('furnish', 'skipped', 'Module de meublage indisponible.');
          }
          if (cancelled) { setRunningUi(false); return; }

          // ÉTAPE 4-pré : Enregistrement initial nécessaire pour les routes /api/projects/:slug/*
          setStep('polish', 'running', 'Contrôle PMR / RE2020 & rédaction du parti architectural…');
          await persistCurrentEditorProject(pipelineSlug);

          // ÉTAPE 3 : Auto-fix PMR/RE2020 + Notice éditoriale
          const liveSnap = getCompactLiveProject();
          const [fixRes, edRes] = await Promise.all([
            fetch(`api/projects/${encodeURIComponent(pipelineSlug)}/compliance-autofix`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ project: liveSnap || undefined, apply: false })
            }),
            fetch(`api/projects/${encodeURIComponent(pipelineSlug)}/editorial-brief`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mode: 'preview', project: liveSnap || undefined })
            })
          ]);
          const fixData = await fixRes.json().catch(() => ({}));
          const edData = await edRes.json().catch(() => ({}));
          const polishNotes = [];
          if (fixRes.ok && fixData.ok && fixData.fixedCount > 0 && fixData.patchedProject) {
            applyProjectToEditorWithUndo(fixData.patchedProject, 'Conformité PMR / RE2020 appliquée');
            undoPipeBtn.hidden = false;
            polishNotes.push(`${fixData.fixedCount} correction(s) PMR/RE2020`);
          } else {
            polishNotes.push('PMR/RE2020 conforme');
          }
          if (edRes.ok && edData.ok && edData.draft && api.S?.p) {
            if (!api.S.p.meta || typeof api.S.p.meta !== 'object') api.S.p.meta = {};
            if (!api.S.p.meta.subtitle && edData.draft.subtitle) api.S.p.meta.subtitle = edData.draft.subtitle;
            if (!api.S.p.meta.parti && edData.draft.parti) api.S.p.meta.parti = edData.draft.parti;
            if (!api.S.p.meta.description && edData.draft.description) api.S.p.meta.description = edData.draft.description;
            api.refreshPanel?.();
            api.draw?.();
            polishNotes.push('sous-titre & parti architectural prêts');
          }
          setStep('polish', 'done', polishNotes.join(' · '));
          if (cancelled) { setRunningUi(false); return; }

          // ÉTAPE 4 : Enregistrement final + Révision datée
          setStep('save', 'running', 'Enregistrement du dossier et création d’une révision datée…');
          const { slug: savedSlug, snapshot: savedSnap } = await persistCurrentEditorProject(pipelineSlug);
          let revLabel = '';
          try {
            const revRes = await fetch(`api/projects/${encodeURIComponent(savedSlug)}/revisions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                label: 'Chaîne complète ArchiCam AI',
                note: 'Conception 2D/3D, meublage et mise en conformité avant livrables',
                snapshot: savedSnap
              })
            });
            const revData = await revRes.json().catch(() => ({}));
            if (revRes.ok && revData.item) revLabel = ` · Révision ${revData.item.tag || revData.item.version || 'V1'}`;
          } catch { /* révision non bloquante */ }
          setStep('save', 'done', `Dossier « ${savedSlug} » enregistré${revLabel}.`);
          if (cancelled) { setRunningUi(false); return; }

          // ÉTAPE 5 : Passe sécurité Porte E & contrôle du cartouche
          setStep('safety', 'running', 'Synchronisation profil cabinet & contrôle Porte E…');
          const safeRes = await fetch(`api/projects/${encodeURIComponent(savedSlug)}/document-safety`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'resolve', applyCartouche: true, enforceDeliverableGate: true })
          });
          const safeData = await safeRes.json().catch(() => ({}));
          if (!safeRes.ok || !safeData.ok) throw new Error(safeData.error || `Contrôle sécurité refusé (${safeRes.status})`);
          if (api.S?.p && safeData.meta) {
            api.S.p.meta = { ...(api.S.p.meta || {}), ...safeData.meta };
            api.refreshPanel?.();
          }
          win.dispatchEvent(new win.CustomEvent('archicam:document-safety-resolved', { detail: safeData }));

          if (Array.isArray(safeData.missingCartouche) && safeData.missingCartouche.length > 0) {
            setStep('safety', 'warn', `Mentions à valider : ${safeData.missingCartouche.join(', ')}.`);
            renderCartoucheValidationGate(safeData);
            return;
          }
          setStep('safety', 'done', 'Profil cabinet, cartouche légal et verrou Porte E validés.');

          // ÉTAPE 6 : Production directe des livrables sélectionnés
          await runDeliverablesStep();
        } catch (err) {
          const currentRunning = stepDefs.find(st => stepEls[st.id].li.classList.contains('is-running')) || stepDefs[0];
          setStep(currentRunning.id, 'error', err.message || 'Erreur pendant la chaîne complète.');
          setRunningUi(false);
        }
      }

      startBtn.addEventListener('click', () => { void executePipeline(); });
      if (opts.autoStart) {
        win.setTimeout(() => { void executePipeline(); }, 250);
      }
      return true;
    }

    return { openStudioPipelineCard, makePipelineSlug };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.AssistantPipeline = AssistantPipeline;
if (typeof module !== 'undefined') module.exports = AssistantPipeline;
