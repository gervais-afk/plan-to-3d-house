// Fiches de connaissances/dessin : l'assistant reçoit la partie « En bref » des fiches qui touchent la question.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const DIR = path.join(__dirname, '..', 'connaissances', 'dessin');
const SUBJECTS = [
  ['fondation', /fondation|semelle|longrine|soubassement/],
  ['coffrage', /coffrage|poutre|dalle|tremie|plancher|hourdis|portee/],
  ['ferraillage', /ferraillage|armature|acier|\bha ?\d/],
  ['escalier', /escalier|marche|giron|blondel/],
  ['coupe', /\bcoupes?\b/],
  ['facade', /facade|elevation/],
  ['toiture', /toit|charpente|cheneau|faitage/],
  ['reseaux', /electri|plomberie|prise|interrupteur|evacuation|assainissement|sanitaire/],
  ['masse-et-permis', /permis|plan de masse|urbanisme|mairie/],
  ['presentation', /planche|mise en page|presentation|waouh|sublimer|rendu du plan/],
  ['climat', /climat|ventil|chaleur|orientation|bioclim/],
  ['traits', /trait|hachure|pointille|interrompu|epaisseur de ligne|legende/],
  ['cotes-et-reperes', /\bcotes?\b|cotation|\baxes?\b|niveau|cartouche/],
  ['distribution', /distribution|plan d.etage|veranda|cloison|couloir|circulation/]
];
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function brief(name) {
  try {
    const text = fs.readFileSync(path.join(DIR, `${name}.md`), 'utf8').replace(/\r\n/g, '\n');
    return (text.match(/^## En bref\n([\s\S]*?)(?=\n## |$(?![\s\S]))/m) || [])[1]?.trim() || '';
  } catch { return ''; }
}

/** Règles utiles à cette question (trois fiches au plus), ou chaîne vide. */
function forQuestion(question) {
  const q = plain(question);
  const names = SUBJECTS.filter(([, re]) => re.test(q)).slice(0, 3).map(([n]) => n);
  const parts = names.map(n => [n, brief(n)]).filter(([, t]) => t).map(([n, t]) => `${n} :\n${t}`);
  return parts.length ? `Règles de dessin du cabinet (à respecter ; ne jamais dimensionner la structure) :\n${parts.join('\n')}` : '';
}

module.exports = { DIR, SUBJECTS, brief, forQuestion };
