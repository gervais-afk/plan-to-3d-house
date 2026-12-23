// Comportement souris, clavier et barre d'état de js/editor.js.
// Filet écrit AVANT l'extraction de la section SOURIS & CLAVIER dans js/editorInput.js :
// chaque test doit être vert avant tout déplacement, puis le rester à l'identique après extraction.
const test = require('node:test');
const assert = require('node:assert/strict');
const PlanHomography = require('../js/planHomography.js');
const { openEditor, demoProject } = require('./helpers/editorHarness.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const wall = (from, to, type = 'ext') => ({ from, to, type, thick: type === 'ext' ? 0.25 : 0.15, openings: [] });

function drag(ed, a, b, extra = {}) {
  ed.pointer('mousedown', a[0], a[1], extra);
  ed.pointer('mousemove', b[0], b[1], extra);
  ed.pointer('mouseup', b[0], b[1], extra);
}

function emptyBox() {
  return {
    meta: { name: 'Atelier', slug: 'atelier-test' },
    config: { wallHeight: 2.8, floorHeight: 3 },
    walls: [wall([0, 0], [4, 0]), wall([4, 0], [4, 3]), wall([4, 3], [0, 3]), wall([0, 3], [0, 0])],
    rooms: [{ id: 'r1', name: 'SÉJOUR', level: 0, bounds: { xMin: 0, xMax: 4, zMin: 0, zMax: 3 }, floorType: 'parquet', habitable: true }],
    columns: [],
    canopies: [],
    furniture: [],
    stairwells: []
  };
}

test('Panoramique : clic droit, bouton du milieu, Espace+glisser et glisser sur le vide', () => {
  const ed = openEditor(emptyBox(), { realHouseAuto: true });
  const { S } = ed.api;

  // contextmenu empêché sur le canvas
  const ctxEvt = ed.pointer('contextmenu', 1, 1);
  assert.equal(ctxEvt.defaultPrevented, true, 'contextmenu appelle preventDefault()');

  // Clic droit + glisser
  let ox0 = S.view.ox, oy0 = S.view.oy;
  const s1 = ed.api.toScreen(1, 1);
  ed.pointer('mousedown', 1, 1, { button: 2, clientX: s1.x, clientY: s1.y });
  assert.equal(S.drag?.kind, 'pan');
  ed.pointer('mousemove', 1, 1, { clientX: s1.x + 60, clientY: s1.y - 35 });
  assert.equal(S.view.ox, ox0 + 60);
  assert.equal(S.view.oy, oy0 - 35);
  ed.pointer('mouseup', 1, 1);
  assert.equal(S.drag, null);

  // Bouton du milieu + glisser
  ox0 = S.view.ox; oy0 = S.view.oy;
  ed.pointer('mousedown', 1, 1, { button: 1, clientX: 200, clientY: 200 });
  ed.pointer('mousemove', 1, 1, { clientX: 180, clientY: 230 });
  assert.equal(S.view.ox, ox0 - 20);
  assert.equal(S.view.oy, oy0 + 30);
  ed.pointer('mouseup', 1, 1);

  // Espace ignoré sur un bouton / lien, actif sinon → panoramique par clic gauche
  const btnEvt = ed.key('Space', { target: { closest: sel => sel.includes('button') ? {} : null } });
  assert.equal(btnEvt.defaultPrevented, false);
  assert.equal(S.space, false);

  const spaceDown = ed.key('Space');
  assert.equal(spaceDown.defaultPrevented, true);
  assert.equal(S.space, true);
  assert.equal(ed.canvas.style.cursor, 'grab');

  ox0 = S.view.ox; oy0 = S.view.oy;
  ed.pointer('mousedown', 2, 1.5, { button: 0, clientX: 300, clientY: 300 });
  assert.equal(S.drag?.kind, 'pan', 'Espace force le panoramique même sur une pièce');
  ed.pointer('mousemove', 2, 1.5, { clientX: 340, clientY: 315 });
  assert.equal(S.view.ox, ox0 + 40);
  assert.equal(S.view.oy, oy0 + 15);
  ed.pointer('mouseup', 2, 1.5);

  ed.keyup('Space');
  assert.equal(S.space, false);
  assert.equal(ed.canvas.style.cursor, 'crosshair');

  // Clic gauche dans le vide en outil sélection → panoramique
  ed.api.setTool('select');
  ox0 = S.view.ox; oy0 = S.view.oy;
  ed.pointer('mousedown', 20, 20, { button: 0, clientX: 100, clientY: 100 });
  assert.equal(S.drag?.kind, 'pan');
  ed.pointer('mousemove', 20, 20, { clientX: 125, clientY: 85 });
  assert.equal(S.view.ox, ox0 + 25);
  assert.equal(S.view.oy, oy0 - 15);
  ed.pointer('mouseup', 20, 20);

  // Coordonnées suivies dans #ed-coords
  assert.match(ed.byId.get('ed-coords').textContent, /^x -?\d+\.\d{2} · z -?\d+\.\d{2} m$/);
});

test('Zoom à la molette : point sous le curseur fixe, borné [6, 400] et #ed-scale mis à jour', () => {
  const ed = openEditor(emptyBox(), { realHouseAuto: true });
  const { S } = ed.api;
  const cursorScreen = { clientX: 310, clientY: 220 };
  const worldBefore = ed.api.toWorld(cursorScreen.clientX, cursorScreen.clientY);
  const scaleBefore = S.view.scale;

  let prevented = false;
  ed.wheel(0, 0, -100, { ...cursorScreen, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.ok(Math.abs(S.view.scale - scaleBefore * 1.12) < 1e-6);
  const worldAfter = ed.api.toWorld(cursorScreen.clientX, cursorScreen.clientY);
  assert.ok(Math.hypot(worldAfter.x - worldBefore.x, worldAfter.z - worldBefore.z) < 1e-9, 'point sous le curseur conservé');
  assert.equal(ed.byId.get('ed-scale').textContent, `${Math.round(S.view.scale)} px/m`);

  // Dézoom puis bornage à 6 et 400
  for (let i = 0; i < 60; i++) ed.wheel(0, 0, 120, cursorScreen);
  assert.equal(S.view.scale, 6, 'zoom minimal borné à 6 px/m');
  for (let i = 0; i < 80; i++) ed.wheel(0, 0, -120, cursorScreen);
  assert.equal(S.view.scale, 400, 'zoom maximal borné à 400 px/m');
});

test('Déplacement d’extrémité : sommet partagé déplacé ensemble, sans historique si immobile, libre avec Maj', () => {
  const ed = openEditor(emptyBox(), { realHouseAuto: true });
  const { S } = ed.api;
  ed.api.setTool('select');

  // Clic sur le coin [4, 0] sans bouger → aucun snapshot ajouté à undo
  const undoBefore = S.undo.length;
  ed.click(4.01, 0.01);
  assert.equal(S.undo.length, undoBefore, 'aucun commit sans mouvement réel');

  // Glisser le coin [4, 0] vers [5.52, 1.02] (aimanté à 5 cm → [5.5, 1])
  drag(ed, [4, 0], [5.52, 1.02]);
  assert.equal(S.undo.length, undoBefore + 1, 'un seul commit pour le glisser');
  assert.deepEqual(plain(S.p.walls[0].to), [5.5, 1], 'mur nord raccordé');
  assert.deepEqual(plain(S.p.walls[1].from), [5.5, 1], 'mur est raccordé');
  assert.deepEqual(plain(S.guides), [], 'guides nettoyés au relâché');

  // Ctrl+Z restaure les deux murs reliés
  ed.key('KeyZ', { ctrlKey: true });
  assert.deepEqual(plain(S.p.walls[0].to), [4, 0]);
  assert.deepEqual(plain(S.p.walls[1].from), [4, 0]);

  // Avec Maj : déplacement libre hors grille de 5 cm
  drag(ed, [4, 0], [5.13, 1.07], { shiftKey: true });
  assert.deepEqual(plain(S.p.walls[0].to), [5.13, 1.07]);
  assert.deepEqual(plain(S.p.walls[1].from), [5.13, 1.07]);
});

test('Déplacement d’éléments : mur, ouverture bornée, pièce (rect et poly), colonne, auvent et trémie', () => {
  const p = emptyBox();
  p.walls[0].openings.push({ type: 'door', at: 2, w: 0.9, h: 2.1, level: 0 });
  p.rooms.push({
    id: 'poly1', name: 'TERRASSE', level: 0, habitable: false,
    poly: [[5, 0], [7, 0], [7, 2], [5, 1]],
    bounds: { xMin: 5, xMax: 7, zMin: 0, zMax: 2 }
  });
  p.columns.push({ name: 'Poteau', level: 0, x: 8, z: 1, size: 0.3, base: 0.4, capital: 0.4 });
  p.canopies.push({ name: 'Auvent', type: 'slab', level: 0, xMin: 8, xMax: 10, zMin: 3, zMax: 5, y: 2.8 });
  p.stairwells.push({ name: 'Trémie', level: 1, xMin: 1, xMax: 3, zMin: 1, zMax: 2 });

  const ed = openEditor(p, { realHouseAuto: true });
  const { S } = ed.api;
  ed.api.setTool('select');

  // Déplacement d'un mur (sans ouverture ici : mur sud index 2)
  drag(ed, [2, 3], [2.5, 3.5]);
  assert.deepEqual([plain(S.p.walls[2].from), plain(S.p.walls[2].to)], [[4.5, 3.5], [0.5, 3.5]]);
  ed.key('KeyZ', { ctrlKey: true });
  assert.deepEqual([plain(S.p.walls[2].from), plain(S.p.walls[2].to)], [[4, 3], [0, 3]]);

  // Déplacement d'une ouverture le long du mur + bornage [w/2, L - w/2]
  drag(ed, [2, 0], [10, 0]);
  assert.equal(S.p.walls[0].openings[0].at, 3.55, 'borné à L - w/2 (4 - 0.45)');
  drag(ed, [3.55, 0], [-3, 0]);
  assert.equal(S.p.walls[0].openings[0].at, 0.45, 'borné à w/2 (0.45)');

  // Pièce rectangulaire (clic loin des murs/ouvertures)
  drag(ed, [2, 1.5], [3, 2]);
  assert.deepEqual(plain(S.p.rooms[0].bounds), { xMin: 1, xMax: 5, zMin: 0.5, zMax: 3.5 });

  // Pièce polygonale : bounds et sommets translatés ensemble
  drag(ed, [6.2, 0.6], [6.7, 1.1]);
  assert.deepEqual(plain(S.p.rooms[1].bounds), { xMin: 5.5, xMax: 7.5, zMin: 0.5, zMax: 2.5 });
  assert.deepEqual(plain(S.p.rooms[1].poly), [[5.5, 0.5], [7.5, 0.5], [7.5, 2.5], [5.5, 1.5]]);

  // Colonne & auvent
  drag(ed, [8, 1], [9, 2]);
  assert.deepEqual([S.p.columns[0].x, S.p.columns[0].z], [9, 2]);
  drag(ed, [9, 4], [10, 4.5]);
  assert.deepEqual([S.p.canopies[0].xMin, S.p.canopies[0].xMax, S.p.canopies[0].zMin, S.p.canopies[0].zMax], [9, 11, 3.5, 5.5]);

  // Trémie sur Étage 1
  ed.api.switchLevel(1);
  drag(ed, [2, 1.5], [2.5, 2.5]);
  assert.deepEqual([S.p.stairwells[0].xMin, S.p.stairwells[0].xMax, S.p.stairwells[0].zMin, S.p.stairwells[0].zMax], [1.5, 3.5, 2, 3]);
});

test('Mobilier à la souris et clavier : pose, aimantation mur, Maj libre, poignée de rotation et R', () => {
  const ed = openEditor(emptyBox(), { realHouseAuto: true, furniture2d: true });
  const { S } = ed.api;

  // Outil mobilier + R / Maj+R pour régler S.placeRotY avant pose
  ed.api.setTool('furniture');
  ed.key('KeyR');
  assert.ok(Math.abs(S.placeRotY - Math.PI / 12) < 1e-6);
  ed.key('KeyR', { shiftKey: true });
  assert.ok(Math.abs(S.placeRotY) < 1e-6);
  ed.key('KeyR');

  // Clic pour poser un meuble dans la pièce
  ed.click(2, 1.5);
  assert.equal(S.p.furniture.length, 1);
  const sofa = S.p.furniture[0];
  assert.equal(sofa.room, 'r1');
  assert.equal(S.sel?.kind, 'furniture');

  // Rotation clavier R / Maj+R sur le meuble sélectionné
  const rotAfterPlace = sofa.rotY;
  ed.key('KeyR');
  assert.ok(Math.abs(sofa.rotY - (rotAfterPlace + Math.PI / 12)) < 1e-6);
  ed.key('KeyR', { shiftKey: true });
  assert.ok(Math.abs(sofa.rotY - rotAfterPlace) < 1e-6);

  // Outil sélection : poignée de rotation interactive (15° puis 1° avec Maj)
  ed.api.setTool('select');
  const rh = ed.sandbox.window.Furniture2D.getRotateHandleWorld(sofa, S.view.scale);
  ed.pointer('mousedown', rh.x, rh.z);
  assert.equal(S.drag?.kind, 'rotate-furniture');
  ed.pointer('mousemove', sofa.x + 2, sofa.z); // angle ≈ +90° (π/2)
  ed.pointer('mouseup', sofa.x + 2, sofa.z);
  assert.ok(Math.abs(sofa.rotY - Math.PI / 2) < 1e-6, 'poignée aimantée à 90°');

  const rh2 = ed.sandbox.window.Furniture2D.getRotateHandleWorld(sofa, S.view.scale);
  ed.pointer('mousedown', rh2.x, rh2.z, { shiftKey: true });
  ed.pointer('mousemove', sofa.x + 1, sofa.z + 1.5, { shiftKey: true });
  ed.pointer('mouseup', sofa.x + 1, sofa.z + 1.5, { shiftKey: true });
  const expectedDeg1 = Math.round(Math.atan2(1, 1.5) / (Math.PI / 180)) * (Math.PI / 180);
  assert.ok(Math.abs(sofa.rotY - expectedDeg1) < 1e-6, 'avec Maj : pas de 1°');

  // Déplacement proche du mur nord : aimantation mur auto, puis Maj empêche l'aimantation
  const prevRot = sofa.rotY;
  drag(ed, [sofa.x, sofa.z], [2, 0.55]);
  assert.ok(Math.abs(sofa.z - (0.25 / 2 + sofa.d / 2)) < 0.05, 'dos collé contre la face intérieure du mur nord');
  assert.equal(sofa.room, 'r1', 'pièce recalculée au relâché');

  drag(ed, [sofa.x, sofa.z], [2, 1.5], { shiftKey: true });
  assert.equal(sofa.z, 1.5, 'Maj libère le déplacement de l’aimantation aux murs');
  assert.notEqual(prevRot, null);
});

test('Caméras à la souris : déplacer la position (pièce suivie) et orienter la visée', () => {
  const p = emptyBox();
  p.rooms.push({ id: 'r2', name: 'CHAMBRE', level: 0, bounds: { xMin: 5, xMax: 9, zMin: 0, zMax: 3 }, floorType: 'parquet', habitable: true });
  p.tourWaypoints = [{ pos: [1, 1.65, 1.5], look: [2.2, 1.3, 1.5], fov: 60, label: 'SÉJOUR', room: 'r1' }];

  const ed = openEditor(p, { realHouseAuto: true });
  const { S } = ed.api;
  const wp = S.p.tourWaypoints[0];
  ed.api.setTool('camera');

  // Glisser la position de la caméra vers r2 ([6.5, 1.5])
  drag(ed, [1, 1.5], [6.5, 1.5]);
  assert.equal(S.sel?.kind, 'camera');
  assert.deepEqual([wp.pos[0], wp.pos[2]], [6.5, 1.5]);
  assert.deepEqual([wp.look[0], wp.look[2]], [7.7, 1.5], 'le point visé suit la translation');
  assert.equal(wp.room, 'r2', 'la pièce associée à la caméra est mise à jour');

  // Glisser le losange de visée (à ~1,2 m devant la position) vers le sud (+Z)
  drag(ed, [7.7, 1.5], [6.5, 5]);
  assert.ok(Math.abs(wp.look[0] - 6.5) < 0.05);
  assert.ok(Math.abs(wp.look[2] - 4.5) < 0.05, 'visée recalculée à 3 m dans la direction pointée');

  // Annulable par Ctrl+Z
  ed.key('KeyZ', { ctrlKey: true });
  assert.deepEqual([S.p.tourWaypoints[0].look[0], S.p.tourWaypoints[0].look[2]], [7.7, 1.5]);
});

test('Clavier : saisie longueur mur (#ed-length-hud), H/J porte, polygone Entrée, Échap, raccourcis et blocages', () => {
  const p = emptyBox();
  p.walls[0].openings.push({ type: 'door', at: 2, w: 0.9, h: 2.1, hinge: 'start', side: 1, level: 0 });
  const ed = openEditor(p, { realHouseAuto: true, inputDom: true });
  const { S } = ed.api;
  const hud = ed.byId.get('ed-length-hud');

  // Raccourcis outils (V, M, X…) et blocage avec Ctrl
  ed.key('KeyM');
  assert.equal(S.tool, 'wall-ext');
  ed.key('KeyX', { ctrlKey: true });
  assert.equal(S.tool, 'wall-ext', 'Ctrl+X ne change pas d’outil');

  // Saisie de longueur exacte + Backspace ne supprime pas la sélection + Entrée trace le mur
  ed.api.select({ kind: 'wall', obj: S.p.walls[1] });
  const wallsBefore = S.p.walls.length;
  ed.click(10, 10);
  ed.pointer('mousemove', 15, 10);
  for (const k of ['3', '.', '2', '5']) ed.key('Digit', { key: k });
  assert.equal(S.typedLength, '3.25');
  assert.equal(hud.hidden, false);
  assert.match(hud.textContent, /3\.25 m/);

  ed.key('Backspace');
  assert.equal(S.typedLength, '3.2', 'Backspace efface un chiffre sans supprimer la sélection');
  assert.equal(S.p.walls.length, wallsBefore);

  ed.key('Enter');
  assert.equal(S.p.walls.length, wallsBefore + 1);
  assert.deepEqual(plain(S.p.walls.at(-1).to), [13.2, 10]);
  assert.equal(hud.hidden, true);

  // Double-clic termine le tracé de mur et efface le HUD
  ed.key('Digit', { key: '4' });
  assert.equal(hud.hidden, false);
  ed.pointer('dblclick', 13.2, 10);
  assert.equal(S.draft, null);
  assert.equal(S.typedLength, '');
  assert.equal(hud.hidden, true);

  // H et J sur une porte sélectionnée
  ed.key('KeyV');
  ed.click(2, 0);
  assert.equal(S.sel?.kind, 'opening');
  ed.key('KeyH');
  assert.equal(S.p.walls[0].openings[0].hinge, 'end');
  ed.key('KeyJ');
  assert.equal(S.p.walls[0].openings[0].side, -1);

  // Polygone fermé par Entrée
  ed.key('KeyP');
  ed.click(10, 0); ed.click(12, 0); ed.click(12, 2);
  ed.key('Enter');
  assert.equal(S.p.rooms.length, 2, 'Entrée ferme la pièce polygonale');
  assert.equal(S.draft, null);

  // Échap : efface d'abord le brouillon/mesure, puis désélectionne au second Échap
  ed.key('KeyX');
  ed.click(0, 0); ed.click(3, 0);
  assert.ok(S.measurePts);
  ed.key('KeyM');
  ed.click(1, 1);
  assert.ok(S.draft);
  ed.api.select({ kind: 'wall', obj: S.p.walls[0] });
  ed.key('Escape');
  assert.equal(S.draft, null);
  assert.equal(S.measurePts, null);
  assert.ok(S.sel, 'premier Échap annule le brouillon en gardant la sélection');
  ed.key('Escape');
  assert.equal(S.sel, null, 'second Échap désélectionne');

  // Saisie dans un input : bloque les raccourcis outils mais laisse passer Ctrl+S
  let saveCalls = 0;
  ed.sandbox.fetch = async url => { if (url === 'api/save-project') saveCalls++; return { ok: true, json: async () => ({ ok: true, slug: 'atelier-test' }) }; };
  const inputTarget = { closest: sel => (sel.includes('input') ? {} : null) };
  assert.equal(S.tool, 'wall-ext');
  ed.key('KeyX', { target: inputTarget });
  assert.equal(S.tool, 'wall-ext', 'touche outil ignorée dans un champ texte');
  ed.key('KeyS', { ctrlKey: true, target: inputTarget });
  assert.equal(saveCalls, 1, 'Ctrl+S fonctionne même dans un champ texte');

  // Dialogue ouvert : bloque tout raccourci clavier
  ed.byId.get('dlg-open').showModal();
  ed.key('KeyX');
  assert.equal(S.tool, 'wall-ext', 'raccourcis ignorés tant qu’un dialogue est ouvert');
  ed.byId.get('dlg-open').close();
});

test('Barre d’état, menus déroulants, clic personnalisé et calibrage / mesure / redressement', () => {
  const ed = openEditor(emptyBox(), { realHouseAuto: true, inputDom: true });
  const { S } = ed.api;
  ed.sandbox.PlanHomography = PlanHomography;

  // Barre d'état sans image de plan
  const backLink = ed.byId.get('btn-back-project');
  const calBtn = ed.byId.get('ed-scale-cal');
  const opWrap = ed.byId.get('ed-opacity-wrap');
  const quickOp = ed.byId.get('ed-quick-opacity');
  assert.equal(backLink.href, 'accueil.html');
  S.p.slug = 'atelier-test';
  ed.api.draw();
  assert.equal(backLink.href, 'accueil.html?project=atelier-test');
  assert.equal(calBtn.textContent, 'Aucun plan importé');
  assert.equal(opWrap.hidden, true);

  // Clic sur #ed-scale-cal sans image → déclenche #file-plan
  let filePlanClicked = false;
  ed.byId.get('file-plan').addEventListener('click', () => { filePlanClicked = true; });
  calBtn.click();
  assert.equal(filePlanClicked, true);

  // Chargement d'une image de plan → opacité visible, clic #ed-scale-cal active calibrate
  const images = [];
  ed.sandbox.Image = class { constructor() { images.push(this); this.width = 1000; this.height = 800; } set src(_) {} };
  S.p.config.planImage = { url: 'plan.png', pxPerMeter: 50, originPx: [500, 400], calibrated: false };
  ed.api.loadProject(plain(S.p));
  images.at(-1).onload();
  assert.equal(opWrap.hidden, false);
  assert.equal(calBtn.textContent, 'Échelle : à calibrer (K)');
  assert.equal(calBtn.classList.contains('is-warn'), true);
  calBtn.click();
  assert.equal(S.tool, 'calibrate');

  // Curseur d'opacité rapide synchronisé avec S.planOpacity et [data-proj="rng-opacity"]
  ed.api.select(null);
  quickOp.value = '0.25';
  quickOp.dispatchEvent('input');
  assert.equal(S.planOpacity, 0.25);
  assert.equal(ed.document.querySelector('[data-proj="rng-opacity"]').value, '0.25');

  // Calibrage (2 clics) puis contrôle 2e cote (2 clics)
  ed.sandbox.prompt = () => '4';
  ed.click(0, 0);
  ed.click(2, 0); // distance image = 2 * 50 = 100 px pour 4 m → 25 px/m
  assert.equal(S.p.config.planImage.calibrated, true);
  assert.equal(S.p.config.planImage.pxPerMeter, 25);
  assert.equal(S.tool, 'wall-ext', 'passe automatiquement au tracé de murs après calibrage');
  assert.equal(calBtn.classList.contains('is-calibrated'), true);

  ed.api.setTool('verify-scale');
  ed.sandbox.prompt = () => '4';
  ed.click(0, 0);
  ed.click(4, 0); // 4 * 25 = 100 px / 25 = 4 m → 0 % d'écart
  assert.ok(S.p.config.planImage.controlCheck);
  assert.equal(S.p.config.planImage.controlCheck.alert, false);
  assert.equal(S.tool, 'select');

  // Outil rectifier (4 clics)
  ed.api.setTool('rectify');
  ed.click(0, 0); ed.click(2, 0); ed.click(2, 2);
  assert.equal(S.draft?.kind, 'rectify');
  ed.click(0, 2);
  assert.equal(S.draft, null, '4ᵉ clic consomme le brouillon de redressement');

  // Fermeture automatique des menus déroulants .ed-menu
  const m1 = ed.byId.get('menu-dossier');
  const m2 = ed.byId.get('menu-exports');
  m1.open = true; m2.open = true;
  ed.document.dispatchEvent({ type: 'click', target: { closest: () => null } });
  assert.equal(m1.open, false);
  assert.equal(m2.open, false);
  m1.open = true;
  const insideBtn = {};
  m1.contains = t => t === insideBtn;
  ed.document.dispatchEvent({ type: 'click', target: Object.assign(insideBtn, { closest: sel => sel.includes('.ed-menu-panel') ? insideBtn : null }) });
  assert.equal(m1.open, false, 'clic sur un bouton du menu le ferme');

  // addCanvasClickHandler intercepte le clic gauche
  let intercepted = false;
  let block = true;
  ed.api.addCanvasClickHandler(() => { intercepted = true; return block; });
  const colsBefore = S.p.columns.length;
  ed.api.setTool('column');
  ed.click(3, 3);
  assert.equal(intercepted, true);
  assert.equal(S.p.columns.length, colsBefore, 'gestionnaire personnalisé bloque l’outil');
  block = false;
  ed.click(3, 3);
  assert.equal(S.p.columns.length, colsBefore + 1, 'sans blocage, l’outil colonne s’exécute');
});

test('double cote : deux cotes concordantes affinent l’échelle, deux cotes contradictoires la laissent et alertent', () => {
  const ed = openEditor({ meta: { name: 'Cotes' }, config: {}, walls: [], rooms: [] }, { inputDom: true });
  ed.sandbox.PlanHomography = PlanHomography;
  const S = ed.api.S, images = [];
  ed.sandbox.Image = class { constructor() { images.push(this); this.width = 1000; this.height = 800; } set src(_) {} };
  S.p.config.planImage = { url: 'projects/x/plan.png', pxPerMeter: 50, originPx: [500, 400], calibrated: false };
  ed.api.loadProject(plain(S.p));
  images.at(-1).onload();
  const pi = () => S.p.config.planImage;
  const dimension = (tool, from, to, meters) => {
    ed.api.setTool(tool);
    ed.sandbox.prompt = () => String(meters);
    ed.click(...from);
    ed.click(...to);
  };
  dimension('calibrate', [0, 0], [4, 0], 4);
  assert.equal(pi().pxPerMeter, 50);
  assert.equal(pi().references.length, 1);
  const bar = ed.byId.get('ed-scale-cal');
  assert.match(bar.textContent, /1 cote, à contrôler/);

  bar.click();
  assert.equal(S.tool, 'verify-scale', 'la barre d’état propose la 2ᵉ cote');
  dimension('verify-scale', [0, 0], [0, 4], 3.98);
  assert.equal(pi().references.length, 2);
  assert.ok(pi().pxPerMeter > 50 && pi().pxPerMeter < 50.26, `échelle entre les deux cotes : ${pi().pxPerMeter}`);
  assert.match(bar.textContent, /2 cotes/);
  const saved = ed.api.toProjectJson ? ed.api.toProjectJson().config.planImage : null;
  if (saved) assert.equal(saved.references.length, 2);

  const before = pi().pxPerMeter;
  dimension('verify-scale', [0, 0], [0, 4], 3);
  assert.equal(pi().controlCheck.alert, true);
  assert.match(pi().controlCheck.message, /étiré/);
  assert.equal(pi().pxPerMeter, before);
  assert.match(bar.textContent, /contradictoires/);
});

test('revue : « Voir sur le plan » centre réellement la vue sur le point', () => {
  const ed = openEditor({ meta: { name: 'Vue' }, config: {}, walls: [], rooms: [] });
  ed.api.focusWorldPoint(12, -7, 95);
  const v = ed.api.S.view, rect = ed.byId.get('ed-canvas').getBoundingClientRect();
  assert.ok(Math.abs(v.ox + 12 * v.scale - rect.width / 2) < 1e-6);
  assert.ok(Math.abs(v.oy - 7 * v.scale - rect.height / 2) < 1e-6);
});
