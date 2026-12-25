# Cotes, niveaux, axes et cartouche

## En bref
- Cotes extérieures, du bâtiment vers le dehors : baies et trumeaux, axes, décrochements, longueur totale.
- Chaque ligne doit donner la même longueur totale. Sinon, une cote est fausse.
- Le même axe garde le même nom sur tous les plans du dossier.
- Un plan se lit en cotes finies pour l'architecture, en cotes brutes pour le coffrage.

## Règles
- Quatre lignes de cotes extérieures, dans cet ordre [S1] [S2] :
  1. trumeaux et ouvertures (architecture), ou poteaux et portées (coffrage) ;
  2. d'axe en axe ;
  3. décrochements ;
  4. cote totale.
- Le plan d'architecture se cote **fini**, enduits compris [S1]. Le coffrage se cote **brut**, sans enduit [S2]. Un écart de 2 à 5 cm entre les deux plans peut donc être normal.
- Un nombre sans virgule (« 85 ») est en centimètres. « 3,15 » est en mètres (usage).
- Cotes cumulées : le premier axe vaut 0,00, chaque axe donne sa distance à ce point (usage).
- Niveaux : par rapport au sol fini du rez-de-chaussée, ±0,00. Sous ce niveau, on écrit le signe moins.
- Cartouche : titre, échelle, date, indice, auteur, numéro de feuille, et le nord sur les plans (usage).

## Contrôles automatiques
| Contrôle | Ce qu'il vérifie |
|---|---|
| `axes` | Il y a au moins un axe repéré |
| `axes-reperes` | Chaque axe a sa lettre ou son numéro |
| `axes-uniques` | Deux axes n'ont pas le même nom |
| `cote-axe` | La cote cumulée écrite correspond au dessin, à 6 cm près |
| `axes-meme-nom` | Le même axe porte le même nom d'un plan à l'autre |
| `coupe-deux-bouts` | Le trait de coupe a un repère à chaque bout |
| `niveau` | Un niveau est écrit |
| `titre-plan` | Le plan a un titre |
| `echelle-ecrite` | L'échelle est écrite |
| `date-plan` | La date est écrite |
| `auteur-plan` | L'auteur est nommé |
| `echelle-papier` | Le PDF est vraiment à l'échelle écrite |
| `plan-illisible` | Le plan a pu être lu |
| `rien-oublie` | Chaque trait et chaque texte est expliqué |

## Ne pas confondre
- Une ligne de cote avec un mur : la cote a un nombre, et des points, flèches ou barres à ses bouts.
- La lettre d'un axe (bulle au bout d'un trait mixte) avec la lettre d'une dalle (bulle sur une diagonale).

## Sources
- [S1] Cours de dessin d'architecture STI2D, d'après l'ancienne NF P02-005, aujourd'hui [annulée](https://www.boutique.afnor.org/en-gb/standard/nf-p02005/architectural-building-and-civil-engineering-drawings-dimensioning/fa033682/10513) (lu en extrait)
- [S2] [Cours « Plan de coffrage »](https://cours-genie-civil.com/wp-content/uploads/2025/06/374853438-Plan-de-coffrage-pdf.pdf), p. 4 et 23 à 27
