const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const RenderStudio = require('../js/renderStudio.js');

const project = {
  config: { floorHeight: 3, wallHeight: 2.8 },
  walls: [
    { from: [-5, -2], to: [5, -2] }, { from: [5, -2], to: [5, 2] },
    { from: [5, 2], to: [-5, 2] }, { from: [-5, 2], to: [-5, -2] }
  ],
  rooms: [{ id: 'salon', name: 'Séjour', habitable: true, level: 0, area: 40,
    bounds: { xMin: -5, xMax: 5, zMin: -2, zMax: 2 } }]
};

test('Le cadre canonique partage centre, marge et emprise carrée du plan 2D', () => {
  const frame = RenderStudio.canonicalFrame(project);
  assert.equal(frame.cx, 0);
  assert.equal(frame.cz, 0);
  assert.equal(frame.size, 14, 'minimum feuille 14 m et marge déterministe');
  assert.equal(frame.xMin, -7);
  assert.equal(frame.xMax, 7);
  assert.equal(frame.zMin, -7);
  assert.equal(frame.zMax, 7);
  const presentation = fs.readFileSync(path.join(__dirname, '../js/presentationPlan.js'), 'utf8');
  assert.match(presentation, /RenderStudio\.canonicalFrame\(HOUSE_DATA\)/);
});

test('Les vues canoniques utilisent le centre du cadre partagé sans perdre le ratio 16:9', () => {
  const frame = RenderStudio.canonicalFrame(project);
  const cameras = RenderStudio.canonicalCameras(project);
  assert.ok(cameras.length >= 3);
  assert.ok(cameras.every(camera => camera.aspectRatio === '16:9'));
  const facade = cameras.find(camera => camera.id === 'facade');
  const aerial = cameras.find(camera => camera.id === 'vue-aerienne');
  assert.deepEqual(facade.look, [frame.cx, facade.look[1], frame.cz]);
  assert.deepEqual(aerial.look, [frame.cx, aerial.look[1], frame.cz]);
});

test('Le cadre peut être dérivé d’une pièce polygonale sans bounds rectangulaires', () => {
  const frame = RenderStudio.canonicalFrame({
    walls: [], rooms: [{ poly: [[2, 1], [10, 1], [10, 3], [4, 3], [4, 8], [2, 8]] }]
  });
  assert.equal(frame.cx, 6);
  assert.equal(frame.cz, 4.5);
  assert.ok(frame.size >= 10.5);
});
