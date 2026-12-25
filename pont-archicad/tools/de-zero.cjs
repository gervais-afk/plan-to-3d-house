#!/usr/bin/env node
/**
 * DE ZÉRO AU DOSSIER : une seule commande, trois points de départ, la même chaîne pour tous les projets.
 *
 *   node tools/de-zero.cjs plan.pdf --nom "Maison X" --style "Cabinet X"            un PDF dessiné sur ordinateur
 *   node tools/de-zero.cjs --texte "Villa de 120 m², 3 chambres" --nom "Maison X"   une description
 *   node tools/de-zero.cjs maison-x --style "Cabinet X"                             un projet ArchiCam (image ou croquis lus dans l'éditeur)
 *
 * Options : [--port 19723] [--cabinet archicam] [--valide] [--sans-planches]
 * Sans --valide, un nouveau plan s'arrête avant Archicad : l'architecte le contrôle dans ArchiCam Studio, puis relance
 * avec le nom du projet. Seule la maquette déjà créée par le pont est remplacée dans Archicad.
 */
'use strict';
const { spawnSync } = require('node:child_process'), fs = require('node:fs'), path = require('node:path'), { ROOT } = require('./suivi.cjs');
const args = process.argv.slice(2), value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const FLAGS = ['--nom', '--texte', '--style', '--port', '--cabinet'], source = args.find((a, i) => !a.startsWith('--') && !FLAGS.includes(args[i - 1]));
const pass = (...flags) => flags.flatMap(f => (value(f) ? [f, value(f)] : []));
function step(title, file, list) {
  console.log(`\n== ${title}`);
  const { status } = spawnSync(process.execPath, [file, ...list], { stdio: 'inherit' });
  if (status === 2) return console.log(`  [ATTENTION] « ${title} » : terminé, mais Archicad a refusé une partie des éléments.`);
  if (status !== 0) { console.error(`[ARRÊT] « ${title} » n'est pas allé au bout : corrigez le point signalé, puis relancez.`); process.exit(1); }
}
const slugOf = require('./cabinet.cjs').slugOf, tool = f => path.join(__dirname, f), texte = value('--texte'), nouveau = Boolean(texte) || /\.pdf$/i.test(source || '');
if (!nouveau && !/^[a-z0-9][a-z0-9-]*$/.test(source || '')) { console.error('Donnez un PDF, --texte "…" ou le nom d’un projet. Une image se lit d’abord dans l’éditeur (« Lecture IA »).'); process.exit(1); }
if (nouveau && !value('--nom')) { console.error('Ajoutez --nom "Maison X".'); process.exit(1); }
const slug = nouveau ? slugOf(value('--nom')).slice(0, 48) : source;
if (nouveau) {
  step('Lecture du plan et ameublement', path.join(ROOT, 'tools', 'plan-depuis.cjs'), [...(texte ? ['--texte', texte] : [path.resolve(source)]), '--nom', value('--nom')]);
  if (!args.includes('--valide')) { console.log(`\nContrôlez le projet « ${value('--nom')} » dans ArchiCam Studio, puis lancez :\n  node tools/de-zero.cjs ${slug}${value('--style') ? ` --style "${value('--style')}"` : ''}`); process.exit(0); }
}
const common = [slug, ...pass('--style', '--port', '--cabinet')];
/** Projets dont le dossier de plans ou les planches sont dans le fichier Archicad ouvert : leurs cotes gêneraient la nouvelle maquette. */
async function ouverts(fichier) {
  let all = {};
  try { all = JSON.parse(fs.readFileSync(path.join(__dirname, '..', fichier), 'utf8')); } catch { return []; }
  const here = new Set((await require('./tapir.cjs')(value('--port') || '19723').tapir('GetAllElements')).elements.map(e => e.elementId.guid));
  return Object.keys(all).filter(s => all[s].elements.some(g => here.has(g)));
}
(async () => {
  for (const s of await ouverts('.presentations.json')) step(`Anciennes planches (${s})`, tool('presenter.cjs'), [s, ...pass('--port', '--cabinet'), '--retirer']);
  for (const s of await ouverts('.dossiers.json')) step(`Ancien dossier de plans (${s})`, tool('dossier-architecture.cjs'), [s, ...pass('--port', '--cabinet'), '--retirer']);
  step('Maquette dans Archicad', tool('archicam-to-archicad.cjs'), [...common, '--clean']);
  step('Meubles, escalier et sols', tool('meubler.cjs'), common);
  step('Plans, coupes, façades et PDF', tool('dossier-architecture.cjs'), common);
  if (!args.includes('--sans-planches')) step('Planches de présentation', tool('presenter.cjs'), common);
})().catch(e => { console.error(`[ERREUR] Archicad ne répond pas : ${e.message}`); process.exitCode = 1; });
