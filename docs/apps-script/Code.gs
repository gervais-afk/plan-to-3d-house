/**
 * ArchiCam Studio : réception des demandes du calculateur public dans Google Sheets.
 * Remplace tout le contenu de Code.gs du projet « ArchiCam Leads Calculateur v1 ».
 *
 * Pour garder la même adresse /exec : Déployer > Gérer les déploiements > crayon > Nouvelle version.
 * (« Nouveau déploiement » créerait une autre adresse, que le calculateur ne connaît pas.)
 *
 * Le script écrit les colonnes A à O. Il ne touche jamais à P (lien WhatsApp) ni à Q (statut de relance).
 * Tests : tests/apps-script-leads.test.cjs
 */
const NOTIFY_EMAIL = ''; // adresse qui reçoit les alertes ; vide = aucun e-mail
const MAX_PER_HOUR = 20;
const MAX_EMAILS_PER_DAY = 30;
const EXPECTED_SOURCE = 'archicam-calculateur-fcfa-v2';
const SITES = ['https://calculateur.archicam-ai.com/', 'https://archicam-calculateur.netlify.app/'];
const HEADERS = [
  'Date', 'Nom', 'WhatsApp / E-mail', 'Ville projet', 'Barème', 'Standing',
  'Surface hab. (m²)', 'Annexes (m²)', 'Niveaux', 'TVA',
  'Total central (FCFA)', 'Fourchette basse (FCFA)', 'Fourchette haute (FCFA)',
  'Durée (mois)', 'Lien estimation'
];

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Texte d'une seule ligne, sans caractère de contrôle. */
function texte(valeur, longueurMax) {
  if (valeur === null || valeur === undefined) return '';
  return String(valeur).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, longueurMax);
}

/**
 * Empêche Google Sheets d'interpréter une saisie : ni formule (=, +, -, @), ni nombre ou date.
 * L'apostrophe ne s'affiche pas dans la cellule ; un numéro garde ainsi son « + » et ses zéros.
 */
function celluleSure(t) {
  return /^['=+\-@\uff1d\uff0b\uff0d\uff20\d]/.test(t) ? "'" + t : t;
}

/** Nombre compris entre 0 et max ; 0 si la valeur n'est pas exploitable. */
function nombre(valeur, max) {
  const n = Number(valeur);
  return isFinite(n) && n > 0 ? Math.min(n, max) : 0;
}

/** Garde le lien seulement s'il mène au calculateur ; sinon la demande est conservée sans lien. */
function lienSur(valeur) {
  const url = texte(valeur, 300);
  const permis = SITES.some(function (site) { return url.indexOf(site) === 0; });
  return permis && /^[\w\-.~:\/?#&=%+]+$/.test(url) ? url : '';
}

/** Numéro au format wa.me, ou '' si le contact n'est pas un téléphone reconnu. */
function numeroWhatsApp(contact) {
  if (contact.indexOf('@') >= 0) return '';
  const chiffres = contact.replace(/\D/g, '').replace(/^00/, '');
  if (/^6\d{8}$/.test(chiffres)) return '237' + chiffres;
  return /^[1-9]\d{9,14}$/.test(chiffres) ? chiffres : '';
}

function doPost(e) {
  let demande;
  try {
    const raw = (e && e.postData && e.postData.contents) || '';
    if (!raw || raw.length > 4000) return jsonOut({ ok: false, error: 'payload' });
    demande = lireDemande(JSON.parse(raw));
  } catch (err) {
    return jsonOut({ ok: false, error: 'payload' });
  }
  if (demande.error) return jsonOut({ ok: false, error: demande.error });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) return jsonOut({ ok: false, error: 'busy' });
  try {
    const cache = CacheService.getScriptCache();
    // 1. Anti-doublon de 10 min par contact
    const empreinte = Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256, demande.contact.toLowerCase(), Utilities.Charset.UTF_8);
    const dupKey = 'd_' + Utilities.base64EncodeWebSafe(empreinte);
    if (cache.get(dupKey)) return jsonOut({ ok: true, dedup: true });
    // 2. Plafond horaire global
    const hourKey = 'h_' + new Date().toISOString().slice(0, 13);
    const hourCount = Number(cache.get(hourKey) || 0);
    if (hourCount >= MAX_PER_HOUR) return jsonOut({ ok: false, error: 'rate_limit' });

    enregistrer(demande);
    // Après l'écriture seulement : si elle échoue, le visiteur peut renvoyer sa demande.
    cache.put(dupKey, '1', 600);
    cache.put(hourKey, String(hourCount + 1), 3600);
  } catch (err) {
    console.error('Enregistrement impossible : ' + err);
    return jsonOut({ ok: false, error: 'server' });
  } finally {
    lock.releaseLock();
  }

  // La demande est déjà dans la feuille : un e-mail en échec ne doit pas la déclarer perdue.
  try {
    prevenir(demande);
  } catch (err) {
    console.error('E-mail non envoyé : ' + err);
  }
  return jsonOut({ ok: true });
}

function lireDemande(data) {
  if (!data || data.source !== EXPECTED_SOURCE) return { error: 'source' };
  const lead = data.lead || {};
  const p = data.params || {};
  const est = data.estimate || {};
  const d = {
    name: texte(lead.name, 80),
    contact: texte(lead.contact, 120),
    city: texte(lead.city, 60),
    profile: texte(p.profile, 20),
    standing: texte(p.standing, 20),
    hab: nombre(p.hab, 1e6),
    ann: nombre(p.ann, 1e6),
    niveaux: Number(p.niv) === 2 ? 'R+1' : 'Plain-pied',
    tva: p.tva === true ? 'Oui (19,25 %)' : 'Non',
    total: nombre(est.total, 1e12),
    low: nombre(est.low, 1e12),
    high: nombre(est.high, 1e12),
    duree: texte(Array.isArray(est.months) ? est.months.join(' - ') : '', 20),
    url: lienSur(data.url)
  };
  // Même règle que la page : 10 à 5 000 m² pondérés (habitable + 50 % des annexes).
  const surface = d.hab + d.ann * 0.5;
  const valide = d.name.length >= 2 && d.contact.length >= 6 && d.hab > 0 && surface >= 10 && surface <= 5000;
  return valide ? d : { error: 'invalid' };
}

function enregistrer(d) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  sheet.appendRow([
    new Date().toISOString(), // heure du serveur : celle du visiteur peut être fausse
    celluleSure(d.name), celluleSure(d.contact), celluleSure(d.city),
    celluleSure(d.profile), celluleSure(d.standing),
    d.hab, d.ann, d.niveaux, d.tva,
    d.total, d.low, d.high,
    celluleSure(d.duree), d.url
  ]);
  SpreadsheetApp.flush();
}

function prevenir(d) {
  if (!NOTIFY_EMAIL) return;
  // Compteur dans les propriétés du script : le cache de Google ne garde rien plus de 6 heures.
  const props = PropertiesService.getScriptProperties();
  const jour = new Date().toISOString().slice(0, 10);
  const compteur = (props.getProperty('emails_du_jour') || '').split('|');
  const envoyes = compteur[0] === jour ? Number(compteur[1]) || 0 : 0;
  if (envoyes >= MAX_EMAILS_PER_DAY) return;

  const fcfa = function (n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' FCFA'; };
  const tel = numeroWhatsApp(d.contact);
  const lignes = [
    'Nom : ' + d.name,
    'Contact : ' + d.contact,
    tel ? 'Répondre sur WhatsApp : https://wa.me/' + tel : '',
    'Ville : ' + d.city,
    'Projet : ' + d.hab + ' m² hab. + ' + d.ann + ' m² annexes, ' + d.niveaux,
    'Estimation centrale : ' + fcfa(d.total),
    'Fourchette : ' + fcfa(d.low) + ' – ' + fcfa(d.high),
    'Durée indicative : ' + d.duree + ' mois',
    d.url ? 'Lien : ' + d.url : ''
  ].filter(String);
  const message = {
    to: NOTIFY_EMAIL,
    subject: 'Nouveau lead Calculateur FCFA : ' + d.name + ' (' + (d.city || '?') + ')',
    body: lignes.join('\n')
  };
  // Si le prospect a laissé un e-mail, « Répondre » lui écrit directement.
  if (/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(d.contact)) message.replyTo = d.contact;
  MailApp.sendEmail(message);
  props.setProperty('emails_du_jour', jour + '|' + (envoyes + 1));
}
