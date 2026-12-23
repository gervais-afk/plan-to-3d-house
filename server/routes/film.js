// Film maître : images rendues une à une par la visite (ou vidéos IA d'une séquence) → un seul MP4 H.264.
// Les images restent sur disque jusqu'à l'assemblage : un rendu interrompu reprend à la première image manquante.
const fs = require('fs');
const path = require('path');
const { execFile } = require('node:child_process');
const { projectSlug, ensureProjectMedia } = require('../context');
const { sendJson, updateManifest } = require('../http');
const { sequenceDir } = require('./projectVideo');

const SEQUENCE_ID = /^seq-[0-9]{8}t[0-9]{6}$/i;
const ASSEMBLY_TIMEOUT = 20 * 60 * 1000;
const segName = index => `seg-${String(index).padStart(2, '0')}`;

// Remplaçable par les tests.
const deps = {
  ffmpeg: (args, timeout = ASSEMBLY_TIMEOUT) => new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { timeout, maxBuffer: 4 * 1024 * 1024 }, error => {
      if (!error) return resolve();
      reject(new Error(error.code === 'ENOENT' ? 'FFmpeg est introuvable sur ce poste.' : error.killed ? 'Assemblage trop long : il a été arrêté.' : `FFmpeg : ${String(error.message).slice(-400)}`));
    });
  })
};
let ffmpegReady = null;
const hasFfmpeg = () => (ffmpegReady = ffmpegReady || deps.ffmpeg(['-version'], 10000).then(() => true, () => { ffmpegReady = null; return false; }));

/** Nombre d'images présentes sans trou depuis la première, dans toutes les passes. */
function renderedFrames(dir, segment, passes) {
  const counts = (passes.length ? passes : ['color']).map(pass => {
    const folder = path.join(dir, segName(segment.index), pass);
    if (!fs.existsSync(folder)) return 0;
    const present = new Set(fs.readdirSync(folder).filter(name => /^\d{4}\.(jpg|png)$/.test(name)).map(name => Number(name.slice(0, 4))));
    let n = 0;
    while (present.has(n + 1)) n++;
    return n;
  });
  return Math.min(...counts, segment.frames);
}

/** GET ?project : séquences et films rendus ou interrompus, du plus récent au plus ancien. */
async function listSequences(res, url) {
  let root;
  try { root = path.join(ensureProjectMedia(projectSlug(url.searchParams.get('project'))).generated, 'sequences'); }
  catch (error) { return sendJson(res, 400, { error: error.message }); }
  const names = fs.existsSync(root) ? fs.readdirSync(root).filter(name => SEQUENCE_ID.test(name)).sort().reverse().slice(0, 20) : [];
  const sequences = names.flatMap(name => {
    try {
      const dir = path.join(root, name), meta = JSON.parse(fs.readFileSync(path.join(dir, 'sequence.json'), 'utf8'));
      const segments = meta.segments.map(({ prompt, ...s }) => ({ ...s, rendered: renderedFrames(dir, s, meta.passes || []) }));
      return [{ sequence: name, kind: meta.kind || 'ia', created: meta.created, complete: segments.every(s => s.rendered === s.frames),
        fps: meta.fps, width: meta.width, height: meta.height, passes: meta.passes || [], pace: meta.pace, totalSeconds: meta.totalSeconds || null, blur: Boolean(meta.blur),
        signature: meta.signature || '', livingPeople: meta.livingPeople, livingEnvironment: meta.livingEnvironment, segments }];
    } catch { return []; }
  });
  sendJson(res, 200, { ffmpeg: await hasFfmpeg(), sequences });
}

/**
 * Arguments FFmpeg de l'assemblage. Deux segments qui se suivent partagent leur image de jonction (fin de l'un,
 * début de l'autre) : elle n'est gardée qu'une fois, sinon le film marque un temps d'arrêt à chaque raccord.
 */
function assemblyArgs({ dir, sequence, source, output }) {
  const { fps, width, height, segments } = sequence, inputs = [], filters = [];
  segments.forEach((segment, i) => {
    const joined = i > 0 && Math.abs(segment.start - segments[i - 1].end) < 1e-6;
    const seg = path.join(dir, segName(segment.index));
    if (source === 'ai') inputs.push('-i', path.join(seg, 'ia-profondeur.mp4'));
    else inputs.push('-framerate', String(fps), '-start_number', joined ? '2' : '1', '-i', path.join(seg, 'color', '%04d.jpg'));
    const steps = source === 'ai'
      ? [joined ? 'trim=start_frame=1' : '', 'setpts=PTS-STARTPTS', `scale=${width}:${height}:force_original_aspect_ratio=decrease`, `pad=${width}:${height}:-1:-1`, `fps=${fps}`]
      // JPEG : couleurs pleine échelle BT.601 ; vidéo HD : BT.709 à échelle réduite
      : [`scale=${width}:${height}:in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709`];
    filters.push(`[${i}:v]${[...steps, 'setsar=1', 'format=yuv420p'].filter(Boolean).join(',')}[v${i}]`);
  });
  filters.push(`${segments.map((_, i) => `[v${i}]`).join('')}concat=n=${segments.length}:v=1:a=0[film]`);
  return ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filters.join(';'), '-map', '[film]', '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-an', '-f', 'mp4', output];
}

/** Nombre d'images du film : jonctions comptées une fois. */
const filmFrames = segments => segments.reduce((n, s, i) => n + s.frames - (i > 0 && Math.abs(s.start - segments[i - 1].end) < 1e-6 ? 1 : 0), 0);

const assembling = new Set();
/** POST { sequence, source: 'color' | 'ai' } : assemble le film et l'ajoute à la galerie. */
async function assembleFilm(res, url, body) {
  let dir, media, sequence;
  const source = body && body.source === 'ai' ? 'ai' : 'color';
  try {
    ({ dir } = sequenceDir(url, body && body.sequence));
    media = ensureProjectMedia(projectSlug(url.searchParams.get('project')));
    const file = path.join(dir, 'sequence.json');
    if (!fs.existsSync(file)) throw new Error('séquence introuvable');
    sequence = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!sequence.segments.length) throw new Error('séquence vide');
    const missing = sequence.segments.filter(s => source === 'ai'
      ? !fs.existsSync(path.join(dir, segName(s.index), 'ia-profondeur.mp4'))
      : renderedFrames(dir, s, ['color']) !== s.frames).map(s => s.index);
    if (missing.length) throw new Error(`${source === 'ai' ? 'vidéo IA' : 'images'} à terminer pour ${missing.length > 1 ? 'les segments' : 'le segment'} ${missing.join(', ')}`);
  } catch (error) { return sendJson(res, 400, { error: error.message }); }
  if (assembling.has(dir)) return sendJson(res, 409, { error: 'Ce film est déjà en cours d’assemblage.' });

  assembling.add(dir);
  const film = sequence.kind === 'film', id = film ? `visite-cinematique-${body.sequence.slice(4).toLowerCase()}` : `film-${source === 'ai' ? 'ia' : 'sequence'}-${body.sequence.slice(4).toLowerCase()}`;
  const target = path.join(media.videos, `${id}.mp4`), temp = `${target}.tmp`;
  try {
    fs.mkdirSync(media.videos, { recursive: true });
    await deps.ffmpeg(assemblyArgs({ dir, sequence, source, output: temp }));
    const size = fs.existsSync(temp) ? fs.statSync(temp).size : 0;
    if (!size) throw new Error('FFmpeg n’a produit aucune vidéo.');
    fs.renameSync(temp, target);
    const frames = filmFrames(sequence.segments);
    const item = {
      id, type: 'video', file: `${media.prefix}videos/${id}.mp4`, mimeType: 'video/mp4', format: 'mp4',
      label: film ? 'Visite cinématique' : source === 'ai' ? 'Film IA du parcours' : 'Film du parcours',
      sourceLabel: source === 'ai' ? 'Rendu IA' : 'Film 3D', duration: Math.round(frames / sequence.fps), frames, frameRate: sequence.fps,
      resolution: `${sequence.width}x${sequence.height}`, generator: 'Rendu image par image + FFmpeg H.264', createdAt: new Date().toISOString(), size
    };
    updateManifest(media.manifest, manifest => {
      const index = manifest.items.findIndex(existing => existing && existing.id === id);
      if (index >= 0) manifest.items[index] = { ...manifest.items[index], ...item };
      else manifest.items.push(item);
    });
    // Les images d'un film ne servent qu'à l'assembler ; celles d'une séquence IA sont un livrable.
    if (film) fs.rmSync(dir, { recursive: true, force: true });
    sendJson(res, 200, { ok: true, item });
  } catch (error) {
    fs.rmSync(temp, { force: true });
    sendJson(res, 500, { error: error.message });
  } finally { assembling.delete(dir); }
}

module.exports = { deps, renderedFrames, listSequences, assemblyArgs, filmFrames, assembleFilm };
