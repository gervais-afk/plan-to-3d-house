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

  return { openingAt, leafPose };
})();

if (typeof window !== 'undefined') window.DoorGeometry = DoorGeometry;
if (typeof module !== 'undefined' && module.exports) module.exports = DoorGeometry;
