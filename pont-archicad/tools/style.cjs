/**
 * STYLE D'UN CABINET : charge la fiche cabinets/styles/<nom>.json et la prépare dans le projet Archicad ouvert
 * (jeu de stylos, matériau des murs, hachures), puis donne à chaque élément les réglages à employer.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { slugOf, plain } = require('./cabinet.cjs');
const DIR = path.join(__dirname, '..', 'cabinets', 'styles');
const fichier = nom => path.join(DIR, `${slugOf(nom)}.json`);

const FAMILLES = [
  ['chambre', /\b(chambre|cham|ch)\b/], ['cuisine', /\bcuisine\b/], ['salle-a-manger', /salle a manger|\bs\.? ?a\.? ?m\b/], ['sejour', /\b(sejour|salon)\b/],
  ['eau', /\b(toil|toilettes?|wc|sdb|douche|bain|eau)\b/], ['hall', /\b(hall|degagement|circulation|couloir|entree|palier)\b/], ['dressing', /\bdressing\b/],
  ['exterieur', /\b(terrasse|veranda|balcon|porche)\b/], ['rangement', /\b(magasin|cellier|buanderie)\b/], ['bureau', /\bbureau\b/], ['garage', /\bgarage\b/]
];
const famille = nom => FAMILLES.find(([, re]) => re.test(plain(nom)))?.[0] || 'autre';
const estPiece = nom => famille(nom) !== 'autre' && String(nom).length < 40;
const vide = hachure => /^(vide|fond|empty|background|air space)$|arri.re.plan/i.test(hachure.trim());

/** JSON lisible à la main : une ligne par stylo. */
const ecrire = style => JSON.stringify(style, null, 2).replace(/\[\s+(-?[\d.]+(?:,\s+-?[\d.]+)+)\s+\]/g, (_m, list) => `[${list.replace(/\s+/g, ' ')}]`) + '\n';

function loadStyle(nom) {
  if (!nom) return null;
  if (!fs.existsSync(fichier(nom))) throw new Error(`Style introuvable : ${fichier(nom)}. Lisez-le d'abord avec tools/lire-style.cjs.`);
  return JSON.parse(fs.readFileSync(fichier(nom), 'utf8'));
}

/** Les hachures n'ont pas le même nom d'une langue d'Archicad à l'autre. */
const EQUIVALENTS = { 'pierre de riviere': ['River Rock', 'Pebbles'], carrelage: ['Tile 30x30', 'Tiles 30x30', 'Ceramic Tile'], 'beton arme': ['Reinforced Concrete', 'Concrete - Structural'], parquet: ['Parquet', 'Wood Floor'], brique: ['Common Brick'] };

/** Prépare le projet ouvert. Rend les réglages par élément ; ce qui manque est rendu dans `manques`, jamais deviné. */
async function preparer({ tapir, attributes }, style) {
  const nom = `ArchiCam - ${style.cabinet}`, manques = [], fills = await attributes('Fill');
  const hachure = voulu => {
    const names = [voulu, style.equivalents?.[voulu], ...(EQUIVALENTS[plain(voulu)] || [])].filter(Boolean).map(plain);
    const f = names.map(n => fills.find(x => plain(x.name) === n)).find(Boolean);
    if (!f) manques.push(`hachure « ${voulu} » absente de ce projet Archicad`);
    return f || null;
  };
  const pens = style.stylos.map(([index, r, g, b, width]) => ({ index, color: { red: r / 255, green: g / 255, blue: b / 255 }, width }));
  await tapir('CreatePenTables', { penTableDataArray: [{ name: nom, isActiveForModel: true, isActiveForLayout: true, pens }], overwriteExisting: true });
  const out = { nom, manques, hachure, mur: { contourPen: style.murs.contour }, porte: {}, fenetre: {}, sols: [], cotes: null, textes: {} };
  const c = style.murs.coupe, fill = c && hachure(c.hachure);
  if (fill) {
    await tapir('CreateBuildingMaterials', { buildingMaterialDataArray: [{ name: `${nom} - Mur`, id: 'ARC-MUR', connPriority: 700, cutFillIndex: fill.index, cutFillPen: c.stylo, cutFillBackgroundPen: c.fond }], overwriteExisting: true });
    out.mur.buildingMaterialId = (await attributes('BuildingMaterial')).find(m => m.name === `${nom} - Mur`)?.attributeId;
  }
  const opening = o => (o ? { pen: o.stylo, useObjectPens: false } : {});
  out.porte = opening(style.portes); out.fenetre = opening(style.fenetres);
  for (const s of style.sols || []) { const f = hachure(s.hachure); if (f) out.sols.push({ piece: s.piece, coverFill: { use: true, fillId: f.attributeId, foregroundPen: s.stylo, backgroundPen: s.fond } }); }
  // Une couleur s'écrit « #rrggbb » : Archicad dessine avec des stylos, on prend le plus proche du jeu du cabinet.
  const stylo = couleur => {
    if (Number.isInteger(couleur)) return couleur;
    const rgb = [1, 3, 5].map(i => parseInt(String(couleur).slice(i, i + 2), 16));
    return style.stylos.map(([index, ...p]) => ({ index, d: rgb.reduce((n, v, i) => n + (v - p[i]) ** 2, 0) })).sort((x, y) => x.d - y.d)[0].index;
  };
  const uni = fills.find(f => /^(background|fond|arri.re.plan)$/i.test(f.name));
  // Sans hachure de sol, une zone prendrait la couleur de sa catégorie : on lui donne un fond blanc.
  out.solBlanc = uni ? { use: true, fillId: uni.attributeId, foregroundPen: stylo('#ffffff'), backgroundPen: stylo('#ffffff') } : { use: false };
  out.stylo = stylo;
  out.meubles = Object.fromEntries(Object.entries(style.mobilier?.couleurs || {}).map(([k, m]) => [k, { fill: (/^fond$/i.test(m.hachure) ? uni : hachure(m.hachure))?.index, pen: stylo(m.trait), back: stylo(m.fond) }]));
  const texte = t => (t ? { height: t.hauteur, pen: t.stylo, style: { ...(t.police ? { fontName: t.police } : {}), bold: Boolean(t.gras), italic: Boolean(t.italique) } } : null);
  out.textes = { pieces: texte(style.textes?.pieces), titres: texte(style.textes?.titres), surfaces: texte(style.textes?.surfaces) };
  const cote = d => (d ? { linePen: d.trait, marker: d.fleche, textPen: d.texte.stylo, textHeight: d.texte.hauteur, textStyle: { fontName: d.texte.police, bold: d.texte.gras, italic: d.texte.italique } } : {});
  out.cotes = { interieures: cote(style.cotes?.interieures), exterieures: cote(style.cotes?.exterieures) };
  return out;
}
module.exports = { fichier, loadStyle, preparer, famille, estPiece, vide, ecrire };
