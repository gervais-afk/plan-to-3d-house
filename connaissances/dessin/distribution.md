# Plan de distribution (plan d'étage)

## En bref
- C'est une coupe horizontale à environ 1 m du sol : murs coupés en trait fort, meubles en trait moyen, sols en trait très fin.
- Ne jamais oublier l'extérieur : vérandas, poteaux, marches, seuils, débords de toit en interrompu.
- Chaque pièce a un nom, une surface, une porte et, si elle est habitable, une fenêtre.
- On dessine le sens d'ouverture des portes et le mobilier à l'échelle.

## Ce qu'on doit trouver
- [ ] Murs porteurs, cloisons (plus fines), poteaux
- [ ] Portes avec leur arc, fenêtres, baies, hauteur d'allège si elle est écrite
- [ ] Nom et surface de chaque pièce
- [ ] Escalier avec sa flèche de montée et son numéro de marches
- [ ] **Vérandas, terrasses, porches, balcons**, avec leurs poteaux et leurs limites
- [ ] **Marches extérieures** et différence de niveau avec le terrain
- [ ] Cuisine, sanitaires, placards, gaines
- [ ] Débord de toit, poutres et vide au-dessus, en interrompu
- [ ] Traits de coupe, nord, cotes, niveaux, échelle

## Bonnes pratiques
- Plan de coupe à 1 m du sol fini. Si les allèges sont plus hautes, on le remonte pour couper toutes les fenêtres [S1].
- Passages : 90 cm pour un couloir, 120 cm si l'on s'y croise ; 80 cm de porte de chambre, 90 cm d'entrée (usage).
- Devant un lit, un placard ou un appareil : garder 70 cm libres (usage).
- Regrouper cuisine et salles d'eau, et superposer les pièces d'eau d'un étage à l'autre (usage).
- On ne traverse pas une chambre pour aller au séjour. Pas de WC ouvert sur la cuisine ou la table (usage).
- La porte s'ouvre vers la pièce, contre un mur, sans heurter une autre porte (usage).

## Ne pas confondre
- Le garde-corps ou la limite d'une véranda (deux traits fins) avec une cloison.
- Des marches extérieures avec un carrelage ou une hachure.
- Un vide sur séjour (croix en interrompu) avec une pièce.

## Contrôles automatiques
| Contrôle | Ce qu'il vérifie |
|---|---|
| `etage-niveau` | Un niveau de sol est écrit |
| `piece-surface` | Chaque pièce a sa surface écrite |
| `surface-ecrite` | La surface écrite est proche de la surface lue, à 10 % près |
| `piece-fenetre` | Chambre, séjour, cuisine et bureau ont une fenêtre |
| `piece-porte` | Chambre et sanitaires ont une porte |
| `chaine-cotes` | Une ligne de cotes donne le même total que la cote générale |

## Sources
- [S1] Cours de dessin d'architecture STI2D (lu en extrait)
