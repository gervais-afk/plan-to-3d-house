// Copie récursive d'un dossier dans un bac à sable de test.
// fs.cpSync plante Node sous Windows quand le chemin contient des accents (« plan de maison animé ») :
// on copie donc fichier par fichier.
const fs = require('fs');
const path = require('path');

function copyTree(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name), to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

/** Copie server/ et js/ : tous les modules que serve.js charge. */
function copyServerModules(source, destination) {
  for (const part of ['server', 'js']) copyTree(path.join(source, part), path.join(destination, part));
}

module.exports = { copyTree, copyServerModules };
