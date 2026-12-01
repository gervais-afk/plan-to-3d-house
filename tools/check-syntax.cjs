// Vérifie la syntaxe de serve.js et de tout server/ (npm run build / npm run lint).
// `node --check a.js b.js` ne contrôle que le premier fichier : on les vérifie un par un.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const files = ['serve.js'];
(function walk(dir) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel);
    else if (entry.name.endsWith('.js')) files.push(rel);
  }
})('server');

let failed = 0;
for (const file of files) {
  try { execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' }); }
  catch (error) { failed++; process.stderr.write(`✗ ${file}\n${error.stderr}\n`); }
}
console.log(`${files.length - failed}/${files.length} fichiers serveur valides.`);
process.exit(failed ? 1 : 0);
