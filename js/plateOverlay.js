/**
 * SURCOUCHE VECTORIELLE DES PLANCHES 2D (Plans, Coupes, Toitures)
 *
 * Après génération ou photoréalisation IA d'une planche technique 2D (plan RDC/R+1,
 * coupe transversale B–B, plan de toiture), les cotes, altitudes (+8,60 / +6,00 / +3,00 / 0,00 / -0,60),
 * noms de pièces, flèche Nord, barre d'échelle et cartouche sont dessinés en vectoriel pur
 * (SVG ou Canvas haute résolution) — zéro texte halluciné ou chiffre illisible.
 */
const PlateOverlay = (() => {
  'use strict';

  const nf = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nfArea = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function escSvg(str) {
    return String(str ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function formatElevation(meters) {
    const n = Number(meters);
    if (!Number.isFinite(n)) return '0,00';
    if (Math.abs(n) < 0.005) return '0,00';
    return `${n > 0 ? '+' : '−'}${nf.format(Math.abs(n))}`;
  }

  /**
   * Déduit automatiquement les repères vectoriels depuis un project.json réel
   * (altitudes de coupe depuis wallHeight / floorHeight / niveaux / pente de toit,
   * ou étiquettes de pièces depuis rooms[] pour un plan 2D).
   */
  function specFromProject(project, options = {}) {
    const kind = options.kind || 'section2d';
    const meta = project?.meta || {};
    const cfg = project?.config || {};
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const levels = [...new Set([...rooms, ...walls].map(item => Number(item?.level) || 0))].sort((a, b) => a - b);
    const maxLevel = levels.length ? Math.max(...levels) : 0;
    const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : typeof require === 'function' ? require('./levelHeights.js') : null;
    const floorH = Number(cfg.floorHeight) || ((Number(cfg.wallHeight) || 2.8) + (Number(cfg.slabThick) || 0.2));

    const floorY = lv => LH.floorElevation({ ...cfg, floorHeight: floorH }, lv);

    const spec = {
      kind,
      title: options.title || (kind === 'section2d' ? 'Coupe transversale' : kind === 'roof2d' ? 'Plan de toiture' : 'Plan de niveau'),
      projectName: meta.name || 'Projet architectural',
      scale: options.scale || '1/50',
      northDegrees: Number(cfg.northDegrees) || 0,
      altitudes: [],
      labels: [],
      dimensions: []
    };

    if (kind === 'section2d') {
      const altitudes = [
        { meters: -0.6, label: 'Fondations' },
        { meters: 0, label: 'Rez-de-chaussée' }
      ];
      for (let lv = 1; lv <= maxLevel + 1; lv++) {
        altitudes.push({
          meters: Math.round(floorY(lv) * 100) / 100,
          label: lv <= maxLevel ? `Étage R+${lv}` : 'Dalle terrasse / Acrotère'
        });
      }
      const roofType = String(cfg.roofType || 'flat').toLowerCase();
      if (roofType !== 'flat') {
        const xs = walls.flatMap(w => [w.from?.[0], w.to?.[0]]).filter(Number.isFinite);
        const span = xs.length ? Math.max(...xs) - Math.min(...xs) : 10;
        const pitchRad = ((Number(cfg.roofPitchDeg) || 24) * Math.PI) / 180;
        const ridgeRise = Math.min(3.5, Math.max(1.4, (span * 0.5) * Math.tan(pitchRad)));
        const topSlab = floorY(maxLevel + 1);
        altitudes.push({ meters: Math.round((topSlab + ridgeRise) * 100) / 100, label: 'Faîtage' });
      }
      // Position Y normalisée [0..1] de haut (faîtage) en bas (fondations) dans la fenêtre utile [0.16..0.82]
      const minM = Math.min(...altitudes.map(a => a.meters));
      const maxM = Math.max(...altitudes.map(a => a.meters));
      const spanM = Math.max(1, maxM - minM);
      spec.altitudes = altitudes.map(a => ({
        ...a,
        text: formatElevation(a.meters),
        yNorm: 0.82 - ((a.meters - minM) / spanM) * 0.64
      }));
    } else if (kind === 'plan2d') {
      const targetLevel = Number.isFinite(options.level) ? options.level : 0;
      const lvlRooms = rooms.filter(r => (Number(r.level) || 0) === targetLevel && r.bounds);
      const lvlWalls = walls.filter(w => (Number(w.level) || 0) === targetLevel);
      const xs = [
        ...lvlWalls.flatMap(w => [w.from?.[0], w.to?.[0]]),
        ...lvlRooms.flatMap(r => [r.bounds.xMin, r.bounds.xMax])
      ].filter(Number.isFinite);
      const zs = [
        ...lvlWalls.flatMap(w => [w.from?.[1], w.to?.[1]]),
        ...lvlRooms.flatMap(r => [r.bounds.zMin, r.bounds.zMax])
      ].filter(Number.isFinite);
      if (xs.length && zs.length) {
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minZ = Math.min(...zs), maxZ = Math.max(...zs);
        const spanX = Math.max(1, maxX - minX), spanZ = Math.max(1, maxZ - minZ);
        spec.labels = lvlRooms.map(r => {
          const cx = (r.bounds.xMin + r.bounds.xMax) * 0.5;
          const cz = (r.bounds.zMin + r.bounds.zMax) * 0.5;
          const area = Number.isFinite(r.area) ? r.area
            : Math.max(0, r.bounds.xMax - r.bounds.xMin) * Math.max(0, r.bounds.zMax - r.bounds.zMin);
          return {
            name: String(r.name || ''),
            areaText: area > 0.2 ? `${nfArea.format(area)} m²` : '',
            xNorm: 0.14 + ((cx - minX) / spanX) * 0.72,
            yNorm: 0.14 + ((cz - minZ) / spanZ) * 0.70
          };
        });
        spec.dimensions = [
          { axis: 'x', label: `${nf.format(spanX)} m` },
          { axis: 'y', label: `${nf.format(spanZ)} m` }
        ];
      }
    }
    return spec;
  }

  /**
   * Construit un calque SVG vectoriel transparent (cotes, niveaux, étiquettes, Nord, cartouche)
   * superposable au pixel près sur une planche 2D photoréalisée.
   */
  function buildOverlaySvg(spec, width = 1200, height = 896) {
    const s = spec || {};
    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
      '<defs><style>',
      '.po-title{font-family:Georgia,"Times New Roman",serif;fill:#1A1916;font-weight:600;}',
      '.po-meta{font-family:system-ui,-apple-system,sans-serif;fill:#5C564D;letter-spacing:1.2px;}',
      '.po-elev{font-family:system-ui,-apple-system,sans-serif;fill:#1A1916;font-weight:700;}',
      '.po-elev-sub{font-family:system-ui,-apple-system,sans-serif;fill:#6B6358;}',
      '.po-room{font-family:system-ui,-apple-system,sans-serif;fill:#1A1916;font-weight:600;}',
      '.po-area{font-family:system-ui,-apple-system,sans-serif;fill:#5C564D;}',
      '</style></defs>'
    ];

    // Cadre éditorial fin
    const pad = Math.round(Math.min(width, height) * 0.025);
    parts.push(`<rect x="${pad}" y="${pad}" width="${width - pad * 2}" height="${height - pad * 2}" fill="none" stroke="#C8C1B4" stroke-width="1.2"/>`);

    // Marqueurs d'altitudes (coupes B–B)
    if (Array.isArray(s.altitudes) && s.altitudes.length) {
      const xGuide = Math.round(width * 0.915);
      const xLineEnd = Math.round(width * 0.875);
      parts.push(`<line x1="${xGuide}" y1="${Math.round(height * 0.14)}" x2="${xGuide}" y2="${Math.round(height * 0.85)}" stroke="#B89B6B" stroke-width="1" stroke-dasharray="4 4"/>`);
      for (const a of s.altitudes) {
        const y = Math.round(Math.max(0.1, Math.min(0.88, Number(a.yNorm) || 0.5)) * height);
        parts.push(
          `<g>`,
          `<line x1="${xLineEnd}" y1="${y}" x2="${xGuide}" y2="${y}" stroke="#1A1916" stroke-width="1.1"/>`,
          `<polygon points="${xGuide},${y} ${xGuide - 6},${y - 7} ${xGuide + 6},${y - 7}" fill="#1A1916"/>`,
          `<rect x="${xGuide + 8}" y="${y - 12}" width="${Math.max(76, width - xGuide - pad - 14)}" height="22" rx="2" fill="#F7F5F0" fill-opacity="0.92" stroke="#D8D1C4" stroke-width="0.8"/>`,
          `<text x="${xGuide + 13}" y="${y + 2}" font-size="13" class="po-elev">${escSvg(a.text || formatElevation(a.meters))}</text>`,
          `</g>`
        );
      }
    }

    // Étiquettes de pièces (plan 2D)
    if (Array.isArray(s.labels) && s.labels.length) {
      for (const lbl of s.labels) {
        const x = Math.round(Math.max(0.08, Math.min(0.92, Number(lbl.xNorm) || 0.5)) * width);
        const y = Math.round(Math.max(0.08, Math.min(0.88, Number(lbl.yNorm) || 0.5)) * height);
        const wBox = Math.max(78, Math.min(180, String(lbl.name || '').length * 7.2 + 18));
        parts.push(
          `<g>`,
          `<rect x="${x - wBox / 2}" y="${y - 16}" width="${wBox}" height="${lbl.areaText ? 31 : 20}" rx="3" fill="#FAF8F4" fill-opacity="0.86" stroke="#DDD6C8" stroke-width="0.8"/>`,
          `<text x="${x}" y="${y - 2}" text-anchor="middle" font-size="11.5" class="po-room">${escSvg(lbl.name)}</text>`,
          lbl.areaText ? `<text x="${x}" y="${y + 11}" text-anchor="middle" font-size="10" class="po-area">${escSvg(lbl.areaText)}</text>` : '',
          `</g>`
        );
      }
    }

    // Cotes hors-tout (plan 2D / toiture)
    if (Array.isArray(s.dimensions)) {
      for (const dim of s.dimensions) {
        if (dim.axis === 'x') {
          const yDim = Math.round(height * 0.085);
          const x0 = Math.round(width * 0.14), x1 = Math.round(width * 0.86);
          parts.push(
            `<line x1="${x0}" y1="${yDim}" x2="${x1}" y2="${yDim}" stroke="#6B6358" stroke-width="1"/>`,
            `<line x1="${x0}" y1="${yDim - 5}" x2="${x0}" y2="${yDim + 5}" stroke="#6B6358" stroke-width="1.2"/>`,
            `<line x1="${x1}" y1="${yDim - 5}" x2="${x1}" y2="${yDim + 5}" stroke="#6B6358" stroke-width="1.2"/>`,
            `<rect x="${(x0 + x1) / 2 - 36}" y="${yDim - 11}" width="72" height="20" fill="#F7F5F0" fill-opacity="0.92"/>`,
            `<text x="${(x0 + x1) / 2}" y="${yDim + 3}" text-anchor="middle" font-size="12" class="po-elev">${escSvg(dim.label)}</text>`
          );
        } else if (dim.axis === 'y') {
          const xDim = Math.round(width * 0.075);
          const y0 = Math.round(height * 0.14), y1 = Math.round(height * 0.84);
          parts.push(
            `<line x1="${xDim}" y1="${y0}" x2="${xDim}" y2="${y1}" stroke="#6B6358" stroke-width="1"/>`,
            `<line x1="${xDim - 5}" y1="${y0}" x2="${xDim + 5}" y2="${y0}" stroke="#6B6358" stroke-width="1.2"/>`,
            `<line x1="${xDim - 5}" y1="${y1}" x2="${xDim + 5}" y2="${y1}" stroke="#6B6358" stroke-width="1.2"/>`,
            `<g transform="translate(${xDim},${(y0 + y1) / 2}) rotate(-90)">`,
            `<rect x="-36" y="-11" width="72" height="20" fill="#F7F5F0" fill-opacity="0.92"/>`,
            `<text x="0" y="3" text-anchor="middle" font-size="12" class="po-elev">${escSvg(dim.label)}</text>`,
            `</g>`
          );
        }
      }
    }

    // Flèche Nord pour plans & toitures
    if (s.kind === 'plan2d' || s.kind === 'roof2d') {
      const nx = width - pad - 34, ny = pad + 34;
      const deg = Number(s.northDegrees) || 0;
      parts.push(
        `<g transform="translate(${nx},${ny}) rotate(${deg})">`,
        `<circle cx="0" cy="0" r="18" fill="#FAF8F4" fill-opacity="0.9" stroke="#C8C1B4" stroke-width="1"/>`,
        `<polygon points="0,-13 5,6 0,2 -5,6" fill="#1A1916"/>`,
        `<text x="0" y="-15" text-anchor="middle" font-size="9" class="po-elev">N</text>`,
        `</g>`
      );
    }

    // Cartouche vectoriel bas de planche (zéro texte inventé par l'IA)
    const barH = 44;
    const barY = height - pad - barH;
    parts.push(
      `<rect x="${pad}" y="${barY}" width="${width - pad * 2}" height="${barH}" fill="#F7F5F0" fill-opacity="0.94" stroke="#C8C1B4" stroke-width="1"/>`,
      `<text x="${pad + 16}" y="${barY + 20}" font-size="15" class="po-title">${escSvg(s.projectName || 'Projet architectural')} — ${escSvg(s.title || 'Planche 2D')}</text>`,
      `<text x="${pad + 16}" y="${barY + 35}" font-size="10" class="po-meta">ARCHICAM STUDIO · SURCOUCHE VECTORIELLE CERTIFIÉE · ÉCHELLE ${escSvg(s.scale || '1/50')}</text>`
    );

    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Fusionne une planche IA (URL ou data URL) et sa surcouche vectorielle SVG dans un Canvas PNG/JPEG net.
   */
  async function composeDataUrl(baseImageUrl, spec, options = {}) {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      throw new Error('PlateOverlay.composeDataUrl nécessite un environnement navigateur.');
    }
    const load = src => new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image de planche illisible'));
      img.src = src;
    });
    const base = await load(baseImageUrl);
    const w = options.width || base.naturalWidth || 1200;
    const h = options.height || base.naturalHeight || 896;
    const svg = buildOverlaySvg(spec, w, h);
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const overlayImg = await load(svgUrl);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(base, 0, 0, w, h);
    ctx.drawImage(overlayImg, 0, 0, w, h);
    return canvas.toDataURL(options.mimeType || 'image/jpeg', options.quality || 0.92);
  }

  return Object.freeze({
    formatElevation,
    specFromProject,
    buildOverlaySvg,
    composeDataUrl
  });
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PlateOverlay;
}
