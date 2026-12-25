/**
 * Contrôles des plans d'architecture (distribution, façade, coupe, toiture, masse) et du dossier entier.
 * Règles : connaissances/dessin/*.md. On compare ce qui est ÉCRIT et ce qui est MESURÉ ; on ne corrige rien.
 * Un mot absent du texte peut être dessiné en image ou en symbole : ces contrôles disent « non trouvé », jamais « faux ».
 */
'use strict';
const { dimension } = require('./structureSheet.js');
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'").toLowerCase();
const fr = v => v.toFixed(2).replace('.', ',');
const ARCHITECTURE = ['distribution', 'facade', 'coupe', 'toiture', 'masse'];
const LIVING = /chambre|sejour|salon|cuisine|bureau|salle a manger|\bs ?a ?m\b/;

/** Niveaux écrits : « +3,00 », « ±0.00 » et, sur une coupe, « 0,00 ». */
function levels(texts, loose = false) {
  return texts.map(t => {
    const m = t.str.replace(/\s/g, '').match(loose ? /^([+±-]?)(\d{1,2})[.,](\d{2})$/ : /^([+±-])(\d{1,2})[.,](\d{2})$/);
    if (!m || (!m[1] && Number(`${m[2]}.${m[3]}`) !== 0)) return null;
    return { v: (m[1] === '-' ? -1 : 1) * Number(`${m[2]}.${m[3]}`), x: t.x, y: t.y };
  }).filter(Boolean);
}

/** « 15 x 19 = 2,80 » : nombre de marches, hauteur d'une marche en cm, hauteur montée en m. */
function stairNotes(texts) {
  return texts.map(t => t.str.replace(/\s/g, '').match(/^(\d{1,2})[x×X](\d{2}(?:[.,]\d)?)=(\d)[.,](\d{2})m?$/)).filter(Boolean)
    .map(m => ({ marches: Number(m[1]), hauteur: Number(m[2].replace(',', '.')), total: Number(`${m[3]}.${m[4]}`) }));
}

/** Chaînes de cotes : nombres alignés, au moins trois, rendus avec leur somme. */
function chains(texts) {
  const out = [];
  for (const vertical of [false, true]) {
    const list = texts.filter(t => (Math.abs(Math.abs(t.a) - 90) < 20) === vertical).map(t => ({ v: dimension(t.str), at: vertical ? t.x : t.y, along: vertical ? t.y : t.x })).filter(t => t.v > 0).sort((a, b) => a.at - b.at);
    for (let i = 0; i < list.length;) {
      let j = i; while (j + 1 < list.length && list[j + 1].at - list[j].at < 1.5) j++;
      const row = list.slice(i, j + 1);
      out.push({ vertical, n: row.length, somme: row.reduce((s, r) => s + r.v, 0), at: list[i].at });
      i = j + 1;
    }
  }
  return out;
}

/** Texte dans l'ordre de lecture : un PDF peut écrire le nombre avant son libellé, et l'exposant de « m² » à part. */
function reading(texts) {
  const lines = [];
  for (const t of [...texts].sort((a, b) => b.y - a.y)) { const l = lines.at(-1); if (l && l.y - t.y < 8) l.items.push(t); else lines.push({ y: t.y, items: [t] }); }
  return plain(lines.map(l => l.items.sort((a, b) => a.x - b.x).map(t => t.str).join(' ')).join(' '));
}

const edgeDistance = (poly, [x, y]) => Math.min(...poly.map((a, i) => {
  const b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], q = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a[0] + q * dx - x, a[1] + q * dy - y);
}));

/** @param sheet {type, level, name, title, scale, texts:[{str,x,y,w,h,a}], plan?} `plan` : lecture vectorielle d'un étage */
function checkSheet(sheet) {
  const { type, texts, plan } = sheet, all = plain(texts.map(t => t.str).join(' ')), controles = [];
  const say = (id, niveau, message) => controles.push({ id, niveau, message, points: [] });
  const has = re => re.test(all);
  if (!sheet.title) say('titre-plan', 'manque', 'Titre du plan non trouvé dans le cartouche.');
  if (!sheet.scale) say('echelle-ecrite', 'manque', 'Échelle non trouvée.');
  if (!has(/\bdate\b|\b20[2-9]\d\b/)) say('date-plan', 'manque', 'Date non trouvée : impossible de savoir quelle version est la bonne.');
  if (!has(/dessin|conception|architecte|auteur/)) say('auteur-plan', 'manque', "Nom de l'auteur non trouvé.");

  if (type === 'distribution') {
    if (!levels(texts).length) say('etage-niveau', 'manque', 'Aucun niveau de sol écrit (±0,00…).');
    for (const s of stairNotes(texts)) {
      const real = s.marches * s.hauteur / 100;
      if (Math.abs(real - s.total) > 0.02) say('escalier-calcul', 'bloquant', `Escalier : ${s.marches} × ${s.hauteur} cm font ${fr(real)} m, mais ${fr(s.total)} m sont écrits.`);
      if (s.hauteur > 18.5) say('escalier-confort', 'alerte', `Marches de ${s.hauteur} cm : c'est haut. Une maison confortable est entre 16 et 18 cm.`);
    }
    const rows = chains(texts);
    for (const vertical of [false, true]) {
      const mine = rows.filter(r => r.vertical === vertical), total = Math.max(0, ...mine.filter(r => r.n === 1).map(r => r.somme));
      for (const r of mine.filter(r => r.n >= 3)) { const gap = Math.abs(r.somme - total); if (gap > 0.03 && gap < 0.1) say('chaine-cotes', 'alerte', `Une ligne de cotes ${vertical ? 'verticale' : 'horizontale'} fait ${fr(r.somme)} m au total, contre ${fr(total)} m sur la cote générale.`); }
    }
    if (plan) {
      const named = plan.rooms.filter(r => r.polygon?.length > 2), bare = named.filter(r => !r.declaredArea);
      if (named.length && bare.length) say('piece-surface', 'alerte', `Surface écrite non trouvée pour : ${bare.map(r => r.name).join(', ')}.`);
      // La lecture mesure à l'axe des murs, l'architecte écrit la surface intérieure : on retire une demi-épaisseur.
      const inside = r => r.area - 0.075 * r.polygon.reduce((s, a, i) => { const b = r.polygon[(i + 1) % r.polygon.length]; return s + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0);
      const off = named.filter(r => r.declaredArea && [r.area, inside(r)].every(v => Math.abs(v - r.declaredArea) / r.declaredArea > 0.1));
      if (off.length) say('surface-ecrite', 'alerte', `Surface écrite éloignée de la surface lue (plus de 10 %) : ${off.map(r => `${r.name} ${fr(r.declaredArea)} écrits, ${fr(inside(r))} lus`).join(' ; ')}. Le contour lu peut aussi être en cause.`);
      const light = [...plan.windows, ...plan.doors.filter(d => d.type !== 'door' || d.leaves === 2)];
      const dark = named.filter(r => LIVING.test(plain(r.name)) && !light.some(w => w.center && edgeDistance(r.polygon, w.center) < 0.35));
      if (dark.length) say('piece-fenetre', 'alerte', `Aucune fenêtre lue dans : ${dark.map(r => r.name).join(', ')}. Pièce ouverte sur une autre, ou oubli ?`);
      const shut = named.filter(r => /chambre|toil|\bwc\b|douche|bain|dressing/.test(plain(r.name)) && !plan.doors.some(d => d.center && edgeDistance(r.polygon, d.center) < 0.35));
      if (shut.length) say('piece-porte', 'alerte', `Aucune porte lue dans : ${shut.map(r => r.name).join(', ')}.`);
    }
  }
  if (type === 'coupe') {
    const l = levels(texts, true), values = [...new Set(l.map(n => n.v))].sort((a, b) => a - b);
    if (values.length < 3) say('coupe-niveaux', 'manque', `Seulement ${values.length} niveau${values.length > 1 ? 'x' : ''} écrit${values.length > 1 ? 's' : ''} : il faut au moins le terrain, les planchers et le faîtage.`);
    if (values.length && !values.some(v => v < 0)) say('coupe-terrain', 'manque', 'Aucun niveau sous 0,00 : le terrain et le fond des semelles ne sont pas cotés.');
    // Les niveaux écrits doivent être espacés comme sur le dessin : même échelle entre tous.
    if (values.length >= 3) {
      // On garde l'échelle qui met d'accord le plus de niveaux ; les autres sont à confirmer.
      let best = null;
      for (const p of l) for (const q of l) {
        if (q.v <= p.v || q.y <= p.y) continue;
        const k = (q.y - p.y) / (q.v - p.v), drawn = n => (n.y - p.y) / k + p.v, error = l.map(n => Math.abs(drawn(n) - n.v));
        const votes = error.filter(e => e < 0.1).length, sum = error.filter(e => e < 0.1).reduce((a, b) => a + b, 0);
        if (!best || votes > best.votes || (votes === best.votes && sum < best.sum)) best = { votes, sum, drawn };
      }
      const wrong = best && best.votes >= 3 ? l.filter(n => Math.abs(best.drawn(n) - n.v) > 0.15) : [];
      if (wrong.length) say('niveau-dessine', 'alerte', `Niveau écrit différent du dessin : ${[...new Set(wrong.map(n => `${n.v > 0 ? '+' : ''}${fr(n.v)} est placé vers ${best.drawn(n) > 0 ? '+' : ''}${fr(best.drawn(n))}`))].join(', ')}.`);
    }
    if (!has(/beton|agglo|parpaing|dallage|herisson|remblai|enduit|tole|tuile|isol/)) say('coupe-materiaux', 'manque', 'Aucun matériau nommé : sol, mur, plancher et toiture sont à légender.');
    if (!has(/semelle|fondation/)) say('coupe-fondations', 'manque', "Fondations non nommées. Leur profondeur vient de l'étude de sol.");
  }
  if (type === 'facade') {
    if (!levels(texts, true).length) say('facade-niveaux', 'manque', 'Aucun niveau écrit : sol, planchers, égout et faîtage.');
    if (!has(/enduit|peinture|pierre|tuile|tole|bois|alu|vitrage|beton|brique|materiau/)) say('facade-materiaux', 'manque', 'Aucun matériau nommé.');
    if (!has(/nord|sud|\best\b|ouest|avant|arriere|gauche|droite|principale/)) say('facade-nom', 'manque', "La façade n'est pas nommée.");
  }
  if (type === 'toiture') {
    if (!has(/\d\s*%|\d\s*°|pente\s*[:=]?\s*\d/)) say('toit-pente', 'manque', 'Pente non écrite (en % ou en degrés).');
    if (!has(/cheneau|gouttiere|descente|\bep\b|eaux? pluviale|noue/)) say('toit-eau', 'manque', "Chéneaux et descentes d'eau non trouvés.");
    if (!has(/tole|tuile|bac|ardoise|membrane|etancheite|couverture/)) say('toit-materiau', 'manque', 'Matériau de couverture non trouvé.');
  }
  if (type === 'masse') {
    if (!has(/\bnord\b|\bn\b/)) say('masse-nord', 'manque', 'Nord non trouvé.');
    if (!has(/(surface|superficie|contenance|aire)[^.]{0,20}(terrain|parcelle|lot)|terrain\s*[:=]?\s*\d/)) say('masse-terrain', 'manque', 'Surface du terrain non trouvée.');
    // Loi 2004/003, art. 11, 13 et 16 : plafonds nationaux, une règle locale peut les changer.
    const read = reading(texts), area = re => Number((read.match(re)?.[1] || '').replace(/\s/g, '').replace(',', '.')) || 0;
    const built = area(/emprise(?: au sol)?[^\d]{0,30}(\d[\d ]*(?:[.,]\d+)?) ?m ?[²2]/), land = area(/(?:terrain|parcelle|\blot\b)[^\d]{0,20}(\d[\d ]*(?:[.,]\d+)?) ?m ?[²2]/);
    if (built && land && built / land > 0.6) say('masse-emprise', 'alerte', `Emprise au sol : ${fr(built)} m² sur ${fr(land)} m², soit ${fr(built / land)}. Le plafond national est 0,60, sauf règle locale (certificat d'urbanisme).`);
    if (built && !land) say('masse-emprise', 'manque', `Emprise de ${fr(built)} m² écrite sans surface de terrain : le rapport ne peut pas être vérifié. Au plafond national de 0,60, il faut au moins ${Math.ceil(built / 0.6)} m² de terrain.`);
    const road = area(/(?:route|voie|\brue\b)[^\d]{0,20}(\d{1,2}(?:[.,]\d+)?) ?m\b(?! ?[²2])/);
    const setback = area(/recul[^\d]{0,12}(?:rue|voie|route|avant|facade)[^\d]{0,15}(\d{1,2}(?:[.,]\d+)?) ?m\b(?! ?[²2])/);
    if (setback && setback < 5) say('masse-recul-rue', 'alerte', `Recul côté rue de ${fr(setback)} m : la loi demande 5 m, sauf règle locale (certificat d'urbanisme).`);
    if (road && road < 7) say('masse-voie', 'alerte', `Voie de ${fr(road)} m : la loi demande 7 m, sauf dérogation. À voir avec la mairie.`);
    if (texts.filter(t => { const v = dimension(t.str); return v > 0.5 && v < 100; }).length < 4) say('masse-reculs', 'manque', 'Distances aux limites non cotées : au moins deux par rapport au bâtiment.');
    if (!has(/fosse|puisard|septique|regard|assainissement|egout/)) say('masse-assainissement', 'manque', "Fosse, puisard ou raccordement non trouvés. Le permis demande un système d'assainissement.");
    if (!has(/route|voie|\brue\b|acces|avenue|piste/)) say('masse-acces', 'manque', "Voie d'accès non trouvée.");
  }
  return controles;
}

/** Contrôles entre plans. Chaque fiche : celle de checkSheet, plus `structure` (lecture) pour fondation et coffrage. */
function checkSet(sheets) {
  const controles = [], say = (id, niveau, message) => controles.push({ id, niveau, message, points: [] });
  const of = type => sheets.filter(s => s.type === type), cut = of('coupe')[0], cutLevels = cut ? levels(cut.texts, true).map(l => l.v) : [];
  const wanted = [['masse', 'plan de masse'], ['distribution', 'plan de distribution'], ['coupe', 'coupe'], ['toiture', 'plan de toiture'], ['fondation', 'plan de fondation']];
  const absent = wanted.filter(([t]) => !of(t).length).map(([, n]) => n);
  if (!sheets.some(s => s.type === 'situation')) absent.unshift('plan de situation');
  const sides = new Set(of('facade').map(s => plain(`${s.title} ${s.name}`).match(/avant|principale|arriere|gauche|droite|nord|sud|ouest|\best\b/)?.[0]).filter(Boolean));
  if (sides.size < 4) absent.push(`${4 - sides.size} façade${sides.size < 3 ? 's' : ''} sur 4`);
  const upper = of('distribution').some(s => s.level > 0);
  if (upper && !of('coffrage').length) absent.push('plan de coffrage');
  if (absent.length) say('dossier-complet', 'manque', `Il manque au dossier : ${absent.join(', ')}.`);

  const seen = new Map();
  sheets.forEach(s => seen.set(s.name, [...(seen.get(s.name) || []), s.file]));
  for (const [name, files] of seen) if (files.length > 1 && files[0]) say('feuille-double', 'alerte', `${files.length} feuilles portent le même titre, « ${name} » (${files.join(', ')}) : laquelle est la bonne ?`);

  // Hauteur du sol fini au-dessus du terrain, telle que chaque plan la donne
  const rises = [];
  for (const s of of('distribution').filter(s => !s.level)) { const l = levels(s.texts).map(n => n.v); if (l.length > 1) rises.push(['plan du RDC', Math.max(...l) - Math.min(...l)]); }
  if (cutLevels.some(v => v < 0)) rises.push(['coupe', -Math.max(...cutLevels.filter(v => v < 0))]);
  for (const s of of('fondation')) { const l = levels(s.texts).map(n => n.v).filter(v => v > 0); if (l.length) rises.push(['fondation', Math.min(...l)]); }
  if (rises.length > 1 && Math.max(...rises.map(r => r[1])) - Math.min(...rises.map(r => r[1])) > 0.02) say('sol-fini', 'bloquant', `Hauteur du sol fini au-dessus du terrain différente selon le plan : ${rises.map(([n, v]) => `${n} ${fr(v)} m`).join(', ')}. Le nombre de marches d'entrée en dépend.`);

  // Hauteur montée par l'escalier et hauteur d'étage
  const storey = cutLevels.filter(v => v > 2 && v < 4.5).sort((a, b) => a - b)[0];
  const notes = of('distribution').flatMap(s => stairNotes(s.texts));
  if (storey && notes.length && Math.abs(notes[0].total - storey) > 0.02) say('escalier-etage', 'bloquant', `L'escalier monte ${fr(notes[0].total)} m, mais la coupe donne ${fr(storey)} m de sol à sol. Il manque ${fr(Math.abs(storey - notes[0].total))} m : l'épaisseur du plancher a sans doute été oubliée. Pour monter ${fr(storey)} m : par exemple ${Math.round(storey / 0.17)} hauteurs de ${(100 * storey / Math.round(storey / 0.17)).toFixed(1).replace('.', ',')} cm, si la place le permet.`);
  for (const s of of('coffrage')) { const l = levels(s.texts).map(n => n.v).filter(v => v > 2 && v < 4.5)[0]; if (storey && l && Math.abs(l - storey) > 0.02) say('plancher-niveau', 'bloquant', `Plancher à +${fr(l)} sur le coffrage et +${fr(storey)} sur la coupe.`); }

  // La coupe porte un nom qu'on retrouve sur les plans
  const letter = cut && (`${cut.title} ${cut.name}`.match(/coupe\s+([a-z])(?:\s*[-–']?\s*\1)?\b/i) || [])[1]?.toUpperCase();
  if (letter) {
    const without = sheets.filter(s => ['distribution', 'fondation', 'coffrage', 'toiture'].includes(s.type) && !s.texts.some(t => t.str.trim() === letter)).map(s => s.name);
    if (without.length) say('coupe-reperee', 'alerte', `Le trait de coupe ${letter}-${letter} n'est pas repéré sur : ${without.join(', ')}.`);
  }
  if (cut && !letter) say('coupe-nom', 'manque', "La coupe n'a pas de lettre (A-A, B-B) : on ne sait pas où elle passe.");

  const scales = sheets.filter(s => s.mesure && s.scale && Math.abs(Number(s.scale.split('/')[1]) - s.mesure) / s.mesure > 0.04);
  if (scales.length) say('echelle-papier', 'alerte', `${scales.length} feuille${scales.length > 1 ? 's ne sont' : " n'est"} pas à l'échelle écrite : ${scales.map(s => `${s.name} annonce ${s.scale}, le PDF est au 1/${s.mesure}`).join(' ; ')}. Ne pas mesurer à la règle, ou réimprimer au bon format.`);
  return controles;
}

/** Lit un dossier de PDF (première page de chacun) et rend toutes les fiches contrôlées. */
async function readSet(files) {
  const fs = require('node:fs'), path = require('node:path');
  const pdfjs = require('../assets/vendor/pdf.min.js'), Extract = require('../js/pdfVectorExtract.js'), Sheets = require('../js/sheetClassifier.js'), Structure = require('./structureSheet.js');
  pdfjs.GlobalWorkerOptions.workerSrc = path.join(__dirname, '../assets/vendor/pdf.worker.min.js');
  const out = [];
  for (const file of files) {
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
    const page = await pdf.getPage(1), items = (await page.getTextContent()).items.filter(t => t.str.trim());
    const info = Sheets.classify({ text: items.map(t => t.str).join('\n'), fileName: path.basename(file) });
    const sheet = { type: info.type, level: info.level, name: info.label, title: info.title, scale: info.scale, file: path.basename(file), controles: [],
      texts: items.map(t => ({ str: t.str.trim(), x: t.transform[4], y: t.transform[5], w: t.width, h: Math.hypot(t.transform[2], t.transform[3]), a: Math.round(Math.atan2(t.transform[1], t.transform[0]) * 180 / Math.PI) })) };
    if (['fondation', 'coffrage'].includes(info.type)) {
      try { sheet.reading = await Structure.readPdf(file); sheet.structure = sheet.reading.lecture; sheet.mesure = sheet.reading.scale?.denominator; sheet.controles = sheet.structure.controles; }
      catch (e) { sheet.controles = [{ id: 'plan-illisible', niveau: 'bloquant', message: `Lecture impossible : ${e.message}`, points: [] }]; }
    } else {
      if (info.type === 'distribution') { const r = await Extract.extractFromPdfPage(page, { ops: pdfjs.OPS }); sheet.plan = r.walls?.length ? r : null; sheet.mesure = r.measuredScale?.denominator; }
      if (ARCHITECTURE.includes(info.type)) sheet.controles = checkSheet(sheet);
    }
    out.push(sheet);
  }
  return out;
}

module.exports = { checkSheet, checkSet, readSet, levels, stairNotes, chains };
