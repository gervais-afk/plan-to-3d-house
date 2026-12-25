/** Image réaliste de la maison, calculée par Archicad depuis une caméra placée devant l'entrée. Appelé par presentation-planches.cjs. */
'use strict';
const fs = require('node:fs'), path = require('node:path');
module.exports = async ({ ac: { tapir, attributes }, lieu, TN, slug, create, args, BRIDGE, combo }) => {
  if (!args.includes('--image')) return null; // essai : calcul long, cadrage à revoir
  const dir = path.join(BRIDGE, 'livraison', 'dossiers', slug), taille = { w: 1200, h: 750 }, file = path.join(dir, `${slug}-image.png`);
  fs.mkdirSync(dir, { recursive: true });
  if (args.includes('--planches') && fs.existsSync(file)) return { file, ...taille }; // la maquette n'a pas changé
  const { o, u, n, l, tour } = lieu.devant, at = (s, d, z) => ({ x: o.x + u.x * s + n.x * d, y: o.y + u.y * s + n.y * d, z }), haut = lieu.faitage || 6, recul = Math.max(l, haut * 1.3) * 1.35 + 4;
  await tapir('ChangeWindow', { windowType: 'FloorPlan', storyIndex: 0 });
  // l'azimut du soleil tourne avec la façade d'entrée : elle est toujours éclairée de trois quarts
  const nom = 'ArchiCam - Vue client', [set] = await create('CreateCameraSets', 'cameraSets', [{ name: nom }], 'Caméra');
  await create('CreateCameras', 'cameras', [{ cameraSetElementId: set, cameraPosition: at(l + recul * 0.42, recul, 2.4 - TN), targetPosition: at(l * 0.46, 0, haut * 0.4), viewCone: 27, sun: { sunPositionOption: 'Angles', sunAzimuth: (235 - tour * 180 / Math.PI + 360) % 360, sunAltitude: 40 } }], 'Caméra');
  const items = [], walk = (x, p) => { const i = x.navigatorItem || x; items.push({ ...i, parent: p }); (i.children || []).forEach(c => walk(c, i.name)); };
  walk((await tapir('GetNavigatorItemTree', { navigatorMapId: 'ProjectMap' })).navigatorItemTree);
  const vue = items.filter(i => i.type === 'CameraItem' && i.parent === nom).at(-1);
  if (!vue) { console.log('  [ATTENTION] Caméra introuvable : planches sans image.'); return null; }
  await tapir('ChangeWindow', { navigatorItemId: vue.navigatorItemId });
  await tapir('ActivateLayerCombination', { attributeId: (await attributes('LayerCombination')).find(c => c.name === combo).attributeId });
  await tapir('PhotoRender', { imageFilePath: file, overwrite: true, format: 'png', width: taille.w, height: taille.h });
  console.log(`  [OK] Image réaliste  : ${file}`);
  return { file, ...taille };
};
