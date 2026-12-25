# Plan de fondation

## En bref
- Le plan montre les semelles, les poteaux qu'elles portent, les longrines qui les relient et les axes.
- Chaque poteau a une semelle. Chaque semelle a un repère (S1, S2…). Un même repère a partout la même taille.
- Les poteaux du plan de coffrage doivent tomber sur ceux de la fondation.
- L'IA recopie, elle ne dimensionne pas. Profondeur et ferraillage viennent de l'étude de sol et de l'ingénieur.

## Ce qu'on doit trouver
- [ ] Axes repérés dans les deux sens
- [ ] Semelles isolées (sous poteau) et filantes (sous mur)
- [ ] Poteaux, en aplat
- [ ] Longrines ou chaînage bas
- [ ] Taille et repère de chaque semelle, tableau des semelles
- [ ] Niveau d'assise et niveau fini
- [ ] Murs de soubassement, joints, redans si le terrain est en pente
- [ ] Passages de canalisations, regards, fosse
- [ ] Trait de coupe

## Comment c'est dessiné
| Signe | Sens |
|---|---|
| Petit rectangle plein | Poteau |
| Grand carré vide autour | Semelle isolée |
| Deux poteaux dans une semelle | Semelle commune, normale près d'un joint ou d'un porche |
| Deux traits parallèles, axe au milieu | Longrine (ou semelle filante si la bande est large et sous un mur) |
| S1, S2, S3 | Type de semelle |
| « +0.60 » dans un cercle | Niveau |

## Contrôles automatiques
| Contrôle | Ce qu'il vérifie |
|---|---|
| `poteaux` | Des poteaux sont reconnus |
| `poteau-semelle` | Chaque poteau a une semelle fermée autour de lui |
| `poteau-sur-axe` | Chaque poteau est sur un axe |
| `repere-semelle` | Chaque repère S… a sa semelle |
| `semelle-reperee` | Chaque semelle a son repère ; sinon, un type de même taille est proposé |
| `type-semelle` | Un même repère a partout la même taille |
| `tableau-semelles` | Le tableau des semelles existe |
| `longrine-section` | La section des longrines est écrite |
| `niveau-assise` | La profondeur est écrite |
| `superposition` | Fondation et coffrage se superposent |
| `poteau-sans-fondation` | Pas de poteau de coffrage sans poteau dessous |
| `poteau-arrete` | Les poteaux qui s'arrêtent sont listés |
| `poteau-decale` | Un poteau ne se décale pas de plus de 6 cm |
| `poteau-section` | La section du poteau reste la même |
| `poteau-tourne` | Le poteau n'a pas pivoté d'un quart de tour |

## Repères de bonne pratique
Ces valeurs servent à **poser une question** à l'ingénieur, jamais à corriger le plan.

- Semelle filante de maison : au moins 40 cm de large. Hauteur minimale : 20 cm [S1] ou 25 cm si elle est armée [S2].
- Semelle armée : hauteur au moins égale à un quart de (largeur de semelle − épaisseur du mur) [S2, p. 21].
- Enrobage : 3 cm sur béton de propreté, 6,5 cm directement sur le sol, 5 cm en milieu marin [S2, p. 14]. À retenir pour Douala, Kribi et Limbé.
- Béton de propreté : 150 kg de ciment par m³ [S1] [S2].
- Terrain en pente : semelles en redans. Entre deux semelles voisines, au plus 2 de haut pour 3 de large [S2, p. 18].
- Longrines entre semelles isolées, pour les relier.
- En limite de terrain, la semelle ne dépasse pas chez le voisin : elle est décalée vers l'intérieur [S3].
- Prévoir les attentes de poteaux et le passage des réseaux avant de couler.

## Ne pas confondre
- Les longrines avec des murs : un lecteur de plan d'étage en fait de fausses cloisons.
- Le côté d'une semelle avec une longrine.
- Le trait de coupe épais avec une longrine.

## Sources
- [S1] [AQC, Mémo chantier Fondations de maisons individuelles](https://qualiteconstruction.com/wp-content/uploads/2024/05/Memo-Chantier-Fondations-Maisons-Individuelles-AQC.pdf), p. 6
- [S2] [CAPEB / FFB, Calepin Fondations de maisons individuelles](https://www.capeb.fr/www/capeb/media//herault/document/calepin%20-%20fondations%20MI.pdf), p. 14, 18, 21 et 23
- [S3] [Cedreo, Plan de fondations](https://cedreo.com/fr/blog/plan-de-fondations/)
