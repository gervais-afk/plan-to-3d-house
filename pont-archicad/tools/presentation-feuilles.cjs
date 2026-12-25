/** Planches A3 : une grande vue par feuille, un bandeau sobre, puis le PDF. Appelé par presentation-planches.cjs. */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { famille } = require('./style.cjs');
module.exports = async ({ ac: { tapir }, pen, jeu, cabinet, style, project, slug, log, note, args, BRIDGE, vues, echelle, image, m: maquette }) => {
  const A3 = { w: 420, h: 297, m: 12, bandeau: 20 }, mm = v => v / 1000, police = style?.presentation?.police || 'Arial', NOM = `ArchiCam - Présentation ${slug}`;
  const tree = async (navigatorMapId, more = {}) => { const out = [], walk = (n, parent) => { const i = n.navigatorItem || n; out.push({ ...i, id: i.navigatorItemId?.guid, source: i.sourceNavigatorItemId?.guid, parent }); for (const c of i.children || []) walk(c, i.navigatorItemId?.guid); }; walk((await tapir('GetNavigatorItemTree', { navigatorMapId, ...more })).navigatorItemTree); return out; };
  const map = await tree('ProjectMap'), folder = (await tapir('CreateViewMapFolder', { folderName: NOM })).navigatorItemId;
  log.vues.push(folder.guid); note();
  const { navigatorItems } = await tapir('CreateViewsInViewMap', { viewsData: vues.map(v => ({ navigatorItemId: { guid: map.find(i => i.name === v.nom).id }, parentNavigatorItemId: folder, name: v.titre })) });
  for (const [i, v] of vues.entries()) {
    v.view = navigatorItems[i].navigatorItemId; log.vues.push(v.view.guid); note();
    const [r] = (await tapir('SetViewSettings', { navigatorItemIdsWithViewSettings: [{ navigatorItemId: v.view, viewSettings: { layerCombination: v.combo, drawingScale: echelle, penSetName: jeu } }] })).executionResults;
    if (!r.success) throw new Error(`Vue ${v.titre} : ${r.error?.message}`);
  }
  let subset = (await tree('LayoutBook')).find(i => i.type === 'SubSetItem' && i.name === NOM)?.id;
  if (!subset) subset = (await tapir('CreateLayoutSubset', { subsetsData: [{ name: NOM }] })).navigatorItems[0].navigatorItemId.guid;
  const { w, h, m, bandeau: b } = A3, projet = project.meta?.name || slug, date = new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const chambres = (project.rooms || []).filter(r => famille(r.name) === 'chambre').length, planches = [...(image ? [{ titre: 'Vue d’ensemble', image }] : []), ...vues];
  for (const [i, v] of planches.entries()) {
    const res = (await tapir('CreateLayout', { layoutsData: [{ masterLayoutName: 'ArchiCam A3', layoutName: v.titre, parentNavigatorItemId: { guid: subset }, position: 'last', paperWidth: w, paperHeight: h, layoutParameters: { leftMargin: 0, topMargin: 0, rightMargin: 0, bottomMargin: 0 } }] })).databases[0];
    if (!res.databaseId) throw new Error(`Planche refusée : ${res.error?.message}`);
    log.feuilles.push((await tree('LayoutBook')).filter(x => x.parent === subset && x.name === v.titre).at(-1).id); note();
    await tapir('ChangeWindow', { databaseId: res.databaseId });
    const place = async (cmd, key, data) => { const bad = (await tapir(cmd, { [key]: data })).elements.find(e => !e.elementId); if (bad) throw new Error(`${cmd} (${v.titre}) : ${bad.error?.message}`); };
    const cx = w / 2, cy = m + b + (h - 2 * m - b) / 2, W = w - 2 * m, H = h - 2 * m - b - 4;
    if (v.image) {
      // l'image remplit la largeur, au-dessus du bandeau
      const large = Math.min(W, H * v.image.w / v.image.h);
      await place('CreatePictures', 'picturesData', [{ path: v.image.file, name: v.titre, position: { x: mm(cx), y: mm(cy + 1) }, anchorPoint: 'Center', width: mm(large), height: mm(large * v.image.h / v.image.w) }]);
    } else await place('CreateDrawings', 'drawingsData', [{ navigatorItemId: v.view, layoutDatabaseId: res.databaseId, name: v.titre, position: { x: mm(cx) - v.c / echelle, y: mm(cy) - v.z / echelle }, clipPolygon: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => ({ x: mm(cx + p * W / 2), y: mm(cy + q * H / 2) })) }]);
    // Archicad ajoute son propre titre sous chaque dessin : le bandeau le remplace, on l'efface
    const dessins = (await tapir('GetElementsByType', { elementType: 'Drawing', databases: [{ databaseId: res.databaseId }] }).catch(() => ({ elements: [] }))).elements;
    if (dessins.length) await tapir('SetDetailsOfElements', { elementsWithDetails: dessins.map(e => ({ elementId: e.elementId, details: { typeSpecificDetails: { titleUseUniformTextFormat: true, titleTextPenIndex: pen('blanc'), titleTextSize: 1, titleUseUniformSymbolPens: true, titlePenIndex: pen('blanc') } } })) }).then(r => { const bad = r.executionResults?.find(x => !x.success); if (bad) console.log(`  [ATTENTION] Titre automatique : ${bad.error?.message}`); }).catch(e => console.log(`  [ATTENTION] Titre automatique : ${e.message}`));
    const T = (x, y, text, height, more = {}) => ({ coordinate: { x: mm(x), y: mm(y), z: 0 }, text, height, pen: pen(more.encre || 'texte'), justification: more.j || 'Left', style: { fontName: police, bold: Boolean(more.gras), anchor: more.j === 'Right' ? 'RightBottom' : 'LeftBottom' } });
    await place('CreateLineElements', 'linesData', [[m, m + b, w - m, m + b, 'texte'], [m, m + b + 0.6, m + 34, m + b + 0.6, 'accent']].map(([x1, y1, x2, y2, e]) => ({ begCoordinate: { x: mm(x1), y: mm(y1) }, endCoordinate: { x: mm(x2), y: mm(y2) }, linePenIndex: pen(e) })));
    await place('CreateTexts', 'textsData', [
      T(m, m + 9.5, projet, 6, { gras: true }), T(m, m + 3, v.titre, 3.4, { encre: 'personne' }), T(w / 2 - 34, m + 9.5, v.image ? `${maquette.floors.length > 1 ? `${maquette.floors.length} niveaux` : 'Plain-pied'}${chambres ? `  ·  ${chambres} chambre${chambres > 1 ? 's' : ''}` : ''}` : `Échelle 1/${echelle}`, 3), T(w / 2 - 34, m + 3, v.image ? 'Image d’ambiance, matériaux proposés' : 'Matériaux et structure proposés, à valider avant exécution', 2, { encre: 'personne' }),
      T(w - m, m + 9.5, cabinet.nom, 3.6, { gras: true, j: 'Right' }), T(w - m, m + 3, `${date}  ·  Planche ${i + 1}/${planches.length}`, 2.4, { encre: 'personne', j: 'Right' })
    ]);
  }
  console.log(`  [OK] Planches A3     : ${planches.length} (1/${echelle}${image ? ', avec image réaliste' : ''})`);
  await tapir('ChangeWindow', { windowType: 'FloorPlan', storyIndex: 0 });
  if (args.includes('--sans-pdf')) return;
  const target = path.join(BRIDGE, 'livraison', 'dossiers', slug); fs.mkdirSync(target, { recursive: true });
  for (const { name } of (await tapir('GetPublisherSets')).publisherSets) {
    const mine = (await tree('PublisherSets', { publisherSetName: name })).filter(i => log.feuilles.includes(i.source));
    if (mine.length !== planches.length) continue;
    const pdf = ((await tapir('PublishPublisherSet', { publisherSetName: name, outputPath: target, selectedNavigatorItemIds: mine.map(i => ({ navigatorItemId: { guid: i.id } })) })).writtenFiles || []).filter(f => /\.pdf$/i.test(f));
    if (!pdf.length) break;
    const final = path.join(target, `${slug}-presentation.pdf`); fs.copyFileSync(pdf[0], final); if (path.resolve(pdf[0]) !== path.resolve(final)) fs.rmSync(pdf[0]);
    console.log(`  [OK] PDF             : ${final}`); return;
  }
  console.log('  [ATTENTION] Planches prêtes dans Archicad, mais aucun jeu de publication ne sait en faire un PDF.');
};
