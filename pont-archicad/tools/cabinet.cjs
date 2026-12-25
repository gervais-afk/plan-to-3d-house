#!/usr/bin/env node
/**
 * PROFIL DE CABINET : le vocabulaire et les habitudes propres à un architecte.
 *
 * Trois couches, de la plus commune à la plus personnelle :
 *   1. archicad_kb/ontology.jsonld  : les notions communes (classes, lots, règles) ;
 *   2. mercuriale d'Archi Cam AI    : la liste des codes articles autorisés (aucun prix n'est lu ici) ;
 *   3. cabinets/<nom>.json          : ce que le cabinet choisit ou renomme (réglages, rôles, mots, calques…).
 *
 *   node tools/cabinet.cjs                       vérifie tous les profils
 *   node tools/cabinet.cjs archicam              affiche le profil complet, tel que l'IA et le pont le lisent
 *   node tools/cabinet.cjs --nouveau "Cabinet X" crée un profil à partir de celui d'ArchiCam
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'cabinets');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'").toLowerCase();
const slugOf = name => plain(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const ROLES = ['mur_exterieur', 'mur_interieur', 'porte_exterieure', 'porte_interieure', 'passage_libre', 'fenetre', 'poteau', 'dalle_sol', 'plancher_etage', 'dalle_porche', 'toiture', 'piece'];

function loadCabinet(name = 'archicam') {
  const file = path.join(DIR, `${slugOf(name)}.json`);
  if (!fs.existsSync(file)) throw new Error(`Profil de cabinet introuvable : ${file}`);
  const profile = read(file), ontology = read(path.join(ROOT, 'archicad_kb', 'ontology.jsonld')), errors = [];
  const classes = {};
  for (const c of ontology.classes) classes[c['@id']] = { ...c };
  for (const [id, own] of Object.entries(profile.classes || {})) {
    if (!classes[id] && !own['rdfs:subClassOf']) errors.push(`classe ${id} : inconnue de l'ontologie, indiquez « rdfs:subClassOf »`);
    classes[id] = { '@id': id, ...classes[id], ...own };
  }
  // Codes articles : ceux de la mercuriale, anciens codes compris, ramenés au code principal
  const source = path.resolve(ROOT, ontology.sourceOfTruth.articles), codes = new Map();
  if (fs.existsSync(source)) for (const item of read(source).items) for (const code of [item.id || item.code, ...(item.aliases || item.codes || item.ifcCodes || [])]) codes.set(code, item.id || item.code);
  for (const c of Object.values(classes)) {
    if (c.dqeCode && codes.size) codes.has(c.dqeCode) ? c.dqeCode = codes.get(c.dqeCode) : errors.push(`classe ${c['@id']} : article « ${c.dqeCode} » absent de la mercuriale`);
    if (c.lot && !ontology.lots.includes(c.lot)) errors.push(`classe ${c['@id']} : lot « ${c.lot} » inconnu`);
    for (const parent of c['rdfs:subClassOf'] || []) if (parent.startsWith('ac:') && !classes[parent]) errors.push(`classe ${c['@id']} : parent ${parent} inconnu`);
  }
  for (const code of Object.keys(ontology.articles || {})) if (codes.size && !codes.has(code)) errors.push(`ontologie, articles : « ${code} » absent de la mercuriale`);
  for (const role of ROLES) if (!classes[profile.roles?.[role]]) errors.push(`rôle ${role} : classe « ${profile.roles?.[role]} » inconnue`);
  for (const id of Object.keys(profile.pieces || {})) if (!classes[id]) errors.push(`pièces : classe ${id} inconnue`);
  const r = profile.reglages || {};
  if (!(r.epaisseurMurM === 0 || (r.epaisseurMurM >= 0.05 && r.epaisseurMurM <= 0.6))) errors.push('reglages.epaisseurMurM : entre 0.05 et 0.60 (0 = épaisseurs du projet)');
  if (!(r.penteToitDeg > 0 && r.penteToitDeg < 80)) errors.push('reglages.penteToitDeg : entre 0 et 80');
  if (!(r.debordToitM >= 0 && r.debordToitM <= 3)) errors.push('reglages.debordToitM : entre 0 et 3');
  if (!ontology.phases.includes(r.phase)) errors.push('reglages.phase : ' + ontology.phases.join(', '));
  if (!ontology.statuts.includes(r.statut)) errors.push('reglages.statut : ' + ontology.statuts.join(', '));
  if (errors.length) throw new Error(`Profil « ${name} » à corriger :\n  - ${errors.join('\n  - ')}`);

  const words = Object.entries(profile.pieces || {}).flatMap(([id, list]) => list.map(word => [plain(word), id]));
  /** Classe d'une pièce : le premier mot du cabinet trouvé en début de mot dans son nom. */
  const roomClass = roomName => {
    const text = plain(roomName);
    const hits = words.map(([word, id]) => ({ id, at: text.search(new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)) })).filter(h => h.at >= 0);
    return hits.sort((a, b) => a.at - b.at)[0]?.id || profile.roles.piece;
  };
  return { slug: slugOf(name), nom: profile.cabinet, style: profile.style || '', reglages: r, roles: profile.roles, pieces: profile.pieces, classes, lots: ontology.lots, phases: ontology.phases, statuts: ontology.statuts, articlesVerifies: codes.size > 0, roomClass };
}

module.exports = { loadCabinet, slugOf, plain };

if (require.main === module) {
  const [first, second] = process.argv.slice(2);
  try {
    if (first === '--nouveau') {
      if (!slugOf(second)) throw new Error('Donnez un nom : node tools/cabinet.cjs --nouveau "Cabinet X"');
      const file = path.join(DIR, `${slugOf(second)}.json`);
      fs.writeFileSync(file, JSON.stringify({ ...read(path.join(DIR, 'archicam.json')), cabinet: second }, null, 2) + '\n', { flag: 'wx' });
      console.log(`Profil créé : ${file}\nUtilisation : node tools/archicam-to-archicad.cjs villa-serena --cabinet ${slugOf(second)}`);
    } else if (first) console.log(JSON.stringify(loadCabinet(first), null, 2));
    else for (const f of fs.readdirSync(DIR).filter(x => x.endsWith('.json'))) {
      const c = loadCabinet(f.slice(0, -5)), none = Object.entries(c.roles).filter(([role, id]) => !['piece', 'passage_libre'].includes(role) && !c.classes[id].dqeCode).map(([role]) => role);
      console.log(`[OK] ${c.slug} (${c.nom}) : ${Object.keys(c.classes).length} classes${c.articlesVerifies ? ', articles vérifiés' : ', mercuriale absente : articles NON vérifiés'}${none.length ? ` ; sans article : ${none.join(', ')}` : ''}`);
    }
  } catch (e) { console.error(`[ERREUR] ${e.code === 'EEXIST' ? 'Ce cabinet existe déjà.' : e.message}`); process.exitCode = 1; }
}
