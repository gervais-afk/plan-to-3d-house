const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const context = { console };
context.window = context;
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/scene.js'), 'utf8'), context, { filename: 'scene.js' });
const HouseScene = context.HouseScene;

function simulate(frameDt, steps) {
  const scene = Object.create(HouseScene.prototype);
  const roof = { position: { y: 0 }, userData: { explodable: true, explodeBaseY: 2 } };
  const slab = { position: { y: 0 }, scale: { z: 1 }, userData: { room: { level: 1 }, baseY: 3, nominalHeight: 0.18 } };
  scene.explodedTarget = 1;
  scene.exploded = 0;
  scene.elevationProgress = 1;
  scene.canopyGroup = { children: [roof] };
  scene.slabMeshes = [slab];
  for (let i = 0; i < steps; i++) scene.updateTechnicalAnimations(frameDt);
  return { exploded: scene.exploded, roofY: roof.position.y, slabY: slab.position.y };
}

test('Animations techniques : la maquette explose à la même vitesse à 30 et 60 FPS', () => {
  const at30 = simulate(1 / 30, 30);
  const at60 = simulate(1 / 60, 60);
  assert.ok(Math.abs(at30.exploded - at60.exploded) < 1e-10);
  assert.ok(Math.abs(at30.roofY - at60.roofY) < 1e-10);
  assert.ok(Math.abs(at30.slabY - at60.slabY) < 1e-10);
  assert.ok(at30.exploded > 0.99);
});

test('Rendus de visite et capture vidéo transmettent leur delta temporel aux animations', () => {
  const scene = fs.readFileSync(path.join(__dirname, '../js/scene.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../js/app.js'), 'utf8');
  assert.match(scene, /render\(dt = 1 \/ 60\)[\s\S]*?updateTechnicalAnimations\(dt\)/);
  assert.match(app, /houseScene\.render\(frameDt\)/);
  assert.match(app, /houseScene\.render\(dt\)/);
  const realism = fs.readFileSync(path.join(__dirname, '../js/realism.js'), 'utf8');
  assert.match(realism, /1 - Math\.exp\(-14 \* delta\)/, 'l’interpolation solaire dépend du temps, pas du nombre d’images');
});
