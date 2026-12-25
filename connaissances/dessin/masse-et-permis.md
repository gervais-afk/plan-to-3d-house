# Plan de masse et permis de construire (Cameroun)

## En bref
- Dossier de permis : 5 exemplaires, avec plans de masse, situation, fondations, distribution, toiture, façades, coupes, structure s'il y a lieu, et assainissement (décret 2008/0739/PM, article 25).
- Les reculs, la hauteur et l'emprise viennent du certificat d'urbanisme : l'IA ne les invente pas.
- Les plans sont faits sous la responsabilité d'un architecte inscrit à l'Ordre.

## Dossier demandé [S1, art. 25]
- [ ] Demande timbrée, signée du propriétaire ou de son mandataire
- [ ] Certificat d'urbanisme
- [ ] Certificat de propriété de moins de 6 mois, ou acte équivalent
- [ ] Devis descriptif, quantitatif et estimatif
- [ ] Plan de masse et plan de situation
- [ ] Plans d'exécution : fondations, distribution, toiture, façades, coupes, structure s'il y a lieu
- [ ] Système d'assainissement

Délais : réponse sous 45 jours (art. 28). Sans rejet notifié, le permis est réputé acquis (art. 32). Il se périme si le chantier ne démarre pas sous 2 ans (art. 29).

Le décret ne fixe pas les échelles : elles sont dans le formulaire de demande. Un guide de Douala cite 1/200 ou 1/500 pour la masse, et demande une étude de sol et un ingénieur inscrit à partir de 10 m de haut [S2]. **À vérifier à la mairie**, car les textes ont pu changer.

## Ce qu'on doit trouver sur le plan de masse (usage)
- [ ] Limites du terrain cotées, bornes, voisins, voie d'accès
- [ ] Nord, échelle, pente ou courbes de niveau
- [ ] Bâtiment coté par rapport à deux limites au moins
- [ ] Accès, parking, clôture, plantations
- [ ] Citerne, forage, fosse, puisard, branchements
- [ ] Surfaces : terrain, emprise, plancher

## Contrôles automatiques
| Contrôle | Ce qu'il vérifie |
|---|---|
| `masse-nord` | Le nord est indiqué |
| `masse-terrain` | La surface du terrain est écrite |
| `masse-reculs` | Les distances aux limites sont cotées |
| `masse-assainissement` | Fosse, puisard ou raccordement figurent |
| `masse-acces` | La voie d'accès figure |
| `dossier-complet` | Les plans demandés sont présents |
| `feuille-double` | Deux feuilles n'ont pas le même titre |

## Sources
- [S1] [Décret n° 2008/0739/PM du 23 avril 2008](https://bibliotheque.pssfp.net/index.php/textes-et-lois/decrets/417-decret-n-2008-0739-pm-du-23-avrl-2008-fixant-les-regles-dutilisation-du-sol-et-de-la-construction-au-cameroun-1/file)
- [S2] [Batcamer, permis de construire au Cameroun](https://batcamer.com/index.php/2024/02/06/permis-de-construire-au-cameroun/) (site privé, 2024)
