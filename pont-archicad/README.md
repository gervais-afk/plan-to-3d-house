# Pont ArchiCam Studio → Archicad

Dossier dédié au pont hybride **ArchiCam Studio × Archicad 30 (Tapir 3.1.0) × ifcopenshell × Ontologie / Graphe de connaissances**.

**Zéro doublon** : les projets (`projects/`) et les prix (`js/costEstimate.js`) sont ceux de l'atelier, un dossier plus haut. Les outils Python demandent `ifcopenshell` : variable `ARCHICAM_PYTHON`, sinon l'environnement d'Archi Cam AI s'il est rangé à côté de l'atelier, sinon `python`.

**Ce dépôt est public.** Restent sur l'ordinateur, ignorés par Git : `ifc/` (maquettes), `livraison/` (résultats), `cabinets/styles/` (style relevé chez un cabinet) et les fichiers `.*.json` qui suivent les envois.

Les commandes ci-dessous se lancent depuis `pont-archicad/`.

## Contenu
- **`archicad_kb/`** — Cerveau métier :
  - `AGENTS.md` : règles d'or, repère `1:1`, garde-fou `SaveProject`, validation IDS 1.0, seuil humain `60 %`
  - `tapir_schema.md` : signatures JSON exactes vérifiées sur Archicad 30 (build 3001) + Tapir 3.1.0
  - `conventions_archi.md` / `conventions_structure.md` : séparation stricte `ARC-*` / `STR-*`
  - `layers_and_materials.json` : favoris réels Archicad 30 + `Pset_Custom`
  - `archicam_rules.ids` : contrat qualité buildingSMART IDS 1.0
  - `ontology.jsonld` : ontologie métier (`BOT` + `IFC4` + `ac:`) et règles d'inférence `R1–R5`
- **`tools/`** — Scripts :
  - `archicam-to-archicad.cjs` : construit un projet ArchiCam Studio directement en natif dans Archicad 30
  - `dossier-architecture.cjs` : plan coté, coupes, façades et feuilles A3 en PDF, à partir de la maquette envoyée
  - `audit-and-fix-ifc.py` : audit et réparation non destructive `IfcDoor (Fen-*) -> IfcWindow`
  - `hydrate-cout-unitaire.cjs` : repères FCFA/EUR (`js/costEstimate.js`) + garde-fou `SaveProject`
  - `ifc-to-kg.py` : projection IFC4 Variante A (`IfcRel*` réifiés, sans géométrie lourde) → JSON plat + Cypher Neo4j

## Utilisation rapide
```powershell
# 1. Construire Villa Serena en direct dans Archicad 30 (ou --dry-run)
node tools/archicam-to-archicad.cjs villa-serena --clean

# 2. Aperçu des prix FCFA/EUR à hydrater dans Cout_Unitaire
node tools/hydrate-cout-unitaire.cjs --dry-run

# 3. Audit / réparation IFC4 (avec ifcopenshell 0.8.5 du venv Archi Cam AI)
$py = "python"   # Python avec ifcopenshell 0.8.5
& $py tools/audit-and-fix-ifc.py "ifc\maquette.ifc"

# 4. Générer le graphe de connaissances JSON + requêtes Cypher
& $py tools/ifc-to-kg.py "ifc\maquette.ifc"
```

- `--clean` supprime uniquement les éléments créés auparavant par ce pont (liste dans `.creations.json`, à ne pas effacer). Vos propres éléments, les façades et les coupes sont conservés. Une porte ou une fenêtre que vous avez ajoutée dans un mur du pont part avec ce mur.
- Maisons à étage : dans un fichier sans maquette, les étages d'Archicad sont réglés sur ceux du projet. Si le fichier contient déjà une maquette, ses étages ne sont pas modifiés et un avertissement s'affiche.
- Murs : 15 cm partout par défaut (parpaing enduit). `--mur 0.20` change l'épaisseur, `--mur 0` garde les épaisseurs du projet ArchiCam.
- Une ligne `[ÉCHEC]` donne la raison du refus d'Archicad.

## Un profil par architecte

Le pont lit trois couches :

1. `archicad_kb/ontology.jsonld` : les notions communes (mur, porte, chambre, lots, règles) ;
2. la mercuriale d'Archi Cam AI : les codes articles autorisés (aucun prix n'est recopié) ;
3. `cabinets/<nom>.json` : les choix du cabinet. Il l'emporte sur l'ontologie.

```bash
node tools/cabinet.cjs                                   # vérifier tous les profils
node tools/cabinet.cjs --nouveau "Cabinet X"             # créer cabinets/cabinet-x.json
node tools/archicam-to-archicad.cjs villa-serena --cabinet cabinet-x
node tools/archicad-vers-ia.cjs villa-serena --cabinet cabinet-x   # Archicad -> IFC + graphe pour l'IA
```

| Dans le profil | Rôle |
|---|---|
| `reglages` | épaisseur des murs, pente et débord du toit, phase, statut, traducteur IFC |
| `roles` | quelle classe de l'ontologie pour chaque élément posé par le pont |
| `pieces` | les mots du cabinet pour reconnaître une pièce (« SDB », « living »…) |
| `classes` | ce qui change par rapport à l'ontologie : calque, article, lot, favori Archicad, ou une classe nouvelle |

Exemple : `"classes": { "ac:MurExterieurAgglo15": { "layer": "A-MUR-FACADE" } }`

Un profil faux (article absent de la mercuriale, lot inconnu, épaisseur impossible) est refusé avant toute action dans Archicad.

Chaque élément reçoit, dans le groupe de propriétés `00_IA_BIM` : `Code_Article`, `Lot`, `Phase`, `Statut`, `Classe_Ontologie`, `Id_ArchiCam`. `Cout_Unitaire` existe mais reste vide. `Code_Article = TBD` veut dire « pas d'article dans la mercuriale ».

Limites :
- dans Archicad, une porte ou une fenêtre prend toujours le calque de son mur ;
- les classes marquées `generatedByBridge: false` (électricité, plomberie) sont du vocabulaire : le pont ne dessine pas encore ces éléments ;
- dans l'IFC, un passage libre est un simple trou : il compte pour relier les pièces, pas pour le métré ;
- les éléments ajoutés à la main dans Archicad n'ont pas de classe tant qu'on ne remplit pas `Classe_Ontologie` : le graphe les classe alors par déduction.

## Contrôle de la maquette et articles manquants

`archicad-vers-ia.cjs` contrôle la maquette avant de créer le graphe. Rien n'est modifié : tout ce qui est « À VOIR » est décidé par un humain. Résultat : `livraison/controle/<nom>.json`.

| Contrôle | Règle |
|---|---|
| Doublons | même place, même type, mêmes dimensions (empreinte SHA-256) |
| Chevauchements | volume commun de plus de 5 litres ; l'élément à réduire suit `prioriteStructure` dans l'ontologie |
| Appuis | liens `ac:supporte`, et éléments posés sur rien |
| Volumes | Archicad comparé à l'IFC, 2 % d'écart au plus |
| Pièces | pièces sans accès depuis les autres |
| Articles | proposition pour les éléments sans code, avec une confiance « bonne » ou « faible » ; jamais écrite toute seule |

Même maquette = même empreinte : on peut prouver que deux métrés portent sur le même modèle.

Les mots d'un cabinet (« moellon », « tôle »…) s'ajoutent dans son profil : `"vocabulaire": { "moellon": "soubassement" }`.

Mesurer la recherche d'articles sur une maquette déjà codée (Python d'Archi Cam AI) :

```bash
python tools/articles.py "ifc/maquette.ifc" --evaluer
```

**À ne pas citer comme une preuve :** les 100 % obtenus sur une seule maquette. Le vocabulaire et l'ontologie ont été écrits en l'ayant sous les yeux, et répondre toujours l'article le plus fréquent donne déjà 91 %, car 14 sortes d'éléments vont au même article « béton armé ». Il faut d'autres maquettes codées, jamais vues, pour conclure.

Limites : le contrôle des appuis est géométrique (qui touche quoi), ce n'est pas un calcul de structure. Deux murs qui se traversent en croix restent signalés : c'est au plan de les couper.

## Dossier d'architecture

```bash
node tools/dossier-architecture.cjs villa-serena              # environ une minute, après l'envoi de la maison
node tools/dossier-architecture.cjs villa-serena --retirer    # enlève les cotes, vues et feuilles du dossier
```

Résultat : `livraison/dossiers/<projet>/<projet>-dossier-architecture.pdf`, et les mêmes vues et feuilles dans Archicad. Le nom du cabinet et la phase du cartouche viennent du profil (`--cabinet`).

- Relancer remplace le dossier précédent. Seuls les éléments notés dans `.dossiers.json` sont supprimés : une retouche faite à la main sur une feuille du dossier est donc perdue.
- Les cotes du plan sont accrochées aux murs, portes, fenêtres et poteaux : elles suivent une retouche faite dans Archicad. Chaque chaîne est relue après sa création ; celle qu'Archicad mesure mal est refaite en points fixes, et signalée. Les hauteurs des coupes, les noms et les surfaces des pièces restent ceux du lancement.
- Après un nouvel envoi de la maison, relancez le dossier.
- Les façades sont nommées par rapport à l'entrée : le projet ne donne pas l'orientation, il n'y a donc pas de flèche du nord.
- Non fournis : plan de toiture, plan de masse, structure, électricité, plomberie. Seuls les murs horizontaux et verticaux sont cotés.
- Essayé dans Archicad sur une maison de plain-pied. Pour les maisons à étage, seul le calcul des cotes a été essayé.

Tests du calcul : `node --test tests/*.test.cjs` (sans Archicad).

## De zéro au dossier, dans le style d'un cabinet

La même chaîne sert à tous les projets : trois points de départ, un seul résultat (maquette, plan meublé coté, coupes, façades, PDF).

```bash
# 1. Une fois par cabinet : ouvrir dans Archicad un de ses plans finis, puis relever son style (lecture seule)
node tools/lire-style.cjs --nom "Cabinet X"
# 2. Pour chaque projet : un PDF dessiné sur ordinateur, ou une description
node tools/de-zero.cjs plan.pdf --nom "Maison X" --style "Cabinet X"
node tools/de-zero.cjs --texte "Villa de 120 m², 3 chambres" --nom "Maison X"
# 3. L'architecte contrôle le plan dans ArchiCam Studio, puis lance le dessin dans Archicad
node tools/de-zero.cjs maison-x --style "Cabinet X"
```

Une image ou un croquis se lit d'abord dans l'éditeur d'ArchiCam Studio (« Lecture IA », service payant), puis suit l'étape 3.

- `cabinets/styles/<cabinet>.json` : stylos, traits et hachure des murs, couleur des baies, deux styles de cotes, écritures, sols par pièce, couleurs des meubles, trait du cartouche. La fiche se corrige à la main ; `aCompleter` dit ce qui n'a pas pu être lu. Les couleurs des meubles (`mobilier.couleurs`) se relèvent sur un plan imprimé et sont conservées à chaque relecture.
- `tools/presenter.cjs` : planches de présentation pour le client. Il ajoute à la maquette la charpente (pannes, chevrons, fermes), la couverture, les gouttières, le faux plafond, les semelles, le soubassement, le terrain, le trottoir et les garde-corps, puis compose une façade ombrée et une coupe dans l'escalier au 1/50. `--planches` refait seulement la mise en page, `--image` ajoute une image réaliste (essai : calcul de plus de 5 minutes, cadrage à revoir), `--terrain 0.45` règle la hauteur du sol fini, `--retirer` rend la maquette telle qu'elle a été envoyée. Les couleurs se règlent dans la fiche de style : `"presentation": { "police": "Arial", "couleurs": { "toiture": [84, 90, 99], "enduit": [246, 243, 236] } }`.
- Charpente et fondations sont un dessin de principe aux dimensions courantes, sans calcul : l'ingénieur les dimensionne et les valide.
- `tools/meubler.cjs` : objets livrés avec Archicad 30, donc présents dans tous les cabinets. Liste dans `.meubles.json` ; relancer remplace.
- Limites : escaliers droits, en U avec palier, ou en U à marches tournantes (Archicad demande un vide central d'environ 28 cm : les volées sont rétrécies d'autant) ; hachure absente du projet Archicad signalée, jamais remplacée au hasard ; aucune fondation ni section de béton n'est dimensionnée.

## Depuis ArchiCam Studio

Le menu **Exporter & Livrables** de l'éditeur a quatre boutons. « Dessiner dans Archicad » fait tout d'un geste (`de-zero.cjs`) : maquette, meubles, plans, coupes, façades et planches, dans le style choisi parmi `cabinets/styles/` ; l'éditeur suit les quatre étapes et ouvre les deux PDF à la fin. « Envoyer la maquette seule », « Contrôler la maquette » et « Dossier de plans » font une étape à la fois. Ils lancent `archicam-to-archicad.cjs --clean`, `archicad-vers-ia.cjs` et `dossier-architecture.cjs`. `tools/suivi.cjs` leur dit ce qui est ouvert dans Archicad ; `.envois.json` garde l'empreinte du dernier plan envoyé, pour signaler un plan modifié depuis. ArchiCam Studio lit les lignes `[OK]`, `[ÉCHEC]`, `->`, `[ATTENTION]` et `[ERREUR]` : gardez ce format.
