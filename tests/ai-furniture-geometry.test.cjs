const assert = require('node:assert/strict');
const { test } = require('node:test');
const { computeSmartRoomFurniture, existingFurnitureForRoom } = require('../server/routes/ai');
const Geometry = require('../server/furnitureGeometry');
const { roomTypes } = require('../server/furniturePlanner');
const { autoSignature } = require('../js/furniture2d');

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

test('Meublage d’une pièce : seules les propositions automatiques restées en place sont remplacées', () => {
  const room = { id: 'salon', level: 0, bounds: { xMin: 0, xMax: 5, zMin: 0, zMax: 5 } };
  const project = { furniture: [
    { name: 'Ancien salon', room: 'salon', level: 0, x: 2, z: 2, w: 1, d: 1, h: 0.8 },
    { name: 'Sans étiquette', level: 0, x: 3, z: 2, w: 1, d: 1, h: 0.8 },
    { name: 'Autre pièce', room: 'chambre', level: 0, x: 8, z: 8, w: 1, d: 1, h: 0.8 },
    { name: 'Autre étage', room: 'salon', level: 1, x: 2, z: 2, w: 1, d: 1, h: 0.8 }
  ] };
  const targeted = existingFurnitureForRoom(project, room, 'salon');
  assert.deepEqual(targeted.map(item => item.name), ['Ancien salon', 'Sans étiquette', 'Autre pièce'],
    'l’éditeur étiquette aussi les meubles posés à la main : ils ne sont jamais supprimés');
  const levelWide = existingFurnitureForRoom(project, room);
  assert.deepEqual(levelWide.map(item => item.name), ['Ancien salon', 'Sans étiquette']);
  const auto = { name: 'Proposé', room: 'salon', level: 0, x: 1, z: 1, w: 1, d: 1, h: 0.8, rotY: 0 };
  auto.auto = autoSignature(auto);
  const moved = { ...auto, name: 'Proposé puis déplacé', x: 1.4 };
  for (const target of ['salon', null]) {
    assert.deepEqual(existingFurnitureForRoom({ furniture: [auto, moved] }, room, target).map(item => item.name), ['Proposé puis déplacé']);
  }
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

test('Type de pièce : mots entiers, abréviations de plan et pièces doubles', () => {
  const cases = {
    'Bureau': ['office'], 'Bureau du directeur': ['office'], 'Salle d’eau': ['bath'], 'Salle d\'eau parents': ['bath'], 'SDB': ['bath'],
    'S.D.E': ['bath'], 'Douche-WC sous escalier': ['bath'], 'Toil.': ['wc'], 'WC 2': ['wc'], 'S.A.M': ['dining'], 'Ch. Parents': ['bedroom'],
    'CHAMBRE PARENTALE': ['bedroom'], 'Suite parentale': ['bedroom'], 'Salle d\'études': ['office'], 'Véranda cuisine': ['terrace'],
    'PASSAGE CUISINE': [], 'Dégagement chambres': [], 'Château d’eau': [], 'Séjour / salle à manger': ['living', 'dining'], 'Salon et cuisine': ['living', 'kitchen']
  };
  for (const [name, expected] of Object.entries(cases)) assert.deepEqual(roomTypes(name), expected, name);
  const office = computeSmartRoomFurniture({ id: 'b', name: 'Bureau', bounds: { xMin: 0, xMax: 4, zMin: 0, zMax: 4 } }, []);
  assert.ok(office.some(item => item.model === 'desk') && !office.some(item => ['shower', 'toilet'].includes(item.model)));
});

const boxWalls = (x, z, thick = 0.2) => [[[0, 0], [x, 0]], [[x, 0], [x, z]], [[x, z], [0, z]], [[0, z], [0, 0]]]
  .map(([from, to]) => ({ from, to, thick, level: 0, openings: [] }));
const boxRoom = (name, x, z) => ({ id: 'r', name, level: 0, bounds: { xMin: 0, xMax: x, zMin: 0, zMax: z } });
const hits = (item, zone) => Geometry.overlapsOrientedBoxes(item, { x: (zone.xMin + zone.xMax) / 2, z: (zone.zMin + zone.zMax) / 2, w: zone.xMax - zone.xMin, d: zone.zMax - zone.zMin, dims: 'local' }, 0);

test('Meublage : trémies, poteaux, murs intérieurs et fenêtres sont évités', () => {
  const walls = boxWalls(5, 5);
  walls[0].openings.push({ type: 'window', at: 2.5, w: 1.4, h: 1.2, sill: 0.9 });
  const well = { level: 1, xMin: 0.2, xMax: 2.4, zMin: 3, zMax: 4.8 };
  const column = { x: 4.5, z: 1.2, base: 0.4, level: 0 };
  for (const name of ['Chambre', 'Séjour', 'Cuisine', 'Bureau']) {
    const items = computeSmartRoomFurniture(boxRoom(name, 5, 5), walls, [], { stairwells: [well], columns: [column] });
    assert.ok(items.length, name);
    for (const item of items) {
      assert.equal(hits(item, well), false, `${name} · ${item.name} : sur l’escalier`);
      assert.equal(hits(item, { xMin: 4.3, xMax: 4.7, zMin: 1, zMax: 1.4 }), false, `${name} · ${item.name} : sur le poteau`);
      for (const [x, z] of Geometry.footprint(item)) assert.ok(x > 0.09 && x < 4.91 && z > 0.09 && z < 4.91, `${name} · ${item.name} : dans un mur`);
      if (['wardrobe', 'fridge', 'shelf'].includes(item.model)) assert.equal(hits(item, { xMin: 1.8, xMax: 3.2, zMin: 0, zMax: 0.7 }), false, `${item.name} : devant la fenêtre`);
    }
  }
});

test('Meublage : évier et plaque restent sur le plan de travail, quel que soit le mur', () => {
  const walls = boxWalls(4, 3);
  walls[0].openings.push({ type: 'door', at: 2, w: 0.9, h: 2.1, hinge: 'start', side: 1 });
  walls[2].openings.push({ type: 'door', at: 2, w: 0.9, h: 2.1, hinge: 'start', side: 1 });
  const items = computeSmartRoomFurniture(boxRoom('Cuisine', 4, 3), walls);
  const counter = items.find(item => item.model === 'kitchenCounter');
  assert.ok(counter, 'plan de travail placé');
  for (const model of ['sink', 'cooktop']) {
    const item = items.find(o => o.model === model);
    const dx = item.x - counter.x, dz = item.z - counter.z, c = Math.cos(counter.rotY), s = Math.sin(counter.rotY);
    assert.ok(Math.abs(dx * c - dz * s) + item.w / 2 <= counter.w / 2 + 0.02, `${model} dépasse du plan`);
    assert.ok(Math.abs(dx * s + dz * c) <= 0.02, `${model} n’est pas dans l’axe du plan`);
    assert.equal(item.elev, 0.9);
  }
});

test('Meublage : relancer ne double rien et respecte les meubles posés à la main', () => {
  for (const name of ['Cuisine', 'Séjour', 'Chambre', 'Salle de bain']) {
    const room = boxRoom(name, 5, 5), walls = boxWalls(5, 5);
    const first = computeSmartRoomFurniture(room, walls);
    const again = computeSmartRoomFurniture(room, walls, existingFurnitureForRoom({ furniture: first }, room));
    assert.deepEqual(again, first, `${name} : même proposition, à la place de la précédente`);
    const manual = first.map(({ auto, ...item }) => item);
    const added = computeSmartRoomFurniture(room, walls, existingFurnitureForRoom({ furniture: manual }, room));
    const models = new Set(manual.map(item => item.model));
    assert.deepEqual(added.filter(item => models.has(item.model)).map(item => item.name), [], `${name} : aucun meuble en double`);
  }
});

test('Meublage des projets de démonstration : aucun conflit entre meubles, portes et trémies', () => {
  const fs = require('fs'), path = require('path');
  for (const slug of ['villa-serena', 'residence-verandas', 'maison-croquis', 'duplex-nkolmefou', 'test-l']) {
    const file = path.join(__dirname, '..', 'projects', slug, 'project.json');
    if (!fs.existsSync(file)) continue;
    const project = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const room of project.rooms) {
      const items = computeSmartRoomFurniture(room, project.walls, [], project);
      assert.equal(blockersOverlap(items), null, `${slug} · ${room.name}`);
      const zones = Geometry.doorClearances(room, project.walls, Number(room.level) || 0);
      for (const item of items.filter(Geometry.isWalkBlocking)) for (const zone of zones) {
        assert.equal(zone.box ? Geometry.overlapsOrientedBoxes(item, zone.box, 0) : Geometry.polygonsIntersect(Geometry.footprint(item), zone.polygon), false, `${slug} · ${room.name} · ${item.name}`);
      }
      const level = Number(room.level) || 0;
      for (const s of project.stairwells || []) if (Number(s.level) === level) for (const item of items) assert.equal(hits(item, s), false, `${slug} · ${item.name} : sur la trémie`);
    }
  }
});
