#!/usr/bin/env node
/**
 * ARCHICAD -> IA : rend la maquette ouverte dans Archicad lisible par une IA. Ne modifie pas la maquette.
 *
 *   1. export IFC4 par Archicad                       -> ifc/<nom>.ifc
 *   2. classe, article, lot… relus dans Archicad et écrits dans l'IFC (Pset_Custom, lu par Archi Cam AI)
 *   3. liens entre pièces, portes, fenêtres et murs, et quantités mesurées -> ifc/<nom>.liens.json
 *   4. contrôle : doublons, chevauchements, appuis, volumes, pièces isolées -> livraison/controle/<nom>.json
 *   5. graphe de connaissances                        -> livraison/kg/<nom>_kg.json
 *
 *   node tools/archicad-vers-ia.cjs villa-serena [--cabinet archicam] [--port 19723]
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const { loadCabinet } = require('./cabinet.cjs'), { sentState } = require('./suivi.cjs');
const ROOT = path.join(__dirname, '..'), args = process.argv.slice(2);
const value = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const PORT = value('--port', '19723');
// Python avec ifcopenshell : ARCHICAM_PYTHON, sinon celui d'Archi Cam AI rangé à côté de l'atelier, sinon « python »
const VOISIN = path.join(ROOT, '..', '..', 'Archi Cam AI', 'archi-cameroun-ai', '.venv', 'Scripts', 'python.exe');
const PYTHON = process.env.ARCHICAM_PYTHON || (fs.existsSync(VOISIN) ? VOISIN : 'python');

async function tapir(commandName, addOnCommandParameters = {}) {
  const res = await (await fetch(`http://127.0.0.1:${PORT}`, { method: 'POST', body: JSON.stringify({ command: 'API.ExecuteAddOnCommand', parameters: { addOnCommandId: { commandNamespace: 'TapirCommand', commandName }, addOnCommandParameters } }) })).json();
  const out = res.result?.addOnCommandResponse;
  if (!res.succeeded || out?.error) throw new Error(`${commandName} : ${(res.error || out.error).message}`);
  return out;
}
const inside = (poly, x, y) => {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i].y > y) !== (poly[j].y > y) && x < (poly[j].x - poly[i].x) * (y - poly[i].y) / (poly[j].y - poly[i].y) + poly[i].x) on = !on;
  return on;
};
const r2 = v => Math.round(v * 100) / 100;
/** Quantité utile au devis, mesurée par Archicad. Murs, dalles et toits : surface nette d'une face. */
function measure(type, q, unit) {
  if (unit === 'm3') return q.volume;
  if (unit === 'm2') return { Wall: q.referenceSideSurface, Slab: q.topSurface, Roof: q.topSurface, Zone: q.netArea }[type];
  return unit === 'u' ? 1 : undefined;
}

async function main() {
  const name = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  if (!name || !/^[\w-]+$/.test(name)) throw new Error('Donnez un nom simple : node tools/archicad-vers-ia.cjs villa-serena');
  const cabinet = loadCabinet(value('--cabinet', 'archicam')), ifc = path.join(ROOT, 'ifc', `${name}.ifc`);
  if (!fs.existsSync(PYTHON)) throw new Error(`Python avec IfcOpenShell introuvable : ${PYTHON}`);

  const TYPES = /^(Wall|Door|Window|Column|Beam|Slab|Roof|Stair|Railing|Zone|Object|Lamp|Morph|Shell|CurtainWall)$/;
  const all = (await tapir('GetAllElements')).elements.map(e => ({ elementId: e.elementId }));
  if (!all.length) throw new Error('Aucun élément dans Archicad.');
  const details = (await tapir('GetDetailsOfElements', { elements: all })).detailsOfElements;
  const items = all.map((e, i) => ({ elementId: e.elementId, type: details[i].type, floor: details[i].floorIndex, d: details[i].details || {} })).filter(x => TYPES.test(x.type));
  if (!items.length) throw new Error('Aucun élément de bâtiment dans Archicad.');
  const elements = items.map(({ elementId }) => ({ elementId }));

  const ids = (await tapir('GetIFCIdsOfElements', { elements })).elementIFCIds;
  items.forEach((x, i) => { x.id = ids[i]?.ifcId; });

  const NAMES = ['Code_Article', 'Lot', 'Phase', 'Statut', 'Classe_Ontologie', 'Id_ArchiCam'];
  const properties = (await tapir('GetAllProperties', { includeAvailability: false })).properties.filter(p => p.propertyGroupName === '00_IA_BIM' && NAMES.includes(p.propertyName));
  if (properties.length) {
    const rows = (await tapir('GetPropertyValuesOfElements', { elements, properties: properties.map(p => ({ propertyId: p.propertyId })) })).propertyValuesForElements;
    items.forEach((x, i) => {
      x.props = {};
      (rows[i]?.propertyValues || []).forEach((v, k) => { if (v.propertyValue?.value && !/^<.*>$/.test(v.propertyValue.value)) x.props[properties[k].propertyName] = v.propertyValue.value; });
    });
  }
  // La maquette ouverte est-elle bien celle demandée, et le plan est-il resté le même ?
  const origins = new Set(items.map(x => x.props?.Id_ArchiCam?.split('/')[0]).filter(Boolean));
  if (origins.size && !origins.has(name)) throw new Error(`Archicad contient « ${[...origins].join(' », « ')} », pas « ${name} ». Envoyez d'abord ce projet.`);
  if (origins.size > 1) console.log(`  [ATTENTION] Archicad contient plusieurs projets (${[...origins].join(', ')}) : le métré les additionne.`);
  if (origins.size && sentState(name)?.planModifie) console.log('  [ATTENTION] Le plan ArchiCam a changé depuis le dernier envoi : la maquette contrôlée est l\'ancienne version.');

  const measurable = items.filter(x => /^(Wall|Slab|Roof|Column|Beam|Zone)$/.test(x.type));
  if (measurable.length) {
    const q = (await tapir('GetQuantitiesOfElements', { elements: measurable.map(({ elementId }) => ({ elementId })) }));
    const list = q.quantitiesOfElements || Object.values(q).find(Array.isArray) || [];
    measurable.forEach((x, i) => { x.q = list[i]?.quantities; });
  }

  // Liens : de part et d'autre de chaque ouverture et de chaque mur droit, quelle pièce trouve-t-on ?
  const zones = items.filter(x => x.type === 'Zone' && x.d.polygonOutline), walls = new Map(items.filter(x => x.type === 'Wall').map(x => [x.elementId.guid, x]));
  const roomAt = (floor, x, y) => zones.find(z => z.floor === floor && inside(z.d.polygonOutline, x, y));
  const sides = (wall, at) => {
    const { begCoordinate: a, endCoordinate: b, begThickness = 0.2 } = wall.d, L = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
    // le contour d'une pièce peut s'arrêter un peu avant le mur : on cherche jusqu'à 60 cm
    return [1, -1].map(s => [0.1, 0.2, 0.4, 0.6].map(d => (begThickness / 2 + d) * s).reduce((room, gap) => room || roomAt(wall.floor, a.x + ux * at - uy * gap, a.y + uy * at + ux * gap), undefined));
  };
  const links = new Map(), link = (from, rel, to) => { if (from?.id && to?.id) links.set(`${from.id}|${rel}|${to.id}`, { from: from.id, rel, to: to.id }); };
  let exterior = 0;
  const outside = room => !room || room.props?.Classe_Ontologie === 'ac:EspaceExterieur';
  for (const x of items) {
    if (x.type === 'Wall' && !x.d.arcAngle) {
      const L = Math.hypot(x.d.endCoordinate.x - x.d.begCoordinate.x, x.d.endCoordinate.y - x.d.begCoordinate.y);
      for (let at = 0.25; at < L; at += 0.5) for (const room of sides(x, at)) link(x, 'ac:borde', room);
    }
    const owner = /^(Door|Window)$/.test(x.type) && walls.get(x.d.ownerElementId?.guid);
    if (!owner || owner.d.arcAngle) continue;
    const [p, q] = sides(owner, x.d.centerOffset);
    for (const room of [p, q]) link(x, x.type === 'Door' ? 'ac:dessert' : 'ac:eclaire', room);
    if (x.type === 'Door' && p && q && p !== q) { link(p, 'ac:communiqueAvec', q); link(q, 'ac:communiqueAvec', p); }
    if (x.type === 'Door' && outside(p) !== outside(q)) exterior++;
  }

  // Pièces ouvertes l'une sur l'autre : au moins 60 cm de limite commune sans mur
  const side = (a, b, p) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  const walled = (floor, p, q) => [...walls.values()].some(({ floor: f, d: { begCoordinate: a, endCoordinate: b, arcAngle } }) => f === floor && (arcAngle ? Math.min(Math.hypot(a.x - p.x, a.y - p.y), Math.hypot(b.x - p.x, b.y - p.y)) <= Math.hypot(b.x - a.x, b.y - a.y) : side(a, b, p) !== side(a, b, q) && side(p, q, a) !== side(p, q, b)));
  let open = 0;
  for (const z of zones) {
    const outline = z.d.polygonOutline, common = new Map();
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length], L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 0.01) return;
      const nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
      for (let at = 0.05; at < L; at += 0.1) {
        const p = { x: a.x + (b.x - a.x) * at / L, y: a.y + (b.y - a.y) * at / L };
        const out = inside(outline, p.x + nx * 0.02, p.y + ny * 0.02) ? -1 : 1, q = { x: p.x + nx * 0.3 * out, y: p.y + ny * 0.3 * out }, from = { x: p.x - nx * 0.1 * out, y: p.y - ny * 0.1 * out };
        const other = roomAt(z.floor, q.x, q.y);
        if (other && other !== z && !walled(z.floor, from, q)) common.set(other, (common.get(other) || 0) + 0.1);
      }
    });
    for (const [other, length] of common) if (length >= 0.6) { link(z, 'ac:ouvertSur', other); link(other, 'ac:ouvertSur', z); link(z, 'ac:communiqueAvec', other); link(other, 'ac:communiqueAvec', z); open++; }
  }

  const elementsOut = {}, totals = new Map();
  for (const x of items) {
    if (!x.id) continue;
    const c = cabinet.classes[x.props?.Classe_Ontologie], amount = c && x.type !== 'Zone' ? measure(x.type, x.q || {}, c.unit) : x.type === 'Zone' ? x.q?.netArea : undefined;
    elementsOut[x.id] = { pset: x.props || {}, ...(c?.horsMetre ? { trou: true } : {}), ...(x.q?.volume && x.type !== 'Zone' ? { volume: x.q.volume } : {}), ...(amount !== undefined ? { quantite: r2(amount), unite: x.type === 'Zone' ? 'm2' : c.unit } : {}) };
    if (x.type === 'Zone' || !c || c.horsMetre) continue;
    const code = x.props.Code_Article || 'TBD', key = code === 'TBD' ? `(sans article) ${c['@id']}` : code;
    const row = totals.get(`${key}|${c.unit}`) || { article: key, unite: c.unit, quantite: 0, elements: 0 };
    row.quantite += amount || 0; row.elements++; totals.set(`${key}|${c.unit}`, row);
  }
  const metre = [...totals.values()].map(r => ({ ...r, quantite: r2(r.quantite) }));

  fs.mkdirSync(path.dirname(ifc), { recursive: true });
  const translators = (await tapir('GetIFCExportTranslators')).translators.map(t => t.name), wanted = cabinet.reglages.traducteurIfc;
  if (!translators.includes(wanted)) throw new Error(`Traducteur IFC « ${wanted} » absent d'Archicad. Disponibles : ${translators.join(', ')}`);
  await tapir('IFCFileOperation', { method: 'save', ifcFilePath: ifc, translatorName: wanted, elementsToExport: 'EntireProject' });
  const sideFile = ifc.replace(/\.ifc$/, '.liens.json');
  fs.writeFileSync(sideFile, JSON.stringify({ cabinet: cabinet.slug, elements: elementsOut, liens: [...links.values()], metre }, null, 1));

  const described = items.filter(x => x.props?.Classe_Ontologie).length;
  console.log(`\n  Maquette   : ${items.length} éléments, dont ${described} décrits par le pont${described < items.length ? ` ; ${items.length - described} classé(s) par déduction` : ''}`);
  console.log(`  Liens      : ${links.size} (pièces, portes, fenêtres, murs), ${exterior} porte(s) ou passage(s) vers l'extérieur`);
  console.log('  Métré Archicad par article :');
  for (const r of metre) console.log(`    ${r.article.padEnd(38)} ${String(r.quantite).padStart(9)} ${r.unite.padEnd(3)} (${r.elements} élément${r.elements > 1 ? 's' : ''})`);
  for (const [script, file] of [['marquer-ifc.py', ifc], ['controler-ifc.py', ifc], ['ifc-to-kg.py', ifc]]) {
    const run = spawnSync(PYTHON, [path.join(__dirname, script), file], { stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1' } });
    if (run.status !== 0) throw new Error(`${script} a échoué`);
  }
}
main().catch(e => { console.error(`[ERREUR] ${e.message}`); process.exitCode = 1; });
