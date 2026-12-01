// Côté client : présentation, retours et décisions du portail.
const fs = require('fs');
const feedbackStore = require('../feedbackStore');
const decisionStore = require('../decisionStore');
const presentationStore = require('../presentationStore');
const { projectSlug, PROJECTS, portal } = require('../context');
const { readBody, sendJson, TYPES } = require('../http');

function presentationApi(req, res, url, pathname) {
  let project;
  try { project = projectSlug(url.searchParams.get('project')); }
  catch (error) { return sendJson(res, 400, { error: error.message }); }
  try {
    if (req.method === 'GET' && pathname === '/api/presentation/settings') return sendJson(res, 200, presentationStore.get(PROJECTS, project));
    if (req.method === 'GET' && pathname === '/api/presentation/drafts') return sendJson(res, 200, { drafts: presentationStore.listDrafts(PROJECTS, project) });
    if (req.method === 'GET' && pathname === '/api/presentation/draft-image') {
      const image = presentationStore.draftImage(PROJECTS, project, url.searchParams.get('id'));
      const ext = image.ext === 'jpg' ? '.jpg' : `.${image.ext}`;
      res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      return fs.createReadStream(image.file).on('error', () => res.destroy()).pipe(res);
    }
    if (req.method === 'POST' && pathname.startsWith('/api/presentation/')) {
      const limit = pathname.endsWith('/settings') ? 16 * 1024 : 8 * 1024;
      return readBody(req, res, limit, body => {
        try {
          if (pathname === '/api/presentation/settings') return sendJson(res, 200, presentationStore.save(PROJECTS, project, body));
          if (pathname === '/api/presentation/drafts') return sendJson(res, 201, { draft: presentationStore.createDraft(PROJECTS, project, body) });
          if (pathname === '/api/presentation/publish-draft') return sendJson(res, 200, { item: presentationStore.publishDraft(PROJECTS, project, body) });
          return sendJson(res, 404, { error: 'Route introuvable.' });
        } catch (error) { return sendJson(res, error.status || 500, { error: error.status ? error.message : 'Opération de présentation impossible.' }); }
      });
    }
    return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  } catch (error) { return sendJson(res, error.status || 500, { error: error.status ? error.message : 'Opération de présentation impossible.' }); }
}

function clientFeedback(req, res, url, access) {
  const project = url.searchParams.get('project');
  const channel = req.headers['x-feedback-channel'];
  const respondError = error => sendJson(res, error.status || 500, { error: error.status ? error.message : 'Stockage des retours indisponible.' });
  if (req.method === 'GET' && url.searchParams.get('list') === '1') {
    if (portal.enabled && access?.session?.role !== 'architect') {
      return sendJson(res, 403, { error: 'Liste des dossiers réservée à l’architecte.' });
    }
    try { return sendJson(res, 200, { channels: feedbackStore.listChannels(PROJECTS, project) }); }
    catch (error) { return respondError(error); }
  }
  if (req.method === 'GET') {
    try { return sendJson(res, 200, { notes: feedbackStore.open(PROJECTS, project, channel).notes }); }
    catch (error) { return respondError(error); }
  }
  const review = req.method === 'PATCH';
  if (!review && req.method !== 'POST') return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return sendJson(res, 415, { error: 'JSON requis.' });
  return readBody(req, res, 8192, data => {
    const role = portal.enabled ? portal.roleForProject(req, project) : 'architect';
    if (portal.enabled && !(role === 'architect' || (!review && role === 'comment'))) return sendJson(res, 403, { error: 'Accès non autorisé.' });
    try {
      const item = (review ? feedbackStore.review : feedbackStore.append)(PROJECTS, project, channel, data);
      return sendJson(res, review ? 200 : 201, { item });
    } catch (error) { return respondError(error); }
  });
}

function clientDecisions(req, res, url) {
  if (!portal.enabled) return sendJson(res, 403, { error: 'Le suivi des décisions requiert le portail privé.' });
  const project = url.searchParams.get('project'), channel = req.headers['x-feedback-channel'];
  const respondError = error => sendJson(res, error.status || 500, { error: error.status ? error.message : 'Stockage des décisions indisponible.' });
  const target = portal.decisionTargetFor(req, project);
  if (target && channel !== target.channel) return sendJson(res, 403, { error: 'Ce lien est limité à une proposition précise.' });
  if (req.method === 'GET') {
    try {
      const proposals = decisionStore.list(PROJECTS, project, channel);
      return sendJson(res, 200, { proposals: target ? proposals.filter(item => item.id === target.proposalId) : proposals });
    } catch (error) { return respondError(error); }
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return sendJson(res, 415, { error: 'JSON requis.' });
  return readBody(req, res, 8192, data => {
    const role = portal.roleForProject(req, project);
    try {
      if (data?.action === 'propose' && role === 'architect') {
        return sendJson(res, 201, { item: decisionStore.propose(PROJECTS, project, channel, data.variant, data.modelHash) });
      }
      if (['approve', 'request-changes'].includes(data?.action) && role === 'comment') {
        if (target && data.id !== target.proposalId) return sendJson(res, 403, { error: 'Ce lien ne permet de décider que sur sa proposition.' });
        return sendJson(res, 200, { item: decisionStore.decide(PROJECTS, project, channel, data.id, data.modelHash, data.action, data.comment) });
      }
      return sendJson(res, 403, { error: 'Ce rôle ne peut pas effectuer cette action.' });
    } catch (error) { return respondError(error); }
  });
}

module.exports = { presentationApi, clientFeedback, clientDecisions };
