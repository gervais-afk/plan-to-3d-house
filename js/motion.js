/**
 * Retours animés des actions (voir css/motion.css) : message, succès, erreur, chiffres.
 * Chaque fonction rejoue l'animation même si elle est déjà en cours ; le mouvement réduit est géré par le CSS.
 */
const Motion = (() => {
  const replay = (element, className) => {
    if (!element) return;
    element.classList.remove(className);
    void element.offsetWidth; // relance l'animation CSS
    element.classList.add(className);
  };
  /** Nouveau message d'état, avec un léger glissement. */
  function swap(element, text) {
    if (!element) return;
    element.classList.remove('t-success', 't-error');
    element.textContent = text;
    replay(element, 't-swap');
  }
  /** Message de réussite précédé d'une coche tracée. */
  function success(element, text) {
    if (!element) return;
    element.classList.remove('t-error');
    if (window.Icons) Icons.label(element, 'check', text); else element.textContent = text;
    element.classList.add('t-success');
    replay(element, 't-swap');
  }
  /** Message d'erreur et secousse du champ ou du bouton concerné. */
  function error(element, text, target = element) {
    if (element) {
      element.classList.remove('t-success');
      element.textContent = text;
      element.classList.add('t-error');
    }
    replay(target, 't-shake');
  }
  /** Fait apparaître des chiffres l'un après l'autre. */
  function pop(elements) {
    Array.from(elements || []).forEach((element, index) => {
      element.style.setProperty('--i', index);
      replay(element, 't-pop');
    });
  }
  const counters = new WeakMap();
  /**
   * Fait défiler un nombre jusqu'à sa nouvelle valeur. Repart de la valeur affichée et annule l'animation
   * précédente ; immédiat en mouvement réduit, onglet caché ou premier affichage.
   */
  function count(element, value, format = String) {
    if (!element) return;
    const state = counters.get(element) || { shown: null, frame: 0 };
    counters.set(element, state);
    cancelAnimationFrame(state.frame);
    const put = shown => { state.shown = shown; element.textContent = format(shown); };
    const from = state.shown;
    if (from === null || from === value || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) { put(value); return; }
    const start = performance.now(), duration = 440; // --dur-4
    const step = now => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      put(t < 1 ? from + (value - from) * (1 - (1 - t) ** 3) : value);
      if (t < 1) state.frame = requestAnimationFrame(step);
    };
    state.frame = requestAnimationFrame(step);
  }
  return { swap, success, error, pop, count };
})();
window.Motion = Motion;
