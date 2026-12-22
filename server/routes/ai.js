// Relais IA (OpenRouter) : statut, chat, images, contrôle sémantique, bible de style, CCTP, insertion, voix off, meublage.
const fs = require('fs');
const path = require('path');
const geminiClient = require('../geminiClient');
const FurnitureGeometry = require('../furnitureGeometry');
const AiPrompt = require('../../js/aiPrompt');
const BioclimaticAudit = require('../../js/bioclimaticAudit');
const { projectSlug, ensureProjectMedia, resolveProjectAsset, openRouterKey, ROOT, PROJECTS, portal } = require('../context');
const { readBody, atomicFile, sendJson } = require('../http');
const { IMAGE_MODELS, sanitizeSemanticCheck } = require('./gallery');
const { requireArchitectDesignEngine } = require('./design');

// --- MEUBLAGE AUTOMATIQUE INTELLIGENT (RÈGLES ARCHITECTURALES + CONSEIL GEMINI OPTIONNEL) ---
function computeSmartRoomFurniture(room, allWalls, existingFurniture = []) {
  const b = FurnitureGeometry.roomBounds(room);
  if (!b) return [];
  const w = b.xMax - b.xMin, d = b.zMax - b.zMin;
  if (![w, d].every(Number.isFinite) || w < 1.3 || d < 1.3 || FurnitureGeometry.roomArea(room) <= 0) return [];
  const cx = (b.xMin + b.xMax) / 2;
  const cz = (b.zMin + b.zMax) / 2;
  const lvl = Math.max(0, Number(room.level) || 0);
  const name = String(room.name || '').toLowerCase();
  const r2 = v => Math.round(v * 100) / 100;
  const mk = (spec, x, z, rotY = 0) => ({
    ...spec,
    level: lvl,
    room: room.id,
    x: r2(x),
    z: r2(z),
    elev: Number.isFinite(Number(spec.elev)) ? Number(spec.elev) : 0,
    rotY: Math.round(rotY * 10000) / 10000,
    dims: 'local'
  });

  // Repère les ouvertures réelles (y compris at: 0) pour l'orientation initiale du mobilier.
  const doors = [];
  for (const wall of Array.isArray(allWalls) ? allWalls : []) {
    if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to) || Math.max(0, Number(wall.level) || 0) !== lvl) continue;
    const ax = Number(wall.from[0]), az = Number(wall.from[1]), bx = Number(wall.to[0]), bz = Number(wall.to[1]);
    if (![ax, az, bx, bz].every(Number.isFinite)) continue;
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    if (length < 0.3) continue;
    for (const opening of Array.isArray(wall.openings) ? wall.openings : (wall.opening ? [wall.opening] : [])) {
      if (!['door', 'open'].includes(opening?.type)) continue;
      if (opening.level !== undefined && Math.max(0, Number(opening.level) || 0) !== lvl) continue;
      const at = opening.at !== undefined && opening.at !== null && Number.isFinite(Number(opening.at))
        ? Number(opening.at)
        : Number.isFinite(Number(opening.pos)) ? Number(opening.pos) * (Number(opening.pos) <= 1 ? length : 1) : length / 2;
      const t = Math.max(0, Math.min(length, at)) / length;
      const x = ax + dx * t, z = az + dz * t;
      if (x >= b.xMin - 1.5 && x <= b.xMax + 1.5 && z >= b.zMin - 1.5 && z <= b.zMax + 1.5) doors.push({ x, z });
    }
  }
  const nearDoor = (x, z, pad = 0.95) => doors.some(door => Math.hypot(door.x - x, door.z - z) < pad);

  const items = [];
  if (/chambre|suite|bedroom|parent/.test(name)) {
    const isBig = w >= 3.2 && d >= 3.2;
    const bedW = isBig ? 1.85 : (w >= 2.5 ? 1.65 : 0.95);
    const bedSpec = { name: bedW >= 1.8 ? 'Lit king 180' : (bedW >= 1.5 ? 'Lit double 160' : 'Lit simple 90'), symbol: bedW < 1.2 ? 'bedSingle' : 'bed', model: 'bed', w: bedW, d: 2.05, h: 0.52, color: '#dcd6cd' };
    // Préfère adosser la tête de lit au mur nord (-Z), sinon sud (+Z) si porte au nord
    const northBlocked = nearDoor(cx, b.zMin + 0.3, 1.1);
    const rotY = northBlocked ? Math.PI : 0;
    const bedZ = northBlocked ? b.zMax - 1.22 : b.zMin + 1.22;
    items.push(mk(bedSpec, cx, bedZ, rotY));
    if (w >= bedW + 1.1) {
      const ns = { name: 'Chevet', symbol: 'nightstand', model: 'nightstand', w: 0.45, d: 0.42, h: 0.52, color: '#8d6d4d' };
      const nsZ = northBlocked ? b.zMax - 0.38 : b.zMin + 0.38;
      items.push(mk(ns, cx - bedW / 2 - 0.32, nsZ, rotY));
      items.push(mk(ns, cx + bedW / 2 + 0.32, nsZ, rotY));
    }
    if (w >= 3.0 && d >= 3.0) {
      const wardX = !nearDoor(b.xMin + 0.45, cz, 1.0) ? b.xMin + 0.45 : b.xMax - 0.45;
      const wardRot = wardX < cx ? Math.PI / 2 : -Math.PI / 2;
      if (!nearDoor(wardX, cz, 0.95)) {
        items.push(mk({ name: 'Armoire / Dressing', symbol: 'wardrobe', model: 'wardrobe', w: Math.min(1.8, d - 1.1), d: 0.6, h: 2.2, color: '#ece7df' }, wardX, cz, wardRot));
      }
    }
  } else if (/séjour|sejour|salon|living/.test(name)) {
    const wide = w >= d;
    if (w >= 4.2 && d >= 3.6) {
      items.push(mk({ name: 'Canapé d’angle', symbol: 'sofaCorner', model: 'sofaCorner', w: 2.55, d: 1.75, h: 0.82, color: '#6b6560' }, cx - (wide ? 0.5 : 0), b.zMin + 1.15, 0));
    } else {
      items.push(mk({ name: 'Canapé 3 places', symbol: 'sofa', model: 'sofa', w: Math.min(2.1, w - 0.8), d: 0.92, h: 0.82, color: '#78716a' }, cx, b.zMin + 0.75, 0));
    }
    items.push(mk({ name: 'Tapis', symbol: 'rug', model: 'rug', w: Math.min(2.4, w * 0.55), d: Math.min(1.6, d * 0.42), h: 0.02, color: '#e4dac9' }, cx, cz, 0));
    items.push(mk({ name: 'Table basse', symbol: 'coffeeTable', model: 'coffeeTable', w: 1.2, d: 0.65, h: 0.4, color: '#9c7d5a' }, cx, cz, 0));
    if (!nearDoor(cx, b.zMax - 0.4, 1.0)) {
      items.push(mk({ name: 'Meuble TV', symbol: 'tvUnit', model: 'tvUnit', w: Math.min(1.85, w - 1.0), d: 0.46, h: 0.52, color: '#35383c' }, cx, b.zMax - 0.42, Math.PI));
    }
    items.push(mk({ name: 'Plante haute', symbol: 'plantTall', model: 'plantTall', w: 0.55, d: 0.55, h: 1.35, color: '#4c6b39' }, b.xMax - 0.48, b.zMin + 0.48, 0));
  } else if (/manger|repas|dining/.test(name)) {
    items.push(mk({ name: 'Table à manger 6p', symbol: 'diningTable', model: 'diningTable', w: Math.min(1.8, w - 1.2), d: 0.95, h: 0.76, color: '#8c6b4a' }, cx, cz, 0));
    [-0.55, 0, 0.55].forEach(dx => {
      items.push(mk({ name: 'Chaise', symbol: 'chair', model: 'chair', w: 0.46, d: 0.48, h: 0.88, color: '#3b3d40' }, cx + dx, cz - 0.72, 0));
      items.push(mk({ name: 'Chaise', symbol: 'chair', model: 'chair', w: 0.46, d: 0.48, h: 0.88, color: '#3b3d40' }, cx + dx, cz + 0.72, Math.PI));
    });
  } else if (/cuisine|kitchen/.test(name)) {
    const cw = Math.max(1.4, Math.min(2.8, w - 1.1));
    items.push(mk({ name: 'Plan de travail', symbol: 'kitchenCounter', model: 'kitchenCounter', w: cw, d: 0.62, h: 0.9, color: '#45494e' }, b.xMin + cw / 2 + 0.22, b.zMin + 0.48, 0));
    items.push(mk({ name: 'Évier inox', symbol: 'sink', model: 'sink', w: 0.85, d: 0.5, h: 0.04, elev: 0.9, color: '#b4b9be' }, b.xMin + cw * 0.35 + 0.22, b.zMin + 0.48, 0));
    items.push(mk({ name: 'Plaque cuisson', symbol: 'cooktop', model: 'cooktop', w: 0.65, d: 0.52, h: 0.05, elev: 0.9, color: '#1f2226' }, b.xMin + cw * 0.78 + 0.22, b.zMin + 0.48, 0));
    items.push(mk({ name: 'Réfrigérateur', symbol: 'fridge', model: 'fridge', w: 0.7, d: 0.68, h: 1.9, color: '#d6d9dc' }, b.xMax - 0.52, b.zMin + 0.52, 0));
    if (w >= 3.4 && d >= 3.2) {
      items.push(mk({ name: 'Îlot central', symbol: 'kitchenIsland', model: 'kitchenIsland', w: Math.min(2.0, w - 1.8), d: 0.9, h: 0.9, color: '#51565c' }, cx, cz + 0.25, 0));
    }
  } else if (/sdb|bain|douche|eau|bath/.test(name)) {
    items.push(mk({ name: 'Douche italienne', symbol: 'shower', model: 'shower', w: Math.min(1.15, w * 0.48), d: 0.9, h: 2.1, color: '#e6ecef' }, b.xMin + 0.68, b.zMin + 0.6, 0));
    items.push(mk({ name: 'Meuble vasque', symbol: 'vanity', model: 'vanity', w: Math.min(0.95, w * 0.45), d: 0.48, h: 0.85, color: '#f3f1ec' }, b.xMax - 0.62, b.zMin + 0.42, 0));
    if (!nearDoor(b.xMax - 0.45, cz + 0.4, 0.8)) {
      items.push(mk({ name: 'Cuvette WC', symbol: 'toilet', model: 'toilet', w: 0.4, d: 0.66, h: 0.78, color: '#f6f6f4' }, b.xMax - 0.45, cz + 0.45, -Math.PI / 2));
    }
  } else if (/\bwc\b|toilet/.test(name)) {
    items.push(mk({ name: 'Cuvette WC', symbol: 'toilet', model: 'toilet', w: 0.4, d: 0.66, h: 0.78, color: '#f6f6f4' }, cx, b.zMin + 0.48, 0));
  } else if (/bureau|office|travail/.test(name)) {
    items.push(mk({ name: 'Bureau', symbol: 'desk', model: 'desk', w: Math.min(1.4, w - 0.7), d: 0.68, h: 0.75, color: '#8f6f4f' }, cx, b.zMin + 0.56, 0));
    items.push(mk({ name: 'Chaise', symbol: 'chair', model: 'chair', w: 0.46, d: 0.48, h: 0.88, color: '#3b3d40' }, cx, b.zMin + 1.25, Math.PI));
    items.push(mk({ name: 'Bibliothèque', symbol: 'shelf', model: 'shelf', w: Math.min(1.2, d - 0.8), d: 0.38, h: 1.95, color: '#7c654d' }, b.xMin + 0.35, cz, Math.PI / 2));
  } else if (/terrasse|veranda|véranda|patio/.test(name)) {
    items.push(mk({ name: 'Salon terrasse', symbol: 'terraceSet', model: 'diningTable', w: Math.min(1.5, w - 0.8), d: 0.9, h: 0.74, color: '#9c7c58' }, cx, cz, 0));
    items.push(mk({ name: 'Plante haute', symbol: 'plantTall', model: 'plantTall', w: 0.55, d: 0.55, h: 1.35, color: '#4c6b39' }, b.xMin + 0.45, b.zMin + 0.45, 0));
  } else if (/garage|parking/.test(name) && w >= 2.6 && d >= 4.8) {
    items.push(mk({ name: 'Voiture (garage)', symbol: 'car', model: 'car', w: 1.85, d: 4.4, h: 1.48, color: '#5f6b74' }, cx, cz, 0));
  }

  return FurnitureGeometry.placeItems(room, items, allWalls, existingFurniture);
}

function existingFurnitureForRoom(project, room, targetRoomId = null) {
  const level = Math.max(0, Number(room?.level) || 0);
  const furniture = Array.isArray(project?.furniture) ? project.furniture : [];
  return furniture.filter(item => {
    if (Math.max(0, Number(item?.level) || 0) !== level) return false;
    // Le client remplacera explicitement les éléments étiquetés pour cette pièce ; les objets
    // non étiquetés, eux, restent en place et doivent encore bloquer les empreintes.
    if (targetRoomId) return item?.room !== targetRoomId;
    if (item?.room) return item.room === room?.id;
    return Number.isFinite(Number(item?.x)) && Number.isFinite(Number(item?.z))
      && FurnitureGeometry.roomContainsPoint(room, Number(item.x), Number(item.z));
  });
}

function aiAutoFurnish(req, res) {
  if (portal.enabled && portal.roleForProject(req) !== 'architect') {
    return sendJson(res, 403, { error: 'Accès réservé à l’architecte.' });
  }
  readBody(req, res, 4 * 1024 * 1024, async body => {
    try {
      let project = body?.project;
      if (typeof project === 'string') {
        const slug = projectSlug(project);
        const pPath = path.join(PROJECTS, slug, 'project.json');
        if (!fs.existsSync(pPath)) return sendJson(res, 404, { error: 'Projet introuvable.' });
        project = JSON.parse(fs.readFileSync(pPath, 'utf8'));
      }
      if (!project || !Array.isArray(project.rooms)) {
        return sendJson(res, 422, { error: 'Fournissez un projet contenant des pièces.' });
      }
      const targetRoomId = typeof body?.roomId === 'string' && body.roomId ? body.roomId : null;
      const targetLevel = Number.isInteger(body?.level) ? body.level : null;
      const rooms = project.rooms.filter(r => {
        if (targetRoomId) return r.id === targetRoomId;
        if (targetLevel !== null) return (Number(r.level) || 0) === targetLevel;
        return true;
      });
      const furniture = [];
      for (const room of rooms) {
        const existing = existingFurnitureForRoom(project, room, targetRoomId);
        furniture.push(...computeSmartRoomFurniture(room, project.walls || [], existing));
      }

      let note = `${furniture.length} élément${furniture.length > 1 ? 's' : ''} placé${furniture.length > 1 ? 's' : ''} après contrôle des empreintes, des débattements et des passages de portes.`;
      let source = 'local';
      if (body?.useAi && furniture.length && geminiClient && geminiClient.isConfigured(ROOT)) {
        try {
          const summary = rooms.map(r => `${r.name} (${FurnitureGeometry.roomArea(r).toFixed(1)} m²)`).join(', ');
          const out = await geminiClient.generateText({
            prompt: `En 2 phrases concises d'architecte d'intérieur, commente et conseille l'aménagement pour : ${summary}. Mentionne la fluidité de circulation et la lumière naturelle.`,
            systemInstruction: 'Tu es un architecte d’intérieur pragmatique. Réponse courte en français (2 phrases max, sans markdown).',
            maxOutputTokens: 200
          });
          if (out?.text) {
            note = out.text.trim();
            source = `Gemini (${out.model})`;
          }
        } catch { /* fallback local note */ }
      }
      return sendJson(res, 200, { ok: true, source, furniture, count: furniture.length, note });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Erreur lors du meublage automatique.' });
    }
  });
}

function aiStatus(res) {
  const openRouter = Boolean(openRouterKey());
  const gemini = Boolean(geminiClient && geminiClient.isConfigured(ROOT));
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ configured: openRouter || gemini, openRouter, gemini }));
}

// --- AUDIT BIOCLIMATIQUE, NOTICE ARCHITECTURALE & CCTP (Gemini 4 Hydrogen + physique locale) ---
function aiBioclimaticCctp(req, res) {
  readBody(req, res, 2 * 1024 * 1024, async body => {
    try {
      const slug = projectSlug(body?.project);
      const projectPath = path.join(PROJECTS, slug, 'project.json');
      if (!fs.existsSync(projectPath)) return sendJson(res, 404, { error: 'Projet introuvable.' });
      const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
      const audit = BioclimaticAudit
        ? BioclimaticAudit.analyze(project, { city: body?.city, northAngle: Number.isFinite(Number(body?.northAngle)) ? Number(body.northAngle) : undefined })
        : null;
      if (!audit) return sendJson(res, 500, { error: 'Module BioclimaticAudit indisponible.' });

      if (body?.localOnly) {
        return sendJson(res, 200, {
          ok: true, source: 'local', audit,
          markdown: BioclimaticAudit.buildLocalCctpMarkdown(project, audit)
        });
      }

      const systemInstruction = 'Tu es un architecte DPLG expert en conception bioclimatique tropicale et tempérée, et en rédaction de notices architecturales et CCTP (Cahier des Clauses Techniques Particulières). Tu rédiges en français professionnel, précis, clair et directement utilisable dans un dossier APD ou Permis de Construire. Ne jamais inventer de surface ou de pièce absente des mesures fournies.';
      const prompt = `À partir de ces mesures réelles issues de la maquette 3D, rédige en Markdown structuré :
1) Une **Notice Architecturale & Bioclimatique** synthétique (parti architectural, adaptation au climat de ${audit.city}, orientation solaire, ventilation traversante).
2) Un plan d'**Optimisations Bioclimatiques Prioritaires** concrètes (brise-soleil, débords, matériaux, ventilation naturelle) chiffrées/localisées selon les façades ci-dessous.
3) Un **Descriptif Technique Sommaire par Lots (CCTP — Lots 01 à 08)** adapté au standing et au climat local.

DONNÉES RÉELLES DE LA MAQUETTE :
${JSON.stringify(audit, null, 2)}`;

      if (geminiClient && geminiClient.isConfigured(ROOT)) {
        const out = await geminiClient.generateText({ prompt, systemInstruction });
        return sendJson(res, 200, { ok: true, source: `Gemini (${out.model})`, audit, markdown: out.text });
      }
      const orKey = openRouterKey();
      if (orKey) {
        const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${orKey}`, 'Content-Type': 'application/json', 'X-Title': 'ArchiCam Studio' },
          body: JSON.stringify({
            model: 'google/gemini-2.5-flash',
            messages: [{ role: 'system', content: systemInstruction }, { role: 'user', content: prompt }],
            max_tokens: 4000
          })
        });
        const data = await r.json().catch(() => ({}));
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (r.ok && text) return sendJson(res, 200, { ok: true, source: 'OpenRouter', audit, markdown: text });
      }
      return sendJson(res, 401, {
        error: 'Clé GEMINI_API_KEY ou OPENROUTER_API_KEY absente pour l’enrichissement IA. L’audit physique local reste disponible immédiatement.',
        audit
      });
    } catch (err) {
      return sendJson(res, err.statusCode || 502, { error: err.message || 'Erreur lors de la rédaction IA.' });
    }
  });
}

// --- ANALYSE MULTIMODALE D'UNE PHOTO DE TERRAIN POUR INSERTION PAYSAGÈRE (Gemini 4 Hydrogen) ---
function aiSiteInsertionAdvice(req, res) {
  readBody(req, res, 14 * 1024 * 1024, async body => {
    try {
      const siteImage = String(body?.siteImage || '');
      if (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(siteImage)) {
        return sendJson(res, 400, { error: 'Importez une photo de terrain valide (JPEG, PNG ou WebP).' });
      }
      const projectName = String(body?.projectName || 'la villa').slice(0, 120);
      const city = String(body?.city || 'Douala, Cameroun').slice(0, 80);
      if (!geminiClient || !geminiClient.isConfigured(ROOT)) {
        return sendJson(res, 401, { error: 'Clé GEMINI_API_KEY non configurée sur le serveur pour analyser la photo du terrain.' });
      }
      const prompt = `Analyse cette photo réelle du terrain d’implantation pour intégrer le projet architectural « ${projectName} » (${city}).
Réponds en JSON strict avec les clés :
- "sunDirection": direction estimée du soleil et des ombres sur la photo (français, 1 phrase)
- "terrainAdvice": conseils pratiques d’implantation, ligne d’horizon et mise à l’échelle de la maquette 3D sur cette parcelle (français, 2 phrases)
- "insertionPrompt": prompt en anglais ultra-précis pour un modèle image-vers-image chargé d’incruster la maquette 3D sur ce terrain réel en harmonisant ciel, ombres au sol, végétation existante et voisinage sans modifier les volumes du bâtiment.`;
      const out = await geminiClient.generateText({
        prompt,
        imageDataUrl: siteImage,
        responseMimeType: 'application/json'
      });
      let parsed = null;
      try { parsed = JSON.parse(out.text); } catch { parsed = { sunDirection: '', terrainAdvice: out.text, insertionPrompt: '' }; }
      return sendJson(res, 200, { ok: true, model: out.model, analysis: parsed });
    } catch (err) {
      return sendJson(res, err.statusCode || 502, { error: err.message || 'Analyse du terrain indisponible.' });
    }
  });
}

// --- SCRIPT ARCHITECTURAL & VOIX OFF IA (Gemini 4 Hydrogen + Gemini 3.8 Flash Lite TTS WAV) ---
function aiVoiceover(req, res) {
  readBody(req, res, 2 * 1024 * 1024, async body => {
    try {
      const slug = projectSlug(body?.project);
      const media = ensureProjectMedia(slug);
      const projectPath = path.join(PROJECTS, slug, 'project.json');
      if (!fs.existsSync(projectPath)) return sendJson(res, 404, { error: 'Projet introuvable.' });
      const project = JSON.parse(fs.readFileSync(projectPath, 'utf8'));
      const audit = BioclimaticAudit ? BioclimaticAudit.analyze(project, { city: body?.city }) : null;

      let script = String(body?.script || '').trim();
      const action = String(body?.action || 'synthesize');

      if (!script || action === 'script') {
        const fallbackScript = audit ? BioclimaticAudit.buildLocalVoiceoverScript(project, audit) : `Bienvenue dans la découverte de ${project?.meta?.name || slug}.`;
        if (geminiClient && geminiClient.isConfigured(ROOT)) {
          const out = await geminiClient.generateText({
            systemInstruction: 'Tu es un architecte présentant chaleureusement son projet à un client lors d’un film cinématographique lent de 35 à 45 secondes. Rédige uniquement le texte à lire à voix haute en français fluide, naturel, sans didascalies ni titres, entre 85 et 120 mots.',
            prompt: `Rédige la narration du film architectural pour « ${project?.meta?.name || slug} » à ${audit?.city || 'Douala'}. Données réelles : ${JSON.stringify(audit?.metrics || {})}. Pièces : ${(audit?.rooms || []).map(r => `${r.name} (${r.areaM2} m²)`).join(', ')}.`
          });
          script = out.text;
        } else {
          script = fallbackScript;
        }
        if (action === 'script') {
          return sendJson(res, 200, { ok: true, script, source: geminiClient?.isConfigured(ROOT) ? 'Gemini' : 'local' });
        }
      }

      if (!geminiClient || !geminiClient.isConfigured(ROOT)) {
        return sendJson(res, 401, { error: 'Clé GEMINI_API_KEY requise pour synthétiser la voix off audio WAV (Gemini TTS).', script });
      }
      const voiceName = String(body?.voiceName || 'Charon');
      const { wavBuffer, voiceName: usedVoice, model } = await geminiClient.generateSpeechWav({ text: script, voiceName });
      const audioDir = path.join(media.generated, 'audio');
      fs.mkdirSync(audioDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[-:.]/g, '');
      const filename = `voiceover-${stamp}.wav`;
      const absTarget = path.join(audioDir, filename);
      atomicFile(absTarget, wavBuffer);
      const relFile = `${media.prefix}audio/${filename}`;
      return sendJson(res, 200, {
        ok: true,
        script,
        voiceName: usedVoice,
        model,
        file: relFile,
        audioUrl: relFile,
        size: wavBuffer.length
      });
    } catch (err) {
      return sendJson(res, err.statusCode || 502, { error: err.message || 'Erreur lors de la synthèse vocale.' });
    }
  });
}

// Relais vers https://openrouter.ai/api/v1/chat/completions (modèle, messages, format, modalités)
function aiChat(req, res) {
  readBody(req, res, 25 * 1024 * 1024, async body => {
    const key = openRouterKey();
    if (!key) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'Clé OpenRouter absente : configurez une source locale puis relancez start.bat' })); }
    const payload = {
      model: String(body.model || 'anthropic/claude-sonnet-5.5'),
      messages: body.messages,
      max_tokens: Math.min(+body.max_tokens || 8000, 16000)
    };
    if (body.response_format) payload.response_format = body.response_format;
    if (body.modalities) payload.modalities = body.modalities;
    if (body.temperature !== undefined) payload.temperature = body.temperature;
    payload.usage = { include: true }; // coût réel renvoyé par OpenRouter
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'ArchiCam Studio' },
        body: JSON.stringify(payload)
      });
      const text = await r.text();
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(text);
    } catch (e) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'OpenRouter injoignable : ' + e.message }));
    }
  });
}

// Relais de génération d'image OpenRouter dédié : seuls les deux modèles autorisés passent.
function aiImage(req, res) {
  readBody(req, res, 25 * 1024 * 1024, body => {
    (async () => {
      const key = openRouterKey();
      const allowedModels = IMAGE_MODELS;
      if (!key) return sendJson(res, 401, { error: 'Clé OpenRouter absente.' });
      if (!allowedModels.includes(body.model) || typeof body.prompt !== 'string' || body.prompt.length > 6000
        || !Array.isArray(body.input_references) || body.input_references.length < 1 || body.input_references.length > 5
        || body.input_references.some(reference => reference?.type !== 'image_url'
          || typeof reference.image_url?.url !== 'string'
          || !/^(?:data:image\/(?:png|jpeg|webp);base64,|https:\/\/)/i.test(reference.image_url.url))) {
        return sendJson(res, 400, { error: 'Modèle, prompt ou références d’image invalides.' });
      }
      const allowedRatios = new Set(['16:9', '4:3', '1:1', '3:2', '2:1', '9:16']);
      const aspectRatio = allowedRatios.has(String(body.aspect_ratio || '')) ? String(body.aspect_ratio) : '16:9';
      const upstreamBody = {
        model: body.model, prompt: body.prompt, input_references: body.input_references,
        aspect_ratio: aspectRatio, n: 1, output_format: 'png', response_format: 'b64_json'
      };
      const reqSeed = Number(body.seed);
      if (Number.isInteger(reqSeed) && reqSeed >= 0 && reqSeed <= 2147483647) {
        upstreamBody.seed = reqSeed;
      }
      const r = await fetch('https://openrouter.ai/api/v1/images', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'ArchiCam Studio' },
        body: JSON.stringify(upstreamBody)
      });
      const text = await r.text();
      res.writeHead(r.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(text);
    })().catch(error => sendJson(res, 502, { error: 'OpenRouter image indisponible : ' + error.message }));
  });
}

// Résout une image pour le contrôle sémantique VLM : UNIQUEMENT data URL image ou fichier confiné au projet (zéro SSRF).
function resolveSemanticImageDataUrl(input, slug) {
  if (typeof input !== 'string' || !input.trim()) return null;
  const trimmed = input.trim();
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) return trimmed;
  if (!slug) return null;
  const resolved = resolveProjectAsset(slug, trimmed);
  const abs = resolved?.abs;
  if (!abs || !fs.existsSync(abs)) return null;
  const ext = path.extname(abs).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : null;
  if (!mime) return null;
  return `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
}

// Contrôle visuel sémantique VLM en 5 points binaires stricts (personnages, ouvertures, toiture, cohérence pièce, texte parasite).
function aiSemanticCheck(req, res, access = {}) {
  readBody(req, res, 25 * 1024 * 1024, body => {
    (async () => {
      const slug = body?.project ? projectSlug(body.project) : null;
      const allowedKinds = new Set(['interior', 'exterior', 'plan2d', 'section2d', 'roof2d']);
      const kind = allowedKinds.has(body?.kind) ? body.kind : 'interior';
      const roomLabel = String(body?.roomLabel || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100);
      // Mise en scène vitrine : personnes, voitures et décor sont demandés ; seule l'architecture est jugée.
      const showcase = body?.styling === 'showcase' && (kind === 'interior' || kind === 'exterior');
      const sourceUrl = resolveSemanticImageDataUrl(body?.sourceImage, slug);
      const aiUrl = resolveSemanticImageDataUrl(body?.aiImage, slug);
      if (!sourceUrl || !aiUrl) {
        return sendJson(res, 400, { error: 'Images source et IA requises (data URL ou chemin projet valide).' });
      }

      const key = openRouterKey();
      const geminiConfigured = Boolean(geminiClient && typeof geminiClient.isConfigured === 'function' && geminiClient.isConfigured());
      if (!key && !geminiConfigured) {
        return sendJson(res, 200, {
          ok: true, skipped: true,
          reason: 'Moteur vision serveur non configuré (mode local actif).',
          checks: null, passed: null
        });
      }

      const rubric = [
        'You are a strict architectural QA inspector comparing Image 1 (reference CAD/3D render) against Image 2 (AI photorealized render).',
        `View type: ${kind}${roomLabel ? ` (${roomLabel})` : ''}.`,
        'Respond ONLY with a valid JSON object matching this exact schema (no markdown, no extra keys):',
        '{"noPeople": boolean, "openingsPreserved": boolean, "roofConform": boolean, "roomCoherent": boolean, "noSpuriousText": boolean, "issues": string[]}',
        'Rules:',
        showcase
          ? '- noPeople: false only if a person has deformed anatomy, wrong scale, or hides a door, window, column or arch. Natural people, cars, planting, decor, ceiling design and cladding are allowed.'
          : '- noPeople: false if ANY person, human silhouette, or mannequin appears in Image 2.',
        '- openingsPreserved: false if doors, windows, or bays from Image 1 were walled over, removed, or invented.',
        '- roofConform: false if roof shape, pitch, parapet, or silhouette was invented or distorted (especially in sky/terrace areas).',
        '- roomCoherent: false if indoor furniture is placed outdoors or room usage contradicts reference.',
        '- noSpuriousText: false if Image 2 contains garbled text, watermarks, logos, or invented labels.',
        '- issues: concise French list of detected defects (empty array if all 5 checks are true).'
      ].join('\n');

      let rawText = '';
      let usedModel = '';
      if (geminiConfigured && typeof geminiClient.generateJsonWithImages === 'function') {
        usedModel = 'gemini-vision';
        const gRes = await geminiClient.generateJsonWithImages(rubric, [sourceUrl, aiUrl]);
        rawText = typeof gRes === 'string' ? gRes : JSON.stringify(gRes);
      } else if (key) {
        usedModel = 'google/gemini-2.5-flash';
        const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'ArchiCam Studio' },
          body: JSON.stringify({
            model: usedModel,
            temperature: 0,
            max_tokens: 450,
            response_format: { type: 'json_object' },
            messages: [{
              role: 'user',
              content: [
                { type: 'text', text: rubric },
                { type: 'image_url', image_url: { url: sourceUrl } },
                { type: 'image_url', image_url: { url: aiUrl } }
              ]
            }]
          })
        });
        const data = await r.json();
        if (!r.ok) return sendJson(res, 502, { error: data?.error?.message || `Vision HTTP ${r.status}` });
        rawText = data?.choices?.[0]?.message?.content || '';
      } else {
        return sendJson(res, 200, { ok: true, skipped: true, reason: 'Moteur vision OpenRouter/Gemini indisponible.', checks: null, passed: null });
      }

      const jsonMatch = /\{[\s\S]*\}/.exec(String(rawText));
      if (!jsonMatch) return sendJson(res, 502, { error: 'Réponse VLM non JSON.' });
      const parsed = JSON.parse(jsonMatch[0]);
      const checks = {
        noPeople: parsed.noPeople !== false,
        openingsPreserved: parsed.openingsPreserved !== false,
        roofConform: parsed.roofConform !== false,
        roomCoherent: parsed.roomCoherent !== false,
        noSpuriousText: parsed.noSpuriousText !== false
      };
      const passed = Object.values(checks).every(Boolean);
      const issues = Array.isArray(parsed.issues)
        ? parsed.issues.map(s => String(s || '').trim().slice(0, 160)).filter(Boolean).slice(0, 6)
        : [];
      const result = sanitizeSemanticCheck({ passed, checks, issues, model: usedModel, checkedAt: new Date().toISOString() });

      // Si un itemId du manifeste est transmis, persiste directement le verdict VLM dans manifest.json (architecte uniquement en mode portail)
      const canPersist = !portal.enabled || access?.session?.role === 'architect';
      if (canPersist && slug && typeof body?.itemId === 'string' && /^[a-z0-9_-]{1,80}$/i.test(body.itemId)) {
        const media = ensureProjectMedia(slug);
        if (fs.existsSync(media.manifest)) {
          try {
            const manifest = JSON.parse(fs.readFileSync(media.manifest, 'utf8'));
            const entry = (manifest.items || []).find(it => it && it.id === body.itemId);
            if (entry) {
              entry.semanticCheck = result;
              atomicFile(media.manifest, JSON.stringify(manifest, null, 2));
            }
          } catch { /* non bloquant */ }
        }
      }
      return sendJson(res, 200, { ok: true, skipped: false, ...result });
    })().catch(error => sendJson(res, 502, { error: 'Contrôle sémantique VLM indisponible : ' + error.message }));
  });
}

// Bible Matériaux, Lumière & Caméras canoniques par projet (GET/POST /api/projects/:slug/style-bible)
function sanitizeAnchorPath(slug, value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const rel = value.trim().replace(/^\/+/, '');
  const prefix = `projects/${slug}/`;
  if (!rel.startsWith(prefix) || rel.includes('..') || rel.includes('\0')) return null;
  if (!/^projects\/[a-z0-9-]+\/(?:generated\/images|planches\/edition-art)\/[a-z0-9_.-]+\.(?:jpe?g|png|webp)$/i.test(rel)) return null;
  return rel;
}

function sanitizeCameras(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const c of list.slice(0, 24)) {
    if (!c || typeof c !== 'object') continue;
    const id = String(c.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 48);
    if (!id || !Array.isArray(c.pos) || c.pos.length !== 3 || !Array.isArray(c.look) || c.look.length !== 3) continue;
    const pos = c.pos.map(Number), look = c.look.map(Number);
    if (!pos.every(Number.isFinite) || !look.every(Number.isFinite)) continue;
    out.push({
      id,
      label: String(c.label || id).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80),
      kind: c.kind === 'exterior' ? 'exterior' : 'interior',
      room: typeof c.room === 'string' ? c.room.slice(0, 60) : null,
      aspectRatio: ['16:9', '4:3', '3:2', '1:1'].includes(c.aspectRatio) ? c.aspectRatio : '16:9',
      fov: Number.isFinite(Number(c.fov)) ? Math.max(25, Math.min(85, Number(c.fov))) : 50,
      pos: pos.map(v => Math.round(v * 100) / 100),
      look: look.map(v => Math.round(v * 100) / 100)
    });
  }
  return out;
}

function styleBibleApi(req, res, urlPath, access) {
  const match = /^\/api\/projects\/([^/]+)\/style-bible$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Projet introuvable.' });
  let slug;
  try { slug = projectSlug(match[1]); } catch (e) { return sendJson(res, 400, { error: e.message }); }
  const projPath = path.join(PROJECTS, slug, 'project.json');
  if (!fs.existsSync(projPath)) return sendJson(res, 404, { error: 'Dossier projet introuvable.' });

  if (req.method === 'GET') {
    try {
      const project = JSON.parse(fs.readFileSync(projPath, 'utf8'));
      const normalized = AiPrompt?.normalizeStyleBible ? AiPrompt.normalizeStyleBible(project.styleBible) : (project.styleBible || {});
      const version = AiPrompt?.styleBibleVersion ? AiPrompt.styleBibleVersion(normalized) : null;
      const planVersion = AiPrompt?.planVersion ? AiPrompt.planVersion(project) : null;
      return sendJson(res, 200, { ok: true, slug, styleBible: normalized, version, planVersion });
    } catch (e) { return sendJson(res, 500, { error: e.message }); }
  }
  if (req.method === 'POST') {
    if (!requireArchitectDesignEngine(res, access)) return;
    return readBody(req, res, 256 * 1024, body => {
      try {
        const project = JSON.parse(fs.readFileSync(projPath, 'utf8'));
        const raw = body?.styleBible && typeof body.styleBible === 'object' ? body.styleBible : (body || {});
        const base = AiPrompt?.normalizeStyleBible ? AiPrompt.normalizeStyleBible(raw) : raw;
        const cleanBible = {
          ...base,
          anchors: {
            exterior: sanitizeAnchorPath(slug, base.anchors?.exterior),
            interior: sanitizeAnchorPath(slug, base.anchors?.interior)
          },
          cameras: sanitizeCameras(raw.cameras !== undefined ? raw.cameras : project.styleBible?.cameras),
          updatedAt: new Date().toISOString()
        };
        project.styleBible = cleanBible;
        atomicFile(projPath, JSON.stringify(project, null, 2));
        const version = AiPrompt?.styleBibleVersion ? AiPrompt.styleBibleVersion(cleanBible) : null;
        return sendJson(res, 200, { ok: true, slug, styleBible: cleanBible, version });
      } catch (e) { return sendJson(res, 400, { error: e.message }); }
    });
  }
  return sendJson(res, 405, { error: 'Méthode non autorisée.' });
}

module.exports = { computeSmartRoomFurniture, existingFurnitureForRoom, aiAutoFurnish, aiStatus, aiBioclimaticCctp, aiSiteInsertionAdvice, aiVoiceover, aiChat, aiImage, resolveSemanticImageDataUrl, aiSemanticCheck, sanitizeAnchorPath, sanitizeCameras, styleBibleApi };
