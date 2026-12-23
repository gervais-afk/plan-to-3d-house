// Film rendu image par image (js/filmExport.js) : instants exacts, reprise identique, réglages rendus au visiteur.
const test = require('node:test');
const assert = require('node:assert/strict');
const FilmExport = require('../js/filmExport.js');

/** Scène simulée : la « photo » est l'état amorti de la caméra au moment du dessin. */
function studio() {
  const drawn = [], log = { alpha: [] };
  const context = { set globalAlpha(v) { log.alpha.push(v); }, drawImage() {} };
  global.document = { createElement: () => ({ getContext: () => context, toDataURL: () => JSON.stringify(drawn.at(-1)) }) };
  const canvas = { style: { objectFit: '' } };
  const hs = {
    quality: 'normal', _windTime: 42, camera: { aspect: 1 }, resized: 0,
    renderer: { domElement: canvas, getPixelRatio: () => 1.5, setPixelRatio(v) { this.ratio = v; }, setSize(w, h) { this.size = [w, h]; } },
    setQuality(q) { this.quality = q; }, updateRealism(dt) { this._windTime += dt; }, updateTechnicalAnimations() {}, setCeilingsVisible() {},
    onResize() { this.resized++; }, render() { drawn.push({ x: +tour.x.toFixed(9), wind: +this._windTime.toFixed(6) }); }
  };
  const tour = { x: null, resetSmoothing() { this.x = null; }, update(p, { dt }) { this.x = this.x === null || !dt ? p : this.x + (p - this.x) * (1 - Math.exp(-5 * dt)); this.p = p; } };
  const camera = options => FilmExport.camera({ hs, tour, indoors: () => false, width: 1280, height: 720, fps: 30, seconds: 2, ...options });
  return { hs, tour, drawn, log, camera };
}

test('Nombre exact d’images, dernière image à la fin du parcours', () => {
  assert.equal(FilmExport.frameCount(52, 30), 1560);
  assert.equal(FilmExport.frameCount(72, 60), 4320);
  const { camera, tour, drawn } = studio(), film = camera();
  assert.equal(film.frames, 60);
  for (let k = 0; k < 60; k++) film.render(k);
  assert.equal(drawn.length, 60);
  assert.equal(tour.p, 1);
  assert.equal(drawn[30].wind, 1, 'le vent suit l’horloge du film, pas celle du poste');
});

test('Reprise : les images suivantes sont identiques à un rendu d’un seul tenant', () => {
  for (const blur of [false, true]) {
    const whole = studio(), a = whole.camera({ blur }), expected = Array.from({ length: 60 }, (_, k) => a.render(k));
    const resumed = studio(), b = resumed.camera({ blur });
    for (let k = 0; k < 37; k++) b.skip(k);
    assert.equal(resumed.drawn.length, 0, 'rien n’est redessiné');
    assert.deepEqual(Array.from({ length: 23 }, (_, i) => b.render(37 + i)), expected.slice(37));
  }
});

test('Flou de mouvement : quatre instants moyennés dans la demi-durée de l’image', () => {
  assert.deepEqual(FilmExport.sampleTimes(3, 30, false), [0.1]);
  const times = FilmExport.sampleTimes(3, 30, true);
  assert.equal(times.length, 4);
  assert.ok(times.every((t, i) => t >= 0.1 && t < 0.1 + 0.5 / 30 && (!i || t > times[i - 1])));
  const { camera, log } = studio();
  camera({ blur: true }).render(0);
  assert.deepEqual(log.alpha, [1, 1 / 2, 1 / 3, 1 / 4], 'poids égaux');
});

test('Fin ou interruption : la visite retrouve ses réglages, et la perte du contexte arrête le film', () => {
  const { hs, camera } = studio(), film = camera();
  assert.equal(hs.quality, 'high'); assert.equal(hs.fixedSize, true); assert.deepEqual(hs.renderer.size, [1280, 720]);
  film.render(0);
  hs.contextLost = true;
  assert.throws(() => film.render(1), /carte graphique/);
  film.release();
  assert.equal(hs.quality, 'normal'); assert.equal(hs.fixedSize, false); assert.equal(hs._windTime, 42);
  assert.equal(hs.renderer.ratio, 1.5); assert.equal(hs.camera.aspect, 1); assert.equal(hs.resized, 1);
});

test('Reprise proposée seulement si la maison et son aspect sont inchangés', () => {
  const project = { tourWaypoints: [], walls: [{ from: [0, 0] }], config: {} }, colour = hex => ({ color: { getHexString: () => hex } });
  const scene = { solarTarget: 10, nightTarget: 0, pbrMaterials: [colour('ffffff')] };
  const base = FilmExport.signature(project, scene, 'cinema');
  assert.equal(FilmExport.signature(structuredClone(project), { ...scene }, 'cinema'), base);
  for (const other of [[{ ...project, walls: [] }, scene, 'cinema'], [project, { ...scene, solarTarget: 18 }, 'cinema'], [project, scene, 'fluide'], [project, { ...scene, pbrMaterials: [colour('aa0000')] }, 'cinema']]) {
    assert.notEqual(FilmExport.signature(...other), base);
  }
});
