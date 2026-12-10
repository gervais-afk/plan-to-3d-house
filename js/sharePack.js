/** Pack de partage WhatsApp, balises OpenGraph dynamiques et mode « 4G léger » (?eco=1). */
((global) => {
  const ECHO_STORAGE_KEY = 'archicam.ecoMode';
  const TRUTHY_ECO = new Set(['1', 'true', 'yes', 'oui', 'eco']);
  const FALSY_ECO = new Set(['0', 'false', 'no', 'non']);

  function safeStorage(win) {
    try { return win && win.sessionStorage ? win.sessionStorage : null; }
    catch { return null; }
  }

  function isEcoModeEnabled(win) {
    const target = win || (typeof window !== 'undefined' ? window : null);
    if (!target) return false;
    try {
      const params = new URLSearchParams(String(target.location?.search || ''));
      for (const key of ['eco', 'light']) {
        if (!params.has(key)) continue;
        const val = String(params.get(key) || '').trim().toLowerCase();
        if (TRUTHY_ECO.has(val)) return true;
        if (FALSY_ECO.has(val)) return false;
      }
    } catch { /* URL invalide */ }
    const store = safeStorage(target);
    return store ? store.getItem(ECHO_STORAGE_KEY) === '1' : false;
  }

  function setEcoModePreference(enabled, win) {
    const target = win || (typeof window !== 'undefined' ? window : null);
    const store = safeStorage(target);
    if (!store) return Boolean(enabled);
    try {
      if (enabled) store.setItem(ECHO_STORAGE_KEY, '1');
      else store.removeItem(ECHO_STORAGE_KEY);
    } catch { /* stockage indisponible */ }
    return Boolean(enabled);
  }

  function withEcoParam(rawUrl, enabled = true) {
    const value = String(rawUrl || '').trim();
    if (!value) return '';
    try {
      const base = /^https?:/i.test(value) ? undefined : 'https://archicam.local/';
      const u = new URL(value, base);
      if (enabled) u.searchParams.set('eco', '1');
      else u.searchParams.delete('eco');
      return base ? `${u.pathname.replace(/^\//, '')}${u.search}${u.hash}` : u.toString();
    } catch {
      return value;
    }
  }

  function formatFcfa(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) return '';
    return `${Math.round(num).toLocaleString('fr-FR')} FCFA`;
  }

  function summarizeProject({ project, totals, estimate } = {}) {
    const meta = project?.meta || {};
    const name = String(meta.name || '').trim() || 'Projet architectural';
    const subtitle = String(meta.subtitle || '').trim();
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const levels = new Set([0]);
    for (const item of [...walls, ...rooms]) {
      const lvl = Number(item?.level);
      if (Number.isFinite(lvl) && lvl >= 0) levels.add(Math.floor(lvl));
    }
    const maxLevel = Math.max(0, ...levels);
    const typology = maxLevel === 0 ? 'Plain-pied' : `R+${maxLevel}`;

    let habitable = Number(totals?.habitable);
    if (!Number.isFinite(habitable) || habitable <= 0) {
      habitable = rooms.reduce((sum, r) => {
        if (!r || r.habitable === false) return sum;
        const area = Number(r.area) || ((Number(r.xMax) - Number(r.xMin)) * (Number(r.zMax) - Number(r.zMin)));
        return sum + (Number.isFinite(area) && area > 0 ? area : 0);
      }, 0);
    }

    const roomsCount = rooms.filter(r => r && r.name).length;
    const standing = String(estimate?.standingLabel || estimate?.standing || project?.estimate?.standing || '').trim();
    // Confidentialité : le budget n'apparaît que si meta.budgetShared === true.
    let budgetFcfa = '';
    if (meta.budgetShared === true && estimate) {
      const total = Number(estimate.total ?? estimate.totalFcfa ?? estimate.amount);
      if (Number.isFinite(total) && total > 0) budgetFcfa = formatFcfa(total);
    }
    return {
      name,
      subtitle,
      typology,
      maxLevel,
      habitable: Number.isFinite(habitable) && habitable > 0 ? Math.round(habitable * 10) / 10 : 0,
      roomsCount,
      standing,
      budgetFcfa
    };
  }

  function buildWhatsAppMessage({
    project = null,
    url = '',
    portalUrl = '',
    variantName = '',
    ref = '',
    roleLabel = '',
    expiry = '',
    eco = false,
    totals = null,
    estimate = null
  } = {}) {
    const summary = summarizeProject({ project, totals, estimate });
    const rawLink = String(portalUrl || url || '').trim();
    const finalLink = rawLink ? (eco ? withEcoParam(rawLink, true) : rawLink) : '';
    const specs = [
      summary.typology,
      summary.habitable ? `${summary.habitable.toLocaleString('fr-FR')} m² habitables` : '',
      summary.roomsCount ? `${summary.roomsCount} pièces` : ''
    ].filter(Boolean).join(' · ');

    const lines = [
      'Bonjour,',
      `Voici le dossier architectural « ${summary.name} »${specs ? ` (${specs})` : ''} :`
    ];
    if (finalLink) lines.push(finalLink);
    lines.push('');
    if (variantName) lines.push(`• Version : ${variantName}${ref ? ` (réf. ${ref})` : ''}`);
    if (summary.budgetFcfa) {
      lines.push(`• Enveloppe indicative${summary.standing ? ` (${summary.standing})` : ''} : ${summary.budgetFcfa} (non contractuelle)`);
    }
    if (roleLabel || expiry) {
      lines.push(`• Accès : ${[roleLabel, expiry ? `valable jusqu’au ${expiry}` : ''].filter(Boolean).join(' · ')}`);
    }
    lines.push(eco
      ? '• Mode 4G léger activé (?eco=1) : chargement rapide sur téléphone mobile.'
      : '• Ouvrez ce lien sur téléphone ou ordinateur pour visiter la maquette 3D.');
    return lines.join('\n').trim();
  }

  function buildWhatsAppUrl(text) {
    return `https://wa.me/?text=${encodeURIComponent(String(text || ''))}`;
  }

  function isRasterUrl(file) {
    return /\.(?:jpe?g|png|webp)$/i.test(String(file || '').split('?')[0]);
  }

  function pickCoverImage({ project, media, isAiEligible }) {
    const images = Array.isArray(media?.images) ? media.images : [];
    const renders = Array.isArray(media?.renders) ? media.renders : [];
    const checkEligible = typeof isAiEligible === 'function'
      ? isAiEligible
      : item => {
        const isAi = Boolean(item && (item.ai === true || /^photor-/i.test(String(item.id || '')) || /openrouter/i.test(String(item.generator || ''))));
        if (!isAi) return true;
        return item.fidelity?.version >= 2 && item.fidelity?.verdict === 'faithful';
      };

    const candidates = [...images, ...renders].filter(item => item && item.file && isRasterUrl(item.file) && checkEligible(item));
    const slotFirst = Array.isArray(media?.presentation?.slots) ? media.presentation.slots[0] : null;
    if (slotFirst) {
      const slotted = candidates.find(item => item.file === slotFirst || item.id === slotFirst);
      if (slotted) return slotted.file;
    }
    const published = candidates.find(item => item.catalog !== false && item.category !== 'plan')
      || candidates.find(item => item.category !== 'plan')
      || candidates[0];
    if (published?.file) return published.file;
    const planImg = project?.config?.planImage?.url;
    return isRasterUrl(planImg) ? planImg : '';
  }

  function buildOpenGraphMeta({ slug = '', project = null, media = null, origin = '', portalEnabled = false, hasSession = false, isAiEligible = null } = {}) {
    if (portalEnabled && !hasSession) {
      return {
        fallback: true,
        title: 'ArchiCam Studio — Visite privée',
        description: 'Accès privé à la maquette 3D et aux documents architecturaux.',
        image: ''
      };
    }
    const summary = summarizeProject({ project });
    const title = `${project?.meta?.name ? summary.name : (slug || 'ArchiCam Studio')} — ArchiCam Studio`;
    const parts = [
      summary.typology,
      summary.habitable ? `${summary.habitable.toLocaleString('fr-FR')} m² habitables` : '',
      summary.subtitle || 'Visite 3D interactive, plans et dossier architectural.'
    ].filter(Boolean);
    const description = parts.join(' · ').slice(0, 200);
    const rawImg = pickCoverImage({ project, media, isAiEligible });
    const cleanImg = String(rawImg || '').replace(/^\/+/, '');
    const image = cleanImg
      ? (origin && !/^https?:/i.test(cleanImg) ? `${String(origin).replace(/\/$/, '')}/${cleanImg}` : cleanImg)
      : '';
    return { fallback: false, title, description, image };
  }

  function escapeAttr(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function injectOpenGraphHtml(html, og) {
    if (!og || typeof html !== 'string') return html;
    const title = escapeAttr(og.title || 'ArchiCam Studio');
    const desc = escapeAttr(og.description || '');
    let out = html
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`)
      .replace(/<meta\s+name=["']description["']\s+content=["'][^"']*["']\s*>/i, `<meta name="description" content="${desc}">`)
      .replace(/<meta\s+property=["']og:title["']\s+content=["'][^"']*["']\s*>/i, `<meta property="og:title" content="${title}">`)
      .replace(/<meta\s+property=["']og:description["']\s+content=["'][^"']*["']\s*>/i, `<meta property="og:description" content="${desc}">`);
    if (og.image) {
      const imgTag = `<meta property="og:image" content="${escapeAttr(og.image)}">`;
      if (/<meta\s+property=["']og:image["']/i.test(out)) {
        out = out.replace(/<meta\s+property=["']og:image["']\s+content=["'][^"']*["']\s*>/i, imgTag);
      } else {
        out = out.replace(/(<meta\s+property=["']og:description["'][^>]*>)/i, `$1\n  ${imgTag}`);
      }
    }
    return out;
  }

  const api = {
    isEcoModeEnabled,
    setEcoModePreference,
    withEcoParam,
    summarizeProject,
    buildWhatsAppMessage,
    buildWhatsAppUrl,
    buildOpenGraphMeta,
    injectOpenGraphHtml
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.SharePack = api;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : null);
