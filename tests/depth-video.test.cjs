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
