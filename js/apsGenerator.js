/**
 * APS GENERATOR — Avant-Projet Sommaire automatique
 *
 * Produit un APS au format PDF à partir des données RÉELLES du projet ouvert :
 * - Couverture commune aux livrables, avec sommaire
 * - Présentation : récit tiré des données du projet, identification, surfaces et caractéristiques
 * - Plans : un plan coté par niveau, à l'échelle exacte
 * - Programme : pièces par niveau avec leur surface
 * - Ambiances : vues intérieures du projet, si elles existent
 * - Estimation : lots et total en FCFA calculés par CostEstimate (fourchette)
 * - Calendrier : phases de mission (ESQ → travaux), durée des travaux selon la surface
 * - Points de vigilance : contrôles Habitability, hypothèses, suites, bon pour accord
 *
 * Le contenu est calculé par buildContent(), une fonction pure testable sous Node ;
 * le dessin jsPDF ne fait que le mettre en page.
 */

const APSGenerator = (() => {
  'use strict';

  // =====================================================================
  // DÉPENDANCES (globales dans le navigateur, require sous Node)
  // =====================================================================

  function dependency(name, file) {
    if (typeof globalThis !== 'undefined' && globalThis[name]) return globalThis[name];
    if (typeof module !== 'undefined' && typeof require === 'function') {
      try { return require(file); } catch (_) { return null; }
    }
    return null;
  }

  function dependencies(overrides = {}) {
    return {
      CostEstimate: overrides.CostEstimate ?? (typeof CostEstimate !== 'undefined' ? CostEstimate : dependency('CostEstimate', './costEstimate.js')),
      Habitability: overrides.Habitability ?? (typeof Habitability !== 'undefined' ? Habitability : dependency('Habitability', './habitability.js')),
      DeliverableGate: overrides.DeliverableGate ?? (typeof DeliverableGate !== 'undefined' ? DeliverableGate : dependency('DeliverableGate', './deliverableGate.js')),
      PdfIdentity: overrides.PdfIdentity ?? (typeof PdfIdentity !== 'undefined' ? PdfIdentity : dependency('PdfIdentity', './pdfIdentity.js')),
      PlanBook: overrides.PlanBook ?? (typeof PlanBook !== 'undefined' ? PlanBook : dependency('PlanBook', './planBook.js'))
    };
  }

  function captionForImage(image, project) {
    const { DeliverableGate: gate } = dependencies();
    if (gate && typeof gate.imageCaption === 'function') return gate.imageCaption(image, { project });
    return image?.ai === true ? 'Image générée par IA — non contractuelle' : 'Illustration du projet';
  }

  // =====================================================================
  // CONTENU (pur, sans jsPDF)
  // =====================================================================

  const round1 = value => Math.round(value * 10) / 10;
  const m2 = value => `${round1(value).toLocaleString('fr-FR', { minimumFractionDigits: 1 })} m²`;
  const FLOORS = { parquet: 'Parquet', oak: 'Parquet chêne', wood: 'Parquet', tiles: 'Carrelage', tile: 'Carrelage', stone: 'Pierre naturelle', concrete: 'Béton ciré', marble: 'Marbre', grass: 'Gazon', deck: 'Platelage bois', carpet: 'Moquette' };

  function levelLabel(level) {
    return level > 0 ? `Étage ${level} (R+${level})` : 'Rez-de-chaussée';
  }

  function levelsSummary(count) {
    return count > 1 ? `R+${count - 1} (${count} niveaux)` : 'Plain-pied';
  }

  // « R+1 (2 niveaux) » garde son R majuscule ; seul « Plain-pied » passe en minuscule dans une phrase.
  const lowerFirst = text => /^R\+/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1);

  function areaOf(room, CE) {
    if (Number.isFinite(room.area)) return room.area;
    return CE ? CE.roomArea(room) : 0;
  }

  /** Durée indicative des travaux (mois) selon la surface de référence et le nombre de niveaux. */
  function worksMonths(reference, levels) {
    const months = Math.round(reference / 15) + 2 * Math.max(0, levels - 1);
    return Math.min(24, Math.max(6, months));
  }

  function schedule(reference, levels) {
    const phases = [
      { code: 'ESQ', label: 'Esquisse', weeks: 2, note: 'Implantation et parti architectural' },
      { code: 'APS', label: 'Avant-projet sommaire', weeks: 2, note: 'Présent document : à valider par le maître d\'ouvrage' },
      { code: 'APD', label: 'Avant-projet définitif', weeks: 3, note: 'Plans cotés, structure BA, choix des matériaux' },
      { code: 'PC', label: 'Dossier de permis de bâtir', weeks: 2, note: 'Dépôt en mairie ; instruction de 1 à 3 mois selon la commune' },
      { code: 'PRO', label: 'Projet et dossier de consultation', weeks: 4, note: 'Détails d\'exécution, CCTP, bordereau quantitatif' },
      { code: 'ACT', label: 'Consultation des entreprises', weeks: 3, note: 'Comparaison des offres et signature des marchés' }
    ];
    let start = 0;
    for (const phase of phases) { phase.start = start; start += phase.weeks; }
    const months = worksMonths(reference, levels);
    return { phases, studyWeeks: start, works: { label: 'Travaux', months, note: `Durée indicative pour ${Math.round(reference)} m² de référence, ${lowerFirst(levelsSummary(levels))}` } };
  }

  /** Récit du projet : des phrases composées uniquement avec les données du plan, sans qualificatif inventé. */
  function narrative({ meta, name, levelCount, levels, habitable, annexes, mainRooms, bedrooms }) {
    const several = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
    const lines = [`${name} est une construction ${levelCount > 1 ? `en R+${levelCount - 1}` : 'de plain-pied'} de ${m2(habitable)} habitables${annexes > 0 ? `, prolongée par ${m2(annexes)} d’annexes` : ''}. Elle réunit ${several(mainRooms.length, 'pièce principale', 'pièces principales')}${bedrooms ? `, dont ${several(bedrooms, 'chambre')}` : ''}.`];
    if (meta.description) lines.push(meta.description);
    levels.forEach(level => {
      const list = level.rooms.filter(room => room.habitable).slice(0, 5).map(room => `${/^\p{Lu}{2}/u.test(displayName(room.name)) ? displayName(room.name) : lowerFirst(displayName(room.name))} (${m2(room.area)})`);
      if (list.length) lines.push(`${levelCount > 1 ? level.label : 'Les principaux espaces'} : ${list.length > 1 ? `${list.slice(0, -1).join(', ')} et ${list.at(-1)}` : list[0]}.`);
    });
    return lines;
  }

  /**
   * Calcule tout le contenu de l'APS à partir du projet.
   * @param {object} project — projet de l'éditeur (meta, config, walls, rooms, estimate…)
   * @param {object} [options] — { date, CostEstimate, Habitability }
   */
  function buildContent(project, options = {}) {
    const { CostEstimate: CE, Habitability: HB } = dependencies(options);
    const meta = project.meta || {};
    const rooms = (project.rooms || []).map(room => ({
      id: room.id,
      name: room.name || room.id || 'Pièce',
      desc: room.desc || '',
      floor: FLOORS[room.floorType] || '',
      level: room.level || 0,
      habitable: room.habitable !== false,
      area: areaOf(room, CE)
    }));
    const levelIds = [...new Set([...rooms.map(r => r.level), ...(project.walls || []).map(w => w.level || 0)])].sort((a, b) => a - b);
    if (!levelIds.length) levelIds.push(0);
    const levels = levelIds.map(level => {
      const list = rooms.filter(r => r.level === level).sort((a, b) => Number(b.habitable) - Number(a.habitable) || b.area - a.area);
      return {
        level,
        label: levelLabel(level),
        rooms: list,
        habitable: list.filter(r => r.habitable).reduce((sum, r) => sum + r.area, 0),
        annexes: list.filter(r => !r.habitable).reduce((sum, r) => sum + r.area, 0)
      };
    });

    const estimate = CE ? CE.estimate(project, project.estimate) : null;
    const q = estimate?.quantities;
    const habitable = q ? q.habitable : levels.reduce((sum, l) => sum + l.habitable, 0);
    const annexes = q ? q.annexes : levels.reduce((sum, l) => sum + l.annexes, 0);
    const reference = estimate ? estimate.reference : habitable;
    const levelCount = Math.max(levels.length, q?.levels || 0);

    const money = value => CE ? CE.formatXAF(value) : `${Math.round(value).toLocaleString('fr-FR')} FCFA`;
    const range = item => Math.round(item.low) === Math.round(item.high) ? money(item.low) : `${money(item.low)} à ${money(item.high)}`;
    const bare = value => money(value).replace(/\s*FCFA$/, '');
    const values = item => ({ low: bare(item.low), midValue: bare(item.mid ?? (item.low + item.high) / 2), high: bare(item.high) });
    const finance = estimate ? {
      basis: estimate.rate.label,
      city: CE.CITIES[estimate.settings.city]?.label || estimate.settings.city,
      perM2: `${money(estimate.rate.low)} à ${money(estimate.rate.high)} / m²`,
      reference: m2(estimate.reference),
      rate: estimate.rate,
      lots: estimate.lots.map(lot => ({ label: lot.label, range: range(lot), mid: money(lot.mid), ...values(lot) })),
      total: { range: range(estimate.total), mid: money(estimate.total.mid), ...values(estimate.total) },
      annexes: estimate.annexes.map(a => ({ label: a.label, range: range(a), ...values(a) })),
      overallValues: estimate.overall ? values(estimate.overall) : null,
      overall: estimate.overall ? range(estimate.overall) : null,
      excluded: estimate.excluded
    } : null;

    const findings = HB ? HB.check(project).map(f => ({ code: f.code, level: f.level || 0, message: f.message })) : [];
    const sanity = CE?.sanityChecks ? CE.sanityChecks(project) : { warnings: [], errors: [] };
    const cautions = [...(sanity.errors || []), ...(sanity.warnings || [])].map(String);

    const openings = q ? { doors: q.doors, windows: q.windows, bays: q.bays } : null;
    const nature = meta.nature || `Construction neuve — ${lowerFirst(levelsSummary(levelCount))}`;
    const { PdfIdentity: ID } = dependencies(options);
    const identityMeta = ID.extractMeta(project, { cabinet: options.cabinet, date: options.date, dateStyle: 'long' });
    const mainRooms = rooms.filter(ID.isMainRoom), bedrooms = mainRooms.filter(r => /chambre|suite/i.test(r.name)).length;

    return {
      name: meta.name || 'Projet architectural',
      subtitle: meta.subtitle || '',
      client: identityMeta.client || 'À préciser',
      location: identityMeta.location || 'À préciser',
      agency: identityMeta.agency,
      phase: identityMeta.phase,
      revision: identityMeta.revision,
      identityMeta,
      description: meta.description || '',
      date: identityMeta.date,
      nature,
      levelCount,
      levelsSummary: levelsSummary(levelCount),
      levelsShort: levelCount > 1 ? `R+${levelCount - 1}` : 'Plain-pied',
      wallHeight: project.config?.wallHeight || null,
      surfaces: {
        habitable: m2(habitable),
        habitableNet: estimate ? m2(estimate.habitableNet) : null,
        annexes: m2(annexes),
        reference: m2(reference)
      },
      roomCount: rooms.length,
      habitableRoomCount: rooms.filter(r => r.habitable).length,
      mainRoomCount: mainRooms.length,
      narrative: narrative({ meta, name: identityMeta.displayProject || meta.name || 'Le projet', levelCount, levels, habitable, annexes, mainRooms, bedrooms }),
      openings,
      levels,
      finance,
      schedule: schedule(reference, levelCount),
      findings,
      cautions,
      nextSteps: [
        'Valider le programme et la surface de cet APS, ou demander des ajustements.',
        'Faire réaliser une étude de sol (géotechnique) avant le dimensionnement des fondations.',
        'Lancer l\'avant-projet définitif : plans cotés, structure béton armé, choix des finitions.',
        'Affiner l\'estimation avec des devis d\'entreprises sur la base du bordereau quantitatif.'
      ]
    };
  }

  // =====================================================================
  // CHARGEMENT JSPDF
  // =====================================================================

  let pendingLibrary;

  function loadJsPDF() {
    if (window.jspdf?.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
    return pendingLibrary ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'assets/vendor/jspdf-4.2.1.umd.min.js';
      script.crossOrigin = 'anonymous';
      const timer = setTimeout(fail, 12000);
      function fail() {
        clearTimeout(timer);
        script.remove();
        pendingLibrary = null;
        reject(new Error('jsPDF indisponible'));
      }
      script.onload = () => {
        clearTimeout(timer);
        if (window.jspdf?.jsPDF) resolve(window.jspdf.jsPDF);
        else fail();
      };
      script.onerror = fail;
      document.head.append(script);
    });
  }

  // =====================================================================
  // MISE EN PAGE (charte commune : js/pdfIdentity.js ; plans : js/planBook.js)
  // =====================================================================

  const KIND = 'Avant-projet sommaire';
  /** Nom saisi en capitales ramené en minuscules, comme sur les plans. */
  const displayName = name => dependencies().PlanBook?.roomName?.(name) ?? name;
  const pdfSafe = value => dependencies().PdfIdentity.pdfSafe(value);

  function drawCover(doc, content, project, studio, variant, options, ID) {
    let image = options.coverImage?.data ? options.coverImage : null;
    let source = image ? captionForImage(image, project) : '';
    if (!image && studio?.hs && typeof studio.capture === 'function' && project.walls?.length) {
      try {
        const size = ID.coverPictureSize(210, 297), width = 1800, height = Math.round(width * size.h / size.w);
        image = { data: studio.capture(selectShots(project).facade, width, height, 1, { clean: true, solar: variant }), width, height };
        source = captionForImage('render3d', project);
      } catch (error) {
        console.warn('[APS] Vue 3D indisponible :', error);
      }
    }
    return ID.drawCover(doc, {
      width: 210, height: 297, data: project, meta: content.identityMeta, kind: KIND, code: ID.documentCode('aps', 0),
      title: content.identityMeta.displayProject || content.name, subtitle: content.subtitle,
      facts: [[content.surfaces.habitable, 'Surface habitable'], [String(content.mainRoomCount), 'Pièces principales'], [content.levelsShort, 'Niveaux']],
      image, source
    });
  }

  function drawPresentation(ctx, content, ID) {
    ctx.page('Le projet');
    content.narrative.forEach((value, i) => ctx.paragraph(value, i ? { size: 9.8, after: 3.5 } : { size: 12.5, serif: true, after: 5 }));
    ctx.y += 3;
    ctx.heading('Identification');
    const meta = content.identityMeta;
    ctx.fields([
      ['Maître d’ouvrage', meta.client], ['Localisation', meta.location], ['Maître d’œuvre', meta.agency],
      ['Nature', content.nature], ['Phase', meta.phase], ['Date d’émission', meta.date]
    ]);
    ctx.y += 4;
    ctx.heading('Surfaces et caractéristiques', { keep: 60 });
    ctx.table([{ label: 'Donnée', w: 120 }, { label: 'Valeur', w: 50, align: 'right' }], [
      ['Surface habitable brute', content.surfaces.habitable],
      ...(content.surfaces.habitableNet ? [['Surface habitable nette, au nu intérieur des murs', content.surfaces.habitableNet]] : []),
      ['Annexes : terrasses, porches, vérandas', content.surfaces.annexes],
      ['Programme', `${content.mainRoomCount} pièces principales`],
      ...(content.wallHeight ? [['Hauteur sous plafond', `${String(content.wallHeight).replace('.', ',')} m`]] : []),
      ...(content.openings ? [['Portes', String(content.openings.doors)], ['Fenêtres et baies', String(content.openings.windows + content.openings.bays)]] : [])
    ]);
  }

  /** Un plan coté par niveau, à la plus grande échelle normalisée qui tient dans la page. */
  function drawPlans(ctx, content, project, ID, PB) {
    if (!PB?.drawPlan) return;
    for (const level of content.levels) {
      const bounds = PB.levelBounds(project, level.level);
      if (!bounds.valid || !bounds.walls.length) continue;
      ctx.page(`Plan — ${level.label}`, { lead: `${m2(level.habitable)} habitables${level.annexes > 0 ? ` et ${m2(level.annexes)} d’annexes` : ''}.` });
      const box = { x: ctx.x - 7, y: ctx.y - 2, w: ctx.w + 9, h: ctx.bottom - ctx.y + 4 };
      const denominator = PB.planScale(bounds, box);
      box.h = Math.min(box.h, (bounds.zMax - bounds.zMin) * 1000 / denominator + 40);
      PB.drawPlan(ctx.doc, project, level.level, box, denominator, { note: 'Impression à 100 %, cotes en m entre axes des murs' });
      ctx.y = box.y + box.h;
    }
  }

  function drawProgram(ctx, content) {
    ctx.page('Programme et surfaces');
    // Interligne resserré quand cela suffit à tenir sur une page : pas de « suite » pour deux lignes.
    const several = content.levels.length > 1, count = content.levels.reduce((n, l) => n + l.rooms.length + (l.rooms.some(r => !r.habitable) ? 2 : 1), 0);
    const row = (ctx.bottom - ctx.y - content.levels.length * (several ? 19.5 : 10.5)) / count, pad = row >= 6 ? Math.min(2.05, (row - 4.01) / 2) : 2.05;
    const rooms = content.levels.flatMap(level => level.rooms);
    const described = rooms.some(room => room.desc), floors = !described && rooms.some(room => room.floor);
    const middle = described ? 'Description' : (floors ? 'Sol' : 'Statut');
    for (const level of content.levels) {
      if (content.levels.length > 1) ctx.heading(level.label, { keep: 45 });
      const line = room => [displayName(room.name), described ? room.desc : (floors ? room.floor : (room.habitable ? 'Habitable' : 'Annexe')), m2(room.area)];
      const main = level.rooms.filter(room => room.habitable), annexes = level.rooms.filter(room => !room.habitable);
      ctx.table([{ label: 'Pièce', w: 56 }, { label: middle, w: 84, color: '#5f6a63' }, { label: 'Surface', w: 30, align: 'right' }], [
        ...main.map(line),
        { kind: 'sub', cells: ['Surface habitable', '', m2(level.habitable)] },
        ...annexes.map(line),
        ...(annexes.length ? [{ kind: 'sub', cells: ['Annexes', '', m2(level.annexes)] }] : [])
      ], { pad });
    }
  }

  /** Vues intérieures du projet, deux par page, jamais agrandies au-delà d'une netteté correcte. */
  function drawAmbiences(ctx, project, images, ID) {
    const list = images.filter(image => image?.data).slice(0, 4);
    if (!list.length) return;
    const { doc } = ctx, h = 92;
    ctx.page('Ambiances');
    list.forEach((image, i) => {
      if (i && i % 2 === 0) ctx.page('Ambiances', { continued: true });
      const box = ID.placeImage(doc, image, { x: ctx.x, y: ctx.y - 4, w: ctx.w, h }, { fit: 'cover' });
      ID.text(doc, image.label || 'Vue intérieure', ctx.x, box.y + h + 5.6, 11, { serif: true, bold: true, maxWidth: ctx.w * 0.5 });
      ID.text(doc, captionForImage(image, project), ctx.x + ctx.w, box.y + h + 5.6, 7.4, { color: ID.PALETTE.muted, align: 'right', maxWidth: ctx.w * 0.48 });
      ctx.y += h + 14;
    });
  }

  function drawEstimate(ctx, content, ID) {
    const finance = content.finance;
    ctx.page('Estimation prévisionnelle', { lead: finance ? 'Fourchette indicative établie sur un coût au mètre carré, à confirmer par des devis d’entreprises.' : '' });
    if (!finance) {
      ctx.bullets(['Module d’estimation indisponible : l’estimation sera établie à l’avant-projet définitif.']);
      return;
    }
    ctx.fields([['Référentiel de prix', finance.basis], ['Ville', finance.city], ['Coût au m²', finance.perM2], ['Surface de référence', finance.reference]]);
    ctx.y += 3;
    const cells = item => [item.label, item.low, item.midValue, item.high];
    ctx.table([{ label: 'Montants en FCFA', w: 82 }, { label: 'Bas', w: 28, align: 'right' }, { label: 'Valeur centrale', w: 30, align: 'right' }, { label: 'Haut', w: 30, align: 'right' }], [
      ...finance.lots.map(cells),
      { kind: finance.overallValues ? 'sub' : 'total', cells: cells({ ...finance.total, label: 'Total travaux, imprévus et permis' }) },
      ...finance.annexes.map(cells),
      ...(finance.overallValues ? [{ kind: 'total', cells: cells({ ...finance.overallValues, label: 'Budget global' }) }] : [])
    ]);
    ctx.paragraph(`${finance.excluded} ${ID.vatStatus(finance.rate).note}`, { size: 8.6, color: ID.PALETTE.muted });
  }

  function drawSchedule(ctx, content, ID) {
    const { phases, studyWeeks, works } = content.schedule, { doc } = ctx;
    ctx.page('Calendrier prévisionnel', { lead: `Environ ${studyWeeks} semaines d’études, puis environ ${works.months} mois de travaux. Les délais d’instruction du permis s’y ajoutent.` });
    const barX = ctx.x + 80, barW = ctx.w - 80, week = barW / studyWeeks;
    ID.caps(doc, 'Études et autorisations', ctx.x, ctx.y, { size: 6.4 });
    ID.caps(doc, `Semaines 1 à ${studyWeeks}`, ctx.x + ctx.w, ctx.y, { size: 6.4, align: 'right' });
    doc.setDrawColor(ID.PALETTE.ink).setLineWidth(0.3).line(ctx.x, ctx.y + 2.4, ctx.x + ctx.w, ctx.y + 2.4);
    ctx.y += 2.4;
    const rowH = 15, top = ctx.y;
    doc.setDrawColor(ID.PALETTE.hair).setLineWidth(0.12);
    for (let w = 0; w <= studyWeeks; w += 4) doc.line(barX + w * week, top, barX + w * week, top + phases.length * rowH);
    for (const phase of phases) {
      const current = phase.code === 'APS';
      ID.text(doc, phase.label, ctx.x, ctx.y + 6, 9.4, { bold: true, maxWidth: 76, minSize: 7.6 });
      ID.text(doc, phase.note, ctx.x, ctx.y + 10.8, 7.4, { color: ID.PALETTE.muted, maxWidth: 76, minSize: 5.8 });
      doc.setFillColor(current ? ID.PALETTE.gold : ID.PALETTE.dark).rect(barX + phase.start * week, ctx.y + 4, phase.weeks * week, 6.4, 'F');
      const label = `${phase.weeks} sem.`, wide = phase.weeks * week > 16;
      ID.text(doc, label, wide ? barX + phase.start * week + 2.5 : barX + (phase.start + phase.weeks) * week + 2, ctx.y + 8.4, 7.6, { bold: true, color: wide && !current ? ID.PALETTE.white : ID.PALETTE.ink });
      ctx.y += rowH;
      doc.setDrawColor(ID.PALETTE.hair).setLineWidth(0.15).line(ctx.x, ctx.y, ctx.x + ctx.w, ctx.y);
    }
    ctx.y += 12;
    ctx.heading(`Travaux : environ ${works.months} mois`);
    ctx.bullets([
      `${works.note}.`,
      'Gros œuvre (fondations, élévation, dalle ou toiture), puis second œuvre et finitions.',
      'La saison des pluies peut allonger les délais de gros œuvre : à intégrer au planning d’exécution.'
    ]);
  }

  function drawVigilance(ctx, content) {
    ctx.page('Vigilance et suites à donner');
    ctx.heading('Contrôles automatiques du plan');
    const capsNames = content.levels.flatMap(l => l.rooms.map(r => r.name)).filter(name => name && displayName(name) !== name).sort((a, b) => b.length - a.length);
    const notes = [...content.findings.map(f => (content.levelCount > 1 ? `${levelLabel(f.level)} : ` : '') + capsNames.reduce((message, name) => message.replaceAll(name, displayName(name)), f.message)), ...content.cautions];
    ctx.bullets(notes.length ? notes.slice(0, 14) : ['Aucune remarque : dimensions de pièces, éclairement et passages conformes aux recommandations.']);
    if (notes.length > 14) ctx.bullets([`Et ${notes.length - 14} autres remarques, consultables dans l’éditeur.`]);
    ctx.y += 5;
    ctx.heading('Suites à donner');
    ctx.bullets(content.nextSteps);
    ctx.y += 6;
    ctx.signatures([['Le maître d’ouvrage', content.identityMeta.client], ['Le maître d’œuvre', content.identityMeta.agency]], 'Bon pour accord sur l’avant-projet sommaire');
  }

  // =====================================================================
  // VUE 3D
  // =====================================================================

  function selectShots(data) {
    const walls = data.walls.filter(w => !w.level);
    const list = walls.length ? walls : data.walls;
    const xs = list.flatMap(w => [w.from[0], w.to[0]]);
    const zs = list.flatMap(w => [w.from[1], w.to[1]]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    return {
      facade: {
        label: 'Façade principale', fov: 50, interior: false,
        pos: [cx + size * 1.5, size * 0.6, cz + size * 1.5],
        look: [cx, size * 0.44, cz]
      }
    };
  }

  // =====================================================================
  // GÉNÉRATION
  // =====================================================================

  /**
   * Génère l'APS du projet.
   * @param {object} project
   * @param {object} [studio] — studio 3D (capture de la façade)
   * @param {object} [variant]
   * @param {object} [options] — { coverImage: { data, width, height }, interiors: [{ data, width, height, label }], JsPDF, save: false, date }
   * @returns {Promise<object>} — le document jsPDF
   */
  async function generateAPS(project, studio = null, variant = null, options = {}) {
    if (!project || !Array.isArray(project.rooms)) throw new Error('Projet sans pièces : impossible de générer l\'APS');
    const { PdfIdentity: ID, PlanBook: PB } = dependencies(options);
    if (!ID) throw new Error('Charte des documents indisponible : impossible de composer l\'APS');
    const cabinet = options.cabinet !== undefined ? options.cabinet : await ID.loadCabinetProfile();
    const resolvedOptions = cabinet ? { ...options, cabinet } : options;
    const JsPDF = resolvedOptions.JsPDF || await loadJsPDF();
    const content = buildContent(project, resolvedOptions);
    await ID.loadFonts();
    const doc = ID.newDocument(JsPDF, { compress: resolvedOptions.compress !== false, title: `APS - ${content.name}`, subject: KIND, author: cabinet?.name || '' });
    const meta = content.identityMeta;
    const toc = drawCover(doc, content, project, studio, variant, resolvedOptions, ID);
    const ctx = ID.flow(doc, { meta, kind: KIND, numbered: true });
    drawPresentation(ctx, content, ID);
    drawPlans(ctx, content, project, ID, PB);
    drawProgram(ctx, content);
    drawAmbiences(ctx, project, resolvedOptions.interiors || [], ID);
    drawEstimate(ctx, content, ID);
    drawSchedule(ctx, content, ID);
    drawVigilance(ctx, content);
    ID.finish(doc, { meta, kind: KIND });
    doc.setPage(1);
    ID.drawToc(doc, toc, ctx.chapters, { scale: toc.scale });

    if (resolvedOptions.save !== false) {
      const slug = (project.meta?.slug || 'projet').replace(/[^a-z0-9-]/gi, '-');
      doc.save(`${slug}-APS.pdf`);
    }
    return doc;
  }

  return { generateAPS, buildContent, pdfSafe, worksMonths };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = APSGenerator;
}
