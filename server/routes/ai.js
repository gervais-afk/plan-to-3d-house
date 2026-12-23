// Relais IA (OpenRouter) : statut, chat, images, contrôle sémantique, bible de style, CCTP, insertion, voix off, meublage.
const fs = require('fs');
const path = require('path');
const geminiClient = require('../geminiClient');
const FurnitureGeometry = require('../furnitureGeometry');
const FurniturePlanner = require('../furniturePlanner');
const { isUntouchedAuto } = require('../../js/furniture2d');
const AiPrompt = require('../../js/aiPrompt');
const BioclimaticAudit = require('../../js/bioclimaticAudit');
const { projectSlug, ensureProjectMedia, resolveProjectAsset, openRouterKey, ROOT, PROJECTS, portal } = require('../context');
const { readBody, atomicFile, sendJson } = require('../http');
const { IMAGE_MODELS, sanitizeSemanticCheck } = require('./gallery');
const { requireArchitectDesignEngine } = require('./design');

// --- MEUBLAGE AUTOMATIQUE INTELLIGENT (RÈGLES ARCHITECTURALES + CONSEIL GEMINI OPTIONNEL) ---
/** Meubles proposés pour une pièce ; règles et placement : server/furniturePlanner.js. */
function computeSmartRoomFurniture(room, allWalls, existingFurniture = [], context = {}) {
  return FurniturePlanner.furnishRoom(room, allWalls, existingFurniture, context);
}

function existingFurnitureForRoom(project, room, targetRoomId = null) {
  const level = Math.max(0, Number(room?.level) || 0);
  const furniture = Array.isArray(project?.furniture) ? project.furniture : [];
  return furniture.filter(item => {
    if (Math.max(0, Number(item?.level) || 0) !== level) return false;
    // Le client remplace seulement les propositions automatiques de cette pièce restées en place ;
    // tout meuble posé ou déplacé à la main reste et bloque son empreinte.
    if (item?.room === room?.id && isUntouchedAuto(item)) return false;
    if (targetRoomId) return true;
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
      const furniture = [], leftOut = [];
      for (const room of rooms) {
        const existing = existingFurnitureForRoom(project, room, targetRoomId);
        const proposed = computeSmartRoomFurniture(room, project.walls || [], existing, project);
        furniture.push(...proposed);
        // Type reconnu mais rien ne tient : à dire, plutôt que de laisser croire la pièce traitée
        if (!proposed.length && FurniturePlanner.roomTypes(room.name).length
          && !existing.some(item => FurnitureGeometry.roomContainsPoint(room, Number(item.x), Number(item.z)))) leftOut.push(room.name);
      }

      let note = `${furniture.length} élément${furniture.length > 1 ? 's' : ''} placé${furniture.length > 1 ? 's' : ''} après contrôle des murs, portes, fenêtres, poteaux, escaliers et meubles présents.`
        + (leftOut.length ? ` À meubler à la main, faute de place : ${leftOut.join(', ')}.` : '');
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
