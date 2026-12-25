# Traits, axes et hachures

## En bref
- Plus un élément est proche du plan de coupe, plus son trait est fort. Ce qui est coupé est le plus épais.
- Quatre épaisseurs suffisent : 0,13 (textures), 0,25 (cotes), 0,35 (éléments vus), 0,50 à 0,70 mm (éléments coupés).
- Trait interrompu = élément caché ou situé au-dessus. Trait mixte (long, court) = axe.
- Si l'échelle diminue, on affine tout le jeu de traits d'un cran.

## Les traits
| Trait | Épaisseur | Sert à |
|---|---|---|
| Continu très fort | 1,0 mm et plus | Ligne de sol, repère de coupe, cadre [S1] |
| Continu fort | 0,70 mm (0,50 aux petites échelles) | Murs, dalles, poteaux coupés [S1] |
| Continu moyen | 0,35 mm | Mobilier, appareils, vantaux [S1] |
| Continu fin | 0,25 mm | Cotes, lignes de rappel [S1] |
| Très fin | 0,13 à 0,18 mm | Hachures, carrelage, textures [S1] [S2] |
| Interrompu fin | 0,25 mm | Élément caché, ou au-dessus du plan de coupe (poutre, débord de toit, placard haut) [S1] [S3] |
| Mixte fin (long, court) | 0,18 à 0,25 mm | Axes [S1] |

En dessous de 0,13 mm, un trait risque de ne pas s'imprimer [S1].

## Lire un trait interrompu dans un PDF
Beaucoup de logiciels n'enregistrent pas « trait interrompu » : ils écrivent chaque tiret comme un petit trait. Il faut recoller avant d'interpréter.

- Au moins 4 petits traits alignés, même stylo, espacés régulièrement : c'est **une seule** ligne.
- Longueurs semblables : interrompu. Un long puis un court : axe.
- Plusieurs lignes de tirets collées, de même longueur : **trait de coupe**.
- Une face de poutre coupée à chaque croisement donne de longs morceaux : ce n'est **pas** un trait interrompu.

## Remplissages (usage)
| Matière coupée | Rendu |
|---|---|
| Béton armé | Aplat plein, ou hachure serrée à 45° |
| Agglos | Hachure à 45° espacée |
| Terre, remblai | Hachure courte sous la ligne de sol |
| Bois coupé | Croix ou veinage |

Une seule convention par dossier, avec une légende dès qu'il y a plus de deux hachures.

## Sources
- [S1] [Learn Architecture, architectural line weights](https://learnarchitecture.net/articles/39292-architectural-line-weights.html)
- [S2] [University of Memphis, Department Drawing Standards](https://memphis.edu/architecture/docs/drawing.standards.pdf), p. 2 et 3
- [S3] [Université de Bordeaux, Synthèse plan de coffrage](https://moodle1.u-bordeaux.fr/pluginfile.php/1944910/mod_resource/content/0/Synthe%CC%80se%20Plan%20de%20coffrage.pdf) (lu en extrait)
- Cadre normatif à consulter : NF EN ISO 128-2 (types de traits) et ISO 7519 (dessins de construction)
