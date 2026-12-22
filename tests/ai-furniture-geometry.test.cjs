const assert = require('node:assert/strict');
const { test } = require('node:test');
const { computeSmartRoomFurniture, existingFurnitureForRoom } = require('../server/routes/ai');
const Geometry = require('../server/furnitureGeometry');

function independentPointInPolygon(poly, x, z) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function assertFootprintInside(item, room) {
  const poly = room.poly;
  const corners = Geometry.footprint(item);
  assert.ok(corners, `${item.name}: empreinte valide`);
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i], b = corners[(i + 1) % corners.length];
    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      assert.ok(independentPointInPolygon(poly, x, z) || poly.some((p, j) => {
        const q = poly[(j + 1) % poly.length];
        const cross = (x - p[0]) * (q[1] - p[1]) - (z - p[1]) * (q[0] - p[0]);
        return Math.abs(cross) < 1e-7 && (x - p[0]) * (x - q[0]) + (z - p[1]) * (z - q[1]) <= 1e-7;
      }), `${item.name}: point (${x.toFixed(2)}, ${z.toFixed(2)}) hors du polygone`);
    }
  }
}

function blockersOverlap(items) {
  const blocking = items.filter(Geometry.isWalkBlocking);
  for (let i = 0; i < blocking.length; i++) for (let j = i + 1; j < blocking.length; j++) {
    if (Geometry.overlapsOrientedBoxes(blocking[i], blocking[j])) return [blocking[i], blocking[j]];
  }
  return null;
}

test('Meublage d’une pièce ciblée : seuls les meubles remplacés sont retirés des obstacles existants', () => {
  const room = { id: 'salon', level: 0, bounds: { xMin: 0, xMax: 5, zMin: 0, zMax: 5 } };
  const project = { furniture: [
    { name: 'Ancien salon', room: 'salon', level: 0, x: 2, z: 2, w: 1, d: 1, h: 0.8 },
    { name: 'Sans étiquette', level: 0, x: 3, z: 2, w: 1, d: 1, h: 0.8 },
    { name: 'Autre pièce', room: 'chambre', level: 0, x: 8, z: 8, w: 1, d: 1, h: 0.8 },
    { name: 'Autre étage', room: 'salon', level: 1, x: 2, z: 2, w: 1, d: 1, h: 0.8 }
  ] };
  const targeted = existingFurnitureForRoom(project, room, 'salon');
  assert.deepEqual(targeted.map(item => item.name), ['Sans étiquette', 'Autre pièce']);
  const levelWide = existingFurnitureForRoom(project, room);
  assert.deepEqual(levelWide.map(item => item.name), ['Ancien salon', 'Sans étiquette']);
});

test('Meublage automatique : les empreintes tournées restent dans une pièce concave en L', () => {
  const room = {
    id: 'sejour-l', name: 'Séjour', level: 0,
    bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 6 },
    poly: [[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]]
  };
  const items = computeSmartRoomFurniture(room, []);
  assert.ok(items.length > 0, 'au moins un meuble conforme au polygone est proposé');
  for (const item of items) assertFootprintInside(item, room);
  assert.equal(blockersOverlap(items), null, 'les meubles qui bloquent le passage ne se chevauchent pas');
});

test('Meublage automatique : porte à at: 0, débattement et passage de 90 cm sont réservés', () => {
  const room = {
    id: 'chambre', name: 'Chambre', level: 0,
    bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 5 }
  };
  const walls = [{
    from: [0, 0], to: [6, 0], thick: 0.15, level: 0,
    openings: [{ type: 'door', at: 0, w: 0.9, h: 2.1, hinge: 'start', side: 1 }]
  }];
  const items = computeSmartRoomFurniture(room, walls);
  assert.ok(items.some(item => item.model === 'bed'));
  assert.equal(items.find(item => item.model === 'bed').rotY, 0,
    'at: 0 reste au début du mur, il n’est pas interprété comme une porte au milieu');
  assert.equal(blockersOverlap(items), null);
  const [passage, swing] = Geometry.doorClearances(room, walls, 0);
  for (const item of items.filter(Geometry.isWalkBlocking)) {
    assert.equal(Geometry.overlapsOrientedBoxes(item, passage.box, 0), false, `${item.name}: passage de porte`);
    assert.equal(Geometry.polygonsIntersect(Geometry.footprint(item), swing.polygon), false, `${item.name}: débattement`);
  }
});

test('Meublage automatique : empreintes existantes et données géométriques invalides sont traitées sans clamp rectangulaire', () => {
  const room = {
    id: 'salon', name: 'Séjour', level: 0,
    bounds: { xMin: -2, xMax: 4, zMin: -1, zMax: 5 }
  };
  const occupied = [{ name: 'Canapé existant', model: 'sofa', x: 1.5, z: 0.8, w: 2.5, d: 1.5, h: 0.8, level: 0, dims: 'local' }];
  const items = computeSmartRoomFurniture(room, [], occupied);
  assert.ok(items.every(item => Number.isFinite(item.x) && Number.isFinite(item.z)));
  assert.equal(blockersOverlap([...occupied, ...items]), null, 'le nouveau mobilier évite l’existant');
  assert.deepEqual(computeSmartRoomFurniture({ name: 'Séjour', bounds: { xMin: 0, xMax: 5, zMin: 0 } }, []), []);
});
