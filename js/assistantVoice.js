/**
 * VOIX DE L'ASSISTANT — lecture des réponses et dictée du message (js/aiAssistant.js).
 *
 * Lecture : voix serveur (POST api/ai/assistant-tts, Gemini TTS) ; si le serveur ne renvoie pas d'audio
 * (pas de clé, erreur, réseau), repli sur la synthèse vocale du navigateur (speechSynthesis, fr-FR).
 * Un seul message est lu à la fois ; recliquer sur le bouton du message en cours arrête la lecture.
 *
 * Dictée : reconnaissance vocale du navigateur (SpeechRecognition, fr-FR), ajoutée au texte déjà saisi.
 * Sans reconnaissance vocale (Firefox…), le bouton Micro est masqué.
 *
 * Fabrique à dépendances : tout ce qui touche au navigateur est passé à create(), ce qui la rend testable sous Node.
 */
const AssistantVoice = (() => {
  const LISTEN_LABEL = '♪ Écouter';
  const STOP_LABEL = '■ Arrêter';
  const MIC_LABEL = 'Micro';
  const LISTENING_LABEL = '● Écoute…';
  const SERVER_MAX = 1800, BROWSER_MAX = 1600;

  /**
   * @param {object} deps
   * @param {Window} deps.win            speechSynthesis, SpeechSynthesisUtterance, SpeechRecognition, Audio, URL
   * @param {Function} deps.fetch
   * @param {Function} deps.cleanText    texte affichable sans balises d'action
   * @param {Function} deps.getTextarea  zone de saisie du message (lue au moment de la dictée)
   */
  function create({ win, fetch, cleanText = t => String(t || ''), getTextarea = () => null }) {
    let activeAudio = null;
    let activeButton = null;

    function stop() {
      if (activeAudio) {
        activeAudio.pause();
        activeAudio = null;
      }
      if (win.speechSynthesis) {
        try { win.speechSynthesis.cancel(); } catch { /* ignore */ }
      }
      if (activeButton) {
        activeButton.classList.remove('is-speaking');
        activeButton.textContent = LISTEN_LABEL;
        activeButton = null;
      }
    }

    async function speak(text, btn) {
      if (activeButton === btn) { stop(); return; }
      stop();
      const clean = cleanText(text);
      if (!clean) return;

      activeButton = btn;
      btn.classList.add('is-speaking');
      btn.textContent = STOP_LABEL;

      try {
        const res = await fetch('api/ai/assistant-tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: clean.slice(0, SERVER_MAX) })
        });
        if (res.ok && (res.headers.get('content-type') || '').includes('audio/')) {
          const url = win.URL.createObjectURL(await res.blob());
          const audio = new win.Audio(url);
          activeAudio = audio;
          audio.onended = () => { win.URL.revokeObjectURL(url); stop(); };
          audio.onerror = () => { win.URL.revokeObjectURL(url); stop(); };
          await audio.play();
          return;
        }
      } catch { /* repli navigateur ci-dessous */ }

      if (win.speechSynthesis && typeof win.SpeechSynthesisUtterance !== 'undefined') {
        const utt = new win.SpeechSynthesisUtterance(clean.slice(0, BROWSER_MAX));
        utt.lang = 'fr-FR';
        utt.rate = 1.02;
        utt.onend = stop;
        utt.onerror = stop;
        win.speechSynthesis.speak(utt);
      } else {
        stop();
      }
    }

    let recognition = null;
    let listening = false;

    function setupDictation(btn) {
      const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (!SR) { btn.hidden = true; return; }
      const idle = () => {
        listening = false;
        btn.classList.remove('is-listening');
        btn.textContent = MIC_LABEL;
      };
      btn.addEventListener('click', () => {
        if (listening && recognition) {
          try { recognition.stop(); } catch { /* ignore */ }
          return;
        }
        const textarea = getTextarea();
        const rec = new SR();
        rec.lang = 'fr-FR';
        rec.interimResults = true;
        rec.continuous = false;
        const baseText = textarea.value ? `${textarea.value.trim()} ` : '';

        rec.onstart = () => {
          listening = true;
          btn.classList.add('is-listening');
          btn.textContent = LISTENING_LABEL;
        };
        rec.onresult = event => {
          let transcript = '';
          for (let i = 0; i < event.results.length; i++) transcript += event.results[i][0].transcript;
          textarea.value = baseText + transcript;
          textarea.style.height = 'auto';
          textarea.style.height = `${Math.min(126, textarea.scrollHeight)}px`;
        };
        rec.onerror = idle;
        rec.onend = () => {
          idle();
          getTextarea()?.focus();
        };
        recognition = rec;
        try { rec.start(); } catch { /* ignore */ }
      });
    }

    return { speak, stop, setupDictation, isSpeaking: () => Boolean(activeButton), isListening: () => listening };
  }

  return { create, LISTEN_LABEL, STOP_LABEL, MIC_LABEL };
})();

if (typeof window !== 'undefined') window.AssistantVoice = AssistantVoice;
if (typeof module !== 'undefined') module.exports = AssistantVoice;
