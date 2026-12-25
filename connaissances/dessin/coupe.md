# Coupe

## En bref
- La coupe passe là où elle explique : escalier, double hauteur, pièce d'eau, plus haut point du toit. Pas dans un poteau.
- Le sol, les murs, les dalles et les poutres coupés sont pleins et en trait fort. Ce qu'on voit derrière s'affine avec la distance.
- On y voit les fondations, le sol du terrain et la toiture complète, pas seulement les murs.

## Ce qu'on doit trouver
- [ ] Terrain naturel et terrain fini
- [ ] Semelles, soubassement, forme, dallage
- [ ] Planchers avec leur épaisseur, poutres
- [ ] Hauteur sous plafond, hauteur de passage sous poutre
- [ ] Allèges, linteaux, garde-corps
- [ ] Charpente, couverture, faux plafond, débord, chéneau
- [ ] Escalier coupé
- [ ] Niveaux à chaque sol fini, au faîtage et à l'égout

## Règles
- Cotation : hauteurs sous plafond, épaisseurs de plancher, hauteurs des poutres et passages, position des baies, niveaux [S1, p. 35 à 38].
- Une coupe de coffrage se prend hors des nœuds poteau-poutre [S1, p. 4].
- Les semelles apparaissent à leur vraie profondeur, celle de l'étude de sol. Sans elle, écrire « dessin de principe ».
- Une silhouette à l'échelle donne la taille (usage).

## Vérifications
- Une fenêtre vue en coupe a la même hauteur qu'en façade.
- Hauteur du plancher = hauteur sous plafond + épaisseur + faux plafond.

## Contrôles automatiques
| Contrôle | Ce qu'il vérifie |
|---|---|
| `coupe-niveaux` | Au moins trois niveaux écrits |
| `coupe-terrain` | Un niveau sous 0,00 est écrit |
| `niveau-dessine` | Les niveaux écrits sont espacés comme sur le dessin |
| `coupe-materiaux` | Des matériaux sont nommés |
| `coupe-fondations` | Les fondations sont nommées |
| `coupe-nom` | La coupe a une lettre |
| `coupe-reperee` | Son trait est repéré sur les plans |
| `sol-fini` | Le sol fini est à la même hauteur sur le RDC, la coupe et la fondation |
| `plancher-niveau` | Le niveau du plancher est le même sur le coffrage et la coupe |

## Sources
- [S1] [Cours « Plan de coffrage »](https://cours-genie-civil.com/wp-content/uploads/2025/06/374853438-Plan-de-coffrage-pdf.pdf)
