/**
 * ArchiCam Studio — Assistant Chat IA Flottant & Copilote Agent (js/aiAssistant.js)
 * - Mode flottant déplaçable + bascule Ancré/Flottant + bulle flottante toujours accessible (⌘J / Ctrl+J)
 * - Streaming SSE temps réel via /api/ai/assistant avec contexte projet, surfaces, bioclimatique & budget
 * - Actions agent exécutables (liste blanche stricte) dans l’application
 * - Dictée vocale (Web Speech API) + Lecture vocale Gemini TTS (/api/ai/assistant-tts)
 * - Capture 2D/3D en 1 clic + glisser-déposer / import d’images d’inspiration et croquis
 * - Copie & export livrable (.md) sur chaque réponse — DOM natif 100 % sécurisé
 */
(() => {
  if (window.__archicamAssistant) return;

  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const MOD_KEY = isMac ? '⌘' : 'Ctrl';
  const MODE_KEY = 'archicam_ai_mode_v1';
  const POS_KEY = 'archicam_ai_pos_v1';
  const PIPELINE_KEY = 'archicam_ai_pending_pipeline_v1';

  function detectPage() {
    const p = (location.pathname || '').toLowerCase();
    if (p.endsWith('editor.html')) return 'editor';
    if (p.endsWith('accueil.html')) return 'accueil';
    if (p.endsWith('index.html')) return 'viewer';
    if (p.endsWith('portal.html')) return 'portal';
    return 'studio';
  }

  function detectProjectSlug() {
    try {
      const qs = new URLSearchParams(location.search).get('project');
      if (qs) return qs.trim();
      if (window.PORTAL_CONTEXT?.project) return String(window.PORTAL_CONTEXT.project).trim();
      return (localStorage.getItem('lastProject') || '').trim();
    } catch {
      return '';
    }
  }

  function isClientPortalMode() {
    return Boolean(window.PORTAL_CONTEXT && window.PORTAL_CONTEXT.role && window.PORTAL_CONTEXT.role !== 'architect');
  }

  function getCompactLiveProject() {
    if (isClientPortalMode() || detectPage() !== 'editor') return null;
    const api = window.EditorAPI;
    if (!api || typeof api.toProjectJson !== 'function') return null;
    try {
      const raw = api.toProjectJson();
      if (!raw || typeof raw !== 'object') return null;
      const cfg = raw.config && typeof raw.config === 'object' ? { ...raw.config } : {};
      if (cfg.planImage && typeof cfg.planImage === 'object') {
        const pi = { ...cfg.planImage };
        if (typeof pi.url === 'string' && pi.url.startsWith('data:')) delete pi.url;
        cfg.planImage = pi;
      }
      if (cfg.planImages && typeof cfg.planImages === 'object') {
        const cleanedMap = {};
        for (const [k, v] of Object.entries(cfg.planImages)) {
          if (v && typeof v === 'object') {
            const cp = { ...v };
            if (typeof cp.url === 'string' && cp.url.startsWith('data:')) delete cp.url;
            cleanedMap[k] = cp;
          }
        }
        cfg.planImages = cleanedMap;
      }
      // Le contrat du copilote et la révision SHA-256 portent sur l’intégralité du projet
      // multiniveau ; ne pas tronquer les tableaux ni omettre niveaux, trémies ou métadonnées.
      return { ...raw, config: cfg };
    } catch {
      return null;
    }
  }

  function collectLiveContext() {
    const page = detectPage();
    const ctx = { page };
    if (page === 'editor') {
      const txt = id => (document.getElementById(id)?.textContent || '').trim();
      const activeTool = document.querySelector('[data-tool].is-active, [data-tool][aria-pressed="true"]');
      const activeFloor = document.querySelector('[data-floor].is-active, [data-floor][aria-pressed="true"]');
      if (activeTool) ctx.tool = (activeTool.textContent || activeTool.getAttribute('data-tool') || '').trim().slice(0, 40);
      if (activeFloor) ctx.floor = (activeFloor.textContent || '').trim().slice(0, 40);
      const walls = txt('stat-walls');
      const openings = txt('stat-openings');
      const rooms = txt('stat-rooms');
      const area = txt('stat-area');
      if (walls || openings || rooms || area) ctx.liveStats = { walls, openings, rooms, area };
      const liveProject = getCompactLiveProject();
      if (liveProject && (liveProject.walls.length || liveProject.rooms.length)) {
        ctx.liveProject = liveProject;
        try { ctx.planGraph = window.PlanGraph?.facts(liveProject) || ''; } catch { /* plan incomplet : l'IA répond sans ces faits */ }
      }
    }
    return ctx;
  }

  function storageKey(slug) {
    return `archicam_ai_chat_v1:${slug || 'atelier'}`;
  }

  function loadHistory(slug) {
    try {
      const raw = sessionStorage.getItem(storageKey(slug));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(-40) : [];
    } catch {
      return [];
    }
  }

  let serverSyncTimer = null;
  function syncHistoryToServer(slug, msgs) {
    if (isClientPortalMode() || !slug) return;
    const clean = msgs
      .filter(m => m && !m.error && !m.streaming && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim())
      .slice(-40)
      .map(m => ({ role: m.role, text: m.text }));
    if (serverSyncTimer) clearTimeout(serverSyncTimer);
    serverSyncTimer = setTimeout(() => {
      fetch(`api/projects/${encodeURIComponent(slug)}/assistant-history`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: clean })
      }).catch(() => { /* persistance serveur non bloquante */ });
    }, 250);
  }

  async function hydrateHistoryFromServer(slug) {
    if (isClientPortalMode() || !slug) return;
    try {
      const res = await fetch(`api/projects/${encodeURIComponent(slug)}/assistant-history`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      const serverMsgs = Array.isArray(data?.messages) ? data.messages : [];
      if (!serverMsgs.length || slug !== activeSlug) return;
      // Si la session locale est vide ou plus courte que la mémoire dossier serveur, on restaure
      if (serverMsgs.length > history.length) {
        history = serverMsgs.slice(-40);
        try { sessionStorage.setItem(storageKey(slug), JSON.stringify(history)); } catch { /* quota */ }
        if (isOpen) renderThread();
      }
    } catch { /* hors ligne ou projet non enregistré */ }
  }

  function saveHistory(slug, msgs) {
    try {
      const light = msgs.slice(-40).map(m => ({ role: m.role, text: m.text }));
      sessionStorage.setItem(storageKey(slug), JSON.stringify(light));
    } catch { /* quota */ }
    syncHistoryToServer(slug, msgs);
  }

  // Listes blanches et lecture des balises d'action : js/assistantActions.js (testé sous Node).
  const {
    ALLOWED_AMBIANCES, ALLOWED_FLOOR_FINISHES, ALLOWED_FACADE_FINISHES, ALLOWED_TOOLS, ALLOWED_TEMPLATES,
    ALLOWED_STUDIO_TABS, parseCartoucheParam
  } = AssistantActions;

  function buildCrossPageUrl(pageFile, slug, actionId, param) {
    const targetSlug = slug || detectProjectSlug();
    const qs = new URLSearchParams();
    if (targetSlug) qs.set('project', targetSlug);
    if (actionId) qs.set('autoAction', actionId);
    if (param) qs.set('autoParam', String(param).slice(0, 80));
    const q = qs.toString();
    return q ? `${pageFile}?${q}` : pageFile;
  }

  // --- Helpers d'exécution sûre sur Éditeur 2D/3D, Visite 3D & Fiche Projet ---
  function triggerEditorButton(btnId, actionId, slug, param) {
    const btn = document.getElementById(btnId);
    if (btn && !btn.disabled) {
      btn.click();
      return true;
    }
    if (detectPage() !== 'editor') {
      location.href = buildCrossPageUrl('editor.html', slug, actionId, param);
      return true;
    }
    return false;
  }

  function triggerEditorAdvancedButton(btnId, actionId, slug) {
    if (detectPage() !== 'editor') {
      location.href = buildCrossPageUrl('editor.html', slug, actionId);
      return true;
    }
    const dlg = document.getElementById('dlg-advanced');
    const openBtn = document.getElementById('btn-advanced');
    if (dlg && !dlg.open && openBtn) openBtn.click();
    const target = document.getElementById(btnId);
    if (target && !target.disabled) {
      setTimeout(() => target.click(), 60);
      return true;
    }
    return Boolean(openBtn);
  }

  function triggerAccueilButton(selector, actionId, slug) {
    if (detectPage() !== 'accueil') {
      location.href = buildCrossPageUrl('accueil.html', slug, actionId);
      return true;
    }
    const el = document.querySelector(selector);
    if (el && !el.disabled) {
      el.click();
      return true;
    }
    return false;
  }

  function ensureViewerEntered() {
    const visit = document.getElementById('visit-workspace');
    if (visit && !visit.hidden) return true;
    const enter = document.getElementById('cover-enter');
    if (enter) {
      enter.click();
      return true;
    }
    return Boolean(visit);
  }

  function triggerViewerControl(applyFn, actionId, slug, param) {
    if (detectPage() !== 'viewer') {
      location.href = buildCrossPageUrl('index.html', slug, actionId, param);
      return true;
    }
    ensureViewerEntered();
    if (applyFn()) return true;
    let tries = 0;
    const retry = () => {
      if (applyFn()) return;
      if (++tries < 20) setTimeout(retry, 250);
    };
    setTimeout(retry, 250);
    return true;
  }

  function clickViewerButton(btnId, actionId, slug) {
    return triggerViewerControl(() => {
      const btn = document.getElementById(btnId);
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    }, actionId, slug);
  }

  // Flux de conception (sécurisation, révision, brief, patch, conformité, éditorial, variantes, Studio IA) :
  // js/assistantFlows.js (testé sous Node).
  const flows = AssistantFlows.create({
    win: window,
    fetch: (...args) => fetch(...args),
    isClientPortalMode, detectPage, detectProjectSlug, getCompactLiveProject, buildCrossPageUrl,
    getActiveSlug: () => activeSlug,
    getTextarea: () => textareaEl,
    pushSystemAssistantMessage: (text, isError) => pushSystemAssistantMessage(text, isError),
    studioTabs: ALLOWED_STUDIO_TABS
  });
  const {
    runDocumentSafetyPass, saveRevisionSnapshot, applyProjectToEditorWithUndo, runGeneratePlanBriefFlow, confirmLoadGeneratedPlan, runPlanPatchFlow, confirmApplyPlanPatch,
    runComplianceAutoFixFlow, confirmApplyComplianceFix, openAiStudioTabFlow, runSyncStyleBibleFlow, runSemanticCheckFlow, runCanonicalSuiteFlow, runExportValidationPvFlow,
    runPlayHeroFilmFlow, runCompareProjectsFlow, runEditorialBriefFlow, confirmInjectEditorialBrief, runCreateAbVariantsFlow
  } = flows;

  // Chaîne complète Conception → Dossier (carte, six étapes, jalon cartouche, livrables) :
  // js/assistantPipeline.js (testé sous Node).
  const { openStudioPipelineCard } = AssistantPipeline.create({
    win: window,
    fetch: (...args) => fetch(...args),
    isClientPortalMode, detectPage, detectProjectSlug, getCompactLiveProject, applyProjectToEditorWithUndo, buildCrossPageUrl,
    getActiveSlug: () => activeSlug,
    setActiveSlug: slug => { activeSlug = slug; },
    ensureDrawer, openDrawer,
    isDrawerOpen: () => isOpen,
    getMessagesEl: () => messagesEl,
    runAgentAction: (id, slug) => AGENT_ACTIONS[id].run(slug),
    pipelineKey: PIPELINE_KEY
  });

  // --- Liste blanche stricte de TOUTES les actions agent exécutables ---
  // Catalogue des actions (libellés et exécution) : js/assistantCatalog.js.
  const AGENT_ACTIONS = AssistantCatalog.create({
    buildCrossPageUrl, clickViewerButton, confirmApplyComplianceFix, confirmApplyPlanPatch, confirmInjectEditorialBrief, confirmLoadGeneratedPlan, detectPage, detectProjectSlug, openAiStudioTabFlow, openStudioPipelineCard, runCanonicalSuiteFlow, runCompareProjectsFlow, runComplianceAutoFixFlow, runCreateAbVariantsFlow, runDocumentSafetyPass, runEditorialBriefFlow, runExportValidationPvFlow, runGeneratePlanBriefFlow, runPlanPatchFlow, runPlayHeroFilmFlow, runSemanticCheckFlow, runSyncStyleBibleFlow, saveRevisionSnapshot, triggerAccueilButton, triggerEditorAdvancedButton, triggerEditorButton, triggerViewerControl
  });

  function parseMessageActions(rawText) {
    return AssistantActions.parseActionTags(rawText, {
      allowActions: !isClientPortalMode(),
      isKnown: id => Boolean(AGENT_ACTIONS[id]),
      defaultLabel: id => AGENT_ACTIONS[id].defaultLabel
    });
  }

  // --- Capture visuelle de la vue active & compression d'images importées ---
  function compressImageElement(sourceEl, maxW = 1024) {
    const sw = sourceEl.naturalWidth || sourceEl.width || 0;
    const sh = sourceEl.naturalHeight || sourceEl.height || 0;
    if (!sw || !sh) return null;
    const ratio = Math.min(1, maxW / sw);
    const w = Math.max(1, Math.round(sw * ratio));
    const h = Math.max(1, Math.round(sh * ratio));
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');
    ctx.fillStyle = '#F7F5F0';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(sourceEl, 0, 0, w, h);
    return off.toDataURL('image/jpeg', 0.84);
  }

  function captureCurrentView() {
    const page = detectPage();
    try {
      if (page === 'editor') {
        const canvas = document.querySelector('#ed-canvas, #plan-canvas, canvas.ed-canvas, #ed-live3d-wrap canvas, canvas');
        if (canvas) return { dataUrl: compressImageElement(canvas, 960), label: 'Capture du plan 2D / 3D' };
      } else if (page === 'viewer') {
        const canvas = document.querySelector('#webgl-container canvas, canvas');
        if (canvas) return { dataUrl: compressImageElement(canvas, 960), label: 'Capture de la visite 3D' };
      } else if (page === 'studio') {
        const img = document.querySelector('.print-img.is-active');
        if (img && img.complete) return { dataUrl: compressImageElement(img, 960), label: img.dataset.title || 'Planche active' };
      } else if (page === 'accueil') {
        const img = document.querySelector('#cover-image:not([hidden])');
        if (img && img.complete) return { dataUrl: compressImageElement(img, 960), label: 'Couverture du projet' };
      }
    } catch { /* canvas protégé */ }
    return null;
  }

  function loadDroppedOrPickedImage(file) {
    return new Promise((resolve) => {
      if (!file || !/^image\/(png|jpeg|webp)$/i.test(file.type || '')) return resolve(null);
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const dataUrl = compressImageElement(img, 1024);
          resolve(dataUrl ? { dataUrl, label: `Image : ${file.name.slice(0, 36)}` } : null);
        };
        img.onerror = () => resolve(null);
        img.src = String(reader.result || '');
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  }

  // --- Export d'une réponse en livrable d'agence (.md) ---
  function exportMessageDeliverable(text, projectSlug) {
    const clean = parseMessageActions(text).cleaned;
    const stamp = new Date().toISOString().slice(0, 10);
    const title = projectSlug ? `Note architecturale — ${projectSlug}` : 'Note architecturale — ArchiCam Studio';
    const content = `# ${title}\nDate : ${stamp}\n\n${clean}\n\n---\nGénéré avec l’Assistant ArchiCam Studio (document indicatif à valider par l’architecte).\n`;
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `note-archicam-${(projectSlug || 'atelier').replace(/[^a-z0-9-]/gi, '-')}-${stamp}.md`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // --- Rendu Markdown sûr (js/assistantMarkdown.js) : DOM natif, aucun HTML brut ---
  function renderRichText(container, text, streaming = false) {
    const { cleaned } = parseMessageActions(text);
    AssistantMarkdown.render(container, cleaned, { streaming });
  }

  const AI_LOGO_SRC = 'assets/archicam-ai-logo.svg';

  function makeLogoMark(className, size = 22) {
    const img = document.createElement('img');
    img.src = AI_LOGO_SRC;
    img.alt = '';
    img.width = size;
    img.height = size;
    img.decoding = 'async';
    img.className = className;
    img.setAttribute('aria-hidden', 'true');
    return img;
  }

  function makeKbd(label) {
    const k = document.createElement('kbd');
    k.className = 'ihm-kbd';
    k.textContent = label;
    return k;
  }

  function suggestionsForPage(page) {
    const safetyPrompt = !isClientPortalMode()
      ? ['Applique la consigne de sécurité sur les documents : résous tout ce que le dispositif permet avant export PDF.']
      : [];
    if (page === 'editor') {
      return [
        ...safetyPrompt,
        'Quelles pièces n’ont pas de fenêtre ?',
        'Analyse la circulation, les surfaces et propose des actions d’optimisation.',
        'Simulation budget : quel impact si j’agrandis la terrasse de 15 m² ?',
        'Vérifie la ventilation traversante et propose des améliorations bioclimatiques.'
      ];
    }
    if (page === 'viewer' || page === 'accueil') {
      return [
        ...safetyPrompt,
        'Présente les points forts architecturaux de ce projet au maître d’ouvrage.',
        'Simulation budget & variantes : compare finitions standard vs haut de gamme.',
        'Quelles améliorations bioclimatiques et matériaux recommandes-tu ?'
      ];
    }
    return [
      'Comment démarrer un nouveau dossier à partir d’un plan PDF ou d’un croquis ?',
      'Prépare une trame de notice architecturale APS / APD pour mon cabinet.',
      'Comment obtenir un rendu photo et film HD fidèle à la maquette 3D ?'
    ];
  }

  // --- Voix (js/assistantVoice.js) : lecture serveur + repli navigateur, dictée ---
  const voice = AssistantVoice.create({
    win: window,
    fetch: (...args) => fetch(...args),
    // Lu à voix haute : sans balises d'action ni marques Markdown (**, `, #, puces).
    cleanText: text => AssistantMarkdown.toPlainText(parseMessageActions(text).cleaned),
    getTextarea: () => textareaEl
  });
  const stopSpeaking = () => voice.stop();
  const speakText = (text, btn) => voice.speak(text, btn);

  // --- État & DOM ---
  let drawer = null;
  let backdrop = null;
  let fabBtn = null;
  let messagesEl = null;
  let contextLineEl = null;
  let dockToggleBtn = null;
  let textareaEl = null;
  let sendBtn = null;
  let stopBtn = null;
  let attachBar = null;
  let attachImg = null;
  let attachLabel = null;
  let captureBtn = null;
  let uploadInput = null;
  let micBtn = null;

  let isOpen = false;
  let isStreaming = false;
  let activeController = null;
  let pendingImage = null;
  let history = [];
  let activeSlug = '';
  let lastFocused = null;
  let mode = (() => {
    try { return sessionStorage.getItem(MODE_KEY) === 'docked' ? 'docked' : 'floating'; }
    catch { return 'floating'; }
  })();
  let dragOffset = (() => {
    try {
      const raw = JSON.parse(sessionStorage.getItem(POS_KEY) || 'null');
      if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) return raw;
    } catch { /* ignore */ }
    return { x: 0, y: 0 };
  })();

  function applyLayoutMode() {
    if (!drawer) return;
    const isFloat = mode === 'floating';
    drawer.classList.toggle('is-floating', isFloat);
    drawer.classList.toggle('is-docked', !isFloat);
    if (isFloat) {
      drawer.style.setProperty('--drag-x', `${dragOffset.x}px`);
      drawer.style.setProperty('--drag-y', `${dragOffset.y}px`);
    }
    if (backdrop) backdrop.classList.toggle('is-open', isOpen && !isFloat);
    if (dockToggleBtn) {
      dockToggleBtn.textContent = isFloat ? '◫' : '❐';
      dockToggleBtn.title = isFloat ? 'Ancrer sur le côté' : 'Passer en fenêtre flottante déplaçable';
      dockToggleBtn.setAttribute('aria-label', dockToggleBtn.title);
    }
    try { sessionStorage.setItem(MODE_KEY, mode); } catch { /* ignore */ }
  }

  function updateContextBadge(extra) {
    if (!contextLineEl) return;
    const page = detectPage();
    const pageLabel = { studio: 'Entrée atelier', editor: 'Éditeur 2D/3D', viewer: 'Visite 3D', accueil: 'Fiche projet', portal: 'Portail client' }[page] || 'Atelier';
    const projName = extra?.projectName
      || (page === 'editor' ? (document.getElementById('ed-project-name')?.textContent || '').trim() : '')
      || activeSlug;
    const parts = [pageLabel];
    if (projName && projName !== 'Nouveau projet') parts.push(projName);
    if (extra?.stats?.areaM2) parts.push(`${extra.stats.areaM2} m²`);
    if (!isClientPortalMode() && (extra?.stats?.liveSync || (page === 'editor' && window.EditorAPI?.toProjectJson))) {
      parts.push('Live Sync');
    }
    if (extra?.fallback) parts.push('Mode local');
    if (extra?.mode === 'client' || isClientPortalMode()) parts.push('Mode client');
    contextLineEl.textContent = parts.join(' · ');
  }

  function populateMessageFooter(wrap, msg) {
    if (msg.role !== 'model' || msg.streaming || msg.error) return;

    // 1. Boutons d'actions agent exécutables
    const { actions } = parseMessageActions(msg.text);
    if (actions.length && !wrap._actionsEl) {
      const box = document.createElement('div');
      box.className = 'ai-chat-agent-actions';
      for (const act of actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ai-chat-agent-btn';
        btn.textContent = act.label;
        btn.addEventListener('click', async () => {
          const def = AGENT_ACTIONS[act.id];
          if (!def) return;
          btn.disabled = true;
          const prev = btn.textContent;
          btn.textContent = 'Exécution…';
          try {
            const ok = await Promise.resolve(def.run(activeSlug, act.param));
            if (ok) {
              btn.classList.add('is-done');
              btn.textContent = `✓ ${act.label}`;
            } else {
              btn.disabled = false;
              btn.textContent = prev;
            }
          } catch {
            btn.disabled = false;
            btn.textContent = prev;
          }
        });
        box.append(btn);
      }
      wrap.append(box);
      wrap._actionsEl = box;
    }

    // 2. Outils de livrable (Copier / Exporter .md / Écouter)
    if (!wrap._toolsEl) {
      const tools = document.createElement('div');
      tools.className = 'ai-chat-msg-tools';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'ai-chat-tool-btn';
      copyBtn.textContent = 'Copier';
      copyBtn.addEventListener('click', () => {
        const clean = parseMessageActions(msg.text).cleaned;
        navigator.clipboard?.writeText(clean).then(() => {
          copyBtn.textContent = '✓ Copié';
          setTimeout(() => { copyBtn.textContent = 'Copier'; }, 1600);
        }).catch(() => {});
      });

      const expBtn = document.createElement('button');
      expBtn.type = 'button';
      expBtn.className = 'ai-chat-tool-btn';
      expBtn.textContent = 'Exporter .md';
      expBtn.title = 'Télécharger cette réponse en note livrable';
      expBtn.addEventListener('click', () => exportMessageDeliverable(msg.text, activeSlug));

      const listenBtn = document.createElement('button');
      listenBtn.type = 'button';
      listenBtn.className = 'ai-chat-tool-btn';
      listenBtn.textContent = '♪ Écouter';
      listenBtn.addEventListener('click', () => void speakText(msg.text, listenBtn));

      tools.append(copyBtn, expBtn, listenBtn);
      wrap.append(tools);
      wrap._toolsEl = tools;
    }
  }

  function createMessageNode(msg) {
    const wrap = document.createElement('div');
    wrap.className = `ai-chat-msg ai-chat-msg--${msg.error ? 'error' : (msg.role === 'user' ? 'user' : 'model')}`;

    const label = document.createElement('span');
    label.className = 'ai-chat-msg-label';
    if (msg.role === 'user') {
      label.textContent = 'Vous';
    } else {
      label.append(makeLogoMark('ai-chat-msg-avatar', 16), document.createTextNode('ArchiCam AI'));
    }

    const bubble = document.createElement('div');
    bubble.className = 'ai-chat-bubble';

    if (msg.imagePreview) {
      const img = document.createElement('img');
      img.className = 'ai-chat-msg-img';
      img.src = msg.imagePreview;
      img.alt = 'Image jointe';
      bubble.append(img);
    }

    const body = document.createElement('div');
    renderRichText(body, msg.text, Boolean(msg.streaming));
    bubble.append(body);

    wrap.append(label, bubble);
    wrap._bodyEl = body;
    populateMessageFooter(wrap, msg);
    return wrap;
  }

  function renderThread() {
    if (!messagesEl) return;
    messagesEl.replaceChildren();
    const page = detectPage();

    if (!history.length) {
      const box = document.createElement('div');
      box.className = 'ai-chat-welcome';
      const welcomeHead = document.createElement('div');
      welcomeHead.className = 'ai-chat-welcome-head';
      welcomeHead.append(makeLogoMark('ai-chat-welcome-logo', 40));
      const welcomeBrand = document.createElement('div');
      welcomeBrand.className = 'ai-chat-welcome-brand';
      const welcomeTitle = document.createElement('strong');
      welcomeTitle.textContent = 'ArchiCam AI';
      const welcomeSub = document.createElement('span');
      welcomeSub.textContent = 'Copilote architectural & documents';
      welcomeBrand.append(welcomeTitle, welcomeSub);
      welcomeHead.append(welcomeBrand);
      box.append(welcomeHead);

      const p = document.createElement('p');
      p.textContent = activeSlug
        ? 'Je lis votre tracé en direct (Live Sync), les surfaces, le bioclimatique et le budget. Posez une question, modifiez le plan en langage naturel ou lancez un raccourci ci-dessous.'
        : 'Sans plan PDF ni image ? Décrivez un programme pour générer un avant-projet 2D + 3D complet, ou posez vos questions d’atelier.';
      box.append(p);

      if (!isClientPortalMode()) {
        const heroPipeBtn = document.createElement('button');
        heroPipeBtn.type = 'button';
        heroPipeBtn.className = 'ai-chat-pipeline-cta';
        heroPipeBtn.textContent = 'Chaîne complète : Conception → Meublage → APS · Devis · Cahier A3 · Catalogue · APD';
        heroPipeBtn.title = 'Conçoit dans l’éditeur 2D/3D, meuble, sécurise puis génère le dossier complet';
        heroPipeBtn.addEventListener('click', () => {
          const typed = (textareaEl?.value || '').trim();
          if (textareaEl && typed) textareaEl.value = '';
          openStudioPipelineCard(activeSlug, typed, { autoStart: false });
        });
        box.append(heroPipeBtn);

        const quickGrid = document.createElement('div');
        quickGrid.className = 'ai-chat-quick-grid';
        const quickActions = [
          {
            label: 'Plan depuis brief',
            title: 'Générer une esquisse 2D + 3D complète à partir d’un brief texte',
            onClick: () => {
              const typed = (textareaEl?.value || '').trim();
              if (typed) {
                if (textareaEl) textareaEl.value = '';
                void runGeneratePlanBriefFlow(typed);
              } else {
                void runGeneratePlanBriefFlow('');
              }
            }
          },
          {
            label: 'Auto-fix PMR / RE2020',
            title: 'Corriger automatiquement les portes < 0,90 m, HSP < 2,20 m et le vitrage 1/6',
            onClick: () => void runComplianceAutoFixFlow(activeSlug)
          },
          {
            label: 'Parti & Notice',
            title: 'Rédiger et injecter sous-titre, parti architectural et description dans le dossier',
            onClick: () => void runEditorialBriefFlow(activeSlug)
          },
          {
            label: 'Variantes A / B',
            title: 'Créer et chiffrer automatiquement deux variantes comparables en FCFA',
            onClick: () => void runCreateAbVariantsFlow(activeSlug)
          }
        ];
        for (const qa of quickActions) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'ai-chat-quick-chip';
          chip.textContent = qa.label;
          chip.title = qa.title;
          chip.addEventListener('click', qa.onClick);
          quickGrid.append(chip);
        }
        box.append(quickGrid);
      }

      const list = document.createElement('div');
      list.className = 'ai-chat-suggestions';
      for (const prompt of suggestionsForPage(page)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ai-chat-suggestion';
        const txt = document.createElement('span');
        txt.textContent = prompt;
        const arr = document.createElement('span');
        arr.setAttribute('aria-hidden', 'true');
        arr.textContent = '→';
        btn.append(txt, arr);
        btn.addEventListener('click', () => void sendMessage(prompt));
        list.append(btn);
      }
      box.append(list);
      messagesEl.append(box);
      return;
    }

    for (const msg of history) messagesEl.append(createMessageNode(msg));
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function pushSystemAssistantMessage(text, isError = false) {
    ensureDrawer();
    const msg = { role: 'model', text: String(text || ''), error: Boolean(isError) };
    history.push(msg);
    renderThread();
    if (!isError) saveHistory(activeSlug, history);
  }

  function setAttachment(item) {
    pendingImage = item || null;
    if (!attachBar) return;
    if (!pendingImage) {
      attachBar.hidden = true;
      return;
    }
    attachImg.src = pendingImage.dataUrl;
    attachLabel.textContent = pendingImage.label || 'Image jointe';
    attachBar.hidden = false;
  }

  function setStreamingUi(active) {
    isStreaming = active;
    if (sendBtn) sendBtn.disabled = active;
    if (stopBtn) stopBtn.hidden = !active;
  }

  /** Réponse de js/planGraph.js, ou null si la question demande un avis (l'IA répond alors). */
  function answerFromPlan(question) {
    const editor = window.EditorAPI;
    if (isClientPortalMode() || detectPage() !== 'editor' || !window.PlanGraph || !editor?.toProjectJson) return null;
    try {
      const selected = editor.S?.sel?.kind === 'wall' ? editor.allLevelItems('walls').indexOf(editor.S.sel.obj) : -1;
      return PlanGraph.ask(editor.toProjectJson(), question, { selectedWall: selected < 0 ? null : selected })?.text || null;
    } catch { return null; }
  }

  async function sendMessage(rawText) {
    const text = String(rawText ?? textareaEl?.value ?? '').trim();
    if (!text || isStreaming) return;

    stopSpeaking();
    activeSlug = detectProjectSlug();
    const attached = pendingImage;
    setAttachment(null);
    if (textareaEl) {
      textareaEl.value = '';
      textareaEl.style.height = 'auto';
    }

    const userMsg = { role: 'user', text, imagePreview: attached?.dataUrl || '' };
    const assistantMsg = { role: 'model', text: '', streaming: true };
    history.push(userMsg, assistantMsg);
    renderThread();

    const assistantNode = messagesEl.lastElementChild;
    const bodyEl = assistantNode?._bodyEl;

    setStreamingUi(true);
    activeController = new AbortController();

    try {
      const payloadMessages = history
        .filter(m => !m.error && (m.text || m === userMsg))
        .slice(-20)
        .map(m => ({ role: m.role, text: m.text }));

      // Une question de fait sur le plan ouvert se lit dans le plan : réponse exacte, immédiate et gratuite.
      const known = attached ? null : answerFromPlan(text);
      if (known) {
        assistantMsg.streaming = false;
        assistantMsg.text = known;
        if (bodyEl) renderRichText(bodyEl, known, false);
        if (assistantNode) populateMessageFooter(assistantNode, assistantMsg);
        messagesEl.scrollTop = messagesEl.scrollHeight;
        saveHistory(activeSlug, history);
        return;
      }

      const res = await fetch('api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: activeController.signal,
        body: JSON.stringify({
          project: activeSlug,
          messages: payloadMessages,
          liveContext: collectLiveContext(),
          imageDataUrl: attached?.dataUrl || '',
          stream: true
        })
      });

      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('text/event-stream')) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Erreur serveur HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sepIdx;
        while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          let evtName = 'message';
          let dataStr = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) evtName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          let parsed = null;
          try { parsed = JSON.parse(dataStr); } catch { continue; }

          if (evtName === 'meta') {
            updateContextBadge(parsed);
          } else if (evtName === 'chunk' && typeof parsed.text === 'string') {
            assistantMsg.text += parsed.text;
            if (bodyEl) renderRichText(bodyEl, assistantMsg.text, true);
            messagesEl.scrollTop = messagesEl.scrollHeight;
          } else if (evtName === 'error') {
            throw new Error(parsed.error || 'Erreur de génération IA.');
          }
        }
      }

      assistantMsg.streaming = false;
      if (!assistantMsg.text.trim()) throw new Error('Réponse vide reçue du serveur.');
      if (bodyEl) renderRichText(bodyEl, assistantMsg.text, false);
      if (assistantNode) populateMessageFooter(assistantNode, assistantMsg);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      saveHistory(activeSlug, history);
    } catch (err) {
      assistantMsg.streaming = false;
      if (err.name === 'AbortError') {
        if (!assistantMsg.text.trim()) assistantMsg.text = 'Génération interrompue.';
        if (bodyEl) renderRichText(bodyEl, assistantMsg.text, false);
        if (assistantNode) populateMessageFooter(assistantNode, assistantMsg);
        saveHistory(activeSlug, history);
      } else {
        assistantMsg.error = true;
        assistantMsg.text = err.message || 'Impossible de contacter l’assistant IA.';
        if (assistantNode) assistantNode.className = 'ai-chat-msg ai-chat-msg--error';
        if (bodyEl) renderRichText(bodyEl, assistantMsg.text, false);
      }
    } finally {
      activeController = null;
      setStreamingUi(false);
    }
  }

  // --- Déplacement tactile/souris de la fenêtre flottante ---
  function bindDragging(head) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;

    head.addEventListener('pointerdown', (e) => {
      if (mode !== 'floating') return;
      if (e.target.closest('button')) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      originX = dragOffset.x;
      originY = dragOffset.y;
      drawer.classList.add('is-dragging');
      head.setPointerCapture?.(e.pointerId);
    });

    head.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = drawer.getBoundingClientRect();
      const maxLeft = -(window.innerWidth - rect.width - 28);
      const maxTop = -(window.innerHeight - rect.height - 28);
      const nextX = Math.max(Math.min(0, maxLeft), Math.min(10, originX + (e.clientX - startX)));
      const nextY = Math.max(Math.min(0, maxTop), Math.min(10, originY + (e.clientY - startY)));
      dragOffset = { x: Math.round(nextX), y: Math.round(nextY) };
      drawer.style.setProperty('--drag-x', `${dragOffset.x}px`);
      drawer.style.setProperty('--drag-y', `${dragOffset.y}px`);
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      drawer.classList.remove('is-dragging');
      try { sessionStorage.setItem(POS_KEY, JSON.stringify(dragOffset)); } catch { /* ignore */ }
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
  }

  function ensureDrawer() {
    if (drawer) return drawer;

    backdrop = document.createElement('div');
    backdrop.className = 'ai-chat-backdrop';
    backdrop.addEventListener('click', closeDrawer);

    drawer = document.createElement('aside');
    drawer.className = 'ai-chat-drawer';
    drawer.id = 'ai-chat-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Assistant architectural IA');
    drawer.setAttribute('aria-hidden', 'true');

    // Glisser-déposer d'images d'inspiration / croquis sur toute la fenêtre
    drawer.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        drawer.classList.add('is-drop-active');
      }
    });
    drawer.addEventListener('dragleave', (e) => {
      if (!drawer.contains(e.relatedTarget)) drawer.classList.remove('is-drop-active');
    });
    drawer.addEventListener('drop', async (e) => {
      e.preventDefault();
      drawer.classList.remove('is-drop-active');
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        const img = await loadDroppedOrPickedImage(file);
        if (img) setAttachment(img);
      }
    });

    // En-tête déplaçable avec logo ArchiCam AI
    const head = document.createElement('div');
    head.className = 'ai-chat-head';
    const headBrand = document.createElement('div');
    headBrand.className = 'ai-chat-head-brand';
    headBrand.append(makeLogoMark('ai-chat-head-logo', 38));
    const titleWrap = document.createElement('div');
    titleWrap.className = 'ai-chat-title-wrap';
    const kicker = document.createElement('p');
    kicker.className = 'ai-chat-kicker';
    const grip = document.createElement('span');
    grip.className = 'ai-chat-grip';
    grip.setAttribute('aria-hidden', 'true');
    grip.textContent = '⋮⋮';
    kicker.append(grip, document.createTextNode('Copilote d’atelier'));
    const title = document.createElement('h2');
    title.className = 'ai-chat-title';
    title.textContent = 'ArchiCam AI';
    contextLineEl = document.createElement('p');
    contextLineEl.className = 'ai-chat-context-line';
    titleWrap.append(kicker, title, contextLineEl);
    headBrand.append(titleWrap);

    const headActions = document.createElement('div');
    headActions.className = 'ai-chat-head-actions';

    dockToggleBtn = document.createElement('button');
    dockToggleBtn.type = 'button';
    dockToggleBtn.className = 'ai-chat-icon-btn';
    dockToggleBtn.addEventListener('click', () => {
      mode = mode === 'floating' ? 'docked' : 'floating';
      applyLayoutMode();
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ai-chat-icon-btn';
    clearBtn.title = 'Nouvelle conversation';
    clearBtn.setAttribute('aria-label', 'Effacer la conversation');
    clearBtn.textContent = '↺';
    clearBtn.addEventListener('click', () => {
      stopSpeaking();
      if (activeController) activeController.abort();
      history = [];
      try { sessionStorage.setItem(storageKey(activeSlug), '[]'); } catch { /* quota */ }
      if (!isClientPortalMode() && activeSlug) {
        fetch(`api/projects/${encodeURIComponent(activeSlug)}/assistant-history`, { method: 'DELETE' }).catch(() => {});
      }
      setAttachment(null);
      renderThread();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ai-chat-icon-btn';
    closeBtn.title = 'Réduire (Échap)';
    closeBtn.setAttribute('aria-label', 'Réduire l’assistant IA');
    closeBtn.textContent = '—';
    closeBtn.addEventListener('click', closeDrawer);

    headActions.append(dockToggleBtn, clearBtn, closeBtn);
    head.append(headBrand, headActions);
    bindDragging(head);

    // Fil de conversation
    messagesEl = document.createElement('div');
    messagesEl.className = 'ai-chat-messages';
    messagesEl.setAttribute('aria-live', 'polite');

    // Barre aperçu pièce jointe
    attachBar = document.createElement('div');
    attachBar.className = 'ai-chat-attach-bar';
    attachBar.hidden = true;
    const attachPreview = document.createElement('div');
    attachPreview.className = 'ai-chat-attach-preview';
    attachImg = document.createElement('img');
    attachImg.alt = 'Aperçu de l’image jointe';
    attachLabel = document.createElement('span');
    attachPreview.append(attachImg, attachLabel);
    const attachRemove = document.createElement('button');
    attachRemove.type = 'button';
    attachRemove.className = 'ai-chat-attach-remove';
    attachRemove.setAttribute('aria-label', 'Retirer l’image');
    attachRemove.textContent = '×';
    attachRemove.addEventListener('click', () => setAttachment(null));
    attachBar.append(attachPreview, attachRemove);

    // Compositeur
    const composer = document.createElement('form');
    composer.className = 'ai-chat-composer';
    composer.addEventListener('submit', (e) => {
      e.preventDefault();
      void sendMessage();
    });

    textareaEl = document.createElement('textarea');
    textareaEl.className = 'ai-chat-textarea';
    textareaEl.rows = 2;
    textareaEl.placeholder = 'Posez une question, simulez un budget ou déposez un croquis…';
    textareaEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void sendMessage();
      }
    });
    textareaEl.addEventListener('input', () => {
      textareaEl.style.height = 'auto';
      textareaEl.style.height = `${Math.min(126, textareaEl.scrollHeight)}px`;
    });

    const bar = document.createElement('div');
    bar.className = 'ai-chat-composer-bar';

    const mediaTools = document.createElement('div');
    mediaTools.className = 'ai-chat-media-tools';

    captureBtn = document.createElement('button');
    captureBtn.type = 'button';
    captureBtn.className = 'ai-chat-capture-btn';
    captureBtn.textContent = '◎ Vue';
    captureBtn.title = 'Capturer le plan 2D, la visite 3D ou la planche active';
    captureBtn.addEventListener('click', () => {
      const cap = captureCurrentView();
      if (cap && cap.dataUrl) {
        setAttachment(cap);
      } else {
        captureBtn.textContent = 'Indisponible';
        setTimeout(() => { captureBtn.textContent = '◎ Vue'; }, 1600);
      }
    });

    uploadInput = document.createElement('input');
    uploadInput.type = 'file';
    uploadInput.accept = 'image/png,image/jpeg,image/webp';
    uploadInput.hidden = true;
    uploadInput.addEventListener('change', async () => {
      const file = uploadInput.files?.[0];
      uploadInput.value = '';
      if (file) {
        const img = await loadDroppedOrPickedImage(file);
        if (img) setAttachment(img);
      }
    });

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'ai-chat-capture-btn';
    uploadBtn.textContent = '⊕ Image';
    uploadBtn.title = 'Joindre une photo d’inspiration, matériau ou croquis (glisser-déposer aussi supporté)';
    uploadBtn.addEventListener('click', () => uploadInput.click());

    micBtn = document.createElement('button');
    micBtn.type = 'button';
    micBtn.className = 'ai-chat-capture-btn';
    micBtn.textContent = 'Micro';
    micBtn.title = 'Dictée vocale (français)';
    micBtn.setAttribute('aria-label', 'Dicter un message au micro');
    voice.setupDictation(micBtn);

    mediaTools.append(captureBtn, uploadBtn, uploadInput, micBtn);

    if (!isClientPortalMode()) {
      const safetyBtn = document.createElement('button');
      safetyBtn.type = 'button';
      safetyBtn.className = 'ai-chat-capture-btn ai-chat-safety-btn';
      safetyBtn.textContent = 'Sécuriser PDF';
      safetyBtn.title = 'Appliquer toutes les résolutions de sécurité autorisées sur les générateurs PDF (Porte E, cartouche cabinet, conformité)';
      safetyBtn.addEventListener('click', async () => {
        if (safetyBtn.disabled) return;
        safetyBtn.disabled = true;
        safetyBtn.textContent = 'Contrôle…';
        try {
          await runDocumentSafetyPass(activeSlug || detectProjectSlug());
        } finally {
          safetyBtn.disabled = false;
          safetyBtn.textContent = 'Sécuriser PDF';
        }
      });
      mediaTools.append(safetyBtn);
    }

    const sendGroup = document.createElement('div');
    sendGroup.className = 'ai-chat-send-group';

    stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'ai-chat-stop-btn';
    stopBtn.textContent = 'Arrêter';
    stopBtn.hidden = true;
    stopBtn.addEventListener('click', () => activeController?.abort());

    sendBtn = document.createElement('button');
    sendBtn.type = 'submit';
    sendBtn.className = 'ai-chat-send-btn';
    sendBtn.textContent = 'Envoyer';

    sendGroup.append(stopBtn, sendBtn);
    bar.append(mediaTools, sendGroup);
    composer.append(textareaEl, bar);

    drawer.append(head, messagesEl, attachBar, composer);
    document.body.append(backdrop, drawer);
    applyLayoutMode();
    return drawer;
  }

  function openDrawer(prefillPrompt) {
    ensureDrawer();
    activeSlug = detectProjectSlug();
    history = loadHistory(activeSlug);
    updateContextBadge();
    renderThread();
    void hydrateHistoryFromServer(activeSlug);

    if (!isOpen) {
      lastFocused = document.activeElement;
      isOpen = true;
      applyLayoutMode();
      drawer.classList.add('is-open');
      drawer.setAttribute('aria-hidden', 'false');
      if (fabBtn) fabBtn.classList.add('is-hidden');
    }

    if (typeof prefillPrompt === 'string' && prefillPrompt.trim()) {
      void sendMessage(prefillPrompt.trim());
    } else {
      setTimeout(() => textareaEl?.focus(), 60);
    }
  }

  function closeDrawer() {
    if (!isOpen || !drawer) return;
    isOpen = false;
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    if (backdrop) backdrop.classList.remove('is-open');
    if (fabBtn) fabBtn.classList.remove('is-hidden');
    if (lastFocused && typeof lastFocused.focus === 'function') {
      try { lastFocused.focus(); } catch { /* ignore */ }
    }
    lastFocused = null;
  }

  function toggleDrawer() {
    if (isOpen) closeDrawer();
    else openDrawer();
  }

  function mountLauncher() {
    // 1. Bouton dans la barre d'en-tête si disponible
    const existing = document.querySelectorAll('[data-ai-assistant-trigger]');
    existing.forEach((btn) => {
      if (btn.dataset.aiBound) return;
      btn.dataset.aiBound = '1';
      btn.addEventListener('click', toggleDrawer);
      const kbd = btn.querySelector('.ihm-kbd');
      if (kbd) kbd.textContent = `${MOD_KEY}J`;
    });

    if (!existing.length) {
      const studioActions = document.querySelector('.studio-head-actions');
      const editorActions = document.querySelector('.ed-actions');
      const mastheadLinks = document.querySelector('.masthead-links');
      if (studioActions || editorActions || mastheadLinks) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ai-chat-launcher';
        btn.setAttribute('data-ai-assistant-trigger', '1');
        btn.setAttribute('aria-label', `Ouvrir ArchiCam AI (${MOD_KEY}+J)`);
        btn.title = `ArchiCam AI — Copilote d’atelier (${MOD_KEY}+J)`;
        btn.append(makeLogoMark('ai-chat-launcher-logo', 20), document.createTextNode('ArchiCam AI'), makeKbd(`${MOD_KEY}J`));
        btn.addEventListener('click', toggleDrawer);
        if (studioActions) {
          studioActions.append(btn);
        } else if (editorActions) {
          btn.classList.add('ai-chat-launcher--compact');
          editorActions.append(btn);
        } else if (mastheadLinks) {
          btn.classList.add('ai-chat-launcher--compact');
          mastheadLinks.append(btn);
        }
      }
    }

    // 2. Bulle flottante toujours accessible en bas à droite
    if (!fabBtn) {
      fabBtn = document.createElement('button');
      fabBtn.type = 'button';
      fabBtn.className = 'ai-chat-fab';
      fabBtn.id = 'ai-chat-fab';
      fabBtn.setAttribute('aria-label', `Ouvrir ArchiCam AI flottant (${MOD_KEY}+J)`);
      fabBtn.title = `ArchiCam AI flottant (${MOD_KEY}+J)`;
      fabBtn.append(makeLogoMark('ai-chat-fab-logo', 24), document.createTextNode('ArchiCam AI'), makeKbd(`${MOD_KEY}J`));
      fabBtn.addEventListener('click', toggleDrawer);
      document.body.append(fabBtn);
    }
  }

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
      e.preventDefault();
      toggleDrawer();
      return;
    }
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      closeDrawer();
    }
  });

  // --- Déclenchement sûr inter-vues via ?autoAction=&autoParam= (liste blanche stricte) ---
  function runPendingAutoAction() {
    if (isClientPortalMode()) return;
    const page = detectPage();
    if (!['editor', 'viewer', 'accueil'].includes(page)) return;
    try {
      const qs = new URLSearchParams(location.search);
      const act = String(qs.get('autoAction') || '').trim().toLowerCase();
      const param = String(qs.get('autoParam') || '').trim().slice(0, 80);
      const def = AGENT_ACTIONS[act];
      if (!def) return;
      qs.delete('autoAction');
      qs.delete('autoParam');
      const cleanSearch = qs.toString();
      // window.history : `history` désigne ici le fil de discussion (let history = []).
      window.history.replaceState(null, '', `${location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${location.hash || ''}`);
      let tries = 0;
      const attempt = () => {
        if (act === 'run_studio_pipeline') {
          if (page === 'editor' && !window.EditorAPI) {
            if (++tries < 25) setTimeout(attempt, 250);
            return;
          }
          let pendingCfg = null;
          try {
            const raw = sessionStorage.getItem(PIPELINE_KEY);
            if (raw) {
              pendingCfg = JSON.parse(raw);
              sessionStorage.removeItem(PIPELINE_KEY);
            }
          } catch { /* ignore */ }
          openStudioPipelineCard(
            detectProjectSlug(),
            pendingCfg?.brief || param,
            { outputs: pendingCfg?.outputs, autoStart: Boolean(pendingCfg?.autoStart || param) }
          );
          return;
        }
        const ok = def.run(detectProjectSlug(), param);
        if (ok) return;
        if (++tries < 20) setTimeout(attempt, 250);
      };
      setTimeout(attempt, 500);
    } catch { /* ignore */ }
  }

  function initAssistant() {
    mountLauncher();
    runPendingAutoAction();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAssistant, { once: true });
  } else {
    initAssistant();
  }

  window.__archicamAssistant = {
    open: openDrawer,
    close: closeDrawer,
    toggle: toggleDrawer,
    ask: (prompt) => openDrawer(prompt),
    runAction: (id, param = '') => {
      if (isClientPortalMode()) return false;
      const def = AGENT_ACTIONS[String(id || '').toLowerCase()];
      if (!def) return false;
      return def.run(activeSlug || detectProjectSlug(), String(param || ''));
    },
    listActions: () => (isClientPortalMode() ? [] : Object.keys(AGENT_ACTIONS)),
    runStudioPipeline: (brief = '', opts = {}) => {
      if (isClientPortalMode()) return false;
      return openStudioPipelineCard(activeSlug || detectProjectSlug(), brief, opts);
    },
    resolveDocumentSafety: (slug) => {
      openDrawer();
      return runDocumentSafetyPass(slug);
    },
    setMode: (nextMode) => {
      mode = nextMode === 'docked' ? 'docked' : 'floating';
      applyLayoutMode();
    }
  };
})();
