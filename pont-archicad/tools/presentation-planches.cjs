/** Façade et coupe de présentation : ombres, matières, décor, niveaux, puis planches A3. Appelé par presenter.cjs. */
'use strict';
const G = require('./presentation-geometrie.cjs');
module.exports = async ctx => {
  const { ac: { tapir, attributes, details }, m, M, L, TN, lieu, pen, slug, log, create, project } = ctx;
  const { box, socle } = lieu, bas = m.floors[0];
  const cote = lieu.front, av = 5, large = 11, cx = (box.xMin + box.xMax) / 2, cy = (box.yMin + box.yMax) / 2;
  const face = { bas: { s: { x: cx - large, y: box.yMin - av }, e: { x: cx + large, y: box.yMin - av }, a: p => p.x, c: cx }, haut: { s: { x: cx + large, y: box.yMax + av }, e: { x: cx - large, y: box.yMax + av }, a: p => -p.x, c: -cx }, droite: { s: { x: box.xMax + av, y: cy - large }, e: { x: box.xMax + av, y: cy + large }, a: p => p.y, c: cy }, gauche: { s: { x: box.xMin - av, y: cy + large }, e: { x: box.xMin - av, y: cy - large }, a: p => -p.y, c: -cy } }[cote];
  const cut = G.coupeEscalier(project.stairwells?.find(s => (Number(s.level) || 1) === bas + 1), box) || { u: 'x', c: cy, versBas: false };
  const [lo, hi] = cut.u === 'y' ? [cy - large, cy + large] : [cx - large, cx + large], pt = t => (cut.u === 'y' ? { x: cut.c, y: t } : { x: t, y: cut.c });
  // une coupe regarde à gauche de son tracé
  const droit = cut.u === 'y' ? cut.versBas : !cut.versBas, k = droit ? 1 : -1;
  const plein = M.fill('50 %');
  const rendu = { effectVectorHatch: true, effectVectorShadow: true, effectSunFrom3D: false, sunAzimuth: 315, sunAltitude: 45, shadowFillId: plein.attributeId, shadowFillPenIndex: pen('ombre'), shadowFillBackgroundPenIndex: 0, useOneModelPen: true, modelPenIndex: pen('trait'), modelUncutSurfaceFillType: 'MaterialColorNonShaded', useUncutSurfaceFill: true, transparent: false, storyHandleAppearance: 'None', showMarkerAtBeginning: false, showMarkerAtEnd: false, verticalRange: 'Limited', relativeToStory: false, verticalRangeMin: -TN - 1.1, verticalRangeMax: 14 };
  const noms = { facade: 'Présentation - Façade', coupe: 'Présentation - Coupe' };
  await tapir('ChangeWindow', { windowType: 'FloorPlan', storyIndex: bas });
  await create('CreateElevations', 'elevationsData', [{ name: noms.facade, id: 'PF', floorIndex: bas, startCoordinate: face.s, endCoordinate: face.e, depth: 24 }], 'Façade');
  await create('CreateSections', 'sectionsData', [{ name: noms.coupe, id: 'PC', floorIndex: bas, startCoordinate: pt(droit ? lo : hi), endCoordinate: pt(droit ? hi : lo), depth: 14 }], 'Coupe');
  const [idCoupe, idFacade] = log.elements.slice(-2).reverse().map(guid => ({ guid }));
  const { executionResults: regles } = await tapir('SetSectionsAndElevationsDetails', { elementsWithDetails: [{ elementId: idFacade, details: { ...rendu, verticalRangeMin: -TN - 0.35 } }, { elementId: idCoupe, details: { ...rendu, effectVectorShadow: false } }] });
  regles.forEach(r => { if (!r.success) console.log(`  [ATTENTION] Réglages de vue : ${r.error?.message}`); });
  const all = await attributes('Layer'), { layers } = await tapir('GetLayers', { attributeIds: all.map(a => ({ attributeId: a.attributeId })) }), cotes = new Set([...all.filter(l => l.name === 'ARC-Cotes').map(l => l.index), ...(await details('Zone')).map(z => z.layer)]);
  const calques = async (nom, caches) => { await tapir('CreateLayerCombinations', { overwriteExisting: true, layerCombinationDataArray: [{ name: nom, layers: all.map((a, i) => ({ attributeId: a.attributeId, isHidden: caches.has(a.index), isLocked: false, isWireframe: false, intersectionGroupNr: layers[i].intersectionGroupNr || 1 })) }] }); return nom; };
  const combos = { facade: await calques('ArchiCam - Présentation façade', new Set([...cotes, L.arbres])), coupe: await calques('ArchiCam - Présentation coupe', new Set([...cotes, L.decor, L.arbres])), image: await calques('ArchiCam - Présentation 3D', new Set([...cotes, L.dessin])) };
  const image = await require('./presentation-image.cjs')({ ...ctx, combo: combos.image });
  const { databases } = await tapir('GetDatabases'), db = n => databases.find(d => d.name === n)?.databaseId;

  // --- Dessin 2D par-dessus la maquette : x le long de la vue, y l'altitude ---
  const E = 50, mm = v => v * E / 1000, police = ctx.style?.presentation?.police || 'Arial', calque = { layerIndex: L.dessin }, fond = M.fill('Background', 'Fond').attributeId, uni = M.fill('Foreground', 'Avant-plan').attributeId;
  const ouvrir = async n => { await tapir('ChangeWindow', { databaseId: db(n) }); };
  const texte = (x, y, text, height = 2, more = {}) => ({ coordinate: { x, y, z: 0 }, text, height, pen: pen(more.encre || 'texte'), justification: more.justification || 'Left', style: { fontName: police, bold: Boolean(more.gras), italic: Boolean(more.italique), anchor: more.anchor || 'LeftBottom', ...(more.fond ? { usedFill: true, fillPenIndex: pen('blanc') } : {}) }, ...calque });
  const ligne = (x1, y1, x2, y2, encre = 'trait') => ({ begCoordinate: { x: x1, y: y1 }, endCoordinate: { x: x2, y: y2 }, linePenIndex: pen(encre), ...calque });
  const aplat = (coordinates, encre, bord = encre, drawIndex) => ({ coordinates, fillId: uni, fillPenIndex: pen(encre), fillBackgroundPenIndex: pen(encre), contourPenIndex: pen(bord), fillCategory: 'Drafting', showArea: false, ...(drawIndex ? { drawIndex } : {}), ...calque });
  const niveaux = [[-TN, 'Terrain naturel'], ...m.floors.map((f, i) => [m.stories.find(s => s.index === f).level, i ? `Étage ${i > 1 || m.floors.length > 2 ? i : ''}`.trim() : 'Rez-de-chaussée']), [Math.max(...m.walls.map(w => w.zCoordinate + w.height)), 'Dessus des murs'], ...(lieu.faitage ? [[lieu.faitage, 'Faîtage']] : [])];
  /** Niveaux à droite : trait fin, triangle plein, altitude et nom. */
  const altimetrie = (x, bord) => {
    const L2 = [], H = [], T = []; let last = -Infinity;
    for (const [z, nom] of niveaux) {
      L2.push(ligne(bord, z, x + mm(24), z)); H.push(aplat([{ x: x, y: z }, { x: x - mm(1.3), y: z + mm(2.2) }, { x: x + mm(1.3), y: z + mm(2.2) }], 'texte'));
      T.push(texte(x + mm(3), z + mm(0.8), `${G.cote(z)}`, 2.6, { gras: true }), texte(x + mm(3), z - mm(2.6), nom, 1.7, { encre: 'personne' })); last = z;
    }
    return { L2, H, T };
  };
  /** Légendes reliées au dessin par un trait et un point. */
  const legendes = (list, x) => ({ T: list.map(l => texte(x, l.y + mm(0.7), l.t, 2, { fond: l.y < -TN })), L2: list.flatMap(l => [ligne(x, l.y, x + mm(l.w || 34), l.y, 'texte'), ligne(x + mm(l.w || 34), l.y, l.px, l.py, 'texte')]), H: list.map(l => aplat(Array.from({ length: 12 }, (_, i) => ({ x: l.px + mm(0.6) * Math.cos(i * Math.PI / 6), y: l.py + mm(0.6) * Math.sin(i * Math.PI / 6) })), 'accent')) });
  const poser = async ({ T = [], L2 = [], H = [] }, quoi) => { if (H.length) await create('CreateHatches', 'hatchesData', H, `${quoi} : aplats`); if (L2.length) await create('CreateLineElements', 'linesData', L2, `${quoi} : traits`); if (T.length) await create('CreateTexts', 'textsData', T, `${quoi} : textes`); };

  // Façade
  const demi = (cote === 'bas' || cote === 'haut' ? box.xMax - box.xMin : box.yMax - box.yMin) / 2, g = face.c - demi, d = face.c + demi, rnd = G.hasard([...slug].reduce((s, c) => s * 31 + c.charCodeAt(0) >>> 0, 7)), haut = lieu.faitage || niveaux.at(-1)[0];
  await ouvrir(noms.facade);
  const arbre = (x, h, r, encre, k) => [aplat([{ x: x - r * 0.05, y: -TN }, { x: x + r * 0.05, y: -TN }, { x: x + r * 0.03, y: h * 0.62 }, { x: x - r * 0.03, y: h * 0.62 }], 'tronc', 'tronc', k), aplat(G.houppier(x, h * 0.66, r, h * 0.36, rnd), encre, encre, k), aplat(G.houppier(x - r * 0.25, h * 0.74, r * 0.6, h * 0.2, rnd), encre === 'arbre' ? 'arbreLoin' : encre, encre === 'arbre' ? 'arbreLoin' : encre, k)];
  const palmier = (x, h, k) => [aplat([{ x: x - 0.13, y: -TN }, { x: x + 0.13, y: -TN }, { x: x + 0.3, y: h }, { x: x + 0.16, y: h }], 'tronc', 'tronc', k), ...[0.1, 0.55, 1, 1.45, 1.9, 2.35, 2.8, 3.1].map(a => aplat(G.palme(x + 0.23, h, a, 1.9 + rnd() * 0.4), 'arbre', 'tronc', k))];
  await poser({ H: [...arbre(g - 2.6, haut * 0.86, 2.3, 'arbreLoin', 1), ...arbre(d + 1.4, haut * 0.98, 2.6, 'arbreLoin', 1), ...arbre(g - 4.3, haut * 0.62, 1.7, 'arbre', 1), ...palmier(d + 2.7, haut * 0.66, 1)] }, 'Arbres');
  await poser(altimetrie(d + 4.3, d + 0.2), 'Niveaux de façade');
  const mur = niveaux.find(n => n[1] === 'Dessus des murs')[0];
  await poser(legendes([{ t: 'Couverture en tôle, joints debout', y: haut - 0.1, px: face.c - demi * 0.35, py: mur + (haut - mur) * 0.45, w: 44 }, { t: 'Enduit taloché clair', y: mur - 0.55, px: g + 0.35, py: mur - 1.7, w: 28 }], g - 5.4), 'Légendes de façade');

  // Coupe
  await ouvrir(noms.coupe);
  const bord = cut.u === 'y' ? [box.yMin, box.yMax] : [box.xMin, box.xMax], [cg, cd] = droit ? bord : [-bord[1], -bord[0]], zones = await details('Zone'), dir = cut.u === 'y' ? { x: 0, y: 1 } : { x: 1, y: 0 }, orig = cut.u === 'y' ? { x: cut.c, y: 0 } : { x: 0, y: cut.c };
  const pans = m.planes.map(p => G.pan({ ...p, zCoordinate: mur + (m.surTrait || 0) })), toit = a => G.hauteurToit(pans, pt(k * a).x, pt(k * a).y) ?? mur;
  const nomLong = n => n.trim().toUpperCase().replace(/^CHAM\b\.?/, 'CHAMBRE').replace(/^S\.? ?A\.? ?M\b\.?/, 'SALLE À MANGER').replace(/^TOIL\b\.?/, 'TOILETTES').replace(/^SEJOUR/, 'SÉJOUR').replace(/ETAGE$/, 'ÉTAGE');
  const T = [];
  for (const z of zones) for (const [p, q] of G.traverse(G.ouvert(z.polygonOutline), orig, dir)) if (q - p > 0.7) T.push(texte(k * (p + q) / 2, (m.stories.find(s => s.index === z.floor)?.level || 0) + 2.3, nomLong(z.name), q - p > 2 ? 2.2 : 1.6, { justification: 'Center', anchor: 'MiddleMiddle', encre: 'personne' }));
  await poser({ T }, 'Pièces de la coupe');
  await poser(altimetrie(cd + 1.9, cd + 0.9), 'Niveaux de coupe');
  const xl = cg - 5.1, dalleE = m.floors[1] !== undefined ? m.stories.find(s => s.index === m.floors[1]).level : null;
  await poser(legendes([
    ...(lieu.faitage ? [{ t: 'Couverture en tôle sur pannes bois', y: haut + 0.1, px: cg + (cd - cg) * 0.3, py: toit(cg + (cd - cg) * 0.3), w: 40 }, { t: 'Charpente bois : fermes et chevrons', y: haut - 0.8, px: cg + 1.9, py: toit(cg + 1.9) - 0.3, w: 40 }, { t: 'Faux plafond', y: mur - 0.5, px: cg + 1.7, py: mur - 0.03, w: 30 }] : []),
    ...(dalleE !== null ? [{ t: 'Plancher en béton armé', y: dalleE + 0.5, px: cg + 0.9, py: dalleE - 0.1, w: 34 }] : []),
    { t: 'Dallage sur hérisson compacté', y: 0.7, px: cg + 0.7, py: -0.1, w: 38 }, { t: 'Soubassement en agglomérés pleins', y: -TN + 0.35, px: cg + 0.08, py: -0.7, w: 40 }, { t: 'Semelle filante (dessin de principe)', y: -1.55, px: cg + 0.02, py: -1.1, w: 40 }
  ], xl), 'Légendes de coupe');

  // --- Feuilles A3 ---
  const vues = [{ key: 'facade', titre: 'Façade principale', c: face.c }, { key: 'coupe', titre: `Coupe sur l’escalier`, c: (cg + cd) / 2 - 0.95 }];
  await require('./presentation-feuilles.cjs')({ ...ctx, vues: vues.map(v => ({ ...v, nom: noms[v.key], combo: combos[v.key], z: v.key === 'coupe' ? (haut - 1.8) / 2 : (haut - 0.9) / 2 + 0.1 })), echelle: E, image });
};
