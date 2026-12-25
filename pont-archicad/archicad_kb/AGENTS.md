# AGENTS.md — Règles d'or ArchiCam Studio × Archicad 30 (Tapir 3.1.0)

Avant d'écrire du code ou d'appeler l'API Archicad 30 / Tapir, **tout agent doit respecter strictement ces règles**.

## 1. Unités, repère et échelle
- **Unités obligatoires** : mètres (`m`), échelle réelle `1:1`.
- **Conversion de repère unique** (identique à `js/bimExport.js` / `docs/archicad-ifc.md`) :
  - `X_archicad = x_archicam`
  - `Y_archicad = -z_archicam`
  - `Z_archicad = altitude du niveau` calculée par `js/levelHeights.js` (hauteur des murs **plus** épaisseur de dalle) (origine au `(0, 0, 0)`)
- Ne jamais redimensionner manuellement un `project.json` déjà calibré (`pxPerMeter`).

## 2. Séparation stricte Architecture / Structure
- **Ne jamais mélanger** les lots `ARC-*` et `STR-*` dans une même génération sans étiquetage clair.
- Consulter `@archicad_kb/conventions_archi.md` pour l'enveloppe, les cloisons, ouvertures, finitions et zones.
- Consulter `@archicad_kb/conventions_structure.md` pour la trame porteuse, les poteaux, poutres, voiles et fondations.
- **Règle d'ingénierie** : l'IA automatise la géométrie répétitive ; **elle ne dimensionne jamais le béton armé ni le ferraillage** (calcul réglementaire ou ingénieur structure obligatoire).

## 3. Discipline API Tapir 3.1.0
- **Interdiction formelle** d'inventer des clés JSON ou d'appeler une commande non vérifiée dans `@archicad_kb/tapir_schema.md`.
- Avant de générer des éléments, vérifier qu'Archicad 30 est accessible (`API.IsAlive` sur `127.0.0.1:19723`) et qu'aucune boîte de dialogue modale n'est ouverte (`error 4001`).
- **Sécurité critique** : exécuter systématiquement `SaveProject` **avant toute lecture massive de propriétés** (risque connu de crash Archicad). Conserver une validation humaine sur les opérations d'écriture en lot.
- **Toiture** : toujours utiliser le **polygone extérieur réel** (contour des murs `ext` + débord `0.60–0.80 m`) et passer la pente dans `levels[].levelAngle`, en **radians** (Tapir refuse `angle`). **Jamais** de boîte englobante rectangulaire brute sur un plan en L/décroché.
- **Ouvertures** : toujours utiliser les favoris existants vérifiés dans `@archicad_kb/layers_and_materials.json`.
- **Ne jamais modifier** `projects/` sans sauvegarde et ne jamais exposer de secrets (`.env`, `openrouter.key`).

## 4. Contrôle qualité obligatoire avant livraison
1. Vérifier les comptes : `murs créés == murs attendus`, `portes percées == portes attendues`, `fenêtres percées == fenêtres attendues`, `zones créées == pièces attendues`.
2. Pour l'échange OpenBIM (Revit, FreeCAD, Bonsai, bureaux d'études), valider aussi via `node tools/valider-ifc.cjs` (`ifcopenshell`) et le contrat IDS 1.0 `@archicad_kb/archicam_rules.ids`.
3. **Confiance & Human-in-the-loop** : toute détection 2D/scan sous **`60 %` de confiance** doit être routée vers une revue humaine explicite (ne jamais afficher de faux zéro confiant).
4. Toujours signaler les limites : sections de béton, armatures, descentes de charges et devis en FCFA restent indicatifs / soumis à validation humaine.

## Règles issues du mémoire (à suivre pour toute évolution du pont)

1. **L'IA propose, le calcul classique compte.** Quantités, sommes et prix ne passent jamais par un modèle génératif.
2. **Contrôler avant de chiffrer** : aucun métré n'est livré sans `livraison/controle/<nom>.json` lu.
3. **Une donnée absente reste absente** : pas de prix ni d'article inventé. La mercuriale est interne (`official: false`), ne jamais la présenter comme celle du MINMAP.
4. **Tout est traçable** : chaque élément garde `Id_ArchiCam`, sa classe et l'empreinte de sa maquette.
5. **Mesurer sur des maquettes non vues** : une méthode réglée sur une maquette ne s'évalue pas sur la même.
6. **Un humain valide** les articles proposés ; un ingénieur valide la structure.
7. **Calques de murs** : même groupe d'intersection, différent de 0, sinon les angles comptent deux fois.
