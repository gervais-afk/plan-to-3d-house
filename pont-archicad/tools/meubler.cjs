#!/usr/bin/env node
/**
 * PLAN MEUBLÉ : pose dans Archicad les meubles, les escaliers et les sols du projet ArchiCam déjà envoyé par le pont,
 * avec les objets livrés avec Archicad 30 et, si on le demande, les couleurs du cabinet.
 *
 *   node tools/meubler.cjs mon-projet [--style "Cabinet X"] [--port 19723] [--retirer]
 *
 * Relancer remplace l'ameublement précédent (liste dans .meubles.json) ; rien d'autre n'est supprimé.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { loadCabinet } = require('./cabinet.cjs'), { loadStyle, preparer, famille } = require('./style.cjs'), { ROOT, sentState } = require('./suivi.cjs');
const LevelHeights = require(path.join(ROOT, 'js', 'levelHeights.js'));
const BRIDGE = path.join(__dirname, '..'), FILE = path.join(BRIDGE, '.meubles.json'), CREATIONS = path.join(BRIDGE, '.creations.json');
const args = process.argv.slice(2), value = (flag, d) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const slug = args.find((a, i) => !a.startsWith('--') && !['--port', '--cabinet', '--style'].includes(args[i - 1]));
const ac = require('./tapir.cjs')(value('--port', '19723')), { tapir, attributes, details } = ac;
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

/** Meuble ArchiCam -> objet d'Archicad 30 et famille de couleur. */
const AU_PLAN = { elev: 0.02 }; // ces deux objets comptent déjà la hauteur du plan de travail
const OBJETS = {
  bed: ['Bed Double 01', 'lit'], bedSingle: ['Bed 01', 'lit'], nightstand: ['Nightstand 01', 'armoire'], wardrobe: ['Wardrobe 01', 'armoire'], shelf: ['Wardrobe 01', 'armoire'], dresser: ['Wardrobe 01', 'armoire'],
  sofa: ['Sofa 01', 'canape'], sofaCorner: ['Sofa L-Shape 01', 'canape'], armchair: ['Armchair 01', 'fauteuil'], coffeeTable: ['Coffee Table 01', 'tableBasse'], tvUnit: ['TV Stand Metal Frame', 'tableBasse'], rug: ['Carpet', 'tapis'],
  diningTable: ['Rectangular Table 01', 'table'], roundTable: ['Round Table 01', 'table'], diningRound: ['Round Table 01', 'table'], chair: ['Dining Chair 01', 'chaise'], desk: ['Desk', 'bureau'], officeChair: ['Office Chair 01', 'chaise'],
  toilet: ['WC', 'sanitaire'], basin: ['Basin', 'sanitaire'], washbasin: ['Basin', 'sanitaire'], vanity: ['Basin', 'sanitaire'], shower: ['Shower Tray', 'sanitaire'], bathtub: ['Bathtub', 'sanitaire'],
  sink: ['Sink General', 'sanitaire', AU_PLAN], cooktop: ['Cooktop Gas', 'sanitaire', AU_PLAN], fridge: ['Refrigerator', 'sanitaire'], kitchenCounter: ['Base Cabinet Block', 'armoire'], kitchenIsland: ['Base Cabinet Block', 'armoire'],
  plantTall: ['Houseplant Model', 'plante'], plant: ['Houseplant Model', 'plante'], car: ['Car 01', 'sanitaire']
};
/** Déjà compris dans l'objet d'Archicad. */
const COMPRIS = /r[ée]servoir|t[êe]te de lit/i;
/** Meubles que leur nom ou leur taille précise : écran mural, fauteuil de bureau. */
const precis = item => (/fauteuil de bureau/i.test(item.name || '') ? OBJETS.officeChair : item.symbol === 'tvUnit' && item.d < 0.3 ? ['Flat Panel TV', 'tableBasse', { elev: 0.9, h: 0.6 }] : null);
const objetDe = item => precis(item) || OBJETS[item.symbol] || OBJETS[item.model] || null;

/** Hauteur de pose : l'éditeur enregistre le milieu du meuble (y), la lecture d'un PDF le dessous (elev). */
const hauteurPose = f => (f.elev !== undefined ? Number(f.elev) || 0 : Number.isFinite(f.y) ? Math.max(0, f.y - (Number(f.h) || 0) / 2) : 0);

/** Emprise d'un meuble dans le repère Archicad : centre, côtés, angle. */
function emprise(item) {
  const turned = item.dims !== 'local' && Math.abs(Math.sin(item.rotY || 0)) > 0.5; // anciens projets : côtés selon les axes du monde
  return { x: item.x, y: -item.z, w: turned ? item.d : item.w, d: turned ? item.w : item.d, angle: item.rotY || 0 };
}

/** Vides centraux essayés pour un escalier tournant, en mètres. */
const VIDES = [0.2, 0.22, 0.25, 0.28, 0.3, 0.35, 0.4];

/** Ligne de foulée d'une cage rectangulaire, dans le repère Archicad : deux volées en U si la cage est assez large, sinon une droite. */
function ligneEscalier(cage, hauteur, vide = 0.05) {
  const well = { ...cage, ...cage.bounds }; // premiers projets nés d'un texte : cage rangée dans « bounds »
  const b = { xMin: well.xMin, xMax: well.xMax, yMin: -well.zMax, yMax: -well.zMin }, w = b.xMax - b.xMin, d = b.yMax - b.yMin;
  const first = well.path?.[0], start = first ? { x: first[0], y: -first[1] } : { x: b.xMin, y: b.yMin };
  const marches = well.steps || Math.max(3, Math.round(hauteur / 0.17));
  const short = Math.min(w, d), long = Math.max(w, d);
  // volées dans la longueur, sauf si les numéros des marches montrent l'autre sens
  const second = well.path?.[1], vertical = second ? Math.abs(second[1] - first[1]) > Math.abs(second[0] - first[0]) : d >= w;
  const across = vertical ? w : d, along = vertical ? d : w;
  const near = (v, a, z) => (Math.abs(v - a) <= Math.abs(v - z) ? [a, z] : [z, a]);
  const [u0, u1] = vertical ? near(start.x, b.xMin, b.xMax) : near(start.y, b.yMin, b.yMax), [v0, v1] = vertical ? near(start.y, b.yMin, b.yMax) : near(start.x, b.xMin, b.xMax);
  const pt = (u, v) => (vertical ? { x: u, y: v } : { x: v, y: u });
  if (across < 1.5 || long / short > 2.6 && across === short) return { largeur: across, marches, points: [pt((u0 + u1) / 2, v0), pt((u0 + u1) / 2, v1)] };
  const largeur = Math.min(1.2, (across - vide) / 2), su = Math.sign(u1 - u0), sv = Math.sign(v1 - v0);
  return { largeur, marches, points: [pt(u0 + su * largeur / 2, v0), pt(u0 + su * largeur / 2, v1 - sv * largeur / 2), pt(u1 - su * largeur / 2, v1 - sv * largeur / 2), pt(u1 - su * largeur / 2, v0)], along };
}

async function retirer() {
  const all = read(FILE, {}), old = all[slug] || [];
  if (!old.length) return;
  const alive = new Set((await tapir('GetAllElements')).elements.map(e => e.elementId.guid)), gone = old.filter(g => alive.has(g));
  if (gone.length) await tapir('DeleteElements', { elements: gone.map(guid => ({ elementId: { guid } })) });
  delete all[slug]; fs.writeFileSync(FILE, JSON.stringify(all, null, 1));
  console.log(`  [OK] Ancien ameublement retiré : ${gone.length} éléments`);
}
const noter = guids => {
  const all = read(FILE, {}); fs.writeFileSync(FILE, JSON.stringify({ ...all, [slug]: [...(all[slug] || []), ...guids] }, null, 1));
  fs.writeFileSync(CREATIONS, JSON.stringify([...new Set([...read(CREATIONS, []), ...guids])], null, 1));
};

async function calque(name) {
  const find = async () => (await attributes('Layer')).find(l => l.name === name)?.index;
  if (await find() === undefined) await tapir('CreateLayers', { layerDataArray: [{ name, intersectionGroupNr: 1 }], overwriteExisting: false });
  return find();
}

async function main() {
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('Donnez un projet : node tools/meubler.cjs mon-projet');
  const cabinet = loadCabinet(value('--cabinet', 'archicam')), style = loadStyle(value('--style', cabinet.style)), project = read(path.join(ROOT, 'projects', slug, 'project.json'), null);
  if (!project) throw new Error(`Projet « ${slug} » introuvable.`);
  if (!sentState(slug)) throw new Error('Envoyez d’abord la maison vers Archicad.');
  await tapir('ChangeWindow', { windowType: '3DModel' }); // sinon un message s'ouvre à chaque étage non affiché
  await retirer();
  if (args.includes('--retirer')) return;
  const look = style ? await preparer(ac, style) : { meubles: {}, sols: [], manques: [] };
  const { stories } = await tapir('GetStories');
  const levelOf = i => Math.max(0, Math.floor(Number(i.level) || 0)), z = l => LevelHeights.floorElevation(project.config, l);
  const floorOf = l => ([...stories].sort((a, b) => b.level - a.level).find(s => s.level <= z(l) + 0.001) || stories[0]).index;
  const refus = [];

  // 1. Meubles : posés, puis recentrés, car chaque objet d'Archicad a son propre point d'accroche.
  const layerIndex = await calque('ARC-Mobilier'), items = (project.furniture || []).filter(f => !COMPRIS.test(f.name || '')), known = items.filter(objetDe);
  const inconnus = [...new Set(items.filter(f => !objetDe(f)).map(f => f.name || f.model || f.label || 'sans nom'))];
  const objectsData = known.map(f => {
    const [libraryPartName, genre, pose = {}] = objetDe(f), e = emprise(f), m = look.meubles[genre];
    return { libraryPartName, layerIndex, floorIndex: floorOf(levelOf(f)), coordinates: { x: e.x, y: e.y, z: z(levelOf(f)) + (pose.elev ?? hauteurPose(f)) }, dimensions: { x: e.w, y: e.d, z: pose.h || Number(f.h) || 0.7 }, angle: e.angle,
      ...(m ? { useObjectPens: true } : {}) };
  });
  const places = [];
  if (objectsData.length) {
    const { elements } = await tapir('CreateObjects', { objectsData });
    elements.forEach((e, i) => (e.elementId ? places.push({ id: e.elementId, f: known[i], genre: objetDe(known[i])[1] }) : refus.push(`${known[i].name} : ${e.error?.message}`)));
    noter(places.map(p => p.id.guid));
    await colorer(places, look.meubles, look.stylo);
    const { boundingBoxes2D } = await tapir('Get2DBoundingBoxes', { elements: places.map(p => ({ elementId: p.id })) });
    const moves = places.flatMap((p, i) => {
      const b = boundingBoxes2D[i]?.boundingBox2D, e = emprise(p.f);
      if (!b) return [];
      const v = { x: e.x - (b.xMin + b.xMax) / 2, y: e.y - (b.yMin + b.yMax) / 2, z: 0 };
      return Math.hypot(v.x, v.y) > 0.005 ? [{ elementId: p.id, moveVector: v }] : [];
    });
    if (moves.length) await tapir('MoveElements', { elementsWithMoveVectors: moves });
  }
  console.log(`  [OK] Meubles         : ${places.length}/${items.length}${inconnus.length ? ` (sans objet Archicad connu : ${inconnus.join(', ')})` : ''}`);

  // 2. Escaliers : une trémie du niveau N reçoit l'escalier qui monte du niveau N-1.
  const wells = (project.stairwells || []).filter(s => levelOf(s) > 0);
  if (wells.length) {
    const stairLayer = await calque('ARC-Escaliers');
    const donnees = (s, vide, tournant) => {
      const from = levelOf(s) - 1, hauteur = z(from + 1) - z(from), l = ligneEscalier(s, hauteur, vide);
      return { layerIndex: stairLayer, floorIndex: floorOf(from), zCoordinate: z(from), totalHeight: hauteur, flightWidth: l.largeur, stepNum: l.marches, riserHeight: hauteur / l.marches, baselinePosition: 'Center', baseLinePoints: l.points,
        // sans ses limites de confort, qui rallongeraient l'escalier hors de sa cage
        rules: Object.fromEntries(['riserHeightMin', 'riserHeightMax', 'treadDepthMin', 'treadDepthMax', 'ruleMin', 'ruleMax', 'landingLengthMin', 'walkingLineOffsetMin'].map(k => [`${k}Applied`, false])),
        ...(l.points.length > 2 ? { baseLineVertices: l.points.map((_p, i) => ({ turnType: !i || i === l.points.length - 1 ? 'None' : tournant ? 'Winder' : 'Landing' })) } : {}) };
    };
    // Marches tournantes lues sur le plan : Archicad les refuse quand le vide central est trop étroit ; on l'élargit peu à peu, et à défaut on pose un palier.
    const elements = [];
    for (const s of wells) {
      const essais = [...(s.stairType === 'returnWinder' ? VIDES.map(v => [v, true]) : []), [undefined, false]];
      let e = null;
      for (const [vide, tournant] of essais) {
        e = (await tapir('CreateStairs', { stairsData: [donnees(s, vide, tournant)] })).elements[0];
        if (!e.elementId) continue;
        if (tournant) console.log(`  [OK] Marches tournantes : vide central de ${Math.round(vide * 100)} cm`);
        else if (essais.length > 1) console.log('  [ATTENTION] Escalier : marches tournantes refusées par Archicad, palier posé à la place');
        break;
      }
      elements.push(e);
    }
    noter(elements.filter(e => e.elementId).map(e => e.elementId.guid));
    elements.forEach(e => e.elementId || refus.push(`escalier : ${e.error?.message}`));
    console.log(`  [OK] Escaliers       : ${elements.filter(e => e.elementId).length}/${wells.length}`);
  }

  // 3. Sols : hachure du cabinet dans les pièces concernées, fond blanc ailleurs.
  if (style) {
    const ours = new Set(read(CREATIONS, []));
    const zones = (await details('Zone')).filter(d => ours.has(d.id.guid)).map(d => ({ d, sol: look.sols.find(s => s.piece === famille(d.name)) || { coverFill: look.solBlanc } }));
    if (zones.length) {
      const { executionResults = [] } = await tapir('SetDetailsOfElements', { elementsWithDetails: zones.map(o => ({ elementId: o.d.id, details: { typeSpecificDetails: { coverFill: o.sol.coverFill } } })) });
      executionResults.forEach((r, i) => r.success || refus.push(`sol ${zones[i].d.name} : ${r.error?.message}`));
      console.log(`  [OK] Sols            : ${executionResults.filter(r => r.success).length} pièce(s)`);
    }
  }
  for (const m of [...look.manques, ...refus]) console.log(`  [ATTENTION] ${m}`);
  if (refus.length) process.exitCode = 2; // terminé, avec des refus
}

/** Couleurs du cabinet : seuls les réglages que l'objet possède sont changés. */
async function colorer(places, meubles, stylo) {
  const mine = places.filter(p => meubles[p.genre]);
  if (!mine.length) return;
  const { gdlParametersOfElements = [] } = await tapir('GetGDLParametersOfElements', { elements: mine.map(p => ({ elementId: p.id })) });
  const elementsWithGDLParameters = mine.map((p, i) => {
    // la couleur dessinée sur le plan d'origine passe avant celle du cabinet ; trait et hachure restent ceux du cabinet
    const m = { ...meubles[p.genre], ...(p.f.planColor && stylo ? { back: stylo(p.f.color) } : {}) }, has = new Set((gdlParametersOfElements[i]?.parameters || []).map(q => q.name));
    const want = { gs_cont_pen: m.pen, gs_fill_pen: m.pen, gs_back_pen: m.back, gs_fill_type: m.fill, fillPenBlanket: m.pen, backPenBlanket: m.back, fillTypeBlanket: m.fill };
    return { elementId: p.id, gdlParameters: Object.entries(want).filter(([k, v]) => has.has(k) && v !== undefined).map(([name, v]) => ({ name, value: v })) };
  }).filter(e => e.gdlParameters.length);
  if (!elementsWithGDLParameters.length) return;
  const { executionResults = [] } = await tapir('SetGDLParametersOfElements', { elementsWithGDLParameters });
  const bad = executionResults.filter(r => !r.success);
  if (bad.length) console.log(`  [ATTENTION] ${bad.length} meuble(s) gardent leurs couleurs d'origine : ${bad[0].error?.message}`);
}
module.exports = { hauteurPose, emprise, ligneEscalier, objetDe };
if (require.main === module) main().catch(e => { console.error(`[ERREUR] ${e.message}`); process.exitCode = 1; });
