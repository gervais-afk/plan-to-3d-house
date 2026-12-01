// Analyse statique des scripts du navigateur : globals fournis et références vers ceux d'autres scripts.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

/** Globals déclarés au premier niveau ou attachés à window/globalThis par un script de js/. */
function providedGlobals(src) {
  const names = new Set();
  for (const m of src.matchAll(/^(?:const|let|var|function|class|async function)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of src.matchAll(/(?:window|globalThis)\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)) names.add(m[1]);
  return names;
}

/** Retire commentaires et chaînes simples pour ne garder que le code. */
function codeOnly(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
}

function references(src, name) {
  return new RegExp(`(?<![.\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(src);
}

/**
 * Pour une séquence ordonnée de scripts, liste les références à un global fourni par un script
 * chargé PLUS TARD dans la même séquence : [{ script, global, provider }].
 */
function forwardReferences(sequence, vendorGlobals = {}) {
  const providers = new Map();
  const sources = new Map();
  for (const src of sequence) {
    const file = path.join(ROOT, src);
    const text = fs.readFileSync(file, 'utf8');
    sources.set(src, codeOnly(text));
    const names = vendorGlobals[src] || (src.startsWith('js/') ? [...providedGlobals(text)] : []);
    for (const name of names) if (name.length >= 3 && !providers.has(name)) providers.set(name, src);
  }
  const found = [];
  sequence.forEach((src, index) => {
    const code = sources.get(src);
    for (const [name, provider] of providers) {
      if (provider === src || sequence.indexOf(provider) < index) continue;
      if (references(code, name)) found.push({ script: src, global: name, provider });
    }
  });
  return found;
}

module.exports = { ROOT, providedGlobals, forwardReferences };
