/**
 * Dialogues de confirmation éditoriaux et notifications discrètes (toast).
 * Remplace les fenêtres natives confirm() du navigateur sans jamais injecter de HTML brut.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ConfirmDialog = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  let queue = Promise.resolve();
  let toastTimer = null;

  function ensureDialog() {
    let dialog = document.getElementById('archicam-confirm-dialog');
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'archicam-confirm-dialog';
    dialog.className = 'editorial-confirm';
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'archicam-confirm-title');
    dialog.setAttribute('aria-describedby', 'archicam-confirm-message');

    const head = document.createElement('div');
    head.className = 'editorial-confirm-head';
    const eyebrow = document.createElement('p');
    eyebrow.id = 'archicam-confirm-eyebrow';
    eyebrow.className = 'editorial-confirm-eyebrow';
    const title = document.createElement('h3');
    title.id = 'archicam-confirm-title';
    title.className = 'editorial-confirm-title';
    head.append(eyebrow, title);

    const body = document.createElement('div');
    body.className = 'editorial-confirm-body';
    const message = document.createElement('p');
    message.id = 'archicam-confirm-message';
    message.className = 'editorial-confirm-message';
    const detail = document.createElement('p');
    detail.id = 'archicam-confirm-detail';
    detail.className = 'editorial-confirm-detail';
    detail.hidden = true;
    body.append(message, detail);

    const actions = document.createElement('div');
    actions.className = 'editorial-confirm-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'archicam-confirm-cancel';
    cancelBtn.className = 'editorial-confirm-btn editorial-confirm-cancel';
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = 'archicam-confirm-ok';
    confirmBtn.className = 'editorial-confirm-btn editorial-confirm-ok';
    actions.append(cancelBtn, confirmBtn);

    dialog.append(head, body, actions);
    document.body.append(dialog);
    return dialog;
  }

  function showConfirm(options) {
    const opts = typeof options === 'string'
      ? { title: 'Confirmation', message: options }
      : (options || {});
    const titleText = opts.title || 'Confirmer l’action';
    const eyebrowText = opts.eyebrow || 'ARCHICAM STUDIO';
    const messageText = opts.message || '';
    const detailText = opts.detail || '';
    const confirmLabel = opts.confirmLabel || 'Confirmer';
    const cancelLabel = opts.cancelLabel || 'Annuler';
    const tone = opts.tone === 'danger' ? 'danger' : 'primary';

    if (typeof document === 'undefined' || !document.body) {
      return Promise.resolve(false);
    }

    const dialog = ensureDialog();
    if (typeof dialog.showModal !== 'function') {
      const fallbackText = [titleText, messageText, detailText].filter(Boolean).join('\n');
      return Promise.resolve(typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(fallbackText) : false);
    }

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.dataset.tone = tone;
    dialog.querySelector('#archicam-confirm-eyebrow').textContent = eyebrowText;
    dialog.querySelector('#archicam-confirm-title').textContent = titleText;
    dialog.querySelector('#archicam-confirm-message').textContent = messageText;
    const detailEl = dialog.querySelector('#archicam-confirm-detail');
    detailEl.textContent = detailText;
    detailEl.hidden = !detailText;

    const cancelBtn = dialog.querySelector('#archicam-confirm-cancel');
    const confirmBtn = dialog.querySelector('#archicam-confirm-ok');
    cancelBtn.textContent = cancelLabel;
    confirmBtn.textContent = confirmLabel;
    confirmBtn.dataset.tone = tone;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (accepted) => {
        if (settled) return;
        settled = true;
        cancelBtn.removeEventListener('click', onCancel);
        confirmBtn.removeEventListener('click', onConfirm);
        dialog.removeEventListener('cancel', onNativeCancel);
        dialog.removeEventListener('click', onBackdrop);
        if (dialog.open) dialog.close();
        if (previousFocus && typeof previousFocus.focus === 'function' && document.contains(previousFocus)) {
          previousFocus.focus();
        }
        resolve(Boolean(accepted));
      };
      const onCancel = () => finish(false);
      const onConfirm = () => finish(true);
      const onNativeCancel = (event) => {
        event.preventDefault();
        finish(false);
      };
      const onBackdrop = (event) => {
        if (event.target === dialog) finish(false);
      };

      cancelBtn.addEventListener('click', onCancel);
      confirmBtn.addEventListener('click', onConfirm);
      dialog.addEventListener('cancel', onNativeCancel);
      dialog.addEventListener('click', onBackdrop);

      dialog.showModal();
      // Sur une action destructive, placer le focus sur Annuler évite une validation accidentelle au clavier.
      (tone === 'danger' ? cancelBtn : confirmBtn).focus();
    });
  }

  function ask(options) {
    const next = queue.then(() => showConfirm(options), () => showConfirm(options));
    queue = next.then(() => undefined, () => undefined);
    return next;
  }

  function toast(message, options = {}) {
    if (typeof document === 'undefined' || !document.body || !message) return;
    const tone = ['info', 'success', 'warn', 'error'].includes(options.tone) ? options.tone : 'info';
    const duration = Number.isFinite(options.duration) ? Math.max(1200, options.duration) : 3200;

    let node = document.getElementById('archicam-editorial-toast');
    if (!node) {
      node = document.createElement('div');
      node.id = 'archicam-editorial-toast';
      node.className = 'editorial-toast';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      document.body.append(node);
    }
    node.dataset.tone = tone;
    node.textContent = String(message);
    node.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      node.classList.remove('is-visible');
    }, duration);
  }

  return { ask, toast };
});
