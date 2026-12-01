const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PdfIdentity = require('../js/pdfIdentity.js');
const { createEditorSandbox } = require('./helpers/editorHarness.cjs');


test('editor.html expose le bouton « Informations du projet » et son dialogue', () => {
  const html = fs.readFileSync(path.join(ROOT, 'editor.html'), 'utf8');
  assert.match(html, /id="btn-project-info"[^>]*>Informations du projet<\/button>/);
  assert.match(html, /<dialog id="dlg-project-info"[^>]*>/);
  assert.match(html, /id="dlg-project-info-body"/);
});

test('aller-retour de residence-verandas : meta.description survit et aucun champ administratif n’est inventé', () => {
  const { api } = createEditorSandbox();
  const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'residence-verandas', 'project.json'), 'utf8'));

  api.loadProject(original, { keepExtras: true });
  const saved = api.toProjectJson('2026-11-25T10:00:00.000Z');

  assert.equal(saved.meta.name, original.meta.name);
  assert.equal(saved.meta.slug, original.meta.slug);
  assert.equal(saved.meta.subtitle, original.meta.subtitle);
  assert.equal(saved.meta.description, original.meta.description);
  assert.equal(saved.meta.client, '');
  assert.equal(saved.meta.clientVisible, false);
  for (const absent of ['architect', 'location', 'phase', 'revision', 'reference', 'issueDate', 'status', 'concept', 'contact']) {
    assert.equal(saved.meta[absent], undefined, `le champ absent ${absent} ne doit pas être inventé`);
  }
});

test('aller-retour complet : tous les champs meta survivent sans perte ni déformation', () => {
  const { api } = createEditorSandbox();
  const fullProject = {
    meta: {
      name: 'VILLA ACACIA',
      slug: 'villa-acacia',
      subtitle: 'Maison R+1 avec patio central',
      client: 'M. & Mme Mbarga',
      clientVisible: true,
      reference: 'ARC-2026-014',
      architect: 'Atelier Nkoa',
      location: 'Yaoundé — Bastos',
      phase: 'APS',
      revision: 'B',
      issueDate: '2026-10-15',
      status: 'En validation client',
      concept: 'Double orientation nord-sud\nVentilation traversante naturelle',
      contact: 'atelier@nkoa-archi.cm',
      description: 'Ligne 1 : rez-de-chaussée ouvert sur terrasse.\nLigne 2 : étage nuit protégé par brise-soleil.'
    },
    config: { wallHeight: 2.9, floorHeight: 3 },
    walls: [{ from: [0, 0], to: [6, 0], thick: 0.25, type: 'ext', level: 0, openings: [] }],
    rooms: [{ id: 'sejour', name: 'SÉJOUR', level: 0, bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 4 }, floorType: 'parquet', habitable: true, desc: '' }]
  };

  api.loadProject(fullProject);
  const first = api.toProjectJson('2026-11-25T10:00:00.000Z');
  api.loadProject(first);
  const second = api.toProjectJson('2026-11-25T10:05:00.000Z');

  for (const field of ['name', 'subtitle', 'client', 'clientVisible', 'reference', 'architect', 'location', 'phase', 'revision', 'issueDate', 'status', 'concept', 'contact', 'description']) {
    assert.equal(first.meta[field], fullProject.meta[field], `premier aller-retour sur meta.${field}`);
    assert.equal(second.meta[field], fullProject.meta[field], `second aller-retour sur meta.${field}`);
  }
});

test('la fiche « Informations du projet » s’ouvre dans un dialogue même lorsqu’un mur est sélectionné', () => {
  const { api, byId } = createEditorSandbox();
  const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'residence-verandas', 'project.json'), 'utf8'));
  api.loadProject(original, { keepExtras: true });

  const wall = api.S.p.walls[0];
  assert.ok(wall, 'au moins un mur doit être présent');
  api.select({ kind: 'wall', obj: wall });
  assert.equal(api.S.sel.kind, 'wall');
  assert.match(byId.get('ed-props').innerHTML, /<h3>Mur<\/h3>/);

  byId.get('btn-project-info').click();
  const dlg = byId.get('dlg-project-info');
  const body = byId.get('dlg-project-info-body');
  assert.equal(dlg.open, true, 'le dialogue doit être ouvert');
  assert.equal(api.S.sel.kind, 'wall', 'la sélection du mur doit rester intacte');

  const descInput = body.querySelector('[data-key="description"]');
  assert.ok(descInput, 'le champ Description doit être présent dans la fiche');
  assert.equal(descInput.tagName, 'TEXTAREA');
  assert.equal(descInput.value, original.meta.description);

  assert.match(body.innerHTML, /utilisé dans les PDF/, 'les champs du cartouche portent le repère « utilisé dans les PDF »');
});

test('missingFields se met à jour dès la saisie du maître d’ouvrage dans la fiche', () => {
  const { api, byId } = createEditorSandbox();
  const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'residence-verandas', 'project.json'), 'utf8'));
  api.loadProject(original, { keepExtras: true });

  byId.get('btn-project-info').click();
  const body = byId.get('dlg-project-info-body');
  const bannerBefore = body.querySelector('[data-pdf-missing]');
  assert.ok(bannerBefore, 'la liste des champs vides doit être affichée');
  assert.match(bannerBefore.textContent, /Maître d'ouvrage/);

  const clientInput = body.querySelector('[data-key="client"]');
  assert.ok(clientInput, 'le champ client doit être présent');
  clientInput.value = 'Mme Fouda';
  clientInput.dispatchEvent('change');

  assert.equal(api.S.p.meta.client, 'Mme Fouda');
  const bannerAfter = body.querySelector('[data-pdf-missing]');
  assert.doesNotMatch(bannerAfter.textContent, /Maître d'ouvrage/);
  const check = PdfIdentity.missingFields({ meta: api.S.p.meta });
  assert.ok(!check.missing.includes("Maître d'ouvrage"));
});
