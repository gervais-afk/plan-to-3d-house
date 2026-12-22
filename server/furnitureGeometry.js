'use strict';

const EPS = 1e-8;
const MIN_FURNITURE_GAP = 0.04;

function polygonOf(room) {
  if (!Array.isArray(room?.poly) || room.poly.length < 3) return null;
  const poly = room.poly.map(point => Array.isArray(point)
    ? [Number(point[0]), Number(point[1])]
    : [Number(point?.x), Number(point?.z ?? point?.y)]);
  return poly.every(point => point.every(Number.isFinite)) ? poly : null;
}

function roomBounds(room) {
  const b = room?.bounds;
  if (b && [b.xMin, b.xMax, b.zMin, b.zMax].every(value => Number.isFinite(Number(value))) &&
    Number(b.xMax) > Number(b.xMin) && Number(b.zMax) > Number(b.zMin)) {
    return { xMin: Number(b.xMin), xMax: Number(b.xMax), zMin: Number(b.zMin), zMax: Number(b.zMax) };
  }
  const poly = polygonOf(room);
  if (!poly) return null;
  return {
    xMin: Math.min(...poly.map(point => point[0])), xMax: Math.max(...poly.map(point => point[0])),
    zMin: Math.min(...poly.map(point => point[1])), zMax: Math.max(...poly.map(point => point[1]))
  };
}

function polygonArea(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function roomArea(room) {
  const poly = polygonOf(room), b = roomBounds(room);
  if (poly) return polygonArea(poly);
  return b ? (b.xMax - b.xMin) * (b.zMax - b.zMin) : 0;
}

function pointOnSegment(point, a, b) {
  const cross = (point[0] - a[0]) * (b[1] - a[1]) - (point[1] - a[1]) * (b[0] - a[0]);
  if (Math.abs(cross) > EPS) return false;
  const dot = (point[0] - a[0]) * (point[0] - b[0]) + (point[1] - a[1]) * (point[1] - b[1]);
  return dot <= EPS;
}

function pointInPolygon(poly, x, z) {
  if (!poly) return false;
  const point = [x, z];
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    if (pointOnSegment(point, a, b)) return true;
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function roomContainsPoint(room, x, z) {
  const b = roomBounds(room);
  if (!b || !Number.isFinite(x) || !Number.isFinite(z) || x < b.xMin - EPS || x > b.xMax + EPS || z < b.zMin - EPS || z > b.zMax + EPS) return false;
  const poly = polygonOf(room);
  return !poly || pointInPolygon(poly, x, z);
}

function footprint(item) {
  const x = Number(item?.x), z = Number(item?.z);
  const w = Number(item?.w), d = Number(item?.d);
  if (![x, z, w, d].every(Number.isFinite) || w <= 0 || d <= 0) return null;
  const angle = item.dims === 'local' && Number.isFinite(Number(item.rotY)) ? Number(item.rotY) : 0;
  const c = Math.cos(angle), s = Math.sin(angle);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
    .map(([lx, lz]) => [x + lx * c + lz * s, z - lx * s + lz * c]);
}

function segmentIntersects(a, b, c, d) {
  const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) &&
    ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS))) return true;
  return (Math.abs(o1) <= EPS && pointOnSegment(c, a, b)) || (Math.abs(o2) <= EPS && pointOnSegment(d, a, b)) ||
    (Math.abs(o3) <= EPS && pointOnSegment(a, c, d)) || (Math.abs(o4) <= EPS && pointOnSegment(b, c, d));
}

function polygonsIntersect(a, b) {
  if (!a?.length || !b?.length) return false;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    if (segmentIntersects(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  }
  return pointInPolygon(a, b[0][0], b[0][1]) || pointInPolygon(b, a[0][0], a[0][1]);
}

function footprintInsideRoom(itemFootprint, room, bounds) {
  const poly = polygonOf(room);
  for (let i = 0; i < itemFootprint.length; i++) {
    const a = itemFootprint[i], b = itemFootprint[(i + 1) % itemFootprint.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const samples = Math.max(1, Math.ceil(length / 0.12));
    for (let step = 0; step <= samples; step++) {
      const t = step / samples, x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
      if (x < bounds.xMin - EPS || x > bounds.xMax + EPS || z < bounds.zMin - EPS || z > bounds.zMax + EPS) return false;
      if (poly && !pointInPolygon(poly, x, z)) return false;
    }
  }
  return true;
}

function overlapsOrientedBoxes(a, b, gap = MIN_FURNITURE_GAP) {
  const pa = footprint(a), pb = footprint(b);
  if (!pa || !pb) return false;
  const axes = [];
  for (const poly of [pa, pb]) for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz) || 1;
    axes.push([-dz / len, dx / len]);
  }
  for (const [ax, az] of axes) {
    const av = pa.map(p => p[0] * ax + p[1] * az), bv = pb.map(p => p[0] * ax + p[1] * az);
    if (Math.max(...av) + gap <= Math.min(...bv) || Math.max(...bv) + gap <= Math.min(...av)) return false;
  }
  return true;
}

function openingAt(opening, length) {
  if (opening?.at !== undefined && opening?.at !== null && Number.isFinite(Number(opening.at))) return Math.max(0, Math.min(length, Number(opening.at)));
  if (opening?.pos !== undefined && Number.isFinite(Number(opening.pos))) {
    const pos = Number(opening.pos);
    return Math.max(0, Math.min(length, pos >= 0 && pos <= 1 ? pos * length : pos));
  }
  return length / 2;
}

function doorClearances(room, walls, level) {
  const bounds = roomBounds(room), obstacles = [];
  if (!bounds) return obstacles;
  for (const wall of Array.isArray(walls) ? walls : []) {
    if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to) || Math.max(0, Number(wall.level) || 0) !== level) continue;
    const ax = Number(wall.from[0]), az = Number(wall.from[1]), bx = Number(wall.to[0]), bz = Number(wall.to[1]);
    if (![ax, az, bx, bz].every(Number.isFinite)) continue;
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    if (length < 0.3) continue;
    const ux = dx / length, uz = dz / length, nx = -uz, nz = ux;
    const rotation = -Math.atan2(uz, ux);
    for (const opening of Array.isArray(wall.openings) ? wall.openings : (wall.opening ? [wall.opening] : [])) {
      if (!['door', 'open'].includes(opening?.type)) continue;
      if (opening.level !== undefined && Math.max(0, Number(opening.level) || 0) !== level) continue;
      const width = Number(opening.w) > 0 ? Number(opening.w) : (opening.type === 'door' ? 0.85 : 1.4);
      const at = openingAt(opening, length);
      const x = ax + ux * at, z = az + uz * at;
      if (x < bounds.xMin - 2 || x > bounds.xMax + 2 || z < bounds.zMin - 2 || z > bounds.zMax + 2) continue;
      obstacles.push({ kind: 'passage', box: { x, z, w: width + 0.24, d: 1.8, rotY: rotation, dims: 'local' } });
      if (opening.type !== 'door') continue;
      const hingeEnd = opening.hinge === 'end', sign = hingeEnd ? -1 : 1;
      const hingeAt = Math.max(0, Math.min(length, at + (hingeEnd ? width / 2 : -width / 2)));
      const hx = ax + ux * hingeAt, hz = az + uz * hingeAt;
      const side = Number(opening.side) === -1 ? -1 : 1;
      const swing = [[hx, hz]];
      const radius = Math.max(0.05, width - 0.04) + 0.08;
      for (let i = 0; i <= 12; i++) {
        const angle = i / 12 * Math.PI / 2;
        const vx = ux * sign * Math.cos(angle) + nx * side * Math.sin(angle);
        const vz = uz * sign * Math.cos(angle) + nz * side * Math.sin(angle);
        swing.push([hx + vx * radius, hz + vz * radius]);
      }
      obstacles.push({ kind: 'swing', polygon: swing });
    }
  }
  return obstacles;
}

function isWalkBlocking(item) {
  const kind = String(item?.model || item?.symbol || item?.name || '').toLowerCase();
  if (item?.decor || /rug|tapis|paillasson|uppercabinet|meuble haut|cooktop|plaque cuisson|^(sink|evier|évier)$/.test(kind)) return false;
  if (Number(item?.elev) >= 0.45) return false;
  return Number(item?.h) > 0.08;
}

function canPlace(item, room, bounds, doors, blockers) {
  const shape = footprint(item);
  if (!shape || !footprintInsideRoom(shape, room, bounds)) return false;
  if (!isWalkBlocking(item)) return true;
  for (const obstacle of doors) {
    if (obstacle.box && overlapsOrientedBoxes(item, obstacle.box, 0)) return false;
    if (obstacle.polygon && polygonsIntersect(shape, obstacle.polygon)) return false;
  }
  return !blockers.some(other => overlapsOrientedBoxes(item, other));
}

function placeItems(room, items, walls = [], existingFurniture = []) {
  const bounds = roomBounds(room);
  if (!bounds || !(bounds.xMax > bounds.xMin && bounds.zMax > bounds.zMin) || roomArea(room) <= EPS) return [];
  const level = Math.max(0, Number(room.level) || 0);
  const doors = doorClearances(room, walls, level);
  const blockers = (Array.isArray(existingFurniture) ? existingFurniture : [])
    .filter(item => Math.max(0, Number(item?.level) || 0) === level && isWalkBlocking(item) && footprint(item));
  const placed = [];
  const grid = 0.2;
  const extent = Math.min(2.4, Math.max(bounds.xMax - bounds.xMin, bounds.zMax - bounds.zMin));
  const steps = Math.ceil(extent / grid);

  for (const original of Array.isArray(items) ? items : []) {
    if (!footprint(original)) continue;
    const candidates = [{ x: Number(original.x), z: Number(original.z), distance: 0 }];
    for (let ix = -steps; ix <= steps; ix++) for (let iz = -steps; iz <= steps; iz++) {
      if (!ix && !iz) continue;
      const distance = Math.hypot(ix * grid, iz * grid);
      if (distance > extent + EPS) continue;
      candidates.push({ x: Number(original.x) + ix * grid, z: Number(original.z) + iz * grid, distance });
    }
    candidates.sort((a, b) => a.distance - b.distance || a.z - b.z || a.x - b.x);
    let accepted = null;
    for (const candidate of candidates) {
      const next = { ...original, x: Math.round(candidate.x * 100) / 100, z: Math.round(candidate.z * 100) / 100 };
      if (canPlace(next, room, bounds, doors, blockers)) { accepted = next; break; }
    }
    if (!accepted) continue;
    placed.push(accepted);
    if (isWalkBlocking(accepted)) blockers.push(accepted);
  }
  return placed;
}

module.exports = {
  polygonOf, roomBounds, roomArea, pointInPolygon, roomContainsPoint, footprint,
  polygonsIntersect, overlapsOrientedBoxes, doorClearances, isWalkBlocking, placeItems
};
