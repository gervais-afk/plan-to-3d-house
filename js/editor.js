/**
 * ÉDITEUR DE PLAN 2D → projet 3D (projects/<slug>/project.json)
 * Calibrage sur l'image du plan, murs aimantés, portes/fenêtres posées sur les murs, pièces,
 * colonnes, auvents, mobilier. Le projet s'ouvre ensuite dans index.html?project=<slug>.
 * Unités : mètres. X = Est, Z = Sud (nord en haut de l'écran).
 */
(() => {
  // ---------------------------------------------------------------------------
  // BIBLIOTHÈQUES
  // ---------------------------------------------------------------------------
  const FALLBACK_FURNITURE = [
    { group: 'Séjour', name: 'Canapé 3 places', symbol: 'sofa', model: 'sofa', w: 2.1, d: 0.92, h: 0.82, color: '#78716a' },
    { group: 'Séjour', name: 'Table basse', symbol: 'coffeeTable', model: 'coffeeTable', w: 1.2, d: 0.65, h: 0.4, color: '#9c7d5a' },
    { group: 'Repas', name: 'Table à manger 6p', symbol: 'diningTable', model: 'diningTable', w: 1.8, d: 0.95, h: 0.76, color: '#8c6b4a' },
    { group: 'Chambre', name: 'Lit double 160', symbol: 'bed', model: 'bed', w: 1.65, d: 2.05, h: 0.52, color: '#dcd6cd' },
    { group: 'Eau', name: 'Cuvette WC', symbol: 'toilet', model: 'toilet', w: 0.4, d: 0.66, h: 0.78, color: '#f6f6f4' }
  ];
  const FURNITURE = (typeof Furniture2D !== 'undefined' && Array.isArray(Furniture2D.CATALOG) && Furniture2D.CATALOG.length)
    ? Furniture2D.CATALOG
    : FALLBACK_FURNITURE;
  const FLOORS = { parquet: 'Parquet', tiles: 'Carrelage', stone: 'Pierre / dallage', concrete: 'Béton' };
  const FLOOR_COLORS = { parquet: 'rgba(201,160,110,0.32)', tiles: 'rgba(170,185,195,0.35)', stone: 'rgba(190,180,160,0.38)', concrete: 'rgba(160,160,160,0.3)' };
  const OPENINGS = {
    door: { type: 'door', w: 0.85, h: 2.1, sill: 0, hinge: 'start', side: 1 },
    window: { type: 'window', w: 1.2, h: 1.25, sill: 0.95 },
    open: { type: 'open', w: 1.4, h: 2.4, sill: 0 }
  };
  const HINTS = {
    select: 'Cliquez un élément pour le modifier · glissez pour déplacer · poignée circulaire pour pivoter un meuble',
    annotate: 'Cliquez sur une pièce ou un mur pour épingler une remarque (synchronisée avec la 3D et le portail client)',
    calibrate: 'Cliquez les deux extrémités d\'une cote connue du plan (loupe active), puis saisissez sa longueur réelle',
    'verify-scale': 'Contrôle : cliquez les deux extrémités d\'une 2ᵉ cote connue (loupe active) pour vérifier et affiner l\'échelle (alerte > 1 %)',
    rectify: 'Redressement 4 points : cliquez les 4 coins du cadre/plan dans l\'ordre (haut-gauche, haut-droite, bas-droite, bas-gauche)',
    'wall-ext': 'Cliquez point après point · tapez une longueur (ex. 4.5) + Entrée · Échap ou double-clic pour terminer · Alt : biais',
    'wall-int': 'Cliquez point après point · tapez une longueur (ex. 3.2) + Entrée · Échap ou double-clic pour terminer · Alt : biais',
    door: 'Cliquez sur un mur pour poser une porte · ensuite H inverse les gonds, J le sens d\'ouverture',
    window: 'Cliquez sur un mur pour poser une fenêtre',
    open: 'Cliquez sur un mur pour un passage libre (sans porte)',
    room: 'Glissez un rectangle pour créer une pièce (nom, sol et surface dans le panneau)',
    'room-auto': 'Cliquez à l\'intérieur d\'un espace fermé par des murs : la pièce (même en L) est détectée automatiquement',
    'room-poly': 'Cliquez les sommets de la pièce · cliquez le premier point, Entrée ou double-clic pour fermer · Alt : côté en biais',
    column: 'Cliquez pour poser une colonne ou un poteau',
    slab: 'Glissez un rectangle pour un auvent en dalle (porche)',
    stairwell: 'Sur Étage 1, glissez un rectangle pour réserver la trémie dans la dalle intermédiaire',
    pergola: 'Glissez un rectangle pour une pergola à lames',
    furniture: 'Choisissez un meuble à droite puis cliquez pour poser · Aimantation murs auto (Maj pour libérer) · R : +15° · Maj+R : −15°',
    camera: 'Glissez une caméra pour la déplacer, son losange pour l\'orienter · clic dans le vide : nouvelle étape · Suppr : retirer',
    measure: 'Cliquez deux points pour mesurer une distance exacte · Échap pour effacer'
  };
  const customOverlays = [];
  const customClickHandlers = [];

  // ---------------------------------------------------------------------------
  // ÉTAT
  // ---------------------------------------------------------------------------
  const canvas = document.getElementById('ed-canvas');
  const ctx = canvas.getContext('2d');
  const $ = id => document.getElementById(id);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  let cabinetProfile = { name: '', architect: '', logoUrl: '' };
  let pendingCabinetLogo;

  const S = {
    p: null,              // projet en cours d'édition
    extras: null,         // données conservées telles quelles (caméras réglées à la main, etc.)
    keepExtras: false,
    planImg: null,
    planDataUrl: null,    // image importée pas encore enregistrée
    planOpacity: 0.55,
    view: { scale: 45, ox: 0, oy: 0 },
    tool: 'select',
    draft: null,
    sel: null,            // { kind, obj, wall? }
    drag: null,
    hover: null,
    libItem: FURNITURE[0],
    undo: [],
    redo: [],
    dirty: false,
    space: false,
    activeLevel: 0,
    levelData: {},
    ghostLevel: true,
    showDims: true,
    showGrid: true,
    snapEnabled: true,
    wallSnapFurniture: true,
    placeRotY: 0,
    measurePts: null,
    typedLength: '',
    panelTab: 'inspect',
    libQuery: '',
    libGroup: 'Tous',
    guides: [],
    pendingDraft: null,
    lastShiftKey: false
  };

  const LEVEL_ARRAYS = ['walls', 'rooms', 'columns', 'canopies', 'furniture', 'stairwells'];
  function levelMeta(level) {
    return { id: level, name: level === 0 ? 'Rez-de-chaussée' : `Étage ${level}`, elevation: LevelHeights.floorElevation(S.p && S.p.config, level) };
  }
  function syncLevelTabs() {
    const nav = document.querySelector('.ed-level-tabs');
    if (!nav) return;
    const maxDataLevel = Math.max(1, ...Object.keys(S.levelData || {}).map(k => Number(k) || 0), S.activeLevel || 0);
    const addBtn = $('btn-add-level');
    // Supprimer les onglets dynamiques (>= 2) obsolètes puis recréer dans l'ordre jusqu'à maxDataLevel
    nav.querySelectorAll('[data-level]').forEach(btn => {
      if (Number(btn.dataset.level) >= 2) btn.remove();
    });
    for (let lvl = 2; lvl <= maxDataLevel; lvl++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.level = String(lvl);
      btn.textContent = `Étage ${lvl}`;
      btn.addEventListener('click', () => switchLevel(lvl));
      if (addBtn) nav.insertBefore(btn, addBtn);
      else nav.appendChild(btn);
    }
    nav.querySelectorAll('[data-level]').forEach(b => {
      const active = Number(b.dataset.level) === S.activeLevel;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    const ghostLbl = $('ed-ghost-label');
    if (ghostLbl) {
      ghostLbl.textContent = S.activeLevel > 1 ? `Étage ${S.activeLevel - 1} fantôme` : 'RDC fantôme';
    }
  }
  function switchLevel(level, markDirty = false) {
    level = Number(level) || 0;
    if (level < 0 || level > 12 || level === S.activeLevel || !S.p) return;
    if (S.p.config.planImages && typeof S.p.config.planImages === 'object') {
      S.p.config.planImages[String(S.activeLevel)] = S.p.config.planImage || null;
      if (S.planDataUrl) {
        S.levelPlanDataUrls = S.levelPlanDataUrls || {};
        S.levelPlanDataUrls[String(S.activeLevel)] = S.planDataUrl;
      }
    }
    LEVEL_ARRAYS.forEach(key => { S.levelData[S.activeLevel][key] = S.p[key] || []; });
    if (!S.levelData[level]) S.levelData[level] = Object.fromEntries(LEVEL_ARRAYS.map(key => [key, []]));
    S.activeLevel = level;
    LEVEL_ARRAYS.forEach(key => { S.p[key] = S.levelData[level][key] || (S.levelData[level][key] = []); });
    if (S.p.config.planImages && typeof S.p.config.planImages === 'object') {
      const nextPlan = S.p.config.planImages[String(level)] || null;
      S.p.config.planImage = nextPlan;
      S.planDataUrl = (S.levelPlanDataUrls && S.levelPlanDataUrls[String(level)]) || null;
      loadPlanImage(nextPlan && nextPlan.url);
    }
    // L’historique contient maintenant un instantané complet multiniveau : le changement d’étage
    // ne détruit plus la pile Undo/Redo.
    S.sel = null; S.draft = null; S.drag = null;
    syncLevelTabs();
    if (markDirty) { S.dirty = true; setSaveState('Modifications non enregistrées'); }
    refreshPanel(); draw();
  }
  function addNextLevel() {
    const maxLvl = Math.max(1, ...Object.keys(S.levelData || {}).map(k => Number(k) || 0));
    const next = Math.min(12, maxLvl + 1);
    if (!S.levelData[next]) S.levelData[next] = Object.fromEntries(LEVEL_ARRAYS.map(key => [key, []]));
    switchLevel(next, true);
    toast(`Étage ${next} (R+${next}) ajouté`);
    return next;
  }
  function duplicateActiveLevel() {
    if (!S.p) return null;
    const fromLevel = S.activeLevel || 0;
    const targetLevel = Math.min(12, fromLevel + 1);
    if (targetLevel === fromLevel) return null;
    LEVEL_ARRAYS.forEach(key => { S.levelData[fromLevel][key] = S.p[key] || []; });
    const src = S.levelData[fromLevel];
    const clone = arr => JSON.parse(JSON.stringify(arr || []));
    const nextData = {
      walls: clone(src.walls).map(w => ({
        ...w,
        level: targetLevel,
        openings: (w.openings || []).map(o => ({ ...o, level: targetLevel }))
      })),
      rooms: clone(src.rooms).map((r, i) => ({
        ...r,
        id: `${r.id || `piece-${i + 1}`}-n${targetLevel}`,
        level: targetLevel
      })),
      columns: clone(src.columns).map(c => ({ ...c, level: targetLevel })),
      canopies: [],
      furniture: clone(src.furniture).map(f => ({ ...f, level: targetLevel })),
      stairwells: fromLevel >= 1
        ? clone(src.stairwells).map(s => ({ ...s, level: targetLevel }))
        : clone(S.levelData[targetLevel]?.stairwells || [])
    };
    S.levelData[targetLevel] = nextData;
    switchLevel(targetLevel, true);
    toast(`Étage ${targetLevel} créé par duplication de ${fromLevel === 0 ? 'RDC' : `Étage ${fromLevel}`} (alignement conservé)`);
    return targetLevel;
  }
  function allLevelItems(key) {
    const items = [];
    Object.keys(S.levelData).sort((a, b) => Number(a) - Number(b)).forEach(level => items.push(...(S.levelData[level][key] || [])));
    return items;
  }

  function emptyProject() {
    return {
      meta: { name: 'NOUVEAU PROJET', slug: 'nouveau-projet', subtitle: '' },
      config: { wallHeight: 2.8, floorHeight: 3, planImage: null },
      walls: [], rooms: [], columns: [], canopies: [], furniture: [], stairwells: []
    };
  }

  // ---------------------------------------------------------------------------
  // OUTILS GÉOMÉTRIQUES
  // ---------------------------------------------------------------------------
  // Géométrie pure : js/editorGeometry.js (testée sous Node). Ici, seules les conversions écran ↔ plan
  // et les fonctions qui lisent l'état de l'éditeur.
  const { round, r2, wallLen, slugify, projectOnWall, polyBounds } = EditorGeometry;
  const toScreen = (x, z) => ({ x: x * S.view.scale + S.view.ox, y: z * S.view.scale + S.view.oy });
  const toWorld = (sx, sy) => ({ x: (sx - S.view.ox) / S.view.scale, z: (sy - S.view.oy) / S.view.scale });

  const roomArea = r => (r.poly ? polygonArea(r.poly) : (r.bounds.xMax - r.bounds.xMin) * (r.bounds.zMax - r.bounds.zMin));
  const roomLabelPoint = r => (r.poly ? polygonLabelPoint(r.poly) : { x: (r.bounds.xMin + r.bounds.xMax) / 2, z: (r.bounds.zMin + r.bounds.zMax) / 2 });
  function roomPath(r) {
    ctx.beginPath();
    if (r.poly) r.poly.forEach((p, i) => { const s = toScreen(p[0], p[1]); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); });
    else { const p1 = toScreen(r.bounds.xMin, r.bounds.zMin), p2 = toScreen(r.bounds.xMax, r.bounds.zMax); ctx.rect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y); }
    ctx.closePath();
  }

  function nearestWall(pt, maxDist) { return EditorGeometry.nearestWall(S.p.walls, pt, maxDist); }

  // Aimantation : extrémités de murs, alignements intelligents, grille 5 cm (tolérance : 12 px à l'écran)
  function snapPoint(pt, from, opts = {}) {
    const { point, guides } = EditorGeometry.snapPoint(pt, from, {
      walls: S.p.walls, tolerance: 12 / S.view.scale, free: Boolean(opts.free || !S.snapEnabled), diagonal: opts.diagonal
    });
    if (opts.recordGuides) S.guides = guides;
    return point;
  }

  // ---------------------------------------------------------------------------
  // HISTORIQUE & BROUILLON AUTOMATIQUE
  // ---------------------------------------------------------------------------
  // Historique (annuler / rétablir) et brouillon automatique : js/editorHistory.js. Fonctions relais
  // déclarées, car appelées dans tout ce fichier (commit : plus de 40 appels).
  const editHistory = EditorHistory.create({
    S, $, allLevelItems, slugify, toProjectJson, setSaveState, refreshPanel, draw, toast, LEVEL_ARRAYS,
    loadProject, syncLevelTabs, loadPlanImage
  });
  function scheduleAutoDraft() { return editHistory.scheduleAutoDraft(); }
  function persistAutoDraft() { return editHistory.persistAutoDraft(); }
  function clearServerDraft(slug) { return editHistory.clearServerDraft(slug); }
  function checkServerDraft(slug, savedUpdated) { return editHistory.checkServerDraft(slug, savedUpdated); }
  function snapshot() { return editHistory.snapshot(); }
  function commit() { return editHistory.commit(); }
  function restore(json) { return editHistory.restore(json); }
  function undo() { return editHistory.undo(); }
  function redo() { return editHistory.redo(); }
  // ---------------------------------------------------------------------------
  // CHARGEMENT
  // ---------------------------------------------------------------------------
  // Normalisation du project.json (formats anciens compris, rangement par niveau) : js/editorLoad.js.
  // Ici, seulement l'application à l'état de l'éditeur et à l'interface.
  function loadProject(data, { keepExtras = false } = {}) {
    const { project: p, levelData, extras } = EditorLoad.normalizeProject(data, {
      emptyProject, levelMeta, wallLen, polyBounds, LEVEL_ARRAYS, cabinetArchitect: cabinetProfile.architect
    });
    S.levelData = levelData;
    S.pendingPlanchesArchive = null; // des planches en attente ne suivent jamais un autre projet
    S.extras = extras;
    S.keepExtras = keepExtras && !!S.extras;
    S.p = p;
    S.activeLevel = 0;
    LEVEL_ARRAYS.forEach(key => { S.p[key] = S.levelData[0][key]; });
    S.undo = []; S.redo = []; S.sel = null; S.draft = null; S.dirty = false;
    setSaveState('');
    syncLevelTabs();
    S.planDataUrl = null;
    S.levelPlanDataUrls = {};
    if (p.config.planImages && !p.config.planImage && p.config.planImages['0']) {
      p.config.planImage = p.config.planImages['0'];
    }
    loadPlanImage(p.config.planImage && p.config.planImage.url);
    fitView();
    refreshPanel();
    draw();
  }

  // Chaque demande d'image reçoit un numéro : une image arrivée après l'ouverture d'un autre projet
  // (ou d'une autre image) est ignorée, au lieu de s'installer sous le mauvais plan.
  let planImageRequest = 0;
  function loadPlanImage(url) {
    const request = ++planImageRequest;
    S.planImg = null;
    if (!url) { draw(); return; }
    const img = new Image();
    img.onload = () => {
      if (request !== planImageRequest || !S.p.config.planImage) return;
      S.planImg = img;
      const pi = S.p.config.planImage;
      if (!pi.originPx) pi.originPx = [img.width / 2, img.height / 2];
      if (!pi.pxPerMeter) pi.pxPerMeter = 50;
      if (!S.p.walls.length) fitView();
      refreshPanel();
      draw();
    };
    img.onerror = () => { if (request === planImageRequest) toast('Image du plan introuvable : ' + url, true); };
    img.src = url.startsWith('data:') ? url : encodeURI(url);
  }

  function importPlanDataUrl(dataUrl, sourceLabel = 'Plan importé') {
    commit();
    S.planDataUrl = dataUrl;
    const prev = S.p.config.planImage || {};
    S.p.config.planImage = { url: dataUrl, pxPerMeter: prev.pxPerMeter || 50, originPx: null };
    if (S.p.config.planImages && typeof S.p.config.planImages === 'object') {
      S.p.config.planImages[String(S.activeLevel)] = S.p.config.planImage;
      S.levelPlanDataUrls = S.levelPlanDataUrls || {};
      S.levelPlanDataUrls[String(S.activeLevel)] = dataUrl;
    }
    loadPlanImage(dataUrl);
    setTool('calibrate');
    toast(`${sourceLabel} — calibrez maintenant l'échelle sur une cote connue`);
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error(`Lecture impossible : ${file?.name || 'fichier'}`));
      reader.readAsDataURL(file);
    });
  }

  async function readPdfAllPages(file, onStatus = () => {}) {
    if (typeof PlanBook !== 'undefined' && typeof PlanBook.readSheets === 'function') {
      return PlanBook.readSheets([file], onStatus);
    }
    if (!window.pdfjsLib) throw new Error('PDF.js local est introuvable (assets/vendor/pdf.min.js).');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/vendor/pdf.worker.min.js';
    const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    try {
      for (let n = 1; n <= pdf.numPages; n++) {
        onStatus(`Lecture de « ${file.name} » — page ${n}/${pdf.numPages}…`);
        const page = await pdf.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(4, 2600 / Math.max(base.width, base.height)) });
        const raster = document.createElement('canvas');
        raster.width = Math.round(viewport.width);
        raster.height = Math.round(viewport.height);
        const context = raster.getContext('2d', { alpha: false });
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, raster.width, raster.height);
        await page.render({ canvasContext: context, viewport, background: 'rgb(255,255,255)' }).promise;
        let text = '';
        try { text = (await page.getTextContent()).items.map(item => item.str).join(' '); } catch { /* page scannée */ }
        const data = raster.toDataURL('image/jpeg', 0.86);
        const guess = typeof SheetClassifier !== 'undefined'
          ? SheetClassifier.classify({ text, fileName: file.name })
          : { type: 'autre', level: null, label: file.name, discipline: 'annexe', confidence: 'none', reasons: [], scale: '' };
        const facadeArches = guess.type === 'facade' && typeof FacadeElements !== 'undefined' ? await FacadeElements.readFacadePage(page, window.pdfjsLib.OPS) : null;
        pages.push({
          ...(facadeArches ? { facadeArches } : {}),
          name: file.name, page: n, total: pdf.numPages, width: raster.width, height: raster.height,
          paperMm: { w: base.width * 25.4 / 72, h: base.height * 25.4 / 72 },
          data, thumb: data, text, guess, type: guess.type, level: guess.level, label: guess.label,
          include: true, replaceGenerated: true
        });
      }
    } finally {
      pdf.destroy();
    }
    return pages;
  }

  /**
   * Prépare l'affectation des pages d'un PDF multi-pages :
   * - chaque plan de distribution identifié avec un niveau (0 = RDC, 1 = Étage 1…) est affecté à ce niveau ;
   * - toute autre page (plan de masse, façade, coupe, structure, doublon…) est proposée en planche de référence ;
   * - aucune supposition silencieuse : les pages douteuses ou en conflit sont marquées needsVerification.
   */
  function planPdfImport(pages) {
    // Pour chaque niveau, on retient la page la plus sûre, pas la première venue : un dossier commence souvent
    // par une page de garde ou un sommaire qui montre les plans en miniature. Ordre : titre du cartouche lu,
    // puis indices concordants, puis échelle imprimée (planche CAO), puis quantité de texte vectoriel.
    const RANG = { title: 3, likely: 2, low: 1, none: 0 };
    const guesses = (pages || []).map((raw, idx) => raw.guess || (typeof SheetClassifier !== 'undefined'
      ? SheetClassifier.classify({ text: raw.text || '', fileName: raw.name || '' })
      : { type: raw.type || 'autre', level: raw.level ?? null, label: raw.label || `Page ${idx + 1}`, discipline: 'annexe', confidence: 'none', reasons: [], scale: '' }));
    const note = idx => {
      const g = guesses[idx];
      return [RANG[g.confidence] || 0, g.scale ? 1 : 0, Math.min(String(pages[idx].text || '').length, 5000)];
    };
    const meilleure = new Map();
    (pages || []).forEach((raw, idx) => {
      const g = guesses[idx];
      const type = raw.type || g.type, level = raw.level !== undefined ? raw.level : g.level;
      if (type !== 'distribution' || !Number.isInteger(level) || level < 0 || level > 1) return;
      const prev = meilleure.get(level);
      const a = note(idx), b = prev === undefined ? null : note(prev);
      if (!b || a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) meilleure.set(level, idx);
    });
    const claimedLevels = new Set();
    return (pages || []).map((raw, idx) => {
      const guess = guesses[idx];
      const type = raw.type || guess.type || 'autre';
      const level = raw.level !== undefined ? raw.level : guess.level;
      let action = 'reference';
      let targetLevel = null;
      let needsVerification = guess.confidence === 'low' || guess.confidence === 'none';
      let verifyReason = needsVerification ? 'Type ou niveau incertain — à vérifier' : '';

      if (type === 'distribution' && Number.isInteger(level) && level >= 0 && level <= 1) {
        if (meilleure.get(level) === idx && !claimedLevels.has(level)) {
          claimedLevels.add(level);
          action = 'level';
          targetLevel = level;
        } else {
          action = 'reference';
          needsVerification = true;
          verifyReason = `Autre plan du niveau ${level} : la page ${(pages[meilleure.get(level)] || {}).page || meilleure.get(level) + 1}, plus sûre, est retenue — à vérifier`;
        }
      } else if (type === 'distribution' && (level === null || level === undefined)) {
        action = 'reference';
        needsVerification = true;
        verifyReason = 'Niveau non détecté dans le cartouche — à choisir';
      }

      return {
        ...raw,
        page: raw.page || idx + 1,
        total: raw.total || (pages ? pages.length : 1),
        guess,
        type,
        level,
        label: raw.label || guess.label || `Page ${idx + 1}`,
        action,
        targetLevel,
        needsVerification,
        verifyReason
      };
    });
  }

  /**
   * Archive le PDF source et ses pages dans projects/<slug>/planches, par paquets : un dossier complet
   * (PDF de 30 Mo + 30 pages rendues) dépasse ce qu'une seule requête peut porter. Le premier paquet porte
   * le PDF, les suivants citent le même PDF (sourcePdf).
   * @returns {Promise<{ savedByPage: Map, savedPlanches: object[], failed: number, reason: string, notFound: boolean }>}
   */
  async function archivePlanches({ slug, pages, pdfPayload, name, fetchFn }) {
    const savedByPage = new Map();
    const savedPlanches = [];
    const paquets = [];
    let courant = [], poids = 0;
    for (const p of pages) {
      const taille = String(p.data || p.image || '').length;
      if (courant.length && (courant.length >= 10 || poids + taille > 14 * 1024 * 1024)) { paquets.push(courant); courant = []; poids = 0; }
      courant.push(p); poids += taille;
    }
    if (courant.length) paquets.push(courant);
    let sourcePdf = null, failed = 0, reason = '', notFound = false;
    for (const paquet of paquets) {
      if (failed || (savedPlanches.length && !sourcePdf)) { failed += paquet.length; continue; }
      try {
        const response = await fetchFn(`api/projects/${encodeURIComponent(slug)}/planches`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            ...(sourcePdf ? { sourcePdf } : { pdf: pdfPayload }),
            pages: paquet.map(p => ({
              page: p.page,
              total: p.total,
              image: p.data || p.image,
              width: p.width,
              height: p.height,
              paperMm: p.paperMm || null,
              text: p.text || '',
              ...(p.facadeArches ? { facadeArches: p.facadeArches } : {}),
              guess: p.guess,
              type: p.action === 'level' ? 'distribution' : p.type,
              level: p.action === 'level' ? p.targetLevel : p.level,
              scale: p.scale || p.guess?.scale || '',
              label: p.label,
              include: true,
              replaceGenerated: p.action === 'level'
            }))
          })
        });
        if (response && response.ok) {
          const payload = await response.json().catch(() => ({}));
          if (Array.isArray(payload.items)) {
            savedPlanches.push(...payload.items);
            payload.items.forEach((saved, idx) => {
              const srcPage = paquet[idx];
              if (srcPage) savedByPage.set(srcPage.page, saved);
            });
            sourcePdf = sourcePdf || payload.items[0]?.sourcePdf || null;
            if (!sourcePdf) reason = 'PDF source non retourné par le serveur';
          }
        } else if (response) {
          failed += paquet.length;
          notFound = response.status === 404;
          reason = notFound ? 'projet introuvable sur le serveur' : (await response.json().catch(() => ({}))).error || `erreur ${response.status}`;
        }
      } catch (err) {
        // Mode hors-ligne : l'affectation locale continue, mais l'architecte est prévenu.
        failed += paquet.length;
        reason = err?.message || 'serveur injoignable';
      }
    }
    return { savedByPage, savedPlanches, failed, reason, notFound };
  }

  /** Après le premier enregistrement d'un projet neuf : archive les planches importées avant. */
  async function flushPendingPlanches(slug, fetchFn = typeof fetch === 'function' ? fetch : null) {
    const pending = S.pendingPlanchesArchive;
    if (!pending || !slug || !fetchFn) return null;
    S.pendingPlanchesArchive = null;
    const res = await archivePlanches({ slug, pages: pending.pages, pdfPayload: pending.pdfPayload, name: pending.name, fetchFn });
    if (res.failed) {
      if (res.notFound) S.pendingPlanchesArchive = pending;
      toast(`${res.failed} planche${res.failed > 1 ? 's' : ''} non archivée${res.failed > 1 ? 's' : ''} : ${res.reason}.`, true);
    } else {
      toast(`${res.savedPlanches.length} planches du PDF archivées dans le projet.`);
    }
    return res;
  }

  /**
   * Applique la sélection issue de la galerie PDF multi-pages :
   * - affecte chaque plan de distribution à son niveau dans config.planImages (et config.planImage pour le niveau actif) ;
   * - enregistre les planches de référence (et le PDF source) via POST api/projects/:slug/planches (Lot 3).
   */
  async function applyPdfImportSelection(items, { file = null, pdfDataUrl = null, fetchFn = typeof fetch === 'function' ? fetch : null } = {}) {
    const selected = (items || []).filter(item => item && item.action !== 'ignore');
    const levelItems = selected.filter(item => item.action === 'level' && Number.isInteger(item.targetLevel) && item.targetLevel >= 0);
    const refItems = selected.filter(item => item.action === 'reference');
    const toVerify = selected.filter(item => item.needsVerification).map(item => ({ page: item.page, label: item.label, reason: item.verifyReason || 'À vérifier' }));

    let savedByPage = new Map();
    let savedPlanches = [];
    let archiveWarning = '';
    const slug = slugify(S.p?.meta?.slug || S.p?.meta?.name || '');
    const toArchive = selected; // Archive le PDF d'origine + toutes les pages retenues (niveaux + références)
    if (toArchive.length && fetchFn && slug) {
      const pdfPayload = pdfDataUrl || (file ? await fileToDataUrl(file).catch(() => null) : null);
      if (pdfPayload) {
        const name = file?.name || toArchive[0]?.name || 'dossier.pdf';
        const res = await archivePlanches({ slug, pages: toArchive, pdfPayload, name, fetchFn });
        savedByPage = res.savedByPage;
        savedPlanches = res.savedPlanches;
        if (res.notFound && !res.savedPlanches.length) {
          // Projet neuf, pas encore enregistré : les planches attendent le premier enregistrement.
          S.pendingPlanchesArchive = { pages: toArchive, pdfPayload, name };
          archiveWarning = `les ${toArchive.length} planches seront archivées au premier enregistrement du projet (Ctrl+S).`;
        } else if (res.failed) {
          archiveWarning = `${res.failed} planche${res.failed > 1 ? 's' : ''} non archivée${res.failed > 1 ? 's' : ''} dans le projet : ${res.reason}.`;
        }
      }
    }

    commit();
    S.p.config.planImages = S.p.config.planImages && typeof S.p.config.planImages === 'object'
      ? { ...S.p.config.planImages }
      : {};
    S.levelPlanDataUrls = S.levelPlanDataUrls || {};

    const levels = {};
    for (const item of levelItems) {
      const key = String(item.targetLevel);
      const saved = savedByPage.get(item.page);
      const prev = S.p.config.planImages[key] || {};
      const url = saved?.imageUrl || item.data || item.image;
      S.p.config.planImages[key] = {
        url,
        pxPerMeter: prev.pxPerMeter || 50,
        originPx: null,
        calibrated: false,
        sourcePage: item.page,
        sourceName: item.name || ''
      };
      if (!saved?.imageUrl && typeof url === 'string' && url.startsWith('data:')) {
        S.levelPlanDataUrls[key] = url;
      } else {
        delete S.levelPlanDataUrls[key];
      }
      levels[item.targetLevel] = S.p.config.planImages[key];
    }

    const assignedLevelKeys = Object.keys(levels).map(Number).sort((a, b) => a - b);
    if (assignedLevelKeys.length) {
      const targetActive = levels[S.activeLevel] ? S.activeLevel : assignedLevelKeys[0];
      if (targetActive !== S.activeLevel) {
        switchLevel(targetActive);
      } else {
        S.p.config.planImage = S.p.config.planImages[String(targetActive)];
        S.planDataUrl = S.levelPlanDataUrls[String(targetActive)] || null;
        loadPlanImage(S.p.config.planImage?.url);
      }
      setTool('calibrate');
    }

    const references = refItems.map(item => {
      const saved = savedByPage.get(item.page);
      return {
        page: item.page,
        type: item.type,
        level: item.level,
        label: item.label,
        id: saved?.id || null,
        imageUrl: saved?.imageUrl || null
      };
    });

    refreshPanel();
    draw();
    return { levels, references, savedPlanches, toVerify, archiveWarning };
  }

  function openPdfImportDialog(file, pages) {
    const dlg = $('dlg-pdf-import');
    const gallery = $('pdf-import-gallery');
    const summary = $('pdf-import-summary');
    const status = $('pdf-import-status');
    const applyBtn = $('pdf-import-apply');
    const plan = planPdfImport(pages);

    if (!dlg || !gallery) {
      // Repli si la fenêtre n'existe pas dans le DOM
      void applyPdfImportSelection(plan, { file });
      return;
    }

    const renderGallery = () => {
      const levelCount = plan.filter(p => p.action === 'level').length;
      const refCount = plan.filter(p => p.action === 'reference').length;
      const verifyCount = plan.filter(p => p.needsVerification && p.action !== 'ignore').length;
      summary.textContent = `${plan.length} page${plan.length > 1 ? 's' : ''} lue${plan.length > 1 ? 's' : ''} : ${levelCount} plan${levelCount > 1 ? 's' : ''} de niveau, ${refCount} planche${refCount > 1 ? 's' : ''} de référence${verifyCount ? ` (${verifyCount} à vérifier)` : ''}.`;
      gallery.replaceChildren(...plan.map(item => {
        const card = document.createElement('div');
        card.className = 'ed-pdf-card' + (item.action === 'ignore' ? ' is-ignored' : '');
        const img = document.createElement('img');
        img.src = item.thumb || item.data;
        img.alt = `Page ${item.page}`;
        const head = document.createElement('div');
        head.className = 'ed-pdf-card-head';
        const strong = document.createElement('strong');
        strong.textContent = `Page ${item.page}/${item.total}`;
        const meta = document.createElement('span');
        meta.className = 'ed-pdf-card-meta';
        meta.textContent = `${item.label}${item.guess?.scale ? ` · ${item.guess.scale}` : ''}`;
        head.append(strong, meta);
        card.append(img, head);

        if (item.needsVerification) {
          const warn = document.createElement('div');
          warn.className = 'ed-pdf-card-warn';
          warn.textContent = `À vérifier : ${item.verifyReason || 'classement incertain'}`;
          card.append(warn);
        }

        const roleLabel = document.createElement('label');
        roleLabel.textContent = 'Affectation';
        const roleSelect = document.createElement('select');
        [
          ['level', 'Plan de niveau'],
          ['reference', 'Planche de référence'],
          ['ignore', 'Ignorer']
        ].forEach(([val, txt]) => {
          const opt = document.createElement('option');
          opt.value = val; opt.textContent = txt;
          roleSelect.append(opt);
        });
        roleSelect.value = item.action;
        roleSelect.onchange = () => {
          item.action = roleSelect.value;
          if (item.action === 'level' && !Number.isInteger(item.targetLevel)) item.targetLevel = 0;
          if (item.action !== 'level') item.targetLevel = null;
          item.needsVerification = false;
          renderGallery();
        };
        roleLabel.append(roleSelect);
        card.append(roleLabel);

        if (item.action === 'level') {
          const lvlLabel = document.createElement('label');
          lvlLabel.textContent = 'Niveau';
          const lvlSelect = document.createElement('select');
          [['0', 'Rez-de-chaussée (0)'], ['1', 'Étage 1 (1)']].forEach(([val, txt]) => {
            const opt = document.createElement('option');
            opt.value = val; opt.textContent = txt;
            lvlSelect.append(opt);
          });
          lvlSelect.value = String(item.targetLevel ?? 0);
          lvlSelect.onchange = () => {
            item.targetLevel = Number(lvlSelect.value);
            item.level = item.targetLevel;
            renderGallery();
          };
          lvlLabel.append(lvlSelect);
          card.append(lvlLabel);

          if (typeof window !== 'undefined' && window.EditorAI && typeof window.EditorAI.openVectorDialog === 'function') {
            const vecBtn = document.createElement('button');
            vecBtn.type = 'button';
            vecBtn.className = 'ed-pdf-vec-btn';
            vecBtn.textContent = 'Extraire vectoriel (0 $)';
            vecBtn.onclick = () => {
              dlg.close();
              void window.EditorAI.openVectorDialog(item.page);
            };
            card.append(vecBtn);
          }
        }
        return card;
      }));
    };

    status.textContent = '';
    renderGallery();
    const close = () => dlg.close();
    const closeBtn = $('pdf-import-close');
    const cancelBtn = $('pdf-import-cancel');
    if (closeBtn) closeBtn.onclick = close;
    if (cancelBtn) cancelBtn.onclick = close;
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.onclick = async () => {
        applyBtn.disabled = true;
        status.textContent = 'Import des planches et enregistrement des références…';
        try {
          const result = await applyPdfImportSelection(plan, { file });
          const nLevels = Object.keys(result.levels).length;
          const nRefs = result.references.length;
          dlg.close();
          // Un archivage manqué est dit en clair, sans masquer l'import des niveaux qui, lui, a réussi.
          toast(`PDF importé : ${nLevels} niveau${nLevels > 1 ? 'x' : ''} affecté${nLevels > 1 ? 's' : ''}, ${nRefs} planche${nRefs > 1 ? 's' : ''} en référence.${result.archiveWarning ? ` Attention : ${result.archiveWarning}` : ''}`, !!result.archiveWarning);
        } catch (err) {
          status.textContent = `Import impossible : ${err.message}`;
          applyBtn.disabled = false;
        }
      };
    }
    if (typeof dlg.showModal === 'function') dlg.showModal();
  }

  async function importPlanFile(file) {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    if (isPdf) {
      try {
        toast('Lecture de toutes les pages du PDF…');
        try {
          S.lastPdfBuffer = await file.arrayBuffer();
          S.lastPdfName = file.name || 'plan.pdf';
        } catch { /* lecture buffer facultative */ }
        const pages = await readPdfAllPages(file, message => toast(message));
        if (!pages.length) throw new Error('Aucune page lisible dans ce PDF.');
        openPdfImportDialog(file, pages);
      } catch (error) {
        toast(`Import PDF impossible : ${error.message}`, true);
      }
      return;
    }
    if (!/^image\/(png|jpeg)$/i.test(file.type) && !/\.(png|jpe?g)$/i.test(file.name || '')) {
      toast('Format non pris en charge. Choisissez un PDF, JPG ou PNG.', true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => importPlanDataUrl(reader.result);
    reader.onerror = () => toast('Lecture du fichier image impossible.', true);
    reader.readAsDataURL(file);
  }

  // Vue : cadrer le projet (ou l'image)
  function fitView() {
    const rect = canvas.getBoundingClientRect();
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    const add = (x, z) => { xMin = Math.min(xMin, x); xMax = Math.max(xMax, x); zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); };
    S.p.walls.forEach(w => { add(w.from[0], w.from[1]); add(w.to[0], w.to[1]); });
    const pi = S.p.config.planImage;
    if (!isFinite(xMin) && S.planImg && pi) {
      const k = pi.pxPerMeter, o = pi.originPx || [S.planImg.width / 2, S.planImg.height / 2];
      add(-o[0] / k, -o[1] / k);
      add((S.planImg.width - o[0]) / k, (S.planImg.height - o[1]) / k);
    }
    if (!isFinite(xMin)) { xMin = zMin = -6; xMax = zMax = 6; }
    const pad = 1.5;
    const sc = Math.min(rect.width / (xMax - xMin + pad * 2), rect.height / (zMax - zMin + pad * 2));
    S.view.scale = Math.max(8, Math.min(200, sc));
    S.view.ox = rect.width / 2 - ((xMin + xMax) / 2) * S.view.scale;
    S.view.oy = rect.height / 2 - ((zMin + zMax) / 2) * S.view.scale;
  }

  // ---------------------------------------------------------------------------
  // DESSIN
  // ---------------------------------------------------------------------------
  // Dessin du plan, redimensionnement et cadrage : js/editorDraw.js. Fonctions relais déclarées,
  // car appelées dans tout ce fichier ; drawCameras (js/editorTour.js) est lue au moment de l'appel.
  const editorDraw = EditorDraw.create({
    S, canvas, ctx, $, FLOOR_COLORS, OPENINGS, customOverlays, allLevelItems, round, r2, wallLen, toScreen, toWorld, roomArea, roomLabelPoint, roomPath, nearestWall, snapPoint, syncStatusBar, select, form, syncQuickBar,
    drawCameras: (...args) => drawCameras(...args)
  });
  function resize() { return editorDraw.resize(); }
  function wallQuad(w, s, e) { return editorDraw.wallQuad(w, s, e); }
  function poly(pts) { return editorDraw.poly(pts); }
  function isSel(kind, obj) { return editorDraw.isSel(kind, obj); }
  function label(text, x, y, size, color, weight) { return editorDraw.label(text, x, y, size, color, weight); }
  function draw() { return editorDraw.draw(); }
  function drawWallDimensions() { return editorDraw.drawWallDimensions(); }
  function drawAlignmentGuides() { return editorDraw.drawAlignmentGuides(); }
  function syncEmptyState() { return editorDraw.syncEmptyState(); }
  function getFurniturePreviewAt(worldPt, opts) { return editorDraw.getFurniturePreviewAt(worldPt, opts); }
  function setReviewOverlay(overlay) { return editorDraw.setReviewOverlay(overlay); }
  function focusWorldPoint(x, z, targetScale, coveredRight) { return editorDraw.focusWorldPoint(x, z, targetScale, coveredRight); }
  function drawReviewOverlay() { return editorDraw.drawReviewOverlay(); }
  function drawDraft() { return editorDraw.drawDraft(); }
  function drawCalibrationLoupe(h) { return editorDraw.drawCalibrationLoupe(h); }

  // ---------------------------------------------------------------------------
  // SÉLECTION (test de clic)
  // ---------------------------------------------------------------------------
  // Élément sous le pointeur (priorités et géométrie) : js/editorSpatial.js.
  function hitTest(pt) { return EditorSpatial.hitTest(S.p, pt, 6 / S.view.scale); }

  function endpointAt(pt) { return EditorSpatial.endpointAt(S.p.walls, pt, 9 / S.view.scale); }

  // ---------------------------------------------------------------------------
  // ACTIONS DE CRÉATION
  // ---------------------------------------------------------------------------
  function addWall(a, b) {
    if (Math.hypot(b.x - a.x, b.z - a.z) < 0.05) return;
    commit();
    const ext = S.tool === 'wall-ext';
    S.p.walls.push({ from: [a.x, a.z], to: [b.x, b.z], thick: ext ? 0.25 : 0.15, type: ext ? 'ext' : 'int', level: S.activeLevel, openings: [] });
  }

  function addOpening(pt) {
    const nw = nearestWall(pt, 0.5);
    if (!nw) { toast('Cliquez sur un mur', true); return; }
    const def = Object.assign({}, OPENINGS[S.tool]);
    if (S.tool === 'door' && nw.w.type === 'ext' && !nw.w.openings.some(o => o.type === 'door') && !S.p.walls.some(w => w.openings.some(o => o.entry))) {
      def.w = 1.0; def.entry = true; // première porte extérieure = entrée principale
    }
    const L = wallLen(nw.w);
    if (L < def.w + 0.1) { toast('Mur trop court pour cette ouverture', true); return; }
    def.at = r2(Math.max(def.w / 2, Math.min(L - def.w / 2, round(nw.pr.at, 0.05))));
    def.level = S.activeLevel;
    commit();
    nw.w.openings.push(def);
    select({ kind: 'opening', obj: def, wall: nw.w });
  }

  function addRect(a, b) {
    if (S.tool === 'stairwell' && S.activeLevel === 0) { toast('Passez à un étage (Étage 1, 2…) pour dessiner la trémie', true); return; }
    const xMin = r2(Math.min(a.x, b.x)), xMax = r2(Math.max(a.x, b.x)), zMin = r2(Math.min(a.z, b.z)), zMax = r2(Math.max(a.z, b.z));
    if (xMax - xMin < 0.3 || zMax - zMin < 0.3) return;
    commit();
    if (S.tool === 'room') {
      const n = S.p.rooms.length + 1;
      let id = 'piece-' + n;
      while (allLevelItems('rooms').some(r => r.id === id)) id += 'b';
      const room = { id, name: 'PIÈCE ' + n, level: S.activeLevel, bounds: { xMin, xMax, zMin, zMax }, floorType: 'parquet', habitable: true, desc: '' };
      S.p.rooms.push(room);
      select({ kind: 'room', obj: room });
      setTimeout(() => { const el = document.querySelector('#ed-props input[data-key="name"]'); if (el) { el.focus(); el.select(); } }, 0);
    } else if (S.tool === 'stairwell') {
      const opening = { name: 'Trémie d’escalier', level: S.activeLevel, xMin, xMax, zMin, zMax };
      S.p.stairwells.push(opening);
      select({ kind: 'stairwell', obj: opening });
    } else if (S.tool === 'slab') {
      const c = { name: 'Auvent', type: 'slab', level: S.activeLevel, xMin, xMax, zMin, zMax, y: LevelHeights.wallHeight(S.p.config, S.activeLevel), thick: 0.18, color: '#f1eee8' };
      S.p.canopies.push(c);
      select({ kind: 'canopy', obj: c });
    } else {
      const c = { name: 'Pergola', type: 'pergola', level: S.activeLevel, xMin, xMax, zMin, zMax, y: LevelHeights.wallHeight(S.p.config, S.activeLevel), slat: 0.08, gap: 0.3, color: '#5a4a3a' };
      S.p.canopies.push(c);
      select({ kind: 'canopy', obj: c });
    }
  }

  function nextRoomId() {
    let n = S.p.rooms.length + 1, id = 'piece-' + n;
    while (allLevelItems('rooms').some(r => r.id === id)) id = 'piece-' + (++n);
    return { id, n };
  }

  function simplifyPoly(pts) { return EditorSpatial.simplifyPoly(pts); }

  function addPolyRoom(poly) {
    poly = simplifyPoly(poly.map(p => [r2(p[0]), r2(p[1])]));
    if (poly.length < 3 || polygonArea(poly) < 0.5) { toast('Pièce trop petite', true); return null; }
    commit();
    const { id, n } = nextRoomId();
    const b = polyBounds(poly);
    const isRect = poly.length === 4 && poly.every(p => (p[0] === b.xMin || p[0] === b.xMax) && (p[1] === b.zMin || p[1] === b.zMax));
    const room = { id, name: 'PIÈCE ' + n, level: S.activeLevel, bounds: b, floorType: 'parquet', habitable: true, desc: '' };
    if (!isRect) room.poly = poly;
    S.p.rooms.push(room);
    select({ kind: 'room', obj: room });
    setTimeout(() => { const el = document.querySelector('#ed-props input[data-key="name"]'); if (el) { el.focus(); el.select(); } }, 0);
    return room;
  }

  // Détection d'un espace fermé : js/editorSpatial.js.
  function detectRoomAt(pt) { return EditorSpatial.detectRoomAt(S.p.walls, pt); }

  // ---------------------------------------------------------------------------
  // CAMÉRAS DU PARCOURS (tourWaypoints)
  // ---------------------------------------------------------------------------
  // Caméras du parcours : js/editorTour.js (testé sous Node).
  const { isEye, generateCameras, planVersionNow, tourState, setGeneratedTour, ensureCameras, cameraHandles, drawCameras, cameraHit, addCamera } = EditorTour.create({
    S, ctx, toScreen, isSel, label, toProjectJson, commit, select, roomAt, r2,
    HouseAuto: typeof HouseAuto !== 'undefined' ? HouseAuto : undefined,
    normalizeHouseData: typeof normalizeHouseData !== 'undefined' ? normalizeHouseData : undefined
  });

  function roomAt(x, z) {
    const r = S.p.rooms.find(r => roomContains(r, x, z));
    return r ? r.id : undefined;
  }

  function addFurniture(pt, opts = {}) {
    const it = S.libItem;
    if (!it) return;
    commit();
    const rotY = Number.isFinite(opts.rotY) ? opts.rotY : (S.placeRotY || 0);
    const f = {
      name: it.name,
      level: S.activeLevel,
      x: r2(pt.x),
      z: r2(pt.z),
      w: it.w,
      d: it.d,
      h: it.h,
      elev: it.elev || 0,
      color: it.color,
      rotY,
      dims: 'local'
    };
    if (it.symbol) f.symbol = it.symbol;
    if (it.model) f.model = it.model;
    const room = roomAt(f.x, f.z);
    if (room) f.room = room;
    S.p.furniture.push(f);
    select({ kind: 'furniture', obj: f });
  }

  function rotateFurniture(f, direction = 1) {
    commit();
    const step = Math.PI / 12; // 15°
    f.rotY = ((f.rotY || 0) + direction * step) % (Math.PI * 2);
    if (f.rotY < 0) f.rotY += Math.PI * 2;
    f.dims = 'local';
    refreshPanel();
    draw();
  }

  function deleteSelection() {
    const s = S.sel;
    if (!s) return;
    commit();
    if (s.kind === 'opening') s.wall.openings.splice(s.wall.openings.indexOf(s.obj), 1);
    else if (s.kind === 'camera') S.p.tourWaypoints.splice(S.p.tourWaypoints.indexOf(s.obj), 1);
    else {
      const list = { wall: 'walls', room: 'rooms', column: 'columns', canopy: 'canopies', furniture: 'furniture', stairwell: 'stairwells' }[s.kind];
      S.p[list].splice(S.p[list].indexOf(s.obj), 1);
    }
    S.sel = null;
    refreshPanel();
    draw();
  }

  function finishCalibration(a, b) {
    const pi = S.p.config.planImage;
    if (!pi || !S.planImg) { toast('Importez d\'abord l\'image du plan', true); return; }
    const pxA = { x: a.x * pi.pxPerMeter + pi.originPx[0], y: a.z * pi.pxPerMeter + pi.originPx[1] };
    const pxB = { x: b.x * pi.pxPerMeter + pi.originPx[0], y: b.z * pi.pxPerMeter + pi.originPx[1] };
    const pxDist = Math.hypot(pxB.x - pxA.x, pxB.y - pxA.y);
    const ans = prompt('Longueur réelle de cette cote (en mètres) ?', '');
    const m = parseFloat((ans || '').replace(',', '.'));
    if (!(m > 0) || pxDist < 4) { toast('Calibrage annulé', true); return; }
    commit();
    // Le point A reste fixe à l'écran : on recalcule l'origine en conséquence
    const newK = pxDist / m;
    const aw = toWorld(S.draft.screenA.x, S.draft.screenA.y);
    pi.originPx = [pxA.x - aw.x * newK, pxA.y - aw.z * newK];
    pi.pxPerMeter = Math.round(newK * 100) / 100;
    pi.calibrated = true;
    pi.references = [{ p1: [pxA.x, pxA.y], p2: [pxB.x, pxB.y], meters: m }];
    delete pi.controlCheck;
    refreshPanel();
    toast(`Échelle : ${pi.pxPerMeter} px/m sur une cote. Contrôlez-la sur une 2ᵉ, de préférence perpendiculaire (barre d’état), ou tracez les murs (M).`);
    setTool('wall-ext');
  }

  function finishScaleControl(a, b, explicitMeters = null) {
    const pi = S.p.config.planImage;
    if (!pi || !pi.calibrated || !S.planImg) { toast('Calibrez d’abord le plan sur une 1ʳᵉ cote (K).', true); return null; }
    if (typeof PlanHomography === 'undefined') { toast('Module PlanHomography indisponible.', true); return null; }
    const p1 = [a.x * pi.pxPerMeter + pi.originPx[0], a.z * pi.pxPerMeter + pi.originPx[1]];
    const p2 = [b.x * pi.pxPerMeter + pi.originPx[0], b.z * pi.pxPerMeter + pi.originPx[1]];
    const raw = explicitMeters !== null ? String(explicitMeters) : prompt('Longueur réelle de la 2ᵉ cote de contrôle (en mètres) ?', '');
    const m = parseFloat((raw || '').replace(',', '.'));
    if (!(m > 0)) { toast('Contrôle annulé', true); return null; }
    const check = PlanHomography.evaluateControlDimension({ p1, p2, realMeters: m, pxPerMeter: pi.pxPerMeter, tolerance: 0.01 });
    commit();
    // 1ʳᵉ et 2ᵉ cotes : si elles concordent, l'échelle est recalculée sur les deux ; sinon elle ne bouge pas.
    const first = Array.isArray(pi.references) ? pi.references[0] : null;
    if (first) {
      const both = PlanHomography.combineDimensions([first, { p1, p2, meters: m }]);
      if (check.ok) {
        const k = Math.round(both.pxPerMeter * 100) / 100;
        pi.originPx = [0, 1].map(i => first.p1[i] - (first.p1[i] - pi.originPx[i]) / pi.pxPerMeter * k); // le 1ᵉʳ point coté ne bouge pas
        pi.pxPerMeter = k;
        pi.references = [first, { p1, p2, meters: m }];
        check.message += ' Échelle affinée sur les deux cotes.';
      } else {
        check.message += both.stretched
          ? ' Les deux cotes sont perpendiculaires : le plan est sans doute étiré ou photographié de biais, redressez-le (4 points).'
          : ' L’une des deux longueurs est sans doute mal saisie.';
      }
    }
    pi.controlCheck = check;
    refreshPanel();
    toast(check.message, check.alert);
    setTool('select');
    return check;
  }

  function finishRectification(worldPts) {
    const pi = S.p.config.planImage;
    if (!pi || !S.planImg || typeof PlanHomography === 'undefined') {
      toast('Importez un plan avant de redresser la perspective.', true);
      return null;
    }
    const srcQuad = worldPts.map(pt => [
      pt.x * pi.pxPerMeter + pi.originPx[0],
      pt.z * pi.pxPerMeter + pi.originPx[1]
    ]);
    try {
      const rect = PlanHomography.rectifyCanvas(S.planImg, srcQuad);
      commit();
      // Conserver l'image source intacte pour permettre la restauration à tout moment.
      const originalUrl = pi.originalUrl || pi.url;
      S.planDataUrl = rect.dataUrl;
      S.p.config.planImage = {
        url: rect.dataUrl,
        originalUrl,
        rectified: true,
        pxPerMeter: pi.pxPerMeter || 50,
        originPx: null,
        calibrated: false
      };
      if (S.p.config.planImages && typeof S.p.config.planImages === 'object') {
        S.p.config.planImages[String(S.activeLevel)] = S.p.config.planImage;
        S.levelPlanDataUrls = S.levelPlanDataUrls || {};
        S.levelPlanDataUrls[String(S.activeLevel)] = rect.dataUrl;
      }
      loadPlanImage(rect.dataUrl);
      setTool('calibrate');
      toast(`Plan redressé (${rect.width} × ${rect.height} px, original conservé) — calibrez maintenant l'échelle (K).`);
      return rect;
    } catch (err) {
      toast(`Redressement impossible : ${err.message}`, true);
      return null;
    }
  }

  function restoreOriginalPlanImage() {
    const pi = S.p.config.planImage;
    if (!pi || !pi.originalUrl) return false;
    commit();
    const orig = pi.originalUrl;
    S.planDataUrl = orig.startsWith('data:') ? orig : null;
    S.p.config.planImage = { url: orig, pxPerMeter: pi.pxPerMeter || 50, originPx: null, calibrated: false };
    if (S.p.config.planImages && typeof S.p.config.planImages === 'object') {
      S.p.config.planImages[String(S.activeLevel)] = S.p.config.planImage;
    }
    loadPlanImage(orig);
    refreshPanel();
    toast('Image du plan d’origine restaurée.');
    return true;
  }

  // ---------------------------------------------------------------------------
  // SOURIS & CLAVIER
  // ---------------------------------------------------------------------------
  // Gestionnaires souris, clavier et barre d'état : js/editorInput.js. Fonctions relais
  // déclarées, car appelées dans tout le fichier (syncStatusBar dans draw, syncLengthHud dans setTool).
  const editorInput = EditorInput.create({
    S, canvas, $, customClickHandlers,
    toWorld, snapPoint, wallLen, r2, round, projectOnWall,
    commit, undo, redo,
    endpointAt, hitTest, detectRoomAt,
    addWall, addOpening, addRect, addPolyRoom, addFurniture, rotateFurniture, deleteSelection,
    roomAt, ensureCameras, cameraHit, addCamera, isEye,
    finishCalibration, finishScaleControl, finishRectification,
    getFurniturePreviewAt, draw,
    select, setTool, refreshPanel, save, toast,
    Furniture2D: typeof Furniture2D !== 'undefined' ? Furniture2D : undefined
  });
  function evtPoint(e) { return editorInput.evtPoint(e); }
  function syncLengthHud() { return editorInput.syncLengthHud(); }
  function closePolyDraft() { return editorInput.closePolyDraft(); }
  function syncStatusBar() { return editorInput.syncStatusBar(); }

  // ---------------------------------------------------------------------------
  // OUTILS, ONGLETS & PANNEAU
  // ---------------------------------------------------------------------------
  // Diagnostic du projet (js/editorDiagnostic.js) puis les trois onglets du panneau droit :
  // Projet & Dossier (js/editorPanelProject.js), Inspecteur & Outils (js/editorPanelInspect.js)
  // et Catalogue mobilier (js/editorPanelLibrary.js). Les fonctions relais ci-dessous restent
  // déclarées (utilisables partout dans ce fichier) avec les mêmes noms et mêmes signatures.
  const { projectDiagnostic, levelName, diagnosticHtml, wireDiagnostic } = EditorDiagnostic.create({
    S, $, allLevelItems, toProjectJson, escapeHtml, commit, refreshPanel, draw, toast,
    HouseAuto: typeof HouseAuto !== 'undefined' ? HouseAuto : undefined
  });
  const panelProject = EditorPanelProject.create({
    S, $, escapeHtml, slugify, roomArea, allLevelItems, commit, refreshPanel, draw,
    fitView, centerProject, setTool, setPanelTab, select, switchLevel,
    restoreOriginalPlanImage, autoFurnishRooms, diagnosticHtml, wireDiagnostic, toast,
    getCabinetProfile: () => cabinetProfile,
    PdfIdentity: typeof PdfIdentity !== 'undefined' ? PdfIdentity : undefined,
    Habitability: typeof Habitability !== 'undefined' ? Habitability : undefined
  });
  const panelInspect = EditorPanelInspect.create({
    S, $, HINTS, FLOORS, wallLen, roomArea, polyBounds, r2, commit, draw, toast,
    syncLengthHud, deleteSelection, rotateFurniture, save,
    ensureCameras, tourState, planVersionNow, setGeneratedTour, isEye,
    form, projectPanel, projectSummaryPanel, syncDossierPane, syncProjectInfoDialog,
    updateStatusMetrics, autoFurnishRooms,
    HouseAuto: typeof HouseAuto !== 'undefined' ? HouseAuto : undefined,
    Furniture2D: typeof Furniture2D !== 'undefined' ? Furniture2D : undefined
  });
  const panelLibrary = EditorPanelLibrary.create({
    S, $, FURNITURE, commit, toProjectJson, refreshPanel, draw, setTool, toast,
    Furniture2D: typeof Furniture2D !== 'undefined' ? Furniture2D : undefined
  });
  function setPanelTab(tab) { return panelInspect.setPanelTab(tab); }
  function setTool(t) { return panelInspect.setTool(t); }
  function select(s) { return panelInspect.select(s); }
  function form(title, obj, fields, onChange, extraHtml = '', target = $('ed-props'), prependHtml = '') { return panelProject.form(title, obj, fields, onChange, extraHtml, target, prependHtml); }
  function pdfMissingInfo(metaOverride) { return panelProject.pdfMissingInfo(metaOverride); }
  function pdfMissingBannerHtml(metaOverride) { return panelProject.pdfMissingBannerHtml(metaOverride); }
  function updatePdfMissingBanners(metaOverride) { return panelProject.updatePdfMissingBanners(metaOverride); }
  function syncProjectInfoDialog() { return panelProject.syncProjectInfoDialog(); }
  function openProjectInfoDialog() { return panelProject.openProjectInfoDialog(); }
  function syncDossierPane() { return panelProject.syncDossierPane(); }
  function syncQuickBar() { return panelInspect.syncQuickBar(); }
  function snapSelectedFurnitureToWall(obj) { return panelInspect.snapSelectedFurnitureToWall(obj); }
  function autoFurnishRooms(roomId = null) { return panelLibrary.autoFurnishRooms(roomId); }
  function projectSummaryPanel() { return panelProject.projectSummaryPanel(); }
  function updateStatusMetrics() { return panelProject.updateStatusMetrics(); }
  function refreshPanel() { return panelInspect.refreshPanel(); }
  function camerasPanel() { return panelInspect.camerasPanel(); }
  function cameraPanel(wp) { return panelInspect.cameraPanel(wp); }
  function previewAt(i) { return panelInspect.previewAt(i); }
  function fitRoomToWalls(r) { return panelInspect.fitRoomToWalls(r); }
  function renderChecks(container = $('ed-props')) { return panelProject.renderChecks(container); }
  function projectPanel(target = $('ed-props'), options = {}) { return panelProject.projectPanel(target, options); }
  function buildLibrary() { return panelLibrary.buildLibrary(); }
  document.querySelectorAll('#ed-tools button').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));

  // Décale toute la géométrie pour centrer l'emprise sur (0,0) — l'image du plan suit
  function centerProject() {
    const p = S.p;
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    const walls = allLevelItems('walls'), rooms = allLevelItems('rooms');
    // Même translation pour tous les étages : leurs empreintes restent alignées.
    const add = (x, z) => { xMin = Math.min(xMin, x); xMax = Math.max(xMax, x); zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); };
    walls.forEach(w => { add(w.from[0], w.from[1]); add(w.to[0], w.to[1]); });
    rooms.forEach(r => { add(r.bounds.xMin, r.bounds.zMin); add(r.bounds.xMax, r.bounds.zMax); });
    if (!isFinite(xMin)) return { dx: 0, dz: 0 };
    const dx = -r2((xMin + xMax) / 2), dz = -r2((zMin + zMax) / 2);
    if (!dx && !dz) return { dx, dz };
    walls.forEach(w => { w.from = [r2(w.from[0] + dx), r2(w.from[1] + dz)]; w.to = [r2(w.to[0] + dx), r2(w.to[1] + dz)]; });
    rooms.forEach(r => {
      r.bounds = { xMin: r2(r.bounds.xMin + dx), xMax: r2(r.bounds.xMax + dx), zMin: r2(r.bounds.zMin + dz), zMax: r2(r.bounds.zMax + dz) };
      if (r.poly) r.poly = r.poly.map(q => [r2(q[0] + dx), r2(q[1] + dz)]);
    });
    allLevelItems('columns').forEach(c => { c.x = r2(c.x + dx); c.z = r2(c.z + dz); });
    (S.extras?.steps || []).forEach(s => ['from', 'to'].forEach(k => { s[k] = [r2(s[k][0] + dx), r2(s[k][1] + dz)]; }));
    ['canopies', 'stairwells'].forEach(key => allLevelItems(key).forEach(c => { c.xMin = r2(c.xMin + dx); c.xMax = r2(c.xMax + dx); c.zMin = r2(c.zMin + dz); c.zMax = r2(c.zMax + dz); }));
    allLevelItems('furniture').forEach(f => {
      const untouched = typeof Furniture2D !== 'undefined' && Furniture2D.isUntouchedAuto?.(f);
      f.x = r2(f.x + dx); f.z = r2(f.z + dz);
      if (untouched) f.auto = Furniture2D.autoSignature(f); // déplacé avec la maison, pas à la main
    });
    const { walkStart, walkBounds } = p.config;
    if (walkStart) { walkStart.x = r2(walkStart.x + dx); walkStart.z = r2(walkStart.z + dz); }
    if (walkBounds) { walkBounds.xMin = r2(walkBounds.xMin + dx); walkBounds.xMax = r2(walkBounds.xMax + dx); walkBounds.zMin = r2(walkBounds.zMin + dz); walkBounds.zMax = r2(walkBounds.zMax + dz); }
    if (p.site && typeof SiteVrd !== 'undefined' && typeof SiteVrd.shiftSite === 'function') {
      p.site = SiteVrd.shiftSite(p.site, dx, dz);
    }
    if (typeof FacadeElements !== 'undefined') FacadeElements.translate(p, dx, dz);
    // Le parcours suit la maison : sans ce décalage, les caméras enregistrées resteraient à côté des murs.
    (p.tourWaypoints || []).forEach(wp => {
      for (const key of ['pos', 'look']) if (Array.isArray(wp[key])) wp[key] = [r2(wp[key][0] + dx), wp[key][1], r2(wp[key][2] + dz)];
    });
    const pi = p.config.planImage;
    if (pi && pi.originPx) pi.originPx = [pi.originPx[0] - dx * pi.pxPerMeter, pi.originPx[1] - dz * pi.pxPerMeter];
    S.view.ox -= dx * S.view.scale;
    S.view.oy -= dz * S.view.scale;
    return { dx, dz };
  }

  // ---------------------------------------------------------------------------
  // EXPORT & ENREGISTREMENT
  // ---------------------------------------------------------------------------
  // Export du project.json : js/editorExport.js ; enregistrement, export du fichier et dialogue
  // « Ouvrir » : js/editorSave.js. Les fonctions relais ci-dessous sont déclarées (donc utilisables
  // partout dans ce fichier) et délèguent aux modules, créés à cet endroit.
  const projectExport = EditorExport.create({
    S, allLevelItems, levelMeta, polyBounds, r2,
    CostEstimate: typeof CostEstimate !== 'undefined' ? CostEstimate : undefined
  });
  function toProjectJson(updated) { return projectExport.toProjectJson(updated); }

  const projectSaving = EditorSave.create({
    S, $, allLevelItems, slugify, tourState, planVersionNow, centerProject, draw, toast, toProjectJson,
    clearServerDraft, loadProject,
    // confirmLose est déclarée plus bas : lue au moment de l'appel.
    confirmLose: () => confirmLose()
  });
  function setSaveState(message, error = false) { return projectSaving.setSaveState(message, error); }
  function downloadProject() { return projectSaving.downloadProject(); }
  async function save() {
    const slug = await projectSaving.save();
    if (slug && S.pendingPlanchesArchive) await flushPendingPlanches(slug);
    return slug;
  }
  function openDialog() { return projectSaving.openDialog(); }

  let toastTimer = null;
  function toast(msg, warn) {
    const t = $('ed-toast');
    t.textContent = msg;
    t.style.background = warn ? '#b45309' : '';
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), warn ? 7000 : 3200); // un avertissement doit avoir le temps d'être lu
  }

  // ---------------------------------------------------------------------------
  // BOUTONS DU HAUT
  // ---------------------------------------------------------------------------
  const confirmLose = async () => {
    if (!S.dirty) return true;
    if (window.ConfirmDialog) {
      return window.ConfirmDialog.ask({
        eyebrow: 'MODIFICATIONS NON ENREGISTRÉES',
        title: 'Quitter le plan en cours ?',
        message: 'Certaines modifications n’ont pas encore été enregistrées dans le dossier.',
        detail: 'Si vous continuez maintenant, les changements non enregistrés seront perdus.',
        confirmLabel: 'Continuer sans enregistrer',
        cancelLabel: 'Rester sur le plan',
        tone: 'danger'
      });
    }
    return false;
  };
  $('btn-new').onclick = async () => { if (await confirmLose()) { loadProject(emptyProject()); setTool('select'); toast('Nouveau projet : importez l\'image du plan'); } };
  $('btn-open').onclick = openDialog;
  document.querySelectorAll('.ed-level-tabs [data-level]').forEach(b => b.addEventListener('click', () => switchLevel(b.dataset.level)));
  $('btn-add-level')?.addEventListener('click', addNextLevel);
  $('btn-dup-level')?.addEventListener('click', duplicateActiveLevel);
  $('ed-ghost-toggle').addEventListener('change', draw);
  $('dlg-open-close').onclick = () => $('dlg-open').close();
  $('btn-import-villa').onclick = async () => {
    if (!(await confirmLose())) return;
    const villa = JSON.parse(JSON.stringify(window.HOUSE_DATA));
    villa.meta = { name: 'VILLA SERENA', slug: 'villa-serena', subtitle: 'Villa contemporaine de plain-pied — plan d’origine : Eng Dollar' };
    loadProject(villa, { keepExtras: true });
    toast('Villa Serena chargée depuis js/data.js');
  };
  $('file-plan').onchange = e => { if (e.target.files[0]) importPlanFile(e.target.files[0]); e.target.value = ''; };
  const editorStage = $('ed-stage');
  const dropOverlay = $('ed-drop-overlay');
  const isFileDrag = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  editorStage.addEventListener('dragenter', e => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dropOverlay.classList.remove('hidden');
  });
  editorStage.addEventListener('dragover', e => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    dropOverlay.classList.remove('hidden');
  });
  editorStage.addEventListener('dragleave', e => {
    if (!editorStage.contains(e.relatedTarget)) dropOverlay.classList.add('hidden');
  });
  editorStage.addEventListener('drop', e => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dropOverlay.classList.add('hidden');
    importPlanFile(e.dataTransfer.files[0]);
  });
  $('file-json').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || !(await confirmLose())) return;
    f.text().then(t => {
      const data = JSON.parse(t);
      if (!data || !Array.isArray(data.walls) || !Array.isArray(data.rooms)) throw new Error();
      loadProject(data, { keepExtras: true });
      $('dlg-open').close();
      toast('Projet importé');
    }).catch(() => { $('dlg-open-status').textContent = 'Ce fichier ne contient pas un projet valide.'; });
  };
  $('btn-undo').onclick = undo;
  $('btn-redo').onclick = redo;
  $('btn-save').onclick = save;
  $('btn-export-json').onclick = downloadProject;
  $('btn-preview').onclick = async () => {
    const win = window.open('about:blank', '_blank');
    const slug = await save();
    if (slug && win) win.location = `index.html?project=${slug}`;
    else if (win) win.close();
    else if (slug) location.assign(`index.html?project=${slug}`);
  };
  window.addEventListener('beforeunload', e => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------------------------------------------------------------------------
  // DÉMARRAGE
  // ---------------------------------------------------------------------------
  async function fetchCabinetProfile() {
    try {
      const response = await fetch('api/cabinet/profile', { cache: 'no-store' });
      if (!response.ok) return;
      cabinetProfile = await response.json();
      if (S.p && !S.p.meta.architect && cabinetProfile.architect) {
        S.p.meta.architect = cabinetProfile.architect;
        refreshPanel();
      }
    } catch { /* profil facultatif en mode hors ligne */ }
  }
  $('btn-cabinet').onclick = async () => {
    await fetchCabinetProfile();
    $('cabinet-name').value = cabinetProfile.name || '';
    $('cabinet-architect').value = cabinetProfile.architect || '';
    const preview = $('cabinet-logo-preview');
    preview.hidden = !cabinetProfile.logoUrl;
    if (cabinetProfile.logoUrl) preview.src = cabinetProfile.logoUrl;
    pendingCabinetLogo = undefined;
    $('cabinet-logo').value = '';
    $('cabinet-status').textContent = '';
    $('dlg-cabinet').showModal();
  };
  $('cabinet-logo').onchange = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== 'image/png' || file.size > 2 * 1024 * 1024) {
      $('cabinet-status').textContent = 'Choisissez un PNG transparent de moins de 2 Mo.';
      event.target.value = '';
      return;
    }
    pendingCabinetLogo = await new Promise(resolve => {
      const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => resolve(null); reader.readAsDataURL(file);
    });
    if (pendingCabinetLogo) { $('cabinet-logo-preview').src = pendingCabinetLogo; $('cabinet-logo-preview').hidden = false; }
  };
  $('cabinet-remove-logo').onclick = () => {
    pendingCabinetLogo = '';
    $('cabinet-logo-preview').hidden = true;
    $('cabinet-logo').value = '';
    $('cabinet-status').textContent = 'Le nom du cabinet sera utilisé à la place du logo.';
  };
  $('cabinet-close').onclick = () => $('dlg-cabinet').close();
  $('cabinet-save').onclick = async () => {
    const button = $('cabinet-save'); button.disabled = true;
    try {
      const body = { name: $('cabinet-name').value, architect: $('cabinet-architect').value };
      if (pendingCabinetLogo !== undefined) body.logo = pendingCabinetLogo;
      const response = await fetch('api/cabinet/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Profil non enregistré.');
      const previousArchitect = cabinetProfile.architect;
      cabinetProfile = result;
      if (!S.p.meta.architect || S.p.meta.architect === previousArchitect) {
        commit(); S.p.meta.architect = cabinetProfile.architect; refreshPanel();
      }
      $('cabinet-status').textContent = 'Profil Cabinet enregistré.';
    } catch (error) { $('cabinet-status').textContent = error.message; }
    finally { button.disabled = false; }
  };
  $('dlg-cabinet').addEventListener('close', () => { pendingCabinetLogo = undefined; });
  const btnProjectInfo = $('btn-project-info');
  if (btnProjectInfo) btnProjectInfo.onclick = openProjectInfoDialog;
  const btnProjectInfoClose = $('dlg-project-info-close');
  if (btnProjectInfoClose) btnProjectInfoClose.onclick = () => $('dlg-project-info')?.close();
  const btnDeliverables = $('btn-deliverables');
  const dlgDeliverables = $('dlg-deliverables');
  const btnDeliverablesClose = $('dlg-deliverables-close');
  if (btnDeliverablesClose && dlgDeliverables) btnDeliverablesClose.onclick = () => dlgDeliverables.close();
  if (btnDeliverables && dlgDeliverables) {
    btnDeliverables.onclick = () => {
      if (typeof DeliverableChecklist === 'undefined') return;
      const slug = S.p?.meta?.slug || slugify(S.p?.meta?.name || '');
      DeliverableChecklist.openDashboard({
        dialogEl: dlgDeliverables,
        bodyEl: $('dlg-deliverables-body'),
        statusEl: $('dlg-deliverables-status'),
        slug,
        project: toProjectJson(),
        cabinet: cabinetProfile,
        onExport: async docId => {
          const stEl = $('dlg-deliverables-status');
          if (docId === 'aps') { dlgDeliverables.close(); $('btn-aps')?.click(); return; }
          if (docId === 'catalog') { dlgDeliverables.close(); $('btn-export-premium')?.click(); return; }
          if (docId === 'book' && typeof PlanBook !== 'undefined' && typeof PlanBook.exportBook === 'function') {
            if (stEl) stEl.textContent = 'Assemblage du cahier de plans A3…';
            await PlanBook.exportBook({ data: toProjectJson(), studio: null, cabinet: cabinetProfile });
            if (stEl) stEl.textContent = 'Cahier de plans A3 exporté.';
            return;
          }
          if (docId === 'synthesis' && typeof PlanBook !== 'undefined' && typeof PlanBook.exportSynthesisBoard === 'function') {
            if (stEl) stEl.textContent = 'Export de la planche de synthèse A3…';
            await PlanBook.exportSynthesisBoard({ data: toProjectJson(), studio: null });
            if (stEl) stEl.textContent = 'Planche de synthèse A3 exportée.';
            return;
          }
          if (slug) location.assign(`index.html?project=${encodeURIComponent(slug)}`);
          else if (stEl) stEl.textContent = 'Enregistrez d’abord le projet pour lancer cet export depuis la visite 3D.';
        }
      });
    };
  }
  async function openProjectBySlug(rawSlug) {
    const slug = slugify(rawSlug || '');
    if (!slug) return false;
    try {
      const reply = await fetch(`projects/${encodeURIComponent(slug)}/project.json`, { cache: 'no-store' });
      if (!reply.ok) throw new Error('not-found');
      const data = await reply.json();
      data.meta = { ...data.meta, slug, slugLocked: true };
      loadProject(data, { keepExtras: true });
      try { localStorage.setItem('lastProject', slug); } catch { /* stockage facultatif */ }
      void checkServerDraft(slug, data.meta?.updated);
      toast('Projet ouvert : ' + (data.meta.name || slug));
      return true;
    } catch {
      if (slug === 'villa-serena' && window.HOUSE_DATA) {
        const villa = JSON.parse(JSON.stringify(window.HOUSE_DATA));
        villa.meta = { name: 'VILLA SERENA', slug: 'villa-serena', slugLocked: true, subtitle: 'Villa contemporaine de plain-pied — plan d’origine : Eng Dollar' };
        loadProject(villa, { keepExtras: true });
        toast('Villa Serena chargée');
        return true;
      }
      return false;
    }
  }

  function loadStarterTemplate(kind) {
    if (typeof Furniture2D === 'undefined' || typeof Furniture2D.getStarterTemplate !== 'function') return;
    if (!confirmLose()) return;
    const tpl = Furniture2D.getStarterTemplate(kind);
    loadProject(tpl, { keepExtras: false });
    setTool('select');
    if (window.EditorLive3D && typeof window.EditorLive3D.setMode === 'function') {
      window.EditorLive3D.setMode('split');
    }
    toast(`Modèle « ${tpl.meta.name} » chargé en vue 2D + 3D temps réel`);
  }

  // Branchement onglets panneau droit, barre CAO, démarrage rapide et bannière brouillon
  document.querySelectorAll('#ed-panel-tabs [data-panel-tab]').forEach(btn => {
    btn.addEventListener('click', () => setPanelTab(btn.dataset.panelTab));
  });
  document.querySelectorAll('#ed-cad-bar [data-view-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (window.EditorLive3D && typeof window.EditorLive3D.setMode === 'function') {
        window.EditorLive3D.setMode(btn.dataset.viewMode);
        refreshPanel();
      }
    });
  });
  const bindCadToggle = (id, key, labelText) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', () => {
      S[key] = !S[key];
      el.classList.toggle('active', S[key]);
      el.setAttribute('aria-pressed', String(S[key]));
      draw();
      toast(`${labelText} : ${S[key] ? 'activé' : 'masqué'}`);
    });
  };
  bindCadToggle('cad-toggle-dims', 'showDims', 'Cotes automatiques');
  bindCadToggle('cad-toggle-grid', 'showGrid', 'Grille métrique');
  bindCadToggle('cad-toggle-snap', 'snapEnabled', 'Aimantation CAO');

  const zoomBy = factor => {
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width / 2, cy = rect.height / 2;
    const before = toWorld(cx, cy);
    S.view.scale = Math.max(6, Math.min(400, S.view.scale * factor));
    S.view.ox = cx - before.x * S.view.scale;
    S.view.oy = cy - before.z * S.view.scale;
    $('ed-scale').textContent = `${Math.round(S.view.scale)} px/m`;
    draw();
  };
  $('cad-zoom-in')?.addEventListener('click', () => zoomBy(1.22));
  $('cad-zoom-out')?.addEventListener('click', () => zoomBy(1 / 1.22));
  $('cad-zoom-fit')?.addEventListener('click', () => { fitView(); draw(); });

  $('empty-start-import')?.addEventListener('click', () => $('file-plan')?.click());
  $('empty-start-wall')?.addEventListener('click', () => setTool('wall-ext'));
  $('empty-start-villa')?.addEventListener('click', () => $('btn-import-villa')?.click());
  document.querySelectorAll('[data-starter-template]').forEach(btn => {
    btn.addEventListener('click', () => loadStarterTemplate(btn.dataset.starterTemplate));
  });

  $('ed-draft-restore')?.addEventListener('click', () => {
    if (!S.pendingDraft?.project) return;
    const proj = S.pendingDraft.project;
    S.pendingDraft = null;
    if ($('ed-draft-banner')) $('ed-draft-banner').hidden = true;
    loadProject(proj, { keepExtras: true });
    S.dirty = true;
    setSaveState('Brouillon restauré — pensez à enregistrer');
    toast('Brouillon automatique restauré');
  });
  $('ed-draft-dismiss')?.addEventListener('click', () => {
    const slug = S.pendingDraft?.slug || S.p?.meta?.slug;
    if ($('ed-draft-banner')) $('ed-draft-banner').hidden = true;
    S.pendingDraft = null;
    if (slug) void clearServerDraft(slug);
  });

  void fetchCabinetProfile();
  buildLibrary();
  window.addEventListener('resize', resize);
  loadProject(emptyProject());
  setTool('select');
  resize();
  const initialSlug = typeof URLSearchParams === 'function' && typeof location !== 'undefined'
    ? (new URLSearchParams(location.search).get('project') || new URLSearchParams(location.search).get('p'))
    : null;
  if (initialSlug) {
    void openProjectBySlug(initialSlug).then(ok => {
      if (!ok) toast('Projet introuvable — ouvrez un dossier ou importez un plan', true);
    });
  } else {
    toast('Importez l\'image d\'un plan, ou démarrez depuis un modèle 2D + 3D');
  }
  window.__editor = S; // débogage
  // API interne pour les modules complémentaires (lecture IA, caméras, vue 3D temps réel…)
  const addOverlayRenderer = fn => { if (typeof fn === 'function') customOverlays.push(fn); };
  const addCanvasClickHandler = fn => { if (typeof fn === 'function') customClickHandlers.push(fn); };
  window.EditorAPI = { S, commit, refreshPanel, draw, toast, fitView, setTool, setPanelTab, select, switchLevel, addNextLevel, duplicateActiveLevel, loadProject, applyProjectToEditorWithUndo: (project, label) => editHistory.applyProjectToEditorWithUndo(project, label), openProjectBySlug, loadStarterTemplate, autoFurnishRooms, projectPanel, openProjectInfoDialog, planPdfImport, applyPdfImportSelection, flushPendingPlanches, finishRectification, finishScaleControl, restoreOriginalPlanImage, setReviewOverlay, focusWorldPoint, addOverlayRenderer, addCanvasClickHandler, toScreen, toWorld, nearestWall, FURNITURE, OPENINGS, wallLen, projectOnWall, slugify, r2, round, allLevelItems, toProjectJson, save };
})();
