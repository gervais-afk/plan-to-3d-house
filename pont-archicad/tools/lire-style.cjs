#!/usr/bin/env node
/**
 * LIRE LE STYLE D'UN CABINET : à partir d'un plan déjà dessiné par lui et ouvert dans Archicad, relève ses habitudes
 * de dessin (stylos, traits et hachures des murs, portes et fenêtres, cotes, écritures, sols) dans une fiche.
 *
 *   node tools/lire-style.cjs --nom "Cabinet X" [--port 19723]
 *
 * Lecture seule : rien n'est modifié dans Archicad. La fiche cabinets/styles/<nom>.json se relit et se corrige à la main.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { slugOf, plain } = require('./cabinet.cjs'), S = require('./style.cjs');
const args = process.argv.slice(2), value = (flag, d) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const { post, tapir, attributes, details } = require('./tapir.cjs')(value('--port', '19723'));

/** Valeur la plus fréquente d'une liste, avec sa part. */
function habit(list, key = JSON.stringify) {
  const count = new Map();
  for (const v of list) { const k = key(v); count.set(k, { v, n: (count.get(k)?.n || 0) + 1 }); }
  const best = [...count.values()].sort((a, b) => b.n - a.n)[0];
  return best ? { valeur: best.v, sur: `${best.n}/${list.length}` } : null;
}
const inside = (p, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) c = !c; } return c; };
const police = name => String(name || '').replace(/ (Occidental|Western|Central European|Europe centrale)$/i, '');

async function main() {
  const nom = value('--nom');
  if (!nom || !slugOf(nom)) throw new Error('Donnez le nom du cabinet : node tools/lire-style.cjs --nom "Cabinet X"');
  const info = await tapir('GetProjectInfo');
  const [walls, doors, windows, dims, texts, hatches, objects] = [await details('Wall'), await details('Door'), await details('Window'), await details('Dimension'), await details('Text'), await details('Hatch'), await details('Object')];
  if (!walls.length) throw new Error('Aucun mur dans ce fichier : ouvrez un plan complet du cabinet.');
  const nameOf = async type => new Map((await attributes(type)).map(a => [a.attributeId.guid, a]));
  const fills = await nameOf('Fill'), materials = await nameOf('BuildingMaterial'), layers = new Map((await attributes('Layer')).map(a => [a.index, a.name.trim()]));

  const model = (await post('API.GetActivePenTables')).modelViewPenTableId;
  const pens = (await post('API.GetPenTableAttributes', { attributeIds: [{ attributeId: model.attributeId || model }] })).attributes[0].penTableAttribute;
  const style = { cabinet: nom, source: info.projectName || '', luLe: new Date().toISOString().slice(0, 10), stylos: pens.pens.map(({ pen }) => [pen.index, ...[pen.color.red, pen.color.green, pen.color.blue].map(v => Math.round(v * 255)), pen.weight]) };

  const wall = habit(walls.map(w => ({ contour: w.contourPen, materiau: w.buildingMaterialId?.guid || null }))).valeur;
  let coupe = null;
  if (wall.materiau) {
    const { buildingMaterials = [] } = await tapir('GetBuildingMaterials', { attributeIds: [{ attributeId: { guid: wall.materiau } }] }).catch(() => ({}));
    const m = buildingMaterials[0] || {};
    const fill = [...fills.values()].find(f => f.index === m.cutFillIndex);
    if (fill) coupe = { hachure: fill.name, stylo: m.cutFillPen, fond: m.cutFillBackgroundPen, materiau: materials.get(wall.materiau)?.name };
  }
  style.murs = { contour: wall.contour, coupe, epaisseurs: [...new Set(walls.map(w => w.begThickness))].sort(), calque: layers.get(habit(walls.map(w => w.layer)).valeur) };
  const openings = list => list.length ? { stylo: habit(list.map(o => o.pen)).valeur, tailles: [...new Set(list.map(o => `${+o.width.toFixed(2)}x${+o.height.toFixed(2)}`))] } : null;
  style.portes = openings(doors); style.fenetres = openings(windows);

  // Deux habitudes de cotes : autour de la maison, peu de points très écartés ; dedans, beaucoup de points rapprochés.
  const look = d => ({ trait: d.linePen, fleche: d.marker, texte: { stylo: d.textPen, hauteur: +d.textHeight.toFixed(2), police: police(d.textStyle?.fontName), gras: Boolean(d.textStyle?.bold), italique: Boolean(d.textStyle?.italic) } });
  const groups = new Map(), span = d => { const p = (d.points || []).map(w => w.coordinate).filter(Boolean); return p.length > 1 ? Math.hypot(p.at(-1).x - p[0].x, p.at(-1).y - p[0].y) / (p.length - 1) : 0; };
  if (dims.length) {
    const read = await tapir('GetDimensionData', { elements: dims.map(d => ({ elementId: d.id })) }), rows = Object.values(read).find(Array.isArray) || [];
    dims.forEach((d, i) => { d.points = rows[i]?.witnessPoints; const k = JSON.stringify(look(d)); groups.set(k, [...(groups.get(k) || []), span(d)]); });
  }
  const two = [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, 2).map(([k, l]) => ({ look: JSON.parse(k), long: l.reduce((n, v) => n + v, 0) / l.length })).sort((a, b) => a.long - b.long);
  style.cotes = two.length ? { interieures: two[0].look, exterieures: two.at(-1).look } : null;

  const write = t => ({ stylo: t.pen, hauteur: +t.height.toFixed(2), police: police(t.style?.fontName), gras: Boolean(t.style?.bold), italique: Boolean(t.style?.italic) });
  const said = t => plain(t.text || t.content || t.textContent || ''), rooms = texts.filter(t => S.estPiece(said(t))), titles = texts.filter(t => /\b(plan|facade|coupe|titre)\b/.test(said(t)));
  const area = hatches.filter(h => h.showArea);
  style.textes = { pieces: rooms.length ? habit(rooms.map(write)).valeur : null, titres: titles.length ? habit(titles.map(write)).valeur : null, surfaces: area.length ? habit(area.map(h => ({ stylo: h.areaTextPen, hauteur: +h.areaTextSize.toFixed(2) }))).valeur : null };

  // Cadre et cartouche : les traits les plus longs du fichier.
  const long = (await details('Line')).filter(l => l.begCoordinate).map(l => ({ pen: l.linePenIndex, len: Math.hypot(l.endCoordinate.x - l.begCoordinate.x, l.endCoordinate.y - l.begCoordinate.y) })).sort((a, b) => b.len - a.len).slice(0, 8);
  style.cartouche = long.length ? { trait: habit(long.map(l => l.pen)).valeur } : null;

  // Sols : la hachure dessinée sous le nom d'une pièce.
  style.sols = [];
  for (const h of hatches) {
    const fill = fills.get(h.fillId?.guid)?.name, names = rooms.filter(t => inside(t.position, h.coordinates)).map(t => S.famille(said(t)));
    if (!fill || S.vide(fill)) continue;
    for (const piece of new Set(names)) if (!style.sols.some(s => s.piece === piece)) style.sols.push({ piece, hachure: fill, stylo: h.fillPenIndex, fond: h.fillBackgroundPenIndex });
  }
  const parts = [...new Set(objects.map(o => o.libPart?.name).filter(Boolean))];
  style.mobilier = { objets: parts, couleurs: {} };
  style.aCompleter = [
    ...(!style.cotes ? ['cotes : aucune cote dans ce fichier'] : []), ...(!style.textes.pieces ? ['textes.pieces : aucun nom de pièce reconnu'] : []), ...(!coupe ? ['murs.coupe : hachure du mur illisible'] : []),
    'mobilier.couleurs : couleurs des meubles à relever sur un plan imprimé du cabinet (lit, canape, table, chaise, armoire, sanitaire, plante)'
  ];
  const old = fs.existsSync(S.fichier(nom)) ? JSON.parse(fs.readFileSync(S.fichier(nom), 'utf8')) : null;
  if (old?.mobilier?.couleurs && Object.keys(old.mobilier.couleurs).length) { style.mobilier.couleurs = old.mobilier.couleurs; style.aCompleter.pop(); }
  if (old?.equivalents) style.equivalents = old.equivalents;
  fs.mkdirSync(path.dirname(S.fichier(nom)), { recursive: true });
  fs.writeFileSync(S.fichier(nom), S.ecrire(style));
  const c = i => { const p = style.stylos.find(x => x[0] === i); return p ? `${i} (${p.slice(1, 4).join(',')}, ${p[4]} mm)` : i; };
  console.log(`  [OK] Style de « ${nom} » lu sur ${walls.length} murs, ${doors.length + windows.length} baies, ${dims.length} cotes, ${texts.length} textes`);
  console.log(`  Murs    : trait ${c(style.murs.contour)}, hachure ${coupe ? `${coupe.hachure} ${c(coupe.stylo)}` : '?'}`);
  console.log(`  Baies   : portes ${c(style.portes?.stylo)} | fenêtres ${c(style.fenetres?.stylo)}`);
  if (style.cotes) console.log(`  Cotes   : ${style.cotes.interieures.texte.police} ${style.cotes.interieures.texte.hauteur} mm dedans, ${style.cotes.exterieures.texte.police} ${style.cotes.exterieures.texte.hauteur} mm autour`);
  console.log(`  Pièces  : ${JSON.stringify(style.textes.pieces)}\n  Sols    : ${style.sols.map(s => `${s.piece} = ${s.hachure}`).join(' | ') || 'aucun'}`);
  for (const l of style.aCompleter) console.log(`  [À COMPLÉTER] ${l}`);
  console.log(`  Fiche   : ${S.fichier(nom)}`);
}
main().catch(e => { console.error(`[ERREUR] ${e.message}`); process.exitCode = 1; });
