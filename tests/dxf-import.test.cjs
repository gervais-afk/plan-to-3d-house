const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const DxfImport = require('../js/dxfImport.js');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function buildDxf(entitiesLines, { insunits = null } = {}) {
  const parts = [];
  if (insunits !== null) {
    parts.push('0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', String(insunits), '0', 'ENDSEC');
  }
  parts.push('0', 'SECTION', '2', 'ENTITIES', ...entitiesLines, '0', 'ENDSEC', '0', 'EOF');
  return parts.join('\n');
}

function dxfLine(layer, x1, y1, x2, y2) {
  return ['0', 'LINE', '8', layer, '10', String(x1), '20', String(y1), '11', String(x2), '21', String(y2)];
}

function dxfArc(layer, cx, cy, r, startDeg, endDeg) {
  return ['0', 'ARC', '8', layer, '10', String(cx), '20', String(cy), '40', String(r), '50', String(startDeg), '51', String(endDeg)];
}

function dxfPoly(layer, pts, closed = true) {
  const out = ['0', 'LWPOLYLINE', '8', layer, '90', String(pts.length), '70', closed ? '1' : '0'];
  pts.forEach(([x, y]) => out.push('10', String(x), '20', String(y)));
  return out;
}

function dxfMtext(layer, x, y, text) {
  return ['0', 'MTEXT', '8', layer, '10', String(x), '20', String(y), '1', text];
}

test('DxfImport lit un DXF en millimètres ($INSUNITS=4), fusionne les doubles traits de murs et normalise à (0,0)', () => {
  // Boîte 10 000 × 8 000 mm décalée de (+5000, +3000) avec murs doubles de 250 mm d'épaisseur
  // et une cloison intérieure double de 150 mm à x = 5000 mm.
  const ox = 5000, oy = 3000;
  const entities = [
    // Mur sud (parements extérieur y=0 et intérieur y=250)
    ...dxfLine('A-WALL', ox, oy, ox + 10000, oy),
    ...dxfLine('A-WALL', ox, oy + 250, ox + 10000, oy + 250),
    // Mur nord (y=8000 et y=7750)
    ...dxfLine('A-WALL', ox, oy + 8000, ox + 10000, oy + 8000),
    ...dxfLine('A-WALL', ox, oy + 7750, ox + 10000, oy + 7750),
    // Mur ouest (x=0 et x=250)
    ...dxfLine('A-WALL', ox, oy, ox, oy + 8000),
    ...dxfLine('A-WALL', ox + 250, oy, ox + 250, oy + 8000),
    // Mur est (x=10000 et x=9750)
    ...dxfLine('A-WALL', ox + 10000, oy, ox + 10000, oy + 8000),
    ...dxfLine('A-WALL', ox + 9750, oy, ox + 9750, oy + 8000),
    // Cloison intérieure 150 mm
    ...dxfLine('CLOISONS', ox + 5000, oy + 250, ox + 5000, oy + 7750),
    ...dxfLine('CLOISONS', ox + 5150, oy + 250, ox + 5150, oy + 7750),
    // Calques parasites ignorés
    ...dxfLine('COTATIONS', ox, oy - 500, ox + 10000, oy - 500),
    ...dxfLine('MOBILIER', ox + 1000, oy + 1000, ox + 3000, oy + 1000),
    ...dxfLine('DEFPOINTS', ox, oy, ox + 1000, oy + 1000)
  ];

  const dxf = buildDxf(entities, { insunits: 4 });
  const res = DxfImport.parseDXF(dxf, { level: 0 });

  assert.equal(res.unit, 'mm');
  assert.equal(res.scaleToMeters, 0.001);
  assert.equal(res.stats.collapsedDoubleWalls, 5, 'les 5 murs doubles doivent être fusionnés en 5 axes');
  assert.equal(res.walls.length, 5);

  const extWalls = res.walls.filter(w => w.type === 'ext');
  const intWalls = res.walls.filter(w => w.type === 'int');
  assert.equal(extWalls.length, 4);
  assert.equal(intWalls.length, 1);
  assert.equal(extWalls[0].thick, 0.25);
  assert.equal(intWalls[0].thick, 0.15);

  // Dimensions normalisées autour de 10 × 8 m (axe médian = 9,75 × 7,75 m) et origine >= 0.
  assert.ok(res.stats.widthM >= 9.5 && res.stats.widthM <= 10.1, `widthM=${res.stats.widthM}`);
  assert.ok(res.stats.depthM >= 7.5 && res.stats.depthM <= 8.1, `depthM=${res.stats.depthM}`);
  res.walls.forEach(w => {
    assert.ok(w.from[0] >= -0.01 && w.from[1] >= -0.01);
    assert.ok(w.to[0] >= -0.01 && w.to[1] >= -0.01);
  });
});

test('DxfImport raccorde portes (ARC), fenêtres (LINE) et pièces (LWPOLYLINE + MTEXT nettoyé) en mètres et cm', () => {
  const entities = [
    // Contour murs en mètres (10 × 6 m)
    ...dxfPoly('MURS', [[0, 0], [10, 0], [10, 6], [0, 6]], true),
    ...dxfLine('CLOISON_INT', 5, 0, 5, 6),
    // Porte battante (arc 90° rayon 0.90 m sur mur sud)
    ...dxfArc('A-DOOR', 2.0, 0.0, 0.9, 0, 90),
    // Fenêtre 1.60 m sur mur nord
    ...dxfLine('FENETRES', 6.5, 6.0, 8.1, 6.0),
    // Polygones de pièces + libellés MTEXT avec codes AutoCAD
    ...dxfPoly('PIECES', [[0, 0], [5, 0], [5, 6], [0, 6]], true),
    ...dxfPoly('PIECES', [[5, 0], [10, 0], [10, 6], [5, 6]], true),
    ...dxfMtext('TEXTE', 2.5, 3.0, '{\\fArial;Séjour\\Pprincipal}'),
    ...dxfMtext('TEXTE', 7.5, 3.0, 'Véranda couverte')
  ];

  const resM = DxfImport.parseDXF(buildDxf(entities, { insunits: 6 }), { level: 1 });
  assert.equal(resM.unit, 'm');
  assert.equal(resM.walls.length, 5);
  assert.equal(resM.walls[0].level, 1);
  assert.ok(resM.stats.openingsSnapped >= 2, `openingsSnapped=${resM.stats.openingsSnapped}`);
  const allOpenings = resM.walls.flatMap(w => w.openings);
  assert.ok(allOpenings.some(o => o.type === 'door' && Math.abs(o.w - 0.9) < 0.05));
  assert.ok(allOpenings.some(o => o.type === 'window' && Math.abs(o.w - 1.6) < 0.05));

  assert.equal(resM.rooms.length, 2);
  const sejour = resM.rooms.find(r => /Séjour principal/.test(r.name));
  const veranda = resM.rooms.find(r => /Véranda/.test(r.name));
  assert.ok(sejour && sejour.habitable === true && Math.abs(sejour.area - 30) < 0.2);
  assert.ok(veranda && veranda.habitable === false && Math.abs(veranda.area - 30) < 0.2);

  // Même plan sans $INSUNITS mais en centimètres (emprise 1000 × 600) : détection automatique cm + avertissement.
  const cmEntities = [
    ...dxfPoly('MURS', [[0, 0], [1000, 0], [1000, 600], [0, 600]], true)
  ];
  const resAuto = DxfImport.parseDXF(buildDxf(cmEntities, { insunits: null }));
  assert.equal(resAuto.scaleToMeters, 0.01);
  assert.ok(resAuto.warnings.length >= 1, 'un avertissement doit signaler l’échelle déduite');
  assert.equal(resAuto.stats.widthM, 10);
  assert.equal(resAuto.stats.depthM, 6);
});

test('DxfImport rejette proprement les DXF binaires et contenus vides', () => {
  assert.throws(() => DxfImport.parseDXF('AutoCAD Binary DXF\r\n\x1a\x00'), /binaire/i);
  assert.throws(() => DxfImport.parseDXF(''), /Aucune entité/i);
});

test('Câblage éditeur : editor.html et editorAdvanced.js exposent et branchent DxfImport', () => {
  assert.match(read('editor.html'), /id="file-dxf"/);
  assert.match(read('editor.html'), /src="js\/dxfImport\.js"/);
  assert.match(read('js/editorAdvanced.js'), /DxfImport\.parseDXF/);
  assert.match(read('js/editorAdvanced.js'), /E\.commit\(\)/);
});
