# Façade

## En bref
- La profondeur vient des traits et des ombres : ligne de sol très forte, contour fort, retraits plus fins, textures très fines.
- Ombre portée à 45°, venant du haut à gauche, la même sur toutes les façades.
- On nomme la façade par son orientation (nord, sud) et on montre les matériaux.

## Ce qu'on doit trouver
- [ ] Terrain, soubassement, marches, seuils
- [ ] Portes et fenêtres avec leurs divisions et leurs appuis
- [ ] Vérandas, poteaux, garde-corps, auvents
- [ ] Toiture, débord, rives, gouttières
- [ ] Niveaux : sol, planchers, égout, faîtage
- [ ] Matériaux avec légende
- [ ] Climatiseurs, citerne, panneaux solaires s'ils se voient

## Règles
- Ordre des traits : ligne de sol, contour des plans proches, plans éloignés, textures [S1, p. 4].
- Ne pas remplir toute la façade de texture : quelques touches, denses vers les bords ou les ombres (usage).
- Arbres et personnages discrets, à l'échelle, sans cacher l'architecture (usage).

## Vérifications
- Chaque fenêtre du plan est sur la façade, à la même place, et inversement.
- La hauteur du faîtage est la même sur les quatre façades et en coupe.

## Contrôles automatiques
| Contrôle | Ce qu'il vérifie |
|---|---|
| `facade-niveaux` | Des niveaux sont écrits |
| `facade-materiaux` | Des matériaux sont nommés |
| `facade-nom` | La façade est nommée |

## Sources
- [S1] [University of Memphis, Department Drawing Standards](https://memphis.edu/architecture/docs/drawing.standards.pdf)
