// Version du format de project.json et migrations entre versions.
//
// Chaque project.json porte `schemaVersion`. Un fichier sans ce champ est en version 0 (antérieur au
// versionnement). Pour changer le format : incrémenter CURRENT_SCHEMA_VERSION, puis ajouter dans
// MIGRATIONS la fonction qui passe de la version précédente à la nouvelle (elle reçoit et renvoie
// le projet). Les anciens dossiers sont mis à niveau à la lecture et réécrits au prochain enregistrement.

const CURRENT_SCHEMA_VERSION = 1;

const MIGRATIONS = {
  // 0 → 1 : introduction du numéro de version, sans autre changement de format.
  1: project => project
};

const fail = (status, message) => Object.assign(new Error(message), { status });

function schemaVersionOf(project) {
  const version = project?.schemaVersion;
  if (version === undefined) return 0;
  if (!Number.isInteger(version) || version < 0) throw fail(422, 'Version de format du projet invalide.');
  return version;
}

/** Met le projet au format courant (en place) et le renvoie. */
function migrateProject(project) {
  if (!project || typeof project !== 'object' || Array.isArray(project)) return project;
  let version = schemaVersionOf(project);
  if (version > CURRENT_SCHEMA_VERSION) {
    throw fail(409, `Ce projet a été enregistré par une version plus récente de l’atelier (format ${version}). Mettez l’atelier à jour.`);
  }
  let current = project;
  while (version < CURRENT_SCHEMA_VERSION) {
    version += 1;
    current = MIGRATIONS[version](current) || current;
  }
  current.schemaVersion = CURRENT_SCHEMA_VERSION;
  return current;
}

module.exports = { CURRENT_SCHEMA_VERSION, MIGRATIONS, migrateProject, schemaVersionOf };
