'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { fromText, furnish } = require('../tools/plan-depuis.cjs');

for (const m2 of [90, 140, 260]) test(`villa R+1 de ${m2} m² : escalier lisible, hors des murs, avec un palier`, async () => {
  const { project: p } = await fromText(`Villa R+1 de ${m2} m2 avec 3 chambres`);
  const [s] = p.stairwells;
  assert.ok([s.xMin, s.xMax, s.zMin, s.zMax].every(Number.isFinite));
  assert.deepEqual(p.levels.map(l => l.name), ['RDC', 'Étage 1']);
  const inside = (x, z) => x > s.xMin + 0.1 && x < s.xMax - 0.1 && z > s.zMin + 0.1 && z < s.zMax - 0.1;
  for (const w of p.walls) {
    const [ax, az] = w.from, [bx, bz] = w.to, L = Math.hypot(bx - ax, bz - az);
    for (let t = 0; t <= 1; t += 0.02) assert.ok(!inside(ax + (bx - ax) * t, az + (bz - az) * t), `mur dans l'escalier, niveau ${w.level}`);
    // une baie ne chevauche ni une cloison perpendiculaire, ni le bout de son mur
    for (const o of w.openings) {
      assert.ok(o.at - o.w / 2 >= 0 && o.at + o.w / 2 <= L);
      for (const v of p.walls.filter(v => v.level === w.level && v !== w)) for (const [x, z] of [v.from, v.to]) {
        const along = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / L, off = Math.abs((x - ax) * (bz - az) - (z - az) * (bx - ax)) / L;
        if (w.level === 1 && off < 0.01) assert.ok(along <= o.at - o.w / 2 || along >= o.at + o.w / 2, `baie coupée par une cloison (${o.type} à ${o.at})`);
      }
    }
  }
  const palier = p.rooms.find(r => r.name === 'Palier');
  assert.ok(palier.bounds.zMax - s.zMax >= 1.19);
  furnish(p);
  assert.ok(p.furniture.length > 15 && p.furniture.every(f => (f.model || f.symbol) && !inside(f.x, f.z)));
});
