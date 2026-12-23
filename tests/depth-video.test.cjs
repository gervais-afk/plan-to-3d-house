// Relais « vidéo guidée par la profondeur » (server/routes/depthVideo.js) : devis, envoi, suivi — réseau et FFmpeg simulés.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const relay = require('../server/routes/depthVideo');
const { SEQUENCE_PASSES } = require('../server/routes/projectVideo');

const PROJECT = 'test-l';
const SEQUENCE = 'seq-20261208t101500';
const dir = path.join(__dirname, '..', 'projects', PROJECT, 'generated', 'sequences', SEQUENCE);
const url = (extra = '') => new URL(`http://localhost/api/sequence-depth-video?project=${PROJECT}&sequence=${SEQUENCE}${extra}`);

function fakeRes() {
  const res = { status: 0, body: null, headersSent: false };
  res.writeHead = status => { res.status = status; res.headersSent = true; };
  res.end = text => { res.body = JSON.parse(text); };
  return res;
}
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

function writeSequence(frames) {
  fs.rmSync(dir, { recursive: true, force: true });
  for (const pass of ['depth', 'color']) {
    const folder = path.join(dir, 'seg-01', pass);
    fs.mkdirSync(folder, { recursive: true });
    for (let k = 1; k <= frames; k++) fs.writeFileSync(path.join(folder, `${String(k).padStart(4, '0')}.${pass === 'depth' ? 'png' : 'jpg'}`), 'x');
  }
  fs.writeFileSync(path.join(dir, 'sequence.json'), JSON.stringify({ fps: 24, segments: [{ index: 1, label: 'Séjour', prompt: 'Slow glide' }] }));
}

test.after(() => fs.rmSync(path.join(dir, '..'), { recursive: true, force: true }));

test('la passe clay est acceptée par l’enregistrement des séquences', () => {
  assert.equal(SEQUENCE_PASSES.clay, 'png');
});

test('le coût suit le tarif fal : secondes comptées à 16 images/s', () => {
  assert.equal(relay.estimateCost(80), 0.4);   // 5 s facturées à 0,08 $
  assert.equal(relay.estimateCost(120), 0.6);  // 5 s à 24 i/s = 7,5 s facturées
});

test('la requête impose la profondeur telle quelle et garde le prompt', () => {
  const payload = relay.buildPayload({ prompt: 'p', depthVideoUrl: 'data:video/mp4;base64,AA', referenceUrl: 'data:image/jpeg;base64,BB' });
  assert.equal(payload.preprocess, false);
  assert.equal(payload.match_input_num_frames, true);
  assert.equal(payload.match_input_frames_per_second, true);
  assert.equal(payload.enable_prompt_expansion, false);
  assert.deepEqual(payload.ref_image_urls, ['data:image/jpeg;base64,BB']);
  assert.equal('ref_image_urls' in relay.buildPayload({ prompt: 'p', depthVideoUrl: 'x' }), false);
});

test('envoi puis suivi d’un segment jusqu’au MP4', async () => {
  writeSequence(24);
  const saved = { ...relay.deps };
  process.env.FAL_KEY = 'cle-de-test';
  const calls = [];
  try {
    relay.deps.assemble = async (framesDir, fps, output) => { assert.equal(fps, 24); fs.writeFileSync(output, 'mp4'); return output; };
    relay.deps.fetch = async (target, options = {}) => {
      calls.push({ target, options });
      if (target === `https://queue.fal.run/${relay.DEFAULT_DEPTH_MODEL}`) {
        return json(200, { request_id: 'r1', status_url: 'https://queue.fal.run/s/r1/status', response_url: 'https://queue.fal.run/s/r1' });
      }
      if (target.endsWith('/status')) return json(200, { status: 'COMPLETED' });
      if (target === 'https://queue.fal.run/s/r1') return json(200, { video: { url: 'https://cdn.example/out.mp4' } });
      return { ok: true, status: 200, arrayBuffer: async () => Buffer.from('video-ia') };
    };

    const quoteRes = fakeRes();
    relay.depthVideoQuote(quoteRes, url());
    assert.equal(quoteRes.status, 200);
    assert.equal(quoteRes.body.keyPresent, true);
    assert.equal(quoteRes.body.segments[0].ready, true);

    const submitRes = fakeRes();
    await relay.submitDepthVideo({}, submitRes, url(), { sequence: SEQUENCE, segment: 1 });
    assert.equal(submitRes.status, 202, JSON.stringify(submitRes.body));
    const sent = JSON.parse(calls[0].options.body);
    assert.equal(calls[0].options.headers.Authorization, 'Key cle-de-test');
    assert.equal(sent.prompt, 'Slow glide');
    assert.match(sent.video_url, /^data:video\/mp4;base64,/);

    const again = fakeRes();
    await relay.submitDepthVideo({}, again, url(), { sequence: SEQUENCE, segment: 1 });
    assert.equal(again.status, 409, 'pas de second envoi payant pendant la génération');

    const statusRes = fakeRes();
    await relay.depthVideoStatus(statusRes, url('&segment=1'));
    assert.equal(statusRes.body.status, 'completed');
    assert.equal(statusRes.body.video, `projects/${PROJECT}/generated/sequences/${SEQUENCE}/seg-01/ia-profondeur.mp4`);
    assert.equal(fs.readFileSync(path.join(dir, 'seg-01', 'ia-profondeur.mp4'), 'utf8'), 'video-ia');
  } finally {
    Object.assign(relay.deps, saved);
    delete process.env.FAL_KEY;
  }
});

test('refus clairs : clé absente, segment trop court, séquence inachevée', async () => {
  delete process.env.FAL_KEY;
  if (!relay.falKey()) {
    const res = fakeRes();
    await relay.submitDepthVideo({}, res, url(), { sequence: SEQUENCE, segment: 1 });
    assert.equal(res.status, 401);
  }
  process.env.FAL_KEY = 'cle-de-test';
  try {
    writeSequence(10);
    const short = fakeRes();
    await relay.submitDepthVideo({}, short, url(), { sequence: SEQUENCE, segment: 1 });
    assert.equal(short.status, 400);
    assert.match(short.body.error, /de 17 à 241 images/);

    fs.rmSync(path.join(dir, 'sequence.json'));
    const unfinished = fakeRes();
    await relay.submitDepthVideo({}, unfinished, url(), { sequence: SEQUENCE, segment: 1 });
    assert.equal(unfinished.status, 400);
    assert.match(unfinished.body.error, /séquence inachevée/);

    const bad = fakeRes();
    await relay.submitDepthVideo({}, bad, url(), { sequence: '../x', segment: 1 });
    assert.equal(bad.status, 400);
  } finally { delete process.env.FAL_KEY; }
});

test('double clic : un seul envoi payant, et le verrou se libère après un échec', async () => {
  writeSequence(24);
  const saved = { ...relay.deps };
  process.env.FAL_KEY = 'cle-de-test';
  let sent = 0, status = 500;
  try {
    relay.deps.assemble = async (framesDir, fps, output) => { await new Promise(r => setTimeout(r, 20)); fs.writeFileSync(output, 'mp4'); return output; };
    relay.deps.fetch = async () => { sent++; return json(status, status < 400 ? { request_id: 'r', status_url: 's', response_url: 'u' } : { error: 'panne' }); };
    const submit = async () => { const res = fakeRes(); await relay.submitDepthVideo({}, res, url(), { sequence: SEQUENCE, segment: 1 }); return res.status; };
    assert.deepEqual((await Promise.all([submit(), submit()])).sort(), [409, 500]);
    assert.equal(sent, 1);
    status = 200;
    assert.deepEqual((await Promise.all([submit(), submit(), submit()])).sort(), [202, 409, 409]);
    assert.equal(sent, 2);
  } finally { Object.assign(relay.deps, saved); delete process.env.FAL_KEY; }
});

test('film : la mention non contractuelle est toujours inscrite', () => {
  const { captionFonts, captionFilter } = require('../server/routes/projectVideo');
  assert.match(captionFilter(0), /textfile=title-0\.txt.*textfile=sub-0\.txt/);
  assert.equal(captionFonts(() => false), null, 'sans police, le rendu est refusé au lieu d’omettre la mention');
  const windows = captionFonts(file => /arial\.ttf$/i.test(file) && !file.startsWith('/'));
  assert.ok(windows && windows.serif === windows.sans);
});

// ------------------------------------------------------------------------------------------------ délais, annulation, expiration
async function withJob(fetchFal, run) {
  writeSequence(24);
  const saved = { ...relay.deps }, times = { ...relay.TIMEOUTS };
  process.env.FAL_KEY = 'cle-de-test';
  const file = path.join(dir, 'seg-01', 'ia-profondeur.json');
  const write = job => fs.writeFileSync(file, JSON.stringify({ requestId: 'r1', statusUrl: 'https://queue.fal.run/s/r1/status', responseUrl: 'https://queue.fal.run/s/r1', status: 'in_progress', submittedAt: new Date().toISOString(), ...job }));
  const invoke = async fn => { const res = fakeRes(); await fn(res, url('&segment=1')); return res; };
  try {
    relay.deps.assemble = async (framesDir, fps, output) => { fs.writeFileSync(output, 'mp4'); return output; };
    relay.deps.fetch = fetchFal;
    write({});
    await run({ write, read: () => JSON.parse(fs.readFileSync(file, 'utf8')), status: () => invoke(relay.depthVideoStatus), cancel: () => invoke(relay.cancelDepthVideo),
      submit: async () => { const res = fakeRes(); await relay.submitDepthVideo({}, res, url(), { sequence: SEQUENCE, segment: 1 }); return res; } });
  } finally { Object.assign(relay.deps, saved); Object.assign(relay.TIMEOUTS, times); delete process.env.FAL_KEY; }
}
const silent = (target, { signal }) => new Promise((resolve, reject) => { const keep = setTimeout(() => {}, 5000); signal.addEventListener('abort', () => { clearTimeout(keep); reject(signal.reason); }); });

test('fal muet : le suivi et l’envoi rendent la main, sans perdre la tâche ni bloquer le segment', async () => {
  await withJob(silent, async ({ status, submit, write, read }) => {
    relay.TIMEOUTS.poll = relay.TIMEOUTS.submit = 30;
    await assert.rejects(status(), /pas répondu/);
    assert.equal(read().status, 'in_progress', 'coupure passagère : la tâche reste suivie');
    write({ status: 'failed' });
    const sent = await submit();
    assert.equal(sent.status, 504);
    assert.match(sent.body.error, /tableau de bord/, 'risque de double facturation signalé');
    assert.equal((await submit()).status, 504, 'verrou libéré');
  });
});

test('tâche oubliée par fal, trop ancienne ou vidéo disparue : expirée, et le segment peut être relancé', async () => {
  let reply;
  await withJob(async (target, options = {}) => {
    if (options.method === 'POST') return json(200, { request_id: 'r2', status_url: 'https://queue.fal.run/s/r2/status', response_url: 'u' });
    return reply(target);
  }, async ({ status, submit, write, read }) => {
    reply = () => json(404, {});
    assert.equal((await status()).body.status, 'expired');
    assert.equal((await submit()).status, 202);
    assert.equal(read().cancelUrl, 'https://queue.fal.run/s/r2/cancel');
    write({ submittedAt: new Date(Date.now() - 25 * 3600 * 1000).toISOString() });
    reply = () => json(200, { status: 'IN_QUEUE' });
    assert.equal((await status()).body.status, 'expired');
    write({});
    reply = target => target.endsWith('/status') ? json(200, { status: 'COMPLETED' }) : target.includes('queue') ? json(200, { video: { url: 'https://cdn.example/x.mp4' } })
      : { ok: false, status: 410, arrayBuffer: async () => Buffer.alloc(0) };
    assert.equal((await status()).body.status, 'expired');
    write({});
    reply = target => target.endsWith('/status') ? json(200, { status: 'COMPLETED' }) : json(503, {});
    await assert.rejects(status(), /503/);
    assert.equal(read().status, 'in_progress', 'panne de fal : la vidéo payée n’est pas abandonnée');
  });
});

test('annulation : transmise à fal, refusée si la vidéo est prête, jamais écrasée par un suivi en retard', async () => {
  const calls = [];
  let cancelReply = json(202, { status: 'CANCELLATION_REQUESTED' }), slow = null;
  await withJob(async (target, options = {}) => {
    calls.push([options.method || 'GET', target]);
    if (options.method === 'PUT') return cancelReply;
    if (slow) await slow;
    return json(200, { status: 'IN_PROGRESS' });
  }, async ({ status, cancel, write, read }) => {
    let release; slow = new Promise(r => { release = r; });
    const late = status();
    assert.equal((await cancel()).body.status, 'cancelled');
    assert.deepEqual(calls.at(-1), ['PUT', 'https://queue.fal.run/s/r1/cancel']);
    release();
    assert.equal((await late).body.status, 'cancelled');
    assert.equal(read().status, 'cancelled');
    write({});
    cancelReply = json(400, { status: 'ALREADY_COMPLETED' });
    assert.equal((await cancel()).status, 409);
    assert.equal(read().status, 'in_progress', 'le suivi ira chercher la vidéo');
  });
});

// ------------------------------------------------------------------------------------------------ film maître
const film = require('../server/routes/film');
const { saveSequenceManifest } = require('../server/routes/projectVideo');
const { Readable } = require('node:stream');
const { execFileSync } = require('node:child_process');
const segment = (index, start, end, frames) => ({ index, start, end, frames, label: `S${index}`, seconds: 1 });

test('film : une seule image par jonction, segments disjoints gardés entiers', () => {
  const segments = [segment(1, 0, 0.3, 10), segment(2, 0.3, 0.6, 10), segment(4, 0.8, 1, 10)];
  assert.equal(film.filmFrames(segments), 29);
  const sequence = { fps: 24, width: 1280, height: 720, segments };
  const color = film.assemblyArgs({ dir: 'd', sequence, source: 'color', output: 'o' });
  assert.deepEqual(color.flatMap((a, i) => (a === '-start_number' ? [color[i + 1]] : [])), ['1', '2', '1']);
  const ai = film.assemblyArgs({ dir: 'd', sequence, source: 'ai', output: 'o' }).join(' ');
  assert.equal(ai.split('trim=start_frame=1').length - 1, 1);
});

test('rendu interrompu : manifeste écrit d’avance, avancement compté sans trou, envoi IA refusé avant la fin', async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  const post = manifest => new Promise(resolve => {
    const req = Readable.from([Buffer.from(JSON.stringify({ sequence: SEQUENCE, manifest }))]); req.headers = {};
    const res = fakeRes(), end = res.end; res.setHeader = () => {}; res.end = text => { end(text); resolve(res); };
    saveSequenceManifest(req, res, url());
  });
  const manifest = { fps: 24, width: 64, height: 36, passes: ['color', 'depth'], signature: 'abc', totalSeconds: 52, segments: [segment(1, 0, 1, 20)] };
  assert.equal((await post({ ...manifest, complete: false })).status, 200);
  for (const [pass, ext, last] of [['color', 'jpg', 12], ['depth', 'png', 11]]) {
    fs.mkdirSync(path.join(dir, 'seg-01', pass), { recursive: true });
    for (let k = 1; k <= last; k++) fs.writeFileSync(path.join(dir, 'seg-01', pass, `${String(k).padStart(4, '0')}.${ext}`), 'x');
  }
  fs.writeFileSync(path.join(dir, 'seg-01', 'depth', '0015.png'), 'x');
  const saved = { ...film.deps };
  film.deps.ffmpeg = async () => {};
  try {
    const list = fakeRes(); await film.listSequences(list, url());
    const [entry] = list.body.sequences.filter(s => s.sequence === SEQUENCE);
    assert.equal(entry.segments[0].rendered, 11, 'dernière image complète dans toutes les passes');
    assert.equal(entry.complete, false); assert.equal(entry.signature, 'abc'); assert.equal(entry.totalSeconds, 52);
    const quote = fakeRes(); relay.depthVideoQuote(quote, url());
    assert.equal(quote.status, 400); assert.match(quote.body.error, /inachevée/);
    const early = fakeRes(); await film.assembleFilm(early, url(), { sequence: SEQUENCE, source: 'color' });
    assert.equal(early.status, 400); assert.match(early.body.error, /à terminer pour le segment 1/);
    const created = JSON.parse(fs.readFileSync(path.join(dir, 'sequence.json'))).created;
    await post({ ...manifest, complete: true });
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'sequence.json'))).created, created, 'date de départ gardée');
  } finally { Object.assign(film.deps, saved); }
});

const probe = file => { try { return execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames,width,height,r_frame_rate', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim(); } catch (e) { return e.code === 'ENOENT' ? null : String(e); } };
test('film réel : FFmpeg produit le nombre exact d’images, images 3D comme vidéos IA', { skip: probe(__filename) === null && 'FFmpeg absent' }, async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  const segments = [segment(1, 0, 0.5, 20), segment(2, 0.5, 1, 18)], sequence = { fps: 24, width: 128, height: 72, segments };
  for (const s of segments) {
    const seg = path.join(dir, `seg-0${s.index}`), color = path.join(seg, 'color');
    fs.mkdirSync(color, { recursive: true });
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=128x72:rate=24', '-frames:v', String(s.frames), path.join(color, '%04d.jpg')]);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x96:rate=24', '-frames:v', String(s.frames), '-pix_fmt', 'yuv420p', path.join(seg, 'ia-profondeur.mp4')]);
  }
  for (const source of ['color', 'ai']) {
    const output = path.join(dir, `${source}.mp4`);
    await film.deps.ffmpeg(film.assemblyArgs({ dir, sequence, source, output }));
    assert.equal(probe(output), '128,72,24/1,37', source);
  }
});
