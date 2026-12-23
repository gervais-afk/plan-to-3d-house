// Comportement du panneau droit, des onglets, des outils et du catalogue de js/editor.js.
// Filet écrit AVANT l'extraction des modules js/editorPanel*.js : chaque test doit être vert
// avant tout déplacement, puis le rester à l'identique après extraction.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openEditor, demoProject } = require('./helpers/editorHarness.cjs');

function findNodes(root, pred, out = []) {
  if (!root) return out;
  if (pred(root)) out.push(root);
  if (Array.isArray(root.children)) {
    for (const c of root.children) findNodes(c, pred, out);
  }
  return out;
}

test('Panneau Projet (sans ed-dossier-pane) : formulaire complet, cartouche PDF, feuille et Ctrl+Z', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true });
  const props = ed.byId.get('ed-props');
  assert.match(props.innerHTML, /<h3>Projet<\/h3>/);
  assert.match(props.innerHTML, /Partager l’enveloppe budgétaire avec le client invité/);

  // Modification d'un champ projet → commit + mise à jour + annulable par Ctrl+Z
  const prevName = ed.api.S.p.meta.name;
  const nameInp = props.querySelector('[data-key="name"]');
  assert.ok(nameInp, 'champ nom du projet présent');
  nameInp.value = 'Villa Test Panneau';
  nameInp.dispatchEvent('change');
  assert.equal(ed.api.S.p.meta.name, 'VILLA TEST PANNEAU');
  ed.key('KeyZ', { ctrlKey: true });
  assert.equal(ed.api.S.p.meta.name, prevName, 'la modification dans le formulaire Projet est annulable');

  // Case budgetShared pilotable depuis le panneau Projet
  const budgetChk = props.querySelector('[data-key="budgetShared"]');
  assert.ok(budgetChk, 'case budgetShared présente');
  const beforeShare = Boolean(ed.api.S.p.meta.budgetShared);
  budgetChk.checked = !beforeShare;
  budgetChk.dispatchEvent('change');
  assert.equal(ed.api.S.p.meta.budgetShared, !beforeShare);

  // Métadonnées manuelles de feuille (data-sheet)
  const scaleInp = props.querySelector('[data-sheet="scale"]');
  assert.ok(scaleInp, 'champ échelle manuelle de feuille présent');
  scaleInp.value = '1:100';
  scaleInp.dispatchEvent('change');
  assert.equal(ed.api.S.p.meta.sheets[0].scale, '1:100');

  // Hauteur sous plafond (data-proj="num-height")
  const heightInp = props.querySelector('[data-proj="num-height"]');
  assert.ok(heightInp, 'champ hauteur sous plafond présent');
  heightInp.value = '3.2';
  heightInp.dispatchEvent('change');
  assert.equal(ed.api.S.p.config.wallHeight, 3.2);

  // Bannière cartouche PDF mise à jour en direct sur saisie (input)
  const clientInp = props.querySelector('[data-key="client"]');
  assert.ok(clientInp);
  clientInp.value = '';
  clientInp.dispatchEvent('input');
  const banner = props.querySelector('[data-pdf-missing]');
  assert.ok(banner, 'bannière cartouche PDF présente');
  assert.match(banner.textContent || banner.innerHTML, /client|maître|Champs vides/i);

  // Vérifications d'habitabilité peuplées dans [data-checks-list]
  const checksList = props.querySelector('[data-checks-list]');
  assert.ok(checksList && checksList.children.length >= 1, 'liste des vérifications remplie');
});

test('Onglets modernes (panelDom) : résumé Projet, onglet Dossier, barre d’état et dialogue d’infos', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true, panelDom: true });
  const props = ed.byId.get('ed-props');
  const lib = ed.byId.get('ed-library');
  const dossier = ed.byId.get('ed-dossier-pane');
  const metrics = ed.byId.get('ed-status-metrics');

  // Mode résumé dans Inspecteur quand ed-dossier-pane existe
  assert.match(props.innerHTML, /ed-inspector-summary/);
  assert.match(metrics.textContent, /m² hab\. · \d+ pièces? · \d+ murs?/);

  // Bouton Cartouche PDF bascule vers l'onglet Dossier et peuple ed-dossier-pane
  const btnDossier = ed.byId.get('btn-open-dossier-tab');
  assert.ok(btnDossier);
  btnDossier.click();
  assert.equal(ed.api.S.panelTab, 'dossier');
  assert.equal(props.classList.contains('hidden'), true);
  assert.equal(dossier.classList.contains('hidden'), false);
  assert.equal(lib.classList.contains('hidden'), true);
  assert.match(dossier.innerHTML, /data-sheet="title"/, 'l’onglet Dossier rend projectPanel complet');

  // Basculer sur l'outil mobilier active automatiquement l'onglet Mobilier, puis quitter revient sur Inspecteur
  ed.api.setTool('furniture');
  assert.equal(ed.api.S.panelTab, 'furniture');
  assert.equal(lib.classList.contains('hidden'), false);
  ed.api.setTool('select');
  assert.equal(ed.api.S.panelTab, 'inspect');
  assert.equal(props.classList.contains('hidden'), false);

  // Dialogue Informations du projet (openProjectInfoDialog)
  ed.api.openProjectInfoDialog();
  const dlg = ed.byId.get('dlg-project-info');
  const body = ed.byId.get('dlg-project-info-body');
  assert.equal(dlg.open, true);
  assert.match(body.innerHTML, /id="dlg-proj-rng-opacity"/, 'le dialogue utilise le préfixe dlg-proj-');
  assert.doesNotMatch(body.innerHTML, /<h3>Projet<\/h3>/, 'le dialogue ne répète pas le titre Projet');
});

test('Inspecteur : sélection d’un mur, d’une porte et barre d’actions rapide (ed-quick-bar)', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true, panelDom: true });
  const props = ed.byId.get('ed-props');
  const qb = ed.byId.get('ed-quick-bar');

  // Basculer d'abord sur Dossier : sélectionner un élément doit ramener sur Inspecteur
  ed.api.setPanelTab('dossier');
  const wall = ed.api.S.p.walls[0];
  ed.api.select({ kind: 'wall', obj: wall });
  assert.equal(ed.api.S.panelTab, 'inspect', 'sélectionner un élément ramène sur l’onglet Inspecteur');
  assert.match(props.innerHTML, /<h3>Mur<\/h3>/);
  assert.equal(qb.hidden, false, 'la barre rapide s’affiche pour un mur');

  // Changement type ext → int adapte automatiquement l'épaisseur à 0.15 m
  const typeSel = props.querySelector('[data-key="type"]');
  assert.ok(typeSel);
  const nextType = wall.type === 'ext' ? 'int' : 'ext';
  typeSel.value = nextType;
  typeSel.dispatchEvent('change');
  assert.equal(wall.type, nextType);
  assert.equal(wall.thick, nextType === 'ext' ? 0.25 : 0.15);

  // Action rapide sur le mur : bascule mur ext / cloison
  const toggleBtn = findNodes(qb, n => n.tagName === 'BUTTON' && /Passer en/.test(n.textContent))[0];
  assert.ok(toggleBtn, 'bouton de bascule mur ext / cloison dans la barre rapide');
  const beforeToggle = wall.type;
  toggleBtn.click();
  assert.notEqual(wall.type, beforeToggle);

  // Sélection d'une porte : champs gonds, sens, entrée principale + barre rapide Gonds / Sens
  const doorWall = ed.api.S.p.walls.find(w => w.openings.some(o => o.type === 'door'));
  const door = doorWall.openings.find(o => o.type === 'door');
  ed.api.select({ kind: 'opening', obj: door, wall: doorWall });
  assert.match(props.innerHTML, /<h3>Porte<\/h3>/);
  assert.ok(props.querySelector('[data-key="hinge"]'));
  assert.ok(props.querySelector('[data-key="side"]'));
  const prevHinge = door.hinge || 'start';
  const prevSide = door.side || 1;
  const hingeBtn = findNodes(qb, n => n.tagName === 'BUTTON' && /Gonds/.test(n.textContent))[0];
  const sideBtn = findNodes(qb, n => n.tagName === 'BUTTON' && /Sens/.test(n.textContent))[0];
  assert.ok(hingeBtn && sideBtn);
  hingeBtn.click();
  sideBtn.click();
  assert.notEqual(door.hinge, prevHinge);
  assert.equal(door.side, -prevSide);
});

test('Inspecteur : pièce (rectangle et polygone), ajustement aux murs, colonne, trémie, auvent et meuble', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true, furniture2d: true, panelDom: true });
  const props = ed.byId.get('ed-props');
  const S = ed.api.S;

  // Pièce rectangulaire + bouton Ajuster aux murs
  const rectRoom = S.p.rooms.find(r => !r.poly && r.bounds);
  assert.ok(rectRoom);
  ed.api.select({ kind: 'room', obj: rectRoom });
  assert.match(props.innerHTML, /<h3>Pièce<\/h3>/);
  assert.ok(ed.byId.get('btn-fit-room'), 'bouton Ajuster aux murs présent');
  ed.byId.get('btn-fit-room').click();

  // Pièce polygonale → conversion en rectangle via #btn-to-rect
  const polyRoom = { id: 'poly_test', name: 'PATIO', floorType: 'stone', habitable: false,
    poly: [[0, 0], [3, 0], [3, 2], [1, 2], [1, 1], [0, 1]],
    bounds: { xMin: 0, xMax: 3, zMin: 0, zMax: 2 } };
  S.p.rooms.push(polyRoom);
  ed.api.select({ kind: 'room', obj: polyRoom });
  assert.match(props.innerHTML, /<h3>Pièce \(polygone\)<\/h3>/);
  ed.byId.get('btn-to-rect').click();
  assert.equal(polyRoom.poly, undefined, 'conversion polygone → rectangle supprime poly');
  assert.deepEqual(JSON.parse(JSON.stringify(polyRoom.bounds)), { xMin: 0, xMax: 3, zMin: 0, zMax: 2 });

  // Colonne
  const col = { name: 'Poteau P1', x: 2, z: 2, size: 0.3, base: 0.4, capital: 0.4 };
  S.p.columns.push(col);
  ed.api.select({ kind: 'column', obj: col });
  assert.match(props.innerHTML, /<h3>Colonne \/ poteau<\/h3>/);

  // Trémie d'escalier (trop petite → note d'alerte)
  const sw = { name: 'Trémie', stairType: 'return', dir: '-x', xMin: 0, xMax: 0.5, zMin: 0, zMax: 0.5 };
  S.p.stairwells.push(sw);
  ed.api.select({ kind: 'stairwell', obj: sw });
  assert.match(props.innerHTML, /<h3>Trémie d’escalier<\/h3>/);
  assert.match(props.innerHTML, /Trémie trop petite/, 'alerte quand HouseAuto.stairFits renvoie false');

  // Auvent / pergola
  const canopy = { name: 'Pergola Sud', type: 'pergola', xMin: 0, xMax: 2, zMin: 0, zMax: 2, y: 2.8, color: '#8b6f47' };
  S.p.canopies.push(canopy);
  ed.api.select({ kind: 'canopy', obj: canopy });
  assert.match(props.innerHTML, /<h3>Pergola<\/h3>/);

  // Meuble : rotation (+15°), duplication (#btn-dup), aimantation au mur (#btn-snap-wall) et suppression
  const item = { name: 'Canapé test', model: 'sofa', x: 1, z: 1, w: 2, d: 0.9, h: 0.85, rotY: 0, elev: 0, dims: 'local' };
  S.p.furniture.push(item);
  const countBefore = S.p.furniture.length;
  ed.api.select({ kind: 'furniture', obj: item });
  assert.match(props.innerHTML, /<h3>Meuble<\/h3>/);
  ed.byId.get('btn-rot').click();
  assert.ok(Math.abs(item.rotY - Math.PI / 12) < 1e-6, 'btn-rot pivote de +15°');
  ed.byId.get('btn-dup').click();
  assert.equal(S.p.furniture.length, countBefore + 1, 'btn-dup duplique le meuble');
  assert.equal(S.sel.kind, 'furniture');
  ed.byId.get('btn-del').click();
  assert.equal(S.p.furniture.length, countBefore, 'btn-del supprime le meuble sélectionné');
});

test('Panneau caméras : liste, fraîcheur, marquage à jour et édition / réordonnancement d’une étape', () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true, panelDom: true });
  const props = ed.byId.get('ed-props');
  const S = ed.api.S;

  // Rend le parcours obsolète puis ouvre l'outil caméra
  S.p.tourPlanVersion = 'deadbeef';
  ed.api.setTool('camera');
  assert.match(props.innerHTML, /<h3>Parcours caméra<\/h3>/);
  assert.match(props.innerHTML, /Le plan a changé depuis ce parcours/);
  const keepBtn = ed.byId.get('btn-cam-keep');
  assert.ok(keepBtn, 'bouton Garder ce parcours présent quand obsolète');
  keepBtn.click();
  assert.match(props.innerHTML, /Parcours à jour avec le plan actuel/);

  // Clic sur une étape dans la liste → cameraPanel + réordonnancement ▼ Après / ▲ Avant
  const wpButtons = props.querySelectorAll('[data-wp]');
  assert.ok(wpButtons.length >= 2, 'au moins deux étapes de parcours');
  const firstWp = S.p.tourWaypoints[0];
  wpButtons[0].click();
  assert.equal(S.sel?.kind, 'camera');
  assert.equal(S.sel.obj, firstWp);
  assert.match(props.innerHTML, /<h3>Caméra 1 \//);
  ed.byId.get('btn-cam-down').click();
  assert.equal(S.p.tourWaypoints[1], firstWp, '▼ Après descend l’étape en position 2');
  ed.byId.get('btn-cam-up').click();
  assert.equal(S.p.tourWaypoints[0], firstWp, '▲ Avant remonte l’étape en position 1');
  ed.byId.get('btn-cam-list').click();
  assert.equal(S.sel, null, '← Toutes les caméras désélectionne et revient à la liste');
  assert.match(props.innerHTML, /<h3>Parcours caméra<\/h3>/);
});

test('Catalogue mobilier (ed-library) : recherche, filtres, sélection, aimant murs et meublage auto', async () => {
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true, furniture2d: true, panelDom: true });
  const lib = ed.byId.get('ed-library');
  const S = ed.api.S;

  const search = findNodes(lib, n => n.tagName === 'INPUT' && n.type === 'search')[0];
  const snapChk = findNodes(lib, n => n.tagName === 'INPUT' && n.type === 'checkbox')[0];
  assert.ok(search, 'champ de recherche mobilier présent');
  assert.ok(snapChk, 'case Aimant murs présente');

  // Filtrage par recherche : résultat trouvé puis recherche vide
  search.value = 'canapé';
  search.dispatchEvent('input');
  let itemBtns = findNodes(lib, n => n.tagName === 'BUTTON' && n.dataset.lib !== undefined);
  assert.ok(itemBtns.length >= 1, 'au moins un canapé dans le catalogue filtré');

  // Clic sur un meuble : met à jour S.libItem, remet placeRotY à 0 et active l'outil furniture
  S.placeRotY = 1.2;
  itemBtns[0].click();
  assert.equal(S.tool, 'furniture');
  assert.equal(S.placeRotY, 0);
  assert.equal(S.libItem, ed.api.FURNITURE[Number(itemBtns[0].dataset.lib)]);

  // Recherche sans résultat
  search.value = 'zzzz-inexistant';
  search.dispatchEvent('input');
  itemBtns = findNodes(lib, n => n.tagName === 'BUTTON' && n.dataset.lib !== undefined);
  assert.equal(itemBtns.length, 0);
  const emptyMsg = findNodes(lib, n => n.tagName === 'P' && /Aucun meuble/.test(n.textContent));
  assert.equal(emptyMsg.length, 1);

  // Case Aimant murs
  const beforeSnap = S.wallSnapFurniture;
  snapChk.checked = !beforeSnap;
  snapChk.dispatchEvent('change');
  assert.equal(S.wallSnapFurniture, !beforeSnap);

  // autoFurnishRooms avec fetch simulé : ajoute les meubles du niveau actif + annulable par Ctrl+Z
  const beforeFurn = S.p.furniture.length;
  let calledUrl = null;
  ed.sandbox.fetch = async url => {
    calledUrl = url;
    return {
      ok: true,
      json: async () => ({
        ok: true,
        note: '2 meubles placés.',
        furniture: [
          { name: 'Table auto', model: 'diningTable', x: 2, z: 2, w: 1.6, d: 0.9, h: 0.75, level: 0 },
          { name: 'Lit étage ignoré', model: 'bed', x: 2, z: 2, w: 2, d: 1.6, h: 0.5, level: 1 }
        ]
      })
    };
  };
  await ed.api.autoFurnishRooms();
  assert.equal(calledUrl, 'api/ai/auto-furnish');
  assert.equal(S.p.furniture.length, beforeFurn + 1, 'seul le meuble du niveau actif est ajouté');
  ed.key('KeyZ', { ctrlKey: true });
  assert.equal(S.p.furniture.length, beforeFurn, 'le meublage auto est annulable par Ctrl+Z');
});

test('Meublage relancé : remplace ses propres propositions, garde les meubles posés ou déplacés à la main', async () => {
  const { autoSignature } = require('../js/furniture2d.js');
  const ed = openEditor(demoProject('villa-serena'), { realHouseAuto: true, furniture2d: true, panelDom: true });
  const S = ed.api.S, room = S.p.rooms[0].id;
  const make = (name, x) => { const f = { name, model: 'chair', room, level: 0, x, z: 1, w: 0.5, d: 0.5, h: 0.8, rotY: 0, dims: 'local' }; f.auto = autoSignature(f); return f; };
  S.p.furniture.splice(0, S.p.furniture.length, make('Proposé', 1), { ...make('Déplacé', 2), x: 2.5 }, { ...make('Manuel', 3), auto: undefined });
  ed.sandbox.fetch = async () => ({ ok: true, json: async () => ({ ok: true, furniture: [make('Nouveau', 1.2)] }) });
  for (const target of [room, null]) {
    await ed.api.autoFurnishRooms(target);
    assert.deepEqual([...S.p.furniture].map(f => f.name), ['Déplacé', 'Manuel', 'Nouveau']);
    assert.deepEqual([...ed.api.toProjectJson().furniture].map(f => f.name), ['Déplacé', 'Manuel', 'Nouveau'], 'enregistrés avec le projet');
  }
});
