// Pont ArchiCam → Archicad : envoi du plan dans le fichier ouvert dans Archicad, puis contrôle de la maquette.
// Le pont est un dossier voisin de l'atelier (ou ARCHICAM_PONT_ARCHICAD). Ne fonctionne que sur le poste où
// Archicad est ouvert : la route répond « non installé » partout ailleurs.
const fs = require('fs');
const path = require('path');
const { execFile } = require('node:child_process');
const { ROOT, PROJECTS, portal } = require('../context');
const { readBody, sendJson } = require('../http');
const { log } = require('../log');

const bridge = () => path.resolve(process.env.ARCHICAM_PONT_ARCHICAD || path.join(ROOT, '..', 'ArchiCam-BIM-Bridge'));
const port = () => (/^\d{2,5}$/.test(process.env.ARCHICAD_PORT || '') ? process.env.ARCHICAD_PORT : '19723');
const installed = () => fs.existsSync(path.join(bridge(), 'tools', 'suivi.cjs'));
const fromThisComputer = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
let busy = null; // Archicad ne traite qu'une commande à la fois

/** Lance un outil du pont, sans passer par un interpréteur de commandes. */
function run(tool, args, timeout) {
  return new Promise(resolve => {
    execFile(process.execPath, [path.join(bridge(), 'tools', tool), ...args, '--port', port()],
      { cwd: bridge(), timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, ARCHICAM_ROOT: ROOT } },
      (error, stdout, stderr) => {
        const lines = `${stdout}\n${stderr}`.split(/\r?\n/).map(l => l.trim());
        const fatal = lines.find(l => l.startsWith('[ERREUR]'))?.slice(8).trim();
        if (error) log('warn', 'archicad', { tool, message: (fatal || error.message).slice(0, 300) });
        resolve({ ok: !error, expired: Boolean(error?.killed), fatal, stdout, lines });
      });
  });
}

function reason(raison) {
  if (raison === 'ferme') return 'Archicad ne répond pas. Ouvrez Archicad avec un projet, puis réessayez.';
  if (raison === 'occupe') return 'Archicad est occupé. Fermez la fenêtre ou la commande en cours dans Archicad, puis réessayez.';
  return `Archicad est ouvert, mais l’extension Tapir ne répond pas (${String(raison).slice(0, 160)}).`;
}

async function readState(slug) {
  const result = await run('suivi.cjs', [slug], 20000);
  try {
    const state = JSON.parse(result.stdout);
    return { ...state, ...(state.connecte ? {} : { message: reason(state.raison) }) };
  } catch { return { connecte: false, cabinets: [], envoi: null, message: result.fatal || 'Le pont Archicad ne répond pas.' }; }
}

const warnings = lines => lines.filter(l => /^\[?ATTENTION\]?/.test(l) && !/refusé\(s\)/.test(l)).map(l => l.replace(/^\[?ATTENTION\]?\s*:?\s*/, ''));

/** Bilan d'un envoi, tiré des lignes « [OK] Murs créés : 22 / 22 » et « [ÉCHEC] … » suivies de leurs raisons. */
function readSending(lines) {
  const steps = [];
  for (const line of lines) {
    const m = /^\[(OK|ÉCHEC)\]\s*(.+?)\s*:\s*(\d+)\s*\/\s*(\d+)/.exec(line);
    if (m) steps.push({ nom: m[2], crees: +m[3], prevus: +m[4], raisons: [] });
    else if (line.startsWith('->') && steps.length) steps.at(-1).raisons.push(line.slice(2).trim());
  }
  return { etapes: steps, refuses: steps.reduce((n, s) => n + s.prevus - s.crees, 0), alertes: warnings(lines) };
}

const ARTICLES = {
  MACONNERIE_AGGLO15: 'Murs en agglos de 15', SOUBASSEMENT_AGGLO20: 'Soubassement en agglos de 20', BETON_ARME: 'Béton armé',
  FENETRE_ALUMINIUM: 'Fenêtres aluminium', PORTE_INTERIEURE: 'Portes intérieures', DALLAGE_BETON: 'Dallage en béton',
  PLANCHER_HOURDIS: 'Plancher hourdis', COUVERTURE_BAC_ALU: 'Couverture en bac alu', ESCALIER_BETON: 'Escalier en béton'
};
const KINDS = { IfcWall: 'mur', IfcDoor: 'porte', IfcWindow: 'fenêtre', IfcColumn: 'poteau', IfcBeam: 'poutre', IfcSlab: 'dalle', IfcRoof: 'toiture', IfcSpace: 'pièce', IfcStair: 'escalier', IfcPipeSegment: 'tuyau' };
const CLASSES = { PorteExterieure: 'Porte extérieure', Fenetre: 'Fenêtre', PoteauBA: 'Poteau en béton armé', PoutreBA: 'Poutre en béton armé', DalleBA: 'Dalle en béton armé' };
const sentence = s => { const name = String(s).replace(/^ac:/, ''); if (CLASSES[name]) return CLASSES[name]; const text = name.replace(/([a-zà-ÿ])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); };
const articleName = code => (/^\(sans article\)/.test(code) ? `${sentence(code.replace(/^\(sans article\)\s*/, ''))} (article à choisir)` : ARTICLES[code] || sentence(code));
const named = x => `${KINDS[x.classe] || x.classe} ${x.nom || ''}`.trim();
const wallIndex = x => { const m = /\/murs\/(\d+)/.exec(x?.origine || ''); return m ? +m[1] : null; };

/** Traduit le contrôle du pont en phrases, et en quantités mesurées par Archicad. */
function readControl(control, links, lines) {
  const found = [];
  const add = (texte, ...items) => {
    const murs = items.map(wallIndex).filter(i => i !== null);
    const same = !murs.length && found.find(f => f.texte === texte && !f.murs.length);
    if (same) same.fois++; else found.push({ texte, murs, fois: 1 });
  };
  for (const d of control.doublons || []) add(`Élément en double : ${named(d.en_trop)}. Il serait compté deux fois.`, d.en_trop);
  for (const c of control.chevauchements || []) add(`${c.garder.classe === 'IfcWall' && c.a_reduire.classe === 'IfcWall' && wallIndex(c.garder) !== null ? 'Deux murs se recouvrent' : `Deux éléments se recouvrent (${named(c.garder)} et ${named(c.a_reduire)})`} : ${String(c.volume_m3).replace('.', ',')} m³ comptés deux fois.`, c.garder, c.a_reduire);
  for (const s of control.sans_appui || []) add(`Rien ne porte cet élément : ${named(s)}.`, s);
  for (const e of control.ecarts_de_volume || []) add(`Le volume change à l’export IFC : ${named(e)} (${String(e.ecart_pct).replace('.', ',')} %).`, e);
  const rooms = (control.pieces_sans_acces || []).map(r => r.nom);
  if (rooms.length) add(`Pièce${rooms.length > 1 ? 's' : ''} sans porte ni passage : ${rooms.join(', ')}.`);
  for (const p of control.articles_proposes || []) add(`Article à confirmer pour ${named(p)} : ${p.libelle || articleName(p.article)}.`);
  const missing = {};
  for (const a of control.articles_a_choisir || []) { const key = sentence(a.classe_ontologie || KINDS[a.classe] || a.classe); missing[key] = (missing[key] || 0) + 1; }
  const metre = (links.metre || []).map(m => ({ nom: articleName(m.article), unite: { m2: 'm²', m3: 'm³' }[m.unite] || m.unite, quantite: m.quantite, elements: m.elements }));
  return {
    elements: control.elements_controles, constats: found, metre, alertes: warnings(lines),
    sansArticle: Object.entries(missing).map(([nom, nombre]) => ({ nom, nombre }))
  };
}

async function send(res, slug, body) {
  const state = await readState(slug);
  if (!state.connecte) return sendJson(res, 503, { error: state.message });
  // L'envoi remplace la maquette du pont : l'utilisateur doit avoir confirmé pour ce fichier précis.
  if (body.fichier !== state.fichier || body.elementsDuPont !== state.elementsDuPont) {
    return sendJson(res, 409, { error: 'Le fichier ouvert dans Archicad a changé depuis l’affichage. Vérifiez la destination, puis recommencez.' });
  }
  const cabinet = body.cabinet || 'archicam';
  if (!state.cabinets.some(c => c.slug === cabinet)) return sendJson(res, 422, { error: 'Profil de cabinet inconnu.' });
  const result = await run('archicam-to-archicad.cjs', [slug, '--clean', '--cabinet', cabinet], 5 * 60000);
  if (result.expired) return sendJson(res, 504, { error: 'Archicad met trop de temps à répondre : la maquette est peut-être incomplète. Renvoyez-la quand Archicad est disponible.' });
  const summary = readSending(result.lines);
  if (result.fatal || !summary.etapes.length || (!result.ok && !summary.refuses)) {
    return sendJson(res, 502, { error: `L’envoi s’est arrêté : ${result.fatal || 'raison inconnue'}${summary.etapes.length ? ' La maquette est incomplète dans Archicad.' : ''}` });
  }
  return sendJson(res, 200, { ok: true, ...summary });
}

/** Bilan du dossier de plans : nombre de feuilles, PDF écrit ou non, avertissements. */
function readSheets(lines) {
  const sheets = lines.map(l => /^\[OK\]\s*Feuilles A3\s*:\s*(\d+)\s*(?:\((.+)\))?/.exec(l)).find(Boolean);
  return { feuilles: sheets ? +sheets[1] : 0, echelles: sheets?.[2] || '', pdf: lines.some(l => /^\[OK\]\s*PDF\s*:/.test(l)), alertes: warnings(lines) };
}

async function sheets(res, slug, body) {
  const state = await readState(slug);
  if (!state.connecte) return sendJson(res, 503, { error: state.message });
  if (!state.projets.includes(slug)) return sendJson(res, 409, { error: 'Archicad ne contient pas la maquette de ce projet. Envoyez-la d’abord.' });
  if (state.envoi?.planModifie) return sendJson(res, 409, { error: 'Votre plan a changé depuis le dernier envoi. Renvoyez la maison vers Archicad, puis relancez le dossier.' });
  // Le dossier précédent est remplacé : l'utilisateur doit avoir confirmé pour ce fichier précis.
  if (body.fichier !== state.fichier || body.dossier !== Boolean(state.dossier)) {
    return sendJson(res, 409, { error: 'Le fichier ouvert dans Archicad a changé depuis l’affichage. Vérifiez la destination, puis recommencez.' });
  }
  const cabinet = state.cabinets.find(c => c.slug === state.envoi?.cabinet)?.slug || 'archicam';
  const result = await run('dossier-architecture.cjs', [slug, '--cabinet', cabinet], 8 * 60000);
  if (result.expired) return sendJson(res, 504, { error: 'Archicad met trop de temps à répondre : le dossier est peut-être incomplet. Relancez-le quand Archicad est disponible.' });
  const summary = readSheets(result.lines);
  if (!result.ok || !summary.feuilles) return sendJson(res, 502, { error: `Le dossier s’est arrêté : ${result.fatal || 'raison inconnue'}` });
  return sendJson(res, 200, { ok: true, ...summary });
}

/** Le PDF du dernier dossier, écrit par le pont. */
function sendPdf(res, slug) {
  fs.readFile(path.join(bridge(), 'livraison', 'dossiers', slug, `${slug}-dossier-architecture.pdf`), (error, pdf) => {
    if (error) return sendJson(res, 404, { error: 'Aucun dossier de plans en PDF pour ce projet.' });
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': pdf.length, 'Cache-Control': 'no-store', 'Content-Disposition': `inline; filename="${slug}-dossier-architecture.pdf"` });
    res.end(pdf);
  });
}

async function control(res, slug, body) {
  const state = await readState(slug);
  if (!state.connecte) return sendJson(res, 503, { error: state.message });
  if (!state.projets.includes(slug)) {
    return sendJson(res, 409, { error: state.projets.length
      ? `Archicad contient la maquette « ${state.projets.join(' », « ')} », pas celle de ce projet. Envoyez d’abord ce projet.`
      : 'Archicad ne contient pas encore la maquette de ce projet. Envoyez-la d’abord.' });
  }
  const cabinet = state.cabinets.find(c => c.slug === (body.cabinet || state.envoi?.cabinet))?.slug || 'archicam';
  const result = await run('archicad-vers-ia.cjs', [slug, '--cabinet', cabinet], 5 * 60000);
  if (result.expired) return sendJson(res, 504, { error: 'Le contrôle prend trop de temps. Réessayez quand Archicad est disponible.' });
  if (!result.ok) return sendJson(res, 502, { error: `Le contrôle s’est arrêté : ${result.fatal || 'raison inconnue'}` });
  const checked = readJson(path.join(bridge(), 'livraison', 'controle', `${slug}.json`));
  return sendJson(res, 200, { ok: true, planModifie: Boolean(state.envoi?.planModifie), ...readControl(checked, readJson(path.join(bridge(), 'ifc', `${slug}.liens.json`)), result.lines) });
}

/** GET /api/archicad : le pont est-il installé sur ce poste ? */
function archicadPresence(req, res, access = {}) {
  const allowed = fromThisComputer(req) && !(portal.enabled && access?.session?.role !== 'architect');
  return sendJson(res, 200, { installe: allowed && installed() });
}

/** GET /api/projects/<slug>/archicad : état. POST { action: 'envoyer' | 'controler' | 'dossier', … } : action.
 *  GET /api/projects/<slug>/archicad/dossier.pdf : dernier dossier de plans. */
async function archicadApi(req, res, urlPath, access = {}) {
  if (portal.enabled && access?.session?.role !== 'architect') return sendJson(res, 403, { error: 'Accès réservé à l’architecte.' });
  if (!fromThisComputer(req)) return sendJson(res, 403, { error: 'Le pont Archicad ne s’utilise que sur l’ordinateur où Archicad est ouvert.' });
  const [, slug, pdf] = /^\/api\/projects\/([a-z0-9][a-z0-9-]{0,59})\/archicad(\/dossier\.pdf)?$/.exec(urlPath) || [];
  if (!slug) return sendJson(res, 400, { error: 'Identifiant de projet invalide.' });
  if (!(pdf ? ['GET'] : ['GET', 'POST']).includes(req.method)) return sendJson(res, 405, { error: 'Méthode non autorisée.' });
  if (!installed()) return sendJson(res, 503, { error: 'Le pont Archicad n’est pas installé sur cet ordinateur.' });
  if (!fs.existsSync(path.join(PROJECTS, slug, 'project.json'))) return sendJson(res, 404, { error: 'Projet non enregistré.' });
  if (pdf) return sendPdf(res, slug);
  const wait = { error: 'Un envoi, un contrôle ou un dossier est déjà en cours dans Archicad. Attendez qu’il se termine.' };
  if (busy) return sendJson(res, 409, wait);
  if (req.method === 'GET') return sendJson(res, 200, await readState(slug));
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return sendJson(res, 415, { error: 'JSON requis.' });
  return readBody(req, res, 4 * 1024, async body => {
    const action = { envoyer: send, controler: control, dossier: sheets }[body?.action];
    if (!action) return sendJson(res, 422, { error: 'Action inconnue.' });
    if (busy) return sendJson(res, 409, wait);
    busy = action;
    try { await action(res, slug, body); } finally { busy = null; }
  });
}

module.exports = { archicadPresence, archicadApi, readSending, readControl, readSheets };
