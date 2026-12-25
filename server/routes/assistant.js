// Assistant du projet : contexte, réponse locale de repli, chat, synthèse vocale, historique.
const fs = require('fs');
const path = require('path');
const feedbackStore = require('../feedbackStore');
const decisionStore = require('../decisionStore');
const geminiClient = require('../geminiClient');
const DrawingKnowledge = require('../drawingKnowledge');
const AiPrompt = require('../../js/aiPrompt');
const BioclimaticAudit = require('../../js/bioclimaticAudit');
const CostEstimate = require('../../js/costEstimate');
const { projectSlug, projectMedia, ROOT, PROJECTS, portal } = require('../context');
const { readBody, atomicFile, sendJson } = require('../http');
const { clientDecisions } = require('./client');
const { isAiManifestImage, evaluateManifestGate, evaluateAndResolveDocumentSafety } = require('./documents');

// --- ASSISTANT CHAT IA ARCHITECTURAL (STREAMING SSE + CONTEXTE PROJET + RBAC) ---
function summarizeProjectMetrics(rawSlug) {
  const slug = projectSlug(rawSlug);
  const projectFile = path.resolve(PROJECTS, slug, 'project.json');
  if (!projectFile.startsWith(path.resolve(PROJECTS) + path.sep) || !fs.existsSync(projectFile)) {
    return null;
  }
  let proj = null;
  try { proj = JSON.parse(fs.readFileSync(projectFile, 'utf8')); } catch { return null; }
  if (!proj || typeof proj !== 'object') return null;

  const meta = proj.meta && typeof proj.meta === 'object' ? proj.meta : {};
  const walls = Array.isArray(proj.walls) ? proj.walls : [];
  const rooms = Array.isArray(proj.rooms) ? proj.rooms : [];
  const openings = Array.isArray(proj.openings) && proj.openings.length
    ? proj.openings
    : walls.flatMap(w => (Array.isArray(w?.openings) ? w.openings : []));
  const furniture = Array.isArray(proj.furniture) ? proj.furniture : [];
  const wallHeight = Number(proj.config?.wallHeight || 2.8);
  const audit = BioclimaticAudit ? (() => {
    try { return BioclimaticAudit.analyze(proj, { city: meta.location || undefined }); } catch { return null; }
  })() : null;
  const est = CostEstimate && typeof CostEstimate.estimate === 'function' ? (() => {
    try { return CostEstimate.estimate(proj); } catch { return null; }
  })() : null;

  const planVersion = AiPrompt?.planVersion ? AiPrompt.planVersion(proj) : null;
  const styleBible = proj.styleBible && typeof proj.styleBible === 'object'
    ? (AiPrompt?.normalizeStyleBible ? AiPrompt.normalizeStyleBible(proj.styleBible) : proj.styleBible)
    : null;
  const styleBibleVersion = styleBible && AiPrompt?.styleBibleVersion ? AiPrompt.styleBibleVersion(styleBible) : null;
  const anchorCount = styleBible?.anchors && typeof styleBible.anchors === 'object'
    ? Object.values(styleBible.anchors).filter(v => typeof v === 'string' && v.trim()).length
    : 0;
  const canonicalCamerasCount = Array.isArray(styleBible?.cameras) ? styleBible.cameras.length : 0;

  const mediaPaths = projectMedia(slug);
  let manifestItems = [];
  if (fs.existsSync(mediaPaths.manifest)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(mediaPaths.manifest, 'utf8'));
      if (Array.isArray(parsed?.items)) manifestItems = parsed.items;
    } catch { /* manifeste illisible */ }
  }
  const images = manifestItems.filter(it => it && it.type === 'image');
  const videos = manifestItems.filter(it => it && it.type === 'video');
  const hasHeroFilm = videos.some(v => /film-realiste/i.test(String(v.id || '')) || /FFmpeg/i.test(String(v.generator || '')) || /\.mp4$/i.test(String(v.file || '')));

  let totalAi = 0;
  let eligibleAi = 0;
  let blockedAi = 0;
  let staleAi = 0;
  let semanticFailedAi = 0;
  let goldenCount = anchorCount;
  let recipeCount = 0;
  for (const item of images) {
    if (item.golden === true || item.isGolden === true) goldenCount += 1;
    if (!isAiManifestImage(item)) continue;
    totalAi += 1;
    if (item.recipe || item.seed != null || item.promptHash) recipeCount += 1;
    const verdict = evaluateManifestGate(item, { currentPlanVersion: planVersion });
    if (verdict.eligible) {
      eligibleAi += 1;
    } else {
      blockedAi += 1;
      if (verdict.status === 'plan_changed') staleAi += 1;
      if (verdict.status === 'semantic_fail') semanticFailedAi += 1;
    }
  }

  const areaM2 = audit?.metrics?.habitableAreaM2 ?? audit?.metrics?.habitableM2 ?? est?.habitableNet ?? null;
  const glazingRatioPct = audit?.metrics?.daylightRatioPct ?? audit?.metrics?.glazingRatioPct ?? null;
  const crossVentPct = audit?.metrics?.crossVentPct ?? null;
  const estTotalRaw = typeof est?.total === 'number' ? est.total : est?.total?.mid;
  const estPerM2Raw = typeof est?.perM2 === 'number' ? est.perM2 : est?.perM2?.mid;

  return {
    slug,
    name: String(meta.name || slug),
    location: String(meta.location || ''),
    phase: String(meta.phase || ''),
    habitableM2: Number.isFinite(Number(areaM2)) ? Number(areaM2) : null,
    roomsCount: rooms.length,
    wallsCount: walls.length,
    openingsCount: openings.length,
    furnitureCount: furniture.length,
    wallHeight,
    bioclimaticScore: audit?.score ?? null,
    glazingRatioPct: Number.isFinite(Number(glazingRatioPct)) ? Number(glazingRatioPct) : null,
    crossVentPct: Number.isFinite(Number(crossVentPct)) ? Number(crossVentPct) : null,
    crossVentilation: Number.isFinite(Number(crossVentPct)) ? Number(crossVentPct) >= 50 : Boolean(audit?.metrics?.crossVentilation),
    estimateTotalFcfa: Number.isFinite(Number(estTotalRaw)) ? Math.round(Number(estTotalRaw)) : null,
    estimatePerM2Fcfa: Number.isFinite(Number(estPerM2Raw)) ? Math.round(Number(estPerM2Raw)) : null,
    currency: est?.currency || 'FCFA',
    planVersion,
    hasStyleBible: Boolean(proj.styleBible && typeof proj.styleBible === 'object' && Object.keys(proj.styleBible).length),
    styleBibleName: styleBible?.paletteName || styleBible?.name || styleBible?.preset || '',
    styleBibleVersion,
    canonicalCamerasCount,
    totalAi,
    eligibleAi,
    blockedAi,
    staleAi,
    semanticFailedAi,
    goldenCount,
    recipeCount,
    videosCount: videos.length,
    hasHeroFilm
  };
}

function summarizeClientDecisions(rawSlug) {
  try {
    const channels = feedbackStore && typeof feedbackStore.listChannels === 'function'
      ? (feedbackStore.listChannels(PROJECTS, rawSlug) || [])
      : [];
    let openNotes = 0;
    let totalNotes = 0;
    let approved = 0;
    let changesRequested = 0;
    let pendingProposals = 0;
    const recentDecisions = [];
    for (const ch of channels.slice(0, 8)) {
      const chId = typeof ch === 'string' ? ch : (ch?.channel || ch?.id || '');
      if (!chId) continue;
      try {
        const opened = feedbackStore.open(PROJECTS, rawSlug, chId);
        const notes = Array.isArray(opened?.notes) ? opened.notes : [];
        totalNotes += notes.length;
        openNotes += notes.filter(n => n && n.status !== 'resolved' && n.resolved !== true).length;
      } catch { /* canal sans notes */ }
      try {
        const proposals = decisionStore && typeof decisionStore.list === 'function'
          ? (decisionStore.list(PROJECTS, rawSlug, chId) || [])
          : [];
        for (const p of proposals) {
          const st = String(p?.decision?.action || p?.status || 'pending').toLowerCase();
          if (st === 'approve' || st === 'approved') {
            approved += 1;
            recentDecisions.push(`${p.variant?.label || p.id || 'Proposition'} : approuvée`);
          } else if (st === 'request-changes' || st === 'changes_requested') {
            changesRequested += 1;
            recentDecisions.push(`${p.variant?.label || p.id || 'Proposition'} : modifications demandées`);
          } else {
            pendingProposals += 1;
          }
        }
      } catch { /* canal sans décisions */ }
    }
    return {
      channelsCount: channels.length,
      totalNotes,
      openNotes,
      approved,
      changesRequested,
      pendingProposals,
      recentDecisions: recentDecisions.slice(-4)
    };
  } catch {
    return null;
  }
}

function listOtherCabinetProjects(activeSlug, limit = 6) {
  try {
    if (!fs.existsSync(PROJECTS)) return [];
    const dirs = fs.readdirSync(PROJECTS, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.'))
      .map(d => d.name)
      .filter(name => name.toLowerCase() !== String(activeSlug || '').toLowerCase());
    const summaries = [];
    for (const dir of dirs) {
      if (summaries.length >= limit) break;
      try {
        const m = summarizeProjectMetrics(dir);
        if (m) summaries.push(m);
      } catch { /* ignore dossier invalide */ }
    }
    return summaries;
  } catch {
    return [];
  }
}

function buildAssistantProjectContext(slug, liveContext, isClientMode) {
  const lines = [];
  let projectName = '';
  let stats = null;
  let structured = {
    slug: slug || '',
    projectName: '',
    meta: {},
    rooms: [],
    audit: null,
    estimate: null,
    safety: null,
    reproducibility: null,
    clientDecisions: null,
    otherProjects: []
  };

  // Live Sync : si l'architecte travaille dans l'éditeur, on priorise l'état temps réel (non encore sauvegardé)
  const rawLive = (!isClientMode && liveContext && liveContext.liveProject && typeof liveContext.liveProject === 'object'
    && (Array.isArray(liveContext.liveProject.walls) || Array.isArray(liveContext.liveProject.rooms)))
    ? liveContext.liveProject
    : null;

  let diskProj = null;
  if (slug) {
    const projectFile = path.resolve(PROJECTS, slug, 'project.json');
    if (projectFile.startsWith(path.resolve(PROJECTS) + path.sep) && fs.existsSync(projectFile)) {
      try { diskProj = JSON.parse(fs.readFileSync(projectFile, 'utf8')); } catch { /* fichier projet illisible */ }
    }
  }

  const proj = rawLive
    ? {
        ...(diskProj || {}),
        ...rawLive,
        meta: { ...((diskProj && diskProj.meta) || {}), ...((rawLive && rawLive.meta) || {}) },
        config: { ...((diskProj && diskProj.config) || {}), ...((rawLive && rawLive.config) || {}) }
      }
    : diskProj;

  if (proj && typeof proj === 'object') {
    try {
      const meta = proj.meta && typeof proj.meta === 'object' ? proj.meta : {};
      projectName = String(meta.name || slug || 'Tracé en cours').slice(0, 120);
      structured.projectName = projectName;
      structured.meta = meta;
      if (rawLive) {
        lines.push('Synchronisation en direct (Live Sync) : les mesures, murs et pièces ci-dessous reflètent le tracé actif dans l’éditeur (y compris les éléments non encore enregistrés).');
      }
      lines.push(`Projet actif : ${projectName}${slug ? ` (slug: ${slug})` : ' (brouillon libre non encore enregistré)'}`);
      if (meta.subtitle) lines.push(`Sous-titre : ${String(meta.subtitle).slice(0, 180)}`);
      if (meta.location) lines.push(`Localisation : ${String(meta.location).slice(0, 140)}`);
      if (meta.phase) lines.push(`Phase : ${String(meta.phase).slice(0, 80)}`);
      if (meta.architect) lines.push(`Architecte : ${String(meta.architect).slice(0, 120)}`);
      if (!isClientMode || meta.clientVisible === true) {
        if (meta.client) lines.push(`Maître d’ouvrage : ${String(meta.client).slice(0, 120)}`);
      }
      if (meta.parti) lines.push(`Parti architectural : ${String(meta.parti).slice(0, 400)}`);
      if (meta.description) lines.push(`Description : ${String(meta.description).slice(0, 400)}`);

      const rooms = Array.isArray(proj.rooms) ? proj.rooms : [];
      const walls = Array.isArray(proj.walls) ? proj.walls : [];
      const openings = Array.isArray(proj.openings) && proj.openings.length
        ? proj.openings
        : walls.flatMap(w => (Array.isArray(w?.openings) ? w.openings : []));
      const furniture = Array.isArray(proj.furniture) ? proj.furniture : [];
      const wallHeight = Number(proj.config?.wallHeight || 2.8);
      const audit = BioclimaticAudit ? BioclimaticAudit.analyze(proj, { city: meta.location || undefined }) : null;
      const areaM2 = audit?.metrics?.habitableAreaM2 ?? audit?.metrics?.habitableM2 ?? null;
      const daylightPct = audit?.metrics?.daylightRatioPct ?? audit?.metrics?.glazingRatioPct ?? null;
      const crossVentPct = audit?.metrics?.crossVentPct ?? null;
      structured.audit = audit;
      structured.rooms = audit?.rooms?.length ? audit.rooms : rooms.map(r => ({ name: String(r?.name || 'Pièce'), areaM2: null }));
      stats = {
        walls: walls.length,
        openings: openings.length,
        rooms: rooms.length,
        furniture: furniture.length,
        areaM2,
        wallHeight,
        liveSync: Boolean(rawLive)
      };
      lines.push(`${rawLive ? 'Maquette en direct' : 'Maquette enregistrée'} : ${walls.length} murs (HSP ${wallHeight} m), ${openings.length} ouvertures, ${rooms.length} pièces, ${furniture.length} éléments de mobilier${areaM2 ? `, ~${areaM2} m² habitables` : ''}.`);
      if (audit?.rooms?.length) {
        const roomSummary = audit.rooms.slice(0, 16).map(r => `${r.name}${r.areaM2 ? ` (${r.areaM2} m²)` : ''}`).join(', ');
        lines.push(`Pièces : ${roomSummary}.`);
      } else if (rooms.length) {
        const roomSummary = rooms.slice(0, 16).map(r => String(r?.name || 'Pièce').slice(0, 40)).join(', ');
        lines.push(`Pièces : ${roomSummary}.`);
      }
      if (audit && !isClientMode) {
        lines.push(`Audit bioclimatique (${audit.city || 'climat local'}) : score ${audit.score}/100, ratio vitrage ${daylightPct ?? '—'} %, ventilation traversante : ${crossVentPct != null ? `${crossVentPct} %` : (audit.metrics?.crossVentilation ? 'oui' : 'à renforcer')}.`);
      }
      if (CostEstimate && typeof CostEstimate.estimate === 'function' && (!isClientMode || meta.budgetShared === true)) {
        try {
          const est = CostEstimate.estimate(proj);
          const estTotalVal = typeof est?.total === 'number' ? est.total : est?.total?.mid;
          const estPerM2Val = typeof est?.perM2 === 'number' ? est.perM2 : est?.perM2?.mid;
          if (est && Number.isFinite(Number(estTotalVal))) {
            structured.estimate = {
              ...est,
              totalVal: Number(estTotalVal),
              perM2Val: Number.isFinite(Number(estPerM2Val)) ? Number(estPerM2Val) : null
            };
            const unit = est.currency || 'FCFA';
            const topLots = Array.isArray(est.lots)
              ? est.lots.slice(0, 5).map(l => `${l.name || l.label}: ${Math.round(l.mid ?? l.total ?? l.amount ?? 0).toLocaleString('fr-FR')} ${unit}`).join(', ')
              : '';
            lines.push(`Estimation budgétaire indicative actuelle : ~${Math.round(Number(estTotalVal)).toLocaleString('fr-FR')} ${unit}${estPerM2Val ? ` (${Math.round(Number(estPerM2Val)).toLocaleString('fr-FR')} ${unit}/m²)` : ''}${topLots ? ` — Principaux lots : ${topLots}` : ''}.`);
          }
        } catch { /* estimation non calculable sur ce brouillon */ }
      }
      if (slug && !isClientMode) {
        try {
          const safety = evaluateAndResolveDocumentSafety(slug, { mode: 'audit' });
          if (safety && safety.ok) {
            structured.safety = safety;
            structured.reproducibility = safety.reproducibility || null;
            const bits = [];
            if (safety.missingCartouche.length) bits.push(`cartouche à compléter (${safety.missingCartouche.join(', ')})`);
            else bits.push('cartouche complet');
            if (safety.porteE.blockedAi > 0) bits.push(`Porte E : ${safety.porteE.blockedAi}/${safety.porteE.totalAi} rendu(s) IA non conforme(s)${safety.porteE.exposedBlockedAi ? ` dont ${safety.porteE.exposedBlockedAi} encore exposé(s) dans le catalogue/cahier` : ' (déjà mis en quarantaine)'}`);
            if (safety.apd) bits.push(`APD/Permis : ${safety.apd.readyCount}/${safety.apd.totalCount} pièces prêtes (${safety.apd.completeness}%)`);
            if (safety.compliance?.totalViolations || safety.compliance?.totalWarnings) {
              bits.push(`conformité PMR/RE2020/habitabilité : ${safety.compliance.totalViolations} écart(s), ${safety.compliance.totalWarnings} vigilance(s)`);
            }
            if (bits.length) lines.push(`Sécurité & préparation des documents PDF : ${bits.join(' · ')}.`);

            const rep = safety.reproducibility;
            if (rep) {
              const repBits = [
                `planVersion ${rep.planVersion || '—'}`,
                rep.hasStyleBible
                  ? `Bible de Style active (${rep.styleBibleName || 'personnalisée'}, v.${rep.styleBibleVersion || '—'})`
                  : 'Bible de Style non encore personnalisée',
                `rendus IA conformes : ${safety.porteE.eligibleAi}/${safety.porteE.totalAi}`,
                `Golden Set : ${rep.goldenCount} vue(s) de référence`,
                `recettes/seeds tracées : ${rep.recipeCount}/${safety.porteE.totalAi}`
              ];
              if (rep.staleAi > 0) repBits.push(`${rep.staleAi} rendu(s) IA OBSOLÈTE(S) suite à une modification du plan (plan_changed)`);
              if (rep.semanticFailedAi > 0) repBits.push(`${rep.semanticFailedAi} rendu(s) bloqué(s) par contrôle sémantique VLM 5 pts`);
              if (rep.hasHeroFilm) repBits.push(`film architectural HD MP4 prêt (${rep.videosCount} vidéo(s))`);
              lines.push(`Stabilité & Reproductibilité IA : ${repBits.join(' · ')}.`);
            }
          }
        } catch { /* audit sécurité non bloquant */ }

        // Décisions & retours Portail Client (réservé à l'architecte)
        const dec = summarizeClientDecisions(slug);
        if (dec && (dec.channelsCount > 0 || dec.totalNotes > 0 || dec.approved > 0 || dec.changesRequested > 0 || dec.pendingProposals > 0)) {
          structured.clientDecisions = dec;
          const dBits = [];
          if (dec.totalNotes > 0) dBits.push(`${dec.totalNotes} remarque(s) client (${dec.openNotes} ouverte(s))`);
          if (dec.approved > 0) dBits.push(`${dec.approved} proposition(s) approuvée(s)`);
          if (dec.changesRequested > 0) dBits.push(`${dec.changesRequested} demande(s) de modification`);
          if (dec.pendingProposals > 0) dBits.push(`${dec.pendingProposals} proposition(s) en attente`);
          if (dec.recentDecisions.length) dBits.push(`récentes : ${dec.recentDecisions.join('; ')}`);
          lines.push(`Portail Client & Validations : ${dBits.join(' · ')}.`);
        }
      }
    } catch { /* contexte projet partiel */ }
  }

  // Autres dossiers du cabinet (architecte uniquement) pour comparaisons multi-projets
  if (!isClientMode) {
    const others = listOtherCabinetProjects(slug, 6);
    if (others.length) {
      structured.otherProjects = others;
      const summaryLine = others.map(o => {
        const parts = [`${o.name} (slug: ${o.slug})`];
        if (o.habitableM2) parts.push(`${o.habitableM2} m²`);
        if (o.roomsCount) parts.push(`${o.roomsCount} p.`);
        if (o.estimateTotalFcfa) parts.push(`~${o.estimateTotalFcfa.toLocaleString('fr-FR')} ${o.currency}`);
        return parts.join(' · ');
      }).join(' | ');
      lines.push(`Autres dossiers du cabinet disponibles pour comparaison : ${summaryLine}.`);
    }
  }

  if (liveContext && typeof liveContext === 'object') {
    const safePage = String(liveContext.page || '').slice(0, 32);
    if (safePage) lines.push(`Vue active de l’utilisateur : ${safePage}`);
    if (liveContext.floor) lines.push(`Niveau affiché : ${String(liveContext.floor).slice(0, 40)}`);
    if (liveContext.tool) lines.push(`Outil actif : ${String(liveContext.tool).slice(0, 40)}`);
    if (liveContext.liveStats && typeof liveContext.liveStats === 'object') {
      const ls = liveContext.liveStats;
      const bits = [];
      if (ls.walls) bits.push(`${String(ls.walls).slice(0, 12)} murs`);
      if (ls.openings) bits.push(`${String(ls.openings).slice(0, 12)} ouvertures`);
      if (ls.rooms) bits.push(`${String(ls.rooms).slice(0, 12)} pièces`);
      if (ls.area) bits.push(`${String(ls.area).slice(0, 20)} habitables`);
      if (bits.length) lines.push(`État temps réel de l’éditeur : ${bits.join(', ')}.`);
    }
    if (!isClientMode && typeof liveContext.planGraph === 'string' && liveContext.planGraph.trim()) {
      lines.push(`Liaisons calculées depuis le plan (faits sûrs, à préférer à toute supposition) : ${liveContext.planGraph.replace(/\s+/g, ' ').trim().slice(0, 2400)}.`);
    }
  }

  return { text: lines.join('\n'), projectName, stats, structured };
}

function buildLocalDeterministicAssistantReply({ messages, slug, ctx, isClientMode }) {
  const lastUser = [...messages].reverse().find(m => m.role === 'user')?.text || '';
  const q = lastUser.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const s = ctx.structured || {};
  const stats = ctx.stats || {};
  const projLabel = ctx.projectName || slug || 'dossier actif';
  const lines = [];
  const actions = [];

  if (isClientMode) {
    lines.push(`**Synthèse locale — ${projLabel}** *(Mode Atelier hors connexion IA)*`);
    if (stats.areaM2 || stats.rooms) {
      lines.push(`- **Programme** : ${stats.rooms || 0} pièce(s), ~${stats.areaM2 || '—'} m² habitables, hauteur sous plafond ${stats.wallHeight || 2.8} m.`);
    }
    if (s.rooms?.length) {
      lines.push(`- **Pièces** : ${s.rooms.slice(0, 12).map(r => `${r.name}${r.areaM2 ? ` (${r.areaM2} m²)` : ''}`).join(', ')}.`);
    }
    if (s.meta?.budgetShared === true && s.estimate?.totalVal) {
      lines.push(`- **Enveloppe indicative** : ~${Math.round(s.estimate.totalVal).toLocaleString('fr-FR')} ${s.estimate.currency || 'FCFA'} (indicatif, sous réserve de validation par l’architecte).`);
    } else if (/budget|cout|prix|devis|fcfa/.test(q)) {
      lines.push('- **Budget** : l’enveloppe estimative est tenue par l’architecte et reste disponible sur demande.');
    }
    lines.push('\n*Les chiffres et observations ci-dessus sont calculés directement depuis la maquette active et restent soumis à validation de votre architecte.*');
    return lines.join('\n');
  }

  // Architect deterministic intents
  if (/compar|versus|\bvs\b|difference|serena.*veranda|veranda.*serena/.test(q)) {
    const others = s.otherProjects || [];
    const targetOther = others.find(o => q.includes(o.slug.toLowerCase()) || q.includes(o.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase())) || others[0];
    lines.push(`**Comparaison de dossiers du cabinet** *(Mode Atelier Local)*`);
    if (slug && targetOther) {
      const cur = summarizeProjectMetrics(slug);
      if (cur) {
        lines.push(`- **${cur.name}** : ${cur.habitableM2 ?? '—'} m² · ${cur.roomsCount} pièces · score bioclimatique ${cur.bioclimaticScore ?? '—'}/100 · budget ~${cur.estimateTotalFcfa ? `${cur.estimateTotalFcfa.toLocaleString('fr-FR')} ${cur.currency}` : '—'}.`);
        lines.push(`- **${targetOther.name}** : ${targetOther.habitableM2 ?? '—'} m² · ${targetOther.roomsCount} pièces · score bioclimatique ${targetOther.bioclimaticScore ?? '—'}/100 · budget ~${targetOther.estimateTotalFcfa ? `${targetOther.estimateTotalFcfa.toLocaleString('fr-FR')} ${targetOther.currency}` : '—'}.`);
        actions.push(`[[ACTION:compare_projects:${slug},${targetOther.slug}|Tableau comparatif ${cur.name} vs ${targetOther.name}]]`);
      }
    } else {
      lines.push('Ouvrez un dossier ou précisez deux projets du cabinet pour lancer le tableau comparatif complet.');
      actions.push('[[ACTION:open_index|Ouvrir l’index des dossiers]]');
    }
  } else if (/repro|stabilit|style\s*bible|bible|golden|semanti|vlm|canonique|obsolete|perime|seed/.test(q)) {
    const rep = s.reproducibility;
    const pe = s.safety?.porteE;
    lines.push(`**Audit Stabilité & Reproductibilité IA — ${projLabel}** *(Mode Atelier Local)*`);
    if (rep && pe) {
      lines.push(`- **Version géométrique (` + '`planVersion`' + `)** : ${rep.planVersion || '—'}`);
      lines.push(`- **Bible de Style** : ${rep.hasStyleBible ? `${rep.styleBibleName || 'Personnalisée'} (v.${rep.styleBibleVersion || '—'})` : 'Non encore définie'}`);
      lines.push(`- **Rendus IA Porte E** : ${pe.eligibleAi}/${pe.totalAi} conforme(s), ${rep.staleAi} obsolète(s) après modif plan, ${rep.semanticFailedAi} bloqué(s) VLM 5 pts`);
      lines.push(`- **Traçabilité** : ${rep.goldenCount} ancre(s) Golden Set · ${rep.canonicalCamerasCount || 0} caméra(s) canonique(s) · ${rep.recipeCount}/${pe.totalAi} recette(s) & seed(s) enregistrées`);
    } else {
      lines.push('Aucun audit de reproductibilité disponible sur un brouillon non enregistré : sauvegardez d’abord le dossier.');
    }
    actions.push('[[ACTION:open_ai_studio:repro|Ouvrir Stabilité & Reproductibilité]]');
    actions.push('[[ACTION:run_semantic_check|Lancer contrôle VLM 5 points]]');
    actions.push('[[ACTION:capture_canonical_suite|Capturer les caméras canoniques 3D]]');
    actions.push('[[ACTION:resolve_document_safety|Appliquer Porte E & cartouche]]');
  } else if (/dxf|autocad|archicad|cao|vecto/.test(q)) {
    lines.push(`**Import / Export CAO (DXF & PDF Vectoriel) — ${projLabel}** *(Mode Atelier Local)*`);
    lines.push('- Importez directement un plan ASCII `.dxf` (hors ligne, 0 $) ou extrayez un plan PDF vectoriel dans l’éditeur 2D/3D.');
    actions.push('[[ACTION:import_dxf|Importer un plan DXF]]');
    actions.push('[[ACTION:export_dxf|Exporter le plan en DXF]]');
    actions.push('[[ACTION:open_vector_pdf|Extraction Vectoriel PDF]]');
  } else if (/pv|validation|decision|client|portail|retour|remarque/.test(q)) {
    const dec = s.clientDecisions;
    lines.push(`**Suivi Portail Client & PV de validation — ${projLabel}** *(Mode Atelier Local)*`);
    if (dec) {
      lines.push(`- **Canaux actifs** : ${dec.channelsCount} · **Remarques** : ${dec.totalNotes} (${dec.openNotes} ouverte(s))`);
      lines.push(`- **Décisions** : ${dec.approved} approuvée(s), ${dec.changesRequested} demande(s) de modification, ${dec.pendingProposals} en attente.`);
    } else {
      lines.push('- Aucune décision client enregistrée pour le moment sur ce dossier.');
    }
    actions.push('[[ACTION:export_validation_pv|Éditer le PV de validation PDF]]');
    actions.push('[[ACTION:open_annotations|Ouvrir les annotations client]]');
    actions.push('[[ACTION:open_meeting|Passer en mode Réunion client]]');
  } else if (/film|video|animation|cinema|mp4/.test(q)) {
    const rep = s.reproducibility;
    lines.push(`**Films architecturaux & Visite cinéma — ${projLabel}** *(Mode Atelier Local)*`);
    lines.push(rep?.hasHeroFilm
      ? `- Un film architectural HD MP4 est déjà prêt dans la galerie du dossier (${rep.videosCount} vidéo(s)).`
      : '- Aucun film MP4 détecté pour l’instant : vous pouvez lancer un rendu vidéo ou une transition Studio IA.');
    actions.push('[[ACTION:play_hero_film|Lire le film architectural HD]]');
    actions.push('[[ACTION:open_ai_studio:transition|Studio IA · Transition Vidéo]]');
    actions.push('[[ACTION:open_ai_studio:voiceover|Studio IA · Voix Off]]');
  } else if (/budget|devis|cout|fcfa|prix|chiffr|estim|metre|excel/.test(q)) {
    lines.push(`**Métré & Estimation budgétaire — ${projLabel}** *(Mode Atelier Local)*`);
    if (s.estimate && Number.isFinite(s.estimate.totalVal)) {
      const unit = s.estimate.currency || 'FCFA';
      lines.push(`- **Total estimatif** : ~${Math.round(s.estimate.totalVal).toLocaleString('fr-FR')} ${unit}${s.estimate.perM2Val ? ` (${Math.round(s.estimate.perM2Val).toLocaleString('fr-FR')} ${unit}/m²)` : ''}`);
      if (Array.isArray(s.estimate.lots)) {
        for (const l of s.estimate.lots.slice(0, 6)) {
          lines.push(`- ${l.name || l.label} : ${Math.round(l.mid ?? l.total ?? l.amount ?? 0).toLocaleString('fr-FR')} ${unit}`);
        }
      }
    } else {
      lines.push('- Estimation indisponible tant qu’aucune pièce n’est définie sur la maquette.');
    }
    actions.push('[[ACTION:generate_estimate|Ouvrir Métré & Devis FCFA / Excel]]');
    actions.push('[[ACTION:create_ab_variants|Créer Variantes A / B chiffrées]]');
  } else if (/securit|cartouche|porte\s*e|pdf|aps|apd|permis|livrable|cahier|catalogue/.test(q)) {
    const safety = s.safety;
    lines.push(`**Contrôle Sécurité & Livrables PDF — ${projLabel}** *(Mode Atelier Local)*`);
    if (safety) {
      lines.push(`- **Cartouche** : ${safety.missingCartouche.length ? `champs manquants (${safety.missingCartouche.join(', ')})` : 'complet'}`);
      lines.push(`- **Porte E** : ${safety.porteE.eligibleAi}/${safety.porteE.totalAi} rendu(s) IA conforme(s)${safety.porteE.blockedAi ? ` (${safety.porteE.blockedAi} bloqué(s))` : ''}`);
      if (safety.apd) lines.push(`- **APD / Permis** : ${safety.apd.readyCount}/${safety.apd.totalCount} pièces prêtes (${safety.apd.completeness} %)`);
    } else {
      lines.push('- Enregistrez le dossier pour exécuter l’audit complet Porte E & Cartouche.');
    }
    actions.push('[[ACTION:resolve_document_safety|Sécuriser PDF (Porte E & cartouche)]]');
    actions.push('[[ACTION:generate_aps|Générer APS Auto PDF]]');
    actions.push('[[ACTION:generate_catalog|Catalogue Premium PDF]]');
    actions.push('[[ACTION:compose_planbook|Cahier de plans A3]]');
  } else if (/bioclim|conform|pmr|re2020|ventilation|vitrage|soleil|cctp|therm/.test(q)) {
    lines.push(`**Audit Bioclimatique & Conformité — ${projLabel}** *(Mode Atelier Local)*`);
    if (s.audit) {
      lines.push(`- **Score bioclimatique** (${s.audit.city || 'climat local'}) : ${s.audit.score}/100`);
      lines.push(`- **Ratio vitrage** : ${s.audit.metrics?.daylightRatioPct ?? s.audit.metrics?.glazingRatioPct ?? '—'} % · **Ventilation traversante** : ${s.audit.metrics?.crossVentPct != null ? `${s.audit.metrics.crossVentPct} %` : (s.audit.metrics?.crossVentilation ? 'oui' : 'à renforcer')}`);
    }
    if (s.safety?.compliance) {
      lines.push(`- **Conformité PMR / habitabilité** : ${s.safety.compliance.totalViolations} écart(s), ${s.safety.compliance.totalWarnings} vigilance(s).`);
    }
    actions.push('[[ACTION:autofix_compliance|Corriger automatiquement PMR / HSP]]');
    actions.push('[[ACTION:open_ai_studio:bioclimatic|Studio IA · Bioclimatique & CCTP]]');
    actions.push('[[ACTION:run_bioclimatic|Analyser le confort bioclimatique]]');
  } else if (/hauteur|hsp|pergola|fenetre|porte|agrandi|ajoute|modifi|renomme|toiture/.test(q)) {
    lines.push(`**Modification directe de la maquette — ${projLabel}** *(Mode Atelier Local)*`);
    lines.push(`Je peux préparer un aperçu chiffré de cette modification géométrique avec sauvegarde automatique de révision et retour arrière Ctrl+Z.`);
    const cleanParam = lastUser.replace(/[\[\]|]/g, ' ').trim().slice(0, 120);
    actions.push(`[[ACTION:apply_plan_patch:${cleanParam}|Préparer le patch géométrique]]`);
    actions.push('[[ACTION:save_revision:Avant modification|Créer une révision datée]]');
  } else {
    lines.push(`**Synthèse temps réel — ${projLabel}** *(Mode Atelier Local — réponses IA cloud disponibles dès qu’une clé GEMINI_API_KEY est active)*`);
    if (stats.walls || stats.rooms) {
      lines.push(`- **Maquette** : ${stats.walls || 0} murs (HSP ${stats.wallHeight || 2.8} m), ${stats.openings || 0} ouvertures, ${stats.rooms || 0} pièces, ~${stats.areaM2 || '—'} m² habitables.`);
    }
    if (s.estimate && Number.isFinite(s.estimate.totalVal)) {
      lines.push(`- **Estimation FCFA** : ~${Math.round(s.estimate.totalVal).toLocaleString('fr-FR')} ${s.estimate.currency || 'FCFA'}.`);
    }
    if (s.reproducibility) {
      lines.push(`- **Reproductibilité IA** : planVersion ${s.reproducibility.planVersion || '—'} · ${s.safety?.porteE?.eligibleAi ?? 0}/${s.safety?.porteE?.totalAi ?? 0} rendu(s) conforme(s)${s.reproducibility.staleAi ? ` · ${s.reproducibility.staleAi} obsolète(s)` : ''}.`);
    }
    actions.push('[[ACTION:resolve_document_safety|Sécuriser les PDF (Porte E)]]');
    actions.push('[[ACTION:open_ai_studio:repro|Studio IA · Reproductibilité]]');
    actions.push('[[ACTION:generate_estimate|Métré & Devis FCFA]]');
    if (s.otherProjects?.length && slug) {
      actions.push(`[[ACTION:compare_projects:${slug},${s.otherProjects[0].slug}|Comparer avec ${s.otherProjects[0].name}]]`);
    }
  }

  return `${lines.join('\n')}${actions.length ? `\n\n${actions.slice(0, 4).join('\n')}` : ''}`;
}

function sendAssistantLocalFallback(res, { wantsStream, slug, ctx, isClientMode, messages, fallbackReason }) {
  const text = buildLocalDeterministicAssistantReply({ messages, slug, ctx, isClientMode });
  const metaPayload = {
    model: 'atelier-local',
    fallback: true,
    fallbackReason: fallbackReason || 'local_mode',
    project: slug || null,
    projectName: ctx.projectName || null,
    mode: isClientMode ? 'client' : 'architect',
    stats: ctx.stats
  };
  if (!wantsStream) {
    return sendJson(res, 200, { ok: true, text, ...metaPayload });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(`event: meta\ndata: ${JSON.stringify(metaPayload)}\n\n`);
  res.write(`event: chunk\ndata: ${JSON.stringify({ text })}\n\n`);
  res.write(`event: done\ndata: ${JSON.stringify({ ok: true, model: 'atelier-local', fallback: true })}\n\n`);
  if (!res.writableEnded) res.end();
}

function aiAssistant(req, res, access) {
  readBody(req, res, 8 * 1024 * 1024, async body => {
    const isClientMode = Boolean(portal.enabled && access?.session?.role !== 'architect');
    const requestedRaw = String(body?.project || '').trim();
    let slug = '';

    if (isClientMode) {
      const allowedSlug = String(access?.session?.project || '').trim();
      if (requestedRaw && requestedRaw.toLowerCase() !== allowedSlug.toLowerCase()) {
        return sendJson(res, 403, { error: 'Accès non autorisé à ce projet.' });
      }
      slug = allowedSlug;
    } else if (requestedRaw) {
      try { slug = projectSlug(requestedRaw); }
      catch { return sendJson(res, 400, { error: 'Identifiant de projet invalide.' }); }
    }

    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const cleanedMessages = messages
      .slice(-24)
      .map(m => ({
        role: m && m.role === 'model' ? 'model' : 'user',
        text: String(m && (m.text ?? m.content) || '').trim().slice(0, 4000)
      }))
      .filter(m => m.text.length > 0);

    if (!cleanedMessages.length) {
      return sendJson(res, 400, { error: 'Veuillez saisir un message.' });
    }

    let imageDataUrl = '';
    if (body && typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim()) {
      const candidate = body.imageDataUrl.trim();
      if (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(candidate)) {
        return sendJson(res, 400, { error: 'Capture visuelle invalide (PNG, JPEG ou WebP requis).' });
      }
      imageDataUrl = candidate;
    }

    const ctx = buildAssistantProjectContext(slug, body?.liveContext, isClientMode);
    const wantsStream = body?.stream !== false;

    // Mode Atelier Local déterministe si GEMINI_API_KEY absente (jamais de mur 401 bloquant)
    if (!geminiClient || !geminiClient.isConfigured(ROOT)) {
      return sendAssistantLocalFallback(res, {
        wantsStream,
        slug,
        ctx,
        isClientMode,
        messages: cleanedMessages,
        fallbackReason: 'missing_api_key'
      });
    }

    const rolePrompt = isClientMode
      ? [
          'Tu es l’assistant architectural d’ArchiCam Studio en mode Portail Client (lecture seule).',
          'Tu réponds avec clarté, chaleur et précision en français aux questions du maître d’ouvrage sur son projet (pièces, surfaces, matériaux, confort, lumière, étapes).',
          'Ne révèle aucune donnée interne confidentielle et précise toujours que les chiffres ou suggestions restent indicatifs et soumis à validation de l’architecte.',
          'Le budget n’est communiqué que si le partage est activé sur le dossier ; sinon, indique simplement que l’enveloppe est tenue par l’architecte et reste disponible sur demande.'
        ].join(' ')
      : [
          'Tu es l’assistant architectural expert d’ArchiCam Studio, copilote d’un cabinet d’architecture contemporaine en contexte tropical / Cameroun (devis en FCFA, confort bioclimatique, conformité PMR/habitabilité).',
          'Tu réponds en français clair, structuré et concis (listes courtes, chiffres précis, recommandations concrètes et immédiatement exploitables).',
          'Tu t’appuies toujours sur les données réelles du projet transmises ci-dessous (surfaces, pièces, audit bioclimatique, estimation FCFA, Bible de Style, reproductibilité IA, décisions client, autres dossiers du cabinet) sans inventer de mesures absentes. Pour les simulations « Et si… » (budget, surfaces, matériaux), donne une fourchette réaliste argumentée par poste.',
          'Si une capture du plan 2D, de la vue 3D ou une photo d’inspiration/croquis est jointe, analyse-la visuellement et propose des adaptations concrètes au projet.',
          'Sur une consigne de sécurité, conformité, reproductibilité IA ou contrôle avant export PDF : propose immédiatement l’action resolve_document_safety qui sécurise tout ce que le dispositif autorise (synchronisation réelle du profil cabinet, assainissement des métadonnées et confidentialité client, mise en quarantaine automatique Porte E des rendus IA non conformes ou obsolètes après modification du plan) SANS jamais inventer de champs légaux (client, localisation, phase, indice, date) ni contourner le verrou Porte E. Si l’architecte demande explicitement une phase, un indice, la date du jour ou le masquage client, propose set_cartouche avec les paramètres exacts (ex. [[ACTION:set_cartouche:phase=APD,revision=B,issueDate=today|Appliquer APD · Indice B]]). Signale clairement ce qui reste à valider par l’architecte.',
          'Quand une ou plusieurs actions directes dans l’application aident immédiatement l’architecte, propose 1 à 4 boutons en toute fin de réponse avec la syntaxe STRICTE [[ACTION:id|Libellé court]] ou [[ACTION:id:param|Libellé court]] uniquement parmi ces identifiants autorisés :',
          '- Conception générative & chaîne complète (sans plan importé) : run_studio_pipeline (orchestrateur complet : conception directe dans l’éditeur 2D/3D → meublage auto → conformité PMR/RE2020 & notice → enregistrement → contrôle sécurité & cartouche → APS Auto PDF + Devis estimatif FCFA (PDF cartouché + classeur Excel) + Cahier de plans A3 + Catalogue Premium PDF + Dossier APD/Permis ; param optionnel: brief court), generate_plan_brief (param: brief court, ex. Villa 140 m2 3 chambres veranda), apply_plan_patch (param: modification concrète, ex. Passe la hauteur sous plafond à 3.10 m ou Ajoute une pergola 4x3 m), autofix_compliance (correction automatique PMR 0.90m / HSP 2.50m / RE2020 1/6 vitrage), inject_editorial_brief (rédaction et injection du sous-titre, parti architectural et description dans le dossier), create_ab_variants (création automatique de Variantes A et B chiffrées en FCFA).',
          '- Studio IA (7 onglets) & Stabilité / Reproductibilité IA : open_ai_studio (param: site|inpaint|transition|voiceover|pano360|bioclimatic|repro), sync_style_bible (afficher/synchroniser la Bible de Style du dossier), run_semantic_check (contrôle VLM 5 points anti-hallucination sur le dernier rendu IA), capture_canonical_suite (préflight & shoot des caméras canoniques 3D).',
          '- Documents, BIM, CAO DXF & conformité : resolve_document_safety, set_cartouche (param: phase=ESQ|APS|APD|PC|DCE|EXE, revision=A, issueDate=today|YYYY-MM-DD, clientVisible=true|false, budgetShared=true|false), generate_aps, generate_apd, generate_catalog, generate_tech_drawings, generate_estimate, export_validation_pv (PV de validation client PDF), import_dxf, export_dxf, export_ifc, export_gbxml, run_compliance, run_bioclimatic, run_structural, compose_planbook, print_planbook, export_json, open_project_info, open_deliverables.',
          '- Dossier, multi-projets, variantes & collaboration : compare_projects (param: slugA,slugB pour tableau comparatif chiffré entre 2 dossiers du cabinet), open_revisions, save_revision (param optionnel: libellé court), compare_versions, open_variants, generate_variants, open_annotations, open_cabinet, open_meeting, save_project, open_index.',
          '- Visite 3D, ambiances & cinéma : set_ambiance (param: origin|pierre-chaux|beton-bois|villa-tropicale), set_finish (param: floor=oak|tile|concrete, facade=plaster|timber|stone), set_solar_hour (param: 7..20 ex. 8, 13, 17, 20), toggle_solar_play, toggle_night, toggle_section_3d, toggle_explode_3d, toggle_timelapse_4d, toggle_clearances, toggle_plan_compare, toggle_present_mode, open_gallery, open_sublimate, play_hero_film (lire le film architectural HD MP4 du dossier), export_video, export_ai_sequence, open_bioclimatic, view_3d.',
          '- Éditeur 2D/3D : set_floor (param: 0 ou 1), select_tool (param: select|calibrate|wall-ext|wall-int|door|window|open|room-auto|room|room-poly|column|slab|stairwell|pergola|furniture|camera|annotate|measure), editor_undo, editor_redo, load_template (param: villa-f4|studio|villa-serena), open_ai_read, open_vector_pdf, open_plan_cleanup, auto_furnish, view_split, view_2d.'
        ].join(' ');

    const question = [...cleanedMessages].reverse().find(m => m.role === 'user');
    const drawingRules = isClientMode ? '' : DrawingKnowledge.forQuestion(question?.content || question?.text);
    const role = drawingRules ? `${rolePrompt}\n\n${drawingRules}` : rolePrompt;
    const systemInstruction = ctx.text
      ? `${role}\n\nContexte réel de l’atelier :\n${ctx.text}`
      : role;

    if (!wantsStream) {
      try {
        const result = await geminiClient.streamAssistantChat({
          messages: cleanedMessages,
          systemInstruction,
          imageDataUrl,
          rootDir: ROOT
        });
        return sendJson(res, 200, {
          ok: true,
          text: result.text,
          model: result.model,
          project: slug || null,
          projectName: ctx.projectName || null,
          mode: isClientMode ? 'client' : 'architect',
          stats: ctx.stats
        });
      } catch {
        return sendAssistantLocalFallback(res, {
          wantsStream: false,
          slug,
          ctx,
          isClientMode,
          messages: cleanedMessages,
          fallbackReason: 'upstream_unavailable'
        });
      }
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    const sendEvent = (event, data) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('meta', {
      model: geminiClient.TEXT_MODEL,
      project: slug || null,
      projectName: ctx.projectName || null,
      mode: isClientMode ? 'client' : 'architect',
      stats: ctx.stats
    });

    let streamedAny = false;
    try {
      const result = await geminiClient.streamAssistantChat({
        messages: cleanedMessages,
        systemInstruction,
        imageDataUrl,
        rootDir: ROOT,
        onChunk: piece => {
          streamedAny = true;
          sendEvent('chunk', { text: piece });
        }
      });
      sendEvent('done', { ok: true, model: result.model });
    } catch (err) {
      if (!streamedAny) {
        const fallbackText = buildLocalDeterministicAssistantReply({
          messages: cleanedMessages,
          slug,
          ctx,
          isClientMode
        });
        sendEvent('meta', {
          model: 'atelier-local',
          fallback: true,
          fallbackReason: 'upstream_unavailable',
          project: slug || null,
          projectName: ctx.projectName || null,
          mode: isClientMode ? 'client' : 'architect',
          stats: ctx.stats
        });
        sendEvent('chunk', { text: fallbackText });
        sendEvent('done', { ok: true, model: 'atelier-local', fallback: true });
      } else {
        sendEvent('error', {
          error: err.message || 'Erreur lors de la génération de la réponse.',
          status: err.statusCode || 502
        });
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
  });
}

// --- LECTURE VOCALE D'UNE RÉPONSE ASSISTANT (GEMINI TTS WAV) ---
function aiAssistantTts(req, res) {
  readBody(req, res, 32 * 1024, async body => {
    const rawText = String(body?.text || '')
      .replace(/\[\[ACTION:[^\]]+\]\]/g, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/[#`_*]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 2200);
    if (!rawText) return sendJson(res, 400, { error: 'Texte requis pour la lecture vocale.' });
    if (!geminiClient || !geminiClient.isConfigured(ROOT)) {
      return sendJson(res, 401, { error: 'Clé GEMINI_API_KEY requise sur le serveur pour la voix Gemini.' });
    }
    try {
      const voiceName = String(body?.voiceName || 'Charon');
      const { wavBuffer } = await geminiClient.generateSpeechWav({
        text: rawText,
        voiceName,
        style: 'Voix d’architecte française posée, claire, précise et chaleureuse.'
      });
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wavBuffer.length),
        'Cache-Control': 'no-store'
      });
      res.end(wavBuffer);
    } catch (err) {
      return sendJson(res, err.statusCode || 502, { error: err.message || 'Lecture vocale indisponible.' });
    }
  });
}

// --- MÉMOIRE PERSISTANTE PAR DOSSIER DU COPILOTE (ARCHITECTE UNIQUEMENT) ---
function assistantHistoryApi(req, res, urlPath, access = {}) {
  if (portal.enabled && access?.session?.role !== 'architect') {
    return sendJson(res, 403, { error: 'L’historique persistant du copilote est réservé à l’architecte.' });
  }
  const match = /^\/api\/projects\/([^/]+)\/assistant-history$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Route introuvable.' });
  let slug = '';
  try { slug = projectSlug(match[1]); }
  catch { return sendJson(res, 400, { error: 'Identifiant de projet invalide.' }); }

  const projectDir = path.resolve(PROJECTS, slug);
  const projectFile = path.resolve(projectDir, 'project.json');
  const historyFile = path.resolve(projectDir, 'assistant-history.json');
  const baseDir = path.resolve(PROJECTS) + path.sep;
  if (!projectFile.startsWith(baseDir) || !historyFile.startsWith(baseDir) || !fs.existsSync(projectFile)) {
    return sendJson(res, 404, { error: 'Dossier projet introuvable.' });
  }

  if (req.method === 'GET') {
    if (!fs.existsSync(historyFile)) {
      return sendJson(res, 200, { ok: true, slug, updatedAt: null, messages: [] });
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
      const msgs = Array.isArray(parsed?.messages) ? parsed.messages.slice(-40) : [];
      return sendJson(res, 200, { ok: true, slug, updatedAt: parsed?.updatedAt || null, messages: msgs });
    } catch {
      return sendJson(res, 200, { ok: true, slug, updatedAt: null, messages: [] });
    }
  }

  if (req.method === 'PUT' || req.method === 'POST') {
    return readBody(req, res, 512 * 1024, body => {
      const rawMsgs = Array.isArray(body?.messages) ? body.messages : null;
      if (!rawMsgs) return sendJson(res, 400, { error: 'Tableau messages requis.' });
      const cleaned = rawMsgs
        .slice(-40)
        .filter(m => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim())
        .map(m => ({
          role: m.role === 'model' ? 'model' : 'user',
          text: String(m.text).trim().slice(0, 6000)
        }));
      const payload = {
        version: 1,
        slug,
        updatedAt: new Date().toISOString(),
        messages: cleaned
      };
      atomicFile(historyFile, JSON.stringify(payload, null, 2));
      return sendJson(res, 200, { ok: true, slug, count: cleaned.length, updatedAt: payload.updatedAt });
    });
  }

  if (req.method === 'DELETE') {
    try {
      if (fs.existsSync(historyFile)) fs.unlinkSync(historyFile);
      return sendJson(res, 200, { ok: true, slug, cleared: true });
    } catch {
      return sendJson(res, 500, { error: 'Impossible de réinitialiser l’historique.' });
    }
  }

  return sendJson(res, 405, { error: 'Méthode non autorisée.' });
}

module.exports = { summarizeProjectMetrics, summarizeClientDecisions, listOtherCabinetProjects, buildAssistantProjectContext, buildLocalDeterministicAssistantReply, sendAssistantLocalFallback, aiAssistant, aiAssistantTts, assistantHistoryApi };
