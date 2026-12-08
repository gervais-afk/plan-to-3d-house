#!/usr/bin/env node
// Exporte en IFC les projets de l'atelier puis les fait contrôler par tools/valider-ifc.py (ifcopenshell).
//
//   node tools/valider-ifc.cjs                       → tous les projets de projects/
//   node tools/valider-ifc.cjs residence-verandas     → un projet
//   PYTHON=C:/chemin/python.exe node tools/valider-ifc.cjs
//
// Les fichiers .ifc sont écrits dans livraison/ifc/ : ce sont aussi ceux à ouvrir dans Archicad pour l'essai réel.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('node:child_process');
const BIMExport = require('../js/bimExport.js');

const ROOT = path.join(__dirname, '..');
const PROJECTS = path.join(ROOT, 'projects');
const OUT = path.join(ROOT, 'livraison', 'ifc');

const wanted = process.argv.slice(2);
const slugs = (wanted.length ? wanted : fs.readdirSync(PROJECTS))
  .filter(slug => fs.existsSync(path.join(PROJECTS, slug, 'project.json')));
if (!slugs.length) { console.error('Aucun projet trouvé.'); process.exit(2); }

fs.mkdirSync(OUT, { recursive: true });
const files = slugs.map(slug => {
  const project = JSON.parse(fs.readFileSync(path.join(PROJECTS, slug, 'project.json'), 'utf8'));
  const file = path.join(OUT, `${slug}.ifc`);
  fs.writeFileSync(file, BIMExport.exportToIFC(project, { projectName: project.meta?.name || slug }));
  return file;
});
console.log(`${files.length} fichier(s) IFC écrit(s) dans ${path.relative(ROOT, OUT)}`);

const candidates = [process.env.PYTHON, 'python', 'python3', 'py'].filter(Boolean);
for (const python of candidates) {
  const run = spawnSync(python, ['-I', path.join(__dirname, 'valider-ifc.py'), ...files], { stdio: 'inherit' });
  if (run.error && run.error.code === 'ENOENT') continue;
  process.exit(run.status ?? 1);
}
console.error('Python introuvable : indiquez-le avec la variable PYTHON (ifcopenshell requis).');
process.exit(2);
