const assert = require('node:assert/strict');
const { test } = require('node:test');
const Furniture2D = require('../js/furniture2d.js');
const { openEditor } = require('./helpers/editorHarness.cjs');

const wall = (level = 0, openings = []) => ({
  from: [0, 0], to: [8, 0], thick: 0.15, level, openings
});
const sofa = { name: 'Canapé', model: 'sofa', w: 2, d: 0.8, h: 0.8, level: 0 };

test('L’aimant utilise un seuil commun et ignore les murs des autres niveaux', () => {
  assert.equal(Furniture2D.WALL_SNAP_DISTANCE, 0.48);
  assert.equal(Furniture2D.snapFurnitureToWall({ x: 4, z: 0.5 }, sofa, [wall(1)]), null);
  assert.ok(Furniture2D.snapFurnitureToWall({ x: 4, z: 0.5 }, sofa, [wall(0)]));
});

test('La prévisualisation du catalogue aimante sur le niveau actif, pas sur le RDC implicite', () => {
  const project = {
    meta: { name: 'Aimant étage' }, config: { wallHeight: 2.8, floorHeight: 3 },
    walls: [
      { from: [0, 0], to: [8, 0], thick: 0.15, level: 0, openings: [] },
      { from: [0, 0], to: [0, 8], thick: 0.15, level: 1, openings: [] },
      { from: [0, 8], to: [8, 8], thick: 0.15, level: 1, openings: [] },
      { from: [8, 8], to: [8, 0], thick: 0.15, level: 1, openings: [] }
    ],
    rooms: [{ id: 'etage', name: 'Séjour', level: 1,
      bounds: { xMin: 0.2, xMax: 7.8, zMin: 0.2, zMax: 7.8 } }],
    columns: [], canopies: [], stairwells: [], furniture: []
  };
  const ed = openEditor(project, { furniture2d: true });
  ed.api.switchLevel(1);
  ed.api.S.libItem = { ...sofa };
  ed.api.setTool('furniture');
  ed.click(0.5, 4);
  const placed = ed.api.S.p.furniture[0];
  assert.equal(placed.level, 1);
  assert.ok(Math.abs(Math.abs(placed.rotY) - Math.PI / 2) < 0.001,
    'le preview utilise le mur de l’étage actif même si l’article du catalogue n’a pas de niveau');
  assert.ok(placed.x > 0.4 && placed.x < 0.6, 'le meuble est posé contre le mur de l’étage');
});

test('L’aimantation réserve les ouvertures et respecte at: 0', () => {
  const doorway = wall(0, [{ type: 'door', at: 4, w: 0.9, level: 0 }]);
  assert.equal(Furniture2D.snapFurnitureToWall({ x: 4, z: 0.5 }, sofa, [doorway]), null,
    'un meuble large n’est pas projeté au travers d’une porte');

  const edgeDoor = wall(0, [{ type: 'door', at: 0, w: 1.2, level: 0 }]);
  const hit = Furniture2D.snapFurnitureToWall({ x: 0.4, z: 0.5 }, { ...sofa, w: 0.6 }, [edgeDoor]);
  assert.ok(hit, 'un segment plein voisin reste aimantable');
  const centerAlongWall = Math.max(0, Math.min(8, hit.x));
  assert.ok(centerAlongWall >= 0.92 - 0.02, `l’empreinte reste hors de la porte en bout de mur (${centerAlongWall})`);
});

test('L’outil de pose et le déplacement utilisent le seuil partagé sans déplacer un meuble dans une baie', () => {
  const project = {
    meta: { name: 'Snap' }, config: { wallHeight: 2.8, floorHeight: 3 },
    walls: [
      { ...wall(0, [{ type: 'open', at: 4, w: 1.4 }]), from: [0, 0], to: [8, 0] },
      { from: [8, 0], to: [8, 6], thick: 0.25, level: 0, openings: [] },
      { from: [8, 6], to: [0, 6], thick: 0.25, level: 0, openings: [] },
      { from: [0, 6], to: [0, 0], thick: 0.25, level: 0, openings: [] }
    ],
    rooms: [{ id: 'r', name: 'Séjour', level: 0, bounds: { xMin: 0.1, xMax: 7.9, zMin: 0.1, zMax: 5.9 } }],
    furniture: []
  };
  const ed = openEditor(project, { furniture2d: true });
  ed.api.S.libItem = { ...sofa };
  ed.api.setTool('furniture');
  ed.click(4, 0.5);
  assert.equal(ed.api.S.p.furniture.length, 1);
  assert.ok(Math.abs(ed.api.S.p.furniture[0].z - 0.5) < 0.03,
    'la pose reste au curseur quand l’ouverture rend le mur non aimantable');
});
