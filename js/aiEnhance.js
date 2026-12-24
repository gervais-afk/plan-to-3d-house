/**
 * AI ENHANCE — Sublimation des rendus par IA (OpenRouter, via le serveur local)
 *
 * Part des captures 3D enregistrées par la visite (projects/<slug>/generated/renders/)
 * et les photoréalise avec le relais du serveur local :
 *   POST api/ai/images      → OpenRouter /api/v1/images (modèles autorisés dans serve.js)
 *   POST api/save-generated → image + entrée du manifeste du projet
 * C'est le même flux et le même prompt que la photoréalisation de la visite 3D (js/app.js).
 *
 * Les images obtenues (et celles déjà générées pour le projet) alimentent ensuite
 * le catalogue premium et l'APS.
 *
 * Chaque appel est facturé par OpenRouter : une confirmation avec l'estimation
 * est toujours demandée avant d'envoyer quoi que ce soit.
 */

const AIEnhance = (() => {
  'use strict';

  // Même prompt que la photoréalisation de la visite 3D (js/app.js) : géométrie strictement conservée.
  const PHOTOREAL_PROMPT = 'Create a photorealistic, magazine-quality architectural visualization of the attached image (Architectural Digest / Dwell editorial style): warm, inviting, lived-in, refined materials, layered natural light, rich but restrained styling, realistic shadows and reflections. Preserve the exact camera framing and architectural geometry: do not move, add, remove, resize, or redesign any walls, doors, windows, openings, ceiling lines, or main volumes; keep their positions and proportions strictly unchanged. Keep the room layout and the position and identity of all existing furniture. You may enrich interior styling with tasteful, correctly scaled decor that does not obstruct openings or alter architecture: elegant linen curtains at existing windows, a textured rug beneath the bed or seating, carefully arranged cushions and a soft throw on the bed, warm glowing bedside lamps, one contemporary artwork on a suitable blank wall, and a healthy green plant. Integrate these additions naturally and avoid clutter. For exterior views preserve the existing landscape and context. The result should feel warm, sophisticated, realistic, and inhabited—not sterile.';

  /** Modèles autorisés par serve.js (IMAGE_MODELS) ; le premier est utilisé par défaut. */
  const MODELS = {
    'google/gemini-3.1-flash-image': { label: 'Gemini 3.1 Flash Image', perImageUSD: 0.068 },
    'bytedance-seed/seedream-5-0-flash': { label: 'Seedream 5.0 Flash (brouillon)', perImageUSD: 0.018 }
  };
  const DEFAULT_MODEL = 'google/gemini-3.1-flash-image';
  const EXTERIOR = /facade|fa[cç]ade|aerien|a[ée]rien|porche|exterieur|ext[ée]rieur|jardin/i;
  const MAX_IMAGES = 3; // 1 vue extérieure + 2 vues intérieures : ce qu'utilise le catalogue

  let lastMedia = null;

  // =====================================================================
  // CHOIX DES IMAGES (pur, testable sous Node)
  // =====================================================================

  const baseName = file => String(file).split('/').pop().replace(/\.[a-z0-9]+$/i, '');
  const isExterior = name => EXTERIOR.test(name) && !/^soir-sejour/i.test(name);
  const isPlan = name => /^plan-/i.test(name);

  /**
   * Captures 3D à sublimer : celles qui n'ont pas encore d'image IA, la vue extérieure d'abord.
   * @param {{images: object[], renders: string[]}} media — réponse de api/gallery/media
   */
  function planSublimation(media, max = MAX_IMAGES) {
    const images = media?.images || [];
    const done = new Set(images.map(image => image.reference).filter(Boolean));
    const candidates = (media?.renders || [])
      .filter(file => /\.(?:jpe?g|png)$/i.test(file) && !isPlan(baseName(file)) && !done.has(file))
      .map(file => ({ file, name: baseName(file), exterior: isExterior(baseName(file)) }));
    // On complète seulement ce qui manque aux documents : 1 vue extérieure et 2 intérieures au total.
    const doneExterior = images.some(image => !image.room && isExterior(baseName(image.reference || image.file)));
    const doneInteriors = new Set(images.filter(image => image.room && !isPlan(baseName(image.reference || image.file)))
      .map(image => image.reference || image.file)).size;
    const exterior = doneExterior ? [] : candidates.filter(c => c.exterior).slice(0, 1);
    const interiors = candidates.filter(c => !c.exterior && !/^soir-/i.test(c.name)).slice(0, Math.max(0, max - 1 - doneInteriors));
    return [...exterior, ...interiors].slice(0, max).map(c => ({
      ...c,
      id: `photor-${c.name}`.slice(0, 76),
      label: prettyLabel(c.name)
    }));
  }

  /** « facade-sud » → « Façade sud » : noms de fichiers sans accents rendus lisibles. */
  const ACCENTS = { facade: 'façade', sejour: 'séjour', aerienne: 'aérienne', aerien: 'aérien', entree: 'entrée', veranda: 'véranda', etage: 'étage', exterieur: 'extérieur' };
  function prettyLabel(name) {
    const text = String(name).split(/[-_]+/).map(word => ACCENTS[word.toLowerCase()] || word).join(' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function gate() {
    if (typeof DeliverableGate !== 'undefined') return DeliverableGate;
    if (typeof module !== 'undefined' && typeof require === 'function') {
      try { return require('./deliverableGate.js'); } catch { return null; }
    }
    return null;
  }

  function isEligibleForDocument(image) {
    const G = gate();
    return G ? G.isEligible(image) : true;
  }

  /**
   * Images du projet pour les documents (brochures, APS) : une vue extérieure et jusqu'à deux intérieures.
   * Porte E : seuls les rendus validés « Catalogue » ET éligibles au garde-fou (fidèles v2 ou forçage tracé) passent.
   */
  function pickImages(media, interiorsWanted = 2) {
    const images = (media?.images || []).filter(image => image.catalog === true
      && /\.(?:jpe?g|png)$/i.test(image.file || '')
      && isEligibleForDocument(image));
    const nameOf = image => baseName(image.reference || image.file);
    const facade = images.find(image => image.cover) || images.find(image => !image.room && isExterior(nameOf(image)))
      || images.find(image => !image.room && !isPlan(nameOf(image)));
    // Une image par capture d'origine : la plus récente du manifeste (sublimation la plus récente).
    const byReference = new Map();
    for (const image of images) {
      if (image === facade || !image.room || isPlan(nameOf(image))) continue;
      byReference.set(image.reference || image.file, image);
    }
    const interiors = [...byReference.values()].slice(0, interiorsWanted);
    return { facade: facade || null, interiors };
  }

  function estimateUSD(count, model = DEFAULT_MODEL) {
    return Math.round(count * (MODELS[model]?.perImageUSD || MODELS[DEFAULT_MODEL].perImageUSD) * 1000) / 1000;
  }

  // =====================================================================
  // ACCÈS AU SERVEUR LOCAL
  // =====================================================================

  const api = (endpoint, slug) => `${endpoint}?project=${encodeURIComponent(slug)}`;

  async function readJson(response, what) {
    let body = null;
    try { body = await response.json(); } catch (_) { /* réponse non JSON */ }
    if (!response.ok || body?.error) {
      const detail = body?.error?.message || body?.error || `HTTP ${response.status}`;
      throw new Error(`${what} : ${detail}`);
    }
    return body;
  }

  async function loadMedia(slug, { fetch: fetchImpl = fetch } = {}) {
    lastMedia = await readJson(await fetchImpl(api('api/gallery/media', slug), { cache: 'no-store' }), 'Médias du projet');
    return lastMedia;
  }

  async function dataUrl(url, fetchImpl = fetch) {
    if (url.startsWith('data:image/')) return url;
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`Image inaccessible (HTTP ${response.status}) : ${url}`);
    const blob = await response.blob();
    if (typeof FileReader === 'undefined') { // Node (tests)
      const type = blob.type || (/\.png$/i.test(url) ? 'image/png' : 'image/jpeg');
      return `data:${type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`Lecture impossible : ${url}`));
      reader.readAsDataURL(blob);
    });
  }

  /** Lit les dimensions réelles (PNG, JPEG, WebP) depuis un tampon binaire, ou null si illisible. */
  function parseBinaryDimensions(bytes) {
    if (!bytes || bytes.length < 12) return null;
    const u16be = o => (bytes[o] << 8) | bytes[o + 1];
    const u16le = o => bytes[o] | (bytes[o + 1] << 8);
    const u32be = o => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
    // PNG : signature 89 50 4E 47 0D 0A 1A 0A + chunk IHDR (width @16, height @20)
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
      const width = u32be(16), height = u32be(20);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    // JPEG : marqueurs SOF0..SOF15 (hors DHT C4, JPG C8, DAC CC)
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2;
      while (offset + 4 <= bytes.length) {
        while (offset < bytes.length && bytes[offset] !== 0xff) offset++;
        while (offset < bytes.length && bytes[offset] === 0xff) offset++;
        if (offset >= bytes.length) break;
        const marker = bytes[offset++];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (marker === 0xd9 || marker === 0xda) break;
        if (offset + 2 > bytes.length) break;
        const length = u16be(offset);
        if (length < 2 || offset + length > bytes.length) break;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          if (offset + 7 <= bytes.length) {
            const height = u16be(offset + 3), width = u16be(offset + 5);
            return width > 0 && height > 0 ? { width, height } : null;
          }
          break;
        }
        offset += length;
      }
      return null;
    }
    // WebP : RIFF....WEBP (VP8X / VP8L / VP8 )
    if (bytes.length >= 30 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === 'VP8X' && bytes.length >= 30) {
        const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
        const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >>> 14) & 0x3fff) + 1;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const width = u16le(26) & 0x3fff;
        const height = u16le(28) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
    }
    return null;
  }

  function decodeBase64(b64) {
    if (typeof Buffer !== 'undefined') return Buffer.from(b64, 'base64');
    if (typeof atob === 'function') {
      const raw = atob(b64);
      const out = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
      return out;
    }
    return null;
  }

  function dimensionsFromDataUrl(source) {
    if (typeof source !== 'string') return null;
    const match = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(source);
    if (!match) return null;
    try {
      const bytes = decodeBase64(match[1].replace(/\s+/g, ''));
      return parseBinaryDimensions(bytes);
    } catch (_) {
      return null;
    }
  }

  function dimensions(source) {
    if (typeof source !== 'string' || !source) return Promise.resolve(null);
    const parsed = dimensionsFromDataUrl(source);
    if (parsed) return Promise.resolve(parsed);
    if (typeof Image === 'undefined') return Promise.resolve(null);
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0
        ? { width: img.naturalWidth, height: img.naturalHeight } : null);
      img.onerror = () => resolve(null);
      img.src = source;
    });
  }

  /** Les PNG générés pèsent plusieurs Mo : JPEG 85 % (max 2000 px) pour garder un PDF léger. */
  async function toJpeg(source) {
    if (typeof document === 'undefined' || !/^data:image\/png/i.test(source)) return source;
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image illisible'));
      el.src = source;
    });
    const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  const positiveInt = value => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };

  /** Charge les images choisies par pickImages en data URL, avec dimensions réelles et provenance véridique. */
  async function documentImages(slug, options = {}) {
    if (!slug) return { facade: null, interiors: [], extras: [] };
    const media = await loadMedia(slug, options);
    const wanted = Number.isFinite(options.interiorsWanted) ? options.interiorsWanted : 6;
    const picked = pickImages(media, wanted);
    const G = gate();
    const load = async image => {
      if (!image) return null;
      const data = await toJpeg(await dataUrl(image.file, options.fetch || fetch));
      const declaredW = positiveInt(image.width);
      const declaredH = positiveInt(image.height);
      const measured = (declaredW && declaredH) ? { width: declaredW, height: declaredH } : await dimensions(data);
      return {
        id: image.id || '',
        file: image.file || '',
        data,
        label: String(image.label || '').replace(/\s+[—-]\s+photor[ée]aliste$/i, ''),
        width: measured?.width ?? null,
        height: measured?.height ?? null,
        ai: G ? G.isAiRender(image) : Boolean(image.ai),
        generator: image.generator || '',
        notes: image.notes || '',
        source: typeof image.source === 'string' ? image.source : null,
        sourceKind: G ? G.imageSourceKind(image, options.project || null) : null
      };
    };
    const usedFiles = new Set([picked.facade?.file, ...picked.interiors.map(i => i.file)].filter(Boolean));
    const extraCandidates = (media?.images || [])
      .filter(image => image.catalog === true
        && /\.(?:jpe?g|png)$/i.test(image.file || '')
        && isEligibleForDocument(image)
        && !usedFiles.has(image.file)
        && !isPlan(baseName(image.reference || image.file)))
      .slice(0, 4);
    return {
      facade: await load(picked.facade),
      interiors: await Promise.all(picked.interiors.map(load)),
      extras: await Promise.all(extraCandidates.map(load))
    };
  }

  // =====================================================================
  // SUBLIMATION
  // =====================================================================

  const slugify = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  function roomInventoryFromProject(project, room, exterior) {
    if (!project || !Array.isArray(project.walls)) return null;
    const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : typeof require === 'function' ? require('./levelHeights.js') : null;
    const wallHeight = LH.wallHeight(project.config, exterior ? 0 : room?.level);
    if (exterior) {
      let windows = 0, bays = 0, doors = 0;
      for (const w of project.walls) {
        if (w.type !== 'ext') continue;
        for (const op of (w.openings || [])) {
          if (op.type === 'door') doors++;
          else if (op.type === 'bay' || Number(op.w) >= 2.0) bays++;
          else windows++;
        }
      }
      return { wallHeight, windows, bays, doors, columns: (project.columns || []).length, blankWalls: 0 };
    }
    if (!room?.bounds) return { wallHeight };
    const b = room.bounds, tol = 0.35;
    let windows = 0, bays = 0, doors = 0, blankWalls = 0;
    for (const w of project.walls) {
      if ((Number(w.level) || 0) !== (Number(room.level) || 0)) continue;
      const mx = (w.from[0] + w.to[0]) * 0.5, mz = (w.from[1] + w.to[1]) * 0.5;
      if (mx < b.xMin - tol || mx > b.xMax + tol || mz < b.zMin - tol || mz > b.zMax + tol) continue;
      const ops = Array.isArray(w.openings) ? w.openings : [];
      if (!ops.length) blankWalls++;
      for (const op of ops) {
        if (op.type === 'door') doors++;
        else if (op.type === 'bay' || Number(op.w) >= 2.0) bays++;
        else windows++;
      }
    }
    return { wallHeight, windows, bays, doors, blankWalls };
  }

  /**
   * Prompt d'une vue, piloté par le projet (js/aiPrompt.js, comme la visite 3D) : un prompt extérieur
   * n'ajoute ni mobilier ni décor intérieur (essai réel : un prompt unique avait posé un lit sur la pelouse).
   */
  function promptFor(item, project, extra = {}) {
    const AP = typeof AiPrompt !== 'undefined' ? AiPrompt
      : (typeof module !== 'undefined' && typeof require === 'function' ? require('./aiPrompt.js') : null);
    const room = item.exterior ? null
      : (typeof roomById === 'function' && roomById(project?.rooms || [], item.name))
        || (project?.rooms || []).find(r => r.id === item.name || slugify(r.name) === item.name) || null;
    if (!AP) return { prompt: PHOTOREAL_PROMPT, tags: null, room };
    const kind = extra.kind || (item.exterior ? 'exterior' : 'interior');
    const { prompt, tags } = AP.build({
      kind,
      room,
      styling: project?.config?.aiStyling === 'sober' ? 'sober' : 'showcase',
      city: project?.estimate?.city || 'douala',
      planVersion: project ? AP.planVersion(project) : null,
      styleBible: extra.styleBible || project?.styleBible || null,
      inventory: extra.inventory || roomInventoryFromProject(project, room, Boolean(item.exterior)),
      hasStructuralGuide: Boolean(extra.hasStructuralGuide),
      hasStyleAnchor: Boolean(extra.hasStyleAnchor),
      anchorIndex: extra.anchorIndex || null,
      retryHint: extra.retryHint || ''
    });
    return { prompt, tags, room };
  }

  function semanticRetryHint(semantic, styling) {
    if (!semantic || semantic.passed !== false) return '';
    const notes = [];
    const c = semantic.checks || {};
    if (c.noPeople === false) notes.push(styling === 'showcase'
      ? 'Fix every person: correct anatomy, true scale, never hiding a door, window, column or arch; otherwise remove that person.'
      : 'Remove ALL people, silhouettes, and mannequins completely.');
    if (c.openingsPreserved === false) notes.push('Strictly restore every door, window, and glazed bay from reference image 1 without walling over or adding new openings.');
    if (c.roofConform === false) notes.push('Keep the exact roof shape, overhang, and parapet height from reference image 1 with zero invented gables or sloping walls.');
    if (c.roomCoherent === false) notes.push('Use only restrained furniture appropriate for this room type; never place indoor furniture outdoors.');
    if (c.noSpuriousText === false) notes.push('Remove all text, labels, watermarks, or overlaid letters.');
    return notes.length ? `CRITICAL SEMANTIC CORRECTION: ${notes.join(' ')}` : '';
  }

  /**
   * Photoréalise les captures 3D du projet avec reproductibilité renforcée :
   * - Bible Matériaux & Lumière (`project.styleBible`) + ancre de style activée par défaut
   * - Graine déterministe (`seed`) + recette complète (`planVersion`, `sourceHash`, `promptHash`, `styleBibleVersion`)
   * - Boucle d'auto-correction géométrique fermée (max 2 essais) via FidelityCheck + contrôle sémantique VLM optionnel
   * @param {string} slug — projet enregistré (projects/<slug>)
   * @param {object} [options] — { project, model, fetch, confirm, onProgress, structuralGuides, projectedZones, useStyleAnchor, maxAttempts, semanticCheck, aspectRatio }
   * @returns {Promise<{created: object[], skipped: string}>}
   */
  async function sublimateWithAI(slug, options = {}) {
    if (!slug) throw new Error('Enregistrez le projet avant de sublimer ses rendus.');
    const fetchImpl = options.fetch || fetch;
    const ask = options.confirm || (message => window.confirm(message));
    const progress = options.onProgress || (() => {});
    const model = MODELS[options.model] ? options.model : DEFAULT_MODEL;
    const guides = options.structuralGuides || {};
    const projectedZonesMap = options.projectedZones || {};
    const useStyleAnchor = options.useStyleAnchor !== false; // Activé par défaut pour cohérence inter-vues
    const maxAttempts = Math.max(1, Math.min(2, Number(options.maxAttempts) || 2));
    const aspectRatio = typeof options.aspectRatio === 'string' ? options.aspectRatio : '16:9';
    const AP = typeof AiPrompt !== 'undefined' ? AiPrompt
      : (typeof module !== 'undefined' && typeof require === 'function' ? require('./aiPrompt.js') : null);
    const FC = typeof FidelityCheck !== 'undefined' ? FidelityCheck
      : (typeof module !== 'undefined' && typeof require === 'function' ? require('./fidelityCheck.js') : null);

    const status = await readJson(await fetchImpl('api/ai/status', { cache: 'no-store' }), 'Statut IA');
    if (!status.configured) throw new Error('Clé OpenRouter absente sur le serveur local (openrouter.key ou OPENROUTER_API_KEY).');

    const media = await loadMedia(slug, { fetch: fetchImpl });
    if (!(media.renders || []).length) {
      return { created: [], skipped: 'Aucune capture 3D pour ce projet : ouvrez la visite 3D et enregistrez des vues, puis relancez la sublimation.' };
    }
    const plan = planSublimation(media);
    if (!plan.length) return { created: [], skipped: 'Toutes les vues utiles sont déjà sublimées.' };

    const list = plan.map(p => `• ${p.label}`).join('\n');
    const cost = estimateUSD(plan.length, model);
    if (!ask(`Sublimer ${plan.length} vue(s) avec ${MODELS[model].label} ?\n\n${list}\n\nCoût estimé : environ ${cost.toLocaleString('fr-FR')} $ (facturé par OpenRouter). Continuer ?`)) {
      return { created: [], skipped: 'Sublimation annulée.' };
    }

    const styleBible = options.styleBible || options.project?.styleBible || null;
    const currentPlanVer = options.project && AP ? AP.planVersion(options.project) : null;
    const bibleVer = styleBible && AP?.styleBibleVersion ? AP.styleBibleVersion(styleBible) : null;

    // Précharge les ancres persistantes de la styleBible si déclarées dans project.json
    const batchAnchors = { interior: null, exterior: null };
    if (useStyleAnchor && styleBible?.anchors) {
      for (const k of ['exterior', 'interior']) {
        const anchorPath = styleBible.anchors[k];
        if (typeof anchorPath === 'string' && anchorPath) {
          try { batchAnchors[k] = await dataUrl(anchorPath, fetchImpl); } catch { /* ancre facultative */ }
        }
      }
    }

    const created = [];
    for (const [index, item] of plan.entries()) {
      progress(`Sublimation ${index + 1}/${plan.length} : ${item.label}…`);
      const source = await dataUrl(item.file, fetchImpl);
      const sourceHash = AP?.hashText ? AP.hashText(source.slice(0, 4096) + ':' + source.length) : null;
      const guideUrl = guides[item.name] || guides[item.id] || null;
      const zones = projectedZonesMap[item.name] || projectedZonesMap[item.id] || null;
      const kindKey = item.exterior ? 'exterior' : 'interior';
      const anchorUrl = useStyleAnchor ? batchAnchors[kindKey] : null;
      const refs = [{ type: 'image_url', image_url: { url: source } }];
      if (guideUrl) refs.push({ type: 'image_url', image_url: { url: guideUrl } });
      const anchorIndex = anchorUrl ? refs.length + 1 : null;
      if (anchorUrl) refs.push({ type: 'image_url', image_url: { url: anchorUrl } });

      const baseSeed = AP?.deterministicSeed
        ? AP.deterministicSeed(slug, item.id, currentPlanVer || '', styleBible?.seed ?? null)
        : null;

      let best = null;
      let retryHint = '';
      let attemptsUsed = 0;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attemptsUsed = attempt;
        if (attempt > 1) progress(`Auto-correction géométrique (${attempt}/${maxAttempts}) : ${item.label}…`);
        const attemptSeed = Number.isInteger(baseSeed) ? ((baseSeed + attempt - 1) % 2147483647) : null;
        const { prompt, tags, room } = promptFor(item, options.project, {
          styleBible,
          hasStructuralGuide: Boolean(guideUrl),
          hasStyleAnchor: Boolean(anchorUrl),
          anchorIndex,
          retryHint
        });
        const payload = { model, prompt, aspect_ratio: aspectRatio, input_references: refs };
        if (Number.isInteger(attemptSeed)) payload.seed = attemptSeed;

        const result = await readJson(await fetchImpl('api/ai/images', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }), `Génération « ${item.label} »`);
        const generated = result.data?.[0];
        const output = generated?.b64_json ? `data:${generated.media_type || 'image/png'};base64,${generated.b64_json}` : generated?.url;
        if (!output) throw new Error(`Le modèle n'a pas renvoyé d'image pour « ${item.label} ».`);
        const image = await dataUrl(output, fetchImpl);
        const size = await dimensions(image);

        // Contrôle géométrique local (injectable via options.fidelityCheck pour tests Node déterministes)
        let fidelity = null;
        if (typeof options.fidelityCheck === 'function') {
          fidelity = await options.fidelityCheck({ source, guideUrl, image, item, attempt, zones });
        } else if (FC && typeof Image !== 'undefined') {
          fidelity = guideUrl && typeof FC.compareStructural === 'function'
            ? await FC.compareStructural(guideUrl, image, { fallbackRefUrl: source, projectedZones: zones }).catch(() => null)
            : await FC.compareUrls(source, image).catch(() => null);
        }

        // Contrôle sémantique VLM 5 points (si activé explicitement ou par défaut lorsque le serveur le supporte)
        let semantic = null;
        if (options.semanticCheck === true) {
          try {
            const semRes = await fetchImpl('api/ai/semantic-check', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                project: slug,
                kind: kindKey,
                styling: tags?.styling || 'sober',
                roomLabel: room?.name || item.label,
                sourceImage: source,
                aiImage: image
              })
            });
            if (semRes.ok) {
              const semBody = await semRes.json();
              if (semBody && !semBody.skipped && typeof semBody.passed === 'boolean') semantic = semBody;
            }
          } catch { /* contrôle sémantique facultatif */ }
        }

        const geomScore = Number.isFinite(fidelity?.score) ? fidelity.score : 1;
        const semPenalty = semantic && semantic.passed === false ? 0.35 : 0;
        const rankScore = geomScore - semPenalty;
        const candidate = {
          image, size, prompt, tags, room, fidelity, semantic,
          seed: attemptSeed, rankScore,
          promptHash: AP?.hashText ? AP.hashText(prompt) : null
        };
        if (!best || candidate.rankScore > best.rankScore) best = candidate;

        const geomOk = !fidelity || fidelity.verdict === 'faithful';
        const semOk = !semantic || semantic.passed !== false;
        if (geomOk && semOk) break;

        const hints = [];
        if (!geomOk && FC?.retryGuidance) hints.push(FC.retryGuidance(fidelity));
        if (!semOk) hints.push(semanticRetryHint(semantic, tags?.styling));
        retryHint = hints.filter(Boolean).join(' ');
        if (!retryHint) break;
      }

      if (!batchAnchors[kindKey] && (!best.fidelity || best.fidelity.verdict === 'faithful') && (!best.semantic || best.semantic.passed !== false)) {
        batchAnchors[kindKey] = best.image;
      }

      const recipe = {
        planVersion: currentPlanVer,
        styleBibleVersion: bibleVer,
        sourceHash,
        promptHash: best.promptHash,
        seed: best.seed,
        attempts: attemptsUsed,
        aspectRatio,
        model,
        cameraId: item.name || item.id
      };

      const saved = await readJson(await fetchImpl(api('api/save-generated', slug), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: item.id, data: best.image,
          metadata: {
            reference: item.file,
            room: item.exterior ? null : (best.room?.id || item.name),
            label: `${item.label} — photoréaliste`,
            width: best.size?.width ?? null,
            height: best.size?.height ?? null,
            model, prompt: best.prompt, tags: best.tags,
            fidelity: best.fidelity,
            semanticCheck: best.semantic,
            recipe
          }
        })
      }), `Enregistrement « ${item.label} »`);
      created.push(saved.item);
    }
    await loadMedia(slug, { fetch: fetchImpl });
    return { created, skipped: '' };
  }

  /**
   * Audite la stabilité et la reproductibilité de l'ensemble des rendus IA d'un projet :
   * compare chaque rendu à `planVersion` et `styleBibleVersion`, vérifie Porte E et VLM 5 points.
   */
  function auditReproducibility(media, project) {
    const AP = typeof AiPrompt !== 'undefined' ? AiPrompt
      : (typeof module !== 'undefined' && typeof require === 'function' ? require('./aiPrompt.js') : null);
    const G = gate();
    const currentPlanVersion = project && AP ? AP.planVersion(project) : null;
    const currentBibleVersion = project?.styleBible && AP?.styleBibleVersion ? AP.styleBibleVersion(project.styleBible) : null;
    const items = (media?.images || []).filter(img => G ? G.isAiRender(img) : Boolean(img?.ai));
    const report = items.map(item => {
      const verdict = G ? G.evaluate(item, { currentPlanVersion }) : { eligible: true, status: 'faithful', reason: '' };
      const recordedPlan = item.recipe?.planVersion || item.tags?.planVersion || null;
      const recordedBible = item.recipe?.styleBibleVersion || item.tags?.styleBibleVersion || null;
      const stalePlan = Boolean(currentPlanVersion && recordedPlan && String(recordedPlan) !== String(currentPlanVersion));
      const staleBible = Boolean(currentBibleVersion && recordedBible && String(recordedBible) !== String(currentBibleVersion));
      return {
        id: item.id,
        label: item.label || item.id,
        file: item.file,
        reference: item.reference || null,
        eligible: verdict.eligible,
        status: verdict.status,
        reason: verdict.reason,
        fidelityScore: Number.isFinite(item.fidelity?.score) ? Math.round(item.fidelity.score * 100) : null,
        semanticPassed: item.semanticCheck ? Boolean(item.semanticCheck.passed) : null,
        semanticIssues: Array.isArray(item.semanticCheck?.issues) ? item.semanticCheck.issues : [],
        stalePlan,
        staleBible,
        hasRecipe: Boolean(item.recipe && (item.recipe.planVersion || item.recipe.seed)),
        seed: item.recipe?.seed ?? null,
        planVersion: recordedPlan
      };
    });
    const summary = {
      total: report.length,
      eligible: report.filter(r => r.eligible).length,
      stalePlan: report.filter(r => r.stalePlan).length,
      staleBible: report.filter(r => r.staleBible).length,
      semanticFailed: report.filter(r => r.semanticPassed === false).length,
      reproducible: report.filter(r => r.eligible && r.hasRecipe && !r.stalePlan).length,
      currentPlanVersion,
      currentBibleVersion
    };
    return { summary, items: report };
  }

  /** Vrai si le projet chargé en dernier a au moins une image validée « Catalogue » et éligible Porte E. */
  function isEnhanced() {
    return (lastMedia?.images || []).some(image => image.catalog === true && isEligibleForDocument(image));
  }

  return {
    sublimateWithAI, documentImages, dimensions, loadMedia, isEnhanced,
    planSublimation, pickImages, promptFor, estimateUSD, auditReproducibility,
    MODELS, DEFAULT_MODEL, PHOTOREAL_PROMPT
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AIEnhance;
}
