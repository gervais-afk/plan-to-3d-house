/**
 * À coller dans le projet Apps Script qui reçoit les demandes du calculateur public (fichier .gs).
 *
 * Un visiteur choisit le contenu de son nom, de sa ville ou de son téléphone. Sans protection, une valeur
 * comme =IMPORTXML(...) devient une formule dans la feuille et peut faire sortir les données des autres prospects.
 * Un numéro « +237 6… » est lui aussi lu comme un calcul. L'apostrophe force Google Sheets à garder du texte ;
 * elle n'apparaît pas dans la cellule.
 *
 * Usage, juste avant l'écriture, sur les SEULES valeurs venues du visiteur :
 *   const ligne = [new Date(), celluleSure(lead.name), celluleSure(lead.phone), …];
 * Ne pas l'appliquer à la colonne P (lien WhatsApp, formule écrite par le script)
 * ni à la colonne Q (liste déroulante du statut de relance).
 */
function celluleSure(valeur, longueurMax) {
  if (typeof valeur === 'number') return isFinite(valeur) ? valeur : '';
  if (typeof valeur === 'boolean') return valeur;
  if (valeur === null || valeur === undefined) return '';
  // Caractères de contrôle retirés : une tabulation ou un retour en tête peut masquer un « = ».
  var texte = String(valeur).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, longueurMax || 300);
  return /^['=+\-@\uff1d\uff0b\uff0d\uff20]/.test(texte) ? "'" + texte : texte;
}

if (typeof module !== 'undefined') module.exports = celluleSure; // tests Node ; sans effet dans Apps Script
