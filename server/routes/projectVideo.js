// Vidéo du parcours : enregistrement WebM/MP4, rendu, séquences image par image.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('node:child_process');
const AiPrompt = require('../../js/aiPrompt');
const { projectSlug, ensureProjectMedia, resolveProjectAsset, ROOT, PROJECTS } = require('../context');
const { readOptionalJsonBody, readBody, sendJson, atomicFile, writeJsonAtomic, updateManifest } = require('../http');

// Polices des bandeaux du film. FFmpeg ne lit pas les .woff2 du site (il plante) : polices du système,
// recherchées sur Linux, Windows et macOS.
const CAPTION_FONTS = {
  serif: ['/usr/share/fonts/truetype/noto/NotoSerif-Regular.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
    path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'georgia.ttf'), '/System/Library/Fonts/Supplemental/Georgia.ttf'],
  sans: ['/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'arial.ttf'), '/System/Library/Fonts/Supplemental/Arial.ttf']
};
/** { serif, sans } ou null. Une seule famille présente suffit aux deux usages. */
function captionFonts(exists = fs.existsSync) {
  const serif = CAPTION_FONTS.serif.find(file => exists(file)), sans = CAPTION_FONTS.sans.find(file => exists(file));
  return serif || sans ? { serif: serif || sans, sans: sans || serif } : null;
}

/** Bandeau d'une scène : titre et mention non contractuelle. Chemins relatifs au dossier de travail de FFmpeg. */
function captionFilter(index) {
  return ',drawbox=x=0:y=ih-78:w=iw:h=78:color=#141d17@0.72:t=fill'
    + ',drawbox=x=42:y=ih-62:w=3:h=44:color=#c5a065@0.95:t=fill'
    + `,drawtext=fontfile=serif.ttf:textfile=title-${index}.txt:expansion=none:fontsize=24:fontcolor=#f6f2ea:x=58:y=h-63`
    + `,drawtext=fontfile=sans.ttf:textfile=sub-${index}.txt:expansion=none:fontsize=12:fontcolor=#d6cbb8:x=58:y=h-31`;
}

// Transcode un flux WebM capturé par MediaRecorder en MP4 H.264 universel (iPhone/WhatsApp/Safari) si ffmpeg est présent.
function transcodeWebmToMp4(inputPath, outputPath) {
  return new Promise((resolve) => {
    execFile('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-i', inputPath,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-an', outputPath
    ], { timeout: 90000 }, (err) => {
      if (err || !fs.existsSync(outputPath) || !fs.statSync(outputPath).size) {
        fs.rm(outputPath, { force: true }, () => {});
        return resolve(false);
      }
      resolve(true);
    });
  });
}

// Moteur de rendu vidéo FFmpeg côté serveur : assemble un film réaliste d'architecture HD (MP4 H.264 1280×720)
// avec mouvements caméra lents, fondus enchaînés, mode transition Début→Fin et mixage optionnel voix off + ambiance sonore.
function renderProjectVideo(req, res, url) {
  readOptionalJsonBody(req, 256 * 1024, (parseErr, opts = {}) => {
    if (parseErr) return sendJson(res, 400, { error: parseErr.message });
    let slug;
    let media;
    try { slug = projectSlug(url.searchParams.get('project') || opts?.project); media = ensureProjectMedia(slug); }
    catch (error) { return sendJson(res, 400, { error: error.message }); }

    let projectTitle = slug.replace(/-/g, ' ').toUpperCase();
    const projectJsonPath = path.join(PROJECTS, slug, 'project.json');
    try {
      if (fs.existsSync(projectJsonPath)) {
        const pj = JSON.parse(fs.readFileSync(projectJsonPath, 'utf8'));
        if (pj?.meta?.name) projectTitle = String(pj.meta.name).trim();
      }
    } catch { /* titre par défaut */ }

    let existingManifest = { version: 1, items: [] };
    try {
      if (fs.existsSync(media.manifest)) {
        const parsed = JSON.parse(fs.readFileSync(media.manifest, 'utf8'));
        if (parsed && Array.isArray(parsed.items)) existingManifest = parsed;
      }
    } catch { /* manifeste neuf */ }

    const isTransitionMode = opts && opts.mode === 'transition' && opts.startImage && opts.endImage;
    let scenes = [];

    if (isTransitionMode) {
      const startAsset = resolveProjectAsset(slug, opts.startImage);
      const endAsset = resolveProjectAsset(slug, opts.endImage);
      if (!startAsset || !endAsset) {
        return sendJson(res, 400, { error: 'Images de départ ou d’arrivée introuvables dans ce projet.' });
      }
      scenes = [
        { absPath: startAsset.abs, relFile: startAsset.rel, label: String(opts.startLabel || 'Vue de départ').slice(0, 80) },
        { absPath: endAsset.abs, relFile: endAsset.rel, label: String(opts.endLabel || 'Vue d’arrivée').slice(0, 80) }
      ];
    } else {
      const isExcludedName = (name) => {
        const low = String(name || '').toLowerCase();
        return /apercu|thumb|plan-|plan_|coupe-|coupe_|toiture|facade-avant|photor-cuisine|photor-sejour-etage|photor-perspective-05/.test(low);
      };
      const narrativeRank = (idOrFile) => {
        const s = String(idOrFile || '').toLowerCase();
        if (/photor-perspective-01/.test(s)) return 10;
        if (/photor-perspective-03/.test(s)) return 20;
        if (/photor-sejour-veranda/.test(s)) return 30;
        if (/photor-salle-a-manger/.test(s)) return 40;
        if (/photor-suite-parentale/.test(s)) return 50;
        if (/photor-perspective-04/.test(s)) return 60;
        if (/photor-perspective-02/.test(s)) return 70;
        if (/photor-/.test(s)) return 80;
        if (/perspective-01/.test(s)) return 110;
        if (/perspective-03/.test(s)) return 120;
        if (/interieur-sejour/.test(s)) return 130;
        if (/perspective-02/.test(s)) return 140;
        if (/perspective-04/.test(s)) return 150;
        if (/perspective-05/.test(s)) return 160;
        return 200;
      };
      const cleanCaption = (rawLabel, filename) => {
        let text = String(rawLabel || '').trim();
        if (!text) {
          text = path.basename(filename, path.extname(filename))
            .replace(/^photor-/, '')
            .replace(/[-_]+/g, ' ')
            .replace(/\b\w/g, c => c.toUpperCase());
        }
        return text.replace(/\s*[—-]\s*photor[ée]aliste.*$/i, '').replace(/\s*\(maquette 3D\)\s*/i, '').trim();
      };

      const seenPaths = new Set();
      const picked = [];
      const addScene = (absPath, relFile, label, priority) => {
        if (!absPath || seenPaths.has(absPath) || !fs.existsSync(absPath)) return;
        if (isExcludedName(path.basename(absPath))) return;
        seenPaths.add(absPath);
        picked.push({ absPath, relFile, label: cleanCaption(label, absPath), priority });
      };

      const photorItems = existingManifest.items.filter(it =>
        it && it.type === 'image' && typeof it.file === 'string' && !isExcludedName(it.file) && /^photor-/.test(it.id || '')
      );
      for (const it of photorItems) addScene(path.join(ROOT, it.file), it.file, it.label, narrativeRank(it.id || it.file));

      if (picked.length < 6) {
        for (const it of existingManifest.items) {
          if (!it || it.type !== 'image' || typeof it.file !== 'string' || isExcludedName(it.file)) continue;
          addScene(path.join(ROOT, it.file), it.file, it.label, narrativeRank(it.id || it.file));
        }
      }
      if (picked.length < 4) {
        const collectDir = (dir, baseRel, baseRank) => {
          if (!fs.existsSync(dir)) return;
          for (const name of fs.readdirSync(dir).sort()) {
            if (!/\.(?:jpe?g|png|webp)$/i.test(name) || isExcludedName(name)) continue;
            addScene(path.join(dir, name), `${baseRel}${name}`, '', baseRank + narrativeRank(name));
          }
        };
        collectDir(media.images, `${media.prefix}images/`, 100);
        collectDir(media.renders, `${media.prefix}renders/`, 300);
        collectDir(path.join(PROJECTS, slug, 'planches', 'edition-art'), `projects/${slug}/planches/edition-art/`, 400);
      }
      picked.sort((a, b) => a.priority - b.priority);
      scenes = picked.slice(0, 6);
    }

    if (!scenes.length) return sendJson(res, 400, { error: 'Aucune image disponible dans ce projet pour générer une vidéo.' });

    // Sans police, le film sortirait sans sa mention « non contractuel » : on refuse plutôt que de l'omettre.
    const fonts = captionFonts();
    if (!fonts) return sendJson(res, 503, { error: 'Aucune police système trouvée pour inscrire la mention « non contractuel » sur le film (Georgia, Arial, Noto ou DejaVu).' });

    const voiceAsset = opts && opts.voiceoverFile
      ? resolveProjectAsset(slug, opts.voiceoverFile, path.join('generated', 'audio'))
      : null;
    const withAmbient = Boolean(opts && opts.ambientSound);

    const id = `${isTransitionMode ? 'transition-cinema' : (voiceAsset ? 'film-narre' : 'film-realiste')}-${new Date().toISOString().replace(/[-:.]/g, '')}`;
    const dir = media.videos;
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `${id}.mp4`);
    const tmpCaptionsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archicam-film-'));
    // Copiées à côté des textes : FFmpeg travaille en chemins relatifs, sans échappement propre à Windows.
    fs.copyFileSync(fonts.serif, path.join(tmpCaptionsDir, 'serif.ttf'));
    fs.copyFileSync(fonts.sans, path.join(tmpCaptionsDir, 'sans.ttf'));

    const fps = 25;
    const clipSec = isTransitionMode ? 4.4 : 6.2;
    const xfadeSec = isTransitionMode ? 1.5 : 1.1;
    const clipFrames = Math.round(clipSec * fps);

    const motions = [
      `z='1.00+0.075*(on/${clipFrames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`,
      `z='1.02+0.06*(on/${clipFrames})':x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*(0.62-0.24*(on/${clipFrames}))'`,
      `z='1.08':x='(iw-iw/zoom)*(0.15+0.70*(on/${clipFrames}))':y='ih/2-(ih/zoom/2)'`,
      `z='1.08':x='(iw-iw/zoom)*(0.85-0.70*(on/${clipFrames}))':y='ih/2-(ih/zoom/2)'`,
      `z='1.00+0.07*(on/${clipFrames})':x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*0.48'`,
      `z='1.08-0.075*(on/${clipFrames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`
    ];

    const args = ['-y', '-loglevel', 'error'];
    scenes.forEach(sc => args.push('-i', sc.absPath));
    const voiceInputIdx = voiceAsset ? scenes.length : -1;
    if (voiceAsset) args.push('-i', voiceAsset.abs);

    const filterParts = [];
    scenes.forEach((sc, i) => {
      const motion = motions[i % motions.length];
      const titleFile = path.join(tmpCaptionsDir, `title-${i}.txt`);
      const subFile = path.join(tmpCaptionsDir, `sub-${i}.txt`);
      fs.writeFileSync(titleFile, sc.label, 'utf8');
      fs.writeFileSync(subFile, `${projectTitle.toUpperCase()}  ·  RENDU D’AMBIANCE NON CONTRACTUEL`, 'utf8');

      let chain = `[${i}:v]crop=iw:ih*0.955:0:0,scale=2560:1440:force_original_aspect_ratio=increase,crop=2560:1440,setsar=1,`
        + `zoompan=${motion}:d=${clipFrames}:s=1280x720:fps=${fps},`
        + `eq=contrast=1.03:saturation=1.05:brightness=0.005,format=yuv420p`
        + captionFilter(i);
      chain += `[v${i}]`;
      filterParts.push(chain);
    });

    let lastStream = 'v0';
    for (let i = 1; i < scenes.length; i++) {
      const offset = Number((i * (clipSec - xfadeSec)).toFixed(3));
      const outStream = i === scenes.length - 1 ? 'vxf' : `vx${i}`;
      const xfadeType = isTransitionMode ? 'dissolve' : 'fade';
      filterParts.push(`[${lastStream}][v${i}]xfade=transition=${xfadeType}:duration=${xfadeSec}:offset=${offset}[${outStream}]`);
      lastStream = outStream;
    }

    const totalDuration = Number((scenes.length * clipSec - Math.max(0, scenes.length - 1) * xfadeSec).toFixed(2));
    const fadeOutStart = Math.max(0.5, totalDuration - 0.9).toFixed(2);
    filterParts.push(`[${lastStream}]fade=t=in:st=0:d=0.7,fade=t=out:st=${fadeOutStart}:d=0.9[vout]`);

    // Mixage audio optionnel : voix off d'architecte (Gemini TTS WAV) + lit sonore doux (brise naturelle filtrée)
    let hasAudioTrack = false;
    if (voiceAsset && withAmbient) {
      hasAudioTrack = true;
      filterParts.push(
        `anoisesrc=color=pink:duration=${totalDuration}:sample_rate=44100,lowpass=f=480,highpass=f=90,volume=0.045,afade=t=in:st=0:d=1.2,afade=t=out:st=${fadeOutStart}:d=0.9[amb]`,
        `[${voiceInputIdx}:a]aresample=44100,apad=whole_dur=${totalDuration},atrim=0:${totalDuration},volume=1.15[vox]`,
        `[vox][amb]amix=inputs=2:duration=first:dropout_transition=2[aout]`
      );
    } else if (voiceAsset) {
      hasAudioTrack = true;
      filterParts.push(`[${voiceInputIdx}:a]aresample=44100,apad=whole_dur=${totalDuration},atrim=0:${totalDuration},volume=1.15[aout]`);
    } else if (withAmbient) {
      hasAudioTrack = true;
      filterParts.push(`anoisesrc=color=pink:duration=${totalDuration}:sample_rate=44100,lowpass=f=480,highpass=f=90,volume=0.055,afade=t=in:st=0:d=1.2,afade=t=out:st=${fadeOutStart}:d=0.9[aout]`);
    }

    args.push('-filter_complex', filterParts.join(';'), '-map', '[vout]');
    if (hasAudioTrack) {
      args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '160k', '-shortest');
    }
    args.push(
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '19',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      target
    );

    execFile('ffmpeg', args, { timeout: 180000, cwd: tmpCaptionsDir }, (err) => {
      fs.rm(tmpCaptionsDir, { recursive: true, force: true }, () => {});
      if (err || !fs.existsSync(target) || !fs.statSync(target).size) {
        fs.rm(target, { force: true }, () => {});
        return sendJson(res, 500, { error: `Moteur FFmpeg indisponible ou erreur de rendu (${err?.message || 'échec'}).` });
      }
      try {
        const size = fs.statSync(target).size;
        const file = `${media.prefix}videos/${id}.mp4`;
        const poster = scenes[0]?.relFile || undefined;
        const label = isTransitionMode
          ? `Transition cinéma : ${scenes[0].label} → ${scenes[1].label}`
          : (voiceAsset ? `Film narré d’architecture — ${projectTitle}` : `Film réaliste d’architecture — ${projectTitle}`);
        const item = {
          id, type: 'video', file, poster, mimeType: 'video/mp4', format: 'mp4',
          label,
          duration: Math.round(totalDuration),
          audio: hasAudioTrack,
          generator: voiceAsset ? 'FFmpeg H.264 + Gemini TTS' : 'FFmpeg H.264',
          sourceLabel: isTransitionMode ? 'Transition Début → Fin' : (voiceAsset ? 'Film narré MP4' : 'Film réaliste MP4'),
          notes: isTransitionMode
            ? `Transition fluide HD 1280×720 entre « ${scenes[0].label} » et « ${scenes[1].label} ».`
            : `Film HD 1280×720 (${scenes.length} scènes réalistes${voiceAsset ? ' avec voix off architecte' : ''}${withAmbient ? ' et ambiance sonore douce' : ''}).`,
          createdAt: new Date().toISOString(), size,
          catalog: true, book: true
        };
        // Relu ici, après FFmpeg : un manifeste illisible n'est plus remplacé par une liste vide.
        updateManifest(media.manifest, manifest => { manifest.items.push(item); });
        return sendJson(res, 200, { ok: true, item, framesUsed: scenes.length, scenes: scenes.map(s => s.label), audio: hasAudioTrack });
      } catch (error) {
        return sendJson(res, 500, { error: error.message });
      }
    });
  });
}

// Enregistre une vidéo capturée localement par MediaRecorder (sans appel IA) et la transcode en MP4 H.264 si possible.
function saveVideo(req, res, url) {
  let slug;
  let media;
  try { slug = projectSlug(url.searchParams.get('project')); media = ensureProjectMedia(slug); }
  catch (error) { return sendJson(res, 400, { error: error.message }); }
  const id = String(req.headers['x-video-id'] || '').trim();
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = mime === 'video/mp4' ? 'mp4' : mime === 'video/webm' ? 'webm' : null;
  if (!/^[a-z0-9_-]{1,80}$/i.test(id) || !ext) {
    res.writeHead(ext ? 400 : 415, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Identifiant ou type vidéo invalide (formats acceptés : MP4, WebM).' }));
  }

  const dir = media.videos;
  const target = path.join(dir, `${id}.${ext}`);
  const temp = target + '.tmp';
  const maxBytes = 250 * 1024 * 1024;
  fs.mkdirSync(dir, { recursive: true });
  let size = 0;
  let rejected = false;
  const output = fs.createWriteStream(temp, { flags: 'w' });
  const reject = (status, message) => {
    if (rejected) return;
    rejected = true;
    output.destroy();
    req.resume();
    fs.rm(temp, { force: true }, () => {});
    if (!res.headersSent) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: message }));
    }
  };

  req.on('data', chunk => {
    size += chunk.length;
    if (size > maxBytes) return reject(413, 'Vidéo trop volumineuse (limite 250 Mo).');
    if (!rejected && !output.write(chunk)) req.pause();
  });
  output.on('drain', () => req.resume());
  req.on('end', () => { if (!rejected) output.end(); });
  req.on('error', error => reject(400, error.message));
  output.on('error', error => reject(500, error.message));
  output.on('finish', async () => {
    if (rejected) return;
    if (!size) return reject(400, 'Vidéo vide.');
    try {
      const manifestPath = media.manifest;
      // Contrôle précoce ; le manifeste est relu et mis à jour après la conversion (qui peut durer).
      updateManifest(manifestPath, () => {});
      fs.renameSync(temp, target);

      let finalExt = ext;
      let finalMime = mime;
      let finalSize = size;
      let transcoded = false;
      if (ext === 'webm') {
        const mp4Target = path.join(dir, `${id}.mp4`);
        if (await transcodeWebmToMp4(target, mp4Target)) {
          fs.rm(target, { force: true }, () => {});
          finalExt = 'mp4';
          finalMime = 'video/mp4';
          finalSize = fs.statSync(mp4Target).size;
          transcoded = true;
        }
      }

      const file = `${media.prefix}videos/${id}.${finalExt}`;
      const duration = Math.max(0, Math.min(3600, Number(req.headers['x-video-duration']) || 0));
      const item = {
        id, type: 'video', file, mimeType: finalMime, format: finalExt, label: 'Visite cinématique',
        duration: Math.round(duration),
        generator: transcoded ? 'MediaRecorder + FFmpeg H.264' : 'MediaRecorder local',
        createdAt: new Date().toISOString(), size: finalSize
      };
      updateManifest(manifestPath, manifest => {
        const index = manifest.items.findIndex(existing => existing && existing.id === id);
        if (index >= 0) manifest.items[index] = item;
        else manifest.items.push(item);
      });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, item, transcoded }));
    } catch (error) {
      reject(500, error.message);
    }
  });
}

// ---------------------------------------------------------------------------
// Séquences pour l'IA (js/aiSequence.js) : images du parcours rendues une à une, par segment et par passe.
// projects/<slug>/generated/sequences/<séquence>/seg-01/{color,depth,edges,clay}/0001.jpg|png
// ---------------------------------------------------------------------------
const SEQUENCE_PASSES = { color: 'jpg', depth: 'png', edges: 'png', clay: 'png' };
function sequenceDir(url, sequence) {
  if (!/^seq-[0-9]{8}t[0-9]{6}$/i.test(String(sequence || ''))) throw new Error('identifiant de séquence invalide');
  const media = ensureProjectMedia(projectSlug(url.searchParams.get('project')));
  return { dir: path.join(media.generated, 'sequences', sequence), prefix: `${media.prefix}sequences/${sequence}/` };
}
function saveSequenceFrame(req, res, url) {
  readBody(req, res, 12 * 1024 * 1024, body => {
    try {
      const { sequence, segment, pass, frame, data } = body || {};
      const ext = SEQUENCE_PASSES[pass];
      if (!ext || !Number.isInteger(segment) || segment < 1 || segment > 99 || !Number.isInteger(frame) || frame < 1 || frame > 9999) throw new Error('image de séquence invalide');
      const mime = ext === 'jpg' ? 'jpeg' : 'png';
      const match = new RegExp(`^data:image/${mime};base64,([A-Za-z0-9+/=]+)$`).exec(data || '');
      if (!match) throw new Error('format d’image inattendu');
      const { dir } = sequenceDir(url, sequence);
      const folder = path.join(dir, `seg-${String(segment).padStart(2, '0')}`, pass);
      fs.mkdirSync(folder, { recursive: true });
      atomicFile(path.join(folder, `${String(frame).padStart(4, '0')}.${ext}`), Buffer.from(match[1], 'base64'));
      sendJson(res, 200, { ok: true });
    } catch (error) { sendJson(res, 400, { error: error.message }); }
  });
}
function dropAbandonedFilms(root, keep) {
  if (!fs.existsSync(root)) return;
  fs.readdirSync(root).filter(name => /^seq-[0-9]{8}t[0-9]{6}$/i.test(name) && name !== keep).forEach(name => {
    try {
      if (JSON.parse(fs.readFileSync(path.join(root, name, 'sequence.json'), 'utf8')).kind === 'film') fs.rmSync(path.join(root, name), { recursive: true, force: true });
    } catch { /* dossier illisible : laissé tel quel */ }
  });
}
function saveSequenceManifest(req, res, url) {
  readBody(req, res, 256 * 1024, body => {
    try {
      const { sequence, manifest } = body || {};
      const { dir, prefix } = sequenceDir(url, sequence);
      if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.segments)) throw new Error('manifeste de séquence invalide');
      const film = manifest.kind === 'film', file = path.join(dir, 'sequence.json');
      // Un nouveau film remplace les images de travail d'un film abandonné (jamais une séquence IA).
      if (film && !fs.existsSync(file)) dropAbandonedFilms(path.dirname(dir), path.basename(dir));
      let created = new Date().toISOString();
      try { created = JSON.parse(fs.readFileSync(file, 'utf8')).created || created; } catch { /* première écriture */ }
      fs.mkdirSync(dir, { recursive: true });
      const livingPeople = manifest.livingPeople !== false;
      const livingEnvironment = manifest.livingEnvironment !== false;
      const pace = manifest.pace === 'contemplatif' ? 'contemplative' : 'slow';
      const segsWithPrompts = manifest.segments.slice(0, 99).map(s => {
        const label = String(s.label || '').slice(0, 120);
        const kind = s.aerial || /façade|facade|arrivée|arrivee|extérieur|exterieur|jardin|véranda|veranda|ensemble|envol/i.test(label) ? 'exterior' : 'interior';
        const prompt = AiPrompt && typeof AiPrompt.buildVideoPrompt === 'function'
          ? AiPrompt.buildVideoPrompt({ kind, movement: `Slow continuous architectural camera glide across ${label}`, livingPeople, livingEnvironment, pace })
          : `Ultra-slow architectural gimbal glide across ${label}, strictly preserving walls and geometry, gentle tropical wind swaying foliage, natural shifting light and calm realistic residents moving softly.`;
        return {
          index: Number(s.index), label, frames: Number(s.frames), seconds: Number(s.seconds),
          start: Number(s.start), end: Number(s.end), aerial: Boolean(s.aerial), kind, prompt
        };
      });
      const clean = {
        sequence, project: projectSlug(url.searchParams.get('project')), created,
        // Écrit avant le rendu : `complete` ne passe à vrai qu'une fois toutes les images reçues.
        kind: film ? 'film' : 'ia', complete: manifest.complete !== false, signature: String(manifest.signature || '').slice(0, 40),
        totalSeconds: Number(manifest.totalSeconds) || null, blur: Boolean(manifest.blur),
        fps: Number(manifest.fps) || 24, width: Number(manifest.width) || 1280, height: Number(manifest.height) || 720,
        passes: (manifest.passes || []).filter(p => SEQUENCE_PASSES[p]),
        pace, livingPeople, livingEnvironment,
        segments: segsWithPrompts,
        notice: 'Rendu d’ambiance illustratif non contractuel : la géométrie reste verrouillée par depth + edges ; l’IA sublime matières, lumière, végétation au vent et vie humaine naturelle.'
      };
      writeJsonAtomic(file, clean);
      if (film) return sendJson(res, 200, { ok: true, folder: prefix });
      const lines = [
        'SÉQUENCE CINÉMATOGRAPHIQUE POUR L’IA — ArchiCam Studio',
        `Projet : ${clean.project} · ${clean.fps} images/s · ${clean.width}×${clean.height} · Rythme : ${pace}`,
        `Vie animée : personnages=${livingPeople ? 'oui' : 'non'} · environnement extérieur au vent=${livingEnvironment ? 'oui' : 'non'}`,
        '',
        'Dossiers : seg-XX/color (rendu de la maquette), seg-XX/depth (profondeur, proche = blanc), seg-XX/edges (contours), seg-XX/clay (maquette blanche mate).',
        '',
        'Utilisation :',
        ' - Runway (Aleph / Gen-4, vidéo vers vidéo) ou Luma (Modify) : importer la vidéo color d’un segment, structure élevée (0.85+), coller le prompt du segment ci-dessous.',
        ' - ComfyUI + Wan VACE / ControlNet Depth + Canny : séquence color en entrée, depth et/ou edges en contrôle pour verrouiller murs et ouvertures.',
        ' - Relais intégré « vidéo guidée par la profondeur » (fal.ai, clé fal.key) : depth de chaque segment en contrôle, première image color en référence ; résultat dans seg-XX/ia-profondeur.mp4.',
        '',
        'Assembler un segment en vidéo (ffmpeg) :',
        ...clean.segments.map(s => `  ffmpeg -framerate ${clean.fps} -i seg-${String(s.index).padStart(2, '0')}/color/%04d.jpg -c:v libx264 -pix_fmt yuv420p -crf 16 seg-${String(s.index).padStart(2, '0')}-color.mp4   # ${s.label} (${s.seconds} s)`),
        '',
        'Prompts cinéma IA recommandés par segment (cinématographie lente + personnages + environnement vivant) :',
        ...clean.segments.map(s => `\n[Segment ${String(s.index).padStart(2, '0')} — ${s.label} (${s.seconds} s)]\n${s.prompt}`),
        '',
        clean.notice
      ];
      fs.writeFileSync(path.join(dir, 'LISEZMOI.txt'), lines.join('\n'));
      sendJson(res, 200, { ok: true, folder: prefix });
    } catch (error) { sendJson(res, 400, { error: error.message }); }
  });
}

module.exports = { captionFonts, captionFilter, transcodeWebmToMp4, renderProjectVideo, saveVideo, SEQUENCE_PASSES, sequenceDir, saveSequenceFrame, saveSequenceManifest };
