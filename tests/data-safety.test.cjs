// Sûreté des données : écritures atomiques, mise à jour des manifestes et version du format de project.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { atomicFile, writeJsonAtomic, updateManifest } = require('../server/http');
const { CURRENT_SCHEMA_VERSION, MIGRATIONS, migrateProject, schemaVersionOf } = require('../server/projectSchema');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'donnees-'));

test('atomicFile / writeJsonAtomic : contenu complet, aucun fichier temporaire laissé', t => {
  const dir = temp(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'manifest.json');
  writeJsonAtomic(file, { version: 1, items: [{ id: 'a' }] });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, items: [{ id: 'a' }] });
  atomicFile(file, Buffer.from('remplacé'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'remplacé');
  assert.deepEqual(fs.readdirSync(dir), ['manifest.json']);
});

test('atomicFile : un échec d’écriture laisse l’ancien fichier intact', t => {
  const dir = temp(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'project.json');
  fs.writeFileSync(file, '{"ancien":true}');
  // Une donnée non sérialisable fait échouer writeFileSync avant le renommage.
  assert.throws(() => atomicFile(file, Symbol('invalide')));
  assert.equal(fs.readFileSync(file, 'utf8'), '{"ancien":true}');
  assert.deepEqual(fs.readdirSync(dir), ['project.json']);
});

test('updateManifest : crée, modifie, renvoie le résultat et refuse un manifeste illisible sans l’écraser', t => {
  const dir = temp(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'manifest.json');
  const count = updateManifest(file, manifest => { manifest.items.push({ id: 'film' }); return manifest.items.length; });
  assert.equal(count, 1);
  updateManifest(file, manifest => { manifest.items.push({ id: 'vue' }); });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).items.map(item => item.id), ['film', 'vue']);

  fs.writeFileSync(file, '{"items":"cassé"}');
  assert.throws(() => updateManifest(file, manifest => manifest.items.push({ id: 'x' })), /Manifeste invalide/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"items":"cassé"}', 'le manifeste existant n’est jamais remplacé par une liste vide');
});

test('projectSchema : les anciens projets sont datés, les formats futurs refusés', () => {
  assert.equal(CURRENT_SCHEMA_VERSION, Math.max(...Object.keys(MIGRATIONS).map(Number)), 'une migration par version');
  const legacy = { meta: { name: 'Ancien' }, config: {}, walls: [], rooms: [] };
  assert.equal(schemaVersionOf(legacy), 0);
  const migrated = migrateProject(legacy);
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.meta.name, 'Ancien');
  assert.equal(migrateProject(migrated).schemaVersion, CURRENT_SCHEMA_VERSION, 'idempotent');

  assert.throws(() => migrateProject({ schemaVersion: CURRENT_SCHEMA_VERSION + 1 }), err => err.status === 409);
  assert.throws(() => migrateProject({ schemaVersion: 'v2' }), err => err.status === 422);
  assert.equal(migrateProject(null), null);
});

test('Projets de démonstration : tous lisibles par le format courant', () => {
  const projects = path.join(__dirname, '..', 'projects');
  for (const slug of fs.readdirSync(projects)) {
    const file = path.join(projects, slug, 'project.json');
    if (!fs.existsSync(file)) continue;
    const project = migrateProject(JSON.parse(fs.readFileSync(file, 'utf8')));
    assert.equal(project.schemaVersion, CURRENT_SCHEMA_VERSION, slug);
  }
});
