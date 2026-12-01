// Galerie : vues 3D, photoréalisations IA (manifeste, recettes, fidélité), panoramas.
const fs = require('fs');
const path = require('path');
const presentationStore = require('../presentationStore');
const DeliverableGate = require('../../js/deliverableGate');
const { projectSlug, ensureProjectMedia, isAiItem, isDeliverableEligible, ROOT, PROJECTS } = require('../context');
const { readBody, atomicFile, sendJson } = require('../http');

// Enregistrement des rendus HD dans le dossier du projet actif.
function saveRender(req, res, url) {
  let size = 0;
  const chunks = [];
  req.on('data', c => {
    size += c.length;
    if (size > 30 * 1024 * 1024) { res.writeHead(413); res.end(); req.destroy(); }
    else chunks.push(c);
  });
  req.on('end', () => {
    try {
      const { name, data } = JSON.parse(Buffer.concat(chunks).toString());
      const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(data || '');
      if (!/^[a-z0-9_-]+\.(jpg|png)$/i.test(name || '') || !m) throw new Error('requête invalide');
      const slug = projectSlug(url.searchParams.get('project'));
      const media = ensureProjectMedia(slug);
      fs.mkdirSync(media.renders, { recursive: true });
      fs.writeFileSync(path.join(media.renders, name), Buffer.from(m[2], 'base64'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, path: `${media.prefix}renders/${name}` }));
    } catch (e) {
      res.writeHead(400);
      res.end(String(e.message));
    }
  });
}

// Sélections de l’architecte sur une image publiée : catalogue des intérieurs et cahier de plans.
function galleryFlags(req, res, url, access = {}) {
  readBody(req, res, 4 * 1024, body => {
    const { id } = body || {};
    const flags = Object.fromEntries(['catalog', 'book', 'fidelityAccepted'].filter(key => typeof body?.[key] === 'boolean').map(key => [key, body[key]]));
    const hasOverride = body && Object.prototype.hasOwnProperty.call(body, 'fidelityOverride');
    let nextOverride;
    if (hasOverride) {
      if (body.fidelityOverride === null) nextOverride = null;
      else {
        const actor = String(access?.session?.label || access?.session?.role || 'architect');
        nextOverride = sanitizeFidelityOverride(body.fidelityOverride, actor);
        if (!nextOverride) {
          return sendJson(res, 422, { error: 'Le forçage de fidélité exige un motif et un verdict valides.' });
        }
      }
    }
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(id) || (!Object.keys(flags).length && !hasOverride)) {
      return sendJson(res, 422, { error: 'Indiquez une image et un choix catalogue ou cahier.' });
    }
    let media;
    try { media = ensureProjectMedia(projectSlug(url.searchParams.get('project'))); }
    catch (error) { return sendJson(res, 400, { error: error.message }); }
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(media.manifest, 'utf8')); }
    catch { return sendJson(res, 409, { error: 'Le manifeste du projet est illisible.' }); }
    if (!manifest || !Array.isArray(manifest.items)) return sendJson(res, 409, { error: 'Le manifeste du projet est invalide.' });
    let item = manifest.items.find(entry => entry && entry.type === 'image' && entry.id === id);
    if (!item) {
      // Les captures Three.js résident dans renders/ plutôt que images/ ; ne les inscris
      // qu’à la demande, après avoir confirmé que le fichier du projet existe.
      const renderStem = /^render-([a-z0-9_-]{1,70})$/i.exec(id);
      if (renderStem) {
        const name = ['jpg', 'png'].map(ext => `${renderStem[1]}.${ext}`).find(candidate =>
          candidate === path.basename(candidate) && fs.existsSync(path.join(media.renders, candidate)));
        if (name) {
          item = { id, type: 'image', file: `${media.prefix}renders/${name}`, label: renderStem[1].replace(/[-_]+/g, ' '), generator: 'Three.js', catalog: false, book: false };
          manifest.items.push(item);
        }
      }
    }
    if (!item) return sendJson(res, 404, { error: 'Image introuvable dans ce projet.' });
    const candidate = { ...item, ...flags };
    if (hasOverride) {
      if (nextOverride) { candidate.fidelityOverride = nextOverride; candidate.fidelityAccepted = true; }
      else { delete candidate.fidelityOverride; candidate.fidelityAccepted = false; }
    }
    if (DeliverableGate && (flags.catalog === true || flags.book === true)) {
      const verdict = DeliverableGate.evaluate(candidate);
      if (!verdict.eligible) {
        return sendJson(res, 422, { error: `Affectation refusée (Porte E) : ${verdict.reason}. Un forçage tracé avec motif est requis.` });
      }
    }
    Object.assign(item, flags);
    if (hasOverride) {
      if (nextOverride) { item.fidelityOverride = nextOverride; item.fidelityAccepted = true; }
      else { delete item.fidelityOverride; item.fidelityAccepted = false; }
    }
    atomicFile(media.manifest, JSON.stringify(manifest, null, 2));
    return sendJson(res, 200, {
      ok: true, id, catalog: item.catalog === true, book: item.book === true,
      ...(item.fidelityOverride ? { fidelityOverride: item.fidelityOverride } : {})
    });
  });
}

// Modèles de photoréalisation autorisés (identifiants vérifiés sur l'API publique OpenRouter, novembre 2026).
// Garder aligné avec IMAGE_MODELS dans js/app.js.
const IMAGE_MODELS = ['google/gemini-3.1-flash-image', 'microsoft/mai-image-2.7-flash', 'bytedance-seed/seedream-5-0-flash'];

// Enregistre une photoréalisation en ajoutant/remplaçant uniquement son entrée dans le manifeste.
// Étiquettes du prompt piloté par le projet (js/aiPrompt.js) : clés connues, valeurs courtes, rien d'autre.
const PROMPT_TAG_KEYS = ['kind', 'room', 'use', 'floor', 'facade', 'hour', 'sun', 'city', 'planVersion', 'styleBibleVersion', 'multiPass', 'styleAnchor'];
function promptTags(tags) {
  if (!tags || typeof tags !== 'object') return null;
  const clean = {};
  for (const key of PROMPT_TAG_KEYS) {
    const value = tags[key];
    if (typeof value === 'boolean') clean[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value;
    else if (typeof value === 'string' && value) clean[key] = value.slice(0, 40);
    else clean[key] = null;
  }
  return clean;
}

function sanitizeRecipe(value) {
  if (!value || typeof value !== 'object') return null;
  const short = (v, max = 48) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const seed = Number(value.seed);
  const attempts = Number(value.attempts);
  return {
    planVersion: short(value.planVersion, 24),
    styleBibleVersion: short(value.styleBibleVersion, 24),
    sourceHash: short(value.sourceHash, 24),
    promptHash: short(value.promptHash, 24),
    seed: Number.isInteger(seed) && seed >= 0 && seed <= 2147483647 ? seed : null,
    attempts: Number.isInteger(attempts) && attempts >= 1 && attempts <= 5 ? attempts : 1,
    aspectRatio: short(value.aspectRatio, 12) || '16:9',
    model: IMAGE_MODELS.includes(value.model) ? value.model : null,
    cameraId: short(value.cameraId, 60)
  };
}

function sanitizeSemanticCheck(value) {
  if (!value || typeof value !== 'object' || typeof value.passed !== 'boolean') return null;
  const rawChecks = value.checks && typeof value.checks === 'object' ? value.checks : {};
  const checks = {
    noPeople: rawChecks.noPeople !== false,
    openingsPreserved: rawChecks.openingsPreserved !== false,
    roofConform: rawChecks.roofConform !== false,
    roomCoherent: rawChecks.roomCoherent !== false,
    noSpuriousText: rawChecks.noSpuriousText !== false
  };
  const issues = Array.isArray(value.issues)
    ? value.issues.map(s => String(s || '').trim().slice(0, 160)).filter(Boolean).slice(0, 6)
    : [];
  const checkedAt = typeof value.checkedAt === 'string' && Number.isFinite(Date.parse(value.checkedAt))
    ? new Date(value.checkedAt).toISOString()
    : new Date().toISOString();
  return {
    passed: Boolean(value.passed),
    checks,
    issues,
    model: typeof value.model === 'string' ? value.model.slice(0, 80) : null,
    checkedAt
  };
}

// Contrôle géométrique calculé dans le navigateur (js/fidelityCheck.js) : nombres bornés, verdict connu.
function fidelityTile(tile) {
  if (!tile || typeof tile !== 'object') return null;
  const row = Number(tile.row), col = Number(tile.col), score = Number(tile.score);
  if (!Number.isInteger(row) || row < 0 || row > 2 || !Number.isInteger(col) || col < 0 || col > 2 || !Number.isFinite(score)) return null;
  return { row, col, score: Math.max(0, Math.min(1, Math.round(score * 1000) / 1000)) };
}

function fidelityResult(value) {
  if (!value || typeof value !== 'object' || !['faithful', 'review', 'unfaithful'].includes(value.verdict)) return null;
  const unit = n => Number.isFinite(Number(n)) ? Math.max(0, Math.min(1, Math.round(Number(n) * 1000) / 1000)) : 0;
  const offset = n => Number.isFinite(Number(n)) ? Math.max(-1, Math.min(1, Math.round(Number(n) * 1000) / 1000)) : 0;
  const worstTile = fidelityTile(value.worstTile);
  const addedTile = fidelityTile(value.addedTile);
  const result = {
    version: Number.isInteger(value.version) ? value.version : 0,
    verdict: value.verdict, score: unit(value.score), recall: unit(value.recall), chance: unit(value.chance),
    shift: { x: offset(value.shift?.x), y: offset(value.shift?.y) },
    aspect: Number.isFinite(Number(value.aspect)) ? Math.round(Number(value.aspect) * 1000) / 1000 : null
  };
  if (worstTile) result.worstTile = worstTile;
  if (addedTile) result.addedTile = addedTile;
  return result;
}

function sanitizeFidelityOverride(value, actor = 'architect') {
  if (DeliverableGate) return DeliverableGate.sanitizeOverride(value, { actor });
  if (!value || typeof value !== 'object') return null;
  const reason = String(value.reason || '').trim().slice(0, 300);
  if (!reason || !['faithful', 'review', 'unfaithful', 'missing'].includes(value.verdict)) return null;
  const fidelityVersion = Number.isInteger(value.fidelityVersion) && value.fidelityVersion >= 0 ? value.fidelityVersion : 0;
  const acceptedAt = typeof value.acceptedAt === 'string' && Number.isFinite(Date.parse(value.acceptedAt))
    ? new Date(value.acceptedAt).toISOString() : new Date().toISOString();
  const acceptedBy = String(value.acceptedBy || actor || 'architect').trim().slice(0, 80) || 'architect';
  return { acceptedAt, acceptedBy, reason, fidelityVersion, verdict: value.verdict };
}

function imageDimensionsFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG : signature 8 octets + IHDR (width @16, height @20)
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) {
    const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  // JPEG : marqueurs SOF0..SOF15 (hors C4, C8, CC)
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= buf.length) {
      while (offset < buf.length && buf[offset] !== 0xff) offset++;
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset++];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (marker === 0xd9 || marker === 0xda) break;
      if (offset + 2 > buf.length) break;
      const length = buf.readUInt16BE(offset);
      if (length < 2 || offset + length > buf.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (offset + 7 <= buf.length) {
          const height = buf.readUInt16BE(offset + 3), width = buf.readUInt16BE(offset + 5);
          return width > 0 && height > 0 ? { width, height } : null;
        }
        break;
      }
      offset += length;
    }
    return null;
  }
  // WebP : RIFF....WEBP (VP8X / VP8L / VP8 )
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === 'VP8L' && buf[20] === 0x2f) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >>> 14) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === 'VP8 ' && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }
  return null;
}

function saveGenerated(req, res, url) {
  readBody(req, res, 30 * 1024 * 1024, body => {
    try {
      const { id, data, metadata = {} } = body || {};
      if (!/^photor-[a-z0-9_-]{1,70}$/i.test(id || '')) throw new Error('identifiant invalide');
      const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data || '');
      if (!match) throw new Error('image invalide');
      const slug = projectSlug(url.searchParams.get('project'));
      const media = ensureProjectMedia(slug);
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const file = `${media.prefix}images/${id}.${ext}`;
      const imageBuffer = Buffer.from(match[2], 'base64');
      fs.mkdirSync(media.images, { recursive: true });
      fs.writeFileSync(path.join(media.images, `${id}.${ext}`), imageBuffer);
      const measuredSize = imageDimensionsFromBuffer(imageBuffer);
      const validDim = value => {
        const n = Number(value);
        return Number.isFinite(n) && n >= 1 && n <= 8192 ? Math.round(n) : null;
      };

      const manifestPath = media.manifest;
      let manifest = { version: 1, items: [] };
      if (fs.existsSync(manifestPath)) manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (!manifest || !Array.isArray(manifest.items)) throw new Error('manifeste invalide');
      const referencePrefix = `${media.prefix}renders/`;
      const reference = typeof metadata.reference === 'string' && metadata.reference.startsWith(referencePrefix)
        && /^[a-z0-9_-]+\.(?:jpg|png)$/i.test(metadata.reference.slice(referencePrefix.length)) ? metadata.reference : null;
      const recipe = sanitizeRecipe(metadata.recipe);
      const semanticCheck = sanitizeSemanticCheck(metadata.semanticCheck);
      const item = {
        id, type: 'image', file, reference,
        room: typeof metadata.room === 'string' ? metadata.room.slice(0, 80) : null,
        label: String(metadata.label || id).slice(0, 120),
        width: measuredSize?.width ?? validDim(metadata.width),
        height: measuredSize?.height ?? validDim(metadata.height),
        generator: IMAGE_MODELS.includes(metadata.model)
          ? `OpenRouter · ${metadata.model}` : 'OpenRouter · google/gemini-3.1-flash-image',
        prompt: String(metadata.prompt || '').slice(0, 6000),
        tags: promptTags(metadata.tags),
        fidelity: fidelityResult(metadata.fidelity),
        ...(recipe ? { recipe } : {}),
        ...(semanticCheck ? { semanticCheck } : {}),
        notes: 'Image issue du rendu Three.js ; géométrie à vérifier visuellement.',
        catalog: false,
        book: false
      };
      const index = manifest.items.findIndex(existing => existing.id === id);
      if (index >= 0) {
        const previous = manifest.items[index];
        // Régénération : tout ancien forçage expire ; on ne conserve la publication que si le nouveau rendu est fidèle.
        const eligible = isDeliverableEligible(item);
        item.catalog = eligible && typeof previous.catalog === 'boolean' ? previous.catalog : false;
        item.book = eligible && previous.book === true;
        manifest.items[index] = item;
      } else manifest.items.push(item);
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, item }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
}

// Galerie : ne renvoyer que les médias réellement présents dans le projet actif.
function galleryMedia(res, url, access = {}) {
  let media;
  try { media = ensureProjectMedia(projectSlug(url.searchParams.get('project'))); }
  catch (error) { return sendJson(res, 400, { error: error.message }); }
  const imagePrefix = `${media.prefix}images/`;
  const videoPrefix = `${media.prefix}videos/`;
  const renderPrefix = `${media.prefix}renders/`;
  const planchesPrefix = `projects/${projectSlug(url.searchParams.get('project'))}/planches/`;
  let manifestItems = [];
  try {
    const manifest = JSON.parse(fs.readFileSync(media.manifest, 'utf8'));
    if (Array.isArray(manifest.items)) manifestItems = manifest.items;
  } catch (e) { /* galerie vide si le manifeste est absent ou invalide */ }

  const images = manifestItems.filter(item => item && item.type === 'image' && item.status !== 'draft' && item.published !== false && typeof item.file === 'string')
    .filter(item => {
      const isImage = item.file.startsWith(imagePrefix), isRender = item.file.startsWith(renderPrefix);
      const name = item.file.slice(isImage ? imagePrefix.length : isRender ? renderPrefix.length : 0);
      const dir = isImage ? media.images : isRender ? media.renders : null;
      return !!dir && name === path.basename(name) && /^[a-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(name)
        && fs.existsSync(path.join(dir, name)) && fs.statSync(path.join(dir, name)).isFile();
    }).map(item => {
      const imageName = item.file.startsWith(imagePrefix) ? item.file.slice(imagePrefix.length) : null;
      const preview = imageName && path.parse(imageName).name + '-apercu.webp';
      return {
        id: String(item.id || ''), type: 'image', file: item.file,
        preview: preview && fs.statSync(path.join(media.images, preview), { throwIfNoEntry: false })?.isFile() ? imagePrefix + preview : null,
        reference: typeof item.reference === 'string' && [renderPrefix, imagePrefix, planchesPrefix].some(prefix => item.reference.startsWith(prefix)
          && /^[a-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(item.reference.slice(prefix.length))) ? item.reference : null,
        ai: isAiItem(item),
        source: typeof item.source === 'string' ? item.source : null,
        sourceKind: DeliverableGate ? DeliverableGate.imageSourceKind(item) : null,
        fidelity: fidelityResult(item.fidelity),
        fidelityOverride: sanitizeFidelityOverride(item.fidelityOverride) || null,
        fidelityAccepted: item.fidelityAccepted === true,
        room: item.room || null, label: item.label || item.id || 'Image générée', cover: item.cover === true,
        // Les anciennes images publiées restent visibles si le choix catalogue n’existait pas encore.
        catalog: item.catalog === true || item.catalog === undefined, book: item.book === true,
        ...(access.session?.role && access.session.role !== 'architect' ? {} : { generator: item.generator || '', prompt: item.prompt || '', notes: item.notes || '' }),
        width: item.width || null, height: item.height || null
      };
    });

  const videos = manifestItems.filter(item => item && item.type === 'video' && item.status !== 'draft' && item.published !== false && typeof item.file === 'string')
    .filter(item => item.file.startsWith(videoPrefix) && path.basename(item.file) === item.file.slice(videoPrefix.length) &&
      /\.(?:mp4|webm)$/i.test(item.file) && fs.existsSync(path.join(media.videos, path.basename(item.file))))
    .map(item => {
    const file = item.file;
    const entry = { name: path.basename(file) };
    const posterName = typeof item.poster === 'string' && item.poster.startsWith(imagePrefix) ? item.poster.slice(imagePrefix.length) : '';
    const poster = posterName && posterName === path.basename(posterName) && fs.existsSync(path.join(media.images, posterName))
      ? imagePrefix + posterName : null;
    const ext = path.extname(entry.name).slice(1).toLowerCase();
    return { id: String(item.id || path.parse(entry.name).name), type: 'video', file, poster, format: ext,
      duration: Number(item.duration) || null, label: item.label || path.parse(entry.name).name,
      ...(access.session?.role && access.session.role !== 'architect' ? {} : { generator: String(item.generator || ''), sourceLabel: String(item.sourceLabel || ''), movement: item.movement || '' }) };
  });

  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  let renders = [];
  if (!access.session?.role || access.session.role === 'architect') {
    try { renders = fs.readdirSync(media.renders, { withFileTypes: true }).filter(entry => entry.isFile() && /^[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(entry.name)).map(entry => renderPrefix + entry.name); } catch { /* pas encore de dossier rendu */ }
  }
  let presentation = { slots: [null, null, null], focal: { x: 50, y: 50 }, orphanedSlots: 0 };
  try { presentation = presentationStore.get(PROJECTS, projectSlug(url.searchParams.get('project'))); } catch { /* réglages absents : comportement historique */ }
  res.end(JSON.stringify({ images, videos, renders, presentation }));
}

// --- Projets de l'éditeur de plan : projects/<slug>/project.json (+ plan.jpg|png) ---

// --- PANORAMAS 360° ÉQUIRECTANGULAIRES PAR PIÈCE ---
function listPanoramas(res, url) {
  try {
    const slug = projectSlug(url.searchParams.get('project'));
    const media = ensureProjectMedia(slug);
    const dir = path.join(media.generated, 'panoramas');
    const indexFile = path.join(dir, 'panoramas.json');
    let items = [];
    if (fs.existsSync(indexFile)) {
      const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      if (Array.isArray(parsed)) items = parsed.filter(it => it && typeof it.file === 'string' && fs.existsSync(path.join(ROOT, it.file)));
    }
    return sendJson(res, 200, { project: slug, items });
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }
}

function savePanorama(req, res, url) {
  readBody(req, res, 16 * 1024 * 1024, body => {
    try {
      const slug = projectSlug(url.searchParams.get('project') || body?.project);
      const media = ensureProjectMedia(slug);
      const rawId = String(body?.id || `pano-${Date.now()}`).trim().replace(/[^a-z0-9_-]/gi, '-').slice(0, 72);
      const label = String(body?.label || 'Panorama 360°').trim().slice(0, 120);
      const roomId = String(body?.roomId || '').trim().slice(0, 60);
      const source = String(body?.source || '3d') === 'ai' ? 'ai' : '3d';
      const match = /^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/i.exec(String(body?.dataUrl || ''));
      if (!rawId || !match) return sendJson(res, 400, { error: 'Image équirectangulaire 360° invalide (JPEG/PNG requis).' });
      const ext = match[1].toLowerCase() === 'png' ? 'png' : 'jpg';
      const dir = path.join(media.generated, 'panoramas');
      fs.mkdirSync(dir, { recursive: true });
      const filename = `${rawId}.${ext}`;
      const absTarget = path.resolve(dir, filename);
      if (!absTarget.startsWith(path.resolve(dir) + path.sep)) return sendJson(res, 400, { error: 'Nom de panorama invalide.' });
      const buf = Buffer.from(match[2], 'base64');
      atomicFile(absTarget, buf);
      const relFile = `${media.prefix}panoramas/${filename}`;

      const indexFile = path.join(dir, 'panoramas.json');
      let items = [];
      if (fs.existsSync(indexFile)) {
        try { items = JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch { items = []; }
        if (!Array.isArray(items)) items = [];
      }
      const entry = { id: rawId, label, roomId, source, file: relFile, createdAt: new Date().toISOString(), size: buf.length };
      const idx = items.findIndex(it => it && it.id === rawId);
      if (idx >= 0) items[idx] = entry;
      else items.unshift(entry);
      atomicFile(indexFile, JSON.stringify(items, null, 2));
      return sendJson(res, 200, { ok: true, item: entry });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  });
}

module.exports = { saveRender, galleryFlags, IMAGE_MODELS, PROMPT_TAG_KEYS, promptTags, sanitizeRecipe, sanitizeSemanticCheck, fidelityTile, fidelityResult, sanitizeFidelityOverride, imageDimensionsFromBuffer, saveGenerated, galleryMedia, listPanoramas, savePanorama };
