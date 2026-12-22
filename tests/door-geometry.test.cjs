const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const DoorGeometry = require('../js/doorGeometry.js');

const wall = { from: [0, 0], to: [6, 0], type: 'int' };

test('Géométrie de porte : la paumelle et le sens d’ouverture déterminent le pivot 3D', () => {
  const start = DoorGeometry.leafPose(wall, { at: 3, w: 0.9, h: 2.1, hinge: 'start', side: 1 });
  assert.deepEqual(start.hinge, { x: 2.55, z: 0 });
  assert.equal(start.angleDegrees, 70);
  assert.ok(start.center.x > start.hinge.x && start.center.z > start.hinge.z);
  assert.ok(Number.isFinite(start.rotationY));

  const reverse = DoorGeometry.leafPose(wall, { at: 3, w: 0.9, h: 2.1, hinge: 'end', side: -1 });
  assert.deepEqual(reverse.hinge, { x: 3.45, z: 0 });
  assert.ok(reverse.center.x < reverse.hinge.x && reverse.center.z < reverse.hinge.z);
});

test('Géométrie de porte : at: 0 est préservé et l’entrée principale s’ouvre à 92°', () => {
  const entryWall = { ...wall, type: 'ext' };
  const pose = DoorGeometry.leafPose(entryWall, { at: 0, w: 1.05, h: 2.15, hinge: 'start', side: -1 });
  assert.equal(pose.at, 0);
  assert.deepEqual(pose.hinge, { x: 0, z: 0 });
  assert.equal(pose.angleDegrees, 92);
  assert.ok(pose.center.z < 0, 'le côté B est respecté');
  assert.equal(DoorGeometry.openingAt(wall, { pos: 0.5 }, 6), 3);
});

test('La feuille est enfant d’un pivot positionné à la paumelle, et non un mesh flottant', () => {
  const scene = fs.readFileSync(path.join(__dirname, '../js/scene.js'), 'utf8');
  assert.match(scene, /const pivot = new THREE\.Group\(\)/);
  assert.match(scene, /pivot\.position\.set\(hinge\.x, levelY, hinge\.z\)/);
  assert.match(scene, /pivot\.rotation\.y = pose\.rotationY/);
  assert.match(scene, /pivot\.add\(leaf\)/);
  assert.equal(DoorGeometry.leafPose({ from: [0, 0], to: [0, 0] }, { at: 0, w: 0.8 }), null);
});
