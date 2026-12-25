#!/usr/bin/env node
/**
 * PLANCHES DE PRÉSENTATION : habille la maquette envoyée par le pont comme pour un client, puis compose des planches A3.
 * Charpente, couverture, faux plafond, gouttières, semelles, soubassement, terrain, trottoir ; ombres, matières, décor, niveaux.
 *
 *   node tools/presenter.cjs mon-projet [--style "Cabinet X"] [--port 19723] [--terrain 0.45] [--sans-pdf] [--retirer]
 * `--planches` garde la construction et refait seulement les vues et les feuilles (retouche rapide de la mise en page).
 *
 * Relancer remplace la présentation précédente (liste dans .presentations.json) ; `--retirer` rend aussi au toit sa forme d'envoi.
 * Charpente et fondations sont un DESSIN DE PRINCIPE aux dimensions courantes : l'ingénieur les calcule et les valide.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { loadCabinet } = require('./cabinet.cjs'), { loadStyle, preparer, famille } = require('./style.cjs'), { ROOT, sentState } = require('./suivi.cjs');
const G = require('./presentation-geometrie.cjs'), D = require('./dossier-geometrie.cjs');
const BRIDGE = path.join(__dirname, '..'), FILE = path.join(BRIDGE, '.presentations.json');
const args = process.argv.slice(2), value = (flag, d) => { const i = args.indexOf(flag); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const slug = args.find((a, i) => !a.startsWith('--') && !['--port', '--cabinet', '--style', '--terrain'].includes(args[i - 1]));
const ac = require('./tapir.cjs')(value('--port', '19723')), { tapir, attributes, details } = ac;
const readAll = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };
let log = { elements: [], vues: [], feuilles: [], toits: [] };
const note = () => fs.writeFileSync(FILE, JSON.stringify({ ...readAll(), [slug]: log }, null, 1));
const refus = [];

/** Dimensions courantes d'un dessin de principe, en mètres. */
const PRINCIPE = { fond: 1.2, semelle: [0.5, 0.2], proprete: [0.6, 0.05], massif: [0.8, 0.25], fut: 0.2, herisson: 0.15, couverture: 0.03, panne: [0.06, 0.08], chevron: [0.07, 0.12], entrait: [0.07, 0.15], releve: 0.2, plafond: 0.02, trottoir: [0.9, 0.12], marche: 0.3 };

/** Stylos de la présentation, ajoutés au jeu du cabinet dans une copie : couleurs douces, une seule encre pour les traits. */
const ENCRES = { sol: [231, 40, 42, 46, 0.5], terreTrait: [232, 150, 124, 96, 0.1], terreFond: [233, 232, 222, 206, 0.1], ombre: [234, 98, 106, 126, 0.1], arbreLoin: [235, 214, 224, 206, 0.1], arbre: [236, 172, 194, 160, 0.1], tronc: [237, 138, 114, 92, 0.1], personne: [238, 96, 102, 112, 0.1], texte: [239, 44, 50, 58, 0.18], trait: [240, 78, 82, 90, 0.13], betonFond: [249, 214, 214, 212, 0.1], coupe: [250, 34, 36, 40, 0.35], ciel: [251, 236, 242, 247, 0.1], bois: [252, 226, 192, 146, 0.1], boisTrait: [253, 146, 104, 62, 0.13], blanc: [254, 255, 255, 255, 0], accent: [255, 176, 92, 52, 0.25] };
const pen = nom => ENCRES[nom][0];

async function create(commandName, key, data, quoi) {
  const out = [];
  for (let i = 0; i < data.length; i += 60) {
    const { elements } = await tapir(commandName, { [key]: data.slice(i, i + 60) });
    log.elements.push(...elements.filter(e => e.elementId).map(e => e.elementId.guid)); note(); out.push(...elements);
  }
  const bad = out.filter(e => !e.elementId);
  if (bad.length) refus.push(`${quoi || commandName} : ${bad.length} refus (${bad[0].error?.message?.slice(0, 160)})`);
  return out.map(e => e.elementId);
}

/** Les vues des planches masquent des calques ; Archicad refuse de supprimer ou de modifier ce qui est masqué. On rend visibles les calques du pont, sans toucher aux autres. */
async function montrer() {
  const all = await attributes('Layer'), { layers: etats } = await tapir('GetLayers', { attributeIds: all.map(a => ({ attributeId: a.attributeId })) }), pont = a => /^ARC-/.test(a.name);
  if (!all.some((a, i) => pont(a) && etats[i].isHidden)) return;
  const name = 'ArchiCam - Travail';
  await tapir('CreateLayerCombinations', { overwriteExisting: true, layerCombinationDataArray: [{ name, layers: all.map((a, i) => ({ attributeId: a.attributeId, isHidden: pont(a) ? false : Boolean(etats[i].isHidden), isLocked: Boolean(etats[i].isLocked), isWireframe: Boolean(etats[i].isWireframe), intersectionGroupNr: etats[i].intersectionGroupNr || 1 })) }] });
  await tapir('ActivateLayerCombination', { attributeId: (await attributes('LayerCombination')).find(c => c.name === name).attributeId });
}

async function remove() {
  const old = readAll()[slug];
  if (!old) return;
  await tapir('ChangeWindow', { windowType: 'FloorPlan', storyIndex: 0 });
  for (const list of [old.feuilles, old.vues]) for (const guid of [...list].reverse()) await tapir('DeleteNavigatorItems', { navigatorItemIds: [{ navigatorItemId: { guid } }] }).catch(() => {});
  const alive = new Set((await tapir('GetAllElements')).elements.map(e => e.elementId.guid)), gone = old.elements.filter(g => alive.has(g));
  await tapir('ChangeWindow', { windowType: '3DModel' });
  for (let i = 0; i < gone.length; i += 200) await tapir('DeleteElements', { elements: gone.slice(i, i + 200).map(guid => ({ elementId: { guid } })) });
  const roofs = (old.toits || []).filter(t => alive.has(t.id));
  if (roofs.length) await tapir('ModifyRoofs', { roofsWithDetails: roofs.map(t => ({ elementId: { guid: t.id }, level: t.level, thickness: t.thickness, buildingMaterialId: t.buildingMaterialId })) });
  const all = readAll(); delete all[slug]; fs.writeFileSync(FILE, JSON.stringify(all, null, 1));
  console.log(`  [OK] Ancienne présentation retirée : ${gone.length} éléments`);
}

/** Retire vues, feuilles et dessin 2D, sans toucher à la construction. */
async function retirerDessin() {
  await tapir('ChangeWindow', { windowType: 'FloorPlan', storyIndex: 0 });
  for (const list of [log.feuilles, log.vues]) for (const guid of [...list].reverse()) await tapir('DeleteNavigatorItems', { navigatorItemIds: [{ navigatorItemId: { guid } }] }).catch(() => {});
  const alive = new Set((await tapir('GetAllElements')).elements.map(e => e.elementId.guid)), gone = log.elements.slice(log.construit).filter(g => alive.has(g));
  if (gone.length) await tapir('DeleteElements', { elements: gone.map(guid => ({ elementId: { guid } })) });
  log.elements = log.elements.slice(0, log.construit); log.feuilles = []; log.vues = []; note();
}

async function layers() {
  const names = { fondations: 'ARC-Fondations', charpente: 'ARC-Charpente', terrain: 'ARC-Terrain', decor: 'ARC-Décor', arbres: 'ARC-Décor 3D', dessin: 'ARC-Présentation' }, have = await attributes('Layer');
  const missing = Object.values(names).filter(n => !have.some(l => l.name === n));
  if (missing.length) await tapir('CreateLayers', { layerDataArray: missing.map(name => ({ name, intersectionGroupNr: 1 })), overwriteExisting: false });
  const now = await attributes('Layer');
  return Object.fromEntries(Object.entries(names).map(([k, n]) => [k, now.find(l => l.name === n).index]));
}

/** Matières de la présentation : couleur, hachure de coupe, priorité (le béton coupe l'aggloméré, qui coupe la terre). */
async function matieres(style) {
  const fills = await attributes('Fill'), plain = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), fill = (...n) => n.map(x => fills.find(f => plain(f.name) === plain(x))).find(Boolean) || fills.find(f => /^(background|fond|arriere)/.test(plain(f.name)));
  const teintes = { enduit: [246, 243, 236], soubassement: [142, 136, 128], toiture: [84, 90, 99], bois: [196, 150, 98], beton: [196, 195, 191], herbe: [168, 190, 142], pave: [206, 200, 190], rive: [250, 250, 248], zinc: [120, 126, 134], ...(style?.presentation?.couleurs || {}) };
  const motif = { toiture: fill('Standing Seam', 'Joint debout'), soubassement: fill('Stacked Stone', 'Pierre empilée') };
  const nom = k => `ArchiCam - ${k}`;
  await tapir('CreateSurfaces', { overwriteExisting: true, surfaceDataArray: Object.entries(teintes).map(([k, c]) => ({ name: nom(k), materialType: 'Matte', ambientReflection: 85, diffuseReflection: 75, specularReflection: 5, transparency: 0, shine: 5, transparencyAttenuation: 0, emissionAttenuation: 0, surfaceColor: { red: c[0] / 255, green: c[1] / 255, blue: c[2] / 255 }, specularColor: { red: 1, green: 1, blue: 1 }, emissionColor: { red: 0, green: 0, blue: 0 }, ...(motif[k] ? { fillId: { attributeId: motif[k].attributeId } } : {}) })) });
  const surf = await attributes('Surface'), s = k => surf.find(x => x.name === nom(k));
  const M = {
    terre: [10, fill('Earth', 'Terre végétale', 'Terre'), 'terreTrait', 'terreFond', 'herbe'], herisson: [60, fill('Gravel', 'Gravier'), 'terreTrait', 'blanc', 'pave'], remblai: [40, fill('25 %'), 'terreTrait', 'terreFond', 'herbe'],
    beton: [950, fill('Structural Concrete', 'Béton armé', 'Béton'), 'coupe', 'betonFond', 'beton'], proprete: [900, fill('Lightweight Concrete', 'Béton léger'), 'trait', 'blanc', 'beton'], agglo: [650, fill('Concrete Block', 'Bloc béton', 'Parpaing'), 'coupe', 'betonFond', 'soubassement'],
    bois: [500, fill('Wood', 'Bois'), 'boisTrait', 'bois', 'bois'], tole: [980, fill('Foreground', 'Avant-plan'), 'coupe', 'coupe', 'toiture'], rive: [990, fill('Background', 'Fond'), 'coupe', 'blanc', 'rive'], zinc: [985, fill('Background', 'Fond'), 'coupe', 'blanc', 'zinc'], plafond: [400, fill('Plaster', 'Plâtre'), 'coupe', 'blanc', 'rive'], pave: [300, fill('Background', 'Fond'), 'coupe', 'betonFond', 'pave']
  };
  await tapir('CreateBuildingMaterials', { overwriteExisting: true, buildingMaterialDataArray: Object.entries(M).map(([k, [connPriority, f, fg, bg, sf]]) => ({ name: nom(k), id: `ARC-${k.toUpperCase()}`, connPriority, cutFillIndex: f.index, cutFillPen: pen(fg), cutFillBackgroundPen: pen(bg), cutSurfaceIndex: s(sf).index, showUncutLines: true })) });
  const bm = await attributes('BuildingMaterial');
  return { mat: k => bm.find(b => b.name === nom(k)).attributeId, surface: k => s(k).attributeId, fill };
}

/** Lecture de la maquette posée par le pont. */
async function lire(project) {
  const ours = new Set(readCreations()), mine = async t => (await details(t)).filter(e => ours.has(e.id.guid));
  const walls = await mine('Wall'), slabs = await mine('Slab'), columns = await mine('Column'), roofs = await mine('Roof'), doors = await mine('Door');
  if (!walls.length) throw new Error('Envoyez d’abord la maison vers Archicad avec le pont.');
  const planes = roofs.length ? (await tapir('GetRoofPlanes', { elements: roofs.map(r => ({ elementId: r.id })) })).roofPlanesOfElements.flatMap(o => (o.planes || []).map(p => ({ ...p.details }))) : [];
  const { stories } = await tapir('GetStories');
  return { project, walls, slabs, columns, roofs, doors, planes, stories, floors: [...new Set(walls.map(w => w.floor))].sort((a, b) => a - b) };
}
const readCreations = () => { try { return JSON.parse(fs.readFileSync(path.join(BRIDGE, '.creations.json'), 'utf8')); } catch { return []; } };

/** Tout ce qui se construit : fondations, abords, charpente. */
async function construire(m, { mat, surface }, L, TN) {
  const P = PRINCIPE, bas = m.floors[0], w0 = m.walls.filter(w => w.floor === bas), dalle = m.slabs.filter(s => s.floor === bas), over = attributeId => ({ overridden: true, attributeId });
  const contour = G.ouvert(dalle.map(s => s.polygonOutline).sort((a, b) => Math.abs(G.aire(G.ouvert(b))) - Math.abs(G.aire(G.ouvert(a))))[0]), epDalle = dalle[0].thickness;
  const etage = m.slabs.filter(s => s.floor === m.floors[1])[0], X = contour.map(p => p.x), Y = contour.map(p => p.y);
  const box = { xMin: Math.min(...X), xMax: Math.max(...X), yMin: Math.min(...Y), yMax: Math.max(...Y) }, zSem = -P.fond + P.semelle[1];
  const poutre = (a, b, z, [width, height], k, layerIndex, extra = {}) => ({ begCoordinate: { x: a.x, y: a.y }, endCoordinate: { x: b.x, y: b.y }, zCoordinate: z, floorIndex: extra.floor ?? bas, width, height, anchorPoint: extra.anchor || 'BottomCenter', buildingMaterialId: mat(k), layerIndex, offset: 0, ...(extra.slant !== undefined ? { isSlanted: true, slantAngle: extra.slant } : {}) });
  const slab = (poly, top, thickness, k, layerIndex, extra = {}) => ({ level: top, thickness, floorIndex: extra.floor ?? bas, structureType: 'Basic', referencePlaneLocation: 'Top', buildingMaterialId: mat(k), polygonCoordinates: poly.map(p => ({ x: p.x, y: p.y })), layerIndex, sectionContourPen: pen('coupe'), contourPen: pen('trait'), ...(extra.holes ? { holes: extra.holes } : {}) });

  // 1. Fondations : béton de propreté, semelle filante, soubassement en agglomérés sous chaque mur ; massif sous chaque poteau
  const F = L.fondations, fond = [];
  for (const w of w0) {
    const a = w.begCoordinate, b = w.endCoordinate, l = Math.hypot(b.x - a.x, b.y - a.y) || 1, e = P.semelle[0] / 2 - 0.05, ux = (b.x - a.x) / l * e, uy = (b.y - a.y) / l * e, a2 = { x: a.x - ux, y: a.y - uy }, b2 = { x: b.x + ux, y: b.y + uy };
    fond.push(poutre(a2, b2, -P.fond - P.proprete[1], [P.proprete[0], P.proprete[1]], 'proprete', F), poutre(a2, b2, -P.fond, P.semelle, 'beton', F), poutre(a, b, zSem, [w.begThickness, -epDalle - zSem], 'agglo', F));
  }
  await create('CreateBeams', 'beamsData', fond, 'Semelles');
  const carre = (c, d) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ x: c.x + i * d / 2, y: c.y + j * d / 2 }));
  const posts = m.columns.filter(c => c.floor === bas).map(c => c.origin);
  await create('CreateSlabs', 'slabsData', posts.flatMap(c => [slab(carre(c, P.massif[0] + 0.1), -P.fond, P.proprete[1], 'proprete', F), slab(carre(c, P.massif[0]), -P.fond + P.massif[1], P.massif[1], 'beton', F), slab(carre(c, P.fut), 0, P.fond - P.massif[1], 'beton', F)]), 'Massifs de poteaux');

  // 2. Abords : terrain, hérisson et remblai sous dalle, terrasse, trottoir, marches
  const T = L.terrain, m1 = 70, terrain = [{ x: box.xMin - m1, y: box.yMin - m1 }, { x: box.xMax + m1, y: box.yMin - m1 }, { x: box.xMax + m1, y: box.yMax + m1 }, { x: box.xMin - m1, y: box.yMax + m1 }];
  const lues = (m.project.steps || []).filter(s => !(Number(s.level) || 0));
  const abords = [slab(terrain, -TN, P.fond - TN + 0.7, 'terre', T), slab(contour, -epDalle, P.herisson, 'herisson', T)];
  if (TN - epDalle - P.herisson > 0.02) abords.push(slab(contour, -epDalle - P.herisson, TN - epDalle - P.herisson, 'remblai', T));
  // Vérandas dessinées sur le plan : elles sont déjà dans la dalle. Sinon, la terrasse suit le contour de l'étage qui la couvre.
  const dessinees = lues.length || (m.project.rooms || []).some(r => !(Number(r.level) || 0) && famille(r.name) === 'exterieur');
  const haut = etage && !dessinees ? G.ouvert(etage.polygonOutline) : null, terrasse = haut && G.elargir(haut, 0.02);
  if (terrasse) abords.push(slab(terrasse, -0.02, TN - 0.02, 'pave', T));
  const socle = terrasse || contour;
  abords.push(slab(G.elargir(socle, P.trottoir[0]), -TN + P.trottoir[1], P.trottoir[1], 'pave', T));
  const marches = [];
  // marches lues sur le plan : chaque contremarche partage la hauteur entre le terrain et le sol fini
  for (const s of lues) {
    const pas = TN / (s.count + 1), p = [s.from, s.to].map(([x, z]) => ({ x, y: -z })), o = { x: s.out[0], y: -s.out[1] };
    for (let i = 1; i <= s.count; i++) { const at = (q, t) => ({ x: q.x + o.x * t, y: q.y + o.y * t }), r = s.depth * i; marches.push(slab([p[0], p[1], at(p[1], r), at(p[0], r)], -i * pas, TN - i * pas, 'pave', T)); }
  }
  // à défaut, marches devant chaque porte extérieure du rez-de-chaussée
  if (!lues.length) for (const d of m.doors.filter(d => d.floor === bas)) {
    const w = w0.find(x => x.id.guid === d.ownerElementId.guid); if (!w) continue;
    const a = w.begCoordinate, b = w.endCoordinate, l = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }, c = { x: a.x + u.x * d.centerOffset, y: a.y + u.y * d.centerOffset };
    const n = [{ x: -u.y, y: u.x }, { x: u.y, y: -u.x }].find(v => !G.inside(contour, c.x + v.x * 0.5, c.y + v.y * 0.5) && !G.inside(socle, c.x + v.x * 1.2, c.y + v.y * 1.2));
    if (!n) continue;
    const k = Math.max(1, Math.round((TN - P.trottoir[1]) / 0.16)), pas = (TN - P.trottoir[1]) / k, large = d.width / 2 + 0.35;
    const bord = G.traverse(socle, c, n).map(x => x[1]).filter(x => x > -0.2)[0] || 0.08;
    for (let i = 0; i < k; i++) { const r = bord + (i + 1) * P.marche + 0.3, pt = (s, t) => ({ x: c.x + u.x * s + n.x * t, y: c.y + u.y * s + n.y * t }); marches.push(slab([pt(-large, 0.05), pt(large, 0.05), pt(large, r), pt(-large, r)], -0.02 - i * pas, TN - 0.02 - i * pas, 'pave', T)); }
  }
  await create('CreateSlabs', 'slabsData', [...abords, ...marches], 'Abords');

  // 3. Couverture relevée et amincie ; dessous, pannes, chevrons, entraits, poinçons, rives, gouttières, faux plafond
  const C = L.charpente, top = m.floors.at(-1);
  if (m.roofs.length) {
    // le pont pose le toit sur le dessus des murs du dernier étage : c'est la hauteur de départ, quoi qu'ait laissé un essai interrompu
    const murs = m.walls.filter(w => w.floor === top), zMur = Math.max(...murs.map(w => w.zCoordinate + w.height));
    log.toits = m.roofs.map(r => ({ id: r.id.guid, level: zMur, thickness: r.thickness, buildingMaterialId: r.buildingMaterialId })); note();
    await tapir('ModifyRoofs', { roofsWithDetails: m.roofs.map(r => ({ elementId: r.id, level: zMur + P.releve, thickness: P.couverture, buildingMaterialId: mat('tole'), topMaterial: over(surface('toiture')), sideMaterial: over(surface('toiture')), bottomMaterial: over(surface('bois')) })) });
    const pans = m.planes.map(p => G.pan({ ...p, zCoordinate: zMur + P.releve })), ch = G.charpente(pans);
    const extra = { floor: top, anchor: 'TopCenter' }, bois = ch.pannes.map(p => poutre(p.a, p.b, p.z - 0.005, P.panne, 'bois', C, extra));
    bois.push(...ch.chevrons.map(c => poutre(c.a, c.b, c.za - P.panne[1] - 0.005, P.chevron, 'bois', C, { ...extra, slant: Math.atan2(c.zb - c.za, Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y)) })));
    const cadre = G.ouvert(m.roofs[0].pivotPolygonOutline || m.slabs.at(-1).polygonOutline), fermes = G.fermes(pans, cadre);
    bois.push(...fermes.map(f => poutre(f.a, f.b, zMur, P.entrait, 'bois', C, { floor: top })));
    await create('CreateBeams', 'beamsData', bois, 'Charpente');
    await create('CreateColumns', 'columnsData', fermes.filter(f => f.poincon && f.poincon.z - zMur > 0.5).map(f => ({ coordinates: { x: f.poincon.x, y: f.poincon.y, z: zMur + P.entrait[1] }, floorIndex: top, height: f.poincon.z - zMur - P.entrait[1] - 0.15, width: 0.08, depth: 0.08, circleBased: false, buildingMaterialId: mat('bois'), layerIndex: C })), 'Poinçons');
    await create('CreateBeams', 'beamsData', ch.egouts.flatMap(e => {
      const out = d => [e.a, e.b].map(p => ({ x: p.x + e.dehors.x * d, y: p.y + e.dehors.y * d })), [r1, r2] = out(0.015), [g1, g2] = out(0.09);
      return [poutre(r1, r2, e.z + 0.03, [0.03, 0.24], 'rive', C, extra), poutre(g1, g2, e.z - 0.01, [0.12, 0.1], 'zinc', C, extra)];
    }), 'Rives et gouttières');
    const rooms = (await details('Zone')).filter(z => z.floor === top && famille(z.name) !== 'exterieur');
    await create('CreateSlabs', 'slabsData', rooms.map(z => slab(G.ouvert(z.polygonOutline), zMur - 0.02, P.plafond, 'plafond', C, { floor: top })), 'Faux plafonds');
    console.log(`  [OK] Charpente       : ${ch.pannes.length} pannes, ${ch.chevrons.length} chevrons, ${fermes.length} fermes, rives et gouttières`);
  }
  console.log(`  [OK] Fondations      : semelles sous ${w0.length} murs, ${posts.length} massif(s) ; terrain à ${G.cote(-TN)} m, ${marches.length} marche(s)`);
  // 4. Enduit extérieur
  await tapir('ModifyWalls', { wallsWithDetails: m.walls.map(w => ({ elementId: w.id, referenceMaterial: over(surface('enduit')), oppositeMaterial: over(surface('enduit')), sideMaterial: over(surface('enduit')) })) });
  if (m.columns.length) await tapir('ModifyColumns', { columnsWithDetails: m.columns.map(c => ({ elementId: c.id, segments: [{ segmentIndex: 0, extrusionSurfaceMaterial: over(surface('enduit')) }] })) }).then(r => { const b = r.executionResults?.find(x => !x.success); if (b) refus.push(`Poteaux enduits : ${b.error?.message}`); }).catch(e => refus.push(`Poteaux enduits : ${e.message}`));
  await tapir('ModifySlabs', { slabsWithDetails: m.slabs.map(s => ({ elementId: s.id, sideMaterial: over(surface(s.floor === bas ? 'pave' : 'rive')), bottomMaterial: over(surface('enduit')) })) });
  // 5. Échelle humaine : personnages et voiture devant la façade d'entrée
  const [front] = await decor(m, box, contour, TN, L);
  // 6. Garde-corps au bord des planchers ouverts : main courante, lisse et barreaux tous les 11 cm
  for (const f of m.floors.slice(1)) {
    const murs = m.walls.filter(w => w.floor === f).map(w => ({ a: w.begCoordinate, b: w.endCoordinate, ep: w.begThickness })), z = m.stories.find(s => s.index === f).level;
    const cages = (m.project.stairwells || []).map(s => ({ ...s, ...s.bounds })).map(s => ({ xMin: s.xMin, xMax: s.xMax, yMin: -s.zMax, yMax: -s.zMin }));
    const bords = m.slabs.filter(s => s.floor === f).flatMap(s => G.bordsLibres(G.ouvert(s.polygonOutline), murs, cages));
    if (!bords.length) continue;
    await create('CreateBeams', 'beamsData', bords.flatMap(b => [poutre(b.a, b.b, z + 0.98, [0.06, 0.04], 'tole', L.terrain, { floor: f }), poutre(b.a, b.b, z + 0.08, [0.04, 0.03], 'tole', L.terrain, { floor: f })]), 'Garde-corps');
    await create('CreateColumns', 'columnsData', bords.flatMap(b => { const l = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y), n = Math.ceil(l / 0.11); return Array.from({ length: n + 1 }, (_, i) => ({ coordinates: { x: b.a.x + (b.b.x - b.a.x) * i / n, y: b.a.y + (b.b.y - b.a.y) * i / n, z: z + 0.08 }, floorIndex: f, height: 0.9, width: 0.016, depth: 0.016, circleBased: false, buildingMaterialId: mat('tole'), layerIndex: L.terrain })); }), 'Barreaux');
  }
  return { box, socle, contour, front, devant: m.devant, faitage: m.planes.length ? Math.max(...m.planes.map(p => G.pan({ ...p, zCoordinate: Math.max(...m.walls.map(w => w.zCoordinate + w.height)) + P.releve })).map(p => p.z0 + p.vMax * p.pente)) + P.couverture : null };
}

/** Côté de l'entrée, lu sur les portes extérieures. */
function entree(m, contour) {
  const bas = m.floors[0], walls = m.walls.filter(w => w.floor === bas).map(w => {
    const a = w.begCoordinate, b = w.endCoordinate, l = Math.hypot(b.x - a.x, b.y - a.y) || 1, x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, nx = -(b.y - a.y) / l * 0.3, ny = (b.x - a.x) / l * 0.3;
    return { id: w.id, a, b, ep: w.begThickness, ext: G.inside(contour, x + nx, y + ny) !== G.inside(contour, x - nx, y - ny), baies: m.doors.filter(d => d.ownerElementId.guid === w.id.guid).map(d => ({ id: d.id, centre: d.centerOffset, largeur: d.width, porte: true })) };
  });
  return D.coteEntree(walls);
}
async function decor(m, box, contour, TN, { decor: layerIndex, arbres }) {
  const cote = entree(m, contour), devant = { bas: { o: { x: box.xMin, y: box.yMin }, u: { x: 1, y: 0 }, n: { x: 0, y: -1 }, a: 0, l: box.xMax - box.xMin }, haut: { o: { x: box.xMax, y: box.yMax }, u: { x: -1, y: 0 }, n: { x: 0, y: 1 }, a: Math.PI, l: box.xMax - box.xMin }, droite: { o: { x: box.xMax, y: box.yMin }, u: { x: 0, y: 1 }, n: { x: 1, y: 0 }, a: Math.PI / 2, l: box.yMax - box.yMin }, gauche: { o: { x: box.xMin, y: box.yMax }, u: { x: 0, y: -1 }, n: { x: -1, y: 0 }, a: -Math.PI / 2, l: box.yMax - box.yMin } }[cote];
  const at = (s, d) => ({ x: devant.o.x + devant.u.x * s + devant.n.x * d, y: devant.o.y + devant.u.y * s + devant.n.y * d, z: -TN });
  const objets = [['Silhouette People Moving', devant.l * 0.94, 2.6], ['Silhouette People Interacting', devant.l + 1.9, 2.8], ['Luxury Car', -3.2, 2.2]];
  await create('CreateObjects', 'objectsData', objets.map(([libraryPartName, s, d]) => ({ libraryPartName, floorIndex: m.floors[0], coordinates: at(s, d), angle: devant.a, layerIndex })), 'Décor');
  const sets = log.elements.slice(-3).map(guid => ({ elementId: { guid } })), { boundingBoxes3D } = await tapir('Get3DBoundingBoxes', { elements: sets });
  // chaque objet a son propre point d'accroche : on le recentre sur la place voulue
  const moves = boundingBoxes3D.flatMap((r, i) => { const b = r.boundingBox3D, w = at(objets[i][1], objets[i][2]); return b ? [{ elementId: sets[i].elementId, moveVector: { x: w.x - (b.xMin + b.xMax) / 2, y: w.y - (b.yMin + b.yMax) / 2, z: 0 } }] : []; });
  if (moves.length) await tapir('MoveElements', { elementsWithMoveVectors: moves });
  // arbres en volume, pour l'image réaliste seulement (les façades ont leurs arbres dessinés)
  const l = devant.l, bois = [['Tree Model Detailed', -7, -5, 8.5], ['Tree Model Detailed', l + 8, -11, 10], ['Palm Tree Model', l + 4.5, -4, 7.5], ['Tree Model Detailed', -13, -16, 11], ['Palm Tree Model', -5, -13, 9], ['Tree Model Detailed', l + 17, -20, 12], ['Tree Model Detailed', l * 0.4, -26, 12]];
  await create('CreateObjects', 'objectsData', bois.map(([libraryPartName, s, d, z], i) => ({ libraryPartName, floorIndex: m.floors[0], coordinates: at(s, d), angle: i * 1.3, dimensions: { x: z * 0.75, y: z * 0.75, z }, layerIndex: arbres })), 'Arbres');
  m.devant = { o: devant.o, u: devant.u, n: devant.n, l, tour: devant.a };
  return [cote];
}

async function main() {
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('Donnez un projet : node tools/presenter.cjs mon-projet');
  const cabinet = loadCabinet(value('--cabinet', 'archicam')), style = loadStyle(value('--style', cabinet.style)), project = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', slug, 'project.json'), 'utf8')), TN = Number(value('--terrain', 0.45));
  await montrer();
  const seules = args.includes('--planches') && readAll()[slug]?.lieu;
  if (seules) { log = readAll()[slug]; await retirerDessin(); } else await remove();
  if (args.includes('--retirer')) return;
  if (!sentState(slug)) throw new Error('Envoyez d’abord la maison vers Archicad.');
  await tapir('ChangeWindow', { windowType: '3DModel' });
  // une seule encre : les stylos vifs du dessin technique deviennent gris foncé, les gris et les teintes pâles restent
  const encre = ([i, r, g, b, w]) => (Math.max(r, g, b) - Math.min(r, g, b) > 40 && Math.min(r, g, b) < 190 ? [i, 70, 74, 82, w] : [i, r, g, b, w]);
  const stylos = (style?.stylos || []).filter(([i]) => !Object.values(ENCRES).some(e => e[0] === i)).map(encre).concat(Object.values(ENCRES));
  const jeu = `ArchiCam - ${style?.cabinet || cabinet.nom} - Présentation`;
  await tapir('CreatePenTables', { penTableDataArray: [{ name: jeu, isActiveForModel: true, isActiveForLayout: true, pens: stylos.map(([index, r, g, b, width]) => ({ index, color: { red: r / 255, green: g / 255, blue: b / 255 }, width })) }], overwriteExisting: true });
  const L = await layers(), M = await matieres(style), m = await lire(project);
  m.surTrait = PRINCIPE.releve + PRINCIPE.couverture;
  const lieu = seules ? log.lieu : await construire(m, M, L, TN);
  log.lieu = lieu; log.construit = log.construit && seules ? log.construit : log.elements.length; note();
  await require('./presentation-planches.cjs')({ ac, m, M, L, TN, lieu, pen, jeu, cabinet, style, project, slug, log, note, create, args, BRIDGE }).catch(e => { if (e.code !== 'MODULE_NOT_FOUND') throw e; });
  await montrer();
  for (const r of refus) console.log(`  [ATTENTION] ${r}`);
  if (refus.length) process.exitCode = 2; // terminé, avec des refus
}
main().catch(e => { for (const r of refus) console.log(`  [ATTENTION] ${r}`); console.error(`[ERREUR] ${e.message}`); process.exitCode = 1; });
