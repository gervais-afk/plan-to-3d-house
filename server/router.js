// Table des routes de l'API. L'ordre compte : la première route qui correspond traite la requête.
// Chaque route : `method` (facultatif), puis `path` (égalité), `prefix` (début) ou `pattern` (expression régulière).
const { readBody, sendJson } = require('./http');
const { log } = require('./log');
const { presentationApi, clientFeedback, clientDecisions } = require('./routes/client');
const { listProjects, cabinetApi, cabinetLogoApi, cabinetMercurialeApi, saveProject, projectDraftApi, compareProjectsApi,
  planchesApi, revisionsApi, variantsApi } = require('./routes/projects');
const { aiAutoFurnish, aiStatus, aiBioclimaticCctp, aiSiteInsertionAdvice, aiVoiceover, aiChat, aiImage,
  aiSemanticCheck, styleBibleApi } = require('./routes/ai');
const { aiAssistant, aiAssistantTts, assistantHistoryApi } = require('./routes/assistant');
const { aiGeneratePlan, aiPlanPatch, complianceAutofixApi, editorialBriefApi, generateAbVariantsApi } = require('./routes/design');
const { documentSafetyApi } = require('./routes/documents');
const { saveRender, galleryFlags, saveGenerated, galleryMedia, listPanoramas, savePanorama } = require('./routes/gallery');
const { renderProjectVideo, saveVideo, saveSequenceFrame, saveSequenceManifest } = require('./routes/projectVideo');
const { videoQuote, submitVideo, videoStatus } = require('./routes/aiVideo');
const { listSequences, assembleFilm } = require('./routes/film');
const { archicadPresence, archicadApi } = require('./routes/archicad');
const { depthVideoQuote, submitDepthVideo, depthVideoStatus, cancelDepthVideo } = require('./routes/depthVideo');

const projectRoute = name => new RegExp(`^/api/projects/[^/]+/${name}$`);

/** @type {Array<{method?: string, path?: string, prefix?: string, pattern?: RegExp, handle: (c: object) => unknown}>} */
const routes = [
  // Portail client et présentation
  { path: '/api/client-feedback', handle: c => clientFeedback(c.req, c.res, c.url, c.access) },
  { path: '/api/client-decisions', handle: c => clientDecisions(c.req, c.res, c.url) },
  { path: '/api/cabinet/profile', handle: c => cabinetApi(c.req, c.res) },
  { path: '/api/cabinet/logo', handle: c => cabinetLogoApi(c.req, c.res) },
  { path: '/api/cabinet/mercuriale', handle: c => cabinetMercurialeApi(c.req, c.res) },
  { prefix: '/api/presentation/', handle: c => presentationApi(c.req, c.res, c.url, c.urlPath) },

  // IA
  { method: 'GET', path: '/api/ai/status', handle: c => aiStatus(c.res) },
  { method: 'POST', path: '/api/ai/chat', handle: c => aiChat(c.req, c.res) },
  { method: 'POST', path: '/api/ai/assistant', handle: c => aiAssistant(c.req, c.res, c.access) },
  { method: 'POST', path: '/api/ai/assistant-tts', handle: c => aiAssistantTts(c.req, c.res) },
  { method: 'POST', path: '/api/ai/generate-plan', handle: c => aiGeneratePlan(c.req, c.res, c.access) },
  { method: 'POST', path: '/api/ai/plan-patch', handle: c => aiPlanPatch(c.req, c.res, c.access) },
  { method: 'POST', path: '/api/ai/images', handle: c => aiImage(c.req, c.res) },
  { method: 'POST', path: '/api/ai/semantic-check', handle: c => aiSemanticCheck(c.req, c.res, c.access) },
  { method: 'POST', path: '/api/ai/bioclimatic-cctp', handle: c => aiBioclimaticCctp(c.req, c.res) },
  { method: 'POST', path: '/api/ai/site-insertion-advice', handle: c => aiSiteInsertionAdvice(c.req, c.res) },
  { method: 'POST', path: '/api/ai/voiceover', handle: c => aiVoiceover(c.req, c.res) },
  { method: 'POST', path: '/api/ai/auto-furnish', handle: c => aiAutoFurnish(c.req, c.res) },
  { method: 'GET', path: '/api/ai/video-quote', handle: c => videoQuote(c.res) },
  { method: 'POST', path: '/api/ai/videos', handle: c => readBody(c.req, c.res, 64 * 1024, body => {
    submitVideo(c.req, c.res, body).catch(error => sendJson(c.res, 502, { error: error.message }));
  }) },
  { method: 'GET', path: '/api/ai/videos/status', handle: c => videoStatus(c.req, c.res, new URL(c.req.url, 'http://localhost')) },

  // Galerie, vues et vidéos du projet
  { method: 'POST', path: '/api/save-render', handle: c => saveRender(c.req, c.res, c.url) },
  { method: 'POST', path: '/api/save-generated', handle: c => saveGenerated(c.req, c.res, c.url) },
  { method: 'POST', path: '/api/save-panorama', handle: c => savePanorama(c.req, c.res, c.url) },
  { method: 'GET', path: '/api/panoramas', handle: c => listPanoramas(c.res, c.url) },
  { method: 'POST', path: '/api/gallery/flags', handle: c => galleryFlags(c.req, c.res, c.url, c.access) },
  { method: 'POST', path: '/api/save-video', handle: c => saveVideo(c.req, c.res, c.url) },
  { method: 'POST', path: '/api/render-video', handle: c => renderProjectVideo(c.req, c.res, c.url) },
  { method: 'POST', path: '/api/save-sequence-frame', handle: c => saveSequenceFrame(c.req, c.res, c.url) },
  { method: 'POST', path: '/api/save-sequence-manifest', handle: c => saveSequenceManifest(c.req, c.res, c.url) },
  { method: 'GET', path: '/api/sequences', handle: c => listSequences(c.res, c.url) },
  { method: 'POST', path: '/api/assemble-film', handle: c => readBody(c.req, c.res, 4 * 1024, body => assembleFilm(c.res, c.url, body)) },
  // Relais vidéo vers vidéo guidé par la profondeur (fal.ai) : devis, envoi d'un segment, suivi.
  { method: 'GET', path: '/api/sequence-depth-video/quote', handle: c => depthVideoQuote(c.res, c.url) },
  { method: 'POST', path: '/api/sequence-depth-video', handle: c => readBody(c.req, c.res, 4 * 1024, body =>
    submitDepthVideo(c.req, c.res, c.url, body).catch(error => sendJson(c.res, 502, { error: error.message }))) },
  { method: 'GET', path: '/api/sequence-depth-video', handle: c => depthVideoStatus(c.res, c.url).catch(error => sendJson(c.res, 502, { error: error.message })) },
  { method: 'DELETE', path: '/api/sequence-depth-video', handle: c => cancelDepthVideo(c.res, c.url).catch(error => sendJson(c.res, 502, { error: error.message })) },
  { method: 'GET', path: '/api/gallery/media', handle: c => galleryMedia(c.res, c.url, c.access) },

  // Projets : /api/projects/<slug>/…
  { pattern: projectRoute('draft'), handle: c => projectDraftApi(c.req, c.res, c.urlPath) },
  { pattern: /^\/api\/projects\/[^/]+\/planches(?:\/[^/]+)?$/, handle: c => planchesApi(c.req, c.res, c.url, c.urlPath, c.access) },
  { pattern: /^\/api\/projects\/[^/]+\/variants(?:\/[^/]+)?$/, handle: c => variantsApi(c.req, c.res, c.url, c.urlPath, c.access) },
  { pattern: /^\/api\/projects\/[^/]+\/revisions(?:\/[^/]+)?$/, handle: c => revisionsApi(c.req, c.res, c.url, c.urlPath, c.access) },
  { pattern: projectRoute('document-safety'), handle: c => documentSafetyApi(c.req, c.res, c.urlPath, c.access) },
  { pattern: projectRoute('compliance-autofix'), handle: c => complianceAutofixApi(c.req, c.res, c.urlPath, c.access) },
  { pattern: projectRoute('editorial-brief'), handle: c => editorialBriefApi(c.req, c.res, c.urlPath, c.access) },
  { pattern: projectRoute('style-bible'), handle: c => styleBibleApi(c.req, c.res, c.urlPath, c.access) },
  { pattern: projectRoute('assistant-history'), handle: c => assistantHistoryApi(c.req, c.res, c.urlPath, c.access) },
  { pattern: projectRoute('generate-ab-variants'), handle: c => generateAbVariantsApi(c.req, c.res, c.urlPath, c.access) },
  // Pont Archicad (poste local uniquement)
  { method: 'GET', path: '/api/archicad', handle: c => archicadPresence(c.req, c.res, c.access) },
  { pattern: /^\/api\/projects\/[^/]+\/archicad(?:\/(?:dossier\.pdf|presentation\.pdf|avancement))?$/, handle: c => archicadApi(c.req, c.res, c.urlPath, c.access) },
  { method: 'GET', path: '/api/projects/compare', handle: c => compareProjectsApi(c.req, c.res, c.url, c.access) },
  { method: 'GET', path: '/api/projects', handle: c => listProjects(c.res, c.access.only) },
  { method: 'POST', path: '/api/save-project', handle: c => saveProject(c.req, c.res) }
];

function matches(route, method, urlPath) {
  if (route.method && route.method !== method) return false;
  if (route.path) return urlPath === route.path;
  if (route.prefix) return urlPath.startsWith(route.prefix);
  return route.pattern.test(urlPath);
}

/** Traite la requête si une route correspond ; renvoie false sinon (fichier statique). */
function dispatch(context) {
  const route = routes.find(r => matches(r, context.req.method, context.urlPath));
  if (!route) return false;
  // Une erreur imprévue, immédiate ou différée, répond 500 au lieu d'arrêter tout l'atelier.
  const failed = error => {
    log('error', 'route', { path: context.urlPath, message: error?.message, stack: error?.stack });
    if (context.res.headersSent) context.res.destroy();
    else sendJson(context.res, 500, { error: 'Le serveur n’a pas pu terminer la demande.' });
  };
  try { Promise.resolve(route.handle(context)).catch(failed); } catch (error) { failed(error); }
  return true;
}

module.exports = { routes, dispatch };
