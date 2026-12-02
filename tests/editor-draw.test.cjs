// Rendu du plan dans l'éditeur : chaque instruction de dessin est enregistrée par le contexte 2D
// espion du harnais, puis comparée à une empreinte de référence (tests/fixtures/editor-draw.json).
// Filet du découpage de la section DESSIN de js/editor.js : le rendu doit rester identique,
// instruction par instruction.
//
// Régénérer les empreintes (seulement si un changement de rendu est VOULU) :
//   UPDATE_DRAW_SNAPSHOTS=1 node --test tests/editor-draw.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { openEditor, demoProject } = require('./helpers/editorHarness.cjs');

const FIXTURE = path.join(__dirname, 'fixtures', 'editor-draw.json');
const UPDATE = process.env.UPDATE_DRAW_SNAPSHOTS === '1';
// Vrai HouseAuto et vrai dessin du mobilier, comme dans le navigateur.
const DRAW_OPTIONS = { realHouseAuto: true, furniture2d: true };

/** Journal lisible et stable : nombres arrondis à 1e-6, objets réduits à leur nature. */
function normalize(log) {
  const value = v => {
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : String(v);
    if (Array.isArray(v)) return v.map(value);
    if (v && typeof v === 'object') return v.constructor?.name === 'Object' ? '{objet}' : `{${v.constructor?.name || 'objet'}}`;
    return v;
  };
  return log.map(entry => entry.map(value));
}

function render(ed) {
  ed.drawLog.length = 0;
  ed.api.draw();
  return normalize(ed.drawLog);
}

const fingerprint = log => ({ calls: log.length, sha256: createHash('sha256').update(JSON.stringify(log)).digest('hex') });

/** Scénarios couvrant les branches du rendu. */
const SCENARIOS = {
  'villa-serena : vue par défaut': () => openEditor(demoProject('villa-serena'), DRAW_OPTIONS),
  'villa-serena : sans cotes ni grille': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.S.showDims = false; ed.api.S.showGrid = false;
    return ed;
  },
  'villa-serena : mur sélectionné': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.select({ kind: 'wall', obj: ed.api.S.p.walls[3] });
    return ed;
  },
  'villa-serena : pièce, meuble et ouverture sélectionnés tour à tour (dernier : ouverture)': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.select({ kind: 'room', obj: ed.api.S.p.rooms[1] });
    ed.api.select({ kind: 'furniture', obj: ed.api.S.p.furniture[0] });
    const wall = ed.api.S.p.walls.find(w => w.openings.length);
    ed.api.select({ kind: 'opening', obj: wall.openings[0], wall });
    return ed;
  },
  'villa-serena : outil caméras': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.setTool('camera');
    return ed;
  },
  'villa-serena : mur en cours de tracé avec guides': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    const anchor = ed.api.S.p.walls[0].from;
    ed.api.setTool('wall-ext');
    ed.click(anchor[0] + 2, anchor[1] + 2);
    ed.pointer('mousemove', anchor[0] + 0.03, anchor[1] + 4);
    return ed;
  },
  'villa-serena : rectangle de pièce en cours': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.setTool('room');
    ed.pointer('mousedown', 1, 1);
    ed.pointer('mousemove', 3, 2.5);
    return ed;
  },
  'villa-serena : pièce polygonale en cours': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.setTool('room-poly');
    ed.click(0, 0); ed.click(2, 0);
    ed.pointer('mousemove', 2, 2);
    return ed;
  },
  'villa-serena : mesure': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.setTool('measure');
    ed.click(0, 0); ed.click(3, 4);
    ed.pointer('mousemove', 5, 4);
    return ed;
  },
  'villa-serena : mobilier en cours de pose': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.S.libItem = ed.api.FURNITURE[0];
    ed.api.setTool('furniture');
    ed.pointer('mousemove', 1.5, 1.5);
    return ed;
  },
  'villa-serena : calque de relecture': () => {
    const ed = openEditor(demoProject('villa-serena'), DRAW_OPTIONS);
    ed.api.setReviewOverlay({
      rooms: [{ color: 'green', bounds: { xMin: -2, xMax: 1, zMin: -1, zMax: 2 } }, { color: 'red', poly: [[2, 2], [4, 2], [3, 4]] }],
      walls: [{ color: 'orange', from: [0, 0], to: [3, 0], thick: 0.2 }],
      markers: [{ color: 'red', position: { x: 1, z: 1 }, label: 'Porte manquante' }, { type: 'sans position' }]
    });
    return ed;
  },
  'residence-verandas : étage 1 avec fantôme du RDC': () => {
    const ed = openEditor(demoProject('residence-verandas'), DRAW_OPTIONS);
    ed.byId.get('ed-ghost-toggle').checked = true; // le dessin lit la case « RDC fantôme »
    ed.api.switchLevel(1);
    return ed;
  },
  'residence-verandas : étage 1 sans fantôme': () => {
    const ed = openEditor(demoProject('residence-verandas'), DRAW_OPTIONS);
    ed.byId.get('ed-ghost-toggle').checked = false;
    ed.api.switchLevel(1);
    return ed;
  },
  'maison-croquis : vue par défaut': () => openEditor(demoProject('maison-croquis'), DRAW_OPTIONS),
  'test-l : vue par défaut': () => openEditor(demoProject('test-l'), DRAW_OPTIONS),
  'projet vide': () => openEditor({ meta: { name: 'Vide' }, config: {}, walls: [], rooms: [] }, DRAW_OPTIONS),
  'plan importé, outil calibrage avec loupe': () => {
    const ed = openEditor(null, DRAW_OPTIONS);
    const images = [];
    ed.sandbox.Image = class { constructor() { images.push(this); this.width = 1200; this.height = 800; } set src(v) { this._src = v; } };
    ed.api.loadProject({ meta: { name: 'Plan' }, config: { planImage: { url: 'projects/x/plan.jpg', pxPerMeter: 50 } }, walls: [], rooms: [] });
    images.at(-1).onload();
    ed.api.setTool('calibrate');
    ed.click(1, 1);
    ed.pointer('mousemove', 4, 1);
    return ed;
  }
};

const reference = fs.existsSync(FIXTURE) ? JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) : {};
const produced = {};

for (const [name, setup] of Object.entries(SCENARIOS)) {
  test(`Rendu identique — ${name}`, () => {
    const log = render(setup());
    assert.ok(log.length > 5, 'le rendu produit des instructions');
    const print = fingerprint(log);
    produced[name] = print;
    if (UPDATE) return;
    assert.ok(reference[name], `empreinte absente : lancez UPDATE_DRAW_SNAPSHOTS=1 node --test ${path.relative(process.cwd(), __filename)}`);
    assert.deepEqual(print, reference[name], `le rendu « ${name} » a changé`);
  });
}

test('Empreintes : aucune empreinte orpheline (écrit le fichier en mode mise à jour)', () => {
  if (UPDATE) {
    fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
    fs.writeFileSync(FIXTURE, JSON.stringify(produced, null, 2) + '\n');
    return;
  }
  assert.deepEqual(Object.keys(reference).sort(), Object.keys(SCENARIOS).sort());
});

test('Contenu du rendu : noms des pièces, cotes et sélection visibles', () => {
  const texts = log => log.filter(e => e[0] === 'fillText').map(e => e[1]);
  const base = render(SCENARIOS['villa-serena : vue par défaut']());
  for (const room of demoProject('villa-serena').rooms) {
    assert.ok(texts(base).some(t => String(t).includes(room.name)), `nom de pièce « ${room.name} » dessiné`);
  }
  assert.ok(texts(base).some(t => /\d,\d{2} m|\d+\.\d{2} m/.test(String(t))), 'au moins une cote en mètres');
  const noDims = render(SCENARIOS['villa-serena : sans cotes ni grille']());
  assert.ok(noDims.length < base.length, 'sans cotes ni grille : moins d’instructions');
  const selected = render(SCENARIOS['villa-serena : mur sélectionné']());
  assert.ok(selected.some(e => e[0] === '=strokeStyle' || e[0] === '=fillStyle'), 'couleurs réglées');
  assert.notDeepEqual(fingerprint(selected), fingerprint(base), 'la sélection change le rendu');
});
