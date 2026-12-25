/**
 * MASTER APPLICATION ORCHESTRATOR
 * Coordonne la scène 3D, la visite au scroll, la visite libre au clavier et le HUD
 */

window.startProjectViewer = () => {
  if (window.PROJECT_ACCESS_FAILED || typeof HOUSE_DATA === 'undefined') return;
  function showViewerError(error) {
    document.getElementById('viewer-error').hidden = false;
    document.querySelector('.ui-layer').hidden = true;
    document.getElementById('scroll-container').hidden = true;
    console.error('Initialisation de la visite impossible', error);
  }
  if (window.PROJECT_DATA_INVALID) { showViewerError('Données de projet invalides'); return; }
  const portalContext = window.PORTAL_CONTEXT;
  const invited = ['read', 'comment'].includes(portalContext?.role);
  if (portalContext?.role) document.getElementById('portal-account').hidden = false;
  if (invited) {
    for (const id of ['btn-export-video', 'btn-ai-studio', 'rg-regen', 'rg-render-film', 'rg-generate-videos', 'rg-open-ai-studio']) {
      const el = document.getElementById(id);
      if (el) el.hidden = true;
    }
    async function checkSession() {
      if (document.hidden) return;
      try {
        const res = await fetch('api/portal/session', { cache: 'no-store' });
        if (!res.ok) return;
        const current = await res.json();
        if (current.project !== portalContext.project || current.role !== portalContext.role) location.replace('portal.html?session=terminee');
      } catch { /* renouveler la vérification après une coupure réseau */ }
    }
    document.addEventListener('visibilitychange', checkSession);
    setInterval(checkSession, 20000);
  }
  const PROJECT_SLUG = window.ACTIVE_PROJECT_SLUG || HOUSE_DATA.meta?.slug || 'villa-serena';
  const viewerTitle = document.querySelector('.project-title');
  viewerTitle.textContent = HOUSE_DATA.meta?.name || 'Visite architecturale';
  const viewerHome = document.getElementById('viewer-home');
  viewerHome.href = `/?project=${encodeURIComponent(PROJECT_SLUG)}`;
  viewerHome.hidden = Boolean(portalContext?.decision);
  const projectApi = endpoint => `${endpoint}?project=${encodeURIComponent(PROJECT_SLUG)}`;
  const projectMedia = path => `projects/${encodeURIComponent(PROJECT_SLUG)}/generated/${path}`;
  if (invited) document.querySelector('.rg-intro').textContent = 'Consultez les images et vidéos partagées pour ce projet.';
  const inVisit = () => window.ProjectWorkspace.isVisit();
  const container = document.getElementById('webgl-container');
  const minimapCanvas = document.getElementById('minimap-canvas');

  // Éléments du HUD
  document.getElementById('hud-wall-height').textContent = LevelHeights.label(HOUSE_DATA, v => clientNumber.format(v));
  const roomNameEl = document.getElementById('hud-room-name');
  const roomSurfaceEl = document.getElementById('hud-room-surface');
  const roomDescEl = document.getElementById('hud-room-desc');
  const elevationPercentEl = document.getElementById('hud-elevation-percent');
  const progressFillEl = document.getElementById('progress-bar-fill');
  const modeBadgeEl = document.getElementById('mode-badge');
  const btnToggleMode = document.getElementById('btn-toggle-mode');
  const fpsHelpEl = document.getElementById('fps-controls-overlay');

  let pinnedView = null;
  let currentMode = 'scroll'; // 'scroll' ou 'walk'
  let scrollProgress = 0.0;
  let activeRoom = null;
  let climb = null;

  // 1. Initialisation de la scène 3D
  let houseScene;
  try { houseScene = new HouseScene(container); }
  catch (error) { showViewerError(error); return; }
  window.houseScene = houseScene; // accès console (débogage)
  houseScene.initRealism();

  // Modèles glTF CC0 (si présents dans HOUSE_DATA.assets) : remplacent les volumes de repli
  // puis fusion du mobilier pour limiter les appels de dessin
  const assetsReady = houseScene.ecoMode
    ? Promise.resolve(0).then(() => { houseScene.mergeFurniture(); houseScene.warmLights(); })
    : new AssetLibrary(houseScene).load().then(n => {
      if (n) console.info(`${n} modèles glTF chargés`);
      houseScene.mergeFurniture();
      houseScene.warmLights();
    });

  // Carte graphique interrompue : la visite reprend seule ; au-delà de 8 s, on propose de recharger
  const viewerPaused = document.getElementById('viewer-paused');
  let pausedTimer = 0;
  houseScene.onContextChange = lost => {
    clearTimeout(pausedTimer);
    viewerPaused.hidden = !lost;
    viewerPaused.lastElementChild.hidden = true;
    if (!lost) return;
    if (tourRecording) tourRecording.lost = tourRecording.stopRequested = true;
    pausedTimer = setTimeout(() => { viewerPaused.lastElementChild.hidden = false; }, 8000);
  };

  // Style du plan initial : rendu de présentation (Photoshop) ou plan encre
  const btnPlanStyle = document.getElementById('btn-plan-style');
  function togglePlanStyle() {
    const s = houseScene.togglePlanStyle();
    btnPlanStyle.textContent = s === 'render' ? 'Plan : Rendu' : 'Plan : Encre';
  }
  btnPlanStyle.addEventListener('click', togglePlanStyle);

  // --- STUDIO DE RENDUS & GALERIE ULTRA-RÉALISTE ---
  const studio = new RenderStudio(houseScene);
  const gallery = document.getElementById('render-gallery');
  const grid = document.getElementById('rg-grid');
  const status = document.getElementById('rg-status');
  const lightbox = document.getElementById('rg-lightbox');
  const publishDialog = document.getElementById('rg-publish-dialog');
  let currentItem = null;
  let galleryTask;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const shortcuts = document.getElementById('viewer-shortcuts');
  try { shortcuts.checked = localStorage.getItem('plan3d:viewer-shortcuts') !== 'off'; } catch { /* préférence facultative */ }
  shortcuts.addEventListener('change', () => {
    try { localStorage.setItem('plan3d:viewer-shortcuts', shortcuts.checked ? 'on' : 'off'); } catch { /* préférence facultative */ }
  });
  let isCompareActive = false;
  let galleryInitialized = false;
  let galleryMediaCache = null;
  let currentPhotoView = null;


  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Contrôle de fidélité (js/fidelityCheck.js) : score enregistré à la génération, sinon calculé localement
  // une fois par image, l'un après l'autre pour ne pas figer la galerie.
  const fidelityCache = new Map();
  let fidelityQueue = Promise.resolve();
  function fidelityFor(aiImage, referenceUrl) {
    if (aiImage.fidelity?.version === FidelityCheck.VERSION) return Promise.resolve(aiImage.fidelity);
    const key = `${referenceUrl}→${aiImage.file}`;
    if (!fidelityCache.has(key)) {
      const task = fidelityQueue.then(() => FidelityCheck.compareUrls(referenceUrl, aiImage.file)).catch(() => null);
      fidelityQueue = task;
      fidelityCache.set(key, task);
    }
    return fidelityCache.get(key);
  }

  const rgFiltersBar = document.getElementById('rg-filters');
  const rgFilterCount = document.getElementById('rg-filter-count');
  let activeGalleryFilter = 'all';

  function applyGalleryFilter(filter = activeGalleryFilter) {
    activeGalleryFilter = filter;
    if (rgFiltersBar) {
      rgFiltersBar.querySelectorAll('button[data-filter]').forEach(btn => {
        btn.setAttribute('aria-selected', String(btn.dataset.filter === filter));
      });
    }
    const cards = [...grid.querySelectorAll('.rg-card')];
    let shown = 0;
    for (const card of cards) {
      const cat = card.dataset.category || '3d';
      const statusTag = card.dataset.fidelityStatus || 'none';
      const isCatalog = card.dataset.catalog === 'true';
      let visible = true;
      if (filter === 'verified') visible = statusTag === 'faithful' || isCatalog || statusTag === 'non-ai';
      else if (filter === 'review') visible = statusTag === 'review' || statusTag === 'unfaithful';
      else if (filter === 'plan') visible = cat === 'plan';
      card.hidden = !visible;
      if (visible) shown++;
    }
    if (rgFilterCount) {
      rgFilterCount.textContent = cards.length ? `${shown} / ${cards.length} vue${cards.length > 1 ? 's' : ''}` : '';
    }
  }
  rgFiltersBar?.addEventListener('click', e => {
    const btn = e.target.closest('button[data-filter]');
    if (btn) applyGalleryFilter(btn.dataset.filter);
  });

  function fidelityBadge(aiImage, referenceUrl, cardEl = null) {
    const badge = document.createElement('span');
    badge.className = 'rg-fidelity is-pending';
    badge.textContent = 'Contrôle géométrique…';
    fidelityFor(aiImage, referenceUrl).then(result => {
      if (!result) { badge.remove(); return; }
      badge.className = `rg-fidelity is-${result.verdict}`;
      badge.textContent = FidelityCheck.describe(result);
      badge.title = 'Part des lignes de la vue 3D retrouvées dans le rendu IA, corrigée du hasard. Garde-fou automatique : le contrôle visuel reste nécessaire.';
      if (cardEl) {
        cardEl.dataset.fidelityStatus = result.verdict || 'review';
        if (activeGalleryFilter !== 'all') applyGalleryFilter(activeGalleryFilter);
      }
    });
    return badge;
  }

  function createViewCard(shot, aiImage, baseImage = null) {
    const card = document.createElement('article');
    const isPlan = shot.category === 'plan' || /plan|coupe|facade|elevation|masse/i.test(`${shot.id || ''} ${shot.label || ''}`);
    card.className = `rg-card rg-view-card${isPlan ? ' is-plan' : ''}`;
    card.dataset.id = shot.id;
    card.dataset.category = isPlan ? 'plan' : '3d';
    const isAi = Boolean(aiImage || shot.generator?.includes('OpenRouter'));
    card.dataset.fidelityStatus = isAi ? (aiImage?.fidelity?.verdict || shot.fidelity?.verdict || 'review') : 'non-ai';
    card.dataset.catalog = String(Boolean(aiImage?.catalog || shot.catalog || baseImage?.catalog));

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'rg-thumb-wrap';
    const badge = document.createElement('span');
    badge.className = `rg-badge ${isAi ? 'rg-badge-ultra' : 'rg-badge-3d'}`;
    badge.textContent = aiImage ? 'Rendu IA disponible' : shot.generator?.includes('OpenRouter') ? (isPlan ? 'Rendu 2D sublimé' : 'Rendu IA') : 'Vue 3D de base';
    thumbWrap.appendChild(badge);

    const img = document.createElement('img');
    img.alt = `${shot.label} — vue 3D de référence`;
    img.loading = 'lazy';
    img.src = shot.url;
    thumbWrap.appendChild(img);
    // Le contrôle n'a de sens que face à l'image réellement envoyée à l'IA : le plan 2D IA part du plan
    // dessiné d'origine, pas de cette capture ; sans référence enregistrée, on ne l'évalue pas.
    const checked = aiImage || (shot.generator?.includes('OpenRouter') && shot.reference ? { ...shot, file: shot.url } : null);
    const knownSource = checked && (checked.reference || shot.id !== 'plan-2d-presentation');
    if (knownSource) thumbWrap.appendChild(fidelityBadge(checked, checked.reference || shot.url, card));
    card.appendChild(thumbWrap);

    const meta = document.createElement('div');
    meta.className = 'rg-card-meta';
    const subText = shot.generator
      ? `Rendu d’ambiance IA · ${isPlan ? 'Planche 2D' : 'Persp. 3D'}`
      : (isPlan ? 'Planche architecturale' : 'Vue capturée depuis la maquette Three.js');
    meta.innerHTML = `<div><div class="rg-card-title">${escapeHtml(shot.label)}</div><div class="rg-card-sub">${escapeHtml(subText)}</div></div>`;
    card.appendChild(meta);

    if (!invited && !aiImage && shot.ext !== 'png') {
      const modelChoice = document.createElement('select');
      modelChoice.className = 'rg-model-choice';
      modelChoice.setAttribute('aria-label', `Modèle de photoréalisation — ${shot.label}`);
      modelChoice.replaceChildren(...Object.entries(IMAGE_MODELS).map(([id, m]) => new Option(m.label, id)));
      const estimate = document.createElement('span');
      estimate.className = 'rg-cost-estimate';
      const updateEstimate = () => { estimate.textContent = `${IMAGE_MODELS[modelChoice.value].estimate} Le coût réel OpenRouter sera affiché après l’appel.`; };
      modelChoice.addEventListener('change', updateEstimate);
      modelChoice.addEventListener('click', event => event.stopPropagation());
      updateEstimate();
      card.append(modelChoice, estimate);
    }

    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'btn-toggle btn-small rg-card-action';
    if (aiImage) {
      Icons.label(action, 'compare', 'Comparer Avant (3D) / Après (IA)');
      action.addEventListener('click', event => {
        event.stopPropagation();
        openLightbox(shot, aiImage, true);
      });
    } else if (shot.reference) {
      Icons.label(action, 'compare', 'Comparer Source / Rendu IA');
      action.addEventListener('click', event => {
        event.stopPropagation();
        openLightbox({ id: `${shot.id}-ref`, label: `${shot.label} (Source technique)`, url: shot.reference }, shot, true);
      });
    } else if (!invited && shot.ext !== 'png') {
      Icons.label(action, 'sparkle', 'Générer le rendu photoréaliste (IA)');
      action.addEventListener('click', event => {
        event.stopPropagation();
        const model = card.querySelector('.rg-model-choice').value;
        photorealize(shot, action, model);
      });
    } else {
      action.textContent = 'Ouvrir la vue';
      action.setAttribute('aria-label', `Ouvrir la vue : ${shot.label}`);
    }
    card.appendChild(action);
    if (!invited) {
      const appendFlags = (target, version) => {
        if (!target?.id) return;
        const flags = document.createElement('div');
        flags.className = 'rg-flags';
        flags.setAttribute('aria-label', `Affectations — ${version}`);
        const flagsLabel = document.createElement('span');
        flagsLabel.className = 'rg-flags-label';
        flagsLabel.textContent = `Affecter — ${version}`;
        flags.append(flagsLabel);
        [['book', 'Cahier de plans'], ['catalog', 'Catalogue']].forEach(([key, label]) => {
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'btn-toggle btn-small rg-flag';
          const paint = () => {
            toggle.setAttribute('aria-pressed', String(target[key] === true));
            Icons.label(toggle, target[key] ? 'check' : key === 'catalog' ? 'gallery' : 'book', label);
            toggle.title = `${target[key] ? 'Retirer de' : 'Ajouter au'} ${label.toLowerCase()} — ${version}`;
            toggle.setAttribute('aria-label', `${target[key] ? 'Retirer du' : 'Ajouter au'} ${label.toLowerCase()} — ${version} : ${shot.label}`);
          };
          paint();
          toggle.addEventListener('click', async event => {
            event.stopPropagation();
            toggle.disabled = true;
            try {
              const nextValue = !target[key];
              const payload = { [key]: nextValue };
              if (nextValue && typeof DeliverableGate !== 'undefined' && DeliverableGate.isAiRender(target)) {
                let fidelity = target.fidelity || null;
                if (fidelity?.version !== FidelityCheck.VERSION && target.reference) {
                  fidelity = await fidelityFor({ file: target.file || target.url, fidelity }, target.reference);
                }
                const decision = DeliverableGate.evaluate({ ...target, fidelity });
                if (!decision.eligible) {
                  const overrideRes = await requestGateOverride({
                    targetId: target.id,
                    targetLabel: shot.label,
                    destination: label,
                    decisionReason: decision.reason,
                    fidelity
                  });
                  if (!overrideRes) {
                    status.textContent = `Affectation refusée (Porte E) : ${decision.reason}.`;
                    return;
                  }
                  payload.fidelityOverride = overrideRes.override;
                }
              }
              const res = await setImageFlags(target.id, payload);
              target[key] = nextValue;
              if (res?.fidelityOverride) { target.fidelityOverride = res.fidelityOverride; target.fidelityAccepted = true; }
              paint();
            } catch (error) { status.textContent = error.message; }
            finally { toggle.disabled = false; }
          });
          flags.append(toggle);
        });
        card.appendChild(flags);
      };
      // La capture Three.js et sa retouche IA sont deux images distinctes, chacune avec ses propres choix.
      if (baseImage || !shot.reference) {
        appendFlags(baseImage || { id: `render-${shot.id}`, catalog: false, book: false }, 'vue 3D');
      }
      if (aiImage?.id) appendFlags(aiImage, 'retouche IA');
      else if (shot.reference && shot.id) appendFlags(shot, 'rendu IA');
    }
    if (action.textContent !== 'Ouvrir la vue') {
      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'btn-toggle btn-small rg-card-action';
      view.textContent = 'Ouvrir la vue';
      view.setAttribute('aria-label', `Ouvrir la vue : ${shot.label}`);
      card.appendChild(view);
    }
    card.onclick = () => {
      if (shot.reference) {
        openLightbox({ id: `${shot.id}-ref`, label: `${shot.label} (Source technique)`, url: shot.reference }, shot, false);
      } else {
        openLightbox(shot, aiImage, false);
      }
    };
    return card;
  }

  // Construction d'une carte vidéo
  function createVideoCard(item) {
    const card = document.createElement('div');
    card.className = 'rg-card rg-card-video';
    card.dataset.id = item.id;
    card.dataset.category = 'videos';

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'rg-thumb-wrap';

    const badge = document.createElement('div');
    badge.className = 'rg-badge rg-badge-video';
    const videoSourceLabel = item.sourceLabel || (item.generator === 'MediaRecorder local'
      ? 'Capture 3D locale'
      : item.generator ? 'Rendu IA' : 'Vidéo');
    badge.textContent = videoSourceLabel;
    thumbWrap.appendChild(badge);

    if (item.duration) {
      const dur = document.createElement('div');
      dur.className = 'rg-duration-pill';
      dur.textContent = `${item.duration}s`;
      thumbWrap.appendChild(dur);
    }

    const playOverlay = document.createElement('div');
    playOverlay.className = 'rg-play-overlay';
    playOverlay.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
    thumbWrap.appendChild(playOverlay);

    if (item.poster) {
      const img = document.createElement('img');
      img.alt = item.label;
      img.loading = 'lazy';
      img.src = item.poster;
      thumbWrap.appendChild(img);
    }
    card.appendChild(thumbWrap);

    const meta = document.createElement('div');
    meta.className = 'rg-card-meta';
    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'rg-card-title'; title.textContent = item.label;
    const description = document.createElement('div');
    description.className = 'rg-card-sub';
    description.textContent = `${item.duration ? item.duration + ' s · ' : ''}${videoSourceLabel} · ${String(item.format || item.file.split('.').pop()).toUpperCase()}`;
    info.append(title, description);
    const play = document.createElement('button');
    play.type = 'button'; play.className = 'btn-toggle btn-small'; play.textContent = 'Visionner';
    play.setAttribute('aria-label', `Visionner : ${item.label}`);
    meta.append(info, play);
    card.appendChild(meta);

    card.onclick = () => openLightbox(item, false);
    return card;
  }

  /** Prompt IA déduit de l'état réel du projet : pièce de la vue, finitions affichées, soleil, ville et inventaire frustum (js/aiPrompt.js). */
  function projectPrompt(item, is2DPlan, extra = {}) {
    const room = item.shot?.room || item.room;
    const roomData = room ? HOUSE_DATA.rooms.find(r => r.id === room) : null;
    const night = Boolean(item.shot?.night || item.night);
    const hour = night ? SolarStudy.evening : houseScene.solarTarget;
    return AiPrompt.build({
      kind: is2DPlan ? 'plan2d' : roomData ? 'interior' : 'exterior',
      styling: HOUSE_DATA.config?.aiStyling === 'sober' ? 'sober' : 'showcase',
      room: roomData,
      finishes: { floor: document.getElementById('client-floor')?.value, facade: document.getElementById('client-facade')?.value },
      sun: AiPrompt.sunAt(hour, houseScene.solarGeo, SolarStudy),
      night,
      city: HOUSE_DATA.estimate?.city || 'douala',
      planVersion: AiPrompt.planVersion(HOUSE_DATA),
      inventory: extra.inventory || null,
      hasStructuralGuide: Boolean(extra.hasStructuralGuide),
      hasStyleAnchor: Boolean(extra.hasStyleAnchor),
      anchorIndex: extra.anchorIndex || null,
      retryHint: extra.retryHint || ''
    });
  }

  async function optimizeImageForAI(dataUrl, maxDim = 1376) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h || (w <= maxDim && h <= maxDim)) return resolve(dataUrl);
        if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
        else { w = Math.round(w * maxDim / h); h = maxDim; }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  async function imageDataUrl(url) {
    if (url && url.startsWith('data:image/')) return url;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Image source inaccessible (HTTP ${response.status})`);
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Lecture du rendu source impossible'));
      reader.readAsDataURL(blob);
    });
  }

  function imageDimensions(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('Dimensions de l’image générée illisibles'));
      img.src = dataUrl;
    });
  }

  /**
   * Modèles de photoréalisation proposés (identifiants vérifiés sur l'API publique OpenRouter, novembre 2026).
   * La liste autorisée côté serveur est IMAGE_MODELS dans serve.js : garder les deux alignées.
   */
  const IMAGE_MODELS = {
    'google/gemini-3.1-flash-image': { label: 'Gemini 3.1 Flash Image — rendu final, ≈ 0,068 $', estimate: 'Estimation indicative : ≈ 0,068 $ pour une image (coût observé).' },
    'microsoft/mai-image-2.7-flash': { label: 'MAI-Image 2.7 Flash — coût variable par jeton', estimate: 'Estimation variable : 1,75 $/M jetons texte, 10 $/M jetons image ; total exact inconnu avant génération.' },
    'bytedance-seed/seedream-5-0-flash': { label: 'Seedream 5.0 Flash — brouillon rapide, ≈ 0,018 $', estimate: 'Brouillon rapide : ≈ 0,018 $ pour une image 1K (4,31 $ par million de jetons image). Pour comparer des ambiances avant le rendu final.' }
  };

  const gateOverrideHistory = typeof GateReviewUI !== 'undefined' ? GateReviewUI.createOverrideHistory() : null;
  async function requestGateOverride({ targetId, targetLabel, destination, decisionReason, fidelity }) {
    const dialogEl = document.getElementById('gate-override-dialog');
    if (typeof GateReviewUI !== 'undefined' && dialogEl) {
      return GateReviewUI.openGateOverrideDialog(dialogEl, {
        targetId,
        targetLabel,
        destination,
        decisionReason,
        fidelity,
        history: gateOverrideHistory,
        gateApi: typeof DeliverableGate !== 'undefined' ? DeliverableGate : null
      });
    }
    return null;
  }

  function choosePublicationTargets(label, fidelity = null) {
    if (!publishDialog?.showModal) return Promise.resolve(null);
    const form = document.getElementById('rg-publish-form');
    const catalog = document.getElementById('rg-publish-catalog');
    const book = document.getElementById('rg-publish-book');
    const decision = typeof DeliverableGate !== 'undefined'
      ? DeliverableGate.evaluate({ id: 'photor-draft', ai: true, fidelity })
      : { eligible: fidelity?.verdict === 'faithful', reason: fidelity ? FidelityCheck.describe(fidelity) : 'Contrôle géométrique absent' };
    const warning = !decision.eligible
      ? ` Contrôle géométrique (Porte E) : ${decision.reason}. Ce rendu n’est pas classé « Fidèle au plan » : régénérez-le ou saisissez un motif de forçage tracé.`
      : ` Contrôle géométrique : ${FidelityCheck.describe(fidelity)}.`;
    document.getElementById('rg-publish-caption').textContent = `« ${label} » a été généré et enregistré. Sélectionnez les livrables souhaités.${warning}`;
    document.getElementById('rg-publish-status').textContent = '';
    catalog.checked = false;
    book.checked = false;
    publishDialog.returnValue = '';
    return new Promise(resolve => {
      publishDialog.addEventListener('close', async () => {
        const chosen = publishDialog.returnValue === 'save' ? { catalog: catalog.checked, book: book.checked } : null;
        // Porte E : tout rendu IA non « faithful » exige un forçage explicite tracé pour entrer dans les livrables.
        if (chosen && !decision.eligible && (chosen.catalog || chosen.book)) {
          const dest = [chosen.catalog ? 'Catalogue' : '', chosen.book ? 'Cahier de plans' : ''].filter(Boolean).join(' & ');
          const overrideRes = await requestGateOverride({
            targetId: 'photor-draft',
            targetLabel: label,
            destination: dest || 'Livrables',
            decisionReason: decision.reason,
            fidelity
          });
          if (!overrideRes) {
            resolve({ catalog: false, book: false });
            return;
          }
          resolve({ ...chosen, fidelityOverride: overrideRes.override });
          return;
        }
        resolve(chosen);
      }, { once: true });
      publishDialog.showModal();
      form.querySelector('[value="save"]')?.focus();
    });
  }

  /** Cherche un rendu photoréaliste déjà validé « Catalogue » du même type (intérieur/extérieur) comme ancre de cohérence matériaux. */
  async function findStyleAnchorDataUrl(item, is2DPlan) {
    if (is2DPlan) return null;
    try {
      const media = await loadGalleryMedia();
      const wantInterior = Boolean(item.shot?.room || item.room || item.shot?.interior);
      const currentId = `photor-${item.id}`;
      const candidate = (media.images || []).find(img =>
        img && img.catalog === true && img.id !== currentId && img.file
        && !/plan-2d/i.test(img.id || '')
        && (img.fidelity?.verdict === 'faithful' || img.source === 'architect')
        && Boolean(img.room) === wantInterior
      );
      if (!candidate) return null;
      return await optimizeImageForAI(await imageDataUrl(candidate.file), 1024);
    } catch {
      return null;
    }
  }

  async function askRenderConfirmation(title, message, confirmLabel = 'Générer') {
    if (window.ArchiConfirm && typeof window.ArchiConfirm.ask === 'function') {
      return window.ArchiConfirm.ask({ title, message, confirmLabel, cancelLabel: 'Annuler' });
    }
    return confirm(`${title}\n\n${message}`);
  }

  async function photorealize(item, button, model) {
    const costEstimate = IMAGE_MODELS[model]?.estimate || 'Coût variable selon le modèle.';
    const okToRun = await askRenderConfirmation(
      `Photoréalisation IA — ${item.label}`,
      `Générer un rendu IA avec ${model} ?\n\n${costEstimate}\n\nL’appel est facturable ; le coût réel sera affiché après génération.`,
      'Lancer le rendu IA'
    );
    if (!okToRun) return;
    button.disabled = true;
    button.textContent = 'Génération…';
    status.textContent = `Préparation des passes géométriques et photoréalisation de « ${item.label} »…`;
    try {
      const is2DPlan = item.id === 'plan-2d-presentation';
      const originalPlanUrl = is2DPlan && window.HOUSE_DATA?.config?.planImage?.url;
      const sourceUrl = originalPlanUrl || item.url;

      // Multi-passes anti-hallucination (color 16:9 propre sans vignettage + arêtes structurelles pures + inventaire frustum)
      let passes = null;
      if (!is2DPlan && item.shot && typeof renderStudio?.captureStructuralPasses === 'function') {
        const night = Boolean(item.shot?.night || item.night);
        const solar = { hour: night ? SolarStudy.evening : houseScene.solarTarget, solar: houseScene.solarGeo };
        try {
          passes = renderStudio.captureStructuralPasses(item.shot, 1280, 720, { solar, straightenVerticals: true });
        } catch {
          passes = null;
        }
      }

      const rawSource = passes?.color || await imageDataUrl(sourceUrl);
      const source = await optimizeImageForAI(rawSource, 1376);
      const inputReferences = [{ type: 'image_url', image_url: { url: source } }];
      const hasStructuralGuide = Boolean(passes?.edges);
      if (hasStructuralGuide) {
        inputReferences.push({ type: 'image_url', image_url: { url: passes.edges } });
      }
      const styleAnchorUrl = await findStyleAnchorDataUrl(item, is2DPlan);
      const hasStyleAnchor = Boolean(styleAnchorUrl && inputReferences.length < 5);
      const anchorIndex = hasStyleAnchor ? inputReferences.length + 1 : null;
      if (hasStyleAnchor) {
        inputReferences.push({ type: 'image_url', image_url: { url: styleAnchorUrl } });
      }

      const runAttempt = async (retryHint = '') => {
        const { prompt: promptToUse, tags: promptTags } = projectPrompt(item, is2DPlan, {
          inventory: passes?.inventory || null,
          hasStructuralGuide,
          hasStyleAnchor,
          anchorIndex,
          retryHint
        });
        const response = await fetch('api/ai/images', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model, prompt: promptToUse, aspect_ratio: is2DPlan ? '1:1' : '16:9',
            input_references: inputReferences
          })
        });
        const result = await response.json();
        if (!response.ok || result.error) throw new Error(result.error?.message || result.error || `HTTP ${response.status}`);
        const generated = result.data?.[0];
        const output = generated?.b64_json
          ? `data:${generated.media_type || 'image/png'};base64,${generated.b64_json}`
          : generated?.url;
        if (!output) throw new Error('Le modèle n’a pas renvoyé d’image.');
        const image = await imageDataUrl(output);
        const dimensions = await imageDimensions(image);
        status.textContent = 'Contrôle géométrique du rendu face à la maquette…';
        const fidelity = (hasStructuralGuide && typeof FidelityCheck.compareStructural === 'function')
          ? await FidelityCheck.compareStructural(passes.edges, image, { projectedZones: passes.projectedZones, fallbackRefUrl: rawSource }).catch(() => null)
          : await FidelityCheck.compareUrls(rawSource, image).catch(() => null);
        return { result, image, dimensions, fidelity, promptToUse, promptTags };
      };

      let best = await runAttempt('');
      if (best.fidelity && best.fidelity.verdict !== 'faithful' && typeof FidelityCheck.retryGuidance === 'function') {
        const diag = FidelityCheck.describe(best.fidelity);
        const retryOk = await askRenderConfirmation(
          'Écart géométrique détecté — ré-essai ciblé ?',
          `Le contrôle géométrique a signalé : ${diag}.\n\nSouhaitez-vous lancer un ré-essai ciblé en verrouillant la zone fautive ?\n${costEstimate}`,
          'Relancer 1 ré-essai ciblé'
        );
        if (retryOk) {
          status.textContent = `Ré-essai ciblé de « ${item.label} » avec correction de la zone signalée…`;
          const second = await runAttempt(FidelityCheck.retryGuidance(best.fidelity));
          if (!best.fidelity || (second.fidelity && (second.fidelity.verdict === 'faithful' || second.fidelity.score > best.fidelity.score))) {
            best = second;
          }
        }
      }

      const { result, image, dimensions, fidelity, promptToUse, promptTags } = best;
      const id = `photor-${item.id}`;
      const matchedRoom = item.shot?.room ? HOUSE_DATA.rooms.find(r => r.id === item.shot.room) : null;
      const warmNotes = (!is2DPlan && (matchedRoom || item.shot?.interior) && typeof AiPrompt !== 'undefined' && typeof AiPrompt.warmRoomCaption === 'function')
        ? AiPrompt.warmRoomCaption(matchedRoom || { name: item.label }, { label: item.label, floor: promptTags?.floor })
        : '';
      const saveResponse = await fetch(projectApi('api/save-generated'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id, data: image,
          metadata: {
            reference: is2DPlan
              ? (originalPlanUrl ? projectMedia(originalPlanUrl.replace(/^projects\/[^/]+\//, '')) : projectMedia('renders/plan-2d-presentation.png'))
              : (item.ext === 'png' ? projectMedia('renders/plan-2d-presentation.png') : projectMedia(`renders/${item.id}.jpg`)),
            room: item.shot?.room || null,
            label: `${item.label} — ${is2DPlan ? 'plan colorisé IA' : 'photoréaliste'}`,
            notes: warmNotes || undefined,
            width: dimensions.width, height: dimensions.height, model,
            prompt: promptToUse, tags: promptTags, fidelity
          }
        })
      });
      const saved = await saveResponse.json();
      if (!saveResponse.ok || !saved.ok) throw new Error(saved.error || `Enregistrement impossible (HTTP ${saveResponse.status})`);
      galleryMediaCache = null;
      photoAvailability.clear();
      let media = await loadGalleryMedia(true);
      let aiImage = aiImageForShot(item, media.images) || saved.item;
      const cost = result.usage?.cost !== undefined ? ` · ${Number(result.usage.cost).toFixed(3)} $` : '';
      const check = fidelity ? ` · ${FidelityCheck.describe(fidelity)}` : '';
      status.textContent = `Proposition IA enregistrée${cost}${check}. Vérifiez-la face à la maquette ; elle n’est pas encore publiée.`;
      const destinations = await choosePublicationTargets(item.label, fidelity);
      if (destinations) {
        try {
          await setImageFlags(id, destinations);
          media = await loadGalleryMedia(true);
          aiImage = aiImageForShot(item, media.images) || saved.item;
          const published = [destinations.catalog && 'catalogue d’intérieurs', destinations.book && 'cahier d’ambiance'].filter(Boolean);
          status.textContent = published.length
            ? `Rendu ajouté au ${published.join(' et au ')}.`
            : 'Rendu conservé dans la galerie, sans ajout aux livrables.';
        } catch (error) {
          document.getElementById('rg-publish-status').textContent = `Enregistrement des choix impossible : ${error.message}`;
          status.textContent = `Rendu enregistré, mais publication non mise à jour : ${error.message}`;
        }
      } else status.textContent += ' Vous pourrez choisir ses destinations depuis la galerie.';
      galleryInitialized = false;
      await buildGallery();
      openLightbox(item, aiImage, true);
    } catch (error) {
      status.textContent = `Photoréalisation impossible : ${error.message}`;
      button.textContent = 'Réessayer';
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  // Les vues 3D et IA sont regroupées par angle de caméra, sans onglets ni doublons.

  async function loadGalleryMedia(force = false) {
    if (galleryMediaCache && !force) return galleryMediaCache;
    try {
      const response = await fetch(projectApi('api/gallery/media'), { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      galleryMediaCache = await response.json();
    } catch (error) {
      galleryMediaCache = { images: [], videos: [], unavailable: true };
    }
    return galleryMediaCache;
  }

  // Ajoute ou retire une image publiée du catalogue des intérieurs ou du cahier de plans (architecte).
  async function setImageFlags(id, flags) {
    const response = await fetch(projectApi('api/gallery/flags'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...flags })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error(result.error || `Enregistrement du choix impossible (HTTP ${response.status})`);
    galleryMediaCache = null;
    return result;
  }

  function aiImageForShot(shot, images) {
    const ref = shot.id === 'plan-2d-presentation'
      ? projectMedia('renders/plan-2d-presentation.png')
      : projectMedia(`renders/${shot.id}.jpg`);
    const aliases = shot.id === 'plan-2d-presentation' ? ['plan-2d-photoshop', 'photor-plan-2d'] : [];
    const matches = images.filter(image => image.reference === ref || image.id === shot.id || image.id === `photor-${shot.id}` || aliases.includes(image.id));
    matches.sort((a, b) => Number(b.id === `photor-${shot.id}`) - Number(a.id === `photor-${shot.id}`));
    return matches[0] || null;
  }

  function addSection(title, description) {
    const header = document.createElement('div');
    header.className = 'rg-section-header';
    header.innerHTML = `<span class="rg-section-title">${title}</span><span class="rg-section-desc">${description}</span>`;
    grid.appendChild(header);
  }

  // Une seule carte par angle : elle montre toujours la capture Three.js de ce projet.
  async function buildGallery() {
    grid.innerHTML = '';
    status.textContent = 'Vérification des images réellement disponibles…';
    const media = await loadGalleryMedia(true);
    if (media.unavailable && invited) {
      status.textContent = 'Impossible de charger les médias du projet pour le moment.';
      const reload = document.createElement('button');
      reload.type = 'button';
      reload.className = 'btn-toggle btn-small';
      reload.textContent = 'Réessayer';
      reload.addEventListener('click', () => void buildGallery());
      grid.appendChild(reload);
      return;
    }
    const shots3D = invited ? studio.getExisting3DShots().filter(shot => media.renders?.includes(shot.url)) : studio.results;
    if (invited) {
      const added = new Set(shots3D.map(shot => shot.url));
      for (const url of media.renders || []) {
        if (added.has(url)) continue;
        const name = url.split('/').pop();
        const id = name.replace(/\.[^.]+$/, '');
        shots3D.push({ id, label: id.replace(/[-_]/g, ' '), url, ext: name.split('.').pop() });
      }
    }

    addSection('Vues de la maquette 3D', 'Captures locales gratuites · les rendus IA disponibles se comparent sur la même carte');
    let withAI = 0;
    shots3D.forEach(shot => {
      const aiImage = aiImageForShot(shot, media.images);
      const baseImage = media.images.find(image => image.id === `render-${shot.id}`) || null;
      if (aiImage) withAI++;
      grid.appendChild(createViewCard(shot, aiImage, baseImage));
    });

    const extra = media.images.filter(image => !shots3D.some(shot => aiImageForShot(shot, [image])));
    if (extra.length) {
      addSection('Planches & élévations architecturales (IA)', 'Rendus d’ambiance 2D, élévations et coupes sublimés par IA');
      extra.forEach(image => grid.appendChild(createViewCard({ ...image, url: image.file, ext: image.file.split('.').pop() }, null)));
    }
    if (media.videos.length) {
      addSection('Animations vidéo disponibles', 'Seuls les fichiers MP4 présents sont affichés');
      media.videos.forEach(video => grid.appendChild(createVideoCard(video)));
    }

    if (!grid.querySelector('.rg-card')) {
      const empty = document.createElement('p');
      empty.textContent = invited ? 'Aucun média n’a encore été partagé pour ce projet.' : 'Aucune capture disponible pour ce projet.';
      grid.appendChild(empty);
    }
    status.textContent = `${shots3D.length} vues 3D ${invited ? 'enregistrées' : 'capturées gratuitement'} · ${withAI} rendu(s) IA disponible(s)${media.videos.length ? ` · ${media.videos.length} vidéo(s)` : ''}`;
    galleryInitialized = true;
    applyGalleryFilter(activeGalleryFilter);
  }

  // Visionneuse commune : une vue 3D de base, avec comparaison IA uniquement si un fichier réel existe.
  function openLightbox(item, aiImage = null, startInCompareMode = false) {
    if (!gallery.open) return;
    currentItem = item;
    const fullImg = document.getElementById('rg-full');
    const videoEl = document.getElementById('rg-video');
    const compareView = document.getElementById('rg-compare-view');
    const compare3D = document.getElementById('rg-compare-3d');
    const compareGen = document.getElementById('rg-compare-gen');
    const btnCompare = document.getElementById('rg-btn-compare');
    const btnGoto = document.getElementById('rg-goto');
    const dlLink = document.getElementById('rg-download');
    const captionEl = document.getElementById('rg-caption');
    const metaEl = document.getElementById('rg-meta');
    const promptBox = document.getElementById('rg-prompt-box');
    const promptText = document.getElementById('rg-prompt-text');

    fullImg.classList.add('hidden');
    videoEl.classList.add('hidden');
    videoEl.pause();
    videoEl.removeAttribute('poster');
    videoEl.removeAttribute('src');
    videoEl.load();
    compareView.classList.add('hidden');
    btnCompare.classList.add('hidden');
    promptBox.classList.add('hidden');
    isCompareActive = false;

    if (item.type === 'video') {
      videoEl.classList.remove('hidden');
      videoEl.src = item.file;
      if (item.poster) videoEl.poster = item.poster;
      videoEl.play().catch(() => {});
      captionEl.textContent = item.label;
      const sourceLabel = item.sourceLabel || (item.generator === 'MediaRecorder local'
        ? 'Capture 3D locale'
        : item.generator ? 'Rendu IA' : 'Vidéo');
      metaEl.textContent = `${item.duration ? item.duration + ' s · ' : ''}${sourceLabel} · Vidéo ${(item.format || item.file.split('.').pop()).toUpperCase()} disponible`;
      dlLink.href = item.file;
      dlLink.download = item.file.split('/').pop() || `${item.id}.mp4`;
      btnGoto.style.display = 'none';
    } else {
      const baseUrl = item.url || item.file;
      const matchingShot = item.shot || studio.shots.find(shot => shot.id === item.id);
      const isPlanLike = item.category === 'plan' || /plan|coupe|facade|elevation|masse/i.test(`${item.id || ''} ${item.label || ''} ${aiImage?.label || ''}`);
      lightbox.classList.toggle('is-plan-view', Boolean(isPlanLike));
      fullImg.classList.toggle('is-plan-media', Boolean(isPlanLike));
      compareView.querySelectorAll('.rg-compare-panel').forEach(p => p.classList.toggle('is-plan-view', Boolean(isPlanLike)));

      captionEl.textContent = item.label;
      if (item.reference || (aiImage && aiImage.reference)) {
        metaEl.textContent = 'Planche technique avant · rendu d’ambiance IA après';
      } else if (aiImage) {
        metaEl.textContent = 'Vue Three.js avant · rendu IA après';
      } else {
        metaEl.textContent = item.generator || (isPlanLike ? 'Planche architecturale' : 'Capture locale de la maquette Three.js');
      }
      let currentFidelity = aiImage?.fidelity || null;
      let inspectorHandle = null;
      if (aiImage && (aiImage.reference || item.id !== 'plan-2d-presentation')) {
        fidelityFor(aiImage, aiImage.reference || baseUrl).then(result => {
          if (result && currentItem === item) {
            currentFidelity = result;
            metaEl.textContent += ` · ${FidelityCheck.describe(result)}`;
            if (inspectorHandle && typeof inspectorHandle.updateFidelity === 'function') {
              inspectorHandle.updateFidelity(result);
            }
          }
        });
      }
      dlLink.href = aiImage ? aiImage.file : baseUrl;
      dlLink.download = `${aiImage ? aiImage.id : item.id}.${aiImage ? (aiImage.file.split('.').pop() || 'png') : (item.ext || 'jpg')}`;
      btnGoto.style.display = matchingShot ? '' : 'none';
      fullImg.classList.remove('hidden');
      fullImg.src = baseUrl;
      fullImg.alt = item.label;

      if (aiImage) {
        btnCompare.classList.remove('hidden');
        const toggleCompare = enable => {
          isCompareActive = enable;
          if (enable) {
            fullImg.classList.add('hidden');
            compareView.classList.remove('hidden');
            if (typeof GateReviewUI !== 'undefined' && typeof GateReviewUI.renderFidelityInspector === 'function') {
              inspectorHandle = GateReviewUI.renderFidelityInspector(compareView, {
                beforeUrl: baseUrl,
                afterUrl: aiImage.file,
                label: item.label,
                fidelity: currentFidelity
              });
            } else {
              if (compare3D) compare3D.src = baseUrl;
              if (compareGen) compareGen.src = aiImage.file;
            }
            Icons.label(btnCompare, 'gallery', 'Afficher une seule vue');
          } else {
            compareView.classList.add('hidden');
            fullImg.classList.remove('hidden');
            fullImg.src = baseUrl;
            Icons.label(btnCompare, 'compare', 'Comparer Avant (3D) / Après (IA)');
          }
        };
        btnCompare.onclick = () => toggleCompare(!isCompareActive);
        toggleCompare(startInCompareMode);
        if (aiImage.prompt || aiImage.notes) {
          promptBox.classList.remove('hidden');
          promptText.innerHTML = `${aiImage.prompt ? `<div><strong>Prompt :</strong> ${escapeHtml(aiImage.prompt)}</div>` : ''}${aiImage.notes ? `<div style="margin-top:4px;"><strong>Notes :</strong> ${escapeHtml(aiImage.notes)}</div>` : ''}`;
        }
      }
    }
    lightbox.classList.remove('hidden');
    if (!lightbox.open) lightbox.showModal();
  }

  function closeLightbox() {
    const videoEl = document.getElementById('rg-video');
    if (videoEl) {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    }
    const fullImg = document.getElementById('rg-full');
    if (fullImg) fullImg.classList.remove('is-plan-media');
    if (lightbox) {
      lightbox.classList.remove('is-plan-view');
      if (lightbox.open) lightbox.close();
      lightbox.classList.add('hidden');
    }
  }

  async function generateRenders() {
    const regenButton = document.getElementById('rg-regen');
    regenButton.disabled = true;
    status.textContent = 'Capture locale gratuite des vues Three.js…';
    await assetsReady;
    let n = 0;
    const t0 = performance.now();
    try {
      await studio.generateAll(() => {
        n++;
        status.textContent = `Capture 3D ${n} / ${studio.shots.length + (houseScene.presentationCanvas ? 1 : 0)} — sans frais`;
      });
      galleryInitialized = false;
      photoAvailability.clear();
      await buildGallery();
      const duration = ((performance.now() - t0) / 1000).toFixed(1);
      status.textContent = `${studio.results.length} vues actualisées gratuitement en ${duration} s · les appels IA sont séparés et facturés`;
    } catch (error) {
      status.textContent = `Capture des vues 3D impossible : ${error.message}`;
    } finally {
      regenButton.disabled = false;
    }
  }

  async function generateAIVideos() {
    const button = document.getElementById('rg-generate-videos');
    button.disabled = true;
    const failures = [];
    try {
      const quoteResponse = await fetch('api/ai/video-quote', { cache: 'no-store' });
      const quote = await quoteResponse.json();
      if (!quoteResponse.ok) throw new Error(quote.error || `Devis indisponible (HTTP ${quoteResponse.status})`);
      const clips = [
        { id: 'anim-arrivee', label: 'Arrivée sur la façade sud', source: 'facade-sud.jpg' },
        { id: 'anim-sejour', label: 'Panoramique du séjour', source: 'sejour.jpg' }
      ];
      const present = new Set((await loadGalleryMedia(true)).videos.map(video => video.id));
      for (const clip of clips) {
        if (present.has(clip.id)) {
          status.textContent = `« ${clip.label} » existe déjà ; génération ignorée pour éviter de l’écraser.`;
          continue;
        }
        const perClip = Number(quote.estimatedPerClip);
        const estimateText = Number.isFinite(perClip) ? `${perClip.toFixed(4)} $` : 'coût variable';
        if (!confirm(`Générer « ${clip.label} » depuis ${clip.source} ?\n\nModèle : ${quote.model}\nDurée : ${quote.duration} s · résolution : ${quote.resolution} · sans audio\nEstimation : ${estimateText} pour ce clip.\n\nLe tarif réel peut varier ; chaque clip est un appel OpenRouter facturable. Confirmer cet appel ?`)) {
          status.textContent = `Génération annulée pour « ${clip.label} » ; aucun appel n’a été soumis.`;
          continue;
        }
        try {
          status.textContent = `Soumission OpenRouter de « ${clip.label} »…`;
          const submitResponse = await fetch('api/ai/videos', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              clipId: clip.id,
              project: PROJECT_SLUG,
              pace: scrollTour.pace,
              livingPeople: houseScene.livingSceneEnabled !== false,
              livingEnvironment: true
            })
          });
          const submitted = await submitResponse.json();
          if (!submitResponse.ok) throw new Error(submitted.error || `HTTP ${submitResponse.status}`);
          let result = null;
          for (let attempt = 0; attempt < 90; attempt++) {
            status.textContent = `Génération de « ${clip.label} » via Seedance 2.5 Flash… (${submitted.status || 'en cours'})`;
            await new Promise(resolve => setTimeout(resolve, 10000));
            const pollResponse = await fetch(`api/ai/videos/status?clipId=${encodeURIComponent(clip.id)}&project=${encodeURIComponent(PROJECT_SLUG)}`, { cache: 'no-store' });
            result = await pollResponse.json();
            if (!pollResponse.ok) throw new Error(result.error || `Suivi HTTP ${pollResponse.status}`);
            if (result.status === 'completed') break;
            if (['failed', 'cancelled', 'expired'].includes(result.status)) throw new Error(result.error || `La tâche a terminé avec le statut « ${result.status} »`);
          }
          if (!result || result.status !== 'completed') throw new Error('Délai de suivi dépassé ; vérifiez le statut depuis la galerie avant de relancer.');
          const realCost = Number.isFinite(Number(result.actualCost)) ? ` · coût réel ${Number(result.actualCost).toFixed(4)} $` : '';
          status.textContent = `${clip.label} enregistrée en local${realCost}.`;
          present.add(clip.id);
          galleryMediaCache = null;
          galleryInitialized = false;
          await buildGallery();
        } catch (error) {
          failures.push(`${clip.label} : ${error.message}`);
          status.textContent = `Échec de « ${clip.label} » : ${error.message}`;
        }
      }
      if (failures.length) status.textContent = `Génération terminée avec erreur(s) : ${failures.join(' · ')}`;
      else if (present.size) status.textContent = `${present.size} clip(s) vidéo disponible(s) dans la galerie.`;
    } catch (error) {
      status.textContent = `Génération vidéo indisponible : ${error.message}`;
    } finally {
      button.disabled = false;
    }
  }

  async function openGallery() {
    if (gallery.open) return;
    if (currentMode === 'walk') setMode('scroll');
    if (feedback.placing) feedback.cancel();
    if (clientTools.measuring) clientTools.toggleMeasure(false);
    hidePhotoOverlay();
    const intro=gallery.querySelector('.rg-intro');
    if (intro && typeof CostEstimate !== 'undefined') {
      const budget = CostEstimate.estimate(HOUSE_DATA, HOUSE_DATA.estimate);
      intro.textContent = `Budget travaux indicatif : ${CostEstimate.formatXAF(budget.total.low)} – ${CostEstimate.formatXAF(budget.total.high)}. Cette estimation FCFA est distincte du coût IA affiché sur chaque vue ; aucun appel facturable n’est lancé sans confirmation.`;
    }
    gallery.classList.remove('hidden');
    gallery.showModal();
    if (!galleryInitialized && !galleryTask) {
      galleryTask = (invited || studio.results.length ? buildGallery() : generateRenders())
        .catch(() => { status.textContent = 'Galerie indisponible. Fermez-la et réessayez.'; })
        .finally(() => { galleryTask = null; });
      await galleryTask;
    }
  }

  function closeGallery(backToGallery = true) {
    if (lightbox.open) closeLightbox();
    if (gallery.open) gallery.close();
    gallery.classList.add('hidden');
    document.dispatchEvent(new CustomEvent('workspace:close-studio', { detail: { backToGallery: backToGallery !== false } }));
  }

  // Les deux niveaux utilisent la gestion native du focus et d’Échap des dialogues.
  for (const [dialog, close] of [[gallery, closeGallery], [lightbox, closeLightbox]]) {
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  }

  document.getElementById('btn-renders').addEventListener('click', openGallery);
  document.getElementById('rg-close').addEventListener('click', closeGallery);
  document.getElementById('rg-regen').addEventListener('click', generateRenders);
  const btnRenderFilm = document.getElementById('rg-render-film');
  if (btnRenderFilm) {
    btnRenderFilm.addEventListener('click', async () => {
      if (invited || btnRenderFilm.disabled) return;
      const status = document.getElementById('rg-status');
      btnRenderFilm.disabled = true;
      btnRenderFilm.textContent = '⏳ Assemblage HD…';
      if (status) status.textContent = 'Assemblage du film réaliste HD (MP4 H.264) en cours…';
      try {
        const res = await fetch(projectApi('api/render-video'), { method: 'POST' });
        const result = await res.json();
        if (!res.ok || !result.ok) throw new Error(result.error || `HTTP ${res.status}`);
        galleryMediaCache = null;
        galleryInitialized = false;
        await buildGallery();
        if (status) status.textContent = `${result.item.label} prêt (${(result.item.size / (1024 * 1024)).toFixed(1)} Mo · ${result.item.duration} s · MP4 H.264).`;
        openLightbox(result.item);
      } catch (error) {
        if (status) status.textContent = `Rendu vidéo impossible : ${error.message}`;
      } finally {
        btnRenderFilm.disabled = false;
        Icons.label(btnRenderFilm, 'video', 'Film réaliste (MP4)');
      }
    });
  }
  document.getElementById('rg-generate-videos').addEventListener('click', generateAIVideos);
  document.getElementById('rg-lb-close').addEventListener('click', closeLightbox);
  document.getElementById('rg-goto').addEventListener('click', () => {
    const shot = currentItem && (currentItem.shot || studio.shots.find(s => s.id === currentItem.id));
    closeGallery(false);
    if (!shot) return;
    releaseView(false);
    clientTools.setHour(shot.night ? SolarStudy.evening : SolarStudy.day);
    if (shot.pos[1] < 3) {
      setMode('walk');
      walkController.start({ x: shot.pos[0], z: shot.pos[2] });
      walkController.yaw = Math.atan2(-(shot.look[0] - shot.pos[0]), -(shot.look[2] - shot.pos[2]));
      walkController.updateCameraRotation();
    } else {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: motion.matches ? 'instant' : 'smooth' });
    }
  });

  // --- BASCULE IA / SCÈNE 3D AU REPOS DU PARCOURS ---
  let photoModeEnabled = true;
  const btnPhotoMode = document.getElementById('btn-photo-mode');
  const photoOverlay = document.getElementById('photo-mode-overlay');
  const photoControl = document.getElementById('photo-mode-control');
  const photoTitleEl = document.getElementById('photo-mode-title');
  const photoToggle = document.getElementById('photo-mode-toggle');
  let photoDebounceTimer = null;
  let photoRequestToken = 0;
  let photoAvailability = new Map();

  function setTourPhotoMode(realistic) {
    if (!currentPhotoView || !photoOverlay) return;
    photoOverlay.classList.toggle('is-visible', realistic && photoModeEnabled);
    photoToggle.textContent = realistic ? 'Voir en 3D' : 'Mode réaliste';
    photoToggle.setAttribute('aria-pressed', String(realistic));
  }

  function setPhotoMode(enabled) {
    photoModeEnabled = enabled;
    if (btnPhotoMode) {
      Icons.label(btnPhotoMode, photoModeEnabled ? 'sparkle' : 'camera', photoModeEnabled ? 'Mode photo : actif' : 'Mode photo : inactif');
      btnPhotoMode.classList.toggle('is-active', photoModeEnabled);
      btnPhotoMode.setAttribute('aria-pressed', String(photoModeEnabled));
    }
    if (!photoModeEnabled) hidePhotoOverlay();
    else onScrollStop();
  }

  if (btnPhotoMode) btnPhotoMode.addEventListener('click', () => setPhotoMode(!photoModeEnabled));
  if (photoToggle) photoToggle.addEventListener('click', () => {
    if (!currentPhotoView) return;
    setTourPhotoMode(!photoOverlay.classList.contains('is-visible'));
  });

  function hidePhotoOverlay() {
    photoRequestToken++;
    if (photoOverlay) photoOverlay.classList.remove('is-visible');
    if (photoControl) photoControl.classList.add('hidden');
    currentPhotoView = null;
  }

  // Le manifeste ne suffit pas : l'API ne renvoie que les images dont les fichiers existent.
  async function checkPhotoAvailable(shotId) {
    if (photoAvailability.has(shotId)) return photoAvailability.get(shotId);
    const media = await loadGalleryMedia();
    const shot = studio.shots.find(candidate => candidate.id === shotId);
    const baseShotId = shotId.startsWith('soir-') ? shotId.slice(5) : shotId;
    const baseShot = shot || studio.shots.find(candidate => candidate.id === baseShotId);
    const image = baseShot && aiImageForShot(baseShot, media.images);
    const view = image ? { image, label: shotId.startsWith('soir-') ? `${baseShot.label} · mode soirée` : baseShot.label } : null;
    photoAvailability.set(shotId, view);
    return view;
  }

  // À l'arrêt sur un waypoint, on propose l'IA si elle existe ; sinon la scène Three.js reste visible.
  function onScrollStop() {
    if (pinnedView || feedback.placing || feedback.panel.open || clientTools.panel.open || clientTools.measuring || document.getElementById('client-floor').value || document.getElementById('client-facade').value || houseScene.solarGeo || !photoModeEnabled || currentMode !== 'scroll') return;

    const waypoints = HOUSE_DATA.tourWaypoints;
    const numSteps = waypoints.length - 1;
    const rawStep = scrollProgress * numSteps;
    const nearestIdx = Math.round(rawStep);
    const dist = Math.abs(rawStep - nearestIdx);
    if (dist >= 0.22) return;

    const wp = waypoints[nearestIdx];
    let shotId = wp && wp.id;
    if (!shotId) return;
    if (houseScene.nightTarget > 0.5) {
      if (shotId === 'sejour') shotId = 'soir-sejour';
      else if (shotId === 'vue-aerienne') shotId = 'soir-aerien';
    }

    const token = ++photoRequestToken;
    checkPhotoAvailable(shotId).then(view => {
      const latestStep = Math.round(scrollProgress * numSteps);
      if (token !== photoRequestToken || pinnedView || clientTools.panel.open || clientTools.measuring || !photoModeEnabled || currentMode !== 'scroll' || latestStep !== nearestIdx || !view) return;
      currentPhotoView = view;
      photoOverlay.style.backgroundImage = `url("${view.image.file}")`;
      photoTitleEl.textContent = `RENDU IA · ${view.label || wp.label || shotId}`;
      photoControl.classList.remove('hidden');
      setTourPhotoMode(true);
    });
  }

  // Boutons Jour / Soir & Qualité
  const btnNight = document.getElementById('btn-night');
  const btnQuality = document.getElementById('btn-quality');
  const btnEcoMode = document.getElementById('btn-eco-mode');
  const btnSection = document.getElementById('btn-section');
  const btnExplode = document.getElementById('btn-explode');
  const btnTimelapse = document.getElementById('btn-timelapse');
  if (btnTimelapse) btnTimelapse.addEventListener('click', () => houseScene.playConstruction());
  function toggleSectionCut() {
    // Coupe le niveau que l'on regarde
    const active = houseScene.toggleSectionCut(activeRoom ? Number(activeRoom.level) || 0 : undefined);
    if (btnSection) { btnSection.classList.toggle('is-active', active); btnSection.setAttribute('aria-pressed', String(active)); }
  }
  let explodedFrom = null; // pièce regardée à l'ouverture de la vue éclatée
  function toggleExploded() {
    const requested = !houseScene.explodedTarget;
    const active = houseScene.setExploded(requested);
    explodedFrom = active ? activeRoom : null;
    if (active && levelPicker.value !== 'all') { levelPicker.value = 'all'; sliceTarget = null; houseScene.renderer.clippingPlanes = []; }
    if (btnExplode) { btnExplode.classList.toggle('is-active', active); btnExplode.setAttribute('aria-pressed', String(active)); }
  }
  if (btnSection) btnSection.addEventListener('click', toggleSectionCut);
  if (btnExplode) {
    const hasExplodableRoof = !!(houseScene.canopyGroup && houseScene.canopyGroup.children.some(mesh => mesh.userData.explodable));
    btnExplode.disabled = !houseScene.slabMeshes.length && !hasExplodableRoof;
    if (btnExplode.disabled) btnExplode.title = 'Disponible avec une dalle intermédiaire ou une toiture en dalle';
    btnExplode.addEventListener('click', toggleExploded);
  }
  const clientTools = new ClientTools(houseScene, hidePhotoOverlay);

  // Repères solaires : commandes rapides connectées au curseur temporel existant.
  const solarPresets = [...document.querySelectorAll('[data-solar-hour]')];
  const syncSolarPresetState = () => solarPresets.forEach(button => {
    button.setAttribute('aria-pressed', String(Math.abs(Number(clientTools.hour.value) - Number(button.dataset.solarHour)) < 0.01));
  });
  solarPresets.forEach(button => button.addEventListener('click', () => {
    clientTools.setHour(Number(button.dataset.solarHour));
    syncSolarPresetState();
  }));
  clientTools.hour.addEventListener('input', syncSolarPresetState);
  syncSolarPresetState();

  // Comparaison côte à côte avec le document source, sans recalage sur la maquette interprétée.
  const compareButton = document.getElementById('btn-plan-compare');
  const sourcePane = document.getElementById('source-plan-pane');
  const sourceImage = document.getElementById('source-plan-image');
  const divider = document.getElementById('comparison-divider');
  const planImageConfig = HOUSE_DATA.config?.planImage;
  let comparisonEnabled = false, splitPercent = 50;
  if (planImageConfig?.url) {
    sourceImage.src = planImageConfig.url;
    sourcePane.hidden = true;
    sourceImage.addEventListener('error', () => {
      compareButton.disabled = true;
      compareButton.title = 'Le plan source associé à ce projet est indisponible.';
      compareButton.textContent = 'Comparer plan / 3D';
      compareButton.setAttribute('aria-pressed', 'false');
      comparisonEnabled = false;
      sourcePane.hidden = true;
      divider.hidden = true;
      document.body.classList.remove('is-plan-comparison');
    }, { once: true });
  } else {
    compareButton.disabled = true;
    compareButton.title = 'Aucun document source associé à ce projet.';
  }
  function setComparison(on) {
    comparisonEnabled = Boolean(on && planImageConfig?.url);
    document.body.classList.toggle('is-plan-comparison', comparisonEnabled);
    sourcePane.hidden = !comparisonEnabled;
    divider.hidden = !comparisonEnabled;
    compareButton.setAttribute('aria-pressed', String(comparisonEnabled));
    compareButton.textContent = comparisonEnabled ? 'Fermer la comparaison' : 'Comparer plan / 3D';
    if (comparisonEnabled) {
      document.body.style.setProperty('--comparison-split', `${splitPercent}vw`);
      requestAnimationFrame(() => houseScene.onResize());
    } else requestAnimationFrame(() => houseScene.onResize());
  }
  compareButton.addEventListener('click', () => setComparison(!comparisonEnabled));
  function setSplit(clientX) {
    splitPercent = Math.max(30, Math.min(70, clientX / window.innerWidth * 100));
    document.body.style.setProperty('--comparison-split', `${splitPercent}vw`);
    divider.setAttribute('aria-valuenow', String(Math.round(splitPercent)));
    if (comparisonEnabled) houseScene.onResize();
  }
  divider.addEventListener('pointerdown', event => {
    event.preventDefault();
    divider.setPointerCapture(event.pointerId);
    setSplit(event.clientX);
  });
  divider.addEventListener('pointermove', event => {
    if (divider.hasPointerCapture(event.pointerId)) setSplit(event.clientX);
  });
  divider.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    splitPercent = event.key === 'Home' ? 30 : event.key === 'End' ? 70 : Math.max(30, Math.min(70, splitPercent + (event.key === 'ArrowRight' ? 3 : -3)));
    setSplit(window.innerWidth * splitPercent / 100);
  });

  // Gabarits graphiques volontairement indicatifs, sans audit normatif des circulations.
  const clearanceButton = document.getElementById('btn-clearance-guides');
  clearanceButton.addEventListener('click', () => {
    const active = houseScene.setClearanceGuides(!houseScene.clearanceGuidesVisible);
    clearanceButton.setAttribute('aria-pressed', String(active));
    clearanceButton.textContent = active ? 'Masquer les gabarits' : 'Gabarits indicatifs';
  });

  // Accès client persistants en mode présentation.
  const synthesisLink = document.getElementById('presentation-synthesis');
  const safeBookFile = (() => {
    const raw = HOUSE_DATA.edition?.bookFile;
    const prefix = `projects/${PROJECT_SLUG}/`;
    if (typeof raw !== 'string' || !raw.startsWith(prefix) || raw.includes('..')) return '';
    return /^(?:[a-z\d_-]+\/)*[a-z\d_-]+\.pdf$/i.test(raw.slice(prefix.length)) ? raw : '';
  })();
  if (synthesisLink && safeBookFile) {
    synthesisLink.href = safeBookFile;
    synthesisLink.download = `${PROJECT_SLUG}-cahier-de-plans.pdf`;
    synthesisLink.hidden = false;
  } else if (synthesisLink && typeof PlanBook !== 'undefined' && typeof PlanBook.exportBook === 'function') {
    synthesisLink.href = '#cahier-de-plans';
    synthesisLink.hidden = false;
    synthesisLink.addEventListener('click', async event => {
      event.preventDefault();
      const cabinet = await loadCabinetForPdf();
      await PlanBook.exportBook({ data: HOUSE_DATA, studio, cabinet });
    });
  }
  const estimateDialog = document.getElementById('presentation-estimate');
  const estimateOpen = document.getElementById('presentation-estimate-open');
  const estimateStanding = document.getElementById('presentation-standing');
  const estimateData = document.getElementById('presentation-estimate-data');
  function updatePresentationEstimate() {
    if (typeof CostEstimate === 'undefined') return;
    HOUSE_DATA.estimate = { ...HOUSE_DATA.estimate, profile: 'lefisk', standing: estimateStanding.value };
    const result = CostEstimate.estimate(HOUSE_DATA, CostEstimate.projectSettings(HOUSE_DATA, HOUSE_DATA.estimate));
    const quantities = result.quantities;
    const format = value => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value);
    estimateData.replaceChildren();
    [['Surface habitable', `${format(quantities.habitable)} m²`], ['Annexes', `${format(quantities.annexes)} m²`], ['Toiture du dernier niveau', `${format(quantities.roofArea)} m²`], ['Budget indicatif', `${CostEstimate.formatXAF(result.total.low)} – ${CostEstimate.formatXAF(result.total.high)}`]].forEach(([label, value]) => {
      const row = document.createElement('p');
      row.append(Object.assign(document.createElement('span'), { textContent: label }), Object.assign(document.createElement('strong'), { textContent: value }));
      estimateData.append(row);
    });
  }
  estimateOpen.addEventListener('click', () => {
    updatePresentationEstimate();
    if (estimateDialog.showModal) estimateDialog.showModal();
    else estimateDialog.setAttribute('open', '');
  });
  estimateStanding.addEventListener('change', updatePresentationEstimate);
  document.getElementById('btn-present').addEventListener('click', () => {
    if (document.body.classList.contains('is-presenting')) return;
    setComparison(false);
    houseScene.setClearanceGuides(false);
    clearanceButton.setAttribute('aria-pressed', 'false');
    clearanceButton.textContent = 'Gabarits indicatifs';
  });

  const levelPicker = document.getElementById('visit-level');
  const atlas = document.getElementById('cockpit-tools'), reader = document.getElementById('cockpit-edition');
  const zone = document.getElementById('zone-card'), edition = HOUSE_DATA.edition;
  const hasAtlas = !!edition?.zonePhotos && !portalContext?.decision;
  let zoneRoom;
  async function browseEdition(page) {
    if (!hasAtlas) return;
    await window.ProjectCoverReady;
    if (!window.renderProjectEdition || !inVisit()) return;
    window.renderProjectEdition(HOUSE_DATA, PROJECT_SLUG, reader.querySelector('article'), page);
    reader.showModal();
  }
  if (hasAtlas) {
    atlas.hidden = false;
    atlas.lastElementChild.append(levelPicker, document.getElementById('guided-select-label'));
    atlas.querySelector('[data-atlas="plans"]').onclick = () => browseEdition(0);
    atlas.querySelector('[data-atlas="photos"]').onclick = () => browseEdition(edition.sheets.length);
    atlas.querySelector('[data-atlas="renders"]').onclick = () => document.getElementById('btn-renders').click();
    const estimatePanel=document.getElementById('atlas-estimate'), estimateOutput=document.getElementById('atlas-estimate-data'), standing=document.getElementById('atlas-standing');
    atlas.querySelector('[data-atlas="estimate"]').onclick=()=>{estimatePanel.hidden=!estimatePanel.hidden;if(!estimatePanel.hidden)updateAtlasEstimate();};
    function clientBudgetVisible(){
      // Enveloppe budgétaire réservée à l'agence tant que meta.budgetShared !== true
      const ctx=(typeof window!=='undefined'&&window.PORTAL_CONTEXT)||null;
      const invited=Boolean(ctx&&ctx.role&&ctx.role!=='architect');
      return !invited||Boolean(HOUSE_DATA&&HOUSE_DATA.meta&&HOUSE_DATA.meta.budgetShared===true);
    }
    // Quantités détaillées et prix repères : documents de travail du cabinet, jamais proposés à l'invité.
    if(invited) for(const id of ['atlas-bqe','atlas-bqe-xlsx','atlas-metre-pdf']){const btn=document.getElementById(id);if(btn)btn.hidden=true;}
    function updateAtlasEstimate(){
      if(!clientBudgetVisible()){
        estimateOutput.replaceChildren();
        const note=document.createElement('p');note.textContent='L’enveloppe budgétaire n’est pas partagée sur ce dossier.';
        estimateOutput.append(note);
        for(const id of ['atlas-bqe','atlas-bqe-xlsx','atlas-bqe-pdf']){const btn=document.getElementById(id);if(btn)btn.hidden=true;}
        return;
      }
      HOUSE_DATA.estimate={...HOUSE_DATA.estimate,profile:'lefisk',standing:standing.value};
      const settings=CostEstimate.projectSettings(HOUSE_DATA, HOUSE_DATA.estimate);
      const result=CostEstimate.estimate(HOUSE_DATA,settings),q=result.quantities,fmt=n=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1}).format(n);
      estimateOutput.replaceChildren();
      const rows=[['Surface habitable',`${fmt(q.habitable)} m²`],['Annexes',`${fmt(q.annexes)} m²`],['Parpaings façades / cloisons',['ext','int'].map(role=>fmt(result.materials.filter(m=>m.wall===role).reduce((n,m)=>n+m.quantity,0))).join(' / ')+' unités'],['Toiture du dernier niveau',`${fmt(q.roofArea)} m²`],['Carrelages',`${fmt(q.tiledArea)} m²`],['Budget indicatif',`${CostEstimate.formatXAF(result.total.low)} – ${CostEstimate.formatXAF(result.total.high)}`]];
      if(typeof CostEstimate.formatEUR==='function'){
        rows.push(['Équivalent EUR (parité fixe 655,957)',`${CostEstimate.formatEUR(result.total.low)} – ${CostEstimate.formatEUR(result.total.high)}`]);
      }
      if(Array.isArray(result.phases)&&result.phases.length){
        for(const p of result.phases){
          rows.push([`Étape ${p.step} · ${p.label} (${fmt(p.sharePct)} %)`,`${CostEstimate.formatXAF(p.low)} – ${CostEstimate.formatXAF(p.high)}`]);
        }
      }
      for(const [label,value] of rows){const line=document.createElement('p');line.append(Object.assign(document.createElement('span'),{textContent:label}),Object.assign(document.createElement('strong'),{textContent:value}));estimateOutput.append(line);}
      document.getElementById('atlas-bqe').onclick=()=>{const csv=CostEstimate.bordereauCSV(result,HOUSE_DATA.meta.name),url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=`${PROJECT_SLUG}-bqe.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
      const bqeXlsxBtn=document.getElementById('atlas-bqe-xlsx');
      if(bqeXlsxBtn) bqeXlsxBtn.onclick=()=>{if(typeof XlsxExport!=='undefined') void XlsxExport.downloadXlsx(HOUSE_DATA,result,{slug:PROJECT_SLUG});};
      // Devis (client) et métré (entreprises) : même estimation que le BQE, aucune donnée envoyée au serveur.
      const bindPdf=(id,method)=>{
        const button=document.getElementById(id),lib=window.DevisPdf||null;
        if(button) button.onclick=async()=>{
        if(!lib||typeof lib[method]!=='function') return;
        button.disabled=true;
        try{
          const cabinet=typeof PdfIdentity!=='undefined'&&typeof PdfIdentity.loadCabinetProfile==='function'
            ? await PdfIdentity.loadCabinetProfile().catch(()=>null) : null;
          await lib[method]({...HOUSE_DATA,meta:{...(HOUSE_DATA.meta||{}),slug:PROJECT_SLUG}},result,{cabinet});
        }finally{
          button.disabled=false;
        }
        };
      };
      bindPdf('atlas-bqe-pdf','exportPDF');
      bindPdf('atlas-metre-pdf','exportMetrePDF');
    }
    standing.addEventListener('change',updateAtlasEstimate);
    zone.querySelector('[data-zone="plan"]').onclick = () => browseEdition(zoneRoom.id === 'outside' ? 0 : zoneRoom.level ? 2 : 1);
    zone.querySelector('[data-zone="photo"]').onclick = () => browseEdition(edition.sheets.length + edition.zonePhotos[zoneRoom.id]);
  }
  function syncZone(room) {
    if (!hasAtlas || room === zoneRoom) return;
    zoneRoom = room;
    const photo = room && edition.photos[edition.zonePhotos[room.id]];
    zone.hidden = !photo;
    if (!photo) return;
    zone.querySelector('strong').textContent = room.name;
    zone.querySelector('span').textContent = Number.isFinite(room.area) ? `${clientLevel(room.level)} · env. ${clientNumber.format(room.area)} m²` : 'Approche extérieure';
    zone.querySelector('[data-zone="plan"]').textContent = room.id === 'outside' ? 'Plan de masse' : 'Plan du niveau';
    // Le titre de la vue est dans un span : sur téléphone, le CSS le masque pour garder un bouton court.
    const photoBtn = zone.querySelector('[data-zone="photo"]');
    photoBtn.textContent = 'Voir la perspective';
    photoBtn.append(Object.assign(document.createElement('span'), { className: 'zone-photo-title', textContent: ` · ${photo.title}` }));
    photoBtn.setAttribute('aria-label', `Voir la perspective : ${photo.title}`);
    placeZone();
  }
  // La fiche de la pièce se pose toujours sous les repères visibles en haut à gauche (cartouche ou radar mobile).
  function placeZone() {
    if (zone.hidden) { zone.style.removeProperty('top'); return; }
    const candidates = [...document.querySelectorAll('.masthead, #visit-workspace .viewer-identity')];
    const minimap = document.querySelector('#visit-workspace .minimap-card');
    if (minimap) {
      const mr = minimap.getBoundingClientRect();
      if (mr.height > 0 && mr.top < innerHeight / 2) candidates.push(minimap);
    }
    const bottoms = candidates
      .filter(e => getComputedStyle(e).visibility !== 'hidden')
      .map(e => e.getBoundingClientRect())
      .filter(r => r.height > 0 && r.top < innerHeight / 2)
      .map(r => r.bottom);
    if (bottoms.length) zone.style.top = `${Math.round(Math.max(...bottoms) + 8)}px`;
    else zone.style.removeProperty('top');
  }
  addEventListener('resize', placeZone);
  LevelHeights.usedLevels(HOUSE_DATA).filter(level => level > 1).forEach(level => levelPicker.add(new Option(`Étage ${level}`, String(level))));
  levelPicker.hidden = !HOUSE_DATA.edition || Boolean(portalContext?.decision);
  const ceiling = new THREE.Plane(new THREE.Vector3(0, -1, 0), 12);
  const base = new THREE.Plane(new THREE.Vector3(0, 1, 0), 2);
  let sliceTarget = null;
  levelPicker.addEventListener('change', () => {
    hidePhotoOverlay();
    if (houseScene.sectionEnabled) toggleSectionCut();
    if (houseScene.explodedTarget) toggleExploded();
    houseScene.setElevation(1);
    const floorY = level => LevelHeights.floorElevation(HOUSE_DATA.config, level);
    sliceTarget = levelPicker.value === 'all' ? [12, 2] : [floorY(Number(levelPicker.value) + 1) - .7, Number(levelPicker.value) ? -floorY(levelPicker.value) + .2 : 2];
    houseScene.renderer.clippingPlanes = [ceiling, base];
  });
  const pdfButton = document.getElementById('client-pdf');
  const pdfStatus = document.getElementById('client-pdf-status');
  let exportingPDF = false;
  async function loadCabinetForPdf() {
    if (typeof PdfIdentity === 'undefined' || typeof PdfIdentity.loadCabinetProfile !== 'function') return null;
    try { return await PdfIdentity.loadCabinetProfile(); } catch (_) { return null; }
  }
  const missingCartoucheNote = cabinet => {
    if (typeof PdfIdentity === 'undefined' || typeof PdfIdentity.missingFields !== 'function') return '';
    const { message } = PdfIdentity.missingFields(HOUSE_DATA, { cabinet });
    return message ? ` ${message} (masqués du cartouche).` : '';
  };

  async function exportClientPDF(variant = null) {
    if (exportingPDF || tourRecording || exportVideoButton.disabled) return;
    const variantButton = document.getElementById('variant-pdf');
    exportingPDF = pdfButton.disabled = variantButton.disabled = true;
    if (variant) variants.status.textContent = 'Composition de la brochure…';
    pdfStatus.textContent = 'Composition de la brochure…';
    try {
      await assetsReady;
      const cabinet = await loadCabinetForPdf();
      let images = null;
      if (!variant && typeof AIEnhance !== 'undefined' && typeof AIEnhance.documentImages === 'function') {
        try { images = await AIEnhance.documentImages(PROJECT_SLUG, { project: HOUSE_DATA }); } catch { images = null; }
      }
      await ClientBrochure.exportPDF(HOUSE_DATA, studio, variant, () => {
        if (!variant) return;
        const floor = document.getElementById('client-floor').value, facade = document.getElementById('client-facade').value;
        clientTools.finishes.setFloor(variant.floor);
        clientTools.finishes.setFacade(variant.facade);
        return () => { clientTools.finishes.setFloor(floor); clientTools.finishes.setFacade(facade); };
      }, { cabinet, images });
      pdfStatus.textContent = `Brochure PDF téléchargée.${missingCartoucheNote(cabinet)}`;
    } catch (error) {
      console.error(error);
      pdfStatus.textContent = `Export PDF impossible : ${error.message}`;
    } finally {
      exportingPDF = pdfButton.disabled = variantButton.disabled = false;
      if (variant) variants.status.textContent = pdfStatus.textContent;
    }
  }
  pdfButton.addEventListener('click', () => exportClientPDF());

  // ---------- Cahier de plans : composer, approuver, puis assembler (architecte) ----------
  const bookOpen = document.getElementById('book-open');
  const bookDialog = document.getElementById('book-dialog');
  const bookFiles = document.getElementById('book-files');
  const bookStatus = document.getElementById('book-status');
  const bookDialogStatus = document.getElementById('book-dialog-status');
  const bookApproved = document.getElementById('book-approved');
  const bookExport = document.getElementById('book-export');
  const catalogButton = document.getElementById('catalog-pdf');
  bookOpen.hidden = invited;
  let bookViews = [];
  let bookSheets = []; // pages PDF de l'architecte, lues et identifiées (PlanBook.readSheets)
  let bookCabinet = null;

  // ---------- Planches PDF de l'architecte : identification, corrections, contenu du dossier ----------
  const modelLevels = () => [...new Set(HOUSE_DATA.walls.map(w => Number(w.level) || 0))].sort((a, b) => a - b);
  const CONFIDENCE = { title: ['Lu dans le cartouche', 'is-sure'], likely: ['Probable', 'is-likely'], low: ['À confirmer', 'is-doubt'], none: ['Non identifié — à choisir', 'is-doubt'] };
  // ---------- « Sublimer cette planche » : version d'ambiance IA d'un plan importé ----------
  // Plans vus de dessus seulement (distribution, masse) : le prompt « plan colorisé » impose de garder
  // la géométrie ; le contrôle de fidélité le vérifie ensuite. Appel facturable, toujours confirmé.
  const SUBLIMABLE = ['distribution', 'masse'];
  const SUBLIME_MODEL = 'google/gemini-3.1-flash-image';
  const aspectFor = (w, h) => { const r = w / h; return r >= 1.6 ? '16:9' : r >= 1.2 ? '4:3' : r >= 0.85 ? '1:1' : r >= 0.68 ? '3:4' : '9:16'; };
  const sheetSlug = page => `${page.name.replace(/\.pdf$/i, '')}-p${page.page}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

  function sublimeBlock(page) {
    const box = document.createElement('div');
    box.className = 'book-sheet-ai';
    const s = page.sublimed;
    if (s) {
      const verdict = s.fidelity ? FidelityCheck.describe(s.fidelity) : 'Contrôle géométrique indisponible';
      const decision = typeof DeliverableGate !== 'undefined'
        ? DeliverableGate.evaluate({ id: s.id || 'photor-planche', ai: true, fidelity: s.fidelity, fidelityOverride: s.fidelityOverride })
        : { eligible: s.fidelity?.verdict === 'faithful', reason: verdict };
      const blocked = !decision.eligible;
      box.innerHTML = `<img alt="Version d’ambiance générée"><div><span class="book-sheet-chip ${s.fidelity?.verdict === 'unfaithful' || !s.fidelity ? 'is-doubt' : s.fidelity?.verdict === 'faithful' ? 'is-sure' : 'is-likely'}"></span>
        <label class="book-sheet-check"><input type="checkbox" data-sublime-include> Ajouter au cahier, à côté de la planche technique</label>
        <small class="book-sheet-why"></small><button type="button" class="btn-toggle btn-small" data-sublime>Régénérer</button></div>`;
      box.querySelector('img').src = s.data;
      box.querySelector('.book-sheet-chip').textContent = `Version d’ambiance · ${verdict}`;
      box.querySelector('.book-sheet-why').textContent = blocked
        ? 'Porte E : seul un rendu classé « Fidèle au plan » est inclus par défaut (forçage tracé requis sinon).'
        : `${s.model}${s.cost ? ` · ${s.cost}` : ''} · illustratif, non contractuel`;
      const include = box.querySelector('[data-sublime-include]');
      include.checked = page.sublimedInclude;
      include.addEventListener('change', async () => {
        if (include.checked && blocked) {
          const overrideRes = await requestGateOverride({
            targetId: s.id || 'photor-planche',
            targetLabel: page.label || page.name || 'Planche IA',
            destination: 'Cahier de plans',
            decisionReason: decision.reason,
            fidelity: s.fidelity
          });
          if (!overrideRes) { include.checked = false; return; }
          s.fidelityOverride = overrideRes.override;
        }
        page.sublimedInclude = include.checked; bookChanged();
      });
    } else {
      box.innerHTML = `<button type="button" class="btn-toggle btn-small book-sublime" data-sublime>✦ Sublimer cette planche (IA)</button>
        <small class="book-sheet-why">Version colorisée « plan commercial » : sols, mobilier, ombres — murs et cotes conservés. ${IMAGE_MODELS[SUBLIME_MODEL]?.estimate || ''}</small>`;
    }
    box.querySelector('[data-sublime]').addEventListener('click', event => sublimeSheet(page, event.currentTarget));
    return box;
  }

  async function sublimeSheet(page, button) {
    const label = SheetClassifier.label(page.type, page.level);
    if (!confirm(`Générer la version d’ambiance de « ${label} » avec ${SUBLIME_MODEL} ?\n\n${IMAGE_MODELS[SUBLIME_MODEL]?.estimate || ''}\n\nL’appel est facturable ; le coût réel sera affiché après génération. Continuer ?`)) return;
    button.disabled = true;
    button.textContent = '⏳ Génération…';
    bookDialogStatus.textContent = `Sublimation de « ${label} »…`;
    try {
      const { prompt, tags } = AiPrompt.build({
        kind: 'plan2d',
        finishes: { floor: document.getElementById('client-floor')?.value, facade: document.getElementById('client-facade')?.value },
        city: HOUSE_DATA.estimate?.city || 'douala', planVersion: AiPrompt.planVersion(HOUSE_DATA)
      });
      const source = await optimizeImageForAI(page.data, 1376);
      const response = await fetch('api/ai/images', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: SUBLIME_MODEL, prompt, aspect_ratio: aspectFor(page.width, page.height), input_references: [{ type: 'image_url', image_url: { url: source } }] })
      });
      const result = await response.json();
      if (!response.ok || result.error) throw new Error(result.error?.message || result.error || `HTTP ${response.status}`);
      const generated = result.data?.[0];
      const output = generated?.b64_json ? `data:${generated.media_type || 'image/png'};base64,${generated.b64_json}` : generated?.url;
      if (!output) throw new Error('Le modèle n’a pas renvoyé d’image.');
      const image = await imageDataUrl(output);
      bookDialogStatus.textContent = 'Contrôle géométrique face à la planche d’origine…';
      const fidelity = await FidelityCheck.compareUrls(page.data, image).catch(() => null);
      const dims = await imageDimensions(image);
      // Enregistré dans le projet (galerie), hors catalogue et hors cahier tant que rien n'est choisi.
      const id = `photor-planche-${sheetSlug(page)}`;
      const saved = await fetch(projectApi('api/save-generated'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, data: image, metadata: { label: `${label} — version d’ambiance`, width: dims.width, height: dims.height, model: SUBLIME_MODEL, prompt, tags, fidelity } })
      }).then(r => r.json()).catch(() => null);
      const cost = result.usage?.cost !== undefined ? `${Number(result.usage.cost).toFixed(3)} $` : '';
      page.sublimed = { data: image, fidelity, model: SUBLIME_MODEL, cost, id: saved?.ok ? id : null, fidelityOverride: null };
      page.sublimedInclude = Boolean(fidelity && fidelity.version >= FidelityCheck.VERSION && fidelity.verdict === 'faithful');
      bookDialogStatus.textContent = `Version d’ambiance prête${cost ? ` (${cost})` : ''} · ${fidelity ? FidelityCheck.describe(fidelity) : 'contrôle indisponible'}${saved?.ok ? ' · enregistrée dans la galerie' : ''}.`;
    } catch (error) {
      bookDialogStatus.textContent = `Sublimation impossible : ${error.message}`;
    }
    bookSheetsChanged();
  }

  function planchesApiUrl(id = '') {
    const slug = encodeURIComponent(PROJECT_SLUG || HOUSE_DATA?.meta?.slug || '');
    return `api/projects/${slug}/planches${id ? '/' + encodeURIComponent(id) : ''}`;
  }
  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`Lecture impossible : ${file.name}`));
      reader.readAsDataURL(file);
    });
  }
  function savedItemToSheet(item) {
    const fallbackGuess = { type: item.type || 'autre', level: item.level ?? null, label: item.label || item.originalName || 'Planche',
      discipline: SheetClassifier?.TYPES?.[item.type]?.discipline || 'annexe', confidence: 'none', reasons: [], scale: item.scale || '' };
    const guess = item.guess || fallbackGuess;
    return {
      id: item.id,
      name: item.originalName || 'planche.pdf',
      page: item.page || 1,
      total: item.total || 1,
      width: item.width || 0,
      height: item.height || 0,
      paperMm: item.paperMm || null,
      data: item.imageUrl,
      thumb: item.imageUrl,
      imageUrl: item.imageUrl,
      pdfUrl: item.pdfUrl,
      guess,
      type: item.type || guess.type,
      level: item.level ?? null,
      scale: item.scale || guess.scale || '',
      label: item.label || guess.label,
      include: item.include !== false,
      replaceGenerated: item.replaceGenerated !== false
    };
  }
  async function loadSavedPlanches() {
    if (invited) return [];
    const response = await fetch(planchesApiUrl(), { cache: 'no-store' });
    if (!response.ok) return [];
    const payload = await response.json().catch(() => ({}));
    return Array.isArray(payload.items) ? payload.items.map(savedItemToSheet) : [];
  }
  async function patchSavedPlanche(page, patch) {
    if (!page?.id || invited) return;
    try {
      const response = await fetch(planchesApiUrl(page.id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        bookDialogStatus.textContent = err.error || 'Impossible d’enregistrer cette modification.';
      }
    } catch {
      bookDialogStatus.textContent = 'Enregistrement de la planche indisponible.';
    }
  }
  async function deleteSavedPlanche(page) {
    if (!page) return;
    if (page.id && !invited) {
      const response = await fetch(planchesApiUrl(page.id), { method: 'DELETE' });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        bookDialogStatus.textContent = err.error || 'Suppression impossible.';
        return;
      }
    }
    bookSheets = bookSheets.filter(item => item !== page);
    bookDialogStatus.textContent = 'Planche retirée du projet.';
    bookSheetsChanged();
  }

  function renderBookSheets() {
    const list = document.getElementById('book-files-list');
    const levelOptions = [['', '—'], ['-1', 'Sous-sol'], ['0', 'Rez-de-chaussée'], ['1', 'Étage 1'], ['2', 'Étage 2']];
    list.replaceChildren(...bookSheets.map(page => {
      const li = document.createElement('li');
      li.className = 'book-sheet' + (page.include ? '' : ' is-excluded');
      const [chip, chipClass] = CONFIDENCE[page.type === page.guess.type ? page.guess.confidence : 'title'] || CONFIDENCE.none;
      const userChoice = page.type !== page.guess.type || page.level !== page.guess.level;
      li.innerHTML = `<img alt="" src="${page.thumb}"><div class="book-sheet-body">
          <strong></strong><small class="book-sheet-source"></small>
          <span class="book-sheet-chip ${userChoice ? 'is-sure' : chipClass}"></span><small class="book-sheet-why"></small>
          <div class="book-sheet-fields">
            <label>Type <select data-field="type">${Object.entries(SheetClassifier.TYPES).map(([k, t]) => `<option value="${k}">${t.label}</option>`).join('')}</select></label>
            <label>Niveau <select data-field="level">${levelOptions.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
            <label class="book-sheet-check"><input type="checkbox" data-field="include"> Inclure</label>
            <label class="book-sheet-check" data-replace hidden><input type="checkbox" data-field="replaceGenerated"> Remplace le plan tiré de la maquette</label>
            <button type="button" class="btn-toggle btn-small" data-remove-sheet>Supprimer</button>
          </div></div>`;
      li.querySelector('strong').textContent = SheetClassifier.label(page.type, page.level, {
        orientation: page.type === 'facade' ? (page.guess.label.match(/^Façade (.+)$/) || [])[1] : '',
        cut: page.type === 'coupe' ? (page.guess.label.match(/^Coupe (.+)$/) || [])[1] : '' });
      const shownScale = page.scale || page.guess.scale;
      li.querySelector('.book-sheet-source').textContent = `${page.name}${page.total > 1 ? ` — page ${page.page}/${page.total}` : ''}${shownScale ? ` · ${shownScale}` : ''}`;
      li.querySelector('.book-sheet-chip').textContent = userChoice ? 'Choisi par vous' : chip;
      li.querySelector('.book-sheet-why').textContent = userChoice ? '' : (page.guess.reasons || []).join(' · ');
      const type = li.querySelector('[data-field="type"]'), level = li.querySelector('[data-field="level"]');
      const include = li.querySelector('[data-field="include"]'), replace = li.querySelector('[data-field="replaceGenerated"]');
      type.value = page.type; level.value = page.level ?? ''; include.checked = page.include; replace.checked = page.replaceGenerated;
      level.disabled = !SheetClassifier.TYPES[page.type]?.levels;
      const canReplace = page.type === 'distribution' && modelLevels().includes(page.level);
      li.querySelector('[data-replace]').hidden = !canReplace;
      type.addEventListener('change', () => {
        page.type = type.value;
        if (!SheetClassifier.TYPES[page.type]?.levels) page.level = null;
        patchSavedPlanche(page, { type: page.type, level: page.level });
        bookSheetsChanged();
      });
      level.addEventListener('change', () => {
        page.level = level.value === '' ? null : Number(level.value);
        patchSavedPlanche(page, { level: page.level });
        bookSheetsChanged();
      });
      include.addEventListener('change', () => {
        page.include = include.checked;
        patchSavedPlanche(page, { include: page.include });
        bookSheetsChanged();
      });
      replace.addEventListener('change', () => {
        page.replaceGenerated = replace.checked;
        patchSavedPlanche(page, { replaceGenerated: page.replaceGenerated });
        bookSheetsChanged();
      });
      li.querySelector('[data-remove-sheet]').addEventListener('click', () => deleteSavedPlanche(page));
      if (SUBLIMABLE.includes(page.type) && !invited) li.querySelector('.book-sheet-body').append(sublimeBlock(page));
      return li;
    }));
    renderCompleteness();
  }
  function renderCompleteness() {
    const box = document.getElementById('book-completeness');
    const chosen = bookSheets.filter(page => page.include);
    box.hidden = !bookSheets.length;
    if (!bookSheets.length) return;
    const rows = SheetClassifier.completeness(chosen, modelLevels());
    const plansOn = document.querySelector('#book-sheets input[data-section="plans"]')?.checked !== false;
    const STATUS = {
      provided: ['Fourni', 'is-sure'],
      generated: plansOn ? ['Tiré de la maquette', 'is-likely'] : ['Absent (planche « Plans cotés » décochée)', 'is-doubt'],
      missing: ['Manquant', 'is-doubt']
    };
    box.innerHTML = '<h4>Contenu du dossier</h4><ul></ul><p class="book-note">La maquette produit les plans de distribution cotés ; elle ne fabrique ni façades d’architecte, ni plans de structure (fondations, coffrage) : ceux-là viennent de l’architecte ou du bureau d’études.</p>';
    box.querySelector('ul').replaceChildren(...rows.map(row => {
      const li = document.createElement('li');
      const [label, cls] = row.status === 'provided' && row.key.startsWith('distribution') && chosen.some(p => p.type === 'distribution' && !p.replaceGenerated)
        ? ['Fourni (le plan de la maquette est gardé aussi)', 'is-sure'] : STATUS[row.status];
      li.innerHTML = '<span></span><em></em>';
      li.firstChild.textContent = row.label + (row.count > 1 ? ` (${row.count})` : '');
      li.lastChild.textContent = label; li.lastChild.className = cls;
      return li;
    }));
  }
  function bookSheetsChanged() { renderBookSheets(); bookChanged(); }

  // Toute modification de la composition retire l’approbation : on approuve ce que l’on voit.
  function bookChanged() {
    bookApproved.checked = false;
    bookExport.disabled = true;
    const sheets = [...document.querySelectorAll('#book-sheets input:checked')].map(input => input.closest('label').querySelector('strong').textContent);
    const chosen = bookViews.filter(view => view.book).length;
    const annexes = bookSheets.filter(page => page.include).length;
    renderCompleteness();
    document.getElementById('book-images-count').textContent = chosen ? `${chosen} sélectionnée${chosen > 1 ? 's' : ''}` : 'aucune sélection';
    document.getElementById('book-summary').textContent = `Couverture et cartouche, ${sheets.length ? sheets.map(name => name.charAt(0).toLowerCase() + name.slice(1)).join(', ') : 'aucune autre planche'}`
      + `${sheets.includes('Ambiances') ? (chosen ? ` (${chosen} image${chosen > 1 ? 's' : ''})` : ' (vues de la maquette)') : ''}`
      + `${annexes ? `, ${annexes} planche${annexes > 1 ? 's' : ''} de l’architecte rangée${annexes > 1 ? 's' : ''} à leur place` : ''}.`;
  }
  function renderBookImages() {
    const grid = document.getElementById('book-images');
    grid.replaceChildren(...bookViews.map(view => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'book-image';
      button.setAttribute('aria-pressed', String(view.book));
      const img = document.createElement('img');
      img.src = view.preview || view.source; img.alt = ''; img.loading = 'lazy';
      const label = document.createElement('span');
      label.textContent = view.label;
      button.append(img, label);
      button.addEventListener('click', async () => {
        const next = !view.book;
        button.disabled = true;
        try {
          await setImageFlags(view.id, { book: next });
          view.book = next;
          button.setAttribute('aria-pressed', String(next));
          bookChanged();
        } catch (error) { bookDialogStatus.textContent = error.message; }
        finally { button.disabled = false; }
      });
      return button;
    }));
    if (!bookViews.length) grid.textContent = 'Aucun rendu publié : les vues de la maquette seront utilisées.';
  }
  bookOpen.addEventListener('click', async () => {
    if (invited) return;
    document.getElementById('book-sheets').replaceChildren(...PlanBook.SECTIONS.map(section => {
      const label = document.createElement('label');
      label.innerHTML = `<input type="checkbox" data-section="${section.id}" ${section.off ? '' : 'checked'}><span><strong></strong><small></small></span>`;
      label.querySelector('strong').textContent = section.label;
      label.querySelector('small').textContent = section.hint;
      label.querySelector('input').addEventListener('change', bookChanged);
      return label;
    }));
    bookDialogStatus.textContent = 'Chargement des images et planches enregistrées…';
    bookDialog.showModal();
    const [views, cabinet, savedSheets] = await Promise.all([
      PlanBook.publishedViews(HOUSE_DATA),
      loadCabinetForPdf(),
      loadSavedPlanches().catch(() => [])
    ]);
    bookViews = views;
    bookCabinet = cabinet;
    bookSheets = savedSheets;
    const missing = missingCartoucheNote(bookCabinet).trim();
    const savedNote = savedSheets.length ? `${savedSheets.length} planche${savedSheets.length > 1 ? 's' : ''} enregistrée${savedSheets.length > 1 ? 's' : ''} rechargée${savedSheets.length > 1 ? 's' : ''}.` : '';
    bookDialogStatus.textContent = [savedNote, missing ? `Cartouche : ${missing}` : ''].filter(Boolean).join(' ');
    renderBookImages();
    renderBookSheets();
    bookChanged();
  });
  bookFiles.addEventListener('change', async () => {
    // Les PDF s'ajoutent à ceux déjà enregistrés dans le projet (projects/<slug>/planches/).
    const files = Array.from(bookFiles.files);
    if (!files.length) return;
    bookFiles.disabled = true;
    try {
      let addedCount = 0;
      let sureCount = 0;
      for (const file of files) {
        const pages = await PlanBook.readSheets([file], message => { bookDialogStatus.textContent = message; });
        if (!pages.length) continue;
        bookDialogStatus.textContent = `Enregistrement de « ${file.name} » dans le projet…`;
        const pdfDataUrl = await fileToDataUrl(file);
        const response = await fetch(planchesApiUrl(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: file.name,
            pdf: pdfDataUrl,
            pages: pages.map(p => ({
              page: p.page, total: p.total, image: p.data, width: p.width, height: p.height,
              paperMm: p.paperMm, text: p.text, guess: p.guess, type: p.type, level: p.level,
              scale: p.guess?.scale || '', label: p.label, include: p.include, replaceGenerated: p.replaceGenerated
            }))
          })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
        const saved = Array.isArray(payload.items) ? payload.items.map((item, idx) => ({
          ...savedItemToSheet(item),
          data: pages[idx]?.data || item.imageUrl,
          thumb: pages[idx]?.thumb || item.imageUrl
        })) : pages;
        bookSheets = bookSheets.concat(saved);
        addedCount += saved.length;
        sureCount += saved.filter(page => page.guess?.confidence === 'title').length;
      }
      bookDialogStatus.textContent = `${addedCount} page${addedCount > 1 ? 's' : ''} enregistrée${addedCount > 1 ? 's' : ''} : ${sureCount} identifiée${sureCount > 1 ? 's' : ''} par le cartouche${addedCount - sureCount ? `, ${addedCount - sureCount} à vérifier` : ''}.`;
    } catch (error) {
      bookDialogStatus.textContent = `Lecture ou enregistrement des PDF impossible : ${error.message}`;
    } finally {
      bookFiles.value = '';
      bookFiles.disabled = false;
    }
    bookSheetsChanged();
  });
  bookApproved.addEventListener('change', () => {
    bookExport.disabled = !bookApproved.checked;
    const missing = missingCartoucheNote(bookCabinet).trim();
    bookDialogStatus.textContent = bookApproved.checked
      ? `Composition approuvée : vous pouvez exporter le PDF.${missing ? ` (${missing})` : ''}`
      : (missing ? `Cartouche : ${missing}` : '');
  });
  bookExport.addEventListener('click', async () => {
    if (!bookApproved.checked || exportingPDF || tourRecording || exportVideoButton.disabled || invited) return;
    const sections = Object.fromEntries([...document.querySelectorAll('#book-sheets input')].map(input => [input.dataset.section, input.checked]));
    exportingPDF = bookExport.disabled = pdfButton.disabled = true;
    try {
      await assetsReady;
      const cabinet = bookCabinet || await loadCabinetForPdf();
      const result = await PlanBook.exportBook({ data: HOUSE_DATA, studio, annexes: bookSheets, sections, cabinet, screen: screenForDelivery,
        onStatus: message => { bookDialogStatus.textContent = message; } });
      const done = `Cahier de ${result.pages} planches téléchargé${result.annexes ? `, dont ${result.annexes} de l’architecte` : ''}.${excludedNote(result.excluded)}${missingCartoucheNote(cabinet)}`;
      Motion.success(bookDialogStatus, done);
      Motion.success(bookStatus, done);
    } catch (error) {
      console.error(error);
      Motion.error(bookDialogStatus, `Cahier impossible : ${error.message}`, bookExport);
    } finally {
      exportingPDF = pdfButton.disabled = false;
      bookExport.disabled = !bookApproved.checked;
    }
  });

  // ---------- Contrôle des rendus IA avant un livrable (Porte E : catalogue, ambiances du cahier) ----------
  // Seul un rendu classé « Fidèle au plan » (v2+) entre dans un livrable, sauf forçage explicite tracé.
  async function screenForDelivery(view) {
    if (typeof DeliverableGate !== 'undefined' && !DeliverableGate.isAiRender(view)) return null;
    let fidelity = view.fidelity || null;
    if (fidelity?.version !== FidelityCheck.VERSION && view.reference) {
      fidelity = await fidelityFor({ file: view.source, fidelity }, view.reference);
    }
    if (typeof DeliverableGate !== 'undefined') {
      const decision = DeliverableGate.evaluate({ ...view, fidelity });
      return decision.eligible ? null : { exclude: true, reason: decision.reason };
    }
    return fidelity?.verdict === 'faithful' ? null : { exclude: true, reason: fidelity ? FidelityCheck.describe(fidelity) : 'contrôle absent' };
  }
  const excludedNote = excluded => excluded?.length
    ? ` ${excluded.length} rendu${excluded.length > 1 ? 's' : ''} écarté${excluded.length > 1 ? 's' : ''} (Porte E) : ${excluded.map(e => `${e.label} (${e.reason})`).join(', ')}.`
    : '';

  // ---------- Tableau de bord « Livrables » (5 étapes + 5 exports) ----------
  const deliverablesBtn = document.getElementById('btn-deliverables');
  const deliverablesDlg = document.getElementById('dlg-deliverables');
  if (deliverablesBtn) {
    deliverablesBtn.hidden = invited;
    deliverablesBtn.addEventListener('click', () => {
      if (invited || typeof DeliverableChecklist === 'undefined' || !deliverablesDlg) return;
      const slug = PROJECT_SLUG || HOUSE_DATA?.meta?.slug || '';
      DeliverableChecklist.openDashboard({
        dialogEl: deliverablesDlg,
        bodyEl: document.getElementById('dlg-deliverables-body'),
        statusEl: document.getElementById('dlg-deliverables-status'),
        slug,
        project: HOUSE_DATA,
        onExport: async docId => {
          const stEl = document.getElementById('dlg-deliverables-status');
          if (docId === 'brochure') { deliverablesDlg.close(); pdfButton?.click(); return; }
          if (docId === 'catalog') { deliverablesDlg.close(); catalogButton?.click(); return; }
          if (docId === 'book') { deliverablesDlg.close(); document.getElementById('book-open')?.click(); return; }
          if (docId === 'synthesis' && typeof PlanBook !== 'undefined' && typeof PlanBook.exportSynthesisBoard === 'function') {
            if (stEl) stEl.textContent = 'Export de la planche de synthèse A3…';
            await assetsReady;
            await PlanBook.exportSynthesisBoard({ data: HOUSE_DATA, studio, screen: screenForDelivery, onStatus: msg => { if (stEl) stEl.textContent = msg; } });
            if (stEl) stEl.textContent = 'Planche de synthèse A3 téléchargée.';
            return;
          }
          if (docId === 'aps') {
            location.assign(`editor.html${slug ? `?project=${encodeURIComponent(slug)}` : ''}`);
          }
        }
      });
    });
  }

  // ---------- Studio IA Avancé (6 outils : Insertion terrain, Retouche/Styles, Début→Fin, Voix Off, 360°, Audit Bioclimatique & CCTP) ----------
  const aiStudioBtn = document.getElementById('btn-ai-studio');
  const rgAiStudioBtn = document.getElementById('rg-open-ai-studio');
  const aiStudioSuite = (!invited && typeof AiStudioSuite !== 'undefined')
    ? AiStudioSuite.create({
        projectSlug: PROJECT_SLUG,
        houseScene,
        getGalleryItems: async () => {
          const media = await loadGalleryMedia(true);
          return [...(media?.images || []), ...(media?.renders || [])];
        },
        refreshGallery: () => {
          loadGalleryMedia(true).then(() => { if (gallery?.open) renderGalleryGrid?.(); }).catch(() => {});
        },
        getNorthAngle: () => Number(document.getElementById('client-north')?.value || HOUSE_DATA?.config?.northAngle || 0)
      })
    : null;

  const openAiStudio = (tab = 'site') => {
    if (!aiStudioSuite) return;
    cinemaGlide = null;
    if (cinemaAutoPlay) setCinemaAutoPlay(false);
    if (gallery?.open) closeGallery(false);
    aiStudioSuite.open(tab);
  };
  if (!invited) {
    window.__archicamOpenAiStudio = openAiStudio;
    window.__archicamRenderStudio = studio;
  }
  if (aiStudioBtn) {
    aiStudioBtn.hidden = invited;
    aiStudioBtn.addEventListener('click', () => openAiStudio('site'));
  }
  if (rgAiStudioBtn) {
    rgAiStudioBtn.hidden = invited;
    rgAiStudioBtn.addEventListener('click', () => openAiStudio('inpaint'));
  }

  // ---------- Catalogue des intérieurs : ouvert aux clients ----------
  catalogButton.addEventListener('click', async () => {
    if (exportingPDF) return;
    exportingPDF = catalogButton.disabled = true;
    try {
      const cabinet = await loadCabinetForPdf();
      const result = await PlanBook.exportCatalog({ data: HOUSE_DATA, cabinet, screen: screenForDelivery, onStatus: message => { bookStatus.textContent = message; } });
      const low = result.lowRes?.length ? ` Définition faible pour une pleine page imprimée : ${result.lowRes.map(r => `${r.label} (${r.dpi} dpi)`).join(', ')}.` : '';
      Motion.success(bookStatus, `Catalogue de ${result.images} image${result.images > 1 ? 's' : ''} téléchargé.${excludedNote(result.excluded)}${low}${missingCartoucheNote(cabinet)}`);
    } catch (error) {
      Motion.error(bookStatus, error.message, catalogButton);
    } finally {
      exportingPDF = catalogButton.disabled = false;
    }
  });
  function toggleNight() {
    const geo = houseScene.solarGeo;
    const nightPreset = geo ? 22 : SolarStudy.evening;
    clientTools.setHour(houseScene.solarTarget >= nightPreset ? SolarStudy.day : nightPreset);
  }
  let preferredQuality = houseScene.ecoMode ? 'high' : houseScene.quality;
  function syncEcoButton() {
    if (!btnEcoMode) return;
    const active = Boolean(houseScene.ecoMode);
    btnEcoMode.classList.toggle('is-active', active);
    btnEcoMode.setAttribute('aria-pressed', String(active));
    btnEcoMode.textContent = active ? 'Mode 4G léger : Actif' : 'Mode 4G léger';
  }
  function setQuality(q) {
    if (tourRecording) return;
    if (q !== 'eco') preferredQuality = q;
    houseScene.setQuality(q);
    btnQuality.textContent = q === 'high' ? 'Qualité : Haute' : q === 'eco' ? 'Qualité : 4G léger' : 'Qualité : Normale';
    syncEcoButton();
  }
  function setEcoMode(enabled) {
    if (tourRecording) return;
    if (typeof SharePack !== 'undefined') SharePack.setEcoModePreference(enabled, window);
    houseScene.setEcoMode(enabled, preferredQuality);
    btnQuality.textContent = houseScene.quality === 'high' ? 'Qualité : Haute' : houseScene.quality === 'eco' ? 'Qualité : 4G léger' : 'Qualité : Normale';
    syncEcoButton();
  }
  btnNight.addEventListener('click', toggleNight);
  btnQuality.addEventListener('click', () => setQuality(houseScene.quality === 'high' ? 'normal' : 'high'));
  if (btnEcoMode) {
    syncEcoButton();
    btnQuality.textContent = houseScene.quality === 'high' ? 'Qualité : Haute' : houseScene.quality === 'eco' ? 'Qualité : 4G léger' : 'Qualité : Normale';
    btnEcoMode.addEventListener('click', () => setEcoMode(!houseScene.ecoMode));
  }

  // Changement de mode : la caméra glisse de la vue affichée à la nouvelle (js/scrollTour.js).
  const cameraBlend = new CameraBlend();
  const blendCamera = () => { if (motion.matches) cameraBlend.cancel(); else cameraBlend.begin(houseScene.camera); };

  // 2. Initialisation du contrôleur de visite au scroll
  const scrollTour = new ScrollTour(houseScene, (room) => {
    updateHUD(room);
  });

  // 3. Initialisation du contrôleur de marche libre à la première personne
  const walkController = new WalkController(houseScene, (room) => {
    updateHUD(room);
  });

  // 4. Initialisation de la minimap 2D
  const minimap = new MiniMap(minimapCanvas, houseScene, (clickedRoom) => {
    // Si l'utilisateur clique sur une pièce de la minimap
    if (currentMode === 'walk') {
      blendCamera();
      walkController.start(clickedRoom.center, clickedRoom.level);
    } else {
      // Trouver l'étape de scroll la plus proche de cette pièce
      jumpToRoom(clickedRoom);
    }
  });

  function updateHUD(room) {
    activeRoom = room;
    displayRoom(room);
  }

  function displayRoom(room, fallback = 'Vue d’ensemble') {
    roomNameEl.textContent = room?.name || fallback;
    syncZone(room);
    roomSurfaceEl.textContent = Number.isFinite(room?.area) ? `${clientNumber.format(room.area)} m²${room.habitable ? '' : ' · annexe'}` : '';
    roomDescEl.textContent = room?.desc || '';
  }

  let cinemaGlide = null;     // glissement doux entre deux étapes (← / → / Continuer / Minimap)
  let cinemaAutoPlay = false; // lecture cinématique lente continue sans les mains
  let targetScrollProgress = 0;
  let internalScrollSync = false;
  // Le navigateur signale le défilement au cadre suivant, quand le drapeau ci-dessus est déjà retombé :
  // on retient la position voulue pour ne pas prendre notre propre défilement pour celui du visiteur.
  let syncedScrollTop = null;

  function setMode(newMode) {
    climb = null;
    cinemaGlide = null;
    if (cinemaAutoPlay) setCinemaAutoPlay(false);
    if (pinnedView || newMode !== currentMode) blendCamera();
    releaseView(false);
    currentMode = newMode;
    guidedActions.hidden = guidedAction.hidden = guideSelectLabel.hidden = currentMode === 'walk';
    guidedControls.classList.toggle('dock-free', currentMode === 'walk');
    hidePhotoOverlay();

    if (currentMode === 'walk') {
      // On continue dans la pièce visitée, en regardant du même côté ; depuis la vue d'ensemble, départ au porche.
      const { x, z } = houseScene.camera.getWorldDirection(new THREE.Vector3());
      walkController.start(activeRoom?.center, activeRoom?.level);
      if (activeRoom?.center && Math.hypot(x, z) > 0.2) { walkController.yaw = Math.atan2(-x, -z); walkController.updateCameraRotation(); }
      modeBadgeEl.textContent = 'Visite libre';
      modeBadgeEl.classList.add('is-fps');
      btnToggleMode.textContent = 'Revenir à la visite guidée';
      fpsHelpEl.classList.remove('hidden');
      document.body.style.overflow = 'hidden';
    } else {
      walkController.stop();
      modeBadgeEl.textContent = 'Visite guidée';
      modeBadgeEl.classList.remove('is-fps');
      btnToggleMode.textContent = 'Visite libre (clavier)';
      fpsHelpEl.classList.add('hidden');
      document.body.style.overflow = 'auto';
      syncedScrollTop = null; // la caméra a quitté le parcours : il faut l'y ramener même si la page n'a pas défilé
      updateFromScroll();
    }
  }

  const resume = document.getElementById('variant-resume');
  function pinView(pose) {
    cinemaGlide = null;
    if (cinemaAutoPlay) setCinemaAutoPlay(false);
    if (currentMode === 'walk') setMode('scroll');
    const hs = houseScene;
    cameraBlend.cancel();
    pinnedView = pose;
    guidedActions.hidden = guidedAction.hidden = guideSelectLabel.hidden = true;
    guidedControls.classList.add('dock-free');
    hidePhotoOverlay();
    clearTimeout(photoDebounceTimer);
    if (Boolean(hs.sectionEnabled) !== pose.cut) toggleSectionCut();
    if (Boolean(hs.explodedTarget) !== pose.exploded) toggleExploded();
    hs.planOverlayManualVisible = pose.overlay ?? undefined;
    hs.setElevation(pose.e);
    hs.camera.position.fromArray(pose.p);
    hs.camera.quaternion.fromArray(pose.q);
    hs.camera.fov = pose.f;
    hs.camera.updateProjectionMatrix();
    scrollTour.detectCurrentRoom(hs.camera.position);
    elevationPercentEl.textContent = `${Math.round(pose.e * 100)}%`;
    modeBadgeEl.textContent = 'Vue figée';
    resume.hidden = false;
  }

  function releaseView(update = true) {
    if (!pinnedView) return;
    pinnedView = null;
    guidedActions.hidden = guidedAction.hidden = guideSelectLabel.hidden = currentMode === 'walk';
    guidedControls.classList.toggle('dock-free', currentMode === 'walk');
    resume.hidden = true;
    modeBadgeEl.textContent = 'Visite guidée';
    if (update) { blendCamera(); syncedScrollTop = null; updateFromScroll(); }
  }

  const variants = new ClientVariants(clientTools, PROJECT_SLUG, pinView, exportClientPDF);
  const share = VariantState.readLink(location.hash, PROJECT_SLUG);
  const feedback = new ClientFeedback(clientTools, variants, share.channel);
  const panels = [...document.querySelectorAll('.client-panel-tabs > details')];
  const toolTrigger = document.getElementById('viewer-command-toggle');
  const commands = document.getElementById('viewer-commands');
  function showTools(show) {
    commands.hidden = !show;
    toolTrigger.setAttribute('aria-expanded', String(show));
    if (!show) panels.forEach(panel => { panel.open = false; });
  }
  toolTrigger.addEventListener('click', () => showTools(commands.hidden));
  panels.forEach(panel => panel.addEventListener('toggle', () => {
    if (!panel.open) return;
    panels.filter(other => other !== panel).forEach(other => { other.open = false; });
    hidePhotoOverlay();
  }));
  clientTools.measureButton.addEventListener('click', () => { if (clientTools.measuring && feedback.placing) feedback.cancel(); });
  resume.addEventListener('click', () => releaseView());

  btnToggleMode.addEventListener('click', () => {
    if (currentMode === 'scroll') {
      setMode('walk');
      document.getElementById('viewer-options').open = false;
      container.focus({ preventScroll: true });
    } else setMode('scroll');
  });

  // Film du parcours, calculé image par image (js/filmExport.js). Sans FFmpeg sur le serveur : capture en temps réel.
  // Durée pilotée par le rythme cinématographique choisi (52 s par défaut en Cinéma lent, 72 s en Très lent).
  const exportVideoButton = document.getElementById('btn-export-video');
  const exportVideoStatus = document.getElementById('video-export-status');
  let tourRecording = null;
  const currentTourDuration = () => (scrollTour && typeof scrollTour.getPaceConfig === 'function' ? scrollTour.getPaceConfig().seconds : 52);

  function supportedRecordingMime() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    return [
      'video/mp4;codecs="avc1.42E01E"', 'video/mp4',
      'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'
    ].find(type => MediaRecorder.isTypeSupported(type)) || '';
  }

  function setVideoExportStatus(message) {
    if (exportVideoStatus) exportVideoStatus.textContent = message;
  }

  async function postJson(endpoint, body) {
    const response = await fetch(projectApi(endpoint), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    return result;
  }
  async function renderedSequences() {
    const response = await fetch(projectApi('api/sequences'), { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }
  const filmSignature = () => FilmExport.signature(HOUSE_DATA, houseScene, scrollTour.pace);
  async function refreshGalleryMedia() {
    galleryMediaCache = null;
    galleryInitialized = false;
    if (!gallery.classList.contains('hidden')) await buildGallery();
  }

  /** Vue et commandes au moment de l'export ; la fonction renvoyée les rétablit. */
  function lockVisit() {
    const saved = {
      mode: currentMode, pinned: pinnedView, scrollY: window.scrollY,
      position: houseScene.camera.position.clone(), quaternion: houseScene.camera.quaternion.clone(), fov: houseScene.camera.fov,
      yaw: walkController.yaw, pitch: walkController.pitch, measures: clientTools.measureGroup.visible
    };
    if (currentMode === 'walk') setMode('scroll');
    clearTimeout(photoDebounceTimer);
    hidePhotoOverlay();
    if (feedback.placing) feedback.cancel();
    releaseView(false);
    clientTools.toggleMeasure(false);
    clientTools.measureGroup.visible = false;
    clientTools.fields.disabled = variants.fields.disabled = feedback.fields.disabled = true;
    const locked = [btnToggleMode, btnNight, btnQuality, btnPlanStyle, btnPhotoMode, btnSection, btnExplode, btnTimelapse, document.getElementById('btn-renders'), aiSequenceButton]
      .filter(control => control && !control.disabled);
    locked.forEach(control => { control.disabled = true; });
    return () => {
      clientTools.fields.disabled = variants.fields.disabled = feedback.fields.disabled = false;
      clientTools.measureGroup.visible = saved.measures;
      locked.forEach(control => { control.disabled = false; });
      scrollTour.resetSmoothing();
      window.scrollTo(0, saved.scrollY);
      if (saved.mode === 'walk') {
        setMode('walk');
        const camera = houseScene.camera;
        camera.position.copy(saved.position); camera.quaternion.copy(saved.quaternion);
        camera.fov = saved.fov; camera.updateProjectionMatrix();
        walkController.yaw = saved.yaw; walkController.pitch = saved.pitch;
        walkController.updateCameraRotation();
      } else {
        setMode('scroll');
        updateFromScroll();
      }
      if (saved.pinned) pinView(saved.pinned);
    };
  }

  async function exportCinematicVideo() {
    if (invited || aiSequenceRun) return;
    if (exportingPDF) { setVideoExportStatus('Patientez jusqu’à la fin de l’export PDF.'); return; }
    if (tourRecording) {
      tourRecording.stopRequested = true;
      exportVideoButton.textContent = 'Arrêt…';
      return;
    }
    exportVideoButton.disabled = true;
    let known;
    try { known = await renderedSequences(); } catch { known = { ffmpeg: false, sequences: [] }; }
    exportVideoButton.disabled = false;
    if (!known.ffmpeg) return recordLiveTour();
    await assetsReady;
    const signature = filmSignature(), seconds = currentTourDuration();
    const unfinished = known.sequences.find(s => s.kind === 'film' && s.signature === signature && s.totalSeconds === seconds && s.segments[0]?.rendered);
    const choice = await FilmExport.ask({ seconds, unfinished });
    if (choice && !tourRecording) await renderFilm({ ...choice, seconds, signature });
  }

  async function renderFilm({ fps, width, height, blur, resume, seconds, signature }) {
    const state = tourRecording = { offline: true, stopRequested: false };
    const unlock = lockVisit();
    const sequence = resume ? resume.sequence : FilmExport.sequenceId(), frames = FilmExport.frameCount(seconds, fps), from = resume ? resume.segments[0].rendered : 0;
    const saveManifest = complete => postJson('api/save-sequence-manifest', { sequence, manifest: { kind: 'film', complete, signature, totalSeconds: seconds, blur, fps, width, height,
      passes: ['color'], segments: [{ index: 1, label: 'Visite cinématique', start: 0, end: 1, seconds, frames, aerial: true }] } });
    let film = null, sending = Promise.resolve(), status = '';
    try {
      setVideoExportStatus('Préparation du film…');
      await saveManifest(false);
      film = FilmExport.camera({ hs: houseScene, tour: scrollTour, indoors: () => eyeIndoors() && houseScene.elevationProgress >= 0.99, width, height, fps, seconds, blur });
      for (let k = 0; k < from; k++) { film.skip(k); if (k % 100 === 99) await new Promise(resolve => setTimeout(resolve)); }
      const startedAt = performance.now();
      for (let k = from; k < frames; k++) {
        const data = film.render(k);
        await sending; // une image d'avance au plus sur l'envoi
        sending = postJson('api/save-sequence-frame', { sequence, segment: 1, pass: 'color', frame: k + 1, data });
        const done = Math.floor((k + 1) / frames * 100), left = (performance.now() - startedAt) / 1000 / (k + 1 - from) * (frames - k - 1);
        exportVideoButton.textContent = `Arrêter · ${done} %`;
        if (k % fps === 0) setVideoExportStatus(`Film : image ${k + 1} sur ${frames}${k > from + 10 ? ` · encore ${FilmExport.remaining(left)}` : ''}.`);
        if (state.lost) throw new Error('la carte graphique s’est interrompue');
        if (state.stopRequested) throw new Error('arrêt demandé');
      }
      await sending;
      await saveManifest(true);
      exportVideoButton.disabled = true;
      exportVideoButton.textContent = 'Assemblage…';
      setVideoExportStatus('Images prêtes, assemblage du film…');
      const { item } = await postJson('api/assemble-film', { sequence, source: 'color' });
      await refreshGalleryMedia();
      status = `${item.label} prête (${item.duration} s, ${(item.size / 1048576).toFixed(1).replace('.', ',')} Mo, MP4). Disponible dans la galerie.`;
    } catch (error) {
      status = `Film interrompu : ${error.message}. Relancez l’export pour le reprendre où il s’est arrêté.`;
    } finally {
      await sending.catch(() => {});
      film?.release();
      tourRecording = null;
      unlock();
      exportVideoButton.disabled = false;
      Icons.label(exportVideoButton, 'video', 'Exporter l’animation vidéo');
      setVideoExportStatus(status);
    }
  }

  async function recordLiveTour() {
    if (!window.MediaRecorder || !houseScene.renderer.domElement.captureStream) {
      exportVideoButton.disabled = true;
      exportVideoButton.textContent = '⏳ Rendu FFmpeg…';
      setVideoExportStatus('MediaRecorder absent — assemblage vidéo MP4 via le moteur FFmpeg du serveur…');
      try {
        const res = await fetch(projectApi('api/render-video'), { method: 'POST' });
        const result = await res.json();
        if (!res.ok || !result.ok) throw new Error(result.error || `HTTP ${res.status}`);
        galleryMediaCache = null;
        galleryInitialized = false;
        if (!gallery.classList.contains('hidden')) await buildGallery();
        setVideoExportStatus(`${result.item.label} prêt (${(result.item.size / (1024 * 1024)).toFixed(1)} Mo, MP4 H.264). Disponible dans la galerie.`);
      } catch (error) {
        setVideoExportStatus(`Export vidéo impossible : ${error.message}`);
      } finally {
        exportVideoButton.disabled = false;
        Icons.label(exportVideoButton, 'video', 'Exporter l’animation vidéo');
      }
      return;
    }

    exportVideoButton.disabled = true;
    setVideoExportStatus('Préparation du parcours…');
    const saved = {
      mode: currentMode, pinned: pinnedView,
      scrollY: window.scrollY,
      position: houseScene.camera.position.clone(),
      quaternion: houseScene.camera.quaternion.clone(),
      fov: houseScene.camera.fov,
      yaw: walkController.yaw,
      pitch: walkController.pitch
    };
    let stream;
    let recorder;
    let uploadStatus = '';
    let lockedControls = [];

    try {
      await assetsReady;
      if (currentMode === 'walk') setMode('scroll');
      clearTimeout(photoDebounceTimer);
      hidePhotoOverlay();
      const mimeType = supportedRecordingMime();
      stream = houseScene.renderer.domElement.captureStream(30);
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 })
        : new MediaRecorder(stream, { videoBitsPerSecond: 6_000_000 });
      const chunks = [];
      const state = { recorder, stopRequested: false };
      tourRecording = state;
      clientTools.fields.disabled = variants.fields.disabled = feedback.fields.disabled = true;
      if (feedback.placing) feedback.cancel();
      releaseView(false);
      clientTools.toggleMeasure(false);
      clientTools.measureGroup.visible = false;
      lockedControls = [btnToggleMode, btnNight, btnQuality, btnPlanStyle, btnPhotoMode, btnSection, btnExplode, btnTimelapse, document.getElementById('btn-renders')];
      lockedControls.forEach(control => { if (control) control.disabled = true; });
      exportVideoButton.disabled = false;
      exportVideoButton.textContent = '⏹ Arrêter l’enregistrement';
      setVideoExportStatus('Capture du parcours complet…');
      recorder.ondataavailable = event => { if (event.data && event.data.size) chunks.push(event.data); };

      const stopped = new Promise(resolve => {
        recorder.addEventListener('stop', async () => {
          try {
            const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'video/webm' });
            if (state.lost) throw new Error('la carte graphique s’est interrompue pendant la capture. Relancez l’export.');
            if (!blob.size) throw new Error('Aucune image vidéo n’a été capturée.');
            const actualMime = (blob.type || 'video/webm').split(';')[0];
            const id = `visite-cinematique-${new Date().toISOString().replace(/[-:.]/g, '')}`;
            setVideoExportStatus('Vidéo capturée — enregistrement local…');
            exportVideoButton.disabled = true;
            exportVideoButton.textContent = '⏳ Enregistrement…';
            const response = await fetch(projectApi('api/save-video'), {
              method: 'POST',
              headers: {
                'Content-Type': actualMime,
                'X-Video-Id': id,
                'X-Video-Duration': String(Math.max(1, Math.round((performance.now() - startedAt) / 1000)))
              },
              body: blob
            });
            const result = await response.json();
            if (!response.ok || !result.ok) throw new Error(result.error || `HTTP ${response.status}`);
            galleryMediaCache = null;
            galleryInitialized = false;
            if (!gallery.classList.contains('hidden')) await buildGallery();
            const fmtLabel = result.transcoded ? 'MP4 H.264 (FFmpeg)' : (result.item?.format === 'mp4' || actualMime.includes('mp4') ? 'MP4' : 'WebM');
            const finalMb = ((result.item?.size || blob.size) / (1024 * 1024)).toFixed(1);
            uploadStatus = `${result.item.label} enregistrée (${finalMb} Mo, ${fmtLabel}). Disponible dans la galerie.`;
          } catch (error) {
            uploadStatus = `Export vidéo impossible : ${error.message}`;
          } finally {
            stream.getTracks().forEach(track => track.stop());
            resolve();
          }
        }, { once: true });
      });

      recorder.start(1000);
      const recordSeconds = currentTourDuration();
      const startedAt = performance.now();
      let prevFrameAt = startedAt;
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo(0, 0);
      scrollProgress = 0;
      scrollTour.resetSmoothing();
      scrollTour.update(0, { dwell: true });
      houseScene.render();

      await new Promise(resolve => {
        const advance = now => {
          if (state.stopRequested || recorder.state !== 'recording') return resolve();
          const frameDt = Math.min(0.1, Math.max(0.001, (now - prevFrameAt) / 1000));
          prevFrameAt = now;
          const progress = Math.min(1, (now - startedAt) / (recordSeconds * 1000));
          scrollProgress = progress;
          houseScene.updateRealism(frameDt);
          scrollTour.update(progress, { dt: frameDt, smooth: true, dwell: true });
          houseScene.setCeilingsVisible(eyeIndoors() && houseScene.elevationProgress >= 0.99);
          houseScene.render(frameDt);
          const elevation = Math.min(100, Math.round(Math.min(1, progress / HOUSE_DATA.config.elevationEnd) * 100));
          elevationPercentEl.textContent = `${elevation}%`;
          progressFillEl.style.width = `${progress * 100}%`;
          window.scrollTo(0, progress * maxScroll);
          exportVideoButton.textContent = `⏹ Arrêter · ${Math.round(progress * 100)}%`;
          if (progress >= 1) return resolve();
          requestAnimationFrame(advance);
        };
        requestAnimationFrame(advance);
      });
      if (recorder.state === 'recording') recorder.stop();
      await stopped;
    } catch (error) {
      uploadStatus = `Export vidéo impossible : ${error.message}`;
      if (recorder && recorder.state === 'recording') recorder.stop();
      if (stream) stream.getTracks().forEach(track => track.stop());
    } finally {
      tourRecording = null;
      clientTools.fields.disabled = variants.fields.disabled = feedback.fields.disabled = false;
      window.scrollTo(0, saved.scrollY);
      if (saved.mode === 'walk') {
        setMode('walk');
        houseScene.camera.position.copy(saved.position);
        houseScene.camera.quaternion.copy(saved.quaternion);
        houseScene.camera.fov = saved.fov;
        houseScene.camera.updateProjectionMatrix();
        walkController.yaw = saved.yaw;
        walkController.pitch = saved.pitch;
        walkController.updateCameraRotation();
      } else {
        setMode('scroll');
        updateFromScroll();
      }
      if (saved.pinned) pinView(saved.pinned);
      lockedControls.forEach(control => { if (control) control.disabled = false; });
      exportVideoButton.disabled = false;
      Icons.label(exportVideoButton, 'video', 'Exporter l’animation vidéo');
      setVideoExportStatus(uploadStatus || '');
    }
  }

  exportVideoButton.addEventListener('click', exportCinematicVideo);

  // ---------- Séquence pour l'IA : images exactes, profondeur et contours, segment par segment ----------
  const aiSequenceButton = document.getElementById('btn-ai-sequence');
  if (aiSequenceButton) aiSequenceButton.hidden = invited;
  let aiSequenceRun = null;
  function aiSequenceDialog() {
    let dialog = document.getElementById('ai-sequence-dialog');
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'ai-sequence-dialog';
    dialog.className = 'book-dialog ai-sequence-dialog';
    dialog.innerHTML = `<form method="dialog" class="book-form">
      <header class="book-head"><div><p class="book-kicker">Vidéo vers vidéo</p><h2>Séquence pour l’IA</h2>
        <p class="book-intro">Le parcours est rendu image par image, à cadence exacte, en segments courts. Chaque image est livrée en passes : <strong>couleur</strong>, <strong>profondeur</strong>, <strong>contours</strong> et <strong>clay</strong> (maquette blanche). Avec Runway, Luma ou ComfyUI (Wan VACE), la profondeur et les contours verrouillent la géométrie : l’IA ne change que la matière et la lumière.</p></div>
        <button type="submit" value="close" class="btn-toggle btn-small" aria-label="Fermer">×</button></header>
      <section class="book-block" data-seq="history" hidden><label class="ai-seq-history">Séquence <select data-seq="existing"></select></label></section>
      <section class="book-block ai-seq-settings">
        <label>Rythme cinématographique <select data-seq="duration">
          <option value="72">Très lent · 72 s (contemplatif)</option>
          <option value="52" selected>Cinéma lent · 52 s (recommandé)</option>
          <option value="34">Fluide · 34 s</option>
          <option value="24">Compact · 24 s</option>
        </select></label>
        <label>Images par seconde <select data-seq="fps"><option value="12">12 (aperçu)</option><option value="24" selected>24 (cinéma)</option></select></label>
        <label>Définition <select data-seq="size"><option value="1280x720" selected>1280 × 720 (720p)</option><option value="1920x1080">1920 × 1080 (1080p)</option></select></label>
        <label>Durée de chaque segment <select data-seq="max"><option value="5" selected>5 s (Runway, Luma, Wan)</option><option value="10">10 s</option></select></label>
        <fieldset><legend>Passes &amp; Vie animée IA</legend>
          <label><input type="checkbox" data-pass="color" checked> Couleur (JPEG)</label>
          <label><input type="checkbox" data-pass="depth" checked> Profondeur (PNG)</label>
          <label><input type="checkbox" data-pass="edges" checked> Contours (PNG)</label>
          <label><input type="checkbox" data-pass="clay"> Clay · maquette blanche (PNG)</label>
          <label><input type="checkbox" data-seq-opt="livingPeople" checked> Personnages en mouvement</label>
          <label><input type="checkbox" data-seq-opt="livingEnvironment" checked> Vent, feuillages &amp; ciel vivants</label></fieldset>
      </section>
      <section class="book-block"><h3>Segments du parcours</h3><p class="book-note">La phase d’élévation des murs est écartée : elle n’a pas d’équivalent réaliste. Un prompt cinéma par segment (avec vie humaine et brise extérieure) est généré dans LISEZMOI.txt.</p><ul class="ai-seq-list" data-seq="list"></ul></section>
      <section class="book-block book-approve"><p class="book-summary" data-seq="summary"></p>
        <div class="book-actions"><span role="status" data-seq="status"></span><button type="button" class="btn-toggle book-primary" data-seq="go">Rendre la séquence</button></div></section>
      <section class="book-block" data-seq="relay" hidden><h3>Vidéo IA guidée par la profondeur</h3>
        <p class="book-note">Chaque segment part chez fal.ai avec sa passe profondeur comme contrôle : la géométrie de chaque image est imposée par la maquette, l’IA ne génère que la matière et la lumière. Service payant, devis affiché avant l’envoi.</p>
        <ul class="ai-seq-list" data-seq="relay-list"></ul>
        <div class="book-actions"><span role="status" data-seq="relay-status"></span><button type="button" class="btn-toggle" data-seq="film" disabled>Assembler le film IA</button><button type="button" class="btn-toggle" data-seq="relay-go">Générer les vidéos IA…</button></div></section>
    </form>`;
    document.body.append(dialog);
    const q = sel => dialog.querySelector(`[data-seq="${sel}"]`);
    const settings = () => {
      const [width, height] = q('size').value.split('x').map(Number);
      return {
        totalSeconds: Number(q('duration').value) || 52,
        fps: Number(q('fps').value),
        width,
        height,
        max: Number(q('max').value),
        passes: [...dialog.querySelectorAll('[data-pass]:checked')].map(i => i.dataset.pass),
        livingPeople: Boolean(dialog.querySelector('[data-seq-opt="livingPeople"]')?.checked),
        livingEnvironment: Boolean(dialog.querySelector('[data-seq-opt="livingEnvironment"]')?.checked)
      };
    };
    const refresh = () => {
      const o = settings();
      const segments = AiSequence.plan(HOUSE_DATA.tourWaypoints, { totalSeconds: o.totalSeconds, fps: o.fps, maxSegmentSeconds: o.max, skipBefore: HOUSE_DATA.config.elevationEnd || 0 });
      const previous = new Map([...q('list').querySelectorAll('input')].map(i => [i.dataset.label, i.checked]));
      q('list').replaceChildren(...segments.map(s => {
        const li = document.createElement('li');
        li.innerHTML = '<label><input type="checkbox" checked> <span></span></label><small></small>';
        li.querySelector('input').dataset.label = s.label;
        li.querySelector('input').checked = previous.get(s.label) ?? true;
        li.querySelector('span').textContent = `${String(s.index).padStart(2, '0')} · ${s.label}`;
        li.querySelector('small').textContent = `${String(s.seconds).replace('.', ',')} s · ${s.frames} images${s.aerial ? ' · vue aérienne' : ''}`;
        // Cocher un segment ne reconstruit pas la liste : seul le résumé change.
        li.querySelector('input').addEventListener('change', summarize);
        li._segment = s;
        return li;
      }));
      summarize();
    };
    const summarize = () => {
      const o = settings();
      const chosen = [...q('list').children].filter(li => li.querySelector('input').checked).map(li => li._segment);
      const images = chosen.reduce((n, s) => n + s.frames, 0) * Math.max(1, o.passes.length);
      q('summary').textContent = `${chosen.length} segment${chosen.length > 1 ? 's' : ''} · ${images} images à rendre (${o.passes.length} passe${o.passes.length > 1 ? 's' : ''}). Le rendu est local et gratuit ; comptez quelques minutes.`;
      dialog._chosen = chosen; dialog._settings = o;
    };
    dialog.querySelectorAll('select, [data-pass], [data-seq-opt]').forEach(input => input.addEventListener('change', refresh));
    q('go').addEventListener('click', () => renderAiSequence(dialog));
    q('film').addEventListener('click', () => assembleAiFilm(dialog));
    // Séquences déjà sur le disque : suivre des vidéos en cours, ou finir un rendu interrompu
    q('existing').addEventListener('change', () => {
      const chosen = (dialog._known || []).find(s => s.sequence === q('existing').value) || null;
      dialog._resume = chosen && !chosen.complete ? chosen : null;
      dialog._sequence = chosen && chosen.complete ? chosen.sequence : null;
      q('relay').hidden = true;
      dialog.querySelectorAll('.ai-seq-settings select, .ai-seq-settings input, .ai-seq-list input').forEach(input => { input.disabled = Boolean(chosen); });
      q('go').disabled = Boolean(chosen && chosen.complete);
      q('go').textContent = dialog._resume ? 'Reprendre le rendu' : 'Rendre la séquence';
      q('status').textContent = dialog._resume && dialog._resume.signature !== filmSignature()
        ? 'Le projet ou son aspect a changé depuis : cette séquence ne peut plus être reprise.' : '';
      if (dialog._resume && q('status').textContent) q('go').disabled = true;
      if (dialog._sequence && chosen.passes.includes('depth')) showDepthRelay(dialog);
    });
    dialog._history = async (keep = '') => {
      try { dialog._known = (await renderedSequences()).sequences.filter(s => s.kind === 'ia'); } catch { dialog._known = []; }
      q('history').hidden = !dialog._known.length;
      q('existing').replaceChildren(new Option('Nouvelle séquence', ''), ...dialog._known.map(s => {
        const total = s.segments.reduce((n, x) => n + x.frames, 0), done = s.segments.reduce((n, x) => n + x.rendered, 0);
        const date = new Date(s.created).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
        return new Option(`${date} · ${s.segments.length} segment${s.segments.length > 1 ? 's' : ''} · ${s.complete ? 'complète' : `interrompue à ${Math.floor(done / total * 100)} %`}`, s.sequence);
      }));
      q('existing').value = keep;
    };
    q('relay-go').addEventListener('click', () => relayDepthVideo(dialog));
    dialog.addEventListener('close', () => { if (aiSequenceRun) aiSequenceRun.stop = true; });
    dialog._refresh = refresh;
    return dialog;
  }
  async function renderAiSequence(dialog) {
    const q = sel => dialog.querySelector(`[data-seq="${sel}"]`);
    if (aiSequenceRun) { aiSequenceRun.stop = true; q('go').textContent = '⏳ Arrêt…'; return; }
    const resume = dialog._resume;
    const segments = resume ? resume.segments : dialog._chosen || [];
    const o = resume ? { ...resume, livingPeople: resume.livingPeople !== false, livingEnvironment: resume.livingEnvironment !== false } : dialog._settings;
    if (!segments.length || !o.passes.length) { q('status').textContent = 'Choisissez au moins un segment et une passe.'; return; }
    const run = aiSequenceRun = { stop: false };
    let finished = false;
    const sequence = resume ? resume.sequence : FilmExport.sequenceId();
    const saveManifest = complete => postJson('api/save-sequence-manifest', { sequence, manifest: {
      complete, signature: filmSignature(), totalSeconds: o.totalSeconds, fps: o.fps, width: o.width, height: o.height, passes: o.passes, segments,
      pace: o.totalSeconds >= 65 ? 'contemplatif' : 'cinema', livingPeople: o.livingPeople, livingEnvironment: o.livingEnvironment
    } });
    const wind = houseScene._windTime;
    const total = segments.reduce((n, s) => n + s.frames, 0);
    let done = 0;
    q('go').textContent = '⏹ Arrêter';
    try {
      await assetsReady;
      if (currentMode === 'walk') setMode('scroll');
      hidePhotoOverlay();
      await saveManifest(false);
      const frameDt = 1 / Math.max(1, o.fps || 24);
      for (const segment of segments) {
        const far = segment.aerial ? 60 : 10; // profondeur contrastée : une pièce fait 3 à 6 m
        for (let k = 0; k < segment.frames; k++) {
          if (resume && k < segment.rendered) { done++; continue; }
          if (run.stop) throw new Error('arrêtée à votre demande');
          if (houseScene.contextLost) throw new Error('la carte graphique s’est interrompue');
          const progress = AiSequence.frameProgress(segment, k);
          const frame = AiSequence.captureFrame(
            { hs: houseScene, studio, tour: scrollTour },
            progress,
            { width: o.width, height: o.height, passes: o.passes, far, frameDt, dwell: true, time: progress * o.totalSeconds }
          );
          for (const pass of o.passes) {
            await postJson('api/save-sequence-frame', { sequence, segment: segment.index, pass, frame: k + 1, data: frame[pass] });
          }
          done++;
          q('status').textContent = `Segment ${segment.index} · image ${k + 1}/${segment.frames} · ${Math.round(done / total * 100)} %`;
        }
      }
      const result = await saveManifest(true);
      q('status').textContent = `Séquence prête : ${total} images × ${o.passes.length} passes, dans ${result.folder} (prompts & mode d’emploi : LISEZMOI.txt).`;
      dialog._resume = null;
      if (o.passes.includes('depth')) { dialog._sequence = sequence; showDepthRelay(dialog); }
      finished = true;
    } catch (error) {
      q('status').textContent = `Séquence interrompue : ${error.message}. Choisissez-la dans la liste « Séquence » pour la reprendre.`;
    } finally {
      aiSequenceRun = null;
      houseScene._windTime = wind;
      await dialog._history(finished ? sequence : '');
      dialog._resume = null;
      q('go').disabled = finished;
      q('go').textContent = 'Rendre la séquence';
      dialog.querySelectorAll('.ai-seq-settings select, .ai-seq-settings input, .ai-seq-list input').forEach(input => { input.disabled = finished; });
      scrollTour.update(scrollProgress);
      houseScene.render();
    }
  }
  // Relais profondeur : devis, confirmation, envoi segment par segment puis suivi jusqu'aux MP4.
  const depthRelayApi = (dialog, extra = '') => `${projectApi('api/sequence-depth-video')}&sequence=${encodeURIComponent(dialog._sequence)}${extra}`;
  const usd = n => `${Number(n || 0).toFixed(2).replace('.', ',')} $`;
  async function depthRelayQuote(dialog) {
    const response = await fetch(`${projectApi('api/sequence-depth-video/quote')}&sequence=${encodeURIComponent(dialog._sequence)}`);
    const quote = await response.json();
    if (!response.ok) throw new Error(quote.error || `HTTP ${response.status}`);
    return quote;
  }
  function paintDepthRelay(dialog, quote) {
    const list = dialog.querySelector('[data-seq="relay-list"]');
    const states = { pending: 'en file d’attente', in_progress: 'génération en cours', completed: 'terminée', failed: 'échec', expired: 'expirée', cancelled: 'annulée' };
    list.replaceChildren(...quote.segments.map(s => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${String(s.index).padStart(2, '0')} · ${s.label}`;
      const info = document.createElement('small');
      info.textContent = s.ready ? `${s.frames} images · ≈ ${usd(s.estimatedCost)}${s.status ? ` · ${states[s.status] || s.status}` : ''}` : `${s.frames} images : hors des limites du modèle (17 à 241)`;
      li.append(label, info);
      if (s.video) {
        const link = document.createElement('a');
        link.href = s.video; link.target = '_blank'; link.rel = 'noopener'; link.textContent = ' Voir la vidéo';
        info.append(link);
      }
      if (s.status === 'pending' || s.status === 'in_progress') {
        const cancel = document.createElement('button');
        cancel.type = 'button'; cancel.className = 'btn-toggle btn-small'; cancel.textContent = 'Annuler';
        cancel.setAttribute('aria-label', `Annuler la génération du segment ${s.index}`);
        cancel.addEventListener('click', () => cancelDepthJob(dialog, s.index, cancel));
        li.append(cancel);
      }
      return li;
    }));
    dialog.querySelector('[data-seq="film"]').disabled = !quote.segments.length || quote.segments.some(s => !s.video);
  }
  async function cancelDepthJob(dialog, index, button) {
    const status = dialog.querySelector('[data-seq="relay-status"]');
    button.disabled = true;
    try {
      const response = await fetch(depthRelayApi(dialog, `&segment=${index}`), { method: 'DELETE' });
      const job = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(job.error || `HTTP ${response.status}`);
      status.textContent = `Segment ${index} : ${job.error || 'annulé'}`;
      paintDepthRelay(dialog, await depthRelayQuote(dialog));
    } catch (error) {
      status.textContent = `Segment ${index} : ${error.message}`;
      button.disabled = false;
    }
  }
  async function assembleAiFilm(dialog) {
    const status = dialog.querySelector('[data-seq="relay-status"]'), button = dialog.querySelector('[data-seq="film"]');
    button.disabled = true;
    status.textContent = 'Assemblage du film IA…';
    try {
      const { item } = await postJson('api/assemble-film', { sequence: dialog._sequence, source: 'ai' });
      await refreshGalleryMedia();
      status.textContent = `${item.label} prêt (${item.duration} s). Disponible dans la galerie.`;
    } catch (error) { status.textContent = `Assemblage impossible : ${error.message}.`; }
    finally { button.disabled = false; }
  }
  async function showDepthRelay(dialog) {
    const section = dialog.querySelector('[data-seq="relay"]');
    const status = dialog.querySelector('[data-seq="relay-status"]');
    section.hidden = false;
    try {
      const quote = await depthRelayQuote(dialog);
      paintDepthRelay(dialog, quote);
      status.textContent = quote.keyPresent ? `Devis : ≈ ${usd(quote.estimatedTotal)} (${quote.model}).` : 'Clé fal.ai absente : ajoutez FAL_KEY ou un fichier fal.key à la racine de l’atelier.';
    } catch (error) { status.textContent = `Devis indisponible : ${error.message}.`; }
  }
  async function relayDepthVideo(dialog) {
    const status = dialog.querySelector('[data-seq="relay-status"]');
    const button = dialog.querySelector('[data-seq="relay-go"]');
    if (!dialog._sequence || button.disabled) return;
    try {
      const quote = await depthRelayQuote(dialog);
      if (!quote.keyPresent) { status.textContent = 'Clé fal.ai absente : ajoutez FAL_KEY ou un fichier fal.key à la racine de l’atelier.'; return; }
      const todo = quote.segments.filter(s => s.ready && s.status !== 'completed' && s.status !== 'pending' && s.status !== 'in_progress');
      const running = quote.segments.filter(s => s.status === 'pending' || s.status === 'in_progress');
      if (todo.length) {
        const cost = todo.reduce((n, s) => n + s.estimatedCost, 0);
        if (!window.confirm(`Envoyer ${todo.length} segment${todo.length > 1 ? 's' : ''} à fal.ai (${quote.model}) ?\nCoût estimé : ≈ ${usd(cost)}, facturé sur votre compte fal.ai.`)) return;
      }
      button.disabled = true;
      for (const s of todo) {
        status.textContent = `Envoi du segment ${s.index}…`;
        const response = await fetch(depthRelayApi(dialog), { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sequence: dialog._sequence, segment: s.index }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(`segment ${s.index} : ${result.error || `HTTP ${response.status}`}`);
      }
      const watched = [...todo, ...running].map(s => s.index), sequence = dialog._sequence;
      let trouble = '';
      while (dialog.open && watched.length && dialog._sequence === sequence) {
        status.textContent = `${watched.length} vidéo${watched.length > 1 ? 's' : ''} en cours de génération (plusieurs minutes)…${trouble}`;
        trouble = '';
        await new Promise(resolve => setTimeout(resolve, 10000));
        if (dialog._sequence !== sequence) break;
        for (const index of [...watched]) {
          const response = await fetch(depthRelayApi(dialog, `&segment=${index}`));
          const job = await response.json().catch(() => ({}));
          // Une coupure passagère n'arrête pas le suivi des autres segments
          if (!response.ok) { trouble = ` Segment ${index} : ${job.error || `HTTP ${response.status}`}`; continue; }
          if (['completed', 'failed', 'expired', 'cancelled'].includes(job.status)) watched.splice(watched.indexOf(index), 1);
        }
        paintDepthRelay(dialog, await depthRelayQuote(dialog));
      }
      const { segments } = await depthRelayQuote({ _sequence: sequence }), lost = segments.filter(s => s.status && !s.video && !watched.includes(s.index)).length;
      if (dialog._sequence === sequence) status.textContent = watched.length ? 'Suivi interrompu : rouvrez la séquence pour le reprendre.'
        : lost ? `Génération terminée, ${lost} segment${lost > 1 ? 's' : ''} sans vidéo : vous pouvez les relancer.` : 'Vidéos IA prêtes : vous pouvez assembler le film.';
    } catch (error) {
      status.textContent = `Relais interrompu : ${error.message}.`;
    } finally { button.disabled = false; }
  }
  if (aiSequenceButton) aiSequenceButton.addEventListener('click', () => {
    if (invited || tourRecording) return;
    const dialog = aiSequenceDialog();
    dialog._refresh();
    dialog.showModal();
    dialog._history().then(() => dialog.querySelector('[data-seq="existing"]').dispatchEvent(new Event('change')));
  });

  window.addEventListener('keydown', (e) => {
    if (!inVisit() || e.defaultPrevented || gallery.open) return;
    if (tourRecording) {
      if (e.code === 'Escape') tourRecording.stopRequested = true;
      return;
    }
    if (e.code === 'Escape' && feedback.placing) { feedback.cancel(); return; }
    if (e.code === 'Escape' && clientTools.measuring) { clientTools.toggleMeasure(false); return; }
    if (e.code === 'Escape') {
      const panel = panels.find(item => item.open);
      if (panel) { panel.open = false; panel.querySelector('summary').focus(); e.preventDefault(); return; }
      if (currentMode === 'walk') {
        setMode('scroll');
        (commands.hidden ? toolTrigger : document.querySelector('#viewer-options summary')).focus();
        e.preventDefault();
        return;
      }
      if (!commands.hidden && !document.body.classList.contains('is-presenting')) { showTools(false); toolTrigger.focus(); e.preventDefault(); return; }
    }
    if (!shortcuts.checked || e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.target.closest?.('input, select, textarea, [contenteditable]')) return;
    if (e.code === 'KeyM' && !e.repeat && gallery.classList.contains('hidden')) {
      if (feedback.placing) feedback.cancel();
      clientTools.toggleMeasure();
    }
    // Touche P : calque du plan original superposé (vérification de fidélité)
    if (e.code === 'KeyP') {
      houseScene.togglePlanOverlay();
    }
    if (e.code === 'KeyN') toggleNight();
    if (e.code === 'KeyB') togglePlanStyle();
    if (e.code === 'KeyC') toggleSectionCut();
    if (e.code === 'KeyX' && !btnExplode.disabled) toggleExploded();
    if (e.code === 'KeyF') setPhotoMode(!photoModeEnabled);
    if (e.code === 'KeyR') void openGallery();
    if (e.code === 'KeyH') setQuality(houseScene.quality === 'high' ? 'normal' : 'high');
    if (e.key === '?') {
      const dlg = document.getElementById('dlg-shortcuts');
      if (dlg && !dlg.open) dlg.showModal();
    }
  });
  document.getElementById('btn-shortcuts-help')?.addEventListener('click', () => {
    const dlg = document.getElementById('dlg-shortcuts');
    if (dlg && !dlg.open) dlg.showModal();
  });

  // --- GESTION DU SCROLL & CINÉMATOGRAPHIE LENTE ---
  const tourPaceSelect = document.getElementById('tour-pace');
  const livingSceneToggle = document.getElementById('toggle-living-scene');
  const guidedAutoplayBtn = document.getElementById('guided-autoplay');

  if (tourPaceSelect) {
    tourPaceSelect.addEventListener('change', () => {
      scrollTour.setPace(tourPaceSelect.value);
    });
  }
  if (livingSceneToggle) {
    livingSceneToggle.addEventListener('change', () => {
      if (typeof houseScene.setLivingScene === 'function') houseScene.setLivingScene(livingSceneToggle.checked);
    });
  }

  function setCinemaAutoPlay(active) {
    cinemaAutoPlay = Boolean(active && currentMode === 'scroll' && !tourRecording && !pinnedView);
    if (cinemaAutoPlay) {
      cinemaGlide = null;
      hidePhotoOverlay();
      if (scrollProgress >= 0.995) {
        scrollProgress = targetScrollProgress = 0;
        internalScrollSync = true;
        window.scrollTo({ top: 0, behavior: 'instant' });
        internalScrollSync = false;
      }
    }
    if (guidedAutoplayBtn) {
      guidedAutoplayBtn.setAttribute('aria-pressed', String(cinemaAutoPlay));
      guidedAutoplayBtn.classList.toggle('is-active', cinemaAutoPlay);
      guidedAutoplayBtn.textContent = cinemaAutoPlay ? '❚❚ Pause' : '▶ Cinéma';
    }
  }
  if (guidedAutoplayBtn) {
    guidedAutoplayBtn.addEventListener('click', () => setCinemaAutoPlay(!cinemaAutoPlay));
  }

  function applyTourProgress(p, { dt = 0, smooth = false, dwell = false, syncScroll = false } = {}) {
    scrollProgress = Math.max(0, Math.min(1, p));
    scrollTour.update(scrollProgress, { dt, smooth, dwell });
    const elev = Math.min(100, Math.round(Math.min(1, scrollProgress / HOUSE_DATA.config.elevationEnd) * 100));
    elevationPercentEl.textContent = `${elev}%`;
    progressFillEl.style.width = `${scrollProgress * 100}%`;
    if (syncScroll) {
      const scrollHeight = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      internalScrollSync = true;
      syncedScrollTop = Math.round(scrollProgress * scrollHeight);
      window.scrollTo({ top: syncedScrollTop, behavior: 'instant' });
      internalScrollSync = false;
    }
    syncGuidedControls();
  }

  function startCinematicGlide(toProgress, durationSec = null) {
    setCinemaAutoPlay(false);
    hidePhotoOverlay();
    const clampedTarget = Math.max(0, Math.min(1, toProgress));
    if (motion.matches) {
      cinemaGlide = null;
      targetScrollProgress = clampedTarget;
      applyTourProgress(clampedTarget, { syncScroll: true });
      return;
    }
    const baseDur = durationSec ?? scrollTour.getPaceConfig().stepDuration;
    const delta = Math.abs(clampedTarget - scrollProgress);
    const dur = Math.max(1.1, Math.min(4.8, baseDur * Math.max(0.65, delta * 9.5)));
    cinemaGlide = { from: scrollProgress, to: clampedTarget, elapsed: 0, duration: dur };
    targetScrollProgress = clampedTarget;
  }

  function updateFromScroll() {
    if (!inVisit() || currentMode !== 'scroll' || tourRecording || pinnedView) return;
    if (internalScrollSync) return;
    if (syncedScrollTop !== null && Math.abs((window.scrollY || document.documentElement.scrollTop) - syncedScrollTop) <= 2) return;
    syncedScrollTop = null;
    if (cinemaAutoPlay) setCinemaAutoPlay(false);
    cinemaGlide = null;
    hidePhotoOverlay();
    clearTimeout(photoDebounceTimer);
    photoDebounceTimer = setTimeout(onScrollStop, 450);

    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const scrollHeight = document.documentElement.scrollHeight - window.innerHeight;
    targetScrollProgress = scrollHeight > 0 ? Math.max(0, Math.min(1, scrollTop / scrollHeight)) : 0;

    if (motion.matches) {
      applyTourProgress(targetScrollProgress);
    } else {
      scrollProgress = targetScrollProgress;
      const elev = Math.min(100, Math.round(Math.min(1, scrollProgress / HOUSE_DATA.config.elevationEnd) * 100));
      elevationPercentEl.textContent = `${elev}%`;
      progressFillEl.style.width = `${scrollProgress * 100}%`;
      syncGuidedControls();
    }
  }

  window.addEventListener('scroll', () => {
    updateFromScroll();
  }, { passive: true });
  window.addEventListener('wheel', () => { if (cinemaAutoPlay) setCinemaAutoPlay(false); cinemaGlide = null; }, { passive: true });
  window.addEventListener('touchstart', () => { if (cinemaAutoPlay) setCinemaAutoPlay(false); cinemaGlide = null; }, { passive: true });

  // Reprend les étapes de la même spline, sans mouvement automatique à l’ouverture.
  const guidedControls = document.getElementById('guided-controls');
  const guidedLabel = document.getElementById('guided-step');
  const guidedPrev = document.getElementById('guided-prev');
  const guidedNext = document.getElementById('guided-next');
  const guidedAction = document.getElementById('guided-action');
  const guidedActions = document.getElementById('guided-actions');
  const guidedCount = document.getElementById('guided-count');
  const timeline = document.getElementById('guided-timeline');
  const guidedAnnouncement = document.getElementById('guided-announcement');
  const guideSelect = document.getElementById('guided-select');
  const guideSelectLabel = document.getElementById('guided-select-label');
  const waypoints = HOUSE_DATA.tourWaypoints;
  const lastWaypoint = Math.max(1, waypoints.length - 1);
  const elevation = Math.min(1, HOUSE_DATA.config.elevationEnd);
  const hasRoomSteps = waypoints.some(point => point.room);
  const stages = [{ progress: 0, label: 'Plan 2D' }, { progress: elevation, label: 'Maquette 3D' }, ...waypoints.flatMap((point, i) => {
    const progress = i / lastWaypoint;
    return progress > elevation && (point.room || (!hasRoomSteps && point.label) || i === lastWaypoint) ? [{ progress, label: point.label || 'Vue d’ensemble' }] : [];
  })];
  guideSelect.replaceChildren(...stages.map((stage, index) => new Option(`${index + 1}. ${stage.label}`, index)));
  // Frise du parcours : une étape par pièce, un seul arrêt de tabulation, flèches pour passer de l'une à l'autre.
  const segments = stages.map((stage, index) => {
    const step = document.createElement('button');
    step.type = 'button';
    step.title = stage.label;
    step.setAttribute('aria-label', `Étape ${index + 1} : ${stage.label}`);
    step.addEventListener('click', () => navigateStage(index, true));
    return step;
  });
  timeline.addEventListener('keydown', event => {
    const from = segments.indexOf(document.activeElement);
    const to = { ArrowRight: from + 1, ArrowLeft: from - 1, Home: 0, End: segments.length - 1 }[event.key];
    if (from < 0 || to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    segments[Math.max(0, Math.min(segments.length - 1, to))].focus();
  });
  timeline.replaceChildren(...segments);
  let guidedIndex = -1;
  function syncGuidedControls() {
    let index = stages.length - 1;
    while (index && stages[index].progress > scrollProgress + 0.002) index--;
    displayRoom(index < 2 ? null : activeRoom, stages[index].label);
    const next = stages[index + 1];
    segments[index].style.setProperty('--fill', next ? Math.max(0, Math.min(1, (scrollProgress - stages[index].progress) / (next.progress - stages[index].progress))).toFixed(3) : 1);
    if (index === guidedIndex) return;
    guidedIndex = index;
    guideSelect.value = String(index);
    guidedLabel.textContent = next ? `Ensuite : ${next.label}` : 'Fin du parcours';
    guidedCount.textContent = `${index + 1} / ${stages.length}`;
    segments.forEach((segment, i) => { segment.classList.toggle('is-past', i < index); segment.classList.toggle('is-current', i === index); segment.tabIndex = i === index ? 0 : -1; if (i === index) segment.setAttribute('aria-current', 'step'); else segment.removeAttribute('aria-current'); });
    if (index === 0 && document.activeElement === guidedPrev) guidedNext.focus();
    guidedPrev.disabled = index === 0;
    if (index === stages.length - 1 && document.activeElement === guidedNext) guidedAction.focus();
    guidedNext.disabled = index === stages.length - 1;
    guidedAction.textContent = index === 0 ? 'Démarrer la visite →' : index === stages.length - 1 ? 'Revoir le plan ↺' : 'Continuer →';
  }
  function navigateStage(index, smooth = true) {
    if (tourRecording || !stages[index]) return;
    hidePhotoOverlay();
    const { progress, label } = stages[index];
    if (smooth && !motion.matches) {
      startCinematicGlide(progress);
    } else {
      cinemaGlide = null;
      setCinemaAutoPlay(false);
      targetScrollProgress = progress;
      applyTourProgress(progress, { syncScroll: true });
    }
    guidedAnnouncement.textContent = `Étape ${index + 1} sur ${stages.length} : ${label}`;
  }
  guideSelect.addEventListener('change', () => navigateStage(Number(guideSelect.value), true));
  guidedPrev.addEventListener('click', () => navigateStage(guidedIndex - 1, true));
  guidedNext.addEventListener('click', () => navigateStage(guidedIndex + 1, true));
  guidedAction.addEventListener('click', () => navigateStage((guidedIndex + 1) % stages.length, true));
  const radar = document.getElementById('minimap-toggle');
  const radarPanel = document.getElementById('minimap-panel');
  radar.addEventListener('click', () => {
    radarPanel.hidden = !radarPanel.hidden;
    radar.setAttribute('aria-expanded', String(!radarPanel.hidden));
  });
  syncGuidedControls();

  // Téléportation fluide vers une pièce lors d'un clic
  function jumpToRoom(room) {
    releaseView(false);
    hidePhotoOverlay();
    const waypoints = HOUSE_DATA.tourWaypoints;
    let bestIndex = waypoints.findIndex(w => w.room === room.id);

    // Sinon : waypoint à hauteur d'homme le plus proche du centre de la pièce
    if (bestIndex < 0) {
      let best = Infinity;
      waypoints.forEach((w, i) => {
        if (w.pos[1] > 3) return;
        const d = Math.hypot(w.pos[0] - room.center.x, w.pos[2] - room.center.z);
        if (d < best) { best = d; bestIndex = i; }
      });
    }

    const targetRatio = Math.max(0, bestIndex) / (waypoints.length - 1);
    startCinematicGlide(targetRatio);
  }

  // --- BOUCLE D'ANIMATION PRINCIPALE (60 FPS) ---
  let lastFrame = performance.now();
  const stairsButton = document.getElementById('take-stairs');
  stairsButton.hidden = !houseScene.stairPath || !!portalContext?.decision;
  stairsButton.onclick = () => {
    if (tourRecording || climb) return;
    if (houseScene.sectionEnabled) toggleSectionCut();
    if (houseScene.explodedTarget) toggleExploded();
    levelPicker.value='all'; sliceTarget=null; houseScene.renderer.clippingPlanes=[];
    setMode('walk'); walkController.clearMovement();
    climb = {elapsed:0,lastStep:-1};
    stairsButton.dataset.progress='0.00';
    guidedAnnouncement.textContent=`Montée vers l’étage : ${houseScene.stairSteps} marches${{ return: ', deux volées et un palier', returnWinder: ', deux volées et des marches tournantes', quarter: ', quart tournant avec palier', winder: ', quart tournant balancé', helical: ' en hélice autour du poteau', straight: ' d’une seule volée' }[houseScene.stairType] || ''}.`;
  };
  function advanceStair(dt) {
    const pts=houseScene.stairPath, end=pts.length-1;
    climb.elapsed+=dt;
    const t=motion.matches?end:Math.min(end,climb.elapsed*3.6), i=Math.min(end-1,Math.floor(t)), f=t-i;
    stairsButton.dataset.progress=(t/end).toFixed(2);
    const count=houseScene.stairSteps, step=Math.min(count,Math.ceil(t/end*count));
    if(step!==climb.lastStep){climb.lastStep=step;guidedAnnouncement.textContent=`Montée de l’escalier : marche ${step} sur ${count}${step===count/2&&['return','quarter'].includes(houseScene.stairType)?' · palier':''}.`;}
    const a=pts[i], b=pts[i+1], camera=houseScene.camera;
    camera.position.lerpVectors(a,b,f);
    camera.position.y=1.59+a.y+(b.y-a.y)*f*f*(3-2*f);
    const heading=Math.atan2(a.x-b.x,a.z-b.z);
    const diff=Math.atan2(Math.sin(heading-walkController.yaw),Math.cos(heading-walkController.yaw));
    walkController.yaw+=diff*(1-Math.exp(-dt*9)); walkController.pitch=-.13; walkController.updateCameraRotation();
    if(t===end){walkController.start(pts[end],houseScene.stairLevel);walkController.yaw=-Math.PI/2;walkController.updateCameraRotation();climb=null;guidedAnnouncement.textContent='Arrivée au palier de l’étage.';}
  }
  /** Œil à hauteur d'homme dans la maison, quel que soit l'étage. */
  function eyeIndoors() {
    const eye = houseScene.camera.position, level = LevelHeights.levelAt(HOUSE_DATA.config, eye.y);
    return eye.y - LevelHeights.floorElevation(HOUSE_DATA.config, level) < 2.7
      && (level === 0 || HOUSE_DATA.rooms.some(r => (Number(r.level) || 0) === level && roomContains(r, eye.x, eye.z)));
  }
  let slowTime = 0;
  function animate() {
    requestAnimationFrame(animate);

    const now = performance.now();
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    if (!inVisit() && !tourRecording) return;
    if (tourRecording?.offline || aiSequenceRun) return; // l'export pose lui-même chaque image

    // Garde-fou 60 FPS : repli automatique en qualité normale si < 45 FPS pendant 3 s (onglet visible)
    if (!tourRecording && !houseScene.ecoMode && houseScene.quality === 'high' && now > 5000 && document.visibilityState === 'visible' && document.hasFocus()) {
      if (dt < 0.09) slowTime = dt > 1 / 45 ? slowTime + dt : Math.max(0, slowTime - dt);
      if (slowTime > 3) { setQuality('normal'); slowTime = 0; }
    }
    houseScene.updateRealism(dt);
    if (sliceTarget) {
      const blend = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 1 - Math.exp(-dt * 10);
      ceiling.constant += (sliceTarget[0] - ceiling.constant) * blend;
      base.constant += (sliceTarget[1] - base.constant) * blend;
      if (Math.abs(ceiling.constant - sliceTarget[0]) + Math.abs(base.constant - sliceTarget[1]) < .015) {
        [ceiling.constant, base.constant] = sliceTarget; sliceTarget = null;
        if (levelPicker.value === 'all') houseScene.renderer.clippingPlanes = [];
      }
    }

    if (currentMode === 'walk') {
      cameraBlend.restore(houseScene.camera);
      if(climb) advanceStair(dt); else walkController.update();
      cameraBlend.apply(houseScene.camera, dt);
    } else if (!tourRecording && !pinnedView) {
      if (cinemaAutoPlay) {
        const paceDur = currentTourDuration();
        const nextP = Math.min(1, scrollProgress + dt / paceDur);
        targetScrollProgress = nextP;
        applyTourProgress(nextP, { dt, smooth: true, dwell: true, syncScroll: true });
        if (nextP >= 1) setCinemaAutoPlay(false);
      } else if (cinemaGlide) {
        cinemaGlide.elapsed += dt;
        const u = Math.min(1, cinemaGlide.elapsed / cinemaGlide.duration);
        // Courbe cinématique quintique douce (démarrage et arrêt feutrés)
        const eased = u < 0.5 ? 16 * u * u * u * u * u : 1 - Math.pow(-2 * u + 2, 5) / 2;
        const nextP = cinemaGlide.from + (cinemaGlide.to - cinemaGlide.from) * eased;
        applyTourProgress(nextP, { dt, smooth: true, syncScroll: true });
        if (u >= 1) {
          cinemaGlide = null;
          clearTimeout(photoDebounceTimer);
          photoDebounceTimer = setTimeout(onScrollStop, 350);
        }
      } else if (!motion.matches) {
        scrollTour.update(targetScrollProgress, { dt, smooth: true });
      }
      cameraBlend.apply(houseScene.camera, dt);
    }

    // Plafonds seulement à hauteur d'homme : intérieur réaliste, maquette ouverte vue d'en haut
    houseScene.setCeilingsVisible(pinnedView?.ceilings ?? (eyeIndoors() && houseScene.elevationProgress >= 0.99));
    // Entrer dans une pièce referme la vue éclatée : les étages reprennent leur place sous les pieds du visiteur
    if (houseScene.explodedTarget && !pinnedView && (currentMode === 'walk' || (activeRoom && activeRoom !== explodedFrom))) toggleExploded();

    if (!radarPanel.hidden) minimap.update(activeRoom ? activeRoom.id : null);
    houseScene.render(dt);
    const suppressed = Boolean(tourRecording) || !gallery.classList.contains('hidden') || photoOverlay.classList.contains('is-visible');
    clientTools.update(now, suppressed || feedback.placing);
    feedback.update(now, suppressed);
  }

  // Démarrage initial
  const openingHour = HOUSE_DATA.config.openingHour ?? SolarStudy.day;
  if (clientTools.solarOptions.configured || HOUSE_DATA.config.openingHour != null) clientTools.solarOptions.restore(clientTools.solarOptions.configured, openingHour);
  updateFromScroll();
  if (share.variant) variants.apply(share.variant);
  if (share.invalid) { document.getElementById('client-variants').open = true; variants.status.textContent = 'Lien partagé incomplet ou incompatible avec ce projet.'; }
  const waypoint = new URLSearchParams(location.hash.slice(1)).get('wp');
  if (!pinnedView && inVisit() && /^\d+$/.test(waypoint || '') && waypoints.length > 1) {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo({ top: max * Math.min(waypoints.length - 1, Number(waypoint)) / lastWaypoint, behavior: 'instant' });
    updateFromScroll();
  }
  document.addEventListener('workspace:enter-visit', () => houseScene.onResize());
  document.addEventListener('workspace:reveal-visit', () => {
    if (guidedIndex === 0 && !pinnedView) navigateStage(1, !motion.matches);
  });
  document.addEventListener('workspace:leave-visit', () => {
    cinemaGlide = null;
    if (cinemaAutoPlay) setCinemaAutoPlay(false);
    if (tourRecording) tourRecording.stopRequested = true;
    if (currentMode === 'walk') setMode('scroll');
    if (gallery.open) closeGallery(false);
    if (document.body.classList.contains('is-presenting')) document.getElementById('btn-present').click();
    showTools(false);
    if (feedback.placing) feedback.cancel();
    if (clientTools.measuring) clientTools.toggleMeasure(false);
    clearTimeout(photoDebounceTimer);
    hidePhotoOverlay();
  });
  animate();
  return true;
};
