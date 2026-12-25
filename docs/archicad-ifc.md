# Export IFC vers Archicad : contrôle automatique et essai réel

> **Deux chemins vers Archicad.** Ce document décrit l'**export IFC**, utilisable par tout cabinet. Sur un poste où Archicad 30, l'extension Tapir et le pont ArchiCam sont installés, l'éditeur propose aussi l'envoi direct : voir la section 4.

L’atelier exporte la maquette en **IFC2X3** (`BIMExport.exportToIFC`, `js/bimExport.js`) : niveaux, murs percés, portes, fenêtres, dalles avec trémies, pièces, poteaux et toitures. Repère : X = x du plan, Y = −z, Z = altitude. Escaliers et mobilier ne sont pas exportés.

## 1. Contrôle automatique (sur ce poste, sans Archicad)

```powershell
node tools/valider-ifc.cjs
```

Le script exporte chaque projet de `projects/` dans `livraison/ifc/<projet>.ifc` (dossier ignoré par Git), puis `tools/valider-ifc.py` les lit avec **ifcopenshell**, la bibliothèque IFC de référence, comme le ferait un logiciel BIM à l’import :

| Contrôle | Ce qu’Archicad ferait sinon |
|---|---|
| Schéma (types, attributs, cardinalités) | refus du fichier ou éléments ignorés |
| Projet → Site → Bâtiment → Niveaux, altitudes croissantes | étages mélangés ou absents |
| Chaque mur, porte, fenêtre, dalle, poteau, toiture, pièce rattaché à un niveau | éléments « flottants » hors étage |
| Chaque ouverture perce un mur ; chaque porte/fenêtre remplit une ouverture | menuiseries posées sans trou, ou trous vides |
| Chaque solide se calcule (percements booléens compris) | murs invisibles ou pleins |

Options : un seul projet (`node tools/valider-ifc.cjs residence-verandas`), autre Python (`$env:PYTHON = "C:/Users/HP/anaconda3/python.exe"`). ifcopenshell est un outil de développement (`pip install ifcopenshell`), pas une dépendance de l’atelier.

État au 8 décembre 2026 : les 5 projets de l’atelier passent, dont les deux R+1 (Vérandas, Duplex Nkolmefou). Les ouvertures sans menuiserie signalées (Duplex : 14 « Ouverture », Vérandas : 1 « Trémie ») sont des baies libres et une trémie d’escalier, pas des erreurs.

## 2. Essai réel dans Archicad (à faire par le cabinet)

Le contrôle automatique ne remplace pas l’ouverture dans Archicad : la traduction IFC → objets Archicad dépend du traducteur choisi.

1. **Fichier → Ouvrir** `livraison/ifc/residence-verandas.ifc`, traducteur **« Import pour l’édition »** (pas « pour la coordination », qui fige les éléments).
2. Vérifier, dans l’ordre :
   - **Niveaux** (Conception → Réglages des étages) : RDC à 0,00, Niveau 1 à +3,00 m, hauteurs sous plafond conformes ;
   - **Murs** : épaisseurs, jonctions en T et en angle (jonctions nettes ou chevauchements ?) ;
   - **Portes et fenêtres** : objets Archicad *paramétriques* ou simples objets GDL figés ; sens d’ouverture ; allèges ;
   - **Dalles et trémie** de l’escalier au R+1 ;
   - **Zones** : une zone par pièce, avec nom et surface ;
   - **Poteaux et toitures** (Vérandas : 12 poteaux, 2 toitures).
3. Noter chaque écart (capture + nom de l’élément) : un écart reproductible devient un test dans `tests/bimExport.test.cjs`.

Si les jonctions de murs ou les menuiseries posent problème de façon répétée, l’étape suivante raisonnable est un petit service **ifcopenshell** (Python) réservé à l’export BIM, plutôt que de compliquer l’écrivain STEP de `bimExport.js`.

## 3. Gabarit Archicad (`.tpl`)

Un `.tpl` est un fichier binaire propre à Archicad : il ne peut être produit que **dans Archicad**, pas par l’atelier. La démarche :

1. Dans Archicad, partir du gabarit du cabinet, régler une fois : calques (murs, menuiseries, zones, cotations), stylos et lignes de coupe/façade, cartouche et **carnet de mise en page** (plans RDC/R+1, coupe, façades), traducteur IFC « Import pour l’édition ».
2. **Fichier → Enregistrer sous → Fichier gabarit Archicad (.tpl)**, par exemple `ArchiCam-Studio.tpl`.
3. Pour chaque projet : nouveau projet depuis ce gabarit, puis **Fichier → Interopérabilité → Fusionner** le `.ifc` exporté : les éléments arrivent dans les calques et vues déjà préparés.

Livrer le `.ifc` accompagné de ce `.tpl` donne au cabinet destinataire un dossier prêt à mettre en page. Le gabarit se versionne à part (hors de ce dépôt, il dépend de la version d’Archicad).

## 4. Envoi direct et contrôle depuis l’éditeur

Menu **Exporter & Livrables** :

| Bouton | Ce qu’il fait |
|---|---|
| **Envoyer vers Archicad** | enregistre le plan si besoin, montre le fichier de destination, puis construit la maison dans le projet ouvert dans Archicad. Un nouvel envoi remplace la maquette du précédent ; ce que l’architecte a dessiné lui-même est conservé. |
| **Contrôler la maquette** | relit la maquette ouverte dans Archicad, sans la modifier : éléments en double ou qui se recouvrent, éléments sans appui, écarts de volume à l’export IFC, pièces sans accès, éléments sans article, et quantités mesurées par Archicad. |
| **Dossier de plans** | crée dans Archicad le plan coté, deux coupes, quatre façades et les feuilles A3 avec cartouche, puis le PDF. Relancer remplace le dossier précédent, après confirmation. Les cotes du plan sont accrochées aux murs, portes, fenêtres et poteaux ; les hauteurs des coupes, les noms et les surfaces des pièces ne suivent pas une retouche. |

Conditions : l’atelier et Archicad tournent sur le **même ordinateur**, Archicad est ouvert sur un projet avec l’extension **Tapir**, et le dossier du pont (`ArchiCam-BIM-Bridge`, hors de ce dépôt) est à côté de celui de l’atelier. Sinon les boutons restent masqués ou la fenêtre dit quoi faire.

| Variable | Rôle | Défaut |
|---|---|---|
| `ARCHICAM_PONT_ARCHICAD` | dossier du pont | `../ArchiCam-BIM-Bridge` |
| `ARCHICAD_PORT` | port local d’Archicad | `19723` |

Garde-fous (`server/routes/archicad.js`) : une seule action à la fois ; requêtes de ce poste uniquement, et de l’architecte seul si le portail privé est actif ; envoi refusé si le fichier ouvert a changé depuis la confirmation ; contrôle et dossier refusés si Archicad contient un autre projet ; dossier refusé si le plan a changé depuis l’envoi, ou si le fichier ouvert a changé depuis la confirmation ; avertissement si le plan a changé depuis le dernier envoi. Le contrôle porte sur la géométrie : il ne dimensionne rien et ne remplace ni l’architecte ni l’ingénieur.
