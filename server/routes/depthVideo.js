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
const FINAL_STATES = new Set(['completed', 'failed']);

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

function readSequence(dir) {
  const file = path.join(dir, 'sequence.json');
  if (!fs.existsSync(file)) throw new Error('séquence inachevée : rendez-la jusqu’au bout avant de l’envoyer');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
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
    const upstream = await deps.fetch(`https://queue.fal.run/${model}`, {
      method: 'POST', headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return sendJson(res, upstream.status, { error: result.detail ? JSON.stringify(result.detail) : (result.error || `fal.ai HTTP ${upstream.status}`) });
    if (!result.request_id || !result.status_url || !result.response_url) return sendJson(res, 502, { error: 'Réponse fal.ai sans identifiant de suivi.' });
    const job = { model, requestId: result.request_id, statusUrl: result.status_url, responseUrl: result.response_url,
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
  const poll = await deps.fetch(job.statusUrl, { headers: auth });
  const state = await poll.json().catch(() => ({}));
  if (!poll.ok) throw new Error(`Suivi fal.ai HTTP ${poll.status}`);
  if (state.status === 'IN_QUEUE') job.status = 'pending';
  else if (state.status === 'IN_PROGRESS') job.status = 'in_progress';
  else if (state.status === 'COMPLETED') {
    const response = await deps.fetch(job.responseUrl, { headers: auth });
    const output = await response.json().catch(() => ({}));
    const videoUrl = output && output.video && output.video.url;
    if (!response.ok || !videoUrl) {
      job.status = 'failed';
      job.error = (output && output.detail && JSON.stringify(output.detail)) || `résultat fal.ai HTTP ${response.status}`;
    } else {
      const download = await deps.fetch(videoUrl);
      const buffer = Buffer.from(await download.arrayBuffer());
      if (!download.ok || !buffer.length || buffer.length > 250 * 1024 * 1024) throw new Error('La vidéo produite n’a pas pu être téléchargée.');
      const target = path.join(dir, segName(segment), 'ia-profondeur.mp4');
      fs.writeFileSync(target + '.tmp', buffer);
      fs.renameSync(target + '.tmp', target);
      job.status = 'completed';
      job.video = `${prefix}${segName(segment)}/ia-profondeur.mp4`;
      job.size = buffer.length;
      job.completedAt = new Date().toISOString();
    }
  }
  writeJsonAtomic(jobFile(dir, segment), job);
  sendJson(res, 200, { segment, ...publicJob(job) });
}

const publicJob = job => ({ status: job.status, model: job.model, estimatedCost: job.estimatedCost, frames: job.frames,
  video: job.video || null, error: job.error || null });

module.exports = {
  DEFAULT_DEPTH_MODEL, COST_PER_SECOND_720P, MIN_FRAMES, MAX_FRAMES, deps,
  falKey, depthModel, estimateCost, buildPayload, passFrames,
  depthVideoQuote, submitDepthVideo, depthVideoStatus
};
