// Cinématique de la visite : raccords sans saut, amortissement indépendant de la cadence, regard anticipé.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const THREE = require('../assets/vendor/three/three.min.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'scrollTour.js'), 'utf8');
const HOUSE_DATA = {
  config: { elevationEnd: 0.25 }, rooms: [], totals: { habitableLabel: '' },
  tourWaypoints: [
    { pos: [0, 20, 1], look: [0, 0, 0], fov: 26 }, { pos: [5, 10, 15], look: [5, 2, 5], fov: 38 },
    { pos: [5, 1.65, 10], look: [5, 1.5, 4], fov: 56 }, { pos: [5, 1.65, 4], look: [9, 1.5, 4], fov: 62 },
    { pos: [9, 1.65, 4], look: [9, 1.5, 0], fov: 60 }, { pos: [12, 14, 16], look: [5, 2, 5], fov: 44 }
  ]
};
const context = { window: {}, THREE, HOUSE_DATA };
vm.runInNewContext(source, context);
const { ScrollTour, CameraBlend } = context.window;
const camera = () => new THREE.PerspectiveCamera(45, 1.6, 0.1, 100);
const tourOf = cam => new ScrollTour({ camera: cam, setElevation() {}, levelOffset: () => 0 });

test('Raccord : part exactement de la vue affichée, arrive sur la pose du mode, sans à-coup', () => {
  const cam = camera(), blend = new CameraBlend();
  cam.position.set(12, 14, 16); cam.lookAt(5, 2, 5);
  const start = cam.position.clone();
  blend.begin(cam);
  let previous = start.clone(), largest = 0, frames = 0;
  while (blend.active && frames < 600) {
    cam.position.set(5, 1.6, 4); cam.lookAt(9, 1.5, 4); cam.fov = 65; // pose imposée par le nouveau mode
    blend.apply(cam, 1 / 60);
    const moved = cam.position.distanceTo(previous);
    if (!frames) assert.ok(moved < 0.01, `premier cadre : ${moved} m`);
    largest = Math.max(largest, moved);
    previous = cam.position.clone();
    frames++;
  }
  assert.ok(cam.position.distanceTo(new THREE.Vector3(5, 1.6, 4)) < 1e-9);
  assert.equal(cam.fov, 65);
  assert.ok(largest < start.distanceTo(cam.position) * 0.05, 'aucun cadre ne parcourt plus de 5 % du trajet');
  assert.ok(frames / 60 <= 1.85);
});

test('Raccord : la marche garde sa vraie position pendant le glissement', () => {
  const cam = camera(), blend = new CameraBlend();
  cam.position.set(0, 10, 0);
  blend.begin(cam);
  cam.position.set(3, 1.6, 3);
  for (let i = 0; i < 200; i++) { blend.restore(cam); cam.position.x += 0.01; blend.apply(cam, 1 / 60); } // un pas par cadre
  assert.ok(Math.abs(cam.position.x - 5) < 1e-6, String(cam.position.x));
});

test('Amortissement : même arrivée à 30, 60 et 144 images par seconde', () => {
  const after = fps => {
    const cam = camera(), tour = tourOf(cam);
    tour.update(0.3);
    for (let i = 0; i < fps; i++) tour.update(0.3 + 0.2 * (i + 1) / fps, { dt: 1 / fps, smooth: true });
    return cam.position.clone();
  };
  const reference = after(60);
  for (const fps of [30, 144]) assert.ok(after(fps).distanceTo(reference) < 0.12, `${fps} i/s : ${after(fps).distanceTo(reference)}`);
});

test('Amortissement : un long gel de l’onglet ne provoque pas de saut', () => {
  const cam = camera(), tour = tourOf(cam);
  tour.update(0.3);
  const before = cam.position.clone();
  tour.update(0.9, { dt: 30, smooth: true });
  assert.ok(cam.position.distanceTo(before) < tour.samplePose(0.9).pos.distanceTo(before) * 0.6);
});

test('Regard anticipé : le regard tourne en avance en mouvement et la pose finale est exacte', () => {
  const heading = lead => {
    const cam = camera(), tour = tourOf(cam);
    tour.update(0.5);
    for (let i = 1; i <= 60; i++) { if (!lead) { tour._speed = 0; tour._lastP = 0.5 + 0.1 * i / 60; } tour.update(0.5 + 0.1 * i / 60, { dt: 1 / 60, smooth: true }); }
    return { cam, tour };
  };
  const target = p => { const t = tourOf(camera()); return t.samplePose(p).look.clone(); };
  const led = heading(true), plain = heading(false);
  assert.ok(led.tour._smoothLook.distanceTo(target(0.62)) < plain.tour._smoothLook.distanceTo(target(0.62)));
  for (let i = 0; i < 240; i++) led.tour.update(0.6, { dt: 1 / 60, smooth: true });
  assert.ok(led.tour._smoothLook.distanceTo(target(0.6)) < 1e-3);
});
