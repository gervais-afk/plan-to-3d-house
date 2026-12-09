# Feuille de route — suite de la restructuration

État au 1ᵉʳ décembre 2026, après les PR #13 à #19 (toutes fusionnées dans `main`) : serveur découpé (`server/`), écritures atomiques et format daté, CSS regroupé, manifeste des scripts, harnais de l'éditeur, premiers modules de `editor.js` et `aiAssistant.js`. 675 tests au vert.

Ce qui reste est surtout du **code d'interface** : plus risqué à déplacer, pour un gain plus faible. D'où l'ordre ci-dessous : d'abord ce qui protège, ensuite ce qui rapporte le plus pour le moins de risque, l'interface pure en dernier.

## La méthode (inchangée)

1. **Un filet avant de couper** : un test de comportement qui exerce la partie visée (`tests/helpers/editorHarness.cjs` pour l'éditeur), vert avant tout changement.
2. **Fabrique à dépendances chargée avant le cœur** (`EditorTour.create({ S, commit, … })`), inscrite dans `js/scriptManifest.js`, puis `node tools/sync-scripts.cjs`.
3. **Fonctions relais déclarées** dans le fichier d'origine pour les noms appelés ailleurs ; une dépendance déclarée plus bas se passe par `() => fn()`.
4. **Vérifier** : `node --test tests/*.test.cjs`, `npm run build`, puis le vrai navigateur (sans enregistrer ; supprimer `projects/*/.draft.json` et les clés `archicam_draft_*` créés par l'essai).
5. **Une PR par morceau**, fusionnée en commit de fusion classique si elles sont empilées.

## Étape 1 — Gains rapides (une séance courte)

> **Fait le 2 décembre 2026** : vérification GitHub Actions (`.github/workflows/verification.yml` : syntaxe, manifeste, tests, `verify_all.js` ; Ubuntu Node 20 et 24, Windows Node 24) ; 11 scripts ponctuels retirés de `tools/` ; `verify_all.js` réparé (il cherchait `editorPremium.css`, fusionné dans `css/editor.css`) ; message `beforeunload` expliqué : il n'apparaît qu'en quittant un éditeur modifié sans geste de l'utilisateur (navigation automatisée), c'est la protection normale. Les 22 anciennes branches (12 locales, 10 sur GitHub), toutes contenues dans `main`, ont été supprimées. Les 17 rendus `.jpg` modifiés en local étaient visuellement identiques à ceux de `main` (même image réenregistrée) : restaurés depuis `main`, les copies locales sont conservées dans `documents-locaux/comparaison-rendus/local/`. **Étape 1 terminée.**

| Action | Pourquoi | Effort |
|---|---|---|
| **Intégration continue GitHub Actions** : `npm run build`, `node tools/sync-scripts.cjs --check`, `node --test tests/*.test.cjs` sur chaque PR | Le dépôt n'a aucune CI : aujourd'hui, seuls les tests lancés à la main protègent `main` | 30 min |
| Trier les 12 anciennes branches locales (`client-validation-link`, `project-presentation-catalog`, `recherche-notebooklm`…) : fusionnées → supprimer ; non fusionnées → décider | Certaines contiennent peut-être du travail jamais livré | 30 min |
| Décider du sort des 17 rendus `.jpg` modifiés dans `projects/residence-verandas/generated/renders` (commit ou `git restore`) | Ils traînent dans `git status` depuis le début | 5 min |
| Retirer les scripts ponctuels déjà joués (`tools/update-*.cjs`, `tools/update-serve-video.cjs`) | Ils patchent du code par recherche de texte et cassent à chaque déplacement | 15 min |
| Lancer `node verify_all.js` sur `main` | Pas relancé pendant la restructuration | 5 min |
| Comprendre le message console « Blocked attempt to show a 'beforeunload' confirmation panel » au départ de la visite | Probablement un `beforeunload` posé sans modification en cours | 20 min |

## Étape 2 — `editor.js` : la logique de données d'abord

> **Fait le 2 décembre 2026 (PR #22)** : ligne 1, CHARGEMENT — normalisation extraite dans `js/editorLoad.js` (fonction pure, 10 tests sur des projets anciens ou incomplets). L'import PDF du plan (≈ 360 l., interface) reste dans `editor.js`. Bug corrigé au passage : une image de plan arrivée après l'ouverture d'un autre projet s'installait sous le mauvais plan ou faisait planter l'éditeur.
>
> **Fait le 2 décembre 2026 (PR #23)** : lignes 2 et 3 — la géométrie pure de la création et de la sélection est extraite dans `js/editorSpatial.js` (test de clic, extrémités, simplification de polygone, détection automatique de pièce fermée), avec 8 tests de comportement écrits avant l'extraction et 5 tests du module seul. Les fonctions d'ajout (`addWall`, `addOpening`, `addRect`, `addPolyRoom`) restent dans `editor.js` : de courtes écritures dans l'état, couvertes par les tests, sans gain à les déplacer.
>
> **Fait le 2 décembre 2026 (PR #24)** : ligne 4, DESSIN — `js/editorDraw.js` (≈ 600 l.). Filet : contexte 2D espion dans le harnais et `tests/editor-draw.test.cjs`, qui compare chaque instruction de dessin de 17 scénarios à des empreintes de référence (`tests/fixtures/editor-draw.json`, à régénérer avec `UPDATE_DRAW_SNAPSHOTS=1` **seulement** pour un changement de rendu voulu). Vérifié aussi au pixel près dans le navigateur. `editor.js` : 2 520 lignes.
>
> **Fait le 2 décembre 2026 (PR #25)** : ligne 5, OUTILS, ONGLETS & PANNEAU — extrait en trois fabriques chargées avant `editor.js` (`js/editorPanelProject.js`, `js/editorPanelInspect.js`, `js/editorPanelLibrary.js`), avec fonctions relais déclarées conservées dans `editor.js` (1 726 lignes). Filet de comportement écrit et vérifié avant déplacement (`tests/editor-panel.test.cjs`), empreintes `tests/fixtures/editor-draw.json` intactes.
>
> **Fait le 2 décembre 2026** : ligne 6, SOURIS & CLAVIER — interactions souris, clavier et barre d'état extraites dans `js/editorInput.js` (`EditorInput.create`), inscrit avant `editor.js` qui garde des fonctions relais déclarées (`1 379` lignes, sous l'objectif de 1 500 lignes). Filet de comportement écrit et vérifié avant déplacement (`tests/editor-input.test.cjs`), empreintes `tests/fixtures/editor-draw.json` intactes et comportement vérifié dans le navigateur. **Étape 2 terminée — prochain : étape 3, `aiAssistant.js`.**

| Ordre | Section (lignes actuelles) | Module cible | Risque | Filet à écrire d'abord |
|---|---|---|---|---|
| 1 | **CHARGEMENT** (≈ 510 l.) : `loadProject`, normalisation des niveaux, mobilier, images de plan | `js/editorLoad.js` | Faible — logique de données, c'est là qu'était la dérive des meubles | Aller-retour sur des projets anciens ou incomplets (sans niveaux, mobilier sans `y`, `dims` monde) |
| 2 | **ACTIONS DE CRÉATION** (≈ 165 l.) : murs, ouvertures, pièces, mobilier | `js/editorCreate.js` | Faible | Existant (tracé, porte, suppression) + pièce polygonale, mobilier posé |
| 3 | **SÉLECTION** (≈ 40 l.) : `hitTest` | dans `editorGeometry.js` ou `editorCreate.js` | Faible | Clic sur chaque type d'élément |
| 4 | **DESSIN** (≈ 585 l.) : rendu du plan sur le canvas | `js/editorDraw.js` (reçoit `ctx`) | Moyen — rien ne vérifie le rendu | Contexte 2D espion qui compte les appels par calque + capture navigateur avant/après |
| 5 | **OUTILS, ONGLETS & PANNEAU** (≈ 735 l.) | un module par onglet : `editorPanelInspect.js`, `editorPanelProject.js`, `editorPanelLibrary.js` | Moyen | Contenu de chaque onglet pour une sélection donnée (le harnais lit déjà `ed-props`) |
| 6 | **SOURIS & CLAVIER** (≈ 370 l.) | `js/editorInput.js` | Élevé — tout passe par là | Le harnais couvre déjà clic, glisser, touches ; ajouter déplacement d'extrémité, panoramique, molette |

Objectif réaliste : `editor.js` sous 1 500 lignes, réduit à l'état, au câblage et au démarrage.

## Étape 3 — `aiAssistant.js` : sécurité d'abord

> **Fait le 8 décembre 2026** : ligne 1, RENDU MARKDOWN — extrait dans `js/assistantMarkdown.js` (`parse` sans DOM, `render` en DOM natif). La section ne faisait plus que 60 lignes, déjà sûre par construction (aucun `innerHTML` dans l'assistant). Rendu identique à l'ancien sur 56 cas comparés avant extraction. `tests/assistant-markdown.test.cjs` couvre les injections (balises, `onerror`, liens `javascript:`) et vérifie que le module est chargé avant l'assistant sur les 4 pages et servi aux invités du portail (`server/privatePortal.js`). Les balises d'action passent par la liste blanche `AGENT_ACTIONS` et `URLSearchParams` : pas d'autre chemin du texte du modèle vers la page. **Prochain : ligne 4, voix (indépendante), ou ligne 2 après le harnais de l'assistant.**
>
> **Fait le 8 décembre 2026** : ligne 4, VOIX — lecture (voix serveur `api/ai/assistant-tts` puis repli `speechSynthesis` fr-FR) et dictée (`SpeechRecognition`) extraites dans `js/assistantVoice.js`, fabrique à dépendances (`AssistantVoice.create({ win, fetch, cleanText, getTextarea })`). Traces d'appels identiques à l'ancien code sur 9 scénarios comparés avant extraction ; `tests/assistant-voice.test.cjs` (7 tests, navigateur simulé `tests/helpers/voiceEnv.cjs`). `aiAssistant.js` : 2 885 → 2 782 lignes. **Prochain : le harnais de l'assistant (DOM minimal, `fetch` simulé), prérequis des lignes 2 et 3.**
>
> **Fait le 8 décembre 2026** : HARNAIS DE L'ASSISTANT — `tests/helpers/assistantHarness.cjs` exécute le vrai `aiAssistant.js` et ses modules (ordre du manifeste) dans `node:vm`, avec un mini DOM générique (`tests/helpers/miniDom.cjs` : arbre, classes, `data-*`, événements, sélecteurs simples) et un serveur simulé (routes déclarées par test, réponses JSON ou flux SSE comme `server/routes/assistant.js`). `tests/assistant-behaviour.test.cjs` (9 tests) : discussion en flux, historique, liste blanche des actions, portail client, erreur serveur, flux brief → avant-projet → chargement dans l'éditeur avec révision, sécurisation des documents, carte de la chaîne complète. Vérifié par mutation : retirer le verrou du portail ou changer la charge utile de sécurisation fait échouer le test attendu. Les objets créés dans le contexte vm se comparent par valeur (`plain()`). **Prochain : ligne 2, flux de conception — étendre d'abord le filet aux flux non couverts (patch naturel, conformité, éditorial, variantes A/B).**
>
> **Fait le 8 décembre 2026** : ligne 2, FLUX DE CONCEPTION — extraits dans `js/assistantFlows.js` (fabrique `AssistantFlows.create`, dépendances passées : navigateur, dossier actif, zone de saisie, affichage des messages). `aiAssistant.js` passe de 2 782 à 2 063 lignes. Filet posé avant l'extraction : `tests/assistant-flows.test.cjs` (13 tests) — patch naturel dans et hors de l'éditeur, conformité PMR / RE2020, notice éditoriale, variantes A / B, révision datée, Studio IA, Bible de Style, comparaison de dossiers, garde du portail sur chaque flux, ordre de chargement. Vérifié par mutation (garde du portail retirée, libellé de révision changé). Constaté au passage : le rendu Markdown n'interprète pas le code en ligne (les accents graves de la Bible de Style s'affichent tels quels). **Prochain : ligne 3, orchestrateur de la chaîne complète (`js/assistantPipeline.js`) — étendre d'abord le filet au déroulé des étapes.**
>
> **Fait le 8 décembre 2026** : ligne 3, CHAÎNE COMPLÈTE — extraite dans `js/assistantPipeline.js` (fabrique `AssistantPipeline.create`). `aiAssistant.js` passe de 2 063 à 1 329 lignes (2 782 au départ de l'étape 3). Filet posé avant l'extraction : `tests/assistant-pipeline.test.cjs` (10 tests) — six étapes dans l'ordre depuis un brief et sur le plan actif, livrables et alertes, jalon cartouche (validation, « continuer sans compléter »), arrêts (plan vide, refus serveur, Stopper), reprise hors éditeur, actions transmises par l'adresse. Vérifié par mutation. **Défaut corrigé au passage** : dans `aiAssistant.js`, `history` (fil de discussion) masquait `window.history` ; `history.replaceState` levait une erreur avalée, si bien qu'aucune action transmise par `?autoAction=` ne s'exécutait (présent depuis 331147f, constaté puis vérifié corrigé dans le navigateur). **Étape 3 terminée** pour les lignes 1 à 4 ; la ligne 5 (fenêtre de chat) reste dans `aiAssistant.js` par choix.
>
> **Fait le 9 décembre 2026** : toute la pile de PR **#30 → #27 → #28 → #29 → #31 → #32 → #33 → #34 → #35 → #36** a été fusionnée dans `main` (commit `4e9b997`, branches supprimées), incluant les correctifs d'affichage de l'assistant (#36 : code en ligne, titres sans astérisques, lecture vocale sans Markdown). Les étapes 1, 2 et 3 sont intégralement fusionnées sur `main` ; seule l'étape 4 reste ouverte « selon les besoins ».

| Ordre | Section | Module cible | Pourquoi |
|---|---|---|---|
| 1 | **Rendu Markdown « sûr »** (≈ 110 l., l. 1828) | `js/assistantMarkdown.js` + tests | C'est lui qui affiche le texte du modèle : un test d'injection (balises, liens `javascript:`) vaut cher |
| 2 | **Flux de conception** (≈ 630 l., l. 358–990) : plan depuis un brief, patch, conformité, éditorial, variantes, studio IA | `js/assistantFlows.js` | Bloc cohérent, appelé par le catalogue |
| 3 | **Orchestrateur de chaîne complète** (≈ 750 l., l. 991–1740) | `js/assistantPipeline.js` | Le plus gros bloc ; ses étapes sont déjà nommées (`id: '…'`) |
| 4 | **Voix** : lecture TTS et dictée (≈ 110 l.) | `js/assistantVoice.js` | Indépendant, facile |
| 5 | Fenêtre de chat (état, DOM, déplacement) | reste dans `aiAssistant.js` | Interface pure, gain faible |

Prérequis : un petit harnais pour l'assistant, sur le modèle de celui de l'éditeur (DOM minimal, `fetch` simulé), pour envoyer un message et vérifier la réponse affichée et les actions proposées.

## Étape 4 — Plus tard, selon les besoins

- **Serveur** : `server/routes/assistant.js` (≈ 850 l.) se découpe en contexte projet / réponse locale / chat ; même méthode, les tests HTTP existent déjà.
- **Base de données** : rester en fichiers JSON tant que l'atelier est mono-cabinet ; passer à SQLite si plusieurs architectes travaillent sur le même serveur.
- **Tests d'interface dans un vrai navigateur** (Playwright, en dépendance de développement uniquement — l'installation d'un cabinet reste « Node seul ») si l'étape 2 révèle trop d'angles morts.

## Points de vigilance

- Les invités du portail ne reçoivent que les fichiers listés dans `server/privatePortal.js` : tout nouveau script de la visite doit y être ajouté (`tests/script-manifest.test.cjs` le vérifie).
- Les modules de l'éditeur s'exécutent dans le bac à sable des tests via le manifeste : un module ajouté au groupe `editor` avant `js/editor.js` y est chargé automatiquement.
- Les essais dans le navigateur peuvent écrire un brouillon automatique 4 s après une modification : le supprimer après coup.
