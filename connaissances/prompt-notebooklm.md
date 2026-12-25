# Prompts NotebookLM : enrichir les connaissances de dessin

## Étape 1 — Trouver les sources

Dans NotebookLM : « Ajouter des sources », puis la recherche sur le Web. Coller une ligne à la fois et garder les meilleures sources (normes, universités, ordres professionnels, ministères, organismes techniques). Y ajouter les fiches du dossier `connaissances/dessin`.

1. Conventions de dessin d'architecture : types et épaisseurs de traits, hachures, NF EN ISO 128-2, ISO 7519, ISO 128-3, symboles de portes, fenêtres et escaliers en plan
2. Plan de coffrage et plan de fondation en béton armé : cours universitaire, repérage des poteaux, poutres, dalles, sens de portée, trémies, tableau des semelles
3. Plan de ferraillage : lecture, nomenclature des aciers, erreurs fréquentes relevées par les bureaux de contrôle
4. Coupe et façade d'architecture : cotation des hauteurs, niveaux, profondeur par les épaisseurs de trait, ombres à 45°, représentation des matériaux
5. Plan de toiture : pentes minimales des tôles bac et des tuiles, noues, chéneaux, descentes d'eaux pluviales en zone tropicale à forte pluie
6. Plan de masse et permis de construire au Cameroun : loi 2004/003, décret 2008/0739/PM et modifications, formulaire de demande, reculs, POS et PSU de Douala et Yaoundé, ONAC, ONIGC
7. Symboles normalisés d'électricité et de plomberie du bâtiment, hauteurs de pose, volumes de salle de bains, fosse septique et puisard
8. Dimensions de l'habitat : surfaces minimales, circulations, cuisine, sanitaires, accessibilité, escalier, garde-corps
9. Architecture en climat tropical humide et en climat sahélien : orientation, débords, ventilation traversante, protection contre la pluie et l'humidité
10. Présentation d'architecture : composition de planches, hiérarchie graphique, plans meublés, palettes, rendu de concours
11. Bibliothèque de dessins de détails : acrotère, seuil, appui de fenêtre, rive de toit, étanchéité, joint, soubassement
12. Contrôle qualité des plans : check-list de vérification, cohérence entre architecture et structure, erreurs de coordination, BIM, règles IDS, IFC

## Étape 2 — Le prompt principal

Remplacer `[SUJET]`, puis relancer pour chaque sujet : distribution, fondation, coffrage, ferraillage, coupe, façade, toiture, masse et permis, escalier, électricité, plomberie, présentation, climat, détails, cohérence entre plans.

```text
Tu es un architecte expérimenté qui travaille avec un ingénieur structure au Cameroun. Tu écris les règles d'un logiciel qui lit, contrôle et dessine des plans.

SUJET : [SUJET]

Utilise uniquement les sources de ce carnet. Mes fiches actuelles en font partie : ne répète pas ce qu'elles contiennent déjà, sauf pour corriger une erreur.

Cherche dans ces axes :
1. Contenu : tout ce que ce plan doit montrer, et ce qu'on oublie le plus souvent.
2. Signes : chaque trait, symbole, hachure, abréviation et repère, avec son sens.
3. Confusions : les signes qui se ressemblent et comment les distinguer.
4. Mesures : valeurs minimales, maximales et courantes, avec leur unité.
5. Cohérence : ce qui doit être identique sur un autre plan du dossier, et lequel.
6. Erreurs de professionnels : fautes réelles, leurs conséquences sur le chantier, comment les repérer.
7. Beauté et lisibilité : ce qui distingue le dessin d'un grand cabinet.
8. Cameroun : textes, climat, matériaux et habitudes locales. Signale toute règle européenne qui ne convient pas ici (gel, neige, chauffage).

Réponds dans ce format exact, sans introduction :

## 1. Règles nouvelles
Un tableau avec ces colonnes :
Code | Règle en une phrase | Signe dessiné | Valeur et unité | Comment le vérifier par une mesure ou un texte | Autre plan concerné | Statut | Source et page

- Code : mots en minuscules avec tirets, par exemple toit-pente.
- Statut : LOI, NORME, COURS ou USAGE.
- Si la règle ne peut pas être vérifiée automatiquement, écris « à l'œil ».

## 2. Corrections de mes fiches
Ce qui est faux, imprécis ou dépassé, avec la source.

## 3. Désaccords entre les sources
Les deux valeurs, les deux sources, et la plus sûre pour une maison au Cameroun.

## 4. Trous
Ce que les sources ne disent pas, et trois recherches précises à lancer pour le trouver.

Interdits :
- Ne complète jamais avec tes connaissances générales. Si une source ne le dit pas, écris « non trouvé ».
- Ne donne aucun calcul de semelle, de poutre ou d'acier à appliquer : cela revient à l'ingénieur.
- Distingue une valeur minimale d'une valeur courante.
- Ne copie pas de longs passages : reformule.

Donne au plus 25 règles, les plus utiles d'abord. S'il en reste, finis par « SUITE » et j'écrirai « continue ».
```

## Étape 3 — Les idées nouvelles

```text
À partir des sources, propose 15 idées qui rendraient ce logiciel plus utile à un cabinet d'architecture camerounais que les outils habituels. Pour chacune : le problème réel, qui en souffre, ce que le logiciel ferait, la donnée nécessaire, la difficulté (faible, moyenne, forte), la source. Classe-les par utilité. Sépare clairement ce que disent les sources de ce que tu déduis.
```

## Étape 4 — Vérifier

```text
Relis ta dernière réponse. Pour chaque règle, retrouve le passage exact dans la source. Supprime les règles sans passage. Corrige les chiffres, les unités et les numéros de page. Rends seulement le tableau corrigé.
```

## Recherches encore ouvertes (après la première réponse)

- Règlement d'urbanisme ou POS de Douala, Yaoundé, Bafoussam : reculs, hauteur, emprise au sol, stationnement
- Surfaces minimales des pièces, largeur des couloirs et des portes, hauteur sous plafond au Cameroun
- Escalier et garde-corps : hauteur, giron, largeur, hauteur du garde-corps
- Fosse septique : volume par habitant, distance au puits et au voisin
- Électricité du logement : hauteurs de pose, salle de bains, mise à la terre
- NF EN ISO 128 et ISO 7519 : traits, hachures, symboles de niveau
- Plan de coffrage : cours universitaire avec légende complète
- Pentes minimales des tôles bac, chéneaux et descentes en forte pluie

## Étape 5 — Intégrer

Coller la réponse dans la conversation avec Claude, sujet par sujet. Chaque règle est relue, ajoutée à sa fiche, puis codée et testée si elle peut se mesurer.
