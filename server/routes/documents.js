// Sécurisation des livrables : porte de fidélité IA, cartouche, phases.
const fs = require('fs');
const path = require('path');
const cabinetStore = require('../cabinetStore');
const planchesStore = require('../planchesStore');
const DeliverableGate = require('../../js/deliverableGate');
const PdfIdentity = require('../../js/pdfIdentity');
const DeliverableChecklist = require('../../js/deliverableChecklist');
const ApdDossier = require('../../js/apdDossier');
const CodeCompliance = require('../../js/codeCompliance');
const AiPrompt = require('../../js/aiPrompt');
const { projectSlug, projectMedia, ROOT, PROJECTS, portal } = require('../context');
const { readBody, atomicFile, sendJson } = require('../http');

// --- SÉCURISATION & AUDIT DES GÉNÉRATEURS DE DOCUMENTS (ARCHITECTE UNIQUEMENT) ---
const ALLOWED_SAFETY_PHASES = new Set(['ESQ', 'APS', 'APD', 'PC', 'DCE', 'EXE']);

function isAiManifestImage(item) {
  if (!item || item.type !== 'image') return false;
  if (DeliverableGate && typeof DeliverableGate.isAiRender === 'function') return DeliverableGate.isAiRender(item);
  return Boolean(item.ai || item.model || /photor/i.test(String(item.id || '')));
}

function evaluateManifestGate(item, options = {}) {
  if (DeliverableGate && typeof DeliverableGate.evaluate === 'function') return DeliverableGate.evaluate(item, options);
  if (!isAiManifestImage(item)) return { eligible: true, status: 'non-ai', reason: 'Image non générée par IA.' };
  const verdict = String(item?.fidelity?.verdict || '').toLowerCase();
  const v = Number(item?.fidelity?.version || 1);
  if (verdict === 'faithful' && v >= 2) return { eligible: true, status: 'faithful', reason: 'Rendu IA vérifié fidèle.' };
  if (item?.fidelityOverride && item.fidelityOverride.reason) return { eligible: true, status: 'override', reason: 'Forçage tracé par l’architecte.' };
  return { eligible: false, status: 'blocked', reason: 'Contrôle géométrique Porte E non validé.' };
}

function fallbackMissingCartouche(proj, cabinet) {
  const m = proj?.meta && typeof proj.meta === 'object' ? proj.meta : {};
  const has = v => {
    const s = String(v || '').trim();
    return Boolean(s && s !== '—' && s !== '-');
  };
  const missing = [];
  if (!has(m.client)) missing.push("Maître d'ouvrage");
  if (!has(m.location || m.address)) missing.push('Localisation');
  if (!has(m.architect) && !has(m.agency) && !has(cabinet?.name) && !has(cabinet?.architect)) missing.push("Agence / maître d'œuvre");
  if (!has(m.phase)) missing.push('Phase');
  if (!has(m.revision)) missing.push('Indice');
  if (!has(m.issueDate || m.date)) missing.push("Date d'émission");
  return missing;
}

function evaluateAndResolveDocumentSafety(rawSlug, opts = {}) {
  const slug = projectSlug(rawSlug);
  const projectFile = path.resolve(PROJECTS, slug, 'project.json');
  if (!projectFile.startsWith(path.resolve(PROJECTS) + path.sep) || !fs.existsSync(projectFile)) {
    throw Object.assign(new Error('Projet introuvable.'), { status: 404 });
  }

  const mode = opts.mode === 'audit' ? 'audit' : 'resolve';
  const applyCartouche = opts.applyCartouche !== false;
  const enforceDeliverableGate = opts.enforceDeliverableGate !== false;
  const proj = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
  if (!proj || typeof proj !== 'object') throw Object.assign(new Error('Dossier projet illisible.'), { status: 409 });
  if (!proj.meta || typeof proj.meta !== 'object') proj.meta = {};

  const cabinet = cabinetStore.read(ROOT);
  const resolved = [];
  let projectDirty = false;

  // 1. Résolutions sûres sur project.meta (sans JAMAIS inventer client, lieu, phase, indice ou date)
  if (mode === 'resolve' && applyCartouche) {
    const cleanField = (key) => {
      if (typeof proj.meta[key] !== 'string') return;
      const trimmed = proj.meta[key].trim();
      if (trimmed === '—' || trimmed === '-') {
        proj.meta[key] = '';
        projectDirty = true;
        resolved.push(`Valeur fictive « ${trimmed} » retirée du champ ${key} (masqué proprement dans le cartouche PDF).`);
      } else if (trimmed !== proj.meta[key]) {
        proj.meta[key] = trimmed;
        projectDirty = true;
      }
    };
    for (const key of ['client', 'location', 'address', 'architect', 'agency', 'phase', 'revision', 'issueDate', 'date']) {
      cleanField(key);
    }

    // Synchronisation réelle du profil cabinet déjà configuré (jamais de valeur fabriquée)
    if (cabinet.name && !String(proj.meta.agency || '').trim()) {
      proj.meta.agency = cabinet.name;
      projectDirty = true;
      resolved.push(`Agence synchronisée depuis le profil cabinet : ${cabinet.name}.`);
    }
    if (cabinet.architect && !String(proj.meta.architect || '').trim()) {
      proj.meta.architect = cabinet.architect;
      projectDirty = true;
      resolved.push(`Architecte responsable synchronisé depuis le profil cabinet : ${cabinet.architect}.`);
    }

    // Confidentialité client : jamais exposé sur les couvertures partagées si client vide ou flag non booléen
    if (!String(proj.meta.client || '').trim() && proj.meta.clientVisible === true) {
      proj.meta.clientVisible = false;
      projectDirty = true;
      resolved.push('Option d’exposition du client désactivée (aucun maître d’ouvrage renseigné).');
    }

    // Partage du budget : jamais activé sans pièce à chiffrer (le client ne verrait qu’un écran vide)
    if (proj.meta.budgetShared === true && !(Array.isArray(proj.rooms) && proj.rooms.length)) {
      proj.meta.budgetShared = false;
      projectDirty = true;
      resolved.push('Partage du budget désactivé (aucune pièce à chiffrer dans le plan).');
    }

    // Mises à jour explicites uniquement si transmises volontairement par l'architecte
    const explicit = opts.metaUpdates && typeof opts.metaUpdates === 'object' ? opts.metaUpdates : null;
    const isPlaceholderVal = (val) => /^[-—–._/]+$|^(?:n\/a|na|tbd|todo|inconnu|non\s*renseign[ée])$/i.test(String(val || '').trim());
    if (explicit) {
      if (typeof explicit.client === 'string') {
        const cl = explicit.client.trim().slice(0, 120);
        if (cl && !isPlaceholderVal(cl) && proj.meta.client !== cl) {
          proj.meta.client = cl;
          projectDirty = true;
          resolved.push('Maître d’ouvrage renseigné explicitement par l’architecte.');
        }
      }
      if (typeof explicit.location === 'string') {
        const loc = explicit.location.trim().slice(0, 140);
        if (loc && !isPlaceholderVal(loc) && proj.meta.location !== loc) {
          proj.meta.location = loc;
          projectDirty = true;
          resolved.push(`Localisation renseignée explicitement : ${loc}.`);
        }
      }
      if (typeof explicit.phase === 'string') {
        const ph = explicit.phase.trim().toUpperCase();
        if (ALLOWED_SAFETY_PHASES.has(ph) && proj.meta.phase !== ph) {
          proj.meta.phase = ph;
          projectDirty = true;
          resolved.push(`Phase du dossier définie explicitement : ${ph}.`);
        }
      }
      if (typeof explicit.revision === 'string') {
        const rev = explicit.revision.trim().slice(0, 16);
        if (/^[A-Z0-9._-]+$/i.test(rev) && proj.meta.revision !== rev) {
          proj.meta.revision = rev;
          projectDirty = true;
          resolved.push(`Indice du dossier défini explicitement : ${rev}.`);
        }
      }
      if (typeof explicit.issueDate === 'string') {
        const dt = explicit.issueDate.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(dt) && proj.meta.issueDate !== dt) {
          proj.meta.issueDate = dt;
          projectDirty = true;
          resolved.push(`Date d’émission définie explicitement : ${dt}.`);
        }
      }
      if (typeof explicit.clientVisible === 'boolean' && proj.meta.clientVisible !== explicit.clientVisible) {
        proj.meta.clientVisible = explicit.clientVisible;
        projectDirty = true;
        resolved.push(explicit.clientVisible
          ? 'Affichage du maître d’ouvrage activé sur les couvertures partagées.'
          : 'Confidentialité renforcée : maître d’ouvrage masqué sur les couvertures partagées.');
      }
      if (typeof explicit.budgetShared === 'boolean' && proj.meta.budgetShared !== explicit.budgetShared) {
        proj.meta.budgetShared = explicit.budgetShared;
        projectDirty = true;
        resolved.push(explicit.budgetShared
          ? 'Partage de l’enveloppe budgétaire activé pour le client invité.'
          : 'Enveloppe budgétaire réservée à l’agence : masquée au client invité.');
      }
    }

    if (projectDirty) {
      atomicFile(projectFile, JSON.stringify(proj, null, 2));
    }
  }

  // 2. Verrouillage Porte E (DeliverableGate) : quarantaine automatique des rendus IA non conformes
  const mediaPaths = projectMedia(slug);
  let manifest = { version: 1, items: [] };
  let hasManifestFile = false;
  if (fs.existsSync(mediaPaths.manifest)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(mediaPaths.manifest, 'utf8'));
      if (parsed && Array.isArray(parsed.items)) {
        manifest = parsed;
        hasManifestFile = true;
      }
    } catch { /* manifeste illisible */ }
  }
  const renders = fs.existsSync(mediaPaths.renders)
    ? fs.readdirSync(mediaPaths.renders).filter(f => /\.(jpe?g|png|webp)$/i.test(f))
    : [];

  const currentPlanVersion = AiPrompt?.planVersion ? AiPrompt.planVersion(proj) : null;
  const styleBibleRaw = proj.styleBible && typeof proj.styleBible === 'object' ? proj.styleBible : null;
  const styleBibleNormalized = styleBibleRaw
    ? (AiPrompt?.normalizeStyleBible ? AiPrompt.normalizeStyleBible(styleBibleRaw) : styleBibleRaw)
    : null;
  const styleBibleVersion = styleBibleNormalized && AiPrompt?.styleBibleVersion
    ? AiPrompt.styleBibleVersion(styleBibleNormalized)
    : null;
  const anchorCount = styleBibleNormalized?.anchors && typeof styleBibleNormalized.anchors === 'object'
    ? Object.values(styleBibleNormalized.anchors).filter(v => typeof v === 'string' && v.trim()).length
    : 0;
  const canonicalCamerasCount = Array.isArray(styleBibleNormalized?.cameras) ? styleBibleNormalized.cameras.length : 0;

  const images = manifest.items.filter(it => it && it.type === 'image');
  const videos = manifest.items.filter(it => it && it.type === 'video');
  const hasHeroFilm = videos.some(v => /film-realiste/i.test(String(v.id || '')) || /FFmpeg/i.test(String(v.generator || '')) || /\.mp4$/i.test(String(v.file || '')));
  let totalAi = 0;
  let eligibleAi = 0;
  let blockedAi = 0;
  let staleAi = 0;
  let semanticFailedAi = 0;
  let goldenCount = anchorCount;
  let recipeCount = 0;
  let exposedBlockedAi = 0;
  const quarantinedNow = [];
  const blockedItems = [];
  let manifestDirty = false;

  for (const item of images) {
    if (item.golden === true || item.isGolden === true) goldenCount += 1;
    if (!isAiManifestImage(item)) continue;
    totalAi += 1;
    if (item.recipe || item.seed != null || item.promptHash) recipeCount += 1;
    const verdict = evaluateManifestGate(item, { currentPlanVersion });
    if (verdict.eligible) {
      eligibleAi += 1;
    } else {
      blockedAi += 1;
      if (verdict.status === 'plan_changed') staleAi += 1;
      if (verdict.status === 'semantic_fail') semanticFailedAi += 1;
      const wasExposed = item.catalog === true || item.book === true || item.published === true;
      if (mode === 'resolve' && enforceDeliverableGate && wasExposed) {
        item.catalog = false;
        item.book = false;
        if (item.published === true) item.published = false;
        manifestDirty = true;
        quarantinedNow.push(item.label || item.id);
      } else if (wasExposed) {
        exposedBlockedAi += 1;
      }
      blockedItems.push({ id: item.id, label: item.label || item.id, status: verdict.status, reason: verdict.reason });
    }
  }

  if (manifestDirty && hasManifestFile) {
    atomicFile(mediaPaths.manifest, JSON.stringify(manifest, null, 2));
    resolved.push(`Porte E appliquée : ${quarantinedNow.length} rendu(s) IA non conforme(s) retiré(s) du catalogue et du cahier client (${quarantinedNow.join(', ')}).`);
  }

  // 3. Diagnostics complets post-résolution (Cartouche, Checklist, APD, Conformité PMR/RE2020/Habitabilité)
  const missingCartouche = PdfIdentity && typeof PdfIdentity.missingFields === 'function'
    ? (PdfIdentity.missingFields(proj, { cabinet }).missing || [])
    : fallbackMissingCartouche(proj, cabinet);

  const savedPlanches = planchesStore && typeof planchesStore.list === 'function'
    ? (() => { try { return planchesStore.list(PROJECTS, slug) || []; } catch { return []; } })()
    : [];

  let checklist = null;
  if (DeliverableChecklist && typeof DeliverableChecklist.evaluate === 'function') {
    try {
      checklist = DeliverableChecklist.evaluate({
        project: proj,
        cabinet,
        media: { images, renders },
        planches: savedPlanches
      });
    } catch { checklist = null; }
  }

  let apd = null;
  if (ApdDossier && typeof ApdDossier.evaluate === 'function') {
    try {
      const ev = ApdDossier.evaluate({
        project: proj,
        cabinet,
        media: { images, renders },
        planches: savedPlanches
      });
      apd = {
        readyCount: ev.readyCount,
        partialCount: ev.partialCount,
        totalCount: ev.totalCount,
        completeness: ev.completeness,
        canExport: ev.canExport,
        missingPieces: (ev.pieces || []).filter(p => p.status !== 'ready').map(p => `${p.code} ${p.title} (${p.status === 'partial' ? 'partiel' : 'manquant'})`)
      };
    } catch { apd = null; }
  }

  let compliance = null;
  if (CodeCompliance && typeof CodeCompliance.generateComplianceReport === 'function') {
    try {
      const rep = CodeCompliance.generateComplianceReport(proj, { checkPMR: true });
      compliance = {
        compliant: Boolean(rep?.summary?.compliant),
        totalViolations: Number(rep?.summary?.totalViolations || 0),
        totalWarnings: Number(rep?.summary?.totalWarnings || 0),
        violations: (rep?.summary?.violations || []).slice(0, 8).map(v => v.message || `${v.rule}`),
        warnings: (rep?.summary?.warnings || []).slice(0, 6).map(w => w.message || `${w.rule}`)
      };
    } catch { compliance = null; }
  }

  const remaining = [];
  if (missingCartouche.length) {
    remaining.push(`Cartouche PDF à renseigner manuellement (jamais inventé) : ${missingCartouche.join(', ')}.`);
  }
  if (blockedItems.length) {
    remaining.push(`Porte E : ${blockedItems.length} rendu(s) IA exclu(s) des PDF client — régénérez-les ou enregistrez un forçage tracé par l’architecte si besoin.`);
  }
  if (compliance && compliance.violations.length) {
    for (const v of compliance.violations.slice(0, 4)) remaining.push(`Conformité géométrique (à ajuster en 2D) : ${v}`);
  }
  if (apd && apd.missingPieces.length) {
    remaining.push(`Pièces APD / Permis à compléter : ${apd.missingPieces.slice(0, 4).join(' · ')}.`);
  }

  const walls = Array.isArray(proj.walls) ? proj.walls : [];
  const rooms = Array.isArray(proj.rooms) ? proj.rooms : [];
  const modelReady = walls.length > 0 && rooms.length > 0;
  const safeVisualCount = renders.length + eligibleAi;

  const readyGenerators = [
    {
      id: 'generate_aps',
      label: 'APS Auto PDF',
      ready: modelReady,
      note: modelReady
        ? (missingCartouche.length ? 'Prêt (champs vides masqués dans le cartouche)' : 'Prêt avec cartouche complet')
        : 'Tracez murs et pièces dans l’éditeur 2D'
    },
    {
      id: 'generate_apd',
      label: 'Dossier APD / Permis PDF',
      ready: modelReady,
      note: apd ? `${apd.readyCount}/${apd.totalCount} pièces prêtes (${apd.completeness}%)` : (modelReady ? 'Prêt' : 'Maquette requise')
    },
    {
      id: 'generate_catalog',
      label: 'Catalogue Premium PDF',
      ready: safeVisualCount > 0,
      note: safeVisualCount > 0
        ? `${safeVisualCount} visuel(s) sûr(s) (vues 3D + rendus IA Porte E)`
        : 'Aucune vue 3D ni rendu IA conforme Porte E'
    },
    {
      id: 'generate_tech_drawings',
      label: 'Coupes 2D & Toiture',
      ready: modelReady,
      note: modelReady ? 'Génération vectorielle exacte prête' : 'Maquette requise'
    },
    {
      id: 'generate_estimate',
      label: 'Métré & Estimation FCFA / Excel',
      ready: rooms.length > 0,
      note: rooms.length > 0 ? 'Calcul des quantités prêt' : 'Définissez au moins une pièce'
    }
  ];

  if (staleAi > 0) {
    remaining.push(`Reproductibilité IA : ${staleAi} rendu(s) IA obsolète(s) suite à une modification du plan (${currentPlanVersion}) — régénérez-les depuis l’onglet Stabilité & Reproductibilité.`);
  }
  if (semanticFailedAi > 0) {
    remaining.push(`Contrôle sémantique VLM : ${semanticFailedAi} rendu(s) IA bloqué(s) pour incohérence architecturale.`);
  }

  return {
    ok: true,
    slug,
    projectName: String(proj.meta?.name || slug),
    mode,
    meta: {
      agency: String(proj.meta?.agency || ''),
      architect: String(proj.meta?.architect || ''),
      client: String(proj.meta?.client || ''),
      clientVisible: proj.meta?.clientVisible === true,
      budgetShared: proj.meta?.budgetShared === true,
      location: String(proj.meta?.location || ''),
      phase: String(proj.meta?.phase || ''),
      revision: String(proj.meta?.revision || ''),
      issueDate: String(proj.meta?.issueDate || proj.meta?.date || '')
    },
    resolved,
    remaining,
    missingCartouche,
    porteE: { totalAi, eligibleAi, blockedAi, staleAi, semanticFailedAi, exposedBlockedAi, quarantinedNow, blockedItems },
    reproducibility: {
      planVersion: currentPlanVersion,
      hasStyleBible: Boolean(styleBibleRaw && Object.keys(styleBibleRaw).length),
      styleBibleName: styleBibleNormalized?.paletteName || styleBibleNormalized?.name || styleBibleNormalized?.preset || '',
      styleBibleVersion,
      canonicalCamerasCount,
      totalAi,
      eligibleAi,
      staleAi,
      semanticFailedAi,
      goldenCount,
      recipeCount,
      videosCount: videos.length,
      hasHeroFilm
    },
    checklist: checklist ? { doneCount: checklist.doneCount, totalSteps: checklist.totalSteps, ready: checklist.ready } : null,
    apd,
    compliance,
    readyGenerators
  };
}

function documentSafetyApi(req, res, urlPath, access = {}) {
  if (portal.enabled && access?.session?.role !== 'architect') {
    return sendJson(res, 403, { error: 'La sécurisation des générateurs de documents est réservée à l’architecte.' });
  }
  const match = /^\/api\/projects\/([^/]+)\/document-safety$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Route introuvable.' });
  const rawSlug = match[1];

  if (req.method === 'GET') {
    try {
      return sendJson(res, 200, evaluateAndResolveDocumentSafety(rawSlug, { mode: 'audit' }));
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message || 'Audit sécurité impossible.' });
    }
  }
  if (req.method === 'POST') {
    return readBody(req, res, 16 * 1024, body => {
      try {
        const result = evaluateAndResolveDocumentSafety(rawSlug, {
          mode: body?.mode === 'audit' ? 'audit' : 'resolve',
          applyCartouche: body?.applyCartouche !== false,
          enforceDeliverableGate: body?.enforceDeliverableGate !== false,
          metaUpdates: body?.metaUpdates
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message || 'Sécurisation impossible.' });
      }
    });
  }
  return sendJson(res, 405, { error: 'Méthode non autorisée.' });
}

module.exports = { ALLOWED_SAFETY_PHASES, isAiManifestImage, evaluateManifestGate, fallbackMissingCartouche, evaluateAndResolveDocumentSafety, documentSafetyApi };
