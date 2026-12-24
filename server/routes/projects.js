// Projets : liste, enregistrement, brouillons, profil du cabinet, planches, révisions, variantes, comparaison.
const fs = require('fs');
const path = require('path');
const cabinetStore = require('../cabinetStore');
const planchesStore = require('../planchesStore');
const variantsStore = require('../variantsStore');
const revisionsStore = require('../revisionsStore');
const AssistantActions = require('../../js/assistantActions');
const { createHash } = require('node:crypto');
const { projectSlug, ensureProjectMedia, projectCover, projectProblem, ROOT, PROJECTS, portal } = require('../context');
const { readBody, atomicFile, sendJson } = require('../http');
const { migrateProject } = require('../projectSchema');
const { summarizeProjectMetrics } = require('./assistant');

function listProjects(res, only) {
  fs.mkdirSync(PROJECTS, { recursive: true });
  const items = fs.readdirSync(PROJECTS, { withFileTypes: true })
    .filter(d => (!only || d.name === only) && d.isDirectory() && /^[a-z0-9-]{1,60}$/i.test(d.name) && fs.existsSync(path.join(PROJECTS, d.name, 'project.json')))
    .map(d => {
      let name = d.name, subtitle = '';
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(PROJECTS, d.name, 'project.json'), 'utf8')).meta || {};
        name = meta.name || d.name;
        subtitle = typeof meta.subtitle === 'string' ? meta.subtitle.slice(0, 120) : '';
      } catch (e) { /* nom par défaut */ }
      return { slug: d.name, name, subtitle, cover: projectCover(d.name), default: false, updated: fs.statSync(path.join(PROJECTS, d.name, 'project.json')).mtimeMs };
    })
    .sort((a, b) => b.updated - a.updated);
  const configured = portal.enabled && process.env.PORTAL_DEFAULT_PROJECT ? process.env.PORTAL_DEFAULT_PROJECT.toLowerCase() : null;
  const defaultSlug = (configured && items.some(item => item.slug.toLowerCase() === configured))
    ? configured
    : (items[0]?.slug.toLowerCase() || null);
  items.forEach(item => { item.default = item.slug.toLowerCase() === defaultSlug; });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(items));
}

function cabinetApi(req, res) {
  if (req.method === 'GET') return sendJson(res, 200, cabinetStore.read(ROOT));
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  if (portal.enabled && portal.roleForProject(req) !== 'architect') return sendJson(res, 403, { error: 'Seul le cabinet peut modifier ce profil.' });
  return readBody(req, res, 3 * 1024 * 1024, body => {
    try { return sendJson(res, 200, cabinetStore.save(ROOT, body)); }
    catch (error) { return sendJson(res, error.status || 500, { error: error.status ? error.message : 'Enregistrement du profil impossible.' }); }
  });
}

function cabinetMercurialeApi(req, res) {
  if (portal.enabled && portal.roleForProject(req) !== 'architect') {
    return sendJson(res, 403, { error: 'La mercuriale interne est réservée au cabinet.' });
  }
  if (req.method === 'GET') return sendJson(res, 200, cabinetStore.readMercuriale(ROOT));
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  return readBody(req, res, 256 * 1024, body => {
    try { return sendJson(res, 200, cabinetStore.saveMercuriale(ROOT, body)); }
    catch (error) { return sendJson(res, error.status || 500, { error: error.status ? error.message : 'Enregistrement de la mercuriale impossible.' }); }
  });
}

function cabinetLogoApi(req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  const logo = typeof cabinetStore.readLogo === 'function' ? cabinetStore.readLogo(ROOT) : null;
  if (!logo) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' });
    return res.end('Logo absent');
  }
  res.writeHead(200, {
    'Content-Type': 'image/png',
    'Content-Length': logo.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store'
  });
  return res.end(req.method === 'HEAD' ? undefined : logo);
}

function saveProject(req, res) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return sendJson(res, 415, { error: 'Envoyez le projet au format JSON.' });
  }
  return readBody(req, res, 40 * 1024 * 1024, data => {
    if (portal.enabled && portal.roleForProject(req) !== 'architect') return sendJson(res, 403, { error: 'Votre session architecte n’est plus active.' });
    const { slug, planImage } = data || {};
    if (typeof slug !== 'string' || !/^[a-z0-9-]{1,60}$/.test(slug)) return sendJson(res, 422, { error: 'Choisissez un identifiant de projet valide.' });
    if (data && Object.prototype.hasOwnProperty.call(data, 'expectedBaseRevision')) {
      const expectedBaseRevision = data.expectedBaseRevision;
      if (typeof expectedBaseRevision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(expectedBaseRevision)) {
        return sendJson(res, 422, { error: 'baseRevision attendue invalide.' });
      }
      const projectFile = path.join(PROJECTS, slug, 'project.json');
      if (!fs.existsSync(projectFile)) return sendJson(res, 409, { error: 'conflict', message: 'Le projet a disparu depuis le diagnostic ; aucune écriture effectuée.' });
      let actualBaseRevision;
      try {
        const currentProject = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
        const canonical = AssistantActions.canonicalProjectJson(currentProject);
        actualBaseRevision = `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
      } catch {
        return sendJson(res, 409, { error: 'conflict', message: 'Le projet courant est illisible ; rechargez-le avant toute application.' });
      }
      if (actualBaseRevision !== expectedBaseRevision) {
        return sendJson(res, 409, { error: 'conflict', message: 'Règle proposal.stale : le projet a changé depuis la proposition. Aucune écriture effectuée ; relancez le diagnostic.' });
      }
    }
    let project;
    try { project = migrateProject(data?.project); }
    catch (error) { return sendJson(res, error.status || 422, { error: error.message }); }
    const problem = projectProblem(project);
    if (problem) return sendJson(res, 422, { error: problem });
    const dir = path.join(PROJECTS, slug);
    let imageFile, image;
    if (planImage != null) {
      const match = typeof planImage === 'string' && /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(planImage);
      if (match) {
        image = Buffer.from(match[2], 'base64');
        const png = match[1] === 'png';
        const signature = png ? '89504e470d0a1a0a' : 'ffd8ff';
        if (!image.toString('hex', 0, signature.length / 2).startsWith(signature)) image = null;
        imageFile = png ? 'plan.png' : 'plan.jpg';
      }
      if (!image) return sendJson(res, 422, { error: 'Importez une image de plan PNG ou JPEG valide.' });
      project.config.planImage = { ...project.config.planImage, url: `projects/${slug}/${imageFile}` };
    }
    fs.mkdirSync(dir, { recursive: true });
    ensureProjectMedia(slug);
    if (image) atomicFile(path.join(dir, imageFile), image);
    atomicFile(path.join(dir, 'project.json'), JSON.stringify(project, null, 2));
    // Un enregistrement officiel purge le brouillon automatique éventuel
    const draftPath = path.join(dir, '.draft.json');
    try { if (fs.existsSync(draftPath)) fs.unlinkSync(draftPath); } catch { /* ignore */ }
    return sendJson(res, 200, { ok: true, slug, planImage: project.config.planImage });
  });
}

// --- BROUILLONS AUTOMATIQUES (AUTO-SAVE SERVEUR CONFINÉ AU DOSSIER PROJET) ---
function projectDraftApi(req, res, urlPath) {
  if (portal.enabled && portal.roleForProject(req) !== 'architect') {
    return sendJson(res, 403, { error: 'Accès réservé à l’architecte.' });
  }
  const m = /^\/api\/projects\/([a-z0-9-]{1,60})\/draft$/.exec(urlPath);
  if (!m) return sendJson(res, 400, { error: 'Identifiant de projet invalide.' });
  const slug = m[1];
  const dir = path.resolve(PROJECTS, slug);
  if (!dir.startsWith(PROJECTS + path.sep)) return sendJson(res, 403, { error: 'Chemin refusé.' });
  const draftPath = path.join(dir, '.draft.json');

  if (req.method === 'GET') {
    if (!fs.existsSync(draftPath)) return sendJson(res, 200, { ok: true, draft: null });
    try {
      const data = JSON.parse(fs.readFileSync(draftPath, 'utf8'));
      return sendJson(res, 200, { ok: true, draft: data });
    } catch {
      return sendJson(res, 200, { ok: true, draft: null });
    }
  }
  if (req.method === 'DELETE') {
    try { if (fs.existsSync(draftPath)) fs.unlinkSync(draftPath); } catch { /* ignore */ }
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST') {
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return sendJson(res, 415, { error: 'JSON requis.' });
    }
    return readBody(req, res, 5 * 1024 * 1024, body => {
      if (!body || typeof body.project !== 'object' || !Array.isArray(body.project.walls)) {
        return sendJson(res, 422, { error: 'Brouillon de projet invalide.' });
      }
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        slug,
        savedAt: new Date().toISOString(),
        wallCount: body.project.walls.length,
        roomCount: Array.isArray(body.project.rooms) ? body.project.rooms.length : 0,
        furnitureCount: Array.isArray(body.project.furniture) ? body.project.furniture.length : 0,
        project: body.project
      };
      atomicFile(draftPath, JSON.stringify(payload));
      return sendJson(res, 200, { ok: true, savedAt: payload.savedAt });
    });
  }
  return sendJson(res, 405, { error: 'Méthode non autorisée.' });
}

// --- COMPARAISON CHIFFRÉE MULTI-PROJETS DU CABINET (ARCHITECTE UNIQUEMENT) ---
function compareProjectsApi(req, res, url, access = {}) {
  if (portal.enabled && access?.session?.role !== 'architect') {
    return sendJson(res, 403, { error: 'La comparaison multi-projets est réservée à l’architecte.' });
  }
  const rawA = String(url.searchParams.get('a') || '').trim();
  const rawB = String(url.searchParams.get('b') || '').trim();
  if (!rawA || !rawB) {
    return sendJson(res, 400, { error: 'Précisez deux dossiers à comparer (?a=slugA&b=slugB).' });
  }
  let slugA = '';
  let slugB = '';
  try {
    slugA = projectSlug(rawA);
    slugB = projectSlug(rawB);
  } catch {
    return sendJson(res, 400, { error: 'Identifiant de projet invalide.' });
  }
  const a = summarizeProjectMetrics(slugA);
  const b = summarizeProjectMetrics(slugB);
  if (!a || !b) {
    return sendJson(res, 404, { error: `Dossier introuvable (${!a ? slugA : slugB}).` });
  }
  const deltas = {
    areaDeltaM2: (a.habitableM2 != null && b.habitableM2 != null) ? Number((b.habitableM2 - a.habitableM2).toFixed(1)) : null,
    roomsDelta: b.roomsCount - a.roomsCount,
    bioclimaticDelta: (a.bioclimaticScore != null && b.bioclimaticScore != null) ? (b.bioclimaticScore - a.bioclimaticScore) : null,
    budgetDeltaFcfa: (a.estimateTotalFcfa != null && b.estimateTotalFcfa != null) ? (b.estimateTotalFcfa - a.estimateTotalFcfa) : null,
    budgetPerM2DeltaFcfa: (a.estimatePerM2Fcfa != null && b.estimatePerM2Fcfa != null) ? (b.estimatePerM2Fcfa - a.estimatePerM2Fcfa) : null
  };
  return sendJson(res, 200, { ok: true, projects: [a, b], deltas });
}

function planchesApi(req, res, url, urlPath, access) {
  if (!planchesStore) return sendJson(res, 501, { error: 'Module planches indisponible.' });
  if (portal.enabled && access?.session?.role !== 'architect') {
    return sendJson(res, 403, { error: 'Accès réservé à l’architecte.' });
  }
  const match = /^\/api\/projects\/([^/]+)\/planches(?:\/([^/]+))?$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Route planches introuvable.' });
  const slug = match[1];
  const idFromPath = match[2] || '';
  const respondError = error => sendJson(res, error.status || 500, {
    error: error.status ? error.message : 'Stockage des planches indisponible.'
  });

  if (req.method === 'GET') {
    if (idFromPath) return sendJson(res, 404, { error: 'Route planches introuvable.' });
    try { return sendJson(res, 200, { slug: slug.toLowerCase(), items: planchesStore.list(PROJECTS, slug) }); }
    catch (error) { return respondError(error); }
  }
  if (req.method === 'POST') {
    if (idFromPath) return sendJson(res, 405, { error: 'Méthode non autorisée sur cette ressource.' });
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return sendJson(res, 415, { error: 'JSON requis.' });
    }
    // PDF jusqu'à 60 Mo, transmis en base64 (+ 33 %) avec un premier paquet de pages.
    return readBody(req, res, 100 * 1024 * 1024, body => {
      try {
        const items = planchesStore.save(PROJECTS, slug, body);
        return sendJson(res, 201, { slug: slug.toLowerCase(), items });
      } catch (error) { return respondError(error); }
    });
  }
  if (req.method === 'PATCH') {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return sendJson(res, 415, { error: 'JSON requis.' });
    }
    return readBody(req, res, 32 * 1024, body => {
      const id = idFromPath || body?.id || '';
      try {
        const item = planchesStore.update(PROJECTS, slug, id, body);
        return sendJson(res, 200, { slug: slug.toLowerCase(), item });
      } catch (error) { return respondError(error); }
    });
  }
  if (req.method === 'DELETE') {
    const id = idFromPath || url.searchParams.get('id') || '';
    try { return sendJson(res, 200, planchesStore.remove(PROJECTS, slug, id)); }
    catch (error) { return respondError(error); }
  }
  return sendJson(res, 405, { error: 'Méthode non autorisée.' });
}

function revisionsApi(req, res, url, urlPath, access) {
  if (!revisionsStore) return sendJson(res, 501, { error: 'Module journal des révisions indisponible.' });
  const match = /^\/api\/projects\/([^/]+)\/revisions(?:\/([^/]+))?$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Route révisions introuvable.' });
  const slug = match[1];
  const idFromPath = match[2] || '';
  const respondError = error => sendJson(res, error.status || 500, {
    error: error.status ? error.message : 'Stockage des révisions indisponible.'
  });

  if (req.method === 'GET') {
    if (portal.enabled && access?.session?.role !== 'architect' && access?.session?.project !== slug.toLowerCase()) {
      return sendJson(res, 403, { error: 'Accès non autorisé à ce projet.' });
    }
    try { return sendJson(res, 200, { slug: slug.toLowerCase(), items: revisionsStore.list(PROJECTS, slug) }); }
    catch (error) { return respondError(error); }
  }

  if (portal.enabled && access?.session?.role !== 'architect') {
    return sendJson(res, 403, { error: 'Gestion des révisions réservée à l’architecte.' });
  }
  if (req.method === 'POST') {
    if (idFromPath) return sendJson(res, 405, { error: 'Méthode non autorisée sur cette ressource.' });
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return sendJson(res, 415, { error: 'JSON requis.' });
    }
    return readBody(req, res, 2 * 1024 * 1024, body => {
      try {
        const item = revisionsStore.create(PROJECTS, slug, body);
        return sendJson(res, 201, { slug: slug.toLowerCase(), item });
      } catch (error) { return respondError(error); }
    });
  }
  if (req.method === 'DELETE') {
    const id = idFromPath || url.searchParams.get('id') || '';
    try { return sendJson(res, 200, revisionsStore.remove(PROJECTS, slug, id)); }
    catch (error) { return respondError(error); }
  }
  return sendJson(res, 405, { error: 'Méthode non autorisée.' });
}

function variantsApi(req, res, url, urlPath, access) {
  if (!variantsStore) return sendJson(res, 501, { error: 'Module variantes indisponible.' });
  const match = /^\/api\/projects\/([^/]+)\/variants(?:\/([^/]+))?$/.exec(urlPath);
  if (!match) return sendJson(res, 404, { error: 'Route variantes introuvable.' });
  const slug = match[1];
  const slotFromPath = match[2] || '';
  const respondError = error => sendJson(res, error.status || 500, {
    error: error.status ? error.message : 'Stockage des variantes indisponible.'
  });

  if (req.method === 'GET') {
    if (portal.enabled && access?.session?.role !== 'architect' && access?.session?.project !== slug.toLowerCase()) {
      return sendJson(res, 403, { error: 'Accès non autorisé à ce projet.' });
    }
    try {
      if (slotFromPath) return sendJson(res, 200, { slug: slug.toLowerCase(), item: variantsStore.get(PROJECTS, slug, slotFromPath) });
      return sendJson(res, 200, { slug: slug.toLowerCase(), variants: variantsStore.list(PROJECTS, slug) });
    } catch (error) { return respondError(error); }
  }

  if (portal.enabled && access?.session?.role !== 'architect') {
    return sendJson(res, 403, { error: 'Modification des variantes réservée à l’architecte.' });
  }
  if (req.method === 'POST') {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return sendJson(res, 415, { error: 'JSON requis.' });
    }
    return readBody(req, res, 2 * 1024 * 1024, body => {
      const slot = slotFromPath || body?.slot || '';
      try {
        const item = variantsStore.save(PROJECTS, slug, slot, body);
        return sendJson(res, 201, { slug: slug.toLowerCase(), item });
      } catch (error) { return respondError(error); }
    });
  }
  if (req.method === 'DELETE') {
    const slot = slotFromPath || url.searchParams.get('slot') || '';
    try { return sendJson(res, 200, variantsStore.remove(PROJECTS, slug, slot)); }
    catch (error) { return respondError(error); }
  }
  return sendJson(res, 405, { error: 'Méthode non autorisée.' });
}

module.exports = { listProjects, cabinetApi, cabinetLogoApi, cabinetMercurialeApi, saveProject, projectDraftApi, compareProjectsApi, planchesApi, revisionsApi, variantsApi };
