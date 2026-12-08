// Navigateur simulé pour la voix de l'assistant (js/assistantVoice.js) : synthèse, audio, reconnaissance vocale,
// boutons et zone de saisie. Chaque appel observable est consigné dans env.log.
function makeVoiceEnv({ speechSynthesis = true, recognition = true, tts = 'audio' } = {}) {
  const log = [];
  const button = name => {
    const classes = new Set();
    const listeners = {};
    return {
      name, hidden: false, textContent: '',
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
      addEventListener: (type, fn) => { listeners[type] = fn; },
      click: () => listeners.click && listeners.click()
    };
  };
  const textarea = { value: '', style: {}, scrollHeight: 200, focus: () => log.push('focus') };
  const recognitions = [];
  class SpeechRecognition {
    constructor() { recognitions.push(this); }
    start() { log.push(`rec.start ${this.lang}`); this.onstart && this.onstart(); }
    stop() { log.push('rec.stop'); this.onend && this.onend(); }
  }
  class Audio {
    constructor(url) { this.url = url; log.push(`audio ${url}`); env.audio = this; }
    play() { log.push('audio.play'); return Promise.resolve(); }
    pause() { log.push('audio.pause'); }
  }
  const win = {
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL: u => log.push(`revoke ${u}`) },
    Audio,
    ...(speechSynthesis ? {
      speechSynthesis: { cancel: () => log.push('synth.cancel'), speak: u => { log.push(`synth.speak ${u.lang} ${u.rate} ${u.text.length}`); env.utterance = u; } },
      SpeechSynthesisUtterance: function (text) { this.text = text; }
    } : {}),
    ...(recognition ? { SpeechRecognition } : {})
  };
  const fetch = async (url, options) => {
    log.push(`fetch ${url} ${JSON.parse(options.body).text.length}`);
    if (tts === 'throw') throw new Error('réseau');
    const type = tts === 'audio' ? 'audio/wav' : 'application/json';
    return { ok: tts !== 'error', headers: { get: () => type }, blob: async () => ({}) };
  };
  const env = { log, win, fetch, textarea, recognitions, button, audio: null, utterance: null };
  return env;
}
module.exports = { makeVoiceEnv };
