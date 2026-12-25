#!/usr/bin/env node
/**
 * SUIVI DES ENVOIS : quel plan a été envoyé dans Archicad, et a-t-il changé depuis ?
 *
 *   node tools/suivi.cjs [projet] [--port 19723]   état du pont, en JSON (lu par ArchiCam Studio). Ne modifie rien.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const BRIDGE = path.join(__dirname, '..'), FILE = path.join(BRIDGE, '.envois.json');
const ROOT = process.env.ARCHICAM_ROOT || path.join(BRIDGE, '..');
const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

/** Empreinte de ce que le pont dessine : un simple réenregistrement ou un changement d'ambiance ne compte pas. */
function planHash(project) {
  const { walls, rooms, columns, stairwells, config = {} } = project, { planImage, ...sizes } = config;
  return createHash('sha256').update(JSON.stringify([walls, rooms, columns, stairwells, sizes])).digest('hex').slice(0, 16);
}
const noteSent = (slug, project, cabinet, style = '') => fs.writeFileSync(FILE, JSON.stringify({ ...read(FILE, {}), [slug]: { date: new Date().toISOString(), empreinte: planHash(project), cabinet, style } }, null, 1));
/** null : jamais envoyé. */
function sentState(slug) {
  const sent = read(FILE, {})[slug], project = read(path.join(ROOT, 'projects', slug, 'project.json'), null);
  return sent && project ? { date: sent.date, cabinet: sent.cabinet, style: sent.style, planModifie: sent.empreinte !== planHash(project) } : null;
}

async function state(slug, port) {
  const call = async (commandName, addOnCommandParameters = {}) => {
    const res = await (await fetch(`http://127.0.0.1:${port}`, { method: 'POST', signal: AbortSignal.timeout(6000), body: JSON.stringify({ command: 'API.ExecuteAddOnCommand', parameters: { addOnCommandId: { commandNamespace: 'TapirCommand', commandName }, addOnCommandParameters } }) })).json();
    const out = res.result?.addOnCommandResponse;
    if (!res.succeeded || out?.error) throw new Error((res.error || out.error).message);
    return out;
  };
  const { loadCabinet } = require('./cabinet.cjs');
  const cabinets = fs.readdirSync(path.join(BRIDGE, 'cabinets')).filter(f => f.endsWith('.json')).flatMap(f => {
    try { const c = loadCabinet(f.slice(0, -5)); return [{ slug: c.slug, nom: c.nom }]; } catch { return []; }
  });
  const dir = path.join(BRIDGE, 'cabinets', 'styles');
  const styles = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => f.endsWith('.json')).map(f => ({ slug: f.slice(0, -5), nom: read(path.join(dir, f), {}).cabinet || f.slice(0, -5) }));
  const out = { cabinets, styles, envoi: slug ? sentState(slug) : null, connecte: false };
  try {
    const info = await call('GetProjectInfo');
    const known = new Set(read(path.join(BRIDGE, '.creations.json'), [])), all = (await call('GetAllElements')).elements;
    const mine = all.filter(e => known.has(e.elementId.guid)).map(e => ({ elementId: e.elementId }));
    const here = new Set(all.map(e => e.elementId.guid)), dossier = (slug && read(path.join(BRIDGE, '.dossiers.json'), {})[slug]?.elements) || [];
    const id = mine.length && (await call('GetAllProperties', { includeAvailability: false })).properties.find(p => p.propertyGroupName === '00_IA_BIM' && p.propertyName === 'Id_ArchiCam');
    const rows = id ? (await call('GetPropertyValuesOfElements', { elements: mine, properties: [{ propertyId: id.propertyId }] })).propertyValuesForElements : [];
    const projets = [...new Set(rows.map(r => r.propertyValues?.[0]?.propertyValue?.value).filter(v => v && v.includes('/')).map(v => v.split('/')[0]))];
    // projets dont le dossier de plans ou les planches sont dans ce fichier : un nouveau dessin complet les remplace
    const presents = ['.dossiers.json', '.presentations.json'].flatMap(f => Object.entries(read(path.join(BRIDGE, f), {})).filter(([, d]) => d.elements?.some(g => here.has(g))).map(([s]) => s));
    // portes, fenêtres et meubles viennent de la bibliothèque standard d'Archicad 30 : absente, rien de cela ne peut être dessiné
    const objets = new Set((await call('GetAvailableLibraryParts')).libraryParts.map(p => p.documentName)), bibliotheque = ['Entrance Door', 'Rectangular Door Opening', 'Sofa 01', 'WC'].every(n => objets.has(n));
    Object.assign(out, { bibliotheque, aRemplacer: [...new Set(presents)].sort(), connecte: true, fichier: info.isUntitled ? '' : info.projectName || '', elementsDuPont: mine.length, projets, dossier: dossier.some(g => here.has(g)) });
  } catch (e) {
    out.raison = e.name === 'TimeoutError' ? 'occupe' : e.cause?.code === 'ECONNREFUSED' || e instanceof TypeError ? 'ferme' : e.message;
  }
  return out;
}

module.exports = { ROOT, noteSent, sentState };
if (require.main === module) {
  const args = process.argv.slice(2), i = args.indexOf('--port');
  const port = i >= 0 ? args.splice(i, 2)[1] : '19723';
  state(args[0], port).then(s => console.log(JSON.stringify(s))).catch(e => { console.error(`[ERREUR] ${e.message}`); process.exitCode = 1; });
}
