#!/usr/bin/env node
/**
 * Lit un plan de fondation et/ou de coffrage en PDF, contrôle que rien n'est oublié, compare les deux.
 *
 *   node tools/lire-structure.cjs fondation.pdf [coffrage.pdf] [--sortie dossier]
 *
 * Écrit `lecture-structure.html` (plan annoté) et `lecture-structure.json`. Code de sortie 2 s'il reste un point à corriger.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const S = require('../server/structureSheet.js'), Report = require('../server/structureReport.js');

async function main() {
  const args = process.argv.slice(2), at = args.indexOf('--sortie');
  const out = at >= 0 ? path.resolve(args[at + 1] || '.') : process.cwd();
  const files = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
  if (!files.length) throw new Error('Exemple : node tools/lire-structure.cjs fondation.pdf coffrage.pdf');
  const readings = [];
  for (const f of files) readings.push(await S.readPdf(f));
  const of = type => readings.find(r => r.lecture.type === type)?.lecture;
  const comparison = of('fondation') && of('coffrage') ? S.compare(of('fondation'), of('coffrage')) : null;
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'lecture-structure.html'), Report.html(readings, comparison));
  fs.writeFileSync(path.join(out, 'lecture-structure.json'), JSON.stringify({ plans: readings.map(r => r.lecture), comparaison: comparison }, null, 1));
  for (const { lecture: l } of readings) console.log(`${l.type} : ${l.poteaux.length} poteaux, ${l.semelles.length || l.dalles.length} ${l.semelles.length ? 'semelles' : 'panneaux'}, ${l.explique} % expliqué, ${l.controles.filter(c => c.niveau === 'bloquant').length} point(s) à corriger`);
  const blocked = [...readings.flatMap(r => r.lecture.controles), ...(comparison?.controles || [])].filter(c => c.niveau === 'bloquant');
  blocked.forEach(c => console.log(`À corriger : ${c.message}`));
  console.log(`Compte rendu : ${path.join(out, 'lecture-structure.html')}`);
  if (blocked.length) process.exitCode = 2;
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
