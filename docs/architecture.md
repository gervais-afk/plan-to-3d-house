# Architecture

Application web sans framework : des pages HTML, des modules JavaScript (un fichier, un module, compatible navigateur et Node pour les tests) et un serveur Node local (`serve.js`) qui enregistre les projets et relaie les appels IA.

## Pages

| Page | Rôle |
|---|---|
| `index.html?project=<dossier>` | Accueil du dossier et visite 3D (Three.js) — voir [visite-3d.md](visite-3d.md) |
| `editor.html` | Éditeur de plan 2D, estimation, documents client — voir [editeur.md](editeur.md) |
| `portal.html` | Portail privé de l'architecte (invitations) — voir [portail-prive.md](portail-prive.md) |
| `accueil.html`, `studio.html` | Entrée de l'atelier, studio de rendu |
| `aps-template.html` | APS personnalisable à la main |
| `demo.html`, `pdf-demo.html`, `copilot-demo.html` | Démonstrations des modules |

## Données d'un projet

```text
projects/<dossier>/
├── project.json        # meta, config, walls, rooms, columns, stairwells, furniture, estimate…
├── plan.jpg|png        # plan d'origine calé (config.planImage)
└── generated/
    ├── renders/        # vues enregistrées depuis la visite 3D (références des rendus IA)
    ├── images/         # rendus IA photoréalistes publiés
    ├── videos/         # vidéos (capture locale ou clips IA)
    └── manifest.json   # galerie : images, vidéos, référence, générateur, prompt
```

Les murs, pièces et meubles portent `level` (0 = RDC, 1 = étage). `projectLoader.js` (`HouseAuto.complete`) génère ce qui n'est pas dessiné : parcours caméra, vues de rendu, lampes, abords, escaliers, toiture.

## Modules JavaScript (`js/`)

Pas d'étape de build : les scripts sont des fichiers classiques, chargés dans l'ordre fixé par **`js/scriptManifest.js`**, source unique :

- `editor.html` : ses balises `<script>` sont générées entre les repères `scripts:editor` par `node tools/sync-scripts.cjs` (ne pas les modifier à la main) ;
- `index.html` / `accueil.html` : `js/workspace.js` charge à la demande les groupes `visitCommon`, `cover`, `three` et `viewer`.

Ajouter un script : l'inscrire dans le groupe voulu du manifeste (après les scripts dont il utilise les globals au chargement), lancer `node tools/sync-scripts.cjs` si c'est l'éditeur, et l'ajouter à la liste des fichiers autorisés aux invités dans `server/privatePortal.js` si la visite le charge. `tests/script-manifest.test.cjs` vérifie la synchronisation, l'accès des invités et l'ordre : un script qui utilise un global fourni plus tard échoue, sauf usage différé déclaré dans `deferredUses`.

| Domaine | Modules |
|---|---|
| **Visite 3D** | `scene.js`, `realism.js`, `scrollTour.js`, `walkController.js`, `stairTransition.js`, `minimap.js`, `renderStudio.js`, `assets.js`, `app.js` (orchestrateur), `home.js`, `workspace.js`, `presentMode.js` |
| **Chargement et génération** | `projectLoader.js` (HouseAuto), `houseDataCore.js`, `data.js` (Villa Serena par défaut), `autoFurnish.js`, `multiLevelAlign.js` |
| **Éditeur** | `editor.js` (expose `window.EditorAPI`), `editorGeometry.js` (géométrie pure : murs, aimantation, testée sous Node), `editorDraw.js` (rendu 2D), `editorInput.js` (souris, clavier, barre d'état), `editorPanelProject.js` / `editorPanelInspect.js` / `editorPanelLibrary.js` (panneau droit, onglets et catalogue), `editorAI.js` (lecture du plan par IA), `editorEstimate.js`, `editorAdvanced.js`, `editorPremium.js`, `planCleanup.js` |
| **Contrôles** | `habitability.js`, `planGraph.js`, `rplus1Checker.js`, `codeCompliance.js`, `aiTopology.js`, `fidelityCheck.js` |
| **Estimation** | `costEstimate.js` (FCFA, enveloppe, achats, béton armé et HA), `quantityLots.js` (lots métrés sur le plan, sans prix), `devisPdf.js` (devis client et métré entreprises) |
| **Documents client** | `apsGenerator.js`, `clientBrochurePremium.js`, `clientBrochure.js`, `planBook.js` (cahier de plans A3), `presentationPlan.js`, `sheetClassifier.js` |
| **IA** | `aiEnhance.js` (sublimation), `aiPrompt.js`, `aiSequence.js`, `aiAssistant.js` (assistant), `assistantActions.js` (listes blanches et lecture des actions proposées par l’assistant, testées sous Node), `assistantMarkdown.js` (rendu Markdown sûr des réponses, DOM natif sans HTML brut, testé sous Node) |
| **Analyse et export** | `vectorization.js`, `structuralAnalysis.js`, `bimExport.js`, `bioclimaticAnalysis.js`, `smartAnnotations.js`, `variantGenerator.js`, `versionComparison.js`, `realtimeCollaboration.js`, `architectCopilot.js`, `sketchRecognition.js` — API dans [api-modules.md](api-modules.md) |
| **Client** | `clientTools.js`, `clientFinishes.js`, `clientVariants.js`, `clientFeedback.js`, `clientDecisions.js`, `solarStudy.js`, `solarOptions.js` |

Limite connue : `realtimeCollaboration.js` gère les sessions en mémoire, sans transport réseau ; ce n'est pas encore une collaboration multi-postes.

## Serveur local (`serve.js` + `server/`)

`serve.js` est le point d'entrée : il valide le chemin demandé, applique le portail privé, puis confie la requête au routeur ou au serveur statique. Ni `serve.js` ni `server/` ne sont servis comme fichiers statiques.

```text
server/
├── router.js        # table des routes api/* (ordre = priorité)
├── static.js        # fichiers statiques, project.json filtré pour les invités, plages d'octets
├── context.js       # ROOT, projects/, portail, résolution et validation des projets, clé OpenRouter
├── http.js          # types MIME, lecture bornée des corps JSON, sendJson, écriture atomique
├── routes/          # un fichier par domaine : projects, gallery, projectVideo, client,
│                    #   ai, assistant, design, documents, aiVideo
├── *Store.js        # stockages JSON par projet (cabinet, decision, feedback, presentation,
│                    #   planches, variants, revisions)
├── privatePortal.js # portail privé (sessions, invitations, rôles)
└── geminiClient.js, aiDesignEngine.js
```

Pont Archicad : `server/routes/archicad.js` lance les outils du dossier voisin `ArchiCam-BIM-Bridge` (hors dépôt) et `js/editorArchicad.js` affiche le résultat ; voir [archicad-ifc.md](archicad-ifc.md), section 4.

Ajouter une route : écrire le traitement dans le fichier `server/routes/` du domaine, l'exporter, puis l'inscrire dans la table de `server/router.js`.

### Écrire des données sans risque

- Toute écriture passe par `atomicFile` / `writeJsonAtomic` (`server/http.js`) : fichier temporaire voisin puis renommage, jamais de fichier à moitié écrit.
- Un manifeste de médias se modifie avec `updateManifest(fichier, changement)`, **après** toute attente (IA, FFmpeg) : la lecture, la modification et l'écriture se font d'un seul tenant, sans qu'une autre requête puisse s'intercaler. Ne jamais réécrire un manifeste ou un `project.json` lu avant un `await`.
- `project.json` porte `schemaVersion` (`server/projectSchema.js`). Changer le format : incrémenter `CURRENT_SCHEMA_VERSION` et ajouter la migration correspondante ; les anciens dossiers sont mis à niveau à la lecture et réécrits au prochain enregistrement.

| Route | Rôle |
|---|---|
| `GET /api/projects` · `POST /api/save-project` | Lister et enregistrer les projets |
| `GET /api/gallery/media` · `POST /api/gallery/flags` | Galerie d'un projet (images, vidéos, vues) |
| `POST /api/save-render` · `POST /api/save-generated` · `POST /api/save-video` | Enregistrer vues 3D, rendus IA, vidéos |
| `POST /api/save-sequence-frame` · `POST /api/save-sequence-manifest` | Séquence image par image du parcours |
| `GET /api/sequence-depth-video/quote` · `POST /api/sequence-depth-video` · `GET /api/sequence-depth-video` | Relais vidéo vers vidéo guidé par la profondeur (fal.ai) |
| `GET /api/ai/status` | Clé OpenRouter configurée ou non |
| `POST /api/ai/chat` | Relais OpenRouter (texte et vision : lecture du plan) |
| `POST /api/ai/images` | Relais OpenRouter image vers image (modèles autorisés : `IMAGE_MODELS`) |
| `GET /api/ai/video-quote` · `POST /api/ai/videos` · `GET /api/ai/videos/status` | Clips vidéo IA |
| `/api/presentation/*` · `/api/cabinet/profile` | Présentation et profil du cabinet |
| `/api/client-feedback` · `/api/client-decisions` | Retours et décisions des clients (portail) |

La clé OpenRouter n'est jamais envoyée au navigateur : `serve.js` la lit dans `openrouter.key` (ignoré par Git), `OPENROUTER_API_KEY` ou `OPENROUTER_ENV_FILE`. Chaque appel facturé est précédé d'une confirmation avec le coût estimé.

## Charte

La charte graphique (couleurs, typographie, composants) est décrite dans [`DESIGN.md`](../DESIGN.md).

Feuilles de style (`css/`), dans l'ordre de chargement — l'ordre fait la cascade, ne pas le changer :

| Feuille | Pages | Rôle |
|---|---|---|
| `tokens.css`, `motion.css` | toutes | jetons (couleurs, polices, espacements), animations |
| `visite.css` | `index.html`, `accueil.html` | visite 3D, outils client, couverture, catalogue, barre de travail |
| `cockpit.css` | `index.html` | cockpit de visite et studio IA |
| `welcome.css` | `accueil.html` | accueil du dossier |
| `editor.css` | `editor.html` | éditeur, outils avancés, éditeur premium |
| `studio.css`, `portal.css`, `qa.css`, `designSystem.css` | une page chacune | entrée atelier, portail, banc d'essai, charte vivante |
| `ihm.css`, `aiAssistant.css` | la plupart | composants d'interface, assistant IA |
| `polish.css` | toutes, en dernier | finitions communes (états, focus, chiffres) |
