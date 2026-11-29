/**
 * Sélecteur d'apparence éditorial (Auto / Clair / Sombre) pour les pages publiques
 * (accueil.html, portal.html). Respecte data-scheme et synchronise les logos d'en-tête.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    const api = factory();
    root.ThemeToggle = api;
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => api.init(), { once: true });
      } else {
        api.init();
      }
    }
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const STORAGE_KEY = 'archicam-scheme';
  const MODES = ['auto', 'light', 'dark'];
  const LABELS = {
    auto: 'Thème : Auto',
    light: 'Thème : Clair',
    dark: 'Thème : Sombre'
  };
  const NEXT_LABEL = {
    auto: 'Apparence : Automatique selon le système. Cliquer pour passer en mode clair.',
    light: 'Apparence : Mode clair. Cliquer pour passer en mode sombre.',
    dark: 'Apparence : Mode sombre. Cliquer pour revenir au mode automatique.'
  };

  let mediaQuery = null;
  let initialized = false;

  function normalize(mode) {
    return MODES.includes(mode) ? mode : 'auto';
  }

  function readStored() {
    try {
      return normalize(localStorage.getItem(STORAGE_KEY));
    } catch {
      return 'auto';
    }
  }

  function saveStored(mode) {
    try {
      if (mode === 'auto') localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      /* stockage facultatif */
    }
  }

  function isEffectiveDark(mode) {
    if (mode === 'dark') return true;
    if (mode === 'light') return false;
    return Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function syncLogos(mode) {
    if (typeof document === 'undefined') return;
    const dark = isEffectiveDark(mode);

    // Synchroniser les <picture> avec <source srcset="...logo-dark.svg">
    document.querySelectorAll('picture source[srcset*="archicam-logo-dark.svg"]').forEach((source) => {
      source.media = mode === 'dark' ? 'all' : mode === 'light' ? 'not all' : '(prefers-color-scheme: dark)';
    });

    // Synchroniser les logos <img> simples du portail (en-tête et signature)
    document.querySelectorAll('.portal-brand-logo, .portal-signature img').forEach((img) => {
      const target = dark ? 'assets/archicam-logo-dark.svg' : 'assets/archicam-logo-horizontal.svg';
      if (img.getAttribute('src') !== target) img.setAttribute('src', target);
    });
  }

  function updateButton(mode) {
    if (typeof document === 'undefined') return;
    const btn = document.getElementById('theme-toggle-btn');
    if (!btn) return;
    btn.textContent = LABELS[mode];
    btn.dataset.schemeState = mode;
    btn.setAttribute('aria-label', NEXT_LABEL[mode]);
    btn.title = NEXT_LABEL[mode];
  }

  function apply(mode, { persist = true } = {}) {
    const next = normalize(mode);
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.scheme = next;
    }
    if (persist) saveStored(next);
    syncLogos(next);
    updateButton(next);
    return next;
  }

  function cycle() {
    const current = normalize(document.documentElement?.dataset?.scheme || readStored());
    const next = MODES[(MODES.indexOf(current) + 1) % MODES.length];
    return apply(next, { persist: true });
  }

  function mountButton() {
    if (typeof document === 'undefined') return null;
    if (document.getElementById('theme-toggle-btn')) return document.getElementById('theme-toggle-btn');
    const host = document.querySelector('.masthead-links') || document.querySelector('.portal-brand');
    if (!host) return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'theme-toggle-btn';
    btn.className = 'theme-switch';
    btn.addEventListener('click', () => cycle());
    host.append(btn);
    return btn;
  }

  function init() {
    if (typeof document === 'undefined') return 'auto';
    const current = readStored();
    mountButton();
    apply(current, { persist: false });
    if (!initialized && typeof window !== 'undefined' && window.matchMedia) {
      initialized = true;
      mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        const mode = normalize(document.documentElement?.dataset?.scheme || 'auto');
        if (mode === 'auto') syncLogos('auto');
      };
      if (typeof mediaQuery.addEventListener === 'function') mediaQuery.addEventListener('change', onChange);
    }
    return current;
  }

  return { MODES, STORAGE_KEY, normalize, apply, cycle, init, isEffectiveDark };
});
