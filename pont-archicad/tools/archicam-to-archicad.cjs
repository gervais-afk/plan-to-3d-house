#!/usr/bin/env node
/**
 * ArchiCam Studio -> Archicad 30 (pont direct Tapir 3.1.0 — v2)
 *
 * Lit un projet `projects/<slug>/project.json` et construit une maquette BIM
 * NATIVE propre et à l'échelle 1:1 dans l'Archicad 30 ouvert :
 *   1. Murs extérieurs & cloisons avec favoris Archicad
 *   2. Toutes les portes et fenêtres/baies percées (ownerWallId + centerOffset + favoriteName)
 *   3. Poteaux
 *   4. Zones / pièces avec noms & polygones exacts
 *   5. Une dalle par niveau suivant le contour réel, percée aux trémies d'escalier
 *   6. Dalle terrasse plate au-dessus du porche (si présent)
 *   7. Toiture 4 pentes sur le DERNIER niveau, suivant son contour réel, pente tropicale 22°
 *
 * Étages : les altitudes et les contours viennent des modules d'ArchiCam (js/levelHeights.js, js/planGeometry.js).
 * Dans un fichier Archicad encore vide, les étages d'Archicad sont réglés sur ceux du projet ; dans un fichier
 * qui contient déjà une maquette, ils ne sont jamais modifiés.
 *
 * --cabinet <nom> : profil de l'architecte (cabinets/<nom>.json, « archicam » par défaut). Il fixe les réglages, les
 *           calques et le vocabulaire. Chaque élément reçoit sa classe, son article, son lot et son origine dans
 *           le groupe de propriétés 00_IA_BIM, que l'IA et l'export IFC peuvent relire.
 *
 * --clean : supprime uniquement les éléments créés auparavant par ce pont (liste dans .creations.json).
 *           Tout le reste du fichier est conservé : vos éléments, les façades, les coupes.
 *
 * Usage :
 *   node tools/archicam-to-archicad.cjs villa-serena
 *   node tools/archicam-to-archicad.cjs villa-serena --clean
 *   node tools/archicam-to-archicad.cjs villa-serena --angle 22 --overhang 0.65
 *   node tools/archicam-to-archicad.cjs villa-serena --dry-run
 *   node tools/archicam-to-archicad.cjs villa-serena --mur 0.20   (épaisseur de tous les murs, en mètres ; 0.15 par défaut)
 *   node tools/archicam-to-archicad.cjs villa-serena --mur 0      (épaisseurs dessinées dans le projet)
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const { ROOT, noteSent } = require('./suivi.cjs');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const cleanFirst = args.includes('--clean');
const opt = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : fallback;
};
let cabinet;
try {
  const i = args.indexOf('--cabinet');
  cabinet = require('./cabinet.cjs').loadCabinet(i >= 0 ? args[i + 1] : 'archicam');
} catch (e) {
  console.error(`[ERREUR] ${e.message}`);
  process.exit(1);
}
const PORT = opt('--port', 19723);
const ROOF_ANGLE = opt('--angle', cabinet.reglages.penteToitDeg);
const OVERHANG = opt('--overhang', cabinet.reglages.debordToitM);
const WALL = opt('--mur', cabinet.reglages.epaisseurMurM);
const { loadStyle, preparer } = require('./style.cjs');
const { cageEscalier } = require('./dossier-geometrie.cjs');
const styleAt = args.indexOf('--style'), style = loadStyle(styleAt >= 0 ? args[styleAt + 1] : cabinet.style);
let look = null; // réglages du style, une fois préparés dans Archicad
const classOf = role => cabinet.classes[cabinet.roles[role]];
if (!(WALL === 0 || (WALL >= 0.05 && WALL <= 0.6))) {
  console.error('--mur : épaisseur en mètres, entre 0.05 et 0.60 (0 = épaisseurs du projet)');
  process.exit(1);
}

const flagValues = new Set(['--port', '--angle', '--overhang', '--mur', '--cabinet', '--style'].map(f => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : null;
}).filter(Boolean));
const slug = args.find(a => !a.startsWith('--') && !flagValues.has(a)) || 'villa-serena';
const projectFile = path.join(ROOT, 'projects', slug, 'project.json');

if (!fs.existsSync(projectFile)) {
  console.error(`Projet introuvable : ${projectFile}`);
  process.exit(1);
}

const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
const LevelHeights = require(path.join(ROOT, 'js', 'levelHeights.js'));
const PlanGeometry = require(path.join(ROOT, 'js', 'planGeometry.js'));
const levelOf = item => Math.max(0, Math.floor(Number(item?.level) || 0));
const heightForLevel = level => LevelHeights.wallHeight(project.config, level);
const elevationOf = level => LevelHeights.floorElevation(project.config, level);
const levels = LevelHeights.usedLevels(project);
const topLevel = Math.max(...levels);
const levelName = level => (project.levels || []).find(l => Number(l.id) === level)?.name || (level ? `Étage ${level}` : 'Rez-de-chaussée');
const CREATIONS = path.join(__dirname, '..', '.creations.json');

// Conversion de repère ArchiCam (x, z) -> Archicad (x, y)
const toXY = pt => ({ x: +Number(pt[0]).toFixed(4), y: +(-Number(pt[1])).toFixed(4) });
const ptKey = p => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;

function postJson(payload) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
      timeout: 120000 // une grande maison demande plus de temps à Archicad
    }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch { reject(new Error(`Réponse JSON invalide d'Archicad : ${raw.slice(0, 200)}`)); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error(`Timeout Archicad sur le port ${PORT}`)); });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function api(command, parameters = undefined) {
  const res = await postJson(parameters ? { command, parameters } : { command });
  if (!res.succeeded) throw new Error(res.error?.message || `Erreur API ${command}`);
  return res.result;
}

async function tapir(commandName, addOnCommandParameters = undefined) {
  const params = { addOnCommandId: { commandNamespace: 'TapirCommand', commandName } };
  if (addOnCommandParameters !== undefined) params.addOnCommandParameters = addOnCommandParameters;
  const res = await api('API.ExecuteAddOnCommand', params);
  return res.addOnCommandResponse;
}

/** Identifiants des éléments créés par ce pont, seuls éléments que --clean a le droit de supprimer. */
function readCreations() {
  if (!fs.existsSync(CREATIONS)) return [];
  const list = JSON.parse(fs.readFileSync(CREATIONS, 'utf8'));
  if (!Array.isArray(list)) throw new Error(`Liste des créations illisible : ${CREATIONS}`);
  return list;
}
const saveCreations = list => fs.writeFileSync(CREATIONS, JSON.stringify([...new Set(list)], null, 1));

let refusals = 0;
/**
 * Bilan d'une création : Archicad répond une entrée par élément, soit `elementId`, soit `error`.
 * Seuls les éléments réellement créés sont comptés ; chaque refus est affiché avec sa raison.
 */
const tagged = []; // { elementId, classe, source } de chaque élément créé
function report(label, res, expected, detail = '', tags = []) {
  const items = Array.isArray(res?.elements) ? res.elements : [];
  const guids = items.map(e => e?.elementId?.guid).filter(Boolean);
  if (guids.length) saveCreations([...readCreations(), ...guids]); // noté tout de suite, même si la suite échoue
  const created = guids.length;
  items.forEach((e, i) => { if (e?.elementId && tags[i]) tagged.push({ elementId: e.elementId, ...tags[i] }); });
  const failed = expected - created;
  console.log(`  ${failed ? '[ÉCHEC]' : '[OK]'} ${label.padEnd(16)}: ${created} / ${expected}${detail}`);
  if (failed) {
    refusals += failed;
    const reasons = [res?.error, ...items.map(e => e?.error)].filter(Boolean).map(e => e.message || JSON.stringify(e));
    for (const reason of new Set(reasons.length ? reasons : ['aucune raison donnée par Archicad'])) console.log(`          -> ${reason}`);
  }
}

/** Contour d'un niveau en chaînant l'axe de ses murs extérieurs, ou null s'ils ne forment pas une boucle fermée. */
function chainedContour(walls, level) {
  const ext = walls.filter(w => levelOf(w) === level && (w.type === 'ext' || Number(w.thick) >= 0.2));
  if (ext.length < 3) return null;
  const key = p => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
  const segs = ext.map(w => ({ a: w.from, b: w.to, used: false }));
  const poly = [segs[0].a];
  let cur = segs[0].b;
  segs[0].used = true;
  for (let step = 1; step < segs.length; step++) {
    const next = segs.find(s => !s.used && (key(s.a) === key(cur) || key(s.b) === key(cur)));
    if (!next) break;
    next.used = true;
    poly.push(cur);
    cur = key(next.a) === key(cur) ? next.b : next.a;
  }
  return poly.length >= 4 && key(cur) === key(poly[0]) ? poly : null;
}

const OPEN = /terrasse|balcon|v[ée]randa|porche|perron|cour|jardin|all[ée]e|pergola|auvent/i; // comme planGeometry.js
const isOpen = room => OPEN.test(room.name || '');
const roomsAt = level => (project.rooms || []).filter(r => levelOf(r) === level && (r.poly?.length >= 3 || r.bounds));

/** Distance entre le contour dessiné des pièces et le nu extérieur : pièces tracées à l'axe des murs ou à leur nu intérieur. */
function wallMargin(level) {
  const walls = (project.walls || []).filter(w => levelOf(w) === level);
  const thick = Math.max(0.1, ...walls.filter(w => w.type === 'ext').map(w => Number(w.thick) || 0.25));
  const toAxis = ([x, z]) => Math.min(...walls.map(w => {
    const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1], len2 = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((x - w.from[0]) * dx + (z - w.from[1]) * dz) / len2));
    return Math.hypot(x - w.from[0] - t * dx, z - w.from[1] - t * dz);
  }));
  const gaps = walls.length ? roomsAt(level).filter(r => !isOpen(r)).flatMap(r => PlanGeometry.roomPolygon(r).map(toAxis)).sort((a, b) => a - b) : [];
  return gaps.length && gaps[gaps.length >> 1] < thick / 4 ? thick / 2 : thick;
}

/** Bandes de demi-largeur `d` le long des côtés d'un contour. */
function edgeBands(poly, d) {
  return poly.flatMap((a, i) => {
    const b = poly[(i + 1) % poly.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) return [];
    const ux = (b[0] - a[0]) / len * d, uz = (b[1] - a[1]) / len * d;
    return [[[a[0] - ux - uz, a[1] - uz + ux], [b[0] + ux - uz, b[1] + uz + ux], [b[0] + ux + uz, b[1] + uz - ux], [a[0] - ux + uz, a[1] - uz - ux]]];
  });
}
/** Pièce élargie de `d` dans toutes les directions. */
const widened = (room, d) => [PlanGeometry.roomPolygon(room), ...edgeBands(PlanGeometry.roomPolygon(room), d)];

/** Union de pièces élargies ; les fentes de moins de 1 m² entre deux pièces sont comblées. */
const mergeRooms = (groups, cuts = []) => PlanGeometry.region(groups.flatMap(([rooms, d]) => rooms.flatMap(r => widened(r, d))), cuts)
  .map(p => ({ outer: p.outer, holes: p.holes.filter(h => Math.abs(PlanGeometry.signedArea(h)) >= 1) }));

/** Cages d'escalier du niveau (pied et arrivée), traitées comme des pièces fermées. */
const cages = level => (project.stairwells || []).filter(s => [level, level + 1].includes(Number(s.level) || 1))
  .map(s => ({ name: 'Cage d’escalier', level, bounds: cageEscalier(s, (project.walls || []).filter(w => levelOf(w) === level)) }));

/** Emprise fermée d'un niveau, en un ou plusieurs morceaux : { outer, holes }. */
function levelContour(level) {
  const chain = chainedContour(project.walls || [], level);
  if (chain) return [{ outer: chain, holes: [] }];
  const parts = mergeRooms([[[...roomsAt(level).filter(r => !isOpen(r)), ...cages(level)], wallMargin(level)]]);
  if (!parts.length) throw new Error(`Niveau ${level} : ni murs extérieurs fermés, ni pièces fermées. Contour impossible.`);
  return parts;
}

/**
 * Emprise du toit : celle du dernier niveau, renfoncements étroits couverts : ceux qui laisseraient
 * moins d'un mètre libre entre deux rives. Élargie de `d`, puis rétrécie d'autant.
 */
function roofContour() {
  const terraces = coveredTerraces();
  const parts = terraces.length ? mergeRooms([[[...roomsAt(topLevel).filter(r => !isOpen(r)), ...terraces, ...cages(topLevel)], wallMargin(topLevel)]]) : levelContour(topLevel);
  if (!terraces.length && chainedContour(project.walls || [], topLevel)) return parts;
  const d = OVERHANG + 0.5;
  const wide = PlanGeometry.region(parts.flatMap(p => [p.outer, ...edgeBands(p.outer, d)]), parts.flatMap(p => p.holes));
  return PlanGeometry.region(wide.map(p => p.outer), wide.flatMap(p => [...p.holes, ...[p.outer, ...p.holes].flatMap(l => edgeBands(l, d))]));
}

/**
 * Raccorde les angles : une extrémité proche du croisement de deux axes y est amenée, sans quitter son axe.
 * Les ouvertures gardent leur place sur le plan. Un mur déjà raccordé n'est pas modifié.
 */
function joinWalls(walls) {
  return walls.map(w => {
    const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
    if (L < 0.05) return w;
    const ux = (w.to[0] - w.from[0]) / L, uz = (w.to[1] - w.from[1]) / L;
    const move = [0, L].map(end => {
      let best = null;
      for (const h of walls) {
        if (h === w || levelOf(h) !== levelOf(w)) continue;
        const hL = Math.hypot(h.to[0] - h.from[0], h.to[1] - h.from[1]) || 1, vx = (h.to[0] - h.from[0]) / hL, vz = (h.to[1] - h.from[1]) / hL;
        const cross = ux * vz - uz * vx;
        if (Math.abs(cross) < 0.17) continue; // presque parallèles
        const dx = h.from[0] - w.from[0], dz = h.from[1] - w.from[1];
        const along = (dx * vz - dz * vx) / cross, onHost = (dx * uz - dz * ux) / cross;
        const reach = Math.max(Number(w.thick) || 0.15, Number(h.thick) || 0.15) / 2 + 0.03;
        if (onHost < -reach || onHost > hL + reach || Math.abs(along - end) > reach) continue;
        if (best === null || Math.abs(along - end) < Math.abs(best - end)) best = along;
      }
      return best === null || Math.abs(best - end) < 0.002 ? end : best;
    });
    if ((move[0] === 0 && move[1] === L) || move[1] - move[0] < 0.05) return w;
    return {
      ...w,
      from: [w.from[0] + ux * move[0], w.from[1] + uz * move[0]],
      to: [w.from[0] + ux * move[1], w.from[1] + uz * move[1]],
      openings: (w.openings || []).map(o => ({ ...o, at: (Number(o.at) || 0.5) - move[0] }))
    };
  });
}

/** Sol du rez-de-chaussée : pièces fermées, et vérandas ou terrasses dessinées sur le plan. */
const groundParts = level => (roomsAt(level).some(isOpen) ? mergeRooms([[[...roomsAt(level), ...cages(level)], wallMargin(level)]]) : levelContour(level));

/** Terrasse du dernier étage dont tous les angles portent sur un mur ou un poteau : le toit la couvre. */
function coveredTerraces() {
  const walls = (project.walls || []).filter(w => levelOf(w) === topLevel), posts = (project.columns || []).filter(c => levelOf(c) === topLevel);
  const onWall = ([x, z]) => walls.some(w => {
    const dx = w.to[0] - w.from[0], dz = w.to[1] - w.from[1], t = Math.min(1, Math.max(0, ((x - w.from[0]) * dx + (z - w.from[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - w.from[0] - t * dx, z - w.from[1] - t * dz) < 0.2;
  });
  return roomsAt(topLevel).filter(r => isOpen(r) && !/cour|jardin|all[ée]e/i.test(r.name) && PlanGeometry.roomPolygon(r).every(p => onWall(p) || posts.some(c => Math.hypot(c.x - p[0], c.z - p[1]) < 0.8)));
}

/** Plancher d'un étage : pièces du niveau, dessus des pièces fermées du dessous, moins les trémies. */
function floorParts(level) {
  const cuts = PlanGeometry.wellsAt(project.stairwells, level);
  return mergeRooms([[[...roomsAt(level), ...cages(level)], wallMargin(level)], [roomsAt(level - 1).filter(r => !isOpen(r)), wallMargin(level - 1)]], cuts);
}

const toPolygon = ({ outer, holes }) => ({
  polygonCoordinates: outer.map(toXY),
  ...(holes.length ? { holes: holes.map(h => ({ polygonCoordinates: h.map(toXY) })) } : {})
});

/** Décale un polygone orthogonal (CCW ou CW) vers l'extérieur de `offset` mètres. */
function offsetPolygonOutward(poly, offset) {
  if (!offset || poly.length < 3) return poly;
  // Aire signée : >0 = CCW, <0 = CW
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  const sign = area >= 0 ? 1 : -1;
  // Normales sortantes de chaque arête
  const edges = poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    // Pour CCW, normale sortante = (dy, -dx)/len
    const nx = sign * dy / len, ny = sign * (-dx) / len;
    return {
      px: a.x + nx * offset, py: a.y + ny * offset,
      dx, dy
    };
  });
  const out = [];
  for (let i = 0; i < edges.length; i++) {
    const e1 = edges[(i - 1 + edges.length) % edges.length];
    const e2 = edges[i];
    const det = e1.dx * e2.dy - e1.dy * e2.dx;
    if (Math.abs(det) < 1e-6) {
      out.push({ x: +e2.px.toFixed(4), y: +e2.py.toFixed(4) });
    } else {
      const t = ((e2.px - e1.px) * e2.dy - (e2.py - e1.py) * e2.dx) / det;
      out.push({ x: +(e1.px + t * e1.dx).toFixed(4), y: +(e1.py + t * e1.dy).toFixed(4) });
    }
  }
  return out;
}

/** Vrai si la face extérieure du mur (à sa gauche, avec les favoris Archicad) regarderait l'intérieur. */
function isReversed(wall, contour) {
  const dx = wall.to[0] - wall.from[0], dz = wall.to[1] - wall.from[1], len = Math.hypot(dx, dz), d = (Number(wall.thick) || 0.25) + 0.1;
  let votes = 0;
  for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    const x = wall.from[0] + t * dx, z = wall.from[1] + t * dz, nx = dz / len * d, nz = -dx / len * d; // côté gauche
    votes += PlanGeometry.covers(contour, x + nx, z + nz) - PlanGeometry.covers(contour, x - nx, z - nz);
  }
  return votes > 0;
}

/** Calques du cabinet : les manquants sont créés, les existants ne sont pas modifiés. */
const layers = new Map();
const onLayer = classe => (layers.has(classe.layer) ? { layerIndex: layers.get(classe.layer) } : {});
async function prepareLayers(classes) {
  const names = [...new Set(classes.map(c => c.layer).filter(Boolean))];
  const list = async () => (await tapir('GetAttributesByType', { attributeType: 'Layer' })).attributes;
  const known = new Set((await list()).map(l => l.name)), missing = names.filter(n => !known.has(n));
  if (missing.length) await tapir('CreateLayers', { layerDataArray: missing.map(name => ({ name, intersectionGroupNr: 1 })), overwriteExisting: false });
  for (const l of await list()) if (names.includes(l.name)) layers.set(l.name, l.index);
  const absent = names.filter(n => !layers.has(n));
  if (absent.length) throw new Error(`Calques refusés par Archicad : ${absent.join(', ')}`);
  // groupe d'intersection 0 : Archicad ne raccorde pas les murs, chaque angle serait compté deux fois
  const wallLayers = ['mur_exterieur', 'mur_interieur'].map(role => classOf(role).layer);
  const groups = (await tapir('GetLayers', { attributeIds: (await list()).filter(l => wallLayers.includes(l.name)).map(l => ({ attributeId: l.attributeId })) })).layers || [];
  const loose = groups.filter(l => l.intersectionGroupNr === 0 || l.intersectionGroupNr !== groups[0].intersectionGroupNr);
  if (loose.length) console.log(`  [ATTENTION] Calques de murs sans raccord : ${loose.map(l => l.name).join(', ')}. Donnez-leur le même groupe d'intersection (pas 0) dans Archicad.`);
  if (missing.length) console.log(`  [OK] Calques créés   : ${missing.join(', ')}`);
}

/** Groupe 00_IA_BIM du modèle Template_ArchiCam_AI : réutilisé s'il existe, complété sinon. */
const GROUP = '00_IA_BIM';
async function prepareProperties() {
  const read = async () => new Map((await tapir('GetAllProperties', { includeAvailability: false })).properties.filter(p => p.propertyGroupName === GROUP).map(p => [p.propertyName, p.propertyId]));
  let known = await read();
  const choices = values => ({ type: 'singleEnum', possibleEnumValues: values.map(displayValue => ({ enumValue: { displayValue } })) });
  const wanted = {
    Code_Article: { type: 'string' }, Lot: choices(cabinet.lots), Phase: choices(cabinet.phases), Statut: choices(cabinet.statuts), Cout_Unitaire: { type: 'number' },
    Classe_Ontologie: { type: 'string' }, Id_ArchiCam: { type: 'string' }
  };
  const missing = Object.keys(wanted).filter(name => !known.has(name));
  if (missing.length) {
    if (!known.size) await tapir('CreatePropertyGroups', { propertyGroups: [{ propertyGroup: { name: GROUP, description: 'Données lues par ArchiCam et par l’IA' } }] });
    const { classificationSystems } = await tapir('GetAllClassificationSystems');
    const availability = [];
    const walk = items => (items || []).forEach(({ classificationItem: c }) => { availability.push({ classificationItemId: c.classificationItemId }); walk(c.children); });
    for (const { classificationSystemId } of classificationSystems) walk((await api('API.GetAllClassificationsInSystem', { classificationSystemId })).classificationItems);
    const res = await tapir('CreatePropertyDefinitions', { propertyDefinitions: missing.map(name => ({ propertyDefinition: { name, description: '', isEditable: true, availability, group: { name: GROUP }, ...wanted[name] } })) });
    const error = res?.error || (res?.propertyIds || []).find(p => p.error)?.error;
    if (error) throw new Error(`Propriétés ${GROUP} refusées : ${error.message}`);
    known = await read();
    console.log(`  [OK] Propriétés      : ${missing.length} ajoutées au groupe ${GROUP}`);
  }
  return known;
}

/** Écrit le sens de chaque élément : classe, article, lot, phase, statut, et l'objet ArchiCam d'origine. */
async function describeElements(properties) {
  const rows = tagged.flatMap(({ elementId, classe, source }) => Object.entries({
    Code_Article: classe.dqeCode || 'TBD', Lot: classe.lot, Phase: cabinet.reglages.phase, Statut: cabinet.reglages.statut,
    Classe_Ontologie: classe['@id'], Id_ArchiCam: `${slug}/${source}`
  }).filter(([, value]) => value).map(([name, value]) => ({ elementId, propertyId: properties.get(name), propertyValue: { value } })));
  const res = await tapir('SetPropertyValuesOfElements', { elementPropertyValues: rows });
  const results = res?.executionResults || [], failed = rows.map((row, i) => ({ row, r: results[i] })).filter(x => !x.r?.success);
  const bad = new Set(failed.map(x => x.row.elementId.guid));
  refusals += bad.size;
  console.log(`  ${bad.size ? '[ÉCHEC]' : '[OK]'} Éléments décrits: ${tagged.length - bad.size} / ${tagged.length} (classe, article, lot, origine)`);
  for (const m of new Set(failed.map(x => (x.r?.error || res?.error)?.message || 'aucune raison donnée'))) console.log(`          -> ${m}`);
}

/** Parpaing et enduits, si le fichier Archicad ouvert possède ces matières ; sinon celles des favoris. */
let materials = {};
async function loadMaterials() {
  const list = async attributeType => (await tapir('GetAttributesByType', { attributeType }))?.attributes || [];
  const surfaces = await list('Surface'), find = (all, name) => all.find(a => a.name === name)?.attributeId;
  materials = { block: find(await list('BuildingMaterial'), 'Concrete Block - Structural'), outside: find(surfaces, 'Paint - Sand Beige'), inside: find(surfaces, 'Paint - Titanium White') };
}
function finishes(isExt) {
  const surface = attributeId => ({ overridden: true, attributeId });
  const { block, outside, inside } = materials;
  return {
    ...(block ? { buildingMaterialId: block } : {}),
    ...(look?.mur || {}),
    ...(outside && inside ? { referenceMaterial: surface(isExt ? outside : inside), oppositeMaterial: surface(inside), sideMaterial: surface(isExt ? outside : inside) } : {})
  };
}

function buildWallPayloads(walls, contours, place) {
  return walls
    .map((w, index) => ({ ...w, source: `murs/${index}` }))
    .filter(w => Array.isArray(w?.from) && Array.isArray(w?.to) && Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) > 0.05)
    .map(w => {
      const level = levelOf(w);
      const isExt = w.type === 'ext' || Number(w.thick) >= 0.2;
      const reversed = isExt && isReversed(w, contours.get(level));
      return {
        raw: w,
        tag: { classe: classOf(isExt ? 'mur_exterieur' : 'mur_interieur'), source: w.source },
        isExt,
        reversed,
        length: Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]),
        payload: {
          begCoordinate: toXY(reversed ? w.to : w.from),
          endCoordinate: toXY(reversed ? w.from : w.to),
          floorIndex: place(level).floorIndex,
          zCoordinate: place(level).offset, // écart avec l'étage Archicad
          referenceLineLocation: 'Center', // ArchiCam trace l'axe des murs
          structureType: 'Basic', // un mur composite garderait l'épaisseur de ses couches
          thickness: (Number(w.thick) < 0.08 ? Number(w.thick) : WALL) || Number(w.thick) || (isExt ? 0.25 : 0.15),
          ...finishes(isExt),
          height: heightForLevel(level),
          ...onLayer(classOf(isExt ? 'mur_exterieur' : 'mur_interieur')),
          favoriteName: classOf(isExt ? 'mur_exterieur' : 'mur_interieur').archicadFavorite || (isExt ? 'Generic Exterior Wall' : 'Generic Interior Wall')
        }
      };
    });
}

function roomPolygon(room) {
  if (Array.isArray(room.poly) && room.poly.length >= 3) return room.poly.map(toXY);
  if (room.bounds) {
    const { xMin, xMax, zMin, zMax } = room.bounds;
    return [toXY([xMin, zMin]), toXY([xMax, zMin]), toXY([xMax, zMax]), toXY([xMin, zMax])];
  }
  return null;
}

function roomCenter(coords) {
  const n = coords.length;
  return {
    x: +(coords.reduce((s, p) => s + p.x, 0) / n).toFixed(4),
    y: +(coords.reduce((s, p) => s + p.y, 0) / n).toFixed(4)
  };
}

function buildColumnPayloads(columns, place) {
  return (Array.isArray(columns) ? columns : [])
    .filter(c => (Array.isArray(c?.pos) && c.pos.length >= 2) || (Number.isFinite(c?.x) && Number.isFinite(c?.z)))
    .flatMap((c, index) => {
      const x = Array.isArray(c.pos) ? c.pos[0] : c.x;
      const z = Array.isArray(c.pos) ? c.pos[1] : c.z;
      const level = levelOf(c);
      // section lue sur le plan ; un poteau jumelé donne deux montants
      return PlanGeometry.columnParts({ ...c, x: Number(x), z: Number(z) }).map(p => ({
        coordinates: { x: p.x, y: -p.z, z: elevationOf(level) }, floorIndex: place(level).floorIndex, height: heightForLevel(level), width: p.w, depth: p.d, circleBased: false, ...onLayer(classOf('poteau'))
      }));
    });
}

function buildZonePayloads(rooms, place) {
  return (Array.isArray(rooms) ? rooms : [])
    .map(r => {
      const coords = roomPolygon(r);
      if (!coords) return null;
      const level = levelOf(r);
      return {
        level,
        floorIndex: place(level).floorIndex,
        bottomOffset: place(level).offset,
        height: heightForLevel(level),
        ...onLayer(cabinet.classes[cabinet.roomClass(r.name)]),
        floorThickness: 0, // sinon Archicad remonte la pièce de 10 cm
        name: r.name || r.id || 'Pièce',
        numberStr: String(r.id || ''),
        stampPosition: roomCenter(coords),
        geometry: { polygonCoordinates: coords }
      };
    })
    .filter(Boolean);
}

function countOpenings(wallEntries) {
  let doors = 0, windows = 0, passages = 0;
  const unknown = [];
  for (const { raw } of wallEntries) {
    for (const op of (raw.openings || [])) {
      if (op.type === 'door') doors++;
      else if (op.type === 'window' || op.type === 'bay') windows++;
      else if (op.type === 'open') passages++;
      else unknown.push(op.type);
    }
  }
  return { doors, windows, passages, unknown };
}

/** Étage Archicad qui reçoit un niveau du projet : le plus haut dont le sol n'est pas au-dessus. */
function placeOn(stories) {
  return level => {
    const z = elevationOf(level);
    const story = [...stories].sort((a, b) => b.level - a.level).find(s => s.level <= z + 0.001) || stories.reduce((a, b) => a.level < b.level ? a : b);
    const offset = Math.round((z - story.level) * 1000) / 1000;
    return { floorIndex: story.index, offset };
  };
}

/** Règle les étages d'Archicad sur ceux du projet. À n'appeler que sur un fichier sans maquette. */
async function alignStories() {
  const { stories } = await tapir('GetStories');
  let shift = 0;
  const wanted = stories.map(s => ({ index: s.index, dispOnSections: s.dispOnSections, level: s.level, name: s.name }));
  for (let level = 0; level <= topLevel; level++) {
    let story = wanted.find(s => s.index === level);
    if (!story) wanted.push(story = { index: level, dispOnSections: true, level: 0, name: '' });
    if (level === topLevel) shift = elevationOf(level) - story.level;
    story.level = elevationOf(level);
    if (topLevel > 0 && !story.name) story.name = levelName(level);
  }
  for (const s of wanted) if (s.index > topLevel) s.level = Math.round((s.level + shift) * 1000) / 1000;
  const same = wanted.length === stories.length && wanted.every(w => { const s = stories.find(x => x.index === w.index); return Math.abs(s.level - w.level) < 0.001 && s.name === w.name; });
  if (same) return;
  const test = await tapir('SetStories', { stories: wanted, dryRun: true });
  if (!test?.success || test.wouldDeleteStories?.length) throw new Error(`Étages non réglables : ${test?.error?.message || 'un étage existant serait supprimé'}`);
  const res = await tapir('SetStories', { stories: wanted });
  if (!res?.success) throw new Error(`Étages refusés par Archicad : ${res?.error?.message || 'raison inconnue'}`);
  console.log(`  [OK] Étages réglés   : ${levels.map(l => `${levelName(l)} à ${elevationOf(l).toFixed(2)} m`).join(' | ')}`);
}

/**
 * Sens d'ouverture ArchiCam -> réglages d'Archicad. Vers la droite du mur (oSide faux), une porte non retournée a ses
 * gonds au début du mur ; vers la gauche, à la fin. Un mur envoyé à l'envers échange les deux côtés et les deux bouts.
 */
function sensPorte(op, reversed) {
  const right = ((Number(op.side) || 1) >= 0) !== Boolean(reversed), start = (op.hinge !== 'end') !== Boolean(reversed);
  return { oSide: !right, reflected: right !== start };
}

/** Les favoris changent d'un modèle Archicad à l'autre : absent, il est remplacé par les réglages par défaut (et une porte de la bibliothèque). */
let mursRefuses = false;
const PORTES = { 'Internal Door': 'Door', 'Entrance Door': 'Entrance Door' };
const sansFavori = (type, { favoriteName, ...data }) => (type === 'Door' && !data.libraryPartName ? { ...data, libraryPartName: PORTES[favoriteName] || 'Door' } : data);
async function chercherFavoris() {
  const connus = Object.fromEntries(await Promise.all(['Wall', 'Door', 'Window'].map(async t => [t, new Set((await tapir('GetFavoritesByType', { elementType: t }).catch(() => null))?.favorites || [])])));
  return (type, data) => (!data.favoriteName || connus[type].has(data.favoriteName) ? data : sansFavori(type, data));
}

async function main() {
  const t0 = Date.now();
  const projectName = project?.meta?.name || slug;
  const contours = new Map(levels.map(level => [level, levelContour(level)]));
  const roofParts = roofContour();
  const joined = joinWalls(project.walls || []);
  const build = place => ({
    wallEntries: buildWallPayloads(joined, contours, place),
    columnPayloads: buildColumnPayloads(project.columns || [], place),
    zonePayloads: buildZonePayloads(project.rooms || [], place)
  });
  let { wallEntries, columnPayloads, zonePayloads } = build(level => ({ floorIndex: level, offset: 0 }));
  const { doors: totalDoors, windows: totalWindows, passages: totalPassages, unknown: unknownOpenings } = countOpenings(wallEntries);
  const porch = (project.rooms || []).find(r => /porch|porche/i.test(r.id || '') || /porche/i.test(r.name || ''));

  console.log(`\n============================================================`);
  console.log(`  ArchiCam Studio -> Archicad 30 (pont direct Tapir v2)`);
  console.log(`============================================================`);
  console.log(`  Projet     : ${projectName} (${slug})`);
  console.log(`  À créer    : ${wallEntries.length} murs | ${totalDoors} portes | ${totalWindows} fenêtres/baies${totalPassages ? ` | ${totalPassages} passages libres` : ''} | ${columnPayloads.length} poteaux | ${zonePayloads.length} zones`);
  console.log(`  Cabinet    : ${cabinet.nom}${cabinet.articlesVerifies ? '' : ' (mercuriale absente : articles non vérifiés)'}`);
  console.log(`  Murs       : ${WALL ? `${Math.round(WALL * 100)} cm partout (--mur 0 pour les épaisseurs du projet)` : 'épaisseurs du projet'}`);
  console.log(`  Niveaux    : ${levels.map(l => `${levelName(l)} (${elevationOf(l).toFixed(2)} m)`).join(' | ')}`);
  console.log(`  Toiture    : ${roofParts.map(p => `${p.outer.length} sommets`).join(' + ')} à ${(elevationOf(topLevel) + heightForLevel(topLevel)).toFixed(2)} m, ${ROOF_ANGLE}°, débord ${OVERHANG} m`);

  if (dryRun) {
    console.log(`  Mode       : DRY-RUN (aucune modification dans Archicad)`);
    console.log(`============================================================\n`);
    return;
  }

  const product = await api('API.GetProductInfo');
  const tapirInfo = await tapir('GetAddOnVersion');
  const acProject = await tapir('GetProjectInfo');
  console.log(`  Connecté   : Archicad ${product.version} (build ${product.buildNumber}) + Tapir ${tapirInfo.version}`);
  console.log(`  Destination: ${acProject.projectName || 'Untitled'} (${acProject.projectPath || 'non enregistré'})`);
  console.log(`------------------------------------------------------------`);

  // Nettoyage optionnel : uniquement ce que ce pont a créé, jamais le reste du fichier
  let existing = (await tapir('GetAllElements', {}))?.elements || [];
  const known = new Set(readCreations());
  const mine = existing.filter(e => known.has(e.elementId.guid));
  if (cleanFirst) {
    if (mine.length) {
      const res = await tapir('DeleteElements', { elements: mine.map(e => ({ elementId: e.elementId })) });
      const failed = (res?.executionResults || []).find(r => !r.success);
      if (res?.error || res?.success === false || failed) throw new Error(`Nettoyage refusé : ${(res.error || failed?.error)?.message || 'raison inconnue'}`);
      const gone = new Set(mine.map(e => e.elementId.guid));
      saveCreations([...known].filter(g => !gone.has(g)));
    }
    existing = (await tapir('GetAllElements', {}))?.elements || [];
    console.log(`  [OK] Nettoyé         : ${mine.length} éléments du pont supprimés, ${existing.length} autres conservés`);
  } else if (mine.length) {
    console.log(`  ATTENTION            : ${mine.length} éléments déjà créés par le pont dans ce fichier ; ajoutez --clean pour les remplacer`);
  }

  // Le dossier d'architecture mesure l'ancienne maquette : à refaire après chaque envoi
  const dossiers = path.join(__dirname, '..', '.dossiers.json');
  const drawn = new Set(fs.existsSync(dossiers) ? Object.values(JSON.parse(fs.readFileSync(dossiers, 'utf8'))).flatMap(d => d.elements) : []);
  if (existing.some(e => drawn.has(e.elementId.guid))) console.log("  [ATTENTION] Les plans cotés et les feuilles du dossier d'architecture montrent l'ancienne maquette ; refaites le dossier");
  existing = existing.filter(e => !drawn.has(e.elementId.guid));

  // Étages : réglés seulement si le fichier ne contient aucune maquette
  const types = existing.length ? (await tapir('GetDetailsOfElements', { elements: existing.map(e => ({ elementId: e.elementId })) })).detailsOfElements.map(d => d.type) : [];
  if (types.every(t => /^(Elevation|InteriorElevation|Section|CutPlane|Worksheet|Detail|Camera|CamSet)$/.test(t))) await alignStories();
  const place = placeOn((await tapir('GetStories')).stories);
  const shifted = levels.filter(l => place(l).offset !== 0 || levels.some(o => o < l && place(o).floorIndex === place(l).floorIndex));
  if (shifted.length) console.log(`  ATTENTION            : étages d'Archicad conservés (le fichier contient déjà une maquette) ; altitudes justes, mais ${shifted.map(levelName).join(', ')} ne tombe pas sur un étage Archicad`);
  await loadMaterials();
  if (style) {
    look = await preparer(require('./tapir.cjs')(PORT), style);
    console.log(`  [OK] Style           : ${style.cabinet} (stylos, murs, portes et fenêtres)`);
    for (const m of look.manques) console.log(`  [ATTENTION] Style     : ${m}`);
  }
  const properties = await prepareProperties();
  await prepareLayers([...Object.keys(cabinet.roles).map(classOf), ...Object.keys(cabinet.pieces).map(id => cabinet.classes[id])]);
  ({ wallEntries, columnPayloads, zonePayloads } = build(place));

  // En vue de plan, Archicad ouvre un message à chaque création sur un étage non affiché, et attend un clic.
  await tapir('ChangeWindow', { windowType: '3DModel' });

  // 1. Murs (avec favoris Extérieur / Intérieur)
  const favoris = await chercherFavoris();
  const wallsRes = await tapir('CreateWalls', { wallsData: wallEntries.map(w => favoris('Wall', w.payload)) });
  if (!wallsRes?.elements?.some(e => e?.elementId)) mursRefuses = wallEntries.length > 0;
  const createdWalls = wallsRes?.elements || [];
  report('Murs créés', wallsRes, wallEntries.length, '', wallEntries.map(w => w.tag));

  // 2. Portes & Fenêtres percées dans leur mur exact
  const doorsData = [];
  const windowsData = [];
  const doorTags = [];
  const passagesData = [];
  const passageTags = [];
  const windowTags = [];
  for (let i = 0; i < wallEntries.length; i++) {
    const owner = createdWalls[i]?.elementId;
    if (!owner) continue;
    const { raw, isExt, reversed, length } = wallEntries[i];
    for (const [n, op] of (raw.openings || []).entries()) {
      const source = `${raw.source}/ouvertures/${n}`;
      const at = Number(op.at) || 0.5;
      const dist = reversed ? length - at : at; // l'ouverture se mesure depuis le début du mur
      const w = Number(op.w) || (op.type === 'door' ? 0.9 : 1.2);
      const h = Number(op.h) || (op.type === 'door' ? 2.1 : 1.2);
      const sill = Number(op.sill) || 0;
      if (op.type === 'door') {
        doorTags.push({ classe: classOf(isExt ? 'porte_exterieure' : 'porte_interieure'), source });
        doorsData.push({
          ownerWallId: owner,
          centerOffset: dist,
          width: w,
          height: h,
          sillHeight: sill,
          ...sensPorte(op, reversed),
          ...(op.fold ? { libraryPartName: 'Sliding Folding Multipanel Bifold Door' } : Number(op.leaves) === 2 ? { libraryPartName: isExt ? 'Entrance Double Door' : 'Double Door' } : {}),
          ...(look?.porte || {}),
          favoriteName: classOf(isExt ? 'porte_exterieure' : 'porte_interieure').archicadFavorite || (isExt ? 'Entrance Door' : 'Internal Door')
        });
      } else if (op.type === 'open') { // passage libre : un trou dans le mur, sans porte
        passageTags.push({ classe: classOf('passage_libre'), source });
        passagesData.push({ ownerWallId: owner, centerOffset: dist, width: w, height: h, sillHeight: sill, favoriteName: 'Internal Door', libraryPartName: 'Rectangular Door Opening' });
      } else if (op.type === 'window' || op.type === 'bay') {
        windowTags.push({ classe: classOf('fenetre'), source });
        windowsData.push({
          ownerWallId: owner,
          centerOffset: dist,
          width: w,
          height: h,
          sillHeight: sill,
          ...(look?.fenetre || {}),
          favoriteName: op.type === 'bay' || w >= 1.8 ? 'Sliding Window' : 'European Tilt-Turn Window'
        });
      }
    }
  }

  if (doorsData.length) {
    const dRes = await tapir('CreateDoors', { doorsData: doorsData.map(d => favoris('Door', d)) });
    report('Portes percées', dRes, totalDoors, '', doorTags);
  }
  if (passagesData.length) {
    report('Passages libres', await tapir('CreateDoors', { doorsData: passagesData.map(d => favoris('Door', d)) }), totalPassages, '', passageTags);
  }
  if (unknownOpenings.length) {
    refusals += unknownOpenings.length;
    console.log(`  [ÉCHEC] Ouvertures ignorées : ${unknownOpenings.length} de type inconnu (${[...new Set(unknownOpenings)].join(', ')})`);
  }
  if (windowsData.length) {
    const wRes = await tapir('CreateWindows', { windowsData: windowsData.map(d => favoris('Window', d)) });
    report('Fenêtres percées', wRes, totalWindows, '', windowTags);
  }

  // 3. Poteaux
  if (columnPayloads.length) {
    const cRes = await tapir('CreateColumns', { columnsData: columnPayloads });
    report('Poteaux créés', cRes, columnPayloads.length, '', columnPayloads.map((_, i) => ({ classe: classOf('poteau'), source: `poteaux/${i}` })));
  }

  // 4. Dalles : une par niveau (dessus au niveau du sol), percée aux trémies
  const slab = (part, level, thickness) => ({ level: elevationOf(level), floorIndex: place(level).floorIndex, thickness, structureType: 'Basic', referencePlaneLocation: 'Top', ...toPolygon(part) });
  const slabTags = [];
  const slabRole = level => (level ? 'plancher_etage' : 'dalle_sol');
  const slabs = levels.flatMap(level => (level ? floorParts(level) : groundParts(0)).map((p, i) => {
    slabTags.push({ classe: classOf(slabRole(level)), source: `niveaux/${level}/dalles/${i}` });
    return { ...slab(p, level, LevelHeights.slabThickness(project.config)), ...onLayer(classOf(slabRole(level))) };
  }));
  // Dalle terrasse plate du porche (si présent, et sans plancher d'étage au-dessus)
  const porchLevel = levelOf(porch);
  const porchCovered = porch && levels.includes(porchLevel + 1);
  if (porch && !porchCovered) {
    const top = elevationOf(porchLevel) + heightForLevel(porchLevel) + 0.22;
    slabTags.push({ classe: classOf('dalle_porche'), source: `pieces/${porchLevel}/${porch.id}/couverture` });
    slabs.push({ ...onLayer(classOf('dalle_porche')), level: top, floorIndex: place(porchLevel).floorIndex, thickness: 0.22, structureType: 'Basic', referencePlaneLocation: 'Top', polygonCoordinates: offsetPolygonOutward(roomPolygon(porch), 0.20) });
  }
  const sRes = await tapir('CreateSlabs', { slabsData: slabs });
  report('Dalles créées', sRes, slabs.length, ` (${levels.length} niveau${levels.length > 1 ? 'x' : ''}${porch && !porchCovered ? ' + terrasse porche' : ''})`, slabTags);

  // 5. Toiture 4 pentes sur le contour réel du DERNIER niveau, avec pente tropicale douce
  const rRes = await tapir('CreateRoofs', {
    roofsData: roofParts.map(part => ({
      level: elevationOf(topLevel) + heightForLevel(topLevel),
      floorIndex: place(topLevel).floorIndex,
      thickness: 0.18,
      ...onLayer(classOf('toiture')),
      structureType: 'Basic', // sans cela, l'épaisseur est ignorée au profit du composite par défaut
      ...toPolygon(part),
      eavesOverhang: OVERHANG,
      // Toit à plusieurs pentes : l'inclinaison passe par `levels`, en RADIANS (`angle` est réservé au toit à un pan).
      levels: [{ levelHeight: 10, levelAngle: ROOF_ANGLE * Math.PI / 180 }]
    }))
  });
  report('Toiture exacte', rRes, roofParts.length, ` (${ROOF_ANGLE}°, débord ${OVERHANG} m)`, roofParts.map((_, i) => ({ classe: classOf('toiture'), source: `toiture/${i}` })));

  // 6. Zones (pièces)
  if (zonePayloads.length) {
    const elements = [];
    for (let i = 0; i < zonePayloads.length; i += 5) { // par petits groupes, notés aussitôt : une coupure n'en oublie aucun
      const res = await tapir('CreateZones', { zonesData: zonePayloads.slice(i, i + 5).map(({ level, ...zone }) => zone) });
      saveCreations([...readCreations(), ...(res?.elements || []).map(e => e?.elementId?.guid).filter(Boolean)]);
      elements.push(...(res?.elements || [{ error: res?.error || { message: 'réponse vide' } }]));
    }
    report('Zones créées', { elements }, zonePayloads.length, '', zonePayloads.map(z => ({ classe: cabinet.classes[cabinet.roomClass(z.name)], source: `pieces/${z.level}/${z.numberStr}` })));
  }

  // 7. Couche sémantique
  await describeElements(properties);
  noteSent(slug, project, cabinet.slug, (styleAt >= 0 ? args[styleAt + 1] : cabinet.style) || '');

  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`------------------------------------------------------------`);
  console.log(`  Temps total          : ${elapsed} s (vs ~45 à 90 min à la main)`);
  if (mursRefuses) throw new Error('Archicad n’a accepté aucun mur : la maquette est vide. Lisez les raisons ci-dessus.');
  if (refusals) {
    console.log(`  ATTENTION            : ${refusals} élément(s) refusé(s) par Archicad, voir ci-dessus`);
    process.exitCode = 2; // terminé, avec des refus : la suite peut continuer
  }
  console.log(`============================================================\n`);
}

module.exports = { sensPorte, sansFavori };
if (require.main === module) main().catch(err => {
  console.error(`\n[ERREUR] ${err.message}`);
  process.exit(1);
});
