// Export du project.json (js/editorExport.js), testé seul avec un état d'éditeur minimal.
const test = require('node:test');
const assert = require('node:assert/strict');
const EditorExport = require('../js/editorExport.js');
const EditorGeometry = require('../js/editorGeometry.js');

function exporter(p, extra = {}) {
  const S = { p, extras: null, keepExtras: false, ...extra };
  const items = key => p[key] || [];
  return EditorExport.create({
    S, allLevelItems: items, polyBounds: EditorGeometry.polyBounds, r2: EditorGeometry.r2,
    levelMeta: level => ({ id: level, name: level ? `Étage ${level}` : 'Rez-de-chaussée', elevation: level * 3 }),
    CostEstimate: { projectSettings: (_, estimate) => ({ ...estimate, normalized: true }) }
  }).toProjectJson;
}

const base = () => ({
  meta: { name: 'Villa test', slug: 'villa-test', architect: 'Atelier', phase: '', secret: 'jamais exporté' },
  config: { wallHeight: 2.8, roofStyle: 'hip', planImage: { url: 'data:image/png;base64,AAAA', pxPerMeter: 40, originPx: [1, 2], calibrated: 1 } },
  walls: [{ from: [0, 0], to: [5, 0], thick: 0.2, type: 'ext', level: 0, openings: [
    { type: 'window', at: 3.456, w: 1, h: 1.2, sill: 0.9 },
    { type: 'door', at: 1.2, w: 0.9, h: 2.1 }
  ] }],
  rooms: [{ id: 'r', name: 'R', level: 0, poly: [[0, 0], [5, 0], [5, 4]], floorType: 'tiles', habitable: 1 }],
  furniture: [{ name: 'Chaise', level: 0, x: 1, z: 1, w: 0.4, d: 0.4, h: 0.85, elev: 0.005 }]
});

test('Métadonnées : champs prévus seulement, vides omis, horodatage fourni', () => {
  const out = exporter(base())('2026-12-01T00:00:00.000Z');
  assert.equal(out.meta.updated, '2026-12-01T00:00:00.000Z');
  assert.equal(out.meta.architect, 'Atelier');
  assert.equal(out.meta.phase, undefined, 'champ vide omis');
  assert.equal(out.meta.secret, undefined, 'champ inconnu jamais exporté');
  assert.equal(out.meta.clientVisible, false);
  assert.equal(out.config.floorHeight, 3, 'hauteur d’étage par défaut');
  assert.equal(out.config.roofStyle, 'hip');
});

test('Murs : ouvertures triées le long du mur, portes complétées', () => {
  const [wall] = exporter(base())('x').walls;
  assert.deepEqual(wall.openings.map(o => o.type), ['door', 'window']);
  assert.equal(wall.openings[1].at, 3.46, 'position arrondie au centimètre');
  assert.equal(wall.openings[0].hinge, 'start');
  assert.equal(wall.openings[0].side, 1);
  assert.equal(wall.openings[0].sill, 0);
});

test('Pièces : emprise calculée depuis le polygone ; mobilier : élévation → hauteur y', () => {
  const out = exporter(base())('x');
  assert.deepEqual(out.rooms[0].bounds, { xMin: 0, xMax: 5, zMin: 0, zMax: 4 });
  assert.equal(out.rooms[0].habitable, true);
  assert.equal(out.furniture[0].y, 0.43);
  assert.equal(out.furniture[0].elev, undefined);
});

test('Image du plan jamais exportée en data: ; estimation normalisée ; parcours seulement s’il a 2 étapes', () => {
  const p = base();
  p.estimate = { standing: 'haut' };
  p.tourWaypoints = [{ pos: [0, 1.65, 0], look: [1, 1.3, 0], fov: 60 }];
  let out = exporter(p)('x');
  assert.deepEqual(out.config.planImage, { url: '', pxPerMeter: 40, originPx: [1, 2], calibrated: true });
  assert.deepEqual(out.estimate, { standing: 'haut', normalized: true });
  assert.equal(out.tourWaypoints, undefined, 'une seule étape : pas de parcours');
  p.tourWaypoints.push({ pos: [2, 1.65, 0], look: [3, 1.3, 0], fov: 60 });
  p.tourPlanVersion = 'abcd1234';
  out = exporter(p)('x');
  assert.equal(out.tourWaypoints.length, 2);
  assert.equal(out.tourPlanVersion, 'abcd1234');
});

test('L’export ne modifie pas l’état de l’éditeur', () => {
  const p = base();
  const before = JSON.stringify(p);
  exporter(p)('x');
  assert.equal(JSON.stringify(p), before);
});
