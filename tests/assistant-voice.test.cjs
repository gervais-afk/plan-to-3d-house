// Voix de l'assistant (js/assistantVoice.js) : lecture serveur puis repli navigateur, un seul message à la fois, dictée.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const AssistantVoice = require('../js/assistantVoice.js');
const { makeVoiceEnv } = require('./helpers/voiceEnv.cjs');

const voice = (env, cleanText = t => t.replace(/\[\[ACTION:[^\]]*\]\]/g, '').trim()) =>
  AssistantVoice.create({ win: env.win, fetch: env.fetch, cleanText, getTextarea: () => env.textarea });

test('Lecture : voix du serveur, bouton « Arrêter » pendant la lecture, état rétabli à la fin', async () => {
  const env = makeVoiceEnv();
  const v = voice(env);
  const btn = env.button('a');
  await v.speak('Bonjour [[ACTION:save_project|Enregistrer]]', btn);
  assert.deepEqual(env.log, ['synth.cancel', 'fetch api/ai/assistant-tts 7', 'audio blob:1', 'audio.play']);
  assert.equal(btn.textContent, AssistantVoice.STOP_LABEL);
  assert.ok(btn.classList.contains('is-speaking'));
  env.audio.onended();
  assert.equal(btn.textContent, AssistantVoice.LISTEN_LABEL);
  assert.ok(!btn.classList.contains('is-speaking'));
  assert.ok(env.log.includes('revoke blob:1'));
  assert.equal(v.isSpeaking(), false);
});

test('Lecture : repli sur la synthèse du navigateur si le serveur ne renvoie pas d’audio', async () => {
  for (const tts of ['error', 'json', 'throw']) {
    const env = makeVoiceEnv({ tts });
    const btn = env.button('a');
    await voice(env).speak('x'.repeat(2000), btn);
    assert.ok(env.log.includes('fetch api/ai/assistant-tts 1800'), `${tts} : texte borné à 1 800 pour le serveur`);
    assert.ok(env.log.includes('synth.speak fr-FR 1.02 1600'), `${tts} : repli fr-FR borné à 1 600`);
    env.utterance.onend();
    assert.equal(btn.textContent, AssistantVoice.LISTEN_LABEL);
  }
});

test('Lecture : sans serveur ni synthèse, le bouton revient aussitôt à « Écouter »', async () => {
  const env = makeVoiceEnv({ tts: 'error', speechSynthesis: false });
  const btn = env.button('a');
  await voice(env).speak('Bonjour', btn);
  assert.equal(btn.textContent, AssistantVoice.LISTEN_LABEL);
  assert.ok(!btn.classList.contains('is-speaking'));
});

test('Lecture : un seul message à la fois ; recliquer arrête ; texte vide ignoré', async () => {
  const env = makeVoiceEnv();
  const v = voice(env);
  const a = env.button('a'), b = env.button('b');
  await v.speak('Premier', a);
  await v.speak('Second', b);
  assert.equal(a.textContent, AssistantVoice.LISTEN_LABEL, 'le premier bouton est rétabli');
  assert.equal(b.textContent, AssistantVoice.STOP_LABEL);
  assert.equal(env.log.filter(l => l === 'audio.pause').length, 1, 'le premier audio est arrêté');
  await v.speak('Second', b);
  assert.equal(b.textContent, AssistantVoice.LISTEN_LABEL, 'recliquer arrête la lecture');
  const before = env.log.length;
  await v.speak('[[ACTION:save_project|Enregistrer]]', env.button('c'));
  assert.ok(!env.log.slice(before).some(l => l.startsWith('fetch')), 'aucun appel pour un texte vide');
});

test('Dictée : ajoutée au texte déjà saisi, étiquettes du bouton, second clic arrête', () => {
  const env = makeVoiceEnv();
  const v = voice(env);
  const mic = env.button('mic');
  v.setupDictation(mic);
  env.textarea.value = '  Bonjour  ';
  mic.click();
  const rec = env.recognitions[0];
  assert.equal(rec.lang, 'fr-FR');
  assert.equal(rec.interimResults, true);
  assert.equal(mic.textContent, '● Écoute…');
  assert.equal(v.isListening(), true);
  rec.onresult({ results: [[{ transcript: 'ajoute ' }], [{ transcript: 'une terrasse' }]] });
  assert.equal(env.textarea.value, 'Bonjour ajoute une terrasse');
  assert.equal(env.textarea.style.height, '126px', 'hauteur bornée à 126 px');
  mic.click();
  assert.ok(env.log.includes('rec.stop'));
  assert.equal(mic.textContent, AssistantVoice.MIC_LABEL);
  assert.ok(env.log.includes('focus'));
  assert.equal(v.isListening(), false);
});

test('Dictée : bouton masqué sans reconnaissance vocale ; une erreur rétablit le bouton', () => {
  const none = makeVoiceEnv({ recognition: false });
  const hiddenMic = none.button('mic');
  voice(none).setupDictation(hiddenMic);
  assert.equal(hiddenMic.hidden, true);

  const env = makeVoiceEnv();
  const mic = env.button('mic');
  voice(env).setupDictation(mic);
  mic.click();
  env.recognitions[0].onerror();
  assert.equal(mic.textContent, AssistantVoice.MIC_LABEL);
  assert.ok(!mic.classList.contains('is-listening'));
});

test('Câblage : l’assistant délègue à AssistantVoice, chargé avant lui et servi aux invités du portail', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const assistant = read('js/aiAssistant.js');
  assert.match(assistant, /AssistantVoice\.create\(/);
  assert.doesNotMatch(assistant, /SpeechRecognition|speechSynthesis\.speak/, 'la voix ne vit plus dans l’assistant');
  for (const page of ['accueil.html', 'index.html', 'studio.html', 'editor.html']) {
    const src = read(page);
    const at = src.indexOf('js/assistantVoice.js');
    assert.ok(at > 0 && at < src.indexOf('js/aiAssistant.js'), `${page} charge assistantVoice.js avant aiAssistant.js`);
  }
  assert.match(read('server/privatePortal.js'), /'js\/assistantVoice\.js'/);
});
