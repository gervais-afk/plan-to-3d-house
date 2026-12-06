// Arcs et éléments de façade : lecture du PDF, volumes 3D, conservation à l'enregistrement, contrôle avant livraison.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const FE = require('../js/facadeElements.js');
const { evaluate } = require('../js/deliverableChecklist.js');
const { openEditor, demoProject } = require('./helpers/editorHarness.cjs');

const ARCH = { kind: 'arch', name: 'Arc', axis: 'x', at: 7.2, from: 0, to: 4, archFrom: 0.5, archTo: 3.5, bottom: 2, spring: 2.1, crown: 2.6, top: 3, thick: 0.2, color: '#fff' };
const verandas = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../projects/residence-verandas/project.json'), 'utf8'));
const curve = (x0, x1, y, rise, n = 20) => {
  const half = (x1 - x0) / 2, r = (half * half + rise * rise) / (2 * rise), cx = (x0 + x1) / 2;
  return Array.from({ length: n + 1 }, (_, i) => { const x = x0 + (x1 - x0) * i / n; return [x, y + rise - r + Math.sqrt(Math.max(0, r * r - (x - cx) ** 2))]; });
};
const segs = pts => pts.slice(1).map((p, i) => [pts[i], p]);

test('Un arc est lu quel que soit le sens ou l’ordre des traits', () => {
  const s = segs(curve(100, 260, 300, 30));
  for (const list of [s, s.map(([a, b]) => [b, a]), [...s.slice(9), ...s.slice(0, 9)]]) {
    const found = FE.detectArches(list, { pageWidth: 842 });
    assert.equal(found.length, 1);
    assert.ok(Math.abs(found[0].rise - 30) < 1);
  }
});

test('Rectangle, tuiles, cuvette, rond et demi-lune fermée ne sont pas des arcs', () => {
  const box = segs([[100, 100], [200, 100], [200, 200], [100, 200], [100, 100]]);
  const tiles = Array.from({ length: 30 }, (_, i) => segs(curve(100 + i * 8, 108 + i * 8, 300, 3, 8))).flat();
  const bowl = segs(curve(100, 260, 300, 30).map(([x, y]) => [x, 600 - y]));
  const round = segs(Array.from({ length: 41 }, (_, i) => [400 + 50 * Math.cos(i / 20 * Math.PI), 300 + 50 * Math.sin(i / 20 * Math.PI)]));
  const half = curve(100, 180, 300, 39), closed = [...segs(half), [half[half.length - 1], half[0]]];
  for (const list of [box, tiles, bowl, round, closed]) assert.equal(FE.detectArches(list, { pageWidth: 842 }).length, 0);
});

test('Le volume de l’arc laisse le passage ouvert sous la courbe', () => {
  assert.equal(FE.problem(ARCH), null);
  assert.ok(Math.abs(FE.underside(ARCH, 2) - 2.6) < 1e-9, 'sommet au milieu');
  assert.ok(Math.abs(FE.underside(ARCH, 0.5001) - 2.1) < 0.01, 'naissance');
  const t = FE.triangles(ARCH);
  assert.equal(t.length % 9, 0);
  assert.ok(t.every(Number.isFinite));
  for (let i = 0; i < t.length; i += 3) if (t[i] > 1.9 && t[i] < 2.1) assert.ok(t[i + 1] > 2.59, 'rien sous la clé');
});

test('Un élément incohérent est refusé, jamais dessiné de travers', () => {
  for (const bad of [null, {}, { ...ARCH, crown: 1 }, { ...ARCH, archTo: 9 }, { ...ARCH, crown: 2.1 }, { ...ARCH, at: NaN }, { ...ARCH, axis: 'y' },
    { kind: 'solid', vertices: [[0, 0, 0]], faces: [[0, 1, 2]] }]) assert.ok(FE.problem(bad));
  assert.equal(FE.audit({ facade: [{ ...ARCH, crown: 1 }] }, []).broken, 1);
});

test('Les arcs survivent à l’éditeur : ouverture, recentrage, enregistrement', () => {
  const ed = openEditor({});
  const p = demoProject('villa-serena');
  p.facade = [JSON.parse(JSON.stringify(ARCH))];
  ed.api.loadProject(p, { keepExtras: false });
  const out = JSON.parse(JSON.stringify(ed.api.toProjectJson()));
  assert.deepEqual(out.facade, [ARCH]);
  const moved = { facade: [JSON.parse(JSON.stringify(ARCH))] };
  FE.translate(moved, 1, 2);
  assert.equal(moved.facade[0].at, 9.2);
  assert.equal(moved.facade[0].archTo, 4.5);
});

test('Le contrôle des livrables bloque un arc oublié et une façade non lue', () => {
  const step = (project, planches) => evaluate({ project, planches }).steps.find(s => s.id === 'model');
  const sheet = (count, readable = true) => ({ type: 'facade', label: 'Façade avant', facadeArches: { readable, count } });
  const p = verandas();
  assert.equal(step(p, [sheet(6)]).status, 'done');
  const oublie = { ...p, facade: [] };
  assert.equal(step(oublie, [sheet(5)]).status, 'partial');
  assert.match(step(oublie, [sheet(5)]).missing.join(' '), /5 arc\(s\).*0 dans la maquette/);
  assert.match(step(p, [sheet(0, false)]).missing.join(' '), /à vérifier à l’œil/);
  assert.equal(step(oublie, []).status, 'done', 'sans façade fournie, rien à comparer');
});

test('Villa des Vérandas : 9 arcs, pignon, colonnes et balcon présents et valides', () => {
  const p = verandas();
  assert.equal(FE.valid(p).length, p.facade.length);
  assert.equal(p.facade.filter(e => e.kind === 'arch').length, 9);
  for (const role of ['pignon', 'colonnes', 'balcon', 'garde-corps', 'oculus']) assert.ok(p.facade.some(e => e.role === role), role);
});

test('La visite et la vue 3D de l’éditeur dessinent les éléments de façade', () => {
  for (const f of ['scene.js', 'editorLive3d.js']) assert.match(fs.readFileSync(path.join(__dirname, '../js', f), 'utf8'), /FacadeElements\.meshes\(THREE/);
});
