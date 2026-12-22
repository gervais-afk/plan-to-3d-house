const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const project = require('../projects/residence-verandas/project.json');
// La visite libre s'appuie sur la géométrie d'escalier commune (HouseAuto, projectLoader.js).
const context = { HOUSE_DATA: project, THREE: {}, console, Math, JSON };
context.window = context;
vm.createContext(context);
for (const file of ['levelHeights.js', 'houseDataCore.js', 'projectLoader.js', 'doorGeometry.js', 'walkController.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), context, { filename: file });
}
const WalkController = context.window.WalkController;
const stairs = project.stairwells[0];
const width = (stairs.zMax - stairs.zMin - 0.12) / 2;
const turn = stairs.xMin + 0.84;
const start = stairs.xMax;
const tread = (start - turn) / 8;
const front = stairs.zMax - width / 2;
const back = stairs.zMin + width / 2;
const controller = Object.assign(Object.create(WalkController.prototype), { walkFloorHeight: project.config.floorHeight, playerRadius: 0.25 });

function near(actual, expected) {
  assert.ok(actual !== null && Math.abs(actual.y - expected) < 1e-8, `${actual?.y} ≠ ${expected}`);
}

test('Visite libre : hauteur progressive des 16 marches, palier et descente', () => {
  for (let i = 0; i < 8; i++) {
    const firstX = start - (i + 0.5) * tread;
    near(controller.stairFloorAt(firstX, front), (i + 1) * project.config.floorHeight / 16);
    const returnX = turn + (i + 0.5) * tread;
    near(controller.stairFloorAt(returnX, back), (9 + i) * project.config.floorHeight / 16);
  }
  near(controller.stairFloorAt((stairs.xMin + turn) / 2, (stairs.zMin + stairs.zMax) / 2), project.config.floorHeight / 2);
  assert.equal(controller.stairFloorAt(start + 0.6, front), null);
});

test('La hauteur des yeux reste à 1,59 m et la marge de collision à 25 cm', () => {
  const source = fs.readFileSync(path.join(__dirname, '../js/walkController.js'), 'utf8');
  assert.equal((source.match(/this\.eyeHeight\s*=\s*1\.59/g) || []).length, 2, 'constructeur et démarrage libre');
  assert.match(source, /this\.playerRadius\s*=\s*0\.25/);
});

test('Le balancement de tête reste limité à deux centimètres', () => {
  const source = fs.readFileSync(path.join(__dirname, '../js/walkController.js'), 'utf8');
  assert.match(source, /Math\.sin\(this\.stepTimer\)\s*\*\s*0\.02/);
  assert.match(source, /this\.currentFloorY\s*\+=\s*\(this\.targetFloorY\s*-\s*this\.currentFloorY\)/);
});

test('Visite libre : collisions OBB tournées avec le mobilier, filtrées par hauteur d’étage', () => {
  const obstacles = WalkController.buildFurnitureColliders({
    config: { floorHeight: 3 },
    furniture: [
      { model: 'sofa', level: 0, x: 0, z: 0, w: 2, d: 0.2, h: 0.8, rotY: Math.PI / 2, dims: 'local' },
      { model: 'rug', level: 0, x: 0, z: 0, w: 3, d: 3, h: 0.02 },
      { model: 'wardrobe', level: 1, x: 4, z: 4, w: 1, d: 0.6, h: 2.1 }
    ]
  });
  assert.equal(obstacles.length, 2, 'les tapis ne deviennent pas des obstacles');
  assert.equal(WalkController.circleIntersectsOrientedBox({ x: 0, z: 0.9 }, obstacles[0], 0.25), true);
  assert.equal(WalkController.circleIntersectsOrientedBox({ x: 0.9, z: 0 }, obstacles[0], 0.25), false,
    'la rotation du canapé n’est pas approximée par une boîte AABB');
  assert.equal(WalkController.collidesWithFurniture({ x: 0, z: 0 }, 0, 1.72, 0.25, obstacles), true);
  assert.equal(WalkController.collidesWithFurniture({ x: 4, z: 4 }, 0, 1.72, 0.25, obstacles), false,
    'un meuble d’étage n’obstrue pas le RDC');
  assert.equal(WalkController.collidesWithFurniture({ x: 4, z: 4 }, 3, 1.72, 0.25, obstacles), true);
});

test('Visite libre : le vantail ouvert est un obstacle OBB sur son niveau uniquement', () => {
  const obstacles = WalkController.buildDoorColliders({
    config: { floorHeight: 3 },
    walls: [{ from: [0, 0], to: [6, 0], type: 'int', level: 1,
      openings: [{ type: 'door', at: 0, w: 0.9, h: 2.1, hinge: 'start', side: -1 }] }]
  });
  assert.equal(obstacles.length, 1);
  assert.equal(obstacles[0].level, 1);
  assert.equal(obstacles[0].baseY, 3);
  assert.ok(Number.isFinite(obstacles[0].rotY));
  assert.equal(WalkController.collidesWithFurniture({ x: obstacles[0].x, z: obstacles[0].z }, 0, 1.72, 0.25, obstacles), false);
  assert.equal(WalkController.collidesWithFurniture({ x: obstacles[0].x, z: obstacles[0].z }, 3, 1.72, 0.25, obstacles), true);
});
