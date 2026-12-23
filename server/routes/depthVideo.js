// Relais « vidéo vers vidéo guidée par la profondeur » : un segment de séquence (js/aiSequence.js) part chez fal.ai.
//
// La passe profondeur du segment, rendue image par image depuis la maquette Three.js, est assemblée en MP4 par FFmpeg
// puis envoyée comme vidéo de contrôle (preprocess: false — le modèle ne recalcule pas la profondeur). La première
// image couleur sert de référence de matières. Le modèle ne peut donc pas déplacer un mur entre deux poses de caméra :
// la géométrie de chaque image est imposée, seuls la matière et la lumière sont générées.
//
// Clé : variable FAL_KEY ou fichier local fal.key à la racine (ignoré par Git, comme openrouter.key).
// Modèle : variable FAL_DEPTH_MODEL, par défaut fal-ai/wan-vace-14b/depth. fal annonce son retrait le 4 janvier 2027 :
// il suffira alors de pointer FAL_DEPTH_MODEL vers un modèle équivalent qui accepte la même entrée (video_url de profondeur).
const fs = require('fs');
const path = require('path');
const { execFile } = require('node:child_process');
const { ROOT } = require('../context');
const { sendJson, writeJsonAtomic } = require('../http');
const { sequenceDir } = require('./projectVideo');

const DEFAULT_DEPTH_MODEL = 'fal-ai/wan-vace-14b/depth';
const COST_PER_SECOND_720P = 0.08;   // tarif fal annoncé ; secondes comptées à 16 images/s
const BILLING_FPS = 16;
const MIN_FRAMES = 17, MAX_FRAMES = 241; // bornes de num_frames du modèle
const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
const FINAL_STATES = new Set(['completed', 'failed', 'expired', 'cancelled']);
const JOB_MAX_AGE = 24 * 3600 * 1000;    // au-delà, une tâche toujours inachevée est tenue pour perdue
// Délais réseau maximaux : sans eux, une connexion muette laisse le segment « en cours » pour toujours.
const TIMEOUTS = { submit: 5 * 60 * 1000, poll: 30 * 1000, download: 10 * 60 * 1000 };

const depthModel = () => String(process.env.FAL_DEPTH_MODEL || DEFAULT_DEPTH_MODEL).trim();

function falKey() {
  if (process.env.FAL_KEY) return process.env.FAL_KEY.trim();
  const file = path.join(ROOT, 'fal.key');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim() || null;
  return null;
}

/** Coût estimé d'un segment : fal facture la durée de sortie comptée à 16 images/s. */
const estimateCost = frames => Math.round(frames / BILLING_FPS * COST_PER_SECOND_720P * 100) / 100;

const segName = segment => `seg-${String(segment).padStart(2, '0')}`;

function checkSegment(segment) {
  if (!Number.isInteger(segment) || segment < 1 || segment > 99) throw new Error('numéro de segment invalide');
}

/** Images d'une passe d'un segment, dans l'ordre (0001.png, 0002.png…). */
function passFrames(dir, segment, pass) {
  const folder = path.join(dir, segName(segment), pass);
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter(name => /^\d{4}\.(png|jpg)$/.test(name)).sort();
}

/** Corps de la requête envoyée au modèle. */
function buildPayload({ prompt, depthVideoUrl, referenceUrl }) {
  const payload = {
    prompt,
    video_url: depthVideoUrl,
    preprocess: false,              // la vidéo est déjà une carte de profondeur : ne pas la recalculer
    match_input_num_frames: true,   // une image produite par image de la maquette
    match_input_frames_per_second: true,
    resolution: '720p',
    aspect_ratio: '16:9',
    enable_prompt_expansion: false  // le prompt architectural ne doit pas être réécrit
  };
  if (referenceUrl) payload.ref_image_urls = [referenceUrl];
  return payload;
}

const dataUri = (file, mime) => `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;

// Dépendances remplaçables par les tests (assemblage FFmpeg et réseau).
const deps = {
  fetch: (...args) => fetch(...args),
  assemble(framesDir, fps, output) {
    return new Promise((resolve, reject) => {
      execFile('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(framesDir, '%04d.png'),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output],
      { timeout: 120000 }, error => {
        if (error) return reject(new Error(error.code === 'ENOENT' ? 'FFmpeg est introuvable sur ce poste.' : `FFmpeg : ${error.message}`));
        resolve(output);
      });
    });
  }
};

/** Appelle fal.ai et lit la réponse dans le délai imparti. `read` reçoit la réponse et peut attendre son contenu. */
async function call(url, options, timeout, read) {
  try {
    const response = await deps.fetch(url, { ...options, signal: AbortSignal.timeout(timeout) });
    return { response, body: await read(response) };
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw Object.assign(new Error(`fal.ai n’a pas répondu en ${Math.round(timeout / 1000)} s.`), { timeout: true });
    throw error;
  }
}
const asJson = response => response.json().catch(error => { if (error && /Timeout|Abort/.test(error.name)) throw error; return {}; });

function readSequence(dir) {
  const file = path.join(dir, 'sequence.json');
  if (!fs.existsSync(file)) throw new Error('séquence inachevée : rendez-la jusqu’au bout avant de l’envoyer');
  const sequence = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (sequence.complete === false) throw new Error('séquence inachevée : reprenez son rendu avant de l’envoyer');
  return sequence;
}

const jobFile = (dir, segment) => path.join(dir, segName(segment), 'ia-profondeur.json');
const readJob = (dir, segment) => { try { return JSON.parse(fs.readFileSync(jobFile(dir, segment), 'utf8')); } catch { return null; } };

/** GET : devis de la séquence (segments prêts, coût estimé, clé présente). */
function depthVideoQuote(res, url) {
  try {
    const { dir } = sequenceDir(url, url.searchParams.get('sequence'));
    const sequence = readSequence(dir);
    const segments = sequence.segments.map(s => {
      const frames = passFrames(dir, s.index, 'depth').length;
      const job = readJob(dir, s.index);
      return { index: s.index, label: s.label, frames, ready: frames >= MIN_FRAMES && frames <= MAX_FRAMES,
        estimatedCost: estimateCost(frames), status: job ? job.status : null, video: job && job.video || null };
    });
    sendJson(res, 200, { model: depthModel(), keyPresent: Boolean(falKey()), currency: 'USD', segments,
      estimatedTotal: Math.round(segments.filter(s => s.ready).reduce((n, s) => n + s.estimatedCost, 0) * 100) / 100,
      note: 'Estimation au tarif fal annoncé (0,08 $ par seconde en 720p, comptée à 16 images/s) ; le coût réel peut varier.' });
  } catch (error) { sendJson(res, 400, { error: error.message }); }
}

// Segments en cours d'envoi, réservés avant l'assemblage et l'appel réseau : un double clic ne facture qu'une fois.
const pendingSubmissions = new Set();

/** POST { sequence, segment } : assemble la profondeur du segment et la soumet au modèle. */
async function submitDepthVideo(req, res, url, body) {
  const key = falKey();
  if (!key) return sendJson(res, 401, { error: 'Clé fal.ai absente : ajoutez FAL_KEY ou un fichier fal.key à la racine.' });
  let dir, prefix, sequence;
  const segment = body && body.segment;
  try {
    checkSegment(segment);
    ({ dir, prefix } = sequenceDir(url, body && body.sequence));
    sequence = readSequence(dir);
  } catch (error) { return sendJson(res, 400, { error: error.message }); }
  const meta = sequence.segments.find(s => s.index === segment);
  if (!meta) return sendJson(res, 400, { error: 'segment absent de cette séquence' });
  const frames = passFrames(dir, segment, 'depth');
  if (frames.length < MIN_FRAMES || frames.length > MAX_FRAMES) {
    return sendJson(res, 400, { error: `la passe profondeur du segment doit compter de ${MIN_FRAMES} à ${MAX_FRAMES} images (ici ${frames.length})` });
  }
  const lock = jobFile(dir, segment);
  const previous = readJob(dir, segment);
  if (pendingSubmissions.has(lock)) return sendJson(res, 409, { error: 'Une génération est déjà en cours pour ce segment.', status: 'pending' });
  if (previous && !FINAL_STATES.has(previous.status)) return sendJson(res, 409, { error: 'Une génération est déjà en cours pour ce segment.', status: previous.status });

  pendingSubmissions.add(lock);
  try {
    const segDir = path.join(dir, segName(segment));
    const depthVideo = await deps.assemble(path.join(segDir, 'depth'), sequence.fps || 24, path.join(segDir, 'depth.mp4'));
    if (fs.statSync(depthVideo).size > MAX_UPLOAD_BYTES) return sendJson(res, 413, { error: 'vidéo de profondeur trop lourde pour l’envoi direct' });
    const color = passFrames(dir, segment, 'color')[0];
    const payload = buildPayload({
      prompt: meta.prompt,
      depthVideoUrl: dataUri(depthVideo, 'video/mp4'),
      referenceUrl: color ? dataUri(path.join(segDir, 'color', color), 'image/jpeg') : null
    });
    const model = depthModel();
    let upstream, result;
    try {
      ({ response: upstream, body: result } = await call(`https://queue.fal.run/${model}`, {
        method: 'POST', headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      }, TIMEOUTS.submit, asJson));
    } catch (error) {
      if (!error.timeout) throw error;
      return sendJson(res, 504, { error: `${error.message} L’envoi a pu être pris en compte : vérifiez votre tableau de bord fal.ai avant de relancer.` });
    }
    if (!upstream.ok) return sendJson(res, upstream.status, { error: result.detail ? JSON.stringify(result.detail) : (result.error || `fal.ai HTTP ${upstream.status}`) });
    if (!result.request_id || !result.status_url || !result.response_url) return sendJson(res, 502, { error: 'Réponse fal.ai sans identifiant de suivi.' });
    const job = { model, requestId: result.request_id, statusUrl: result.status_url, responseUrl: result.response_url,
      cancelUrl: result.cancel_url || result.status_url.replace(/\/status$/, '/cancel'),
      status: 'pending', frames: frames.length, estimatedCost: estimateCost(frames.length), submittedAt: new Date().toISOString(), video: null };
    writeJsonAtomic(jobFile(dir, segment), job);
    sendJson(res, 202, { segment, status: job.status, estimatedCost: job.estimatedCost, model, folder: `${prefix}${segName(segment)}/` });
  } finally { pendingSubmissions.delete(lock); }
}

/** GET ?sequence&segment : suit la tâche ; une fois terminée, télécharge seg-XX/ia-profondeur.mp4. */
async function depthVideoStatus(res, url) {
  const key = falKey();
  if (!key) return sendJson(res, 401, { error: 'Clé fal.ai absente.' });
  let dir, prefix;
  const segment = Number(url.searchParams.get('segment'));
  try { checkSegment(segment); ({ dir, prefix } = sequenceDir(url, url.searchParams.get('sequence'))); }
  catch (error) { return sendJson(res, 400, { error: error.message }); }
  const job = readJob(dir, segment);
  if (!job) return sendJson(res, 404, { error: 'Aucune génération pour ce segment.' });
  if (FINAL_STATES.has(job.status)) return sendJson(res, 200, { segment, ...publicJob(job) });

  const auth = { Authorization: `Key ${key}` };
  const expire = reason => { job.status = 'expired'; job.error = reason; };
  const { response: poll, body: state } = await call(job.statusUrl, { headers: auth }, TIMEOUTS.poll, asJson);
  const gone = status => status === 404 || status === 410;
  if (gone(poll.status)) expire('fal.ai ne connaît plus cette tâche.');
  else if (!poll.ok) throw new Error(`Suivi fal.ai HTTP ${poll.status}`);
  if (state.status === 'IN_QUEUE') job.status = 'pending';
  else if (state.status === 'IN_PROGRESS') job.status = 'in_progress';
  else if (state.status === 'COMPLETED') {
    const { response, body: output } = await call(job.responseUrl, { headers: auth }, TIMEOUTS.poll, asJson);
    // Panne passagère : la vidéo est payée, on la redemandera au prochain suivi
    if (response.status >= 500 || response.status === 429) throw new Error(`Résultat fal.ai HTTP ${response.status}`);
    const videoUrl = output && output.video && output.video.url;
    if (!response.ok || !videoUrl) {
      job.status = 'failed';
      job.error = (output && output.detail && JSON.stringify(output.detail)) || `résultat fal.ai HTTP ${response.status}`;
    } else {
      const { response: download, body: buffer } = await call(videoUrl, {}, TIMEOUTS.download, async r => Buffer.from(await r.arrayBuffer()));
      if (gone(download.status) || download.status === 403) expire('La vidéo produite n’est plus disponible chez fal.ai.');
      else if (!download.ok || !buffer.length || buffer.length > 250 * 1024 * 1024) throw new Error('La vidéo produite n’a pas pu être téléchargée.');
      if (job.status !== 'expired') {
        const target = path.join(dir, segName(segment), 'ia-profondeur.mp4');
        fs.writeFileSync(target + '.tmp', buffer);
        fs.renameSync(target + '.tmp', target);
        job.status = 'completed';
        job.video = `${prefix}${segName(segment)}/ia-profondeur.mp4`;
        job.size = buffer.length;
        job.completedAt = new Date().toISOString();
      }
    }
  }
  if (!FINAL_STATES.has(job.status) && Date.now() - Date.parse(job.submittedAt) > JOB_MAX_AGE) expire('Aucun résultat après 24 heures.');
  // Annulée ou relancée pendant cet appel : l'état lu au départ n'est plus le bon
  const current = readJob(dir, segment);
  if (current && (current.requestId !== job.requestId || (current.status === 'cancelled' && job.status !== 'completed'))) {
    return sendJson(res, 200, { segment, ...publicJob(current) });
  }
  writeJsonAtomic(jobFile(dir, segment), job);
  sendJson(res, 200, { segment, ...publicJob(job) });
}

/** DELETE ?sequence&segment : demande l'annulation à fal.ai et libère le segment. */
async function cancelDepthVideo(res, url) {
  const key = falKey();
  if (!key) return sendJson(res, 401, { error: 'Clé fal.ai absente.' });
  let dir;
  const segment = Number(url.searchParams.get('segment'));
  try { checkSegment(segment); ({ dir } = sequenceDir(url, url.searchParams.get('sequence'))); }
  catch (error) { return sendJson(res, 400, { error: error.message }); }
  if (pendingSubmissions.has(jobFile(dir, segment))) return sendJson(res, 409, { error: 'Envoi en cours : réessayez dans un instant.' });
  const job = readJob(dir, segment);
  if (!job) return sendJson(res, 404, { error: 'Aucune génération pour ce segment.' });
  if (FINAL_STATES.has(job.status)) return sendJson(res, 200, { segment, ...publicJob(job) });
  const { response, body } = await call(job.cancelUrl || job.statusUrl.replace(/\/status$/, '/cancel'),
    { method: 'PUT', headers: { Authorization: `Key ${key}` } }, TIMEOUTS.poll, asJson);
  if (body.status === 'ALREADY_COMPLETED') return sendJson(res, 409, { error: 'La vidéo est déjà produite : elle va être téléchargée.', status: job.status });
  if (!response.ok && response.status !== 404 && response.status !== 410) return sendJson(res, 502, { error: `fal.ai a refusé l’annulation (HTTP ${response.status}).` });
  const current = readJob(dir, segment);
  if (current && FINAL_STATES.has(current.status)) return sendJson(res, 200, { segment, ...publicJob(current) });
  job.status = response.ok ? 'cancelled' : 'expired';
  job.error = response.ok ? 'Annulée à votre demande ; une génération déjà commencée peut rester facturée.' : 'fal.ai ne connaît plus cette tâche.';
  writeJsonAtomic(jobFile(dir, segment), job);
  sendJson(res, 200, { segment, ...publicJob(job) });
}

const publicJob = job => ({ status: job.status, model: job.model, estimatedCost: job.estimatedCost, frames: job.frames,
  video: job.video || null, error: job.error || null });

module.exports = {
  DEFAULT_DEPTH_MODEL, COST_PER_SECOND_720P, MIN_FRAMES, MAX_FRAMES, deps,
  falKey, depthModel, estimateCost, buildPayload, passFrames,
  depthVideoQuote, submitDepthVideo, depthVideoStatus, cancelDepthVideo, TIMEOUTS
};
