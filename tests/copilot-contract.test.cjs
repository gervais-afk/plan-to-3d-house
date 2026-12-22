// Contrat JSON v1, révision optimiste et revalidation isolée du copilote.
const test = require('node:test');
const assert = require('node:assert/strict');
const Actions = require('../js/assistantActions.js');
const Copilot = require('../js/architectCopilot.js');
const Furniture2D = require('../js/furniture2d.js');
const DesignEngine = require('../server/aiDesignEngine.js');

function makeProject() {
  return {
    meta: { name: 'Maison témoin', slug: 'maison-temoin', architect: 'Atelier', updated: '2026-12-01T10:00:00Z' },
    config: { wallHeight: 2.8, floorHeight: 3 },
    walls: [{ from: [0, 0], to: [6, 0], thick: 0.2, level: 0, openings: [] }],
    rooms: [{ id: 'salon', name: 'Séjour', level: 0, bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 6 }, habitable: true }],
    furniture: [
      { name: 'Canapé A', model: 'sofa', room: 'salon', level: 0, x: 1, z: 1, w: 1, d: 1, h: 0.8, elev: 0, dims: 'local', rotY: 0 },
      { name: 'Table B', model: 'table', room: 'salon', level: 0, x: 3, z: 1, w: 1, d: 1, h: 0.75, elev: 0, dims: 'local', rotY: 0 }
    ],
    stairwells: [],
    canopies: []
  };
}

function proposalFor(project, operations, overrides = {}) {
  const requiresStructuralConfirmation = Actions.requiresStructuralConfirmation(operations);
  return Actions.computeBaseRevision(project).then(baseRevision => ({
    schemaVersion: 1,
    baseRevision,
    proposalId: 'proposal_test_0001',
    summary: 'Proposition de test',
    operations,
    constraints: {
      preserveRoomBounds: true,
      maxFurnitureDisplacementM: 2.5,
      requireStructuralConfirmation: requiresStructuralConfirmation,
      ...(overrides.constraints || {})
    },
    expectedChecks: Actions.operationChecks(operations),
    ...overrides
  }));
}

test('contrat v1 : allowlist, clés exactes, unités bornées et consentement structurel', () => {
  const valid = {
    schemaVersion: 1,
    baseRevision: 'sha256:' + 'a'.repeat(64),
    proposalId: 'proposal_test_0001',
    summary: 'Déplacer le canapé',
    operations: [{ type: 'move_furniture', entityId: 'furniture:0:0', x: 1.5, z: 1.5, unit: 'm' }],
    constraints: { preserveRoomBounds: true, maxFurnitureDisplacementM: 2.5, requireStructuralConfirmation: false },
    expectedChecks: ['furniture', 'doors']
  };
  assert.equal(Actions.validateCopilotProposal(valid).ok, true);
  assert.equal(Actions.validateCopilotProposal({ ...valid, operations: [{ ...valid.operations[0], script: 'process.exit()' }] }).ok, false);
  assert.equal(Actions.validateCopilotProposal({ ...valid, operations: [{ ...valid.operations[0], x: 1001 }] }).ok, false);
  assert.equal(Actions.validateCopilotProposal({ ...valid, operations: [{ ...valid.operations[0], unit: 'cm' }] }).ok, false);
  const structural = { ...valid, operations: [{ type: 'fix_level_height', level: 0, height: 3, unit: 'm' }], expectedChecks: ['levels', 'rplus1', 'codeCompliance'] };
  assert.equal(Actions.validateCopilotProposal(structural).ok, false, 'un changement structurel exige un consentement dans le contrat');
});

test('schéma invalide refusé proprement et identifiants d’entité de forme exacte', () => {
  const valid = {
    schemaVersion: 1,
    baseRevision: 'sha256:' + 'a'.repeat(64),
    proposalId: 'proposal_test_0001',
    summary: 'Renommer une pièce',
    operations: [{ type: 'rename_room', entityId: 'room:0:0', name: 'Salon familial' }],
    constraints: { preserveRoomBounds: true, maxFurnitureDisplacementM: 2.5, requireStructuralConfirmation: false },
    expectedChecks: ['rooms']
  };
  const malformed = { ...valid, operations: [null] };
  assert.doesNotThrow(() => Actions.validateCopilotProposal(malformed));
  assert.equal(Actions.validateCopilotProposal(malformed).ok, false);
  assert.equal(Actions.validateCopilotProposal({ ...valid, operations: [{ ...valid.operations[0], entityId: 'room:0:0:1' }] }).ok, false);
  assert.equal(Actions.validateCopilotProposal({ ...valid, operations: [{ ...valid.operations[0], entityId: 'room:100:0' }] }).ok, false);
});

test('révision SHA-256 stable sur updated, mais sensible aux métadonnées du projet', async () => {
  const project = makeProject();
  const revision = await Actions.computeBaseRevision(project);
  const timestampOnly = structuredClone(project);
  timestampOnly.meta.updated = '2026-12-19T12:00:00Z';
  assert.equal(await Actions.computeBaseRevision(timestampOnly), revision);
  const renamed = structuredClone(project);
  renamed.meta.name = 'Autre maison';
  assert.notEqual(await Actions.computeBaseRevision(renamed), revision);
});

test('proposition périmée refusée avant mutation et avec demande de nouveau diagnostic', async () => {
  const project = makeProject();
  const proposal = await proposalFor(project, [{ type: 'rename_room', entityId: 'room:0:0', name: 'Séjour familial' }]);
  const changed = structuredClone(project);
  changed.meta.revision = 'B';
  const before = structuredClone(changed);
  const result = await Actions.simulateCopilotProposal(changed, proposal, { diagnoseProject: Copilot.diagnoseProject });
  assert.equal(result.ok, false);
  assert.equal(result.stale, true);
  assert.equal(result.failedRule, 'proposal.stale');
  assert.match(result.error, /relancez le diagnostic/i);
  assert.deepEqual(changed, before, 'le projet courant reste strictement inchangé');
});

test('revalidation bloquante expose la règle exacte sans modifier le projet source', async () => {
  const project = makeProject();
  const proposal = await proposalFor(project, [{ type: 'move_furniture', entityId: 'furniture:0:0', x: 2.5, z: 1, unit: 'm' }]);
  const before = structuredClone(project);
  const result = await Actions.simulateCopilotProposal(project, proposal, { diagnoseProject: Copilot.diagnoseProject });
  assert.equal(result.ok, false);
  assert.equal(result.blocked, true);
  assert.equal(result.failedRule, 'furniture.overlap');
  assert.match(result.error, /Règle furniture\.overlap/);
  assert.ok(result.diagnostics.delta.added.some(finding => finding.code === 'furniture.overlap'));
  assert.deepEqual(project, before, 'le projet source reste strictement inchangé après échec de revalidation');
  assert.equal(result.project, undefined, 'aucun projet simulé bloqué ne peut être appliqué');
});

test('fix_level_height refuse un niveau absent sans mutation', async () => {
  const project = makeProject();
  const proposal = await proposalFor(project, [{ type: 'fix_level_height', level: 2, height: 3, unit: 'm' }]);
  const before = structuredClone(project);
  const result = await Actions.simulateCopilotProposal(project, proposal, { diagnoseProject: Copilot.diagnoseProject });
  assert.equal(result.ok, false);
  assert.equal(result.failedRule, 'level.target_missing');
  assert.deepEqual(project, before);
});

test('contrôles incomplets sortent en unverifiable, jamais en conformité certifiée', () => {
  const report = Copilot.diagnoseProject({ config: {}, walls: [], rooms: [], furniture: [] });
  assert.equal(report.certification, false);
  assert.match(report.disclaimer, /ne constitue ni une certification réglementaire/);
  assert.equal(report.checks.rooms.status, 'incomplete');
  assert.equal(report.checks.roof.status, 'incomplete');
  assert.ok(report.findings.some(finding => finding.code === 'rooms.data_unverifiable' && finding.severity === 'unverifiable'));
  for (const finding of report.findings) {
    assert.deepEqual(Object.keys(finding).sort(), ['code', 'confidence', 'entityIds', 'evidence', 'level', 'severity']);
  }
});

test('sortie LLM à clé supplémentaire rejetée avant toute exécution', async () => {
  const project = makeProject();
  const before = structuredClone(project);
  const geminiClient = {
    isConfigured: () => true,
    generateText: async () => ({ text: JSON.stringify({ operations: [{ type: 'move_furniture', entityId: 'furniture:0:0', x: 2, z: 2, unit: 'm', execute: 'arbitrary' }] }) })
  };
  const result = await DesignEngine.computeNaturalLanguagePatch(project, 'déplace le canapé de façon créative', { geminiClient, rootDir: '/tmp' });
  assert.equal(result.ok, false);
  assert.equal(result.failedRule, 'proposal.allowlist');
  assert.match(result.error, /n’est pas autorisé/);
  assert.deepEqual(project, before);
});

test('ouverture legacy singulière reste modifiable via une opération indexée', async () => {
  const project = makeProject();
  delete project.walls[0].openings;
  project.walls[0].opening = { type: 'door', pos: 0.5, w: 0.8, h: 2.1 };
  const result = await DesignEngine.computeNaturalLanguagePatch(project, 'Élargis la porte à 0,90 m');
  assert.equal(result.ok, true, result.error);
  assert.equal(result.patchedProject.walls[0].opening.w, 0.9);
  assert.ok(Number.isFinite(result.patchedProject.walls[0].opening.at));
  assert.equal(project.walls[0].opening.w, 0.8, 'le projet source reste inchangé');
});

test('diagnostics uniformes couvrent murs, ouvertures, HSP, porte 0,90 m et trémie', () => {
  const project = makeProject();
  project.config.wallHeight = 2.3;
  project.walls[0].openings = [
    { type: 'door', at: 0.3, w: 0.8, h: 2.5, sill: 0 },
    { type: 'window', at: 0.55, w: 1, h: 1.1, sill: 0.8 }
  ];
  project.walls.push({ from: [0, 0], to: [6, 0], level: 0, openings: [] });
  project.walls.push({ from: [0, 0], to: [6, 0], level: 1, openings: [] });
  project.rooms.push({ id: 'chambre', name: 'Chambre', level: 1, bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 6 } });
  project.stairwells = [{ level: 0, xMin: 1, xMax: 2, zMin: 1, zMax: 3 }];
  const report = Copilot.diagnoseProject(project);
  const codes = new Set(report.findings.map(finding => finding.code));
  assert.ok(codes.has('walls.overlap'));
  assert.ok(codes.has('openings.outside_wall'));
  assert.ok(codes.has('openings.overlap'));
  assert.ok(codes.has('openings.height_exceeds_wall'));
  assert.ok(codes.has('doors.clear_width'), 'largeur de porte évaluée contre le repère explicite de 0,90 m');
  assert.ok(codes.has('rplus1.stairwell'), 'absence de trémie correspondante détectée par le validateur R+1');
  assert.ok(report.findings.every(finding => ['error', 'warning', 'unverifiable'].includes(finding.severity)));
});

test('diagnostic mobilier standardisé signale un meuble hors pièce et un chevauchement', () => {
  const project = makeProject();
  project.furniture[0].x = 5.8;
  project.furniture[0].z = 5.8;
  const findings = Furniture2D.inspectFurnitureProject(project);
  assert.ok(findings.some(finding => finding.code === 'furniture.outside_room' && finding.severity === 'error'));
  project.furniture[0].x = 2.5;
  project.furniture[0].z = 1;
  assert.ok(Furniture2D.inspectFurnitureProject(project).some(finding => finding.code === 'furniture.overlap'));
});

test('suppression groupée de meubles conserve les index de la révision source', async () => {
  const project = makeProject();
  const proposal = await proposalFor(project, [
    { type: 'remove_furniture', entityId: 'furniture:0:0' },
    { type: 'remove_furniture', entityId: 'furniture:0:1' }
  ]);
  const result = Actions.applyCopilotOperations(project, proposal);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.project.furniture.length, 0, 'les deux IDs initiaux sont résolus avant de réindexer le tableau');
  assert.equal(project.furniture.length, 2, 'la simulation ne modifie jamais le projet source');
});

test('renommer une pièce ne transforme pas un chevauchement géométrique préexistant en nouveau blocage', async () => {
  const project = makeProject();
  project.furniture = [];
  project.rooms.push({ id: 'cuisine', name: 'Cuisine', level: 0, bounds: { xMin: 4, xMax: 8, zMin: 1, zMax: 4 } });
  const proposal = await proposalFor(project, [{ type: 'rename_room', entityId: 'room:0:1', name: 'Cuisine ouverte' }]);
  const result = await Actions.simulateCopilotProposal(project, proposal, { diagnoseProject: Copilot.diagnoseProject });
  assert.equal(result.ok, true, result.error);
  assert.ok(result.diagnostics.delta.unchanged.some(finding => finding.code === 'rooms.overlap'));
  assert.equal(result.diagnostics.delta.added.some(finding => finding.code === 'rooms.overlap'), false);
});

test('suppression de mobilier compare les constats restants sans faux blocage après réindexation', async () => {
  const project = makeProject();
  project.furniture = [
    { ...project.furniture[0], name: 'Meuble à retirer', x: 0.6, z: 0.6, w: 0.4, d: 0.4 },
    { ...project.furniture[0], name: 'Canapé B', x: 3, z: 1 },
    { ...project.furniture[1], name: 'Table C', x: 3.5, z: 1 }
  ];
  const proposal = await proposalFor(project, [{ type: 'remove_furniture', entityId: 'furniture:0:0' }]);
  const result = await Actions.simulateCopilotProposal(project, proposal, { diagnoseProject: Copilot.diagnoseProject });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.project.furniture.length, 2);
  assert.ok(result.diagnostics.delta.unchanged.some(finding => finding.code === 'furniture.overlap'));
  assert.equal(result.diagnostics.delta.added.some(finding => finding.code === 'furniture.overlap'), false);
});
