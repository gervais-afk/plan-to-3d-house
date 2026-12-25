#!/usr/bin/env node
/**
 * DOSSIER D'ARCHITECTURE : à partir de la maquette envoyée par le pont, prépare dans Archicad le plan coté,
 * deux coupes, quatre façades et les feuilles A3, puis les exporte en PDF.
 *
 *   node tools/dossier-architecture.cjs villa-serena [--cabinet archicam] [--style "Cabinet X"] [--port 19723] [--sans-pdf] [--retirer]
 *
 * Relancer remplace le dossier précédent (liste dans .dossiers.json) ; rien d'autre n'est supprimé.
 * Les cotes du plan sont accrochées aux murs, portes, fenêtres et poteaux : elles suivent une retouche faite dans Archicad.
 * Les hauteurs des coupes, les noms et les surfaces des pièces restent ceux du lancement.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { loadCabinet } = require('./cabinet.cjs'), { ROOT, sentState } = require('./suivi.cjs');
const G = require('./dossier-geometrie.cjs'), { loadStyle, preparer } = require('./style.cjs');
let look = null, fiche = null; // style du cabinet, s'il est demandé
const BRIDGE = path.join(__dirname, '..'), FILE = path.join(BRIDGE, '.dossiers.json');
const args = process.argv.slice(2), value = (flag, d) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const PORT = value('--port', '19723');
const slug = args.find((a, i) => !a.startsWith('--') && !['--port', '--cabinet', '--style'].includes(args[i - 1]));
const NOM = 'ArchiCam', A3 = { w: 420, h: 297, marge: 10, cartouche: 24 };
const readAll = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
const log = { elements: [], vues: [], feuilles: [] };
const note = () => fs.writeFileSync(FILE, JSON.stringify({ ...readAll(), [slug]: log }, null, 1));

async function tapir(commandName, addOnCommandParameters = {}) {
  const res = await (await fetch(`http://127.0.0.1:${PORT}`, { method: 'POST', body: JSON.stringify({ command: 'API.ExecuteAddOnCommand', parameters: { addOnCommandId: { commandNamespace: 'TapirCommand', commandName }, addOnCommandParameters } }) })).json();
  const out = res.result?.addOnCommandResponse;
  if (!res.succeeded || out?.error || out?.success === false) throw new Error(`${commandName} : ${(res.error || out.error)?.message || 'refusé'}`);
  return out;
}
/** Crée des éléments, les note aussitôt pour pouvoir les retirer, et s'arrête au premier refus. */
async function create(commandName, key, data) {
  if (!data.length) return [];
  const { elements } = await tapir(commandName, { [key]: data });
  log.elements.push(...elements.filter(e => e.elementId).map(e => e.elementId.guid)); note();
  const bad = elements.find(e => !e.elementId);
  if (bad || elements.length !== data.length) throw new Error(`${commandName} : ${bad?.error?.message || 'réponse incomplète'}`);
  return elements.map(e => e.elementId);
}
const window2D = storyIndex => tapir('ChangeWindow', { windowType: 'FloorPlan', storyIndex });
async function tree(navigatorMapId, more = {}) {
  const out = [], walk = (n, parent) => { const item = n.navigatorItem || n; out.push({ ...item, id: item.navigatorItemId?.guid, source: item.sourceNavigatorItemId?.guid, parent }); for (const c of item.children || []) walk(c, item.navigatorItemId?.guid); };
  walk((await tapir('GetNavigatorItemTree', { navigatorMapId, ...more })).navigatorItemTree);
  return out;
}

/** Archicad refuse d'effacer ce qui est sur un calque masqué : ceux du pont sont rendus visibles d'abord. */
async function montrer() {
  const { attributes } = await tapir('GetAttributesByType', { attributeType: 'Layer' }), { layers } = await tapir('GetLayers', { attributeIds: attributes.map(a => ({ attributeId: a.attributeId })) });
  const caches = layers.filter(l => /^ARC-/.test(l.name) && l.isHidden);
  if (caches.length) await tapir('ModifyLayers', { layers: caches.map(({ attributeId, name, isLocked, isWireframe, intersectionGroupNr }) => ({ attributeId, name, isHidden: false, isLocked, isWireframe, intersectionGroupNr: intersectionGroupNr || 1 })) });
}

async function remove() {
  const old = readAll()[slug];
  if (!old) return;
  await window2D(0);
  let sheets = 0;
  for (const list of [old.feuilles, old.vues]) for (const guid of [...list].reverse()) {
    const res = await tapir('DeleteNavigatorItems', { navigatorItemIds: [{ navigatorItemId: { guid } }] });
    const why = res.executionResults?.[0]?.error?.message;
    if (!why && list === old.feuilles) sheets++;
    if (why && !/not found|not exist|introuvable|failed to get navigator item/i.test(why)) console.log(`  [ATTENTION] Ancienne vue ou feuille conservée : ${why}`);
  }
  const alive = new Set((await tapir('GetAllElements')).elements.map(e => e.elementId.guid));
  const gone = old.elements.filter(g => alive.has(g));
  await montrer();
  if (gone.length) await tapir('DeleteElements', { elements: gone.map(guid => ({ elementId: { guid } })) });
  const left = new Set((await tapir('GetAllElements')).elements.map(e => e.elementId.guid)), reste = gone.filter(g => left.has(g));
  if (reste.length) throw new Error(`${reste.length} repères de l'ancien dossier n'ont pas pu être effacés (calque verrouillé ?). Rien n'est perdu : déverrouillez, puis relancez.`);
  const all = readAll(); delete all[slug]; fs.writeFileSync(FILE, JSON.stringify(all, null, 1));
  console.log(`  [OK] Ancien dossier retiré : ${gone.length} cotes et repères, ${sheets} feuilles`);
}

/** Murs, baies et poteaux tels qu'ils sont dans Archicad ; le projet ArchiCam dit seulement lesquels sont extérieurs. */
async function readModel(project) {
  const get = async elementType => { const { elements } = await tapir('GetElementsByType', { elementType }); return elements.length ? (await tapir('GetDetailsOfElements', { elements })).detailsOfElements.map((d, i) => ({ id: elements[i].elementId, floor: d.floorIndex, ...d.details })) : []; };
  const walls = await get('Wall'), doors = await get('Door'), windows = await get('Window'), columns = await get('Column');
  if (!walls.length) throw new Error('Aucun mur dans Archicad.');
  const prop = (await tapir('GetAllProperties', { includeAvailability: false })).properties.find(p => p.propertyGroupName === '00_IA_BIM' && p.propertyName === 'Id_ArchiCam');
  if (!prop) throw new Error('Cette maquette ne vient pas du pont. Envoyez d’abord la maison vers Archicad.');
  const ids = (await tapir('GetPropertyValuesOfElements', { elements: walls.map(w => ({ elementId: w.id })), properties: [{ propertyId: prop.propertyId }] })).propertyValuesForElements.map(r => r.propertyValues?.[0]?.propertyValue?.value || '');
  const mine = ids.filter(v => v.startsWith(`${slug}/`)).length;
  if (!mine) throw new Error(`Archicad ne contient pas la maquette « ${slug} ». Envoyez d’abord ce projet.`);
  if (mine < walls.length) console.log(`  [ATTENTION] ${walls.length - mine} mur(s) ne viennent pas de ce projet : visibles sur les plans, mais non cotés.`);
  const floors = new Map();
  walls.forEach((w, i) => {
    if (!ids[i].startsWith(`${slug}/murs/`)) return;
    const source = project.walls[+ids[i].split('/')[2]];
    const holes = [...doors.map(d => ({ ...d, porte: true })), ...windows].filter(o => o.ownerElementId?.guid === w.id.guid);
    if (!floors.has(w.floor)) floors.set(w.floor, { floor: w.floor, walls: [], columns: [] });
    floors.get(w.floor).walls.push({ id: w.id, a: w.begCoordinate, b: w.endCoordinate, ep: w.begThickness, ext: source?.type === 'ext' || Number(source?.thick) >= 0.2, baies: holes.map(o => ({ id: o.id, centre: o.centerOffset, largeur: o.width, porte: Boolean(o.porte) })) });
  });
  for (const c of columns) floors.get(c.floor)?.columns.push({ id: c.id, x: c.origin.x, y: c.origin.y });
  const zones = await get('Zone');
  const { elements } = await tapir('GetElementsByType', { elementType: 'Zone' });
  const boxes = zones.length ? (await tapir('Get3DBoundingBoxes', { elements })).boundingBoxes3D : [];
  const everything = (await Promise.all(['Wall', 'Roof', 'Slab', 'Column'].map(async t => (await tapir('GetElementsByType', { elementType: t })).elements))).flat();
  const bb = (await tapir('Get3DBoundingBoxes', { elements: everything })).boundingBoxes3D.map(b => b.boundingBox3D).filter(Boolean);
  const box = { xMin: Math.min(...bb.map(b => b.xMin)), xMax: Math.max(...bb.map(b => b.xMax)), yMin: Math.min(...bb.map(b => b.yMin)), yMax: Math.max(...bb.map(b => b.yMax)), zMin: Math.min(...bb.map(b => b.zMin)), zMax: Math.max(...bb.map(b => b.zMax)) };
  for (const f of floors.values()) f.rooms = zones.map((z, i) => ({ nom: z.name, floor: z.floor, poly: z.polygonCoordinates || z.polygonOutline || z.geometry?.polygonCoordinates, box: boxes[i]?.boundingBox3D })).filter(z => z.floor === f.floor)
    .map(z => ({ nom: z.nom, poly: z.poly || [{ x: z.box.xMin, y: z.box.yMin }, { x: z.box.xMax, y: z.box.yMin }, { x: z.box.xMax, y: z.box.yMax }, { x: z.box.xMin, y: z.box.yMax }] }));
  return { floors: [...floors.values()].sort((p, q) => p.floor - q.floor), box, zones };
}

const at = (u, p, c) => (u === 'x' ? { x: p, y: c } : { x: c, y: p });
const DIR = { x: { x: 1, y: 0 }, y: { x: 0, y: 1 } };
/** Une chaîne de cotes : points mesurés `points` sur l'axe u, à la hauteur `from` ; ligne de cote dessinée en `c`. */
const chain = (floorIndex, layerIndex, u, points, from, c, dedans = null) => ({ floorIndex, layerIndex, textHeight: 2, ...(dedans === null ? {} : look?.cotes?.[dedans ? 'interieures' : 'exterieures']), referencePoint: at(u, points[0], c), direction: DIR[u], witnessPoints: points.map(p => ({ coordinate: at(u, p, from) })) });
/** La même chaîne, accrochée aux éléments du niveau ; un point sans élément reste fixe. */
const attached = (c, f, u, points, from) => {
  const hooks = G.accroches(f.walls, f.columns, u, points, from);
  return { ...c, defaultWitnessForm: 'Small', witnessPoints: c.witnessPoints.map((w, i) => (hooks[i] ? { elementId: hooks[i].id, line: hooks[i].line, inIndex: hooks[i].inIndex } : w)) };
};
/** Pose les chaînes accrochées, relit ce qu'Archicad a mesuré, et refait en points fixes celles qui ne donnent pas la bonne valeur. */
async function placeDimensions(list) {
  const { elements } = await tapir('CreateAssociativeDimensions', { dimensionsData: list.map(c => c.lie) });
  log.elements.push(...elements.filter(e => e.elementId).map(e => e.elementId.guid)); note();
  const made = elements.filter(e => e.elementId), read = made.length ? (await tapir('GetDimensionData', { elements: made })) : {};
  const rows = Object.values(read).find(Array.isArray) || [];
  const wrong = [], bad = [];
  list.forEach((c, i) => {
    const k = made.indexOf(elements[i]), got = (rows[k]?.witnessPoints || []).map(w => w.coordinate?.[c.u]).sort((a, b) => a - b);
    if (k >= 0 && got.length === c.points.length && got.every((g, j) => Math.abs(g - c.points[j]) < 0.002)) return;
    wrong.push(c); if (k >= 0) bad.push(elements[i]);
  });
  if (bad.length) await tapir('DeleteElements', { elements: bad });
  await create('CreateAssociativeDimensions', 'dimensionsData', wrong.map(c => c.fixe));
  return wrong.length;
}

async function dimensions(model, layer, step, cuts) {
  // Dessiner sur un étage non affiché ouvre dans Archicad un message qui attend un clic : on affiche donc chaque étage.
  let out = [], total = 0, fixes = 0;
  const add = (f, u, points, from, c, dedans = false) => { const fixe = chain(f.floor, layer, u, points, from, c, dedans); out.push({ u, points, fixe, lie: attached(fixe, f, u, points, from) }); };
  for (const f of model.floors) {
    for (const [side, { u, v, s }] of Object.entries(G.COTES)) {
      const limit = v === 'x' ? (s > 0 ? model.box.xMax : model.box.xMin) : (s > 0 ? model.box.yMax : model.box.yMin);
      const skin = G.facade(f.walls, side), from = s * Math.max(...skin.map(p => s * p.v));
      const lists = G.chainesExterieures(f.walls, side);
      // poteaux du porche, hors de la maison, dimensionnés à l'axe
      const posts = [...new Set(f.columns.filter(c => s * c[v] > from * s + 0.3).map(c => Math.round(c[u] * 1000) / 1000))].sort((a, b) => a - b);
      if (posts.length > 1) lists.unshift(posts);
      lists.forEach((points, i) => add(f, u, points, from, limit + s * (0.4 + i) * step));
    }
    const eviter = { x: cuts.x, y: cuts.y };
    f.inner = G.chainesInterieures(f.walls, f.rooms, eviter);
    for (const l of f.inner) add(f, l.u, l.points, l.c, l.c, true);
    await window2D(f.floor);
    total += out.length; fixes += await placeDimensions(out); out = [];
  }
  return { total, fixes };
}

async function sectionsAndElevations(model, cuts, step) {
  const { box } = model, out = 4.6 * step, floorIndex = model.floors[0].floor;
  const depth = (from, to) => Math.abs(to - from) + 0.5;
  const marker = { showMarkerAtBeginning: true, showMarkerAtEnd: true };
  // une coupe regarde à gauche de son tracé : vers le haut du plan pour A-A, vers la gauche pour B-B
  await create('CreateSections', 'sectionsData', [
    { name: 'Coupe A-A', id: 'A', floorIndex, startCoordinate: at('x', box.xMin - out, cuts.x), endCoordinate: at('x', box.xMax + out, cuts.x), depth: depth(cuts.x, box.yMax), details: marker },
    { name: 'Coupe B-B', id: 'B', floorIndex, startCoordinate: at('y', box.yMin - out, cuts.y), endCoordinate: at('y', box.yMax + out, cuts.y), depth: depth(cuts.y, box.xMin), details: marker }
  ]);
  const m = 0.8, X = [box.xMin - m, box.xMax + m], Y = [box.yMin - m, box.yMax + m], D = [X[1] - X[0] + 1, Y[1] - Y[0] + 1];
  const lines = {
    bas: [{ x: X[0], y: Y[0] }, { x: X[1], y: Y[0] }, D[1]], droite: [{ x: X[1], y: Y[0] }, { x: X[1], y: Y[1] }, D[0]],
    haut: [{ x: X[1], y: Y[1] }, { x: X[0], y: Y[1] }, D[1]], gauche: [{ x: X[0], y: Y[1] }, { x: X[0], y: Y[0] }, D[0]]
  };
  // le côté de l'entrée est la façade principale ; gauche et droite se lisent face à elle
  const turn = ['bas', 'droite', 'haut', 'gauche'], start = turn.indexOf(G.coteEntree(model.floors[0].walls));
  const names = ['Façade principale', 'Façade latérale droite', 'Façade arrière', 'Façade latérale gauche'];
  await create('CreateElevations', 'elevationsData', names.map((name, i) => {
    const [startCoordinate, endCoordinate, d] = lines[turn[(start + i) % 4]];
    return { name, id: `F${i + 1}`, floorIndex, startCoordinate, endCoordinate, depth: d, details: { showMarkerAtBeginning: false, showMarkerAtEnd: false, showLineAtBeginning: false, showLineAtMiddle: false, showLineAtEnd: false } };
  }));
  return names;
}

/** Calque réservé aux cotes du dossier, et combinaison qui ne montre que la maquette, les cotes et les coupes. */
async function dimensionLayer() {
  const list = async () => (await tapir('GetAttributesByType', { attributeType: 'Layer' })).attributes, name = 'ARC-Cotes';
  if (!(await list()).some(l => l.name === name)) await tapir('CreateLayers', { layerDataArray: [{ name, intersectionGroupNr: 1 }], overwriteExisting: false });
  return (await list()).find(l => l.name === name).index;
}
async function layerCombinations() {
  const used = new Set(), roofs = new Set();
  for (const elementType of ['Wall', 'Column', 'Beam', 'Slab', 'Roof', 'Stair', 'Railing', 'Object', 'Zone', 'Dimension', 'CutPlane', 'Section']) {
    let elements = [];
    try { ({ elements } = await tapir('GetElementsByType', { elementType })); } catch { /* type inconnu de cette version */ }
    if (elements.length) for (const d of (await tapir('GetDetailsOfElements', { elements })).detailsOfElements) if (d.layerIndex) (elementType === 'Roof' ? roofs : used).add(d.layerIndex);
  }
  const sections = (await tapir('GetAllElements')).elements.filter(e => log.elements.includes(e.elementId.guid));
  (await tapir('GetDetailsOfElements', { elements: sections })).detailsOfElements.forEach(d => { if (d.type !== 'Elevation') used.add(d.layerIndex); });
  const { attributes } = await tapir('GetAttributesByType', { attributeType: 'Layer' });
  const { layers } = await tapir('GetLayers', { attributeIds: attributes.map(a => ({ attributeId: a.attributeId })) });
  // sur le plan, les lignes du toit brouillent la lecture ; un groupe d'intersection 0 empêcherait les murs de se raccorder
  const combination = async (name, shown) => {
  const res = await tapir('CreateLayerCombinations', { overwriteExisting: true, layerCombinationDataArray: [{ name, layers: attributes.map((a, i) => ({ attributeId: a.attributeId, isHidden: !shown.has(a.index), isLocked: false, isWireframe: Boolean(layers[i].isWireframe), intersectionGroupNr: layers[i].intersectionGroupNr || 1 })) }] });
    if (res.attributeIds?.[0]?.error) throw new Error(`Combinaison de calques : ${res.attributeIds[0].error.message}`);
    return name;
  };
  return { plan: await combination(`${NOM} - Plan`, new Set([...used].filter(l => !roofs.has(l)))), volume: await combination(`${NOM} - Coupes et façades`, new Set([...used, ...roofs])) };
}

const PHASES = { ESQ: 'Esquisse', APS: 'Avant-projet sommaire', APD: 'Avant-projet définitif', PC: 'Permis de construire', DCE: 'Consultation des entreprises', EXE: 'Exécution' };
const mm = v => v / 1000;
/** Nom et surface de chaque pièce, écrits au centre de la pièce : l'étiquette des zones dépend du modèle Archicad ouvert. */
async function roomNames(model, layerIndex, scale, cuts) {
  const { elements } = await tapir('GetElementsByType', { elementType: 'Zone' });
  if (!elements.length) return;
  const { quantitiesOfElements } = await tapir('GetQuantitiesOfElements', { elements });
  const labels = model.zones.map((z, i) => {
    // entre murs, comme sur un plan d'architecte ; la zone d'Archicad, elle, suit l'axe des murs
    const area = z.polygonOutline ? G.surfaceNette(z.polygonOutline, model.floors.find(f => f.floor === z.floor)?.walls || []) : quantitiesOfElements[i]?.quantities?.netArea;
    const paper = scale / 1000; // 1 mm de papier, en mètres
    // un nom long passe sur deux lignes, coupé à l'espace le plus proche du milieu
    let name = z.name || '';
    if (name.length > 10 && name.includes(' ')) { const cut = [...name.matchAll(/ /g)].map(m => m.index).sort((p, q) => Math.abs(p - name.length / 2) - Math.abs(q - name.length / 2))[0]; name = `${name.slice(0, cut)}\n${name.slice(cut + 1)}`; }
    const rows = name.split('\n');
    const inner = model.floors.find(f => f.floor === z.floor)?.inner || [];
    // le chiffre d'une cote est écrit au-dessus de sa ligne, à gauche pour une cote verticale
    const digits = inner.flatMap(l => l.points.slice(1).map((p, i) => { const m = (p + l.points[i]) / 2, d = 1.5 * paper; return l.u === 'x' ? { x: m, y: l.c + d, l: 7 * paper, h: 3 * paper } : { x: l.c - d, y: m, l: 3 * paper, h: 7 * paper }; }));
    // dans une petite pièce, l'écriture rétrécit jusqu'à tenir sans rien couvrir (1,4 mm au moins)
    let height, spot;
    for (height of [2, 1.7, 1.4]) {
      const width = Math.max(5.5, ...rows.map(r => r.length * 0.98)) * height * paper, tall = (rows.length + 1) * 1.45 * height * paper;
      spot = z.polygonOutline ? G.placeEtiquette(z.polygonOutline, [...inner, { u: 'x', c: cuts.x }, { u: 'y', c: cuts.y }], digits, width, tall) : { ...z.stampPosition, note: 0 };
      if (spot.note < 3) break;
    }
    return { coordinate: { x: spot.x, y: spot.y, z: 0 }, floorIndex: z.floor, layerIndex, ...look?.textes?.pieces, height, justification: 'Center', style: { ...look?.textes?.pieces?.style, anchor: 'MiddleMiddle' }, pen: look?.textes?.pieces?.pen || 1, text: `${name}${area ? `\n${area.toFixed(2).replace('.', ',')} m²` : ''}` };
  });
  for (const floor of new Set(labels.map(l => l.floorIndex))) { await window2D(floor); await create('CreateTexts', 'textsData', labels.filter(l => l.floorIndex === floor)); }
  await window2D(model.floors[0].floor);
}

/** Marches extérieures lues sur le plan : nez de marche et côtés, au trait fin, devant le sol fini. */
async function exteriorSteps(project, layerIndex) {
  const steps = project.steps || [];
  for (const level of new Set(steps.map(s => Number(s.level) || 0))) {
    await window2D(level);
    const lines = steps.filter(s => (Number(s.level) || 0) === level).flatMap(({ from, to, out, count, depth }) => {
      const p = ([x, z], d) => ({ x: x + out[0] * d, y: -(z + out[1] * d) }), end = count * depth;
      return [...Array.from({ length: count }, (_, i) => [p(from, (i + 1) * depth), p(to, (i + 1) * depth)]), [p(from, 0), p(from, end)], [p(to, 0), p(to, end)]];
    });
    await create('CreateLineElements', 'linesData', lines.map(([begCoordinate, endCoordinate]) => ({ begCoordinate, endCoordinate, floorInd: level, layerIndex })));
  }
}

/** Hauteurs cotées à gauche de chaque coupe : sols, dessus des murs, faîtage. */
async function sectionHeights(model, project, layer) {
  const walls = await Promise.all([tapir('GetElementsByType', { elementType: 'Wall' })]).then(([r]) => tapir('GetDetailsOfElements', { elements: r.elements }));
  const zs = walls.detailsOfElements.flatMap(d => [d.details.zCoordinate, d.details.zCoordinate + d.details.height]).concat(model.box.zMax);
  const levels = [...new Set(zs.map(z => Math.round(z * 100) / 100))].sort((a, b) => a - b).filter((z, i, all) => !i || z - all[i - 1] > 0.1);
  const { databases } = await tapir('GetDatabases');
  for (const name of ['Coupe A-A', 'Coupe B-B']) {
    const db = databases.find(d => d.name === name);
    if (!db) continue;
    await tapir('ChangeWindow', { databaseId: db.databaseId });
    const left = (name === 'Coupe A-A' ? model.box.xMin : model.box.yMin), x = left - 0.6;
    await create('CreateAssociativeDimensions', 'dimensionsData', [{ layerIndex: layer, textHeight: 2, ...look?.cotes?.interieures, referencePoint: { x, y: levels[0] }, direction: DIR.y, witnessPoints: levels.map(y => ({ coordinate: { x: left - 0.2, y } })) }]);
  }
}

async function views(model, combinations, scales) {
  const publicMap = await tree('PublicViewMap'), map = await tree('ProjectMap');
  // réglages d'une vue de bâtiment du modèle ouvert, pas ceux d'un plan de situation
  const known = {};
  const settings = async type => {
    const list = publicMap.filter(i => i.type === type && i.source);
    known[type] ||= list.length ? (await tapir('GetViewSettings', { navigatorItemIds: list.map(v => ({ navigatorItemId: { guid: v.id } })) })).viewSettings : [];
    return known[type].find(v => v.drawingScale <= 100) || known[type][0] || {};
  };
  const { dimensionStandards = [] } = await tapir('GetDimensionStandards');
  // au centimètre ; le zéro devant la virgule (0,15) si le projet le propose, sinon l'écriture « 15 »
  const metric = dimensionStandards.filter(d => d.settings.linear.unit === 'Meter' && d.settings.linear.decimals === 2);
  const style = (metric.find(d => d.settings.linear.showZeroWhole) || metric[0])?.name;
  const folder = (await tapir('CreateViewMapFolder', { folderName: `${NOM} - Dossier ${slug}` })).navigatorItemId;
  log.vues.push(folder.guid); note();
  const stories = map.filter(i => i.type === 'StoryItem');
  const wanted = [
    ...model.floors.map(f => ({ name: model.floorNames.get(f.floor), item: stories.find(s => String(s.prefix).replace('.', '').trim() === String(f.floor)), scale: scales.plan, base: 'StoryItem' })),
    ...['Coupe A-A', 'Coupe B-B'].map(name => ({ name, item: map.find(i => i.name === name), scale: scales.coupes, base: 'ElevationItem' })),
    ...model.facades.map(name => ({ name, item: map.find(i => i.name === name), scale: scales.facades, base: 'ElevationItem' }))
  ];
  const lost = wanted.find(w => !w.item);
  if (lost) throw new Error(`Vue introuvable dans Archicad : ${lost.name}`);
  const made = (await tapir('CreateViewsInViewMap', { viewsData: wanted.map(w => ({ navigatorItemId: { guid: w.item.id }, parentNavigatorItemId: folder, name: w.name })) })).navigatorItems;
  made.forEach(m => m.navigatorItemId && log.vues.push(m.navigatorItemId.guid)); note();
  const failed = made.find(m => !m.navigatorItemId);
  if (failed) throw new Error(`Vue refusée : ${failed.error?.message}`);
  for (const [i, w] of wanted.entries()) {
    const { modelViewOptions, penSetName, graphicOverrideCombination } = await settings(w.base);
    const viewSettings = { layerCombination: w.base === 'StoryItem' ? combinations.plan : combinations.volume, drawingScale: w.scale, ...(modelViewOptions && { modelViewOptions }), ...((look?.nom || penSetName) && { penSetName: look?.nom || penSetName }), ...(graphicOverrideCombination && { graphicOverrideCombination }), ...(style && { dimensionStyle: style }) };
    const r = (await tapir('SetViewSettings', { navigatorItemIdsWithViewSettings: [{ navigatorItemId: made[i].navigatorItemId, viewSettings }] })).executionResults[0];
    if (!r.success) throw new Error(`Réglages de la vue ${w.name} : ${r.error?.message}`);
    w.view = made[i].navigatorItemId;
  }
  return new Map(wanted.map(w => [w.name, w.view]));
}

/** Feuille A3 : cadre, cartouche, titres, et une ou plusieurs vues posées dans leur case. */
async function sheet(subset, number, total, title, scale, drawings, infos) {
  const layoutName = `${title}`, zero = { leftMargin: 0, topMargin: 0, rightMargin: 0, bottomMargin: 0 };
  const res = (await tapir('CreateLayout', { layoutsData: [{ masterLayoutName: `${NOM} A3`, layoutName, parentNavigatorItemId: { guid: subset }, position: 'last', paperWidth: A3.w, paperHeight: A3.h, layoutParameters: zero }] })).databases[0];
  if (!res.databaseId) throw new Error(`Feuille refusée : ${res.error?.message}`);
  const item = (await tree('LayoutBook')).filter(i => i.parent === subset && i.name === layoutName).at(-1);
  log.feuilles.push(item.id); note();
  await tapir('ChangeWindow', { databaseId: res.databaseId });
  // Les éléments d'une feuille disparaissent avec elle : inutile de les noter un par un.
  const place = async (cmd, key, data) => { const { elements } = await tapir(cmd, { [key]: data }), bad = elements.find(e => !e.elementId); if (bad) throw new Error(`${cmd} (${title}) : ${bad.error?.message}`); };
  await place('CreateDrawings', 'drawingsData', drawings.map(d => ({ navigatorItemId: d.view, layoutDatabaseId: res.databaseId, name: d.name, position: { x: mm(d.cx) - d.model.x / d.scale, y: mm(d.cy) - d.model.y / d.scale }, clipPolygon: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ x: mm(d.cx + i * d.w / 2), y: mm(d.cy + j * d.h / 2) })) })));
  const { w, h, marge: m, cartouche: k } = A3, rect = (x1, y1, x2, y2) => [[x1, y1, x2, y1], [x2, y1, x2, y2], [x2, y2, x1, y2], [x1, y2, x1, y1]];
  const cols = [m + 78, m + 210, m + 270, m + 340];
  const lines = [...rect(m, m, w - m, h - m), [m, m + k, w - m, m + k], ...cols.map(x => [x, m, x, m + k])];
  await place('CreateLineElements', 'linesData', lines.map(([a, b, c, d]) => ({ begCoordinate: { x: mm(a), y: mm(b) }, endCoordinate: { x: mm(c), y: mm(d) }, ...(fiche?.cartouche ? { linePenIndex: fiche.cartouche.trait } : {}) })));
  const cell = (x, small, big, size = 3.5) => [{ x: x + 3, y: m + k - 3, text: small, height: 1.8 }, { x: x + 3, y: m + k - 9, text: big, height: size }];
  const texts = [
    ...cell(m, 'Conception', infos.cabinet), ...cell(cols[0], 'Projet', infos.projet, 4.5), ...cell(cols[1], 'Phase', infos.phase, 3), ...cell(cols[2], 'Échelle et date', `${scale}\n${infos.date}`, 3), ...cell(cols[3], 'Feuille', `${number} / ${total}`, 5),
    { x: cols[0] + 3, y: m + 7.5, text: title, height: 3 }, { x: m + 3, y: m + 7, text: 'Document d’étude, à vérifier avant exécution', height: 1.6 }
  ];
  await place('CreateTexts', 'textsData', texts.map(t => ({ coordinate: { x: mm(t.x), y: mm(t.y), z: 0 }, text: t.text, height: t.height, pen: 1, justification: 'Left', ...(look?.textes?.titres ? { style: look.textes.titres.style } : {}) })));
}

/** Ouvrir une vue change les calques du projet : on les remet comme on les a trouvés, raccord des murs compris. */
let restoreLayers = async () => {};
async function rememberLayers(cabinet) {
  const { attributes } = await tapir('GetAttributesByType', { attributeType: 'Layer' });
  const { layers } = await tapir('GetLayers', { attributeIds: attributes.map(a => ({ attributeId: a.attributeId })) });
  const ours = new Set(Object.values(cabinet.classes).map(c => c.layer));
  const wanted = layers.filter(l => l.index !== 1).map(({ attributeId, name, isHidden, isLocked, isWireframe, intersectionGroupNr }) => ({ attributeId, isHidden, isLocked, isWireframe, intersectionGroupNr: intersectionGroupNr || (ours.has(name) ? 1 : 0) }));
  return async () => { await window2D(0); const bad = (await tapir('ModifyLayers', { layers: wanted })).executionResults?.find(r => !r.success); if (bad) console.log(`  [ATTENTION] Calques non remis en place : ${bad.error?.message}`); };
}

async function main() {
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('Donnez un projet : node tools/dossier-architecture.cjs villa-serena');
  const cabinet = loadCabinet(value('--cabinet', 'archicam')), project = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', slug, 'project.json'), 'utf8'));
  if (!args.includes('--retirer') && sentState(slug)?.planModifie) throw new Error('Le plan a changé depuis le dernier envoi. Renvoyez la maison vers Archicad, puis relancez le dossier.');
  await tapir('GetProjectInfo');
  await window2D(0);
  restoreLayers = await rememberLayers(cabinet);
  await remove();
  if (args.includes('--retirer')) return;
  fiche = loadStyle(value('--style', cabinet.style));
  if (fiche) { look = await preparer(require('./tapir.cjs')(PORT), fiche); console.log(`  [OK] Style           : ${fiche.cabinet}`); }
  // terrain, charpente et décor des planches fausseraient l'emprise et les cotes
  const planches = (() => { try { return JSON.parse(fs.readFileSync(path.join(BRIDGE, '.presentations.json'), 'utf8')); } catch { return {}; } })(), alive = new Set((await tapir('GetAllElements')).elements.map(e => e.elementId.guid));
  const gene = Object.keys(planches).find(s => planches[s].elements.some(g => alive.has(g)));
  if (gene) throw new Error(`Les planches de présentation sont dans ce fichier. Retirez-les d'abord : node tools/presenter.cjs ${gene} --retirer`);
  const model = await readModel(project), { box, floors } = model, { w, h, marge: m, cartouche: k } = A3;
  const area = { w: w - 2 * m, h: h - 2 * m - k }, midX = w / 2, midY = m + k + area.h / 2;
  const cuts = { x: G.ligneDeCoupe(floors[0].walls, floors[0].rooms, 'x'), y: G.ligneDeCoupe(floors[0].walls, floors[0].rooms, 'y') };
  const size = { x: box.xMax - box.xMin, y: box.yMax - box.yMin, z: box.zMax - box.zMin + 1 };
  // 8 mm entre deux chaînes de cotes ; quatre chaînes et un repère de coupe de chaque côté
  const plan = G.echelle(size.x, size.y, area.w - 100, area.h - 100) , step = 0.008 * plan;
  const long = Math.max(size.x, size.y) + 2.5;
  const scales = { plan, coupes: G.echelle(long, size.z, area.w - 10, area.h / 2 - 12), facades: G.echelle(long, size.z, area.w / 2 - 6, area.h / 2 - 12) };
  const layer = await dimensionLayer();
  model.floorNames = new Map(floors.map(f => [f.floor, floors.length === 1 && f.floor === 0 ? 'Plan du rez-de-chaussée' : `Plan ${f.floor === 0 ? 'du rez-de-chaussée' : `de l’étage ${f.floor}`}`]));
  const cotes = await dimensions(model, layer, step, cuts);
  await roomNames(model, layer, plan, cuts);
  console.log(`  [OK] Plan coté       : ${cotes.total} chaînes de cotes sur ${floors.length} niveau(x)`);
  if (cotes.fixes) console.log(`  [ATTENTION] ${cotes.fixes} chaîne(s) de cotes restent fixes : elles ne suivront pas une retouche des murs.`);
  model.facades = await sectionsAndElevations(model, cuts, step);
  await exteriorSteps(project, layer);
  await sectionHeights(model, project, layer);
  await window2D(0);
  console.log(`  [OK] Coupes, façades : 2 coupes, ${model.facades.length} façades`);
  const view = await views(model, await layerCombinations(), scales);

  let subset = (await tree('LayoutBook')).find(i => i.type === 'SubSetItem' && i.name === `${NOM} - Dossier ${slug}`)?.id;
  if (!subset) {
    const made = (await tapir('CreateLayoutSubset', { subsetsData: [{ name: `${NOM} - Dossier ${slug}` }] })).navigatorItems[0];
    if (!made.navigatorItemId) throw new Error(`Carnet de feuilles : ${made.error?.message}`);
    subset = made.navigatorItemId.guid;
  }
  const infos = { cabinet: cabinet.nom, projet: project.meta?.name || slug, phase: PHASES[String(cabinet.reglages.phase).split('_')[1]] || cabinet.reglages.phase, date: new Date().toLocaleDateString('fr-FR') };
  const center = { x: (box.xMin + box.xMax) / 2, y: (box.yMin + box.yMax) / 2 }, z = (box.zMin + box.zMax) / 2;
  const total = floors.length + 2;
  let n = 0;
  for (const f of floors) {
    const name = model.floorNames.get(f.floor);
    await sheet(subset, ++n, total, name, `1/${plan}`, [{ name, view: view.get(name), scale: plan, model: center, cx: midX, cy: midY + 7, w: area.w - 12, h: area.h - 20 }], infos);
  }
  const row = area.h / 2, y = i => m + k + area.h - row * (i + 0.5) + 7;
  await sheet(subset, ++n, total, 'Coupes A-A et B-B', `1/${scales.coupes}`, ['x', 'y'].map((u, i) => ({ name: `Coupe ${'AB'[i]}-${'AB'[i]}`, view: view.get(`Coupe ${'AB'[i]}-${'AB'[i]}`), scale: scales.coupes, model: { x: center[u], y: z }, cx: midX, cy: y(i), w: area.w - 10, h: row - 18 })), infos);
  // une vue verticale a pour abscisse la position projetée sur sa ligne : le signe dépend du sens de la ligne
  const turn = ['bas', 'droite', 'haut', 'gauche'], start = turn.indexOf(G.coteEntree(floors[0].walls)), abscissa = { bas: center.x, droite: center.y, haut: -center.x, gauche: -center.y }, cell = area.w / 2;
  await sheet(subset, ++n, total, 'Façades', `1/${scales.facades}`, model.facades.map((name, i) => ({ name, view: view.get(name), scale: scales.facades, model: { x: abscissa[turn[(start + i) % 4]], y: z }, cx: m + cell * (i % 2 + 0.5), cy: y(i >> 1), w: cell - 8, h: row - 18 })), infos);
  console.log(`  [OK] Feuilles A3     : ${total} (1/${plan} pour les plans, 1/${scales.coupes} coupes, 1/${scales.facades} façades)`);
  await window2D(0);
  if (args.includes('--sans-pdf')) return;

  const target = path.join(BRIDGE, 'livraison', 'dossiers', slug);
  fs.mkdirSync(target, { recursive: true });
  const { publisherSets } = await tapir('GetPublisherSets');
  for (const { name } of publisherSets) {
    const items = await tree('PublisherSets', { publisherSetName: name });
    const mine = items.filter(i => log.feuilles.includes(i.source));
    if (mine.length !== total) continue;
    const { writtenFiles = [] } = await tapir('PublishPublisherSet', { publisherSetName: name, outputPath: target, selectedNavigatorItemIds: mine.map(i => ({ navigatorItemId: { guid: i.id } })) });
    const pdf = writtenFiles.filter(f => /\.pdf$/i.test(f));
    if (!pdf.length) break;
    if (pdf.length === 1) { const final = path.join(target, `${slug}-dossier-architecture.pdf`); fs.copyFileSync(pdf[0], final); if (path.resolve(pdf[0]) !== final) fs.rmSync(pdf[0]); pdf[0] = final; }
    console.log(`  [OK] PDF             : ${pdf.join(', ')}`);
    return;
  }
  console.log('  [ATTENTION] Feuilles prêtes dans Archicad, mais aucun jeu de publication ne sait en faire un PDF. Publiez-les depuis Archicad.');
}
module.exports = { readModel, dimensions };
if (require.main === module) main().catch(e => { console.error(`[ERREUR] ${e.message}`); process.exitCode = 1; }).finally(() => restoreLayers()).catch(e => console.error(`[ATTENTION] ${e.message}`));
