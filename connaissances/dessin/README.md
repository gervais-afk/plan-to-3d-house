# Connaissances de dessin

Ce dossier contient ce qu'ArchiCam sait du dessin d'architecture et de structure, en clair. Une fiche par type de plan.

| Fiche | Sujet |
|---|---|
| [traits.md](traits.md) | Épaisseurs, traits interrompus, axes, hachures |
| [cotes-et-reperes.md](cotes-et-reperes.md) | Lignes de cotes, niveaux, axes, cartouche |
| [distribution.md](distribution.md) | Plan d'étage : murs, portes, pièces, meubles, extérieurs |
| [fondation.md](fondation.md) | Semelles, longrines, poteaux |
| [coffrage.md](coffrage.md) | Poutres, dalles, trémies, sens de portée |
| [ferraillage.md](ferraillage.md) | Ce qu'on peut lire, ce qu'on ne calcule jamais |
| [escalier.md](escalier.md) | Confort, dessin en plan, trémie |
| [coupe.md](coupe.md) | Coupe verticale |
| [facade.md](facade.md) | Façades et profondeur |
| [toiture.md](toiture.md) | Pentes, évacuation, débords |
| [reseaux.md](reseaux.md) | Électricité et plomberie |
| [masse-et-permis.md](masse-et-permis.md) | Plan de masse, dossier de permis au Cameroun |
| [presentation.md](presentation.md) | Ce qui rend une planche belle et lisible |
| [climat.md](climat.md) | Dessiner pour un climat chaud et humide |

Les règles propres à une ville sont à part, dans `../urbanisme/` (une fiche par commune).

## D'où vient chaque règle

- **[S1]…** : lue dans une source, listée en bas de la fiche.
- **(usage)** : pratique courante du métier, sans texte vérifié ici. Le cabinet peut la changer.
- **`contrôle-ainsi-écrit`** : règle vérifiée automatiquement (`server/structureSheet.js` et `server/sheetChecks.js`). Les autres guident l'IA et la relecture, mais rien ne les garantit.

Les guides de fondations cités sont français. Au Cameroun, l'étude de sol et l'ingénieur décident. La profondeur « hors gel » de ces guides ne s'applique pas à notre climat.

## Contrôler un dossier

`node tools/controler-plans.cjs "dossier de PDF"` lit tous les plans, les compare et écrit un compte rendu. Un contrôle « non trouvé » porte sur le texte du plan : un symbole dessiné sans texte n'est pas vu.

## Ajouter une connaissance

1. Écrire la règle dans la fiche : le **signe**, son **sens**, avec quoi **ne pas le confondre**, et d'où elle vient.
2. Si elle peut se vérifier par une mesure, l'ajouter au code avec un nom de contrôle et un test. Le test `tests/connaissances-dessin.test.cjs` refuse un contrôle absent des fiches.
3. Garder la section `## En bref` courte : c'est elle que lit l'assistant IA.
4. Ne jamais écrire ici un nom de client, une adresse ou un prix.

## Règles qui priment sur toutes les autres

1. **Rien ne disparaît en silence.** Un trait ou un texte non compris est montré, jamais supprimé.
2. **On recopie, on ne calcule pas la structure.** Semelles, sections et aciers viennent de l'ingénieur.
3. **Une valeur supposée est annoncée comme supposée.**
4. **Un élément se situe par ses axes** (« poteau 4/f »), pas par « à gauche ».
