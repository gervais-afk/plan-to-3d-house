const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const IfcImport = require('../js/ifcImport.js');
const BIMExport = require('../js/bimExport.js');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function loadWithHouseAuto() {
  const ctx = { console, Math, JSON };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of ['levelHeights.js', 'houseDataCore.js', 'projectLoader.js', 'bimExport.js']) {
    vm.runInContext(read(path.join('js', file)), ctx, { filename: file });
  }
  return vm.runInContext('BIMExport', ctx);
}

test('IfcImport.decodeStepText décode accents \\X2\\, \\X\\ et apostrophes doublées', () => {
  assert.equal(IfcImport.decodeStepText("R\\X2\\00E9\\X0\\sidence d''architecture"), "Résidence d'architecture");
  assert.equal(IfcImport.decodeStepText('Rez-de-chauss\\X\\E9e'), 'Rez-de-chaussée');
});

test('IfcImport lit en aller-retour un IFC2X3 complet (niveaux, murs, ouvertures, pièces, poteaux et escalier)', () => {
  const verandas = JSON.parse(read('projects/residence-verandas/project.json'));
  const BIM = loadWithHouseAuto();
  const ifc = BIM.exportToIFC(verandas, { projectName: verandas.meta.name });
  const parsed = IfcImport.parseIFC(ifc, { filename: 'residence-verandas.ifc' });

  assert.equal(parsed.schema, 'IFC2X3');
  assert.equal(parsed.unit, 'm');
  assert.equal(parsed.levels.length, 2);
  assert.equal(parsed.walls.length, verandas.walls.length);
  const expectedOpenings = verandas.walls.reduce((s, w) => s + (w.openings || []).length, 0);
  assert.equal(parsed.stats.openingsImported, expectedOpenings);
  assert.equal(parsed.rooms.length, verandas.rooms.length);
  assert.equal(parsed.columns.length, verandas.columns.length);
  assert.ok(parsed.stairwells.length >= 1, 'trémie/escalier récupéré');
  assert.ok(parsed.walls.every(w => w.from[0] >= -0.01 && w.from[1] >= -0.01));
});

test('IfcImport gère un IFC4 Archicad (mm, Axis Curve2D + Tessellation PolygonalFaceSet + portes)', () => {
  const ifc4 = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
    "FILE_NAME('archicad28.ifc','2026-12-10T10:00:00',('Arch'),('Cabinet'),'','','');",
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    '#1=IFCPROJECT(\'001\',$,\'Villa\\X\\E9\',$,$,$,$,(#10),#11);',
    '#10=IFCGEOMETRICREPRESENTATIONCONTEXT($,\'Model\',3,1.E-05,#12,$);',
    '#11=IFCUNITASSIGNMENT((#13));',
    '#13=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);',
    '#14=IFCCARTESIANPOINT((0.,0.,0.));',
    '#15=IFCDIRECTION((0.,0.,1.));',
    '#16=IFCDIRECTION((1.,0.,0.));',
    '#12=IFCAXIS2PLACEMENT3D(#14,#15,#16);',
    '#20=IFCLOCALPLACEMENT($,#12);',
    '#21=IFCSITE(\'s1\',$,\'Terrain\',$,$,#20,$,$,.ELEMENT.,$,$,$,$,$);',
    '#22=IFCLOCALPLACEMENT(#20,#12);',
    '#23=IFCBUILDING(\'b1\',$,\'Villa\',$,$,#22,$,$,.ELEMENT.,$,$,$);',
    '#24=IFCLOCALPLACEMENT(#22,#12);',
    '#25=IFCBUILDINGSTOREY(\'st0\',$,\'Rez-de-chauss\\X\\E9e\',$,$,#24,$,$,.ELEMENT.,0.);',
    '#26=IFCCARTESIANPOINT((0.,0.,3000.));',
    '#27=IFCAXIS2PLACEMENT3D(#26,#15,#16);',
    '#28=IFCLOCALPLACEMENT(#22,#27);',
    '#29=IFCBUILDINGSTOREY(\'st1\',$,\'Etage 1\',$,$,#28,$,$,.ELEMENT.,3000.);',
    '#30=IFCCARTESIANPOINTLIST2D(((0.,0.),(8000.,0.)));',
    '#31=IFCINDEXEDPOLYCURVE(#30,(IFCLINEINDEX((1,2))),$);',
    '#32=IFCCARTESIANPOINTLIST3D(((0.,-125.,0.),(8000.,-125.,0.),(8000.,125.,0.),(0.,125.,0.)));',
    '#33=IFCPOLYGONALFACESET(#32,.T.,$,$);',
    '#34=IFCSHAPEREPRESENTATION(#10,\'Axis\',\'Curve2D\',(#31));',
    '#35=IFCSHAPEREPRESENTATION(#10,\'Body\',\'Tessellation\',(#33));',
    '#36=IFCPRODUCTDEFINITIONSHAPE($,$,(#34,#35));',
    '#37=IFCLOCALPLACEMENT(#24,#12);',
    '#38=IFCWALL(\'w1\',$,\'MurExt-01\',$,$,#37,#36,$,.NOTDEFINED.);',
    '#40=IFCCARTESIANPOINT((3000.,0.,0.));',
    '#41=IFCAXIS2PLACEMENT3D(#40,#15,#16);',
    '#42=IFCLOCALPLACEMENT(#37,#41);',
    '#43=IFCOPENINGELEMENT(\'op1\',$,#42,$,$);',
    '#44=IFCRELVOIDSELEMENT(\'v1\',$,$,$,#38,#43);',
    '#45=IFCLOCALPLACEMENT(#42,#12);',
    '#46=IFCDOOR(\'d1\',$,\'Porte entr\\X\\E9e\',$,$,#45,$,$,2100.,1000.,.DOOR.,$,$);',
    '#47=IFCRELFILLSELEMENT(\'f1\',$,$,$,#43,#46);',
    '#50=IFCRECTANGLEPROFILEDEF(.AREA.,$,#51,8000.,5000.);',
    '#51=IFCAXIS2PLACEMENT2D(#52,$);',
    '#52=IFCCARTESIANPOINT((4000.,2500.));',
    '#53=IFCEXTRUDEDAREASOLID(#50,#12,#15,2800.);',
    '#54=IFCSHAPEREPRESENTATION(#10,\'Body\',\'SweptSolid\',(#53));',
    '#55=IFCPRODUCTDEFINITIONSHAPE($,$,(#54));',
    '#56=IFCSPACE(\'sp1\',$,\'S\\X\\E9jour\',$,$,#24,#55,\'S\\X\\E9jour\',.ELEMENT.,.INTERNAL.,$);',
    '#60=IFCRELCONTAINEDINSPATIALSTRUCTURE(\'c0\',$,$,$,(#38,#46),#25);',
    '#61=IFCRELAGGREGATES(\'a0\',$,$,$,#25,(#56));',
    'ENDSEC;',
    'END-ISO-10303-21;'
  ].join('\n');

  const parsed = IfcImport.parseIFC(ifc4, { filename: 'archicad28.ifc' });
  assert.equal(parsed.schema, 'IFC4');
  assert.equal(parsed.unit, 'mm');
  assert.equal(parsed.walls.length, 1);
  assert.equal(parsed.walls[0].thick, 0.25);
  assert.equal(parsed.walls[0].openings.length, 1);
  assert.equal(parsed.walls[0].openings[0].type, 'door');
  assert.equal(parsed.walls[0].openings[0].w, 1);
  assert.equal(parsed.walls[0].openings[0].h, 2.1);
  assert.equal(parsed.rooms.length, 1);
  assert.equal(parsed.rooms[0].name, 'Séjour');
});

const realArchicadSample = 'C:\\Users\\HP\\Desktop\\Archi Cam AI\\archi-cameroun-ai\\data\\samples\\duplex_r+1.ifc';
if (fs.existsSync(realArchicadSample)) {
  test('IfcImport lit réellement l’échantillon Archicad 28 duplex_r+1.ifc (3,32 Mo)', () => {
    const parsed = IfcImport.parseIFC(fs.readFileSync(realArchicadSample, 'utf8'), { filename: 'duplex_r+1.ifc' });
    assert.equal(parsed.schema, 'IFC4');
    assert.equal(parsed.unit, 'mm');
    assert.ok(parsed.walls.length >= 25, `walls=${parsed.walls.length}`);
    assert.ok(parsed.levels.length >= 2, `levels=${parsed.levels.length}`);
    assert.ok(parsed.stats.openingsImported >= 20, `openings=${parsed.stats.openingsImported}`);
    assert.ok(parsed.stairwells.length >= 1, `stairwells=${parsed.stairwells.length}`);
  });
}

test('IfcImport rejette un contenu non IFC', () => {
  assert.throws(() => IfcImport.parseIFC('pas un fichier ifc'), /ISO-10303-21/);
});

test('Câblage éditeur : editor.html et editorAdvanced.js exposent Importer un IFC', () => {
  const html = read('editor.html');
  const adv = read('js/editorAdvanced.js');
  assert.ok(html.includes('id="file-ifc"'));
  assert.ok(html.includes('id="btn-import-ifc"'));
  assert.ok(adv.includes('IfcImport.parseIFC'));
});
