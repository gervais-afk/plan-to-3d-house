// Clips vidéo IA : devis, soumission, suivi des tâches.
const fs = require('fs');
const path = require('path');
const AiPrompt = require('../../js/aiPrompt');
const { projectSlug, ensureProjectMedia, resolveProjectAsset, openRouterKey, ROOT } = require('../context');
const { sendJson, writeJsonAtomic } = require('../http');

const VIDEO_MODEL = 'bytedance/seedance-2.5-flash';
const VIDEO_COST_PER_SECOND_ESTIMATE = 0.06726;
const VIDEO_CLIPS = {
  'anim-arrivee': {
    candidates: ['photor-perspective-01.png', 'perspective-01.jpg', 'facade-sud.jpg', 'facade.jpg'],
    kind: 'exterior',
    label: 'Arrivée porche & façade',
    movement: 'Ultra-slow stabilized forward dolly push toward the shaded porch and main facade'
  },
  'anim-sejour': {
    candidates: ['photor-sejour-veranda.png', 'interieur-sejour-reference.jpg', 'sejour.jpg', 'r12.jpg'],
    kind: 'interior',
    label: 'Visite panoramique du séjour',
    movement: 'Ultra-slow smooth horizontal architectural gimbal pan across the living room opening onto the veranda'
  },
  'anim-veranda': {
    candidates: ['photor-perspective-02.png', 'perspective-02.jpg'],
    kind: 'exterior',
    label: 'Véranda arrière & terrasse',
    movement: 'Ultra-slow lateral steadicam glide along the rear veranda overlooking the lush tropical garden'
  },
  'anim-transition': {
    candidates: ['photor-perspective-01.png', 'perspective-01.jpg'],
    kind: 'interior',
    label: 'Transition cinéma Début → Fin',
    movement: 'Ultra-slow seamless architectural steadicam transition gliding smoothly from the starting viewpoint to the ending room while strictly preserving materials, light, and architectural proportions'
  }
};

function resolveClipSource(clip, media) {
  if (!clip) return null;
  const candidates = clip.candidates || (clip.sourceName ? [clip.sourceName] : []);
  for (const name of candidates) {
    if (fs.existsSync(path.join(media.images, name))) return name;
  }
  return clip.sourceName || candidates[0] || null;
}
const videoJobs = new Map();
// Envois payants en cours, réservés avant tout appel réseau : un double clic ne facture qu'une fois.
const pendingSubmissions = new Set();
const videoJobKey = (slug, clipId) => `${slug}:${clipId}`;

function videoQuote(res) {
  const perClip = VIDEO_COST_PER_SECOND_ESTIMATE * 5;
  sendJson(res, 200, { model: VIDEO_MODEL, duration: 5, resolution: '720p', audio: false,
    estimatedPerClip: perClip, estimatedTotal: perClip * 2, currency: 'USD', note: 'Estimation basée sur le tarif Seed annoncé à 0,06726 $/s ; le fournisseur et le coût réel peuvent varier.' });
}

function updateVideoManifest(slug, clipId, details) {
  const media = ensureProjectMedia(slug);
  const manifest = JSON.parse(fs.readFileSync(media.manifest, 'utf8'));
  if (!manifest || !Array.isArray(manifest.items)) throw new Error('Manifeste invalide.');
  const clip = VIDEO_CLIPS[clipId];
  const sourceName = resolveClipSource(clip, media) || 'source.jpg';
  const sourceImage = `${media.prefix}images/${sourceName}`;
  const index = manifest.items.findIndex(item => item && item.id === clipId);
  const previous = index >= 0 ? manifest.items[index] : {};
  const item = {
    ...previous, id: clipId, type: 'video', file: `${media.prefix}videos/${clipId}.mp4`, mimeType: 'video/mp4',
    sourceImage, poster: sourceImage, duration: 5, durationIsEstimated: false,
    label: clip.label, sourceLabel: '✨ Rendu IA', generator: `OpenRouter · ${VIDEO_MODEL}`,
    resolution: '1280x720', frameRate: null, audio: false, movement: clip.movement,
    createdAt: new Date().toISOString(), size: details.size, jobId: details.jobId, generationStatus: 'completed',
    estimatedCost: details.estimatedCost, actualCost: Number.isFinite(details.actualCost) ? details.actualCost : null
  };
  if (index >= 0) manifest.items[index] = item;
  else manifest.items.push(item);
  writeJsonAtomic(media.manifest, manifest);
  return item;
}

function persistVideoJob(slug, clipId, job) {
  const media = ensureProjectMedia(slug);
  const manifest = JSON.parse(fs.readFileSync(media.manifest, 'utf8'));
  const index = manifest.items.findIndex(item => item && item.id === clipId);
  if (index < 0) throw new Error(`Entrée manifeste absente : ${clipId}`);
  manifest.items[index] = { ...manifest.items[index], jobId: job.id, generationStatus: job.status,
    estimatedCost: job.estimatedCost, actualCost: Number.isFinite(job.actualCost) ? job.actualCost : null };
  writeJsonAtomic(media.manifest, manifest);
}

async function submitVideo(req, res, body) {
  const key = openRouterKey();
  if (!key) return sendJson(res, 401, { error: 'Clé OpenRouter absente.' });
  const clipId = String(body && body.clipId || '');
  const clip = VIDEO_CLIPS[clipId];
  let slug, media;
  try { slug = projectSlug(body && body.project); media = ensureProjectMedia(slug); }
  catch (error) { return sendJson(res, 400, { error: error.message }); }
  if (!clip) return sendJson(res, 400, { error: 'Clip vidéo non autorisé.' });
  let sourceName = resolveClipSource(clip, media);
  let sourceImage = sourceName ? `${media.prefix}images/${sourceName}` : '';
  let sourcePath = sourceName ? path.join(media.images, sourceName) : '';
  let endImageRel = '';
  let endImageAbs = '';

  if (body && body.startImage) {
    const startAsset = resolveProjectAsset(slug, body.startImage);
    if (!startAsset) return sendJson(res, 400, { error: 'Image de départ introuvable dans ce projet.' });
    sourceImage = startAsset.rel;
    sourcePath = startAsset.abs;
    sourceName = path.basename(startAsset.abs);
  }
  if (body && body.endImage) {
    const endAsset = resolveProjectAsset(slug, body.endImage);
    if (!endAsset) return sendJson(res, 400, { error: 'Image d’arrivée introuvable dans ce projet.' });
    endImageRel = endAsset.rel;
    endImageAbs = endAsset.abs;
  }
  if (!sourcePath || !fs.existsSync(sourcePath)) return sendJson(res, 400, { error: 'Image source introuvable pour ce clip.' });

  const jobKey = videoJobKey(slug, clipId);
  const active = videoJobs.get(jobKey);
  if (pendingSubmissions.has(jobKey)) {
    return sendJson(res, 409, { error: 'Une génération est déjà en cours pour ce clip.', status: 'pending' });
  }
  if (active && !['failed', 'cancelled', 'expired', 'completed'].includes(active.status)) {
    return sendJson(res, 409, { error: 'Une génération est déjà en cours pour ce clip.', status: active.status });
  }
  const manifest = JSON.parse(fs.readFileSync(media.manifest, 'utf8'));
  let metadata = manifest.items.find(item => item && item.id === clipId && item.type === 'video');
  if (!metadata) {
    metadata = {
      id: clipId, type: 'video', file: `${media.prefix}videos/${clipId}.mp4`, mimeType: 'video/mp4',
      sourceImage, poster: sourceImage, duration: 5, durationIsEstimated: true,
      label: String(body?.label || clip.label).slice(0, 120), sourceLabel: endImageAbs ? '✨ Transition IA Début→Fin' : '✨ Rendu IA',
      generator: `OpenRouter · ${VIDEO_MODEL}`,
      movement: clip.movement, catalog: true, book: true, generationStatus: 'pending'
    };
    manifest.items.push(metadata);
    writeJsonAtomic(media.manifest, manifest);
  }
  if (!endImageAbs && metadata.jobId && ['pending', 'in_progress', 'completed'].includes(metadata.generationStatus)
    && !fs.existsSync(path.join(media.videos, `${clipId}.mp4`))) {
    const resumed = { id: metadata.jobId, status: metadata.generationStatus, estimatedCost: metadata.estimatedCost || VIDEO_COST_PER_SECOND_ESTIMATE * 5,
      actualCost: metadata.actualCost, clipId };
    resumed.project = slug;
    videoJobs.set(jobKey, resumed);
    return sendJson(res, 202, { clipId, project: slug, jobId: resumed.id, status: resumed.status, estimatedCost: resumed.estimatedCost, model: VIDEO_MODEL, resolution: '720p', resumed: true });
  }
  const toFrameUrl = (absPath, relPath) => {
    const publicBase = process.env.OPENROUTER_PUBLIC_BASE_URL;
    if (publicBase) {
      const parsed = new URL(publicBase);
      if (parsed.protocol !== 'https:') throw new Error('OPENROUTER_PUBLIC_BASE_URL doit utiliser HTTPS.');
      return new URL(relPath, publicBase.endsWith('/') ? publicBase : publicBase + '/').toString();
    }
    const buf = fs.readFileSync(absPath);
    const ext = path.extname(absPath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return `data:${mime};base64,${buf.toString('base64')}`;
  };
  const firstFrameUrl = toFrameUrl(sourcePath, sourceImage);
  const frameImages = [{ type: 'image_url', image_url: { url: firstFrameUrl }, frame_type: 'first_frame' }];
  if (endImageAbs) {
    frameImages.push({ type: 'image_url', image_url: { url: toFrameUrl(endImageAbs, endImageRel) }, frame_type: 'last_frame' });
  }
  const estimatedCost = VIDEO_COST_PER_SECOND_ESTIMATE * 5;
  const defaultVideoPrompt = AiPrompt && typeof AiPrompt.buildVideoPrompt === 'function'
    ? AiPrompt.buildVideoPrompt({
        kind: clip.kind || 'exterior',
        movement: endImageAbs
          ? 'Ultra-slow continuous architectural gimbal glide transitioning seamlessly from the first frame to the final frame with consistent materials, lighting, and natural life'
          : clip.movement,
        livingPeople: body?.livingPeople !== false,
        livingEnvironment: body?.livingEnvironment !== false,
        pace: body?.pace === 'contemplatif' ? 'contemplative' : 'slow'
      })
    : `${clip.movement}. Strictly preserve building architecture. Gentle tropical breeze moving foliage and clouds, natural residents walking calmly in the scene.`;
  const effectivePrompt = String((body && body.prompt) || metadata.prompt || defaultVideoPrompt).trim();
  const payload = {
    model: VIDEO_MODEL, prompt: effectivePrompt, duration: 5, resolution: '720p', aspect_ratio: '16:9', generate_audio: false,
    provider: { only: ['seed'] },
    frame_images: frameImages
  };
  pendingSubmissions.add(jobKey);
  try {
    const upstream = await fetch('https://openrouter.ai/api/v1/videos', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'ArchiCam Studio' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(180000)
    });
    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return sendJson(res, upstream.status, { error: result.error?.message || result.error || `OpenRouter HTTP ${upstream.status}` });
    if (!result.id || !result.polling_url) return sendJson(res, 502, { error: 'Réponse OpenRouter sans identifiant de suivi.' });
    const job = { id: result.id, status: result.status || 'pending', pollingUrl: result.polling_url, estimatedCost, actualCost: null, clipId, project: slug };
    videoJobs.set(jobKey, job);
    try { persistVideoJob(slug, clipId, job); } catch (error) { console.error('Impossible de persister la tâche vidéo :', error.message); }
    sendJson(res, 202, { clipId, project: slug, jobId: result.id, status: job.status, estimatedCost, model: VIDEO_MODEL, resolution: '720p' });
  } finally { pendingSubmissions.delete(jobKey); }
}

async function refreshVideoJob(slug, clipId, apiKey) {
  const job = videoJobs.get(videoJobKey(slug, clipId));
  if (!job) throw new Error('Aucune tâche de génération locale ne correspond à ce clip.');
  if (['failed', 'cancelled', 'expired'].includes(job.status) || (job.status === 'completed' && job.item)) return job;
  const pollUrl = new URL(`/api/v1/videos/${encodeURIComponent(job.id)}`, 'https://openrouter.ai');
  const poll = await fetch(pollUrl, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(30000) });
  const state = await poll.json().catch(() => ({}));
  if (!poll.ok) throw new Error(state.error?.message || `Suivi OpenRouter HTTP ${poll.status}`);
  job.status = state.status || job.status;
  job.actualCost = Number.isFinite(Number(state.usage?.cost)) ? Number(state.usage.cost) : job.actualCost;
  job.error = state.error || null;
  try { persistVideoJob(slug, clipId, job); } catch (error) { console.error('Impossible de persister le statut vidéo :', error.message); }
  if (job.status === 'completed') {
    const outputUrl = state.unsigned_urls?.[0] || state.urls?.[0] || `https://openrouter.ai/api/v1/videos/${encodeURIComponent(job.id)}/content?index=0`;
    const download = await fetch(outputUrl, { signal: AbortSignal.timeout(600000), headers: outputUrl.startsWith('https://openrouter.ai/api/') ? { Authorization: `Bearer ${apiKey}` } : {} });
    if (!download.ok) throw new Error(`Téléchargement vidéo HTTP ${download.status}`);
    const contentType = (download.headers.get('content-type') || '').toLowerCase();
    const buffer = Buffer.from(await download.arrayBuffer());
    if (!buffer.length || buffer.length > 250 * 1024 * 1024 || (contentType && !contentType.includes('video') && !contentType.includes('octet-stream'))) {
      throw new Error('Le fichier retourné n’est pas une vidéo valide (ou dépasse 250 Mo).');
    }
    const media = ensureProjectMedia(slug);
    const dir = media.videos;
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `${clipId}.mp4`);
    const temp = target + '.tmp';
    fs.writeFileSync(temp, buffer);
    fs.renameSync(temp, target);
    const item = updateVideoManifest(slug, clipId, { size: buffer.length, jobId: job.id, estimatedCost: job.estimatedCost, actualCost: job.actualCost });
    job.size = buffer.length;
    job.item = item;
  }
  return job;
}

function videoStatus(req, res, url) {
  (async () => {
    const key = openRouterKey();
    if (!key) return sendJson(res, 401, { error: 'Clé OpenRouter absente.' });
    const clipId = url.searchParams.get('clipId') || '';
    if (!VIDEO_CLIPS[clipId]) return sendJson(res, 400, { error: 'Clip vidéo non autorisé.' });
    const slug = projectSlug(url.searchParams.get('project'));
    const media = ensureProjectMedia(slug);
    const keyForJob = videoJobKey(slug, clipId);
    if (!videoJobs.has(keyForJob)) {
      const manifest = JSON.parse(fs.readFileSync(media.manifest, 'utf8'));
      const item = manifest.items.find(candidate => candidate && candidate.id === clipId);
      if (item && item.jobId && item.generationStatus) {
        const recovered = { id: item.jobId, status: item.generationStatus, estimatedCost: item.estimatedCost,
          actualCost: item.actualCost, clipId, project: slug,
          item: item.generationStatus === 'completed' && fs.existsSync(path.join(ROOT, item.file)) ? item : undefined, size: item.size };
        videoJobs.set(keyForJob, recovered);
      }
    }
    const job = await refreshVideoJob(slug, clipId, key);
    sendJson(res, 200, { clipId, project: slug, jobId: job.id, status: job.status, estimatedCost: job.estimatedCost,
      actualCost: job.actualCost, size: job.size || null, error: job.error, item: job.item || null });
  })().catch(error => sendJson(res, 502, { error: error.message }));
}

module.exports = { VIDEO_MODEL, VIDEO_COST_PER_SECOND_ESTIMATE, VIDEO_CLIPS, resolveClipSource, videoJobs, videoJobKey, videoQuote, updateVideoManifest, persistVideoJob, submitVideo, refreshVideoJob, videoStatus };
