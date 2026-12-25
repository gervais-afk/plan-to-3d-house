# Escalier

## En bref
- Confort : deux hauteurs de marche + un giron = 60 à 64 cm, 63 étant l'idéal.
- Bonne marche de maison : 17 cm de haut, 28 à 29 cm de profondeur.
- Hauteur libre au-dessus des marches : au moins 1,90 m, mieux 2,00 m ou plus.
- Toutes les marches ont la même hauteur. La flèche part du bas et montre la montée.

## Règles
- Formule de Blondel : 2 h + g entre 60 et 64 cm. C'est une règle de l'art, pas une loi [S1].
- Giron : jamais moins de 23 cm, confortable entre 26 et 30 cm [S2].
- Hauteur de marche = hauteur à monter ÷ nombre de marches. Elle se calcule sur la hauteur **de sol fini à sol fini** (usage).
- Largeur : 80 cm au minimum, 90 à 100 cm pour être à l'aise ; palier au moins aussi large que la volée (usage).

## Dessin en plan (usage)
- Au rez-de-chaussée : marches pleines jusqu'à une ligne de coupe oblique, puis interrompues.
- À l'étage : l'escalier arrive, il est vu en entier, avec la trémie et le garde-corps.
- Ligne de foulée avec un point au départ et une flèche à l'arrivée ; marches numérotées.

## À vérifier avec les autres plans
- La trémie du coffrage laisse passer la tête sur toute la volée.
- La cloison entre deux volées et l'espace sous l'escalier sont dessinés.
- L'escalier commence et finit dans une circulation, pas dans une chambre.

## Contrôles automatiques
| Contrôle | Ce qu'il vérifie |
|---|---|
| `escalier-calcul` | Nombre de marches × hauteur = hauteur écrite |
| `escalier-confort` | Une marche ne dépasse pas 18,5 cm |
| `escalier-etage` | L'escalier monte la hauteur de sol à sol donnée par la coupe |

## Limite connue dans Archicad
Un escalier en U à marches tournantes demande un vide central d'environ 28 cm. En dessous, le pont dessine un palier et le signale.

## Sources
- [S1] [Travail-industrie, calculateur d'escalier](https://travail-industrie.com/outils/calculateur-escalier) (lu en extrait)
- [S2] [Futura, giron](https://www.futura-sciences.com/maison/definitions/maison-giron-10707/) et guides associés (lus en extrait)
