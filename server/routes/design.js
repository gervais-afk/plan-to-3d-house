// Moteur de conception (architecte) : plan depuis un brief, patch en langage naturel, autocorrection, brief éditorial, variantes A/B.
const fs = require('fs');
const path = require('path');
const variantsStore = require('../variantsStore');
const geminiClient = require('../geminiClient');
const aiDesignEngine = require('../aiDesignEngine');
const CostEstimate = require('../../js/costEstimate');
const { ensureProjectMedia, readProjectJsonSafe, ROOT, PROJECTS, portal } = require('../context');
const { readBody, atomicFile, sendJson } = require('../http');

// --- CONCEPTION GÉNÉRATIVE SANS PLAN, PATCH NATUREL, AUTO-FIX PMR/RE2020, ÉDITORIAL & VARIANTES A/B ---
function requireArchitectDesignEngine(res, access) {
  if (portal.enabled && access?.session?.role !== 'architect') {
    sendJson(res, 403, { error: 'Cette action de conception est réservée à l’architecte.' });
    return false;
  }
  if (!aiDesignEngine) {
    sendJson(res, 503, { error: 'Moteur de conception IA indisponible.' });
    return false;
  }
  return true;
}

function aiGeneratePlan(req, res, access = {}) {
  if (!requireArchitectDesignEngine(res, access)) return;
  return readBody(req, res, 64 * 1024, async body => {
    try {
      const brief = String(body?.brief || '').trim();
      const result = await aiDesignEngine.generatePlanFromBrief(brief, { geminiClient, rootDir: ROOT });
      let savedSlug = null;
      if (body?.saveAsNew === true) {
        const rawCandidate = String(body?.slug || result.project?.meta?.slug || 'projet-ia')
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48) || 'projet-ia';
        let finalSlug = rawCandidate;
        let idx = 2;
        while (fs.existsSync(path.join(PROJECTS, finalSlug, 'project.json')) && idx < 99) {
          finalSlug = `${rawCandidate.slice(0, 44)}-${idx++}`;
        }
        const dir = path.resolve(PROJECTS, finalSlug);
        if (!dir.startsWith(path.resolve(PROJECTS) + path.sep)) {
          return sendJson(res, 400, { error: 'Identifiant de dossier invalide.' });
        }
        result.project.meta = { ...(result.project.meta || {}), slug: finalSlug };
        fs.mkdirSync(dir, { recursive: true });
        ensureProjectMedia(finalSlug);
        atomicFile(path.join(dir, 'project.json'), JSON.stringify(result.project, null, 2));
        savedSlug = finalSlug;
      }
      return sendJson(res, 200, { ...result, savedSlug });
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message || 'Génération de plan impossible.' });
    }
  });
}

function aiPlanPatch(req, res, access = {}) {
  if (!requireArchitectDesignEngine(res, access)) return;
  return readBody(req, res, 4 * 1024 * 1024, async body => {
    try {
      const instruction = String(body?.instruction || '').trim();
      let baseProject = (body?.project && typeof body.project === 'object' && Array.isArray(body.project.walls))
        ? body.project
        : null;
      if (!baseProject && body?.slug) {
        const { projectFile } = readProjectJsonSafe(body.slug);
        // La révision porte sur le JSON persistant exact, pas sur une migration en mémoire.
        baseProject = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
      }
      if (!baseProject) {
        return sendJson(res, 400, { error: 'Aucun plan actif trouvé pour appliquer cette modification.' });
      }
      const result = await aiDesignEngine.computeNaturalLanguagePatch(baseProject, instruction, { geminiClient, rootDir: ROOT });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message || 'Modification du plan impossible.' });
    }
  });
}

function complianceAutofixApi(req, res, urlPath, access = {}) {
  if (!requireArchitectDesignEngine(res, access)) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  const match = /^\/api\/projects\/([^/]+)\/compliance-autofix$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Route introuvable.' });
  return readBody(req, res, 4 * 1024 * 1024, body => {
    try {
      const { slug, projectFile, project: diskProject } = readProjectJsonSafe(match[1]);
      const baseProject = (body?.project && typeof body.project === 'object' && Array.isArray(body.project.walls))
        ? body.project
        : diskProject;
      const result = aiDesignEngine.computeComplianceAutoFix(baseProject);
      let persisted = false;
      if (body?.apply === true && result.fixedCount > 0) {
        atomicFile(projectFile, JSON.stringify(result.patchedProject, null, 2));
        persisted = true;
      }
      return sendJson(res, 200, { ...result, slug, persisted });
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message || 'Correction PMR/RE2020 impossible.' });
    }
  });
}

function editorialBriefApi(req, res, urlPath, access = {}) {
  if (!requireArchitectDesignEngine(res, access)) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  const match = /^\/api\/projects\/([^/]+)\/editorial-brief$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Route introuvable.' });
  return readBody(req, res, 2 * 1024 * 1024, async body => {
    try {
      const { slug, projectFile, project: diskProject } = readProjectJsonSafe(match[1]);
      const sourceProject = (body?.project && typeof body.project === 'object' && Array.isArray(body.project.rooms))
        ? { ...diskProject, ...body.project, meta: { ...(diskProject.meta || {}), ...(body.project.meta || {}) } }
        : diskProject;
      const mode = body?.mode === 'apply' ? 'apply' : 'preview';
      let draft;
      let source = 'user-confirmed';
      if (mode === 'apply' && body?.draft && typeof body.draft === 'object') {
        draft = {
          subtitle: String(body.draft.subtitle || '').trim().slice(0, 180),
          parti: String(body.draft.parti || '').trim().slice(0, 900),
          description: String(body.draft.description || '').trim().slice(0, 1400)
        };
      } else {
        const gen = await aiDesignEngine.generateEditorialBrief(sourceProject, {
          geminiClient,
          rootDir: ROOT,
          tone: String(body?.tone || 'architectural').slice(0, 40)
        });
        draft = gen.draft;
        source = gen.source;
      }
      if (!draft.subtitle && !draft.parti && !draft.description) {
        return sendJson(res, 400, { error: 'Brouillon éditorial vide.' });
      }
      let applied = false;
      if (mode === 'apply') {
        // N'injecte QUE les champs éditoriaux (jamais client, localisation, phase, indice ou date).
        // Relu juste avant l'écriture : l'appel IA a pu durer et le dossier être enregistré entre-temps.
        const { project: latest } = readProjectJsonSafe(slug);
        if (!latest.meta || typeof latest.meta !== 'object') latest.meta = {};
        if (draft.subtitle) latest.meta.subtitle = draft.subtitle;
        if (draft.parti) latest.meta.parti = draft.parti;
        if (draft.description) latest.meta.description = draft.description;
        atomicFile(projectFile, JSON.stringify(latest, null, 2));
        applied = true;
      }
      return sendJson(res, 200, { ok: true, slug, mode, applied, source, draft });
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message || 'Rédaction éditoriale impossible.' });
    }
  });
}

function generateAbVariantsApi(req, res, urlPath, access = {}) {
  if (!requireArchitectDesignEngine(res, access)) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  const match = /^\/api\/projects\/([^/]+)\/generate-ab-variants$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Route introuvable.' });
  if (!variantsStore || typeof variantsStore.save !== 'function') {
    return sendJson(res, 503, { error: 'Gestionnaire de variantes indisponible.' });
  }
  return readBody(req, res, 4 * 1024 * 1024, body => {
    try {
      const { slug, project: diskProject } = readProjectJsonSafe(match[1]);
      const baseProject = (body?.project && typeof body.project === 'object' && Array.isArray(body.project.walls))
        ? body.project
        : diskProject;
      const built = aiDesignEngine.buildABVariants(baseProject, { costEstimate: CostEstimate });
      const savedA = variantsStore.save(PROJECTS, slug, 'A', {
        label: built.variantA.label,
        notes: built.variantA.notes,
        materials: built.variantA.materials,
        snapshot: built.variantA.snapshot
      });
      const savedB = variantsStore.save(PROJECTS, slug, 'B', {
        label: built.variantB.label,
        notes: built.variantB.notes,
        materials: built.variantB.materials,
        snapshot: built.variantB.snapshot
      });
      return sendJson(res, 200, {
        ok: true,
        slug,
        variantA: { ...savedA, metrics: built.variantA.metrics },
        variantB: { ...savedB, metrics: built.variantB.metrics },
        delta: built.delta
      });
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message || 'Création des variantes A/B impossible.' });
    }
  });
}

module.exports = { requireArchitectDesignEngine, aiGeneratePlan, aiPlanPatch, complianceAutofixApi, editorialBriefApi, generateAbVariantsApi };
