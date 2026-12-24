/**
 * IDENTITÉ PDF AGENCE — Charte graphique et cartouche communs à tous les documents ArchiCam Studio
 * (Cahier de plans A3, Catalogue A4 paysage, APS A4 portrait, Brochures client A4 portrait).
 *
 * Règles strictes :
 * 1. Aucun champ administratif n'est inventé (jamais d'indice « A », de client, de lieu ni de date fabriqués).
 * 2. Aucune case vide n'est imprimée dans le cartouche remis au client : les lignes sans valeur sont
 *    masquées et le bloc se resserre. Les champs manquants sont signalés à l'écran avant export via missingFields().
 * 3. L'agence / maître d'œuvre provient du profil du cabinet (/api/cabinet/profile) et/ou de meta.architect ;
 *    en leur absence, la ligne est masquée (jamais « ArchiCam Studio » en maître d'œuvre).
 * 4. Codification documentaire déterministe, identique pour tout projet : <PRÉFIXE>-<NN>
 *    (00 = couverture, 01..NN = planches/pages), avec APS (Avant-projet sommaire), BRO (Brochure),
 *    CAT (Catalogue d'images) et PL (Cahier de plans A3).
 */
const PdfIdentity = (() => {
  'use strict';

  const PALETTE = Object.freeze({
    dark: '#1d2620',
    panel: '#202a23',
    ink: '#1b2320',
    muted: '#5f6a63',
    paper: '#f4f2eb',
    rule: '#c9cbbf',
    ruleDark: '#3d4a3f',
    sand: '#d8c7a0',
    gold: '#b78a3c',
    white: '#ffffff',
    room: '#ebe8de',
    annex: '#dfe5d8',
    glass: '#5b8ea0',
    cut: '#e6dfcd',
    woodDark: '#2c382f',
    woodPaper: '#e7dfcf',
    softLight: '#d5dbd1',
    goldInk: '#7a5a20',
    terra: '#a0583a',
    hair: '#dcd9cd',
    night2: '#26322a'
  });

  const PHASES = Object.freeze({
    ESQ: 'Esquisse',
    APS: 'Avant-projet sommaire',
    APD: 'Avant-projet définitif',
    PC: 'Permis de construire',
    DCE: 'Dossier de consultation',
    EXE: 'Exécution'
  });

  /** Préfixes normalisés des codes cartouche (<PRÉFIXE>-<NN>, 00 = couverture). */
  const DOC_CODES = Object.freeze({
    aps: 'APS',
    brochure: 'BRO',
    catalog: 'CAT',
    devis: 'DEV',
    metre: 'MET',
    book: 'PL'
  });

  const SMALL_WORDS = /^(?:à|a|au|aux|de|du|des|d|la|le|les|l|et|en|sur|sous|avec)$/;

  function woodGrainModule() {
    if (typeof WoodGrain !== 'undefined') return WoodGrain;
    if (typeof globalThis !== 'undefined' && globalThis.WoodGrain) return globalThis.WoodGrain;
    if (typeof module !== 'undefined' && typeof require === 'function') {
      try { return require('./woodGrain.js'); } catch (_) { return null; }
    }
    return null;
  }

  // ---------- Polices intégrées aux PDF ----------
  const SANS = 'ArchiCamSans', SERIF = 'ArchiCamSerif';
  const FONT_FILES = [
    [SANS, 'normal', 'archicam-sans-400.ttf'], [SANS, 'bold', 'archicam-sans-700.ttf'],
    [SERIF, 'normal', 'archicam-serif-400.ttf'], [SERIF, 'bold', 'archicam-serif-600.ttf']
  ];
  const FONT_DIR = 'assets/fonts/pdf/';
  let fontData = null, fontPromise = null;

  function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }

  /**
   * Charge les polices de la charte (copies locales, aucune requête extérieure). Renvoie false si elles
   * manquent : le document est alors composé avec les polices standard plutôt que de ne pas sortir.
   */
  function loadFonts() {
    if (fontData) return Promise.resolve(true);
    fontPromise ||= (async () => {
      if (typeof module !== 'undefined' && typeof require === 'function') {
        const fs = require('node:fs'), path = require('node:path');
        return FONT_FILES.map(([, , file]) => fs.readFileSync(path.join(__dirname, '..', FONT_DIR, file)).toString('base64'));
      }
      return Promise.all(FONT_FILES.map(async ([, , file]) => {
        const response = await fetch(FONT_DIR + file);
        if (!response.ok) throw new Error(`${file} : ${response.status}`);
        return toBase64(await response.arrayBuffer());
      }));
    })().then(data => { fontData = data; return true; }, error => {
      fontPromise = null; // une coupure passagère ne condamne pas les exports suivants
      console.warn('[PDF] Polices de la charte indisponibles, polices standard utilisées :', error.message);
      return false;
    });
    return fontPromise;
  }

  /** Enregistre les polices chargées dans un document ; sans effet si elles ne sont pas disponibles. */
  function applyFonts(doc) {
    if (doc.archicamFonts) return true;
    if (!fontData || typeof doc.addFileToVFS !== 'function' || typeof doc.addFont !== 'function') return false;
    FONT_FILES.forEach(([family, style, file], i) => {
      doc.addFileToVFS(file, fontData[i]);
      doc.addFont(file, family, style, undefined, 'Identity-H');
    });
    doc.archicamFonts = true;
    return true;
  }

  /** Sélectionne la police de la charte (ou son équivalent standard). */
  function face(doc, { serif = false, bold = false } = {}) {
    const family = doc.archicamFonts ? (serif ? SERIF : SANS) : (serif ? 'times' : 'helvetica');
    return doc.setFont(family, bold ? 'bold' : 'normal');
  }

  /** Génère le code cartouche normalisé (<PRÉFIXE>-<NN>), identique pour tout projet. */
  function documentCode(kind, index = 0) {
    const prefix = DOC_CODES[kind] || String(kind || 'DOC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'DOC';
    const num = Math.max(0, Math.floor(Number(index) || 0));
    return `${prefix}-${String(num).padStart(2, '0')}`;
  }

  /** Nettoie les caractères hors table WinAnsi des polices intégrées de jsPDF. */
  function pdfSafe(value) {
    return String(value ?? '')
      .normalize('NFC')
      .replace(/[\u00a0\u2000-\u200a\u202f]/g, ' ')
      .replace(/[\u200b-\u200d]/g, '')
      .replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/№/g, 'n°')
      // Lettres des langues camerounaises absentes des polices : lettre latine la plus proche, jamais un vide.
      .replace(/Ŋ/g, 'Ng').replace(/ŋ/g, 'ng').replace(/Ɛ/g, 'E').replace(/ɛ/g, 'e').replace(/Ɔ/g, 'O').replace(/ɔ/g, 'o').replace(/[Əə]/g, 'e')
      .replace(/[\u0100-\u0151\u0154-\u017f\u01cd-\u01dc]/g, c => c.normalize('NFD')[0])
      .replace(/−/g, '-')
      .replace(/≈/g, 'env.')
      .replace(/[→⇒⟶]/g, '->')
      .replace(/[★☆]/g, '*')
      .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\ufe0f]/gu, '')
      .trim();
  }

  /** « VILLA SERENA » → « Villa Serena » tout en préservant les noms déjà en casse mixte. */
  function nameForDisplay(name = '') {
    const clean = String(name || '').trim();
    if (!clean || clean !== clean.toLocaleUpperCase('fr-FR')) return clean;
    return clean.toLocaleLowerCase('fr-FR').replace(/\p{L}+/gu, (word, offset) =>
      offset && SMALL_WORDS.test(word) ? word : word[0].toLocaleUpperCase('fr-FR') + word.slice(1));
  }

  function cleanStr(value) {
    const s = pdfSafe(value);
    return !s || s === '—' || s === '-' ? '' : s;
  }

  function cleanLogoData(value) {
    const s = String(value || '').trim();
    return /^data:image\/(?:png|jpe?g);base64,[A-Za-z0-9+/=]+$/i.test(s) ? s : '';
  }

  /** Formate uniquement une date explicitement fournie ; renvoie '' si absente (jamais new Date()). */
  function formatDate(raw, { style = 'numeric' } = {}) {
    if (raw === null || raw === undefined || raw === '') return '';
    let parsed = null;
    if (raw instanceof Date) {
      if (!Number.isNaN(raw.getTime())) parsed = raw;
    } else if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return '';
      if (/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(trimmed)) {
        const candidate = new Date(trimmed.length === 10 ? `${trimmed}T12:00:00Z` : trimmed);
        if (!Number.isNaN(candidate.getTime())) parsed = candidate;
      } else {
        return pdfSafe(trimmed);
      }
    }
    if (!parsed) return '';
    if (style === 'long') {
      return pdfSafe(parsed.toLocaleDateString('fr-FR', { year: 'numeric', month: 'long', day: 'numeric' }));
    }
    return pdfSafe(new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(parsed));
  }

  /** Année explicite uniquement si une date a été renseignée ; sinon ''. */
  function extractYear(raw) {
    if (!raw) return '';
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return String(raw.getFullYear());
    const match = String(raw).match(/\b(19|20)\d{2}\b/);
    return match ? match[0] : '';
  }

  /** Surface géométrique d'une pièce (area précalculée, polygone ou rectangle bounds). */
  function roomArea(room) {
    if (!room) return 0;
    if (Number.isFinite(room.area)) return room.area;
    if (Array.isArray(room.poly) && room.poly.length >= 3) {
      let sum = 0;
      for (let i = 0; i < room.poly.length; i++) {
        const [x1, z1] = room.poly[i], [x2, z2] = room.poly[(i + 1) % room.poly.length];
        sum += x1 * z2 - x2 * z1;
      }
      return Math.abs(sum) / 2;
    }
    const b = room.bounds;
    if (b && Number.isFinite(b.xMin) && Number.isFinite(b.xMax) && Number.isFinite(b.zMin) && Number.isFinite(b.zMax)) {
      return Math.max(0, b.xMax - b.xMin) * Math.max(0, b.zMax - b.zMin);
    }
    return 0;
  }

  /**
   * Charge le profil du cabinet depuis GET /api/cabinet/profile (name, architect, logoUrl)
   * et convertit le logo PNG éventuel en data URL pour jsPDF. Sans serveur, renvoie null.
   */
  async function loadCabinetProfile(options = {}) {
    if (options.cabinet && typeof options.cabinet === 'object') return options.cabinet;
    const fetchFn = options.fetch || (typeof fetch === 'function' && typeof window !== 'undefined' ? fetch.bind(window) : null);
    if (!fetchFn) return null;
    try {
      const response = await fetchFn('api/cabinet/profile', { cache: 'no-store' });
      if (!response.ok) return null;
      const profile = await response.json();
      if (!profile || typeof profile !== 'object') return null;
      const out = {
        name: cleanStr(profile.name),
        architect: cleanStr(profile.architect),
        logoUrl: typeof profile.logoUrl === 'string' ? profile.logoUrl : '',
        logoData: cleanLogoData(profile.logoData)
      };
      if (!out.logoData && out.logoUrl && typeof FileReader !== 'undefined') {
        try {
          const logoRes = await fetchFn(out.logoUrl.replace(/^\//, ''), { cache: 'no-store' });
          if (logoRes.ok) {
            const blob = await logoRes.blob();
            out.logoData = await new Promise(resolve => {
              const reader = new FileReader();
              reader.onload = () => resolve(cleanLogoData(reader.result));
              reader.onerror = () => resolve('');
              reader.readAsDataURL(blob);
            });
          }
        } catch (_) { /* logo facultatif */ }
      }
      return out;
    } catch (_) {
      return null;
    }
  }

  function composeAgency(meta, cabinet) {
    const cabName = cleanStr(cabinet?.name);
    const metaArchitect = cleanStr(meta?.architect || meta?.agency);
    const cabArchitect = cleanStr(cabinet?.architect);
    const architect = metaArchitect || cabArchitect;
    const parts = [];
    if (cabName) parts.push(cabName);
    if (architect && !parts.some(p => p.toLocaleLowerCase('fr-FR') === architect.toLocaleLowerCase('fr-FR'))) {
      parts.push(architect);
    }
    return parts.join(' — ');
  }

  /**
   * Extrait les métadonnées véridiques du projet + profil du cabinet pour le cartouche commun.
   * Aucun champ vide n'est comblé par une valeur inventée (et « ArchiCam Studio » n'est jamais maître d'œuvre).
   */
  function extractMeta(data, options = {}) {
    const meta = data?.meta || {};
    const cabinet = options.cabinet || data?.cabinet || null;
    const rawName = cleanStr(meta.name);
    const rawPhase = cleanStr(meta.phase);
    const phase = rawPhase ? (PHASES[rawPhase] || rawPhase) : cleanStr(options.phase);
    const rawDate = options.date !== undefined ? options.date : (meta.issueDate || meta.date);
    const date = formatDate(rawDate, { style: options.dateStyle || 'numeric' });
    const agency = composeAgency(meta, cabinet);
    const cabinetName = cleanStr(cabinet?.name);
    const logoData = cleanLogoData(options.logoData || cabinet?.logoData);
    return {
      project: rawName || 'Projet architectural',
      displayProject: nameForDisplay(rawName || 'Projet'),
      subtitle: cleanStr(meta.subtitle),
      client: cleanStr(meta.client),
      location: cleanStr(meta.location || meta.address),
      phase,
      revision: cleanStr(meta.revision),
      date,
      year: extractYear(rawDate),
      agency,
      cabinetName,
      logoData,
      brand: cabinetName || cleanStr(meta.agency) || 'ARCHICAM STUDIO'
    };
  }

  /**
   * Retourne la liste des champs administratifs absents avant l'export PDF
   * (à afficher à l'écran ; les cases correspondantes sont masquées dans le PDF).
   */
  function missingFields(data, options = {}) {
    const meta = extractMeta(data, options);
    const checks = [
      ['client', 'Maître d\'ouvrage'],
      ['location', 'Localisation'],
      ['agency', 'Agence / maître d\'œuvre'],
      ['phase', 'Phase'],
      ['revision', 'Indice'],
      ['date', 'Date d\'émission']
    ];
    const missing = checks.filter(([key]) => !meta[key]).map(([, label]) => label);
    if (!missing.length) return { missing: [], message: '' };
    const list = missing.map((label, idx) => (idx === 0 ? label : label.charAt(0).toLocaleLowerCase('fr-FR') + label.slice(1))).join(', ');
    return {
      missing,
      message: `${list} non renseigné${missing.length > 1 ? 's' : ''}`
    };
  }

  function textWidth(doc, label, space = 0) {
    const base = typeof doc.getTextWidth === 'function' ? doc.getTextWidth(label) : 0;
    return base + (space && label.length > 1 ? space * (label.length - 1) : 0);
  }

  function text(doc, value, x, y, size = 9, { bold = false, serif = false, color = PALETTE.ink, align, maxWidth, minSize = 0, space = 0 } = {}) {
    let label = pdfSafe(value);
    face(doc, { serif, bold }).setFontSize(size).setTextColor(color);
    // Un libellé trop long est d'abord réduit (jusqu'à minSize), puis seulement coupé.
    while (maxWidth && minSize && size > minSize && textWidth(doc, label, space) > maxWidth) doc.setFontSize(size = Math.max(minSize, size - 0.2));
    const ellipsis = doc.archicamFonts ? '…' : '...';
    if (maxWidth && textWidth(doc, label, space) > maxWidth) {
      while (label.length > 1 && textWidth(doc, label + ellipsis, space) > maxWidth) label = label.slice(0, -1);
      label = label.trimEnd() + ellipsis;
    }
    if (doc.archicamFonts) {
      // Police intégrée : jsPDF compte déjà l'espacement dans ses alignements, on place donc le texte nous-mêmes.
      const width = textWidth(doc, label, space);
      const left = align === 'right' ? x - width : (align === 'center' ? x - width / 2 : x);
      doc.setCharSpace(space);
      doc.text(label, left, y);
      doc.setCharSpace(0);
      return width;
    }
    if (typeof doc.setCharSpace === 'function') doc.setCharSpace(space);
    // jsPDF n'intègre pas charSpace dans le décalage d'alignement droite/centré : on le compense ici.
    const extra = space && label.length > 1 ? space * (label.length - 1) : 0;
    const drawX = align === 'right' ? x - extra : (align === 'center' ? x - extra / 2 : x);
    doc.text(label, drawX, y, align ? { align } : undefined);
    if (typeof doc.setCharSpace === 'function') doc.setCharSpace(0);
  }

  // ---------- Composition commune aux quatre livrables (cahier, catalogue, APS, devis) ----------

  /** Document vierge aux réglages communs : polices de la charte, compression, métadonnées. */
  function newDocument(JsPDF, { format = 'a4', orientation = 'portrait', compress = true, title = '', subject = '', author = '' } = {}) {
    const doc = new JsPDF({ unit: 'mm', format, orientation, compress, putOnlyUsedFonts: true });
    applyFonts(doc);
    if (typeof doc.setProperties === 'function') {
      doc.setProperties({ title: pdfSafe(title), subject: pdfSafe(subject), creator: 'ArchiCam Studio', ...(author ? { author: pdfSafe(author) } : {}) });
    }
    return doc;
  }

  /** Pièce principale au sens immobilier : séjours et chambres (ni cuisine, ni pièce d'eau, ni circulation, ni annexe). */
  const NOT_MAIN = /cuisine|kitchen|salle d.?eau|salle de bains?|bains?|douche|\bwc\b|toilette|palier|escalier|degagement|hall|couloir|circulation|entree|dressing|placard|cellier|magasin|buanderie|rangement|garage|veranda|terrasse|porche/;
  function isMainRoom(room) {
    const name = String(room?.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return room?.habitable !== false && !NOT_MAIN.test(name);
  }

  /** Petites capitales espacées : étiquettes, en-têtes de colonnes, surtitres. */
  function caps(doc, value, x, y, { size = 6.6, color = PALETTE.muted, align, maxWidth, space = 0.28, bold = true } = {}) {
    return text(doc, String(value ?? '').toLocaleUpperCase('fr-FR'), x, y, size, { bold, color, align, maxWidth, minSize: size * 0.82, space });
  }

  /** Paragraphe ; `y` est la première ligne de base, la valeur rendue est la ligne de base suivante. */
  function paragraph(doc, value, x, y, width, { size = 9.4, lineHeight = 1.5, color = PALETTE.ink, serif = false, bold = false, maxLines = Infinity } = {}) {
    face(doc, { serif, bold }).setFontSize(size).setTextColor(color);
    // Un nombre et son unité restent sur la même ligne : l'espace est insécable pendant la coupe seulement.
    let lines = doc.splitTextToSize(pdfSafe(value).replace(/(\d) (?=m²|FCFA|%|\d{3}(?!\d))/g, '$1_'), width).map(line => line.replace(/(\d)_/g, '$1 '));
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[\s,;:.]+$/, '')}${doc.archicamFonts ? '…' : '...'}`;
    }
    const step = size * 0.3528 * lineHeight;
    lines.forEach((line, i) => doc.text(line, x, y + i * step));
    return y + lines.length * step;
  }

  function imageSize(doc, image) {
    const w = Number(image?.width), h = Number(image?.height);
    if (w > 0 && h > 0) return { width: w, height: h };
    try {
      const props = doc.getImageProperties(image.data);
      if (props?.width > 0 && props?.height > 0) return { width: props.width, height: props.height };
    } catch (_) { /* dimensions indisponibles */ }
    return null;
  }

  /** Pose une image sans jamais la déformer : `cover` remplit le cadre (débord masqué), `contain` tient dedans. */
  function placeImage(doc, image, box, { fit = 'cover' } = {}) {
    const format = /^data:image\/png/i.test(image.data) ? 'PNG' : 'JPEG';
    const size = imageSize(doc, image);
    if (!size) { // proportions inconnues : hauteur imposée, largeur déduite par jsPDF, sans déborder du cadre
      doc.saveGraphicsState();
      doc.rect(box.x, box.y, box.w, box.h, null);
      doc.clip();
      doc.discardPath();
      doc.addImage(image.data, format, box.x, box.y, 0, box.h);
      doc.restoreGraphicsState();
      return box;
    }
    const scale = (fit === 'contain' ? Math.min : Math.max)(box.w / size.width, box.h / size.height);
    const w = size.width * scale, h = size.height * scale;
    const at = { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
    const overflows = w > box.w + 0.05 || h > box.h + 0.05;
    if (overflows) {
      doc.saveGraphicsState();
      doc.rect(box.x, box.y, box.w, box.h, null);
      doc.clip();
      doc.discardPath();
    }
    doc.addImage(image.data, format, at.x, at.y, w, h);
    if (overflows) doc.restoreGraphicsState();
    return overflows ? box : at;
  }

  /** Orientation du projet ; `known` est faux tant que l'architecte n'a pas renseigné le nord. */
  function north(data) {
    const raw = data?.config?.northDegrees;
    const known = raw !== undefined && raw !== null && raw !== '' && Number.isFinite(Number(raw));
    return { known, degrees: known ? ((Number(raw) % 360) + 360) % 360 : 0 };
  }

  /** Flèche du nord, unique pour toutes les planches. Un nord non renseigné est annoncé comme tel. */
  function northArrow(doc, data, cx, cy, r = 5, { color = PALETTE.ink, note = true } = {}) {
    const { known, degrees } = north(data);
    const a = degrees * Math.PI / 180, p = (dx, dy) => [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
    const tip = p(0, -r * 0.92), left = p(-r * 0.42, r * 0.55), right = p(r * 0.42, r * 0.55), mid = p(0, r * 0.22);
    doc.setDrawColor(color).setLineWidth(0.18).circle(cx, cy, r, 'S');
    doc.setFillColor(color).triangle(tip[0], tip[1], left[0], left[1], mid[0], mid[1], 'F');
    doc.setLineWidth(0.2).triangle(tip[0], tip[1], right[0], right[1], mid[0], mid[1], 'S');
    const n = p(0, -r - 2.2);
    text(doc, 'N', n[0], n[1] + 1, 7, { bold: true, color, align: 'center' });
    if (note && !known) text(doc, 'Nord à confirmer', cx, cy + r + 4, 6, { color: PALETTE.muted, align: 'center' });
    return known;
  }

  /** Murs d'un niveau tracés en filets, centrés dans `box` : dessin de couverture quand il n'y a pas d'image. */
  function planEmblem(doc, data, level, box, { color = PALETTE.sand, wall = 0.7, partition = 0.35, rooms: roomColor = null } = {}) {
    const on = item => (Number(item.level) || 0) === level;
    const walls = (data?.walls || []).filter(w => on(w) && Array.isArray(w.from) && Array.isArray(w.to));
    if (!walls.length) return false;
    const rooms = (data.rooms || []).filter(r => on(r) && r.bounds);
    const xs = walls.flatMap(w => [w.from[0], w.to[0]]).concat(rooms.flatMap(r => [r.bounds.xMin, r.bounds.xMax]));
    const zs = walls.flatMap(w => [w.from[1], w.to[1]]).concat(rooms.flatMap(r => [r.bounds.zMin, r.bounds.zMax]));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const k = Math.min(box.w / (x1 - x0 || 1), box.h / (z1 - z0 || 1));
    const ox = box.x + (box.w - (x1 - x0) * k) / 2, oz = box.y + (box.h - (z1 - z0) * k) / 2;
    const P = (x, z) => [ox + (x - x0) * k, oz + (z - z0) * k];
    if (roomColor) {
      doc.setDrawColor(roomColor).setLineWidth(0.12);
      rooms.forEach(r => {
        const [ax, az] = P(r.bounds.xMin, r.bounds.zMin), [bx, bz] = P(r.bounds.xMax, r.bounds.zMax);
        doc.rect(ax, az, bx - ax, bz - az);
      });
    }
    doc.setDrawColor(color);
    walls.forEach(w => {
      const len = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) || 1;
      const at = s => P(w.from[0] + (w.to[0] - w.from[0]) * s / len, w.from[1] + (w.to[1] - w.from[1]) * s / len);
      const cuts = (w.openings || []).map(o => [Math.max(0, o.at - o.w / 2), Math.min(len, o.at + o.w / 2)]).sort((a, b) => a[0] - b[0]);
      let start = 0;
      const segment = (a, b) => { if (b - a > 0.05) doc.line(...at(a), ...at(b)); };
      doc.setLineWidth(w.type === 'ext' ? wall : partition);
      cuts.forEach(([a, b]) => { segment(start, a); start = Math.max(start, b); });
      segment(start, len);
    });
    return true;
  }

  const VAT_RATE = 0.1925;
  /**
   * TVA : un référentiel publié HT ou TVA incluse est repris tel quel. S'il ne le précise pas, ses prix sont
   * présentés hors taxes : c'est une convention du cabinet, et la note le dit.
   */
  function vatStatus(rate) {
    if (rate?.ht) return { short: 'Montants hors taxes', added: true, note: 'Montants estimés hors taxes. TVA de 19,25 % en sus si l’entreprise retenue y est assujettie.' };
    if (/TVA .*incluse/.test(rate?.label || '')) return { short: '19,25 % incluse', note: 'Montants toutes taxes comprises : la TVA de 19,25 % est incluse.' };
    return { short: 'Montants hors taxes', added: true, note: 'Montants estimés hors taxes, par convention du cabinet : le référentiel de prix ne précise pas s’il comprend la TVA. TVA de 19,25 % en sus si l’entreprise retenue y est assujettie.' };
  }

  /**
   * TVA et totaux TTC d'une estimation, ou null quand la TVA est déjà dans les prix. Assiette : travaux, imprévus,
   * études et extérieurs ; jamais la taxe de permis ni le terrain (même règle que CostEstimate).
   */
  function vatAmounts(estimate) {
    if (!estimate?.total || !vatStatus(estimate.rate).added) return null;
    const range = pick => ({ low: pick('low'), mid: pick('mid'), high: pick('high') });
    const sum = (list, id, key) => (list || []).filter(item => item.id === id).reduce((s, item) => s + (Number(item[key]) || 0), 0);
    const tax = (base, untaxed) => {
      const vat = range(key => Math.max(0, (Number(base[key]) || 0) - untaxed(key)) * VAT_RATE);
      return { vat, ttc: range(key => (Number(base[key]) || 0) + vat[key]) };
    };
    const permit = key => sum(estimate.lots, 'permis', key);
    return {
      rate: VAT_RATE,
      works: tax(estimate.total, permit),
      overall: estimate.overall ? tax(estimate.overall, key => permit(key) + sum(estimate.annexes, 'terrain', key)) : null
    };
  }

  /** Lignes du bloc d'identification : seules les mentions réellement renseignées. */
  function identityRows(meta) {
    return [
      ['Maître d’ouvrage', meta.client], ['Localisation', meta.location], ['Maître d’œuvre', meta.agency],
      ['Phase', meta.phase], ['Indice', meta.revision], ['Date d’émission', meta.date]
    ].filter(([, value]) => cleanStr(value));
  }

  /** Sommaire : numéro, titre et page. `box.h` borne la hauteur ; un reliquat est annoncé, jamais coupé. */
  function drawToc(doc, box, entries, { scale = 1, dark = true } = {}) {
    if (!entries?.length) return;
    const ink = dark ? '#eef0ea' : PALETTE.ink, soft = dark ? PALETTE.sand : PALETTE.goldInk, rule = dark ? PALETTE.ruleDark : PALETTE.hair;
    caps(doc, 'Sommaire', box.x, box.y, { size: 6.6 * scale, color: soft });
    const top = box.y + 3 * scale, minRow = 4.3 * scale;
    const capacity = Math.max(1, Math.floor((box.h - 3 * scale) / minRow));
    const shown = entries.length > capacity ? entries.slice(0, capacity - 1) : entries;
    const row = Math.min(6.6 * scale, (box.h - 3 * scale) / Math.min(entries.length, capacity));
    const codeW = Math.max(0, ...shown.map(e => (e.code ? 12.5 * scale : 0)));
    const size = Math.min(8.2 * scale, row / 0.3528 * 0.62);
    shown.forEach((entry, i) => {
      const y = top + i * row;
      doc.setDrawColor(rule).setLineWidth(0.12).line(box.x, y, box.x + box.w, y);
      const base = y + row * 0.5 + size * 0.12;
      if (entry.code) text(doc, entry.code, box.x, base, size * 0.86, { bold: true, color: soft });
      text(doc, entry.title, box.x + codeW, base, size, { color: ink, maxWidth: box.w - codeW - 9 * scale, minSize: size * 0.85 });
      if (entry.page) text(doc, String(entry.page), box.x + box.w, base, size, { color: ink, align: 'right' });
    });
    if (shown.length < entries.length) {
      text(doc, `et ${entries.length - shown.length} autres`, box.x + codeW, top + shown.length * row + row * 0.6, size, { color: soft });
    }
  }

  /** Emplacement de l'image de couverture (mm) : toute la largeur en portrait, l'angle haut gauche en paysage. */
  function coverPictureSize(PW, PH) {
    return PW > PH ? { w: PW * 0.64, h: PH * 0.62 } : { w: PW, h: PH * 0.485 };
  }

  /**
   * Couverture commune : l'image (ou, à défaut, le plan en filets), puis des aplats vert nuit pour le titre,
   * le sommaire et l'identification. Rien n'est posé sur l'image, qui n'est ni voilée ni assombrie.
   * Renvoie l'emplacement réservé au sommaire, à remplir une fois les pages connues.
   */
  function drawCover(doc, { width: PW, height: PH, data, meta, kind, code = '', title, subtitle = '', facts = [], image = null, caption = '', source = '', note = '' }) {
    const landscape = PW > PH, k = PW > 400 ? 1.4 : 1, rows = identityRows(meta);
    const size = coverPictureSize(PW, PH);
    if (!landscape && !rows.length) size.h = PH * 0.56; // sans identification à loger, l'image prend la place
    const picture = { x: 0, y: 0, w: size.w, h: size.h };
    doc.setFillColor(PALETTE.dark).rect(0, 0, PW, PH, 'F');
    doc.setFillColor(PALETTE.night2).rect(picture.x, picture.y, picture.w, picture.h, 'F');
    if (image?.data) placeImage(doc, image, picture);
    else {
      const pad = Math.min(picture.w, picture.h) * 0.14;
      planEmblem(doc, data, 0, { x: pad, y: pad, w: picture.w - 2 * pad, h: picture.h - 2 * pad },
        { wall: 0.8 * k, partition: 0.35 * k, rooms: PALETTE.ruleDark });
    }
    doc.setFillColor(PALETTE.gold).rect(0, picture.h, picture.w, 0.9 * k, 'F');

    // Deux blocs : le titre, et la colonne d'information (à droite de l'image en paysage).
    const pad = landscape ? 13 * k : 20;
    const lead = { x: pad, w: landscape ? picture.w - 2 * pad : PW - 2 * pad, y: picture.h };
    const column = landscape ? { x: picture.w + 11 * k, w: PW - picture.w - 22 * k, y: 0 } : { x: pad, w: PW - 2 * pad, y: picture.h };
    let y = column.y + (landscape ? 17 * k : 14);
    const logo = cleanLogoData(meta.logoData);
    let brandX = column.x;
    if (logo) brandX += drawLogo(doc, logo, column.x, y - 7 * k, 22 * k, 9 * k) + 4 * k;
    caps(doc, meta.brand, brandX, y, { size: 7.4 * k, color: PALETTE.white, space: 0.45 * k, maxWidth: column.w - (brandX - column.x) - 18 * k });
    if (code) caps(doc, code, column.x + column.w, y, { size: 6.8 * k, color: PALETTE.sand, align: 'right' });
    y += 4.5 * k;
    doc.setDrawColor(PALETTE.ruleDark).setLineWidth(0.25).line(column.x, y, column.x + column.w, y);

    // Pied : identification du dossier, puis légende de l'image.
    const columns = landscape ? 2 : 3, rowH = 9.6 * k, metaH = Math.ceil(rows.length / columns) * rowH;
    const foot = PH - (landscape ? 11 * k : 13), legend = [caption, source].filter(Boolean).join(' · ');
    const legendAt = landscape ? lead : column;
    if (legend) text(doc, `En couverture : ${legend}`, legendAt.x, foot, 6.2 * k, { color: PALETTE.sand, maxWidth: legendAt.w, minSize: 5.4 * k });
    const noteY = foot - (legend && !landscape ? 4.5 * k : 0);
    if (note) text(doc, note, column.x, noteY, 6.2 * k, { color: PALETTE.sand, maxWidth: column.w, minSize: 5 * k });
    const metaTop = noteY - (note ? 5 * k : 0) - metaH - (landscape ? 0 : 1);
    rows.forEach(([label, value], i) => {
      const cw = column.w / columns, cx = column.x + (i % columns) * cw, cy = metaTop + Math.floor(i / columns) * rowH;
      caps(doc, label, cx, cy + 1.5 * k, { size: 5.8 * k, color: PALETTE.sand, maxWidth: cw - 3 * k });
      text(doc, value, cx, cy + 5.6 * k, 8 * k, { color: PALETTE.white, maxWidth: cw - 3 * k, minSize: 6.2 * k });
    });
    if (rows.length) doc.setDrawColor(PALETTE.ruleDark).setLineWidth(0.25).line(column.x, metaTop - 4 * k, column.x + column.w, metaTop - 4 * k);
    const bottom = rows.length ? metaTop - 8 * k : metaTop - 3 * k;

    // Titre, sous-titre et chiffres clés.
    const textW = landscape ? lead.w : lead.w * 0.58;
    let ty = lead.y + (landscape ? 13 * k : 31.5);
    caps(doc, kind, lead.x, ty, { size: 7 * k, color: PALETTE.gold, space: 0.4 * k, maxWidth: textW });
    let fontSize = (landscape ? 32 : 28) * k;
    face(doc, { serif: true, bold: true }).setFontSize(fontSize);
    const name = pdfSafe(title);
    const longest = () => Math.max(...name.split(/\s+/).map(word => doc.getTextWidth(word)));
    while (fontSize > 14 * k && (longest() > textW || doc.splitTextToSize(name, textW).length > (landscape ? 1 : 2))) doc.setFontSize(fontSize -= 1);
    const lines = doc.splitTextToSize(name, textW), step = fontSize * 0.3528 * 1.12;
    ty += fontSize * 0.3528 + 4 * k;
    doc.setTextColor(PALETTE.white);
    lines.forEach((line, i) => doc.text(line, lead.x, ty + i * step));
    ty += (lines.length - 1) * step + 7.5 * k;
    if (subtitle) ty = paragraph(doc, subtitle, lead.x, ty, textW, { size: 9 * k, color: PALETTE.softLight, maxLines: landscape ? 2 : 3 });
    ty = landscape ? Math.max(ty + 1.5 * k, foot - 22 * k) : ty + 5;
    const fw = textW / Math.max(1, facts.length);
    facts.forEach(([value, label], i) => {
      text(doc, value, lead.x + i * fw, ty + 5 * k, 15 * k, { serif: true, bold: true, color: PALETTE.white, maxWidth: fw - 3 * k, minSize: 9 * k });
      caps(doc, label, lead.x + i * fw, ty + 9.8 * k, { size: 5.8 * k, color: PALETTE.gold, maxWidth: fw - 3 * k });
    });
    return landscape
      ? { x: column.x, y: y + 11 * k, w: column.w, h: Math.max(0, bottom - y - 11 * k), scale: k }
      : { x: column.x + column.w * 0.66, y: lead.y + 31.5, w: column.w * 0.34, h: Math.max(0, bottom - lead.y - 31.5), scale: k };
  }

  /**
   * Flux de pages A4 (APS, devis) : fond, en-tête, titre de chapitre, sauts de page et tableaux.
   * Tout ce qui est écrit passe par `y`, la prochaine position libre.
   */
  function flow(doc, { meta, kind, width: PW = 210, height: PH = 297, margin = 20, numbered = false }) {
    const W = PW - 2 * margin, top = 53, bottom = PH - 26;
    const ctx = { doc, x: margin, w: W, top, bottom, y: top, title: '', number: '', chapters: [] };

    // `numbered` : les chapitres se numérotent seuls, dans l'ordre où ils sont composés.
    ctx.page = (title, { number, lead = '', continued = false } = {}) => {
      number ??= numbered && !continued ? String(ctx.chapters.length + 1) : ctx.number;
      doc.addPage();
      ctx.title = title;
      ctx.number = number;
      if (!continued) ctx.chapters.push({ code: number, title, page: doc.getNumberOfPages() });
      doc.setFillColor(PALETTE.paper).rect(0, 0, PW, PH, 'F');
      caps(doc, meta.brand, margin, 14, { size: 6.6, color: PALETTE.ink, maxWidth: W * 0.5 });
      caps(doc, kind, PW - margin, 14, { size: 6.6, color: PALETTE.goldInk, align: 'right', maxWidth: W * 0.45 });
      doc.setDrawColor(PALETTE.ink).setLineWidth(0.2).line(margin, 17.5, PW - margin, 17.5);
      const label = continued ? `${title} (suite)` : title;
      if (number) text(doc, number, margin, 35, continued ? 14 : 22, { serif: true, color: PALETTE.gold });
      text(doc, label, margin + (number ? 13 : 0), 35, continued ? 14 : 22, { serif: true, bold: true, maxWidth: W - 13, minSize: 13 });
      ctx.y = continued ? 47 : top;
      if (lead) ctx.y = paragraph(doc, lead, margin, 45, W, { size: 9.4, color: PALETTE.muted }) + 6;
      return ctx;
    };
    ctx.need = (height, onBreak) => {
      if (ctx.y + height <= bottom) return false;
      ctx.page(ctx.title, { continued: true });
      if (onBreak) onBreak();
      return true;
    };
    ctx.heading = (label, { keep = 24 } = {}) => {
      ctx.need(keep);
      text(doc, label, margin, ctx.y + 2, 12.5, { serif: true, bold: true, maxWidth: W });
      ctx.y += 9;
    };
    ctx.paragraph = (value, options = {}) => {
      const size = options.size || 9.4;
      face(doc, options).setFontSize(size);
      const lines = doc.splitTextToSize(pdfSafe(value), options.width || W).length;
      ctx.need(Math.min(lines, 6) * size * 0.3528 * 1.5);
      ctx.y = paragraph(doc, value, margin, ctx.y, options.width || W, { ...options, size }) + (options.after ?? 3);
    };
    ctx.bullets = (items, { size = 9 } = {}) => {
      const step = size * 0.3528 * 1.45;
      items.forEach(item => {
        face(doc).setFontSize(size);
        const lines = doc.splitTextToSize(pdfSafe(item), W - 6);
        ctx.need(lines.length * step + 1.6);
        doc.setFillColor(PALETTE.gold).rect(margin, ctx.y - 1.7, 2.2, 0.5, 'F');
        ctx.y = paragraph(doc, item, margin + 6, ctx.y, W - 6, { size, lineHeight: 1.45 }) + 1.6;
      });
    };
    /** Fiche étiquette / valeur sur plusieurs colonnes ; une valeur absente devient un champ à compléter. */
    ctx.fields = (entries, { columns = 2 } = {}) => {
      const cw = W / columns, height = 11.5;
      for (let i = 0; i < entries.length; i += columns) {
        ctx.need(height);
        entries.slice(i, i + columns).forEach(([label, value], c) => {
          const cx = margin + c * cw, inner = cw - 6;
          caps(doc, label, cx, ctx.y, { size: 6, maxWidth: inner });
          if (cleanStr(value)) text(doc, value, cx, ctx.y + 5, 9.6, { bold: true, maxWidth: inner, minSize: 7.4 });
          else {
            text(doc, 'À compléter', cx, ctx.y + 5, 8, { color: PALETTE.muted });
            doc.setDrawColor(PALETTE.rule).setLineWidth(0.2).line(cx + 20, ctx.y + 5.2, cx + inner, ctx.y + 5.2);
          }
        });
        ctx.y += height;
      }
    };
    /**
     * Tableau. Colonnes : { label, w (part de la largeur), align, bold, color, fill }. Une colonne `fill` se remplit à
     * la main : une cellule vide ('') y devient une case blanche. Lignes : tableau de cellules ou
     * { cells, kind, note } avec kind = 'sub' (sous-total), 'total' ou 'group' (intertitre) ; `note` est une
     * précision discrète, imprimée sous la ligne et sur toute sa largeur. Une ligne n'est jamais
     * coupée entre deux pages et l'en-tête est répété.
     */
    ctx.table = (columns, rows, { size = 8.6, pad = 2.05 } = {}) => {
      const sum = columns.reduce((s, c) => s + c.w, 0);
      let cursor = margin;
      const cols = columns.map(c => { const w = W * c.w / sum, col = { ...c, x: cursor, width: w }; cursor += w; return col; });
      const step = size * 0.3528 * 1.32;
      const firstFill = cols.find(c => c.fill), noteW = firstFill ? firstFill.x - margin : W; // une note ne passe pas sous les cases
      const head = () => {
        cols.forEach(c => caps(doc, c.label, c.align === 'right' ? c.x + c.width : c.x, ctx.y, { size: 6.1, align: c.align, maxWidth: c.width - 3 }));
        doc.setDrawColor(PALETTE.ink).setLineWidth(0.35).line(margin, ctx.y + 2.2, margin + W, ctx.y + 2.2);
        ctx.y += 2.2;
      };
      ctx.need(22);
      head();
      rows.forEach((entry, index) => {
        const row = Array.isArray(entry) ? { cells: entry } : entry;
        const strong = row.kind === 'total' || row.kind === 'sub' || row.kind === 'group';
        const fontSize = row.kind === 'total' ? size + 0.8 : size;
        const wrapped = cols.map((c, i) => {
          if (c.align === 'right') return null;
          face(doc, { bold: strong || c.bold }).setFontSize(fontSize);
          return doc.splitTextToSize(pdfSafe(row.cells[i] ?? ''), (row.kind === 'group' ? W : c.width) - 4);
        });
        const lineCount = Math.max(1, ...wrapped.map(l => l?.length || 1));
        const noteSize = 6.9, noteStep = noteSize * 0.3528 * 1.3;
        let note = [];
        if (row.note) { face(doc, {}).setFontSize(noteSize); note = doc.splitTextToSize(pdfSafe(row.note), noteW - 4); }
        const height = lineCount * step + note.length * noteStep + 2 * pad + (row.kind === 'total' ? 1.4 : 0);
        // Un total ou un sous-total ne se retrouve jamais seul en tête de page, ni un intertitre seul en pied de page.
        const next = rows[index + 1];
        ctx.need(height + (next && next.kind === 'total' ? height + 2 : next && next.kind === 'sub' ? step + 2 * pad : row.kind === 'group' ? 16 : 0), head);
        if (row.kind === 'total') {
          doc.setFillColor(PALETTE.dark).rect(margin, ctx.y, W, height, 'F');
        } else if (row.kind === 'sub') {
          doc.setFillColor('#e9e5d8').rect(margin, ctx.y, W, height, 'F');
        }
        const inset = row.kind === 'total' || row.kind === 'sub' ? 2.5 : 0;
        const base = ctx.y + pad + size * 0.3528 * 0.86 + (row.kind === 'total' ? 0.8 : 0);
        cols.forEach((c, i) => {
          const value = row.cells[i];
          if (c.fill && value === '') doc.setFillColor(PALETTE.white).setDrawColor(PALETTE.rule).setLineWidth(0.2).rect(c.x + 1.5, ctx.y + 0.8, c.width - 1.5 - (inset ? 1 : 0), height - 1.6, 'FD');
          if (value === undefined || value === null || value === '') return;
          const color = row.kind === 'total' ? PALETTE.white : (row.kind === 'group' ? PALETTE.goldInk : (strong ? PALETTE.ink : c.color || PALETTE.ink));
          if (c.align === 'right') {
            text(doc, value, c.x + c.width - (i === cols.length - 1 ? inset : 0), base, fontSize, { bold: strong || c.bold, color, align: 'right', maxWidth: c.width - 1, minSize: 6.4 });
          } else {
            face(doc, { bold: strong || c.bold }).setFontSize(fontSize).setTextColor(color);
            wrapped[i].forEach((line, n) => doc.text(line, c.x + (i === 0 ? inset : 0), base + n * step));
          }
        });
        if (note.length) {
          face(doc, {}).setFontSize(noteSize).setTextColor(PALETTE.muted);
          note.forEach((line, n) => doc.text(line, margin, base + lineCount * step - 0.4 + n * noteStep));
        }
        ctx.y += height;
        if (!inset) doc.setDrawColor(PALETTE.hair).setLineWidth(0.15).line(margin, ctx.y, margin + W, ctx.y);
      });
      ctx.y += 8;
    };
    /** Mentions à écrire à la main : un intitulé et une ligne vide. */
    ctx.blanks = (labels, { columns = 2 } = {}) => {
      const cw = W / columns, height = 13;
      for (let i = 0; i < labels.length; i += columns) {
        ctx.need(height);
        labels.slice(i, i + columns).forEach((label, c) => {
          const cx = margin + c * cw, inner = cw - 6;
          caps(doc, label, cx, ctx.y, { size: 6, maxWidth: inner });
          doc.setDrawColor(PALETTE.rule).setLineWidth(0.2).line(cx, ctx.y + 7.6, cx + inner, ctx.y + 7.6);
        });
        ctx.y += height;
      }
    };
    /** Cadre de signature à remplir à la main. */
    ctx.signatures = (columns, title = 'Bon pour accord') => {
      const gap = 6, cw = (W - gap * (columns.length - 1)) / columns.length, h = 38;
      ctx.need(h + 12);
      text(doc, title, margin, ctx.y + 2, 12.5, { serif: true, bold: true });
      ctx.y += 7;
      columns.forEach(([label, value], i) => {
        const cx = margin + i * (cw + gap);
        doc.setFillColor(PALETTE.white).setDrawColor(PALETTE.rule).setLineWidth(0.25).rect(cx, ctx.y, cw, h, 'FD');
        caps(doc, label, cx + 4, ctx.y + 6, { size: 6.2, maxWidth: cw - 8 });
        text(doc, 'Nom', cx + 4, ctx.y + 13, 7.6, { color: PALETTE.muted });
        if (cleanStr(value)) text(doc, value, cx + 14, ctx.y + 13, 8.8, { maxWidth: cw - 18, minSize: 7 });
        else doc.setDrawColor(PALETTE.rule).setLineWidth(0.2).line(cx + 14, ctx.y + 13.4, cx + cw - 4, ctx.y + 13.4);
        text(doc, 'Date', cx + 4, ctx.y + 20, 7.6, { color: PALETTE.muted });
        doc.setDrawColor(PALETTE.rule).line(cx + 14, ctx.y + 20.4, cx + cw - 4, ctx.y + 20.4);
        text(doc, 'Signature', cx + 4, ctx.y + 27, 7.6, { color: PALETTE.muted });
      });
      ctx.y += h + 6;
    };
    return ctx;
  }

  /** Pied de page et pagination, posés une fois le nombre de pages connu (la couverture n'en porte pas). */
  function finish(doc, { meta, kind, width: PW = 210, height: PH = 297, margin = 20 }) {
    const pages = doc.getNumberOfPages();
    const label = [meta.displayProject || meta.project, kind, meta.revision && `indice ${meta.revision}`, meta.date].filter(Boolean).join(' · ');
    for (let page = 2; page <= pages; page++) {
      doc.setPage(page);
      doc.setDrawColor(PALETTE.rule).setLineWidth(0.2).line(margin, PH - 15, PW - margin, PH - 15);
      text(doc, label, margin, PH - 10, 7, { color: PALETTE.muted, maxWidth: PW - 2 * margin - 30 });
      text(doc, `Page ${page} / ${pages}`, PW - margin, PH - 10, 7, { bold: true, align: 'right' });
    }
    return pages;
  }

  /** Repères de coupe discrets aux quatre coins (marque d'atelier). */
  function cropMarks(doc, x, y, w, h, color = PALETTE.gold, len = 5.5, gap = 1.5) {
    doc.setDrawColor(color).setLineWidth(0.25);
    [[x, y, -1, -1], [x + w, y, 1, -1], [x, y + h, -1, 1], [x + w, y + h, 1, 1]].forEach(([cx, cy, sx, sy]) => {
      doc.line(cx + sx * gap, cy, cx + sx * (gap + len), cy);
      doc.line(cx, cy + sy * gap, cx, cy + sy * (gap + len));
    });
  }

  /** Motif fil de bois discret (vectoriel, déterministe). */
  function drawWoodGrain(doc, rect, options = {}) {
    const WG = woodGrainModule();
    if (!WG || typeof WG.drawPdf !== 'function') return;
    WG.drawPdf(doc, {
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      color: options.color || PALETTE.woodDark,
      lineWidth: options.lineWidth ?? 0.16,
      seed: options.seed ?? 11,
      knots: options.knots ?? 2,
      spacing: options.spacing ?? 5.6
    });
  }

  /** Bandeau supérieur unifié des couvertures portrait A4 (marque + type de document + filet). */
  function drawCoverHeader(doc, { x, y = 21, w, brand = 'ARCHICAM STUDIO', documentType = '', palette = PALETTE }) {
    const accent = palette.gold || palette.accent || PALETTE.gold;
    const sand = palette.sand || palette.light || PALETTE.sand;
    text(doc, brand.toUpperCase(), x, y, 8.6, { bold: true, color: accent, space: 1.5, maxWidth: w * 0.56 });
    if (documentType) {
      text(doc, documentType.toUpperCase(), x + w, y, 6.4, { bold: true, color: sand, align: 'right', space: 1.0, maxWidth: w * 0.44 });
    }
    doc.setDrawColor(sand).setLineWidth(0.28).line(x, y + 4.2, x + w, y + 4.2);
  }

  /** Bandeau de 3 chiffres clés (serif blanc + libellé or) sur fond sombre. */
  function drawFactsBand(doc, facts, { x, y, w, h = 24, palette = PALETTE }) {
    const ruleColor = palette.ruleDark || PALETTE.ruleDark;
    const accent = palette.gold || palette.accent || PALETTE.gold;
    const sand = palette.sand || palette.light || PALETTE.sand;
    const white = palette.white || PALETTE.white;
    doc.setDrawColor(ruleColor).setLineWidth(0.25);
    doc.line(x, y, x + w, y);
    doc.line(x, y + h, x + w, y + h);
    const colW = w / Math.max(1, facts.length);
    facts.forEach((fact, idx) => {
      const fx = x + idx * colW;
      if (idx > 0) doc.setDrawColor(ruleColor).setLineWidth(0.2).line(fx, y + 3.5, fx, y + h - 3.5);
      const pad = idx > 0 ? 4.5 : 0;
      const valueText = fact.unit ? `${fact.value} ${fact.unit}` : String(fact.value);
      text(doc, valueText, fx + pad, y + 12.2, 16.5, { serif: true, bold: true, color: white, maxWidth: colW - pad - 3 });
      text(doc, String(fact.label || '').toUpperCase(), fx + pad, y + 19.2, 5.6, { bold: true, color: accent, space: 0.65, maxWidth: colW - pad - 3 });
      if (fact.sub) {
        text(doc, fact.sub, fx + pad, y + 22.8, 5.4, { color: sand, maxWidth: colW - pad - 3 });
      }
    });
  }

  function drawLogo(doc, logoData, x, y, maxW, maxH) {
    const fmt = /^data:image\/png/i.test(logoData) ? 'PNG' : 'JPEG';
    let iw = 0, ih = 0;
    if (typeof doc.getImageProperties === 'function') {
      try {
        const props = doc.getImageProperties(logoData);
        if (Number.isFinite(props?.width) && props.width > 0 && Number.isFinite(props?.height) && props.height > 0) {
          iw = props.width; ih = props.height;
        }
      } catch (_) { /* repli */ }
    }
    let dw = maxW, dh = maxH;
    if (iw > 0 && ih > 0) {
      const scale = Math.min(maxW / iw, maxH / ih);
      dw = iw * scale;
      dh = ih * scale;
    } else {
      dw = maxH;
      dh = maxH;
    }
    doc.addImage(logoData, fmt, x, y + (maxH - dh) / 2, dw, dh);
    return dw;
  }

  /**
   * Cartouche architectural commun à toutes les couvertures (Cahier A3, Catalogue, APS, Brochures).
   * - Aucune case vide n'est imprimée : toute cellule ou ligne sans valeur est masquée et le bloc se resserre.
   * - Le logo du cabinet est affiché dans l'en-tête du cartouche s'il existe (sans recadrage).
   * - Ancrage bas par défaut (`anchor: 'bottom'`) pour rester calé sur la marge inférieure de la page.
   */
  function drawCartouche(doc, meta, box, options = {}) {
    const {
      theme = 'dark',
      documentLabel = '',
      code = '',
      palette = PALETTE,
      useDisplayName = false,
      anchor = 'bottom'
    } = options;
    const { x, y, w } = box;
    const maxH = box.h || 42;
    const isDark = theme === 'dark';
    const bg = isDark ? (palette.panel || palette.secondary || PALETTE.panel) : PALETTE.white;
    const border = isDark ? (palette.gold || palette.accent || PALETTE.gold) : PALETTE.ink;
    const accent = palette.gold || palette.accent || PALETTE.gold;
    const divider = isDark ? (palette.ruleDark || PALETTE.ruleDark) : PALETTE.rule;
    const labelColor = isDark ? (palette.sand || palette.light || PALETTE.sand) : PALETTE.muted;
    const valueColor = isDark ? PALETTE.white : PALETTE.ink;

    const projectValue = useDisplayName ? (meta.displayProject || meta.project) : meta.project;
    const val = v => {
      const s = cleanStr(v);
      return (!s || s === 'À préciser') ? '' : s;
    };

    const rawRows = [
      [{ span: 1, label: 'PROJET', value: val(projectValue), bold: true }],
      [
        { span: 0.52, label: 'MAÎTRE D\'OUVRAGE', value: val(meta.client) },
        { span: 0.48, label: 'LOCALISATION', value: val(meta.location) }
      ],
      [
        { span: 0.52, label: 'AGENCE / MAÎTRE D\'ŒUVRE', value: val(meta.agency) },
        { span: 0.48, label: 'DOCUMENT', value: val(documentLabel) }
      ],
      [
        { span: 0.44, label: 'PHASE', value: val(meta.phase) },
        { span: 0.22, label: 'INDICE', value: val(meta.revision) },
        { span: 0.34, label: 'DATE', value: val(meta.date) }
      ]
    ];

    // Filtrage strict : aucune case vide imprimée ; les lignes entièrement vides disparaissent.
    const rows = rawRows
      .map(cols => cols.filter(cell => Boolean(cell.value)))
      .filter(cols => cols.length > 0);

    const logoData = cleanLogoData(meta.logoData);
    const headH = logoData ? 10.6 : 6.8;
    const rowH = 8.8;
    const actualH = headH + rows.length * rowH;
    const drawY = anchor === 'bottom' ? (y + maxH - actualH) : y;

    // Cadre et bandeau d'or supérieur.
    doc.setFillColor(bg).rect(x, drawY, w, actualH, 'F');
    doc.setFillColor(accent).rect(x, drawY, w, 0.9, 'F');
    doc.setDrawColor(border).setLineWidth(0.35).rect(x, drawY, w, actualH);

    // En-tête du cartouche (+ logo du cabinet sans recadrage s'il est configuré).
    let headerTextX = x + 3.2;
    if (logoData) {
      const usedW = drawLogo(doc, logoData, x + 3.0, drawY + 1.9, Math.min(26, w * 0.24), headH - 3.0);
      headerTextX = x + 3.0 + usedW + 3.0;
    }
    const headerBaseline = drawY + (logoData ? 6.6 : 5.0);
    text(doc, 'CARTOUCHE', headerTextX, headerBaseline, 5.6, { bold: true, color: accent, space: 1.0 });
    if (code) {
      text(doc, code, x + w - 3.2, headerBaseline, 5.6, { bold: true, color: labelColor, align: 'right', space: 0.7 });
    }

    rows.forEach((cols, rIdx) => {
      const ry = drawY + headH + rIdx * rowH;
      doc.setDrawColor(divider).setLineWidth(0.2).line(x, ry, x + w, ry);
      const totalSpan = cols.reduce((sum, cell) => sum + cell.span, 0) || 1;
      let cx = x;
      cols.forEach((cell, cIdx) => {
        const cw = cIdx === cols.length - 1 ? (x + w - cx) : w * (cell.span / totalSpan);
        if (cIdx > 0) doc.setDrawColor(divider).setLineWidth(0.2).line(cx, ry, cx, ry + rowH);
        text(doc, cell.label, cx + 3.0, ry + 3.1, 4.9, { bold: true, color: labelColor, space: 0.45, maxWidth: cw - 5 });
        text(doc, cell.value, cx + 3.0, ry + rowH - 1.6, cell.bold ? 7.8 : 7.2, {
          bold: Boolean(cell.bold),
          color: valueColor,
          maxWidth: cw - 5.5
        });
        cx += cw;
      });
    });

    return { y: drawY, h: actualH, bottom: drawY + actualH, rows: rows.length };
  }

  return {
    PALETTE,
    PHASES,
    DOC_CODES,
    documentCode,
    loadFonts,
    applyFonts,
    face,
    newDocument,
    isMainRoom,
    vatStatus,
    vatAmounts,
    caps,
    paragraph,
    placeImage,
    north,
    northArrow,
    planEmblem,
    coverPictureSize,
    drawCover,
    drawToc,
    flow,
    finish,
    pdfSafe,
    nameForDisplay,
    formatDate,
    extractYear,
    roomArea,
    loadCabinetProfile,
    extractMeta,
    missingFields,
    textWidth,
    text,
    cropMarks,
    drawWoodGrain,
    drawCoverHeader,
    drawFactsBand,
    drawCartouche
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PdfIdentity;
}
