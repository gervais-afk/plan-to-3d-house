// Régénère les balises <script> de editor.html depuis js/scriptManifest.js.
//   node tools/sync-scripts.cjs          → réécrit le bloc entre les repères
//   node tools/sync-scripts.cjs --check  → code de sortie 1 si la page n'est pas à jour
const fs = require('node:fs');
const path = require('node:path');
const ScriptManifest = require('../js/scriptManifest.js');

const root = path.resolve(__dirname, '..');
const START = '<!-- scripts:editor:start — généré par node tools/sync-scripts.cjs depuis js/scriptManifest.js, ne pas modifier à la main -->';
const END = '<!-- scripts:editor:end -->';

function block(indent = '  ') {
  const { editor, editorDeferred } = ScriptManifest.groups;
  return [
    START,
    ...editor.map(src => `<script src="${src}"></script>`),
    ...editorDeferred.map(src => `<script src="${src}" defer></script>`),
    END
  ].map(line => indent + line).join('\n');
}

function render(html) {
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const text = html.replace(/\r\n/g, '\n');
  const pattern = /^[ \t]*<!-- scripts:editor:start[^\n]*-->\n[\s\S]*?^[ \t]*<!-- scripts:editor:end -->/m;
  if (!pattern.test(text)) throw new Error('editor.html : repères <!-- scripts:editor:start/end --> introuvables.');
  return text.replace(pattern, block()).replace(/\n/g, eol);
}

module.exports = { block, render };

if (require.main === module) {
  const file = path.join(root, 'editor.html');
  const current = fs.readFileSync(file, 'utf8');
  const next = render(current);
  if (process.argv.includes('--check')) {
    if (next !== current) { console.error('editor.html n’est pas à jour : lancez node tools/sync-scripts.cjs'); process.exit(1); }
    console.log('editor.html est à jour.');
  } else if (next !== current) {
    fs.writeFileSync(file, next);
    console.log('editor.html mis à jour.');
  } else console.log('editor.html déjà à jour.');
}
