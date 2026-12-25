# Plan de coffrage

## En bref
- Il montre le béton du plancher : poteaux, poutres, dalles, trémies, sans enduit ni acier.
- « 15 × 30 » = poutre, largeur puis hauteur. « 16+4 » cerclé = hourdis de 16 cm et 4 cm de béton. Lettre cerclée sur une diagonale = dalle. Flèche à crochets = sens de portée.
- Chaque zone fermée entre poutres est une dalle, une trémie ou un vide : elle ne reste jamais sans indication.
- La trémie d'escalier doit correspondre à l'escalier du plan d'étage.

## Ce qu'on doit trouver
- [ ] Axes, les mêmes que sur la fondation
- [ ] Poteaux, voiles et murs porteurs
- [ ] Poutres, chacune avec sa section
- [ ] Dalles : repère, épaisseur, sens de portée
- [ ] Trémies (escalier, gaine), avec leurs dimensions et leurs poutres de bord
- [ ] Porte-à-faux, balcons, poutres courbes
- [ ] Niveau du dessus du plancher
- [ ] Trait de coupe et cotes

## Comment c'est dessiné
| Signe | Sens |
|---|---|
| P1, P2 | Poteau [S1, p. 9] |
| 2 (20 × 40) | Poutre n° 2, largeur × hauteur [S1, p. 10] |
| C1 (20 × 40) | Console [S1, p. 11] |
| Lettre dans un cercle, sur une diagonale | Dalle [S1, p. 12]. La diagonale montre toute la zone couverte |
| L5 | Linteau [S1, p. 13] |
| N, sur un trait mixte fin | Poutrelle préfabriquée [S1, p. 14] |
| 16+4 dans deux cercles | Épaisseur du plancher [S1, p. 20 et 31] |
| Trait avec un crochet à chaque bout | Sens de portée |
| Coin noirci, ou croix | Trémie, vide (usage) |
| Poutre en trait interrompu, mention « allège » | Poutre au-dessus de la dalle [S2] |

Échelles : 1/50 en plan et en coupe, 1/20 ou 1/10 pour un détail [S1, p. 8].

## Contrôles automatiques
| Contrôle | Ce qu'il vérifie |
|---|---|
| `section-poutre` | Chaque section écrite désigne une poutre |
| `largeur-poutre` | La largeur écrite est celle du dessin |
| `poutre-section` | Chaque poutre a sa section |
| `element-courbe` | Une poutre courbe est signalée |
| `repere-dalle` | Chaque repère de dalle est dans une zone fermée |
| `dalle-repere` | Chaque zone fermée est une dalle ou une trémie |
| `dalle-epaisseur` | L'épaisseur est écrite |
| `dalle-sens` | Le sens de portée est dessiné |
| `dalle-petite-portee` | La dalle porte dans le petit sens |

## Bonnes pratiques
- Un plancher à hourdis porte dans le sens de la petite portée [S3].
- Une trémie est toujours bordée de poutres ou de chevêtres [S3]. On décale les poutrelles pour l'éviter [S1, p. 17].
- Les poteaux se superposent d'un étage à l'autre.
- Repérer les réservations avant le coulage, jamais après.
- Une poutre qui traverse un séjour se cache ou s'assume : la signaler à l'architecte (usage).

## Ne pas confondre
- Une poutre avec une cloison.
- La diagonale d'une dalle avec une croix de trémie.
- Une lettre de dalle avec une lettre d'axe.

## Sources
- [S1] [Cours « Plan de coffrage »](https://cours-genie-civil.com/wp-content/uploads/2025/06/374853438-Plan-de-coffrage-pdf.pdf)
- [S2] [Université de Bordeaux, Synthèse plan de coffrage](https://moodle1.u-bordeaux.fr/pluginfile.php/1944910/mod_resource/content/0/Synthe%CC%80se%20Plan%20de%20coffrage.pdf) (lu en extrait)
- [S3] [Clicours, conception et calcul du coffrage](https://www.clicours.com/cours-beton-arme-conception-et-calcul-du-coffrage/) et cours Maaref (lus en extrait)
