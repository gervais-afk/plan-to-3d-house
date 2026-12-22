/** Géométrie partagée d’une porte battante (repère monde X/Z, centre du vantail sur sa paumelle). */
const DoorGeometry = (() => {
  'use strict';

  function openingAt(wall, opening, length) {
    if (opening?.at !== undefined && opening?.at !== null && Number.isFinite(Number(opening.at))) {
      return Math.max(0, Math.min(length, Number(opening.at)));
    }
    if (opening?.pos !== undefined && Number.isFinite(Number(opening.pos))) {
      const pos = Number(opening.pos);
      return Math.max(0, Math.min(length, pos >= 0 && pos <= 1 ? pos * length : pos));
    }
    return length / 2;
  }

  function leafPose(wall, opening, options = {}) {
    if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return null;
    const ax = Number(wall.from[0]), az = Number(wall.from[1]);
    const bx = Number(wall.to[0]), bz = Number(wall.to[1]);
    if (![ax, az, bx, bz].every(Number.isFinite)) return null;
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    if (length < 0.05) return null;

    const width = Number(opening?.w) > 0 ? Number(opening.w) : 0.85;
    const height = Number(opening?.h) > 0 ? Number(opening.h) : 2.1;
    const at = openingAt(wall, opening, length);
    const hingeEnd = opening?.hinge === 'end';
    const hingeAt = Math.max(0, Math.min(length, at + (hingeEnd ? width / 2 : -width / 2)));
    const ux = dx / length, uz = dz / length, nx = -uz, nz = ux;
    const side = Number(opening?.side) === -1 ? -1 : 1;
    const sign = hingeEnd ? -1 : 1;
    const isEntry = wall.type === 'ext' && width >= 1.0;
    const defaultAngle = isEntry ? 92 : 70;
    const angleDegrees = Number.isFinite(Number(options.angleDegrees)) ? Number(options.angleDegrees) : defaultAngle;
    const angle = Math.max(0, Math.min(180, angleDegrees)) * Math.PI / 180;
    const openX = ux * sign * Math.cos(angle) + nx * side * Math.sin(angle);
    const openZ = uz * sign * Math.cos(angle) + nz * side * Math.sin(angle);
    const hinge = { x: ax + ux * hingeAt, z: az + uz * hingeAt };
    const leafWidth = Math.max(0.05, width - 0.04);
    const center = { x: hinge.x + openX * leafWidth / 2, z: hinge.z + openZ * leafWidth / 2 };

    return {
      at, length, width, height, leafWidth, side, sign, angle, angleDegrees,
      hinge, center, openDirection: { x: openX, z: openZ },
      // Three.js Y rotation maps local +X to (cos θ, -sin θ) in world X/Z.
      rotationY: -Math.atan2(openZ, openX)
    };
  }

  /** Zones de contrôle en plan : débattement à 90° et passage libre d’au moins 0,90 m. */
  function clearanceZones(wall, opening, { requiredClearWidth = 0.9, approachDepth = 0.9 } = {}) {
    if (!Array.isArray(wall?.from) || !Array.isArray(wall?.to)) return null;
    const ax = Number(wall.from[0]), az = Number(wall.from[1]);
    const bx = Number(wall.to[0]), bz = Number(wall.to[1]);
    if (![ax, az, bx, bz].every(Number.isFinite)) return null;
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    const width = Number(opening?.w ?? opening?.width);
    if (length < 0.3 || !Number.isFinite(width) || width <= 0 || !Number.isFinite(requiredClearWidth) || requiredClearWidth <= 0) return null;
    const at = openingAt(wall, opening, length);
    if (!Number.isFinite(at)) return null;
    const ux = dx / length, uz = dz / length, nx = -uz, nz = ux;
    const center = { x: ax + ux * at, z: az + uz * at };
    const clearWidth = Math.max(requiredClearWidth, width);
    const rectangle = side => {
      const near = [center.x + nx * side * 0.04, center.z + nz * side * 0.04];
      const far = [center.x + nx * side * (approachDepth + 0.04), center.z + nz * side * (approachDepth + 0.04)];
      const half = clearWidth / 2;
      return [
        [near[0] - ux * half, near[1] - uz * half], [near[0] + ux * half, near[1] + uz * half],
        [far[0] + ux * half, far[1] + uz * half], [far[0] - ux * half, far[1] - uz * half]
      ];
    };
    const polygons = [
      { kind: 'clearance', side: 1, polygon: rectangle(1) },
      { kind: 'clearance', side: -1, polygon: rectangle(-1) }
    ];
    if (opening?.type === 'door') {
      const hingeEnd = opening.hinge === 'end', sign = hingeEnd ? -1 : 1;
      const hingeAt = Math.max(0, Math.min(length, at + (hingeEnd ? width / 2 : -width / 2)));
      const hinge = { x: ax + ux * hingeAt, z: az + uz * hingeAt };
      const side = Number(opening.side) === -1 ? -1 : 1;
      const radius = Math.max(0.05, width - 0.04) + 0.08;
      const swing = [[hinge.x, hinge.z]];
      for (let step = 0; step <= 18; step++) {
        const angle = (step / 18) * Math.PI / 2;
        const vx = ux * sign * Math.cos(angle) + nx * side * Math.sin(angle);
        const vz = uz * sign * Math.cos(angle) + nz * side * Math.sin(angle);
        swing.push([hinge.x + vx * radius, hinge.z + vz * radius]);
      }
      polygons.push({ kind: 'swing', side, polygon: swing });
    }
    return { center, width, clearWidth, requiredClearWidth, polygons };
  }

  return { openingAt, leafPose, clearanceZones };
})();

if (typeof window !== 'undefined') window.DoorGeometry = DoorGeometry;
if (typeof module !== 'undefined' && module.exports) module.exports = DoorGeometry;
