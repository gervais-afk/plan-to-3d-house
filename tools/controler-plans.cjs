#!/usr/bin/env node
/**
 * Contrôle un dossier de plans PDF : chaque plan selon sa fiche (connaissances/dessin), puis les plans entre eux.
 *
 *   node tools/controler-plans.cjs "dossier de PDF" [--sortie dossier]
 *
 * Écrit `controle-plans.html`. Seule la première page de chaque PDF est lue. Code de sortie 2 s'il reste un point à corriger.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const Checks = require('../server/sheetChecks.js'), Structure = require('../server/structureSheet.js'), Report = require('../server/structureReport.js');

const pdfs = p => fs.statSync(p).isDirectory() ? fs.readdirSync(p).sort().flatMap(f => fs.statSync(path.join(p, f)).isDirectory() || /\.pdf$/i.test(f) ? pdfs(path.join(p, f)) : []) : [p];

async function main() {
  const args = process.argv.slice(2), at = args.indexOf('--sortie');
  const given = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
  const files = given.flatMap(pdfs);
  if (!files.length) throw new Error('Aucun PDF. Exemple : node tools/controler-plans.cjs "mes plans"');
  const out = at >= 0 ? path.resolve(args[at + 1] || '.') : process.cwd();
  const sheets = await Checks.readSet(files), one = type => sheets.find(s => s.type === type && s.structure)?.structure;
  const comparison = one('fondation') && one('coffrage') ? Structure.compare(one('fondation'), one('coffrage')) : null;
  const dossier = Checks.checkSet(sheets), blocked = [...dossier, ...(comparison?.controles || []), ...sheets.flatMap(s => s.controles)].filter(c => c.niveau === 'bloquant');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'controle-plans.html'), Report.html(sheets.filter(s => s.reading).map(s => s.reading), comparison, { dossier, others: sheets.filter(s => !s.reading) }));
  console.log(`${sheets.length} plans lus, ${blocked.length} point(s) à corriger.`);
  blocked.forEach(c => console.log(`À corriger : ${c.message}`));
  console.log(`Compte rendu : ${path.join(out, 'controle-plans.html')}`);
  if (blocked.length) process.exitCode = 2;
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
