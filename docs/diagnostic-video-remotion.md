# Diagnostic — Vidéo Motion Design ArchiCam Studio (Remotion × plan-to-3d-house)

**Périmètre inspecté** :
- `gervais-afk/plan-to-3d-house` branche `refactor/editeur-souris` @ `5d7fa63` (export intégral, ~100 modules `js/`, `editor.html`, `index.html`, `serve.js`, `projects/residence-verandas/`).
- `gervais-afk/remotion-studio` `main` @ `98142ff` (workspace npm, `projects/archicam-studio/` : 6 scènes, `shared/`, 7 scripts, ledgers).

**Rappel des garde-fous** : charte Calm Architectural Luxury (`#F5F2EB` / `#14221C` / `#C89B3C`, or = unique accent, aucun emoji dans l'UI) · aucune métrique inventée (`CostEstimate.estimate()` + `manifest.json` réels) · caches API préservés (`veo_ledger.json`, `requests.json`).

---

## 0. Synthèse

| Axe | Constat central | Verdict |
|---|---|---|
| 1. Captures vidéo Playwright | `capture_app.py` ne fait que des stills ; l'app cible a déjà tout ce qu'il faut (outils pilotables, animations C/X natives) | **Faisable, gros gain authenticité** |
| 2. Forced alignment | `buildProportionalWords()` répartit les mots au prorata des caractères — aucun alignement réel | **Gap confirmé ; composant déjà prêt côté consommateur** |
| 3. Extrusion 3D R3F | `project.json` = géométrie propre et complète ; aucune dépendance `three` installée | **Faisable sans CSG (découpage paramétrique des murs)** |
| 4. Déclinaisons | `Root.tsx` : une seule composition ; aucun hero loop ni 9:16 | **Refactor léger, gain distribution majeur** |
| 5. Transitions | `@remotion/transitions` déclaré mais **jamais importé** ; 3 incohérences de fidélité au principe « ne jamais inventer » | **À faire avant d'ajouter de nouvelles scènes** |

**Durée réelle** : `narration.json` dit `2032 / 30 = 67,73 s` (le brief mentionne 67,80 s — à reconcilier, l'écart vient probablement d'un ancien total).

---

## 1. Captures vidéo temps réel Playwright (scènes 2 et 6)

### Constat
- `scripts/capture_app.py` : uniquement `page.screenshot()` → PNG. Aucune trace de `record_video_dir`, ni de remux. Les scènes 2 et 6 consomment donc des images figées (`editor_2d3d_rdc.png` / `editor_2d3d_etage1.png`, `viewer_tools_open.png`) + un curseur synthétique (`AnimatedCursor`, trajectoire linéaire 1160,480 → 212,64 dans Scene 2).
- Le pilote cible déjà les bons sélecteurs : `[data-view-mode="split"]`, `[data-level="1"]`, `#menu-exports summary`, `#btn-estimate`, `#viewer-command-toggle`. Les fondations du scénario vidéo existent donc déjà.
- Portabilité : chemins Windows codés en dur (`c:\Users\HP\Desktop\...`, `.env.local`), canaux chromium-1243/Edge/Chrome. À paramétrer (`--base-url`, `--repo`).
- L'app cible est *prête pour la vidéo*, mieux que pour les stills :
  - **Tracé de mur exact** : `editorInput.js` gère `mousedown/mousemove/mouseup`, snap au pas 0,1 m, et surtout la **saisie clavier de longueur** (`S.typedLength` + `Entrée` → mur de longueur exacte, toast « Mur de X m tracé ») et `dblclick` pour clore un mur. Un tracé réaliste et précis est scriptable au pixel.
  - **Coupe / éclaté animés côté visiteur** : `app.js:2508-2509` (`KeyC` → `toggleSectionCut()`, `KeyX` → `toggleExploded()`) ; `scene.js` implémente la coupe par `THREE.Plane` + `clippingPlanes` et un éclaté **lissé** (`exploded += (target − exploded) × 0.08`, plans montés de `+1,5 m`) — donc une vraie séquence animée de ~2–3 s, capturable telle quelle.
  - **Vue 2D/2D+3D/3D + niveaux** : `editor.html` `[data-view-mode=...]` et `[data-level=...]`, rendu `EditorLive3d` synchronisé 60 fps.
  - **Modale Estimation FCFA** : `#btn-estimate` → panneau alimenté par `CostEstimate.estimate()` (fourchette 79,3 – 101,2 M FCFA, 2 979 parpaings) — la vraie donnée, pas une maquette.
- Entrée serveur : `serve.js` écoute `PORT`/`HOST` (défaut 8000/127.0.0.1) ; route racine = `studio.html` sauf `?project=…` → `index.html`. Playwright visera `http://localhost:<PORT>/?project=residence-verandas`.

### Recommandations
1. **Nouveau script `scripts/capture_app_video.py`** (ne pas modifier l'existant, qui sert les stills QA) :
   - `browser.new_context(viewport=1920×1080, record_video_dir=…, record_video_size=1600×900)` ; pilotage par séquences, attentes sur état et non sur timeout : `page.wait_for_selector('[data-view-mode="split"][aria-pressed="true"]')`, disparition du toast, etc.
   - Séquences à produire (une webm par prise) :
     - **A. Tracé de mur** (éditeur, `?project=` vierge ou brouillon) : `data-tool="wall-ext"`, clics interpolés (`mouse.move` en ~20 pas pour un geste lisible), longueur validée au clavier, `dblclick` de clôture.
     - **B. Bascule 2D → 2D+3D → 3D + niveau Étage** : clics `[data-view-mode]` / `[data-level="1"]`, pause de stabilisation.
     - **C. Rotation orbitale 3D** : drag lent sur le canvas (OrbitControls), 2 s par direction.
     - **D. Coupe `C` puis éclaté `X`** : `page.keyboard.press("c")` / `press("x")`, capture ~3 s (le lerp 0,08 fait l'animation).
     - **E. Modale Estimation FCFA** : `#menu-exports summary` → `#btn-estimate`, capture du remplissage réel.
   - **Remux obligatoire** : Playwright enregistre en webm variable → `ffmpeg -i take.webm -c:v libx264 -crf 18 -pix_fmt yuv420p -an out.mp4` (sans piste audio : la musique/voix vivent dans Remotion). Cibler 30 fps constants.
2. **Intégration Remotion** : remplacer dans `Scene2EditeurRPlus1.tsx` le cross-fade PNG (frames 95–112) par `<OffthreadVideo staticFile("verandas/videos/editor_wall_drawing.mp4")>` habillé de `AppWindowFrame` ; découpe temporelle via `startFrom` / `durationInFrames`. Idem Scene 6 avec la séquence E. Retirer le `AnimatedCursor` synthétique là où la vraie souris est filmée (garder le pointeur système : c'est un geste authentique).
3. **Exécution sur poste local** (Windows) : les binaires vidéo (`public/**/*.mp4`, `.wav`) sont gitignored et absents du clone ; le sandbox n'a ni Chromium ni ffmpeg. Le script doit donc tourner sur votre machine, puis être poussé avec les mp4 en local (jamais commis). Les caches Veo/TTS restent intacts : ces captures ne consomment **aucune** API payante.

**Effort** : moyen (1 script ~250 lignes + remux). **Impact** : fort — les deux scènes « produit » cessent d'être des dioramas statiques.

---

## 2. Forced alignment mot-à-mot (WordLevelSubtitles)

### Constat
- `ArchiCamPresentation.tsx` : `buildProportionalWords(text, voiceDurationFrames, voiceOffsetFrames)` répartit chaque mot au prorata de sa longueur en caractères. C'est une *estimation typographique*, pas un alignement : les pauses respiratoires de la voix `Charon` ne sont pas modélisées → dérive perceptible en milieu de phrase (surtout S3, 405 frames).
- `narration.json` ne transporte que `text` + `voiceDurationFrames` par scène — aucune donnée temporelle par mot.
- **Le consommateur est déjà prêt** : `WordLevelSubtitles.tsx` accepte des tokens `{ startMs, endMs }` (convertis en frames) ; seul le producteur de données est à remplacer. Aucune modification du composant n'est requise.
- Les `.wav` (gitignored) existent sur votre poste ; `requests.json` (ledger SHA256) évite toute re-facturation TTS lors d'une régénération.

### Recommandations
1. **Montreal Forced Aligner (MFA)** — recommandé : hors-ligne, déterministe, alignement au *phonème* (regroupable en mots), standard de l'industrie.
   - Pipeline : `python align_narration.py` → pour chaque scène : `wav` + transcription (`scene.text` déjà dans `narration.json`) → `TextGrid` → conversion en `src/generated/narration_aligned.json` :
     ```json
     { "scenes": [{ "id": "s2_editeur",
         "words": [{ "w": "Importez", "startMs": 0, "endMs": 412 }, …] }] }
     ```
   - Horodatages relatifs au début du wav ; ajouter en consommation `voiceOffsetFrames × (1000/30)` pour retomber dans le référentiel absolu.
2. Alternative : **whisperX** (faster-whisper + alignement wav2vec2) — timestamps natifs par mot, mais dépendance GPU/PY plus lourde et transcriptions à re-vérifier (MFA utilise *votre* texte exact — critère « ne jamais inventer »).
3. **Intégration sans régression** : dans `ArchiCamPresentation.tsx`, si `narration_aligned.json` existe → tokens alignés, sinon fallback `buildProportionalWords()`. Ajouter le fichier aux sorties `generated/` (jamais codé en dur).
4. **QA** : étendre `render_qa_stills.mjs` avec des frames choisies pour vérifier qu'un mot donné (repéré dans le JSON aligné) est bien le mot surligné à l'écran.

**Effort** : moyen. **Impact** : fort sur la perception de finition (le sous-titre « colle » à la voix) ; gratuit ensuite pour toutes les déclinaisons (axe 4).

---

## 3. Extrusion 3D directe dans Remotion (Three.js / React Three Fiber)

### Constat
- `package.json` d'`archicam-studio-video` : **aucune** dépendance `three` ni `@remotion/three` (à ajouter : `three`, `@react-three/fiber`, `@remotion/three@4.0.529`). Le workspace npm partagé rend l'ajout indolore pour `portfolio-video-cv` (dépendances locales au sous-projet).
- `projects/residence-verandas/project.json` est **directement consommable** — c'est le point clé :
  - `walls[22]` : `from/to` (mètres, centrés origine), `thick`, `level` (0/1 → élévations 0/3 m), et surtout `openings[]` **paramétrées par abscisse le long du mur** (`at`, `w`, `h`, `sill`) ;
  - `config.wallHeight: 2.85`, `floorHeight: 3` ; `levels[]` avec élévations ;
  - `rooms[19]` : `bounds` + `floorType` (parquet, carrelage…) → sols ;
  - `canopies[2]` : toiture de véranda en **vertices + faces indexées** (prête pour une `BufferGeometry`) ; `columns[8]` ; `stairwells[1]` ; `furniture[35]`.
- Le format des ouvertures (`at/w/h/sill`) permet de **construire chaque mur en 3–5 boxes** (sous-allège, linteau, trumeaux latéraux) **sans CSG** — exactement la voie la plus robuste pour R3F. `js/editorLive3d.js` (ligne ~638 : « Murs avec vraies découpes ») peut servir de référence d'implémentation, mais sans réutiliser son code (couplé au DOM de l'app).
- **Course solaire 8 h → 19 h** : inexistante en tant que telle dans l'app (`scene.js` fixe un golden hour statique : azimut 244°, altitude 45° ; `config.openingHour: 16` sert à l'audit bioclimatique). Scene 3 simule le soleil par un cross-fade `vue-aerienne.jpg` → `soir-aerien.jpg` avec l'étiquette « 9h→19h » — c'est aujourd'hui la séquence la moins honnête du film vis-à-vis du principe « ne jamais inventer ».
- Dans Remotion, tout est pilotable par `useCurrentFrame()` + `interpolate()` : position du `DirectionalLight` sur un arc est→ouest, ombrages `PCFSoftShadowMap`, caméra orbitale frame par frame (OrbitControls **désactivé** au rendu — la caméra est une fonction du temps).

### Recommandations
1. **Brique `src/three/HouseModel.tsx`** (ou `shared/VerandasModel.tsx` si réutilisation) :
   - lecture de `project.json` via `staticFile`-adjacent (copie ou import JSON typé) ;
   - murs = boxes segmentées autour des ouvertures, vitrages = plans légèrement en retrait (`color` vert forêt translucide), arêtes via `EdgesGeometry` en trait fin `#14221C` — cohérent avec l'identité « BlueprintReveal 3D » **et** avec la charte (pas de photoréalisme : Veo s'en charge déjà en Scene 3) ;
   - véranda `canopies` → `BufferGeometry` depuis `vertices/faces` ; toit `#456754` (couleur du JSON) adouci vers la charte.
2. **Caméra & soleil = fonctions du frame** : une timeline unique (azimut/altitude interpolés 8 h → 19 h, élévation des murs à la `elevationProgress` comme le fait l'app) ; `delayRender/continueRender` inutile (tout est procédural, aucun asset async — idéal Remotion).
3. **Cible prioritaire** : remplacer le faux soleil de Scene 3 par cette maquette animée (coupe du cross-fade des 2 JPG) ; secondaire : planche « extrusion » en Scene 2 (pont vers l'éditeur réel filmé).
4. **Perf/rendu** : WebGL headless fonctionne sous Chromium headless (Remotion) ; sur votre poste Windows avec GPU, aucun souci. Prévoir `--gl` adapté si un jour rendu CI sans GPU.
5. Ne pas viser le mobilier 3D en v1 (35 items) — murs, ouvertures, sols, toiture, colonnes suffisent à la séquence.

**Effort** : élevé (le plus gros des 5 axes). **Impact** : fort en crédibilité produit (la maquette du film *est* le `project.json` réel) + supprime la seule séquence « simulée ».

---

## 4. Déclinaisons exportables (hero loop 12–15 s, 9:16)

### Constat
- `Root.tsx` : composition unique `ArchiCamPresentation` (2032 f, 30 fps, 1920×1080, durées lues depuis `narration.json`). Aucune variante, aucun `calculateMetadata`, un seul script `build`.
- Les scènes sont déjà des composants découplés (`Scene1…Scene6`) — le monolithe est seulement dans l'orchestration : la recomposition en compositions nouvelles est peu coûteuse.
- La maison de l'app a une page d'accueil (`accueil.html`, `deploy/`) prête à recevoir une boucle hero.

### Recommandations
1. **`ArchiCamHeroLoop`** (360–450 f, 12–15 s) :
   - sans voix, sans sous-titres : `BackgroundMusicWithDucking` en mode musique seule (pas de `speechSegments`) ou silence ;
   - matériau : accroche S1 (BlueprintReveal + titres) → climax maquette (R3F de l'axe 3 ou planche `verandas/renders/facade.jpg` — existante, non référencée à ce jour) → outro portail (S6, frames 168–192) ;
   - **boucle parfaite** : crossfade final ramenant au frame 0 (le premier et le dernier frame quasi identiques) ; export `--crf=23 -an` → cible 2–4 Mo ;
   - intégration accueil : `<video autoplay loop muted playsinline poster="hero-poster.png">` (poster via `remotion still`).
2. **`ArchiCamVertical916`** (1080×1920) : **ne pas recadrer** le 16:9 (letterboxing dégradant) mais re-stager verticalement : sous-titres remontés, `AppWindowFrame` vertical, plan en empilement. Contenu recommandé : le hero loop + 3 beats clés (devis FCFA, plan côté, verdict) → 20–30 s. La déclinaison intégrale 67 s en 9:16 est déconseillée en v1 (re-staging total de 6 scènes).
3. **Mécanique** : `Root.tsx` expose les 3 compositions avec `calculateMetadata` (durées/narration lues dynamiquement) ; scripts npm `build`, `build:hero`, `build:916`, `still:hero`. Les `staticFile()` partagés rendent tout mutualisé.
4. Le sous-titrage 9:16 bénéficie gratuitement de l'alignement (axe 2) : tokens `startMs/endMs` indépendants du fps.

**Effort** : faible→moyen. **Impact** : très fort (diffusion : page d'accueil + réseaux).

---

## 5. Transitions & mise en scène (`TransitionSeries` + revue critique)

### Constat
- `@remotion/transitions` 4.0.529 est **déclaré et jamais importé** (comme `@remotion/google-fonts`, `@remotion/motion-blur`, `@remotion/shapes` — 4 dépendances mortes). Frontières de scènes = `<Sequence>` secs ; le whoosh `SfxCue` tombe exactement sur le cut (f305/620/1025/1370/1700), ce qui accentue la dureté.
- Revue critique, scène par scène :
  - **S1 (0–305)** : solide. Typo système uniquement (`theme.ts` : pas de Google Fonts alors que le paquet est installé). Le verrou « standing » du titre serait renforcé par une fonte éditoriale (ex. serif premium) — cohérence charte à valider.
  - **S2 (305–620)** : cross-fade de 2 PNG (f95–112) + curseur synthétique linéaire + ZoomFocusStage corrects mais figés → axe 1. La PiP F3 fonctionne.
  - **S3 (620–1025)** : la plus longue (405 f) et la plus riche (2 clips Veo + visite cinématique `startFrom={115}`). **Point faible : le faux soleil** (2 JPG cross-fadés, étiquette « 9h→19h ») → axe 3. Vérifier le colorimétrique Veo vs charte (léger wash papier pour unifier).
  - **S4 (1025–1370)** : scores de fidélité `0,855 / 0,753 / 0,756` sourcés de `VERANDAS_METRICS`, mais **`0,637` « Suite parentale R+1 » est codé en dur dans la scène et absent de toute source vérifiable** — seule métrique du film sans provenance. À retirer ou à sourcer.
  - **S5 (1370–1700)** : planche FCFA construite sur `VERANDAS_METRICS` **+ prix unitaires codés en dur dans la scène** (`425/365 FCFA/u`, `11 000/28 000 FCFA/m²`) alors que `js/costEstimate.js` exporte `module.exports = CostEstimate` (CommonJS, consommable en Node pur) avec `estimate()`, `bordereauCSV()`, `sanityChecks()` et des prix **datés et sourcés**.
  - **S6 (1700–2032)** : PNG statique + carte de validation fictive + glyphes `✓`/`→` ; l'outro (f168–192) est un logo texte — alors que `public/brand/archicam-icon.svg` existe et n'est référencé nulle part.
  - Global : `voiceOffsetFrames=20` uniforme ; fins de scènes calées sur des durées fixes, pas sur la parole réelle (l'axe 2 l'améliorera).

### Recommandations
1. **Refactor `TransitionSeries` sans toucher à l'audio** : narration, musique, sous-titres et SFX restent dans des `<Sequence>` absolus *hors* du `TransitionSeries` (l'audio est déjà rendu, on ne peut pas le ré-étaler). Les *visuels* seuls entrent dans le `TransitionSeries`, avec des transitions qui **consomment la queue de chaque scène** (~20 f) : chaque présentation garde sa durée absolue, le total reste 2032 f, aucun recalage audio. Transitions : `Fade` doux et surtout `Wipe` directionnel « décalque papier » (très charte), via `linearTiming({ durationInFrames: 20 })`.
2. **SFX** : décaler le whoosh du début de scène vers le **milieu de la transition** (le son justifie le mouvement, plus le cut) ; varier les whoosh (2 today identiques consécutifs).
3. **Fiabilisation métriques (prioritaire — principe fondamental)** :
   - nouveau script `scripts/export_estimate.mjs` : `require('…/plan-to-3d-house/js/costEstimate.js')` → `CostEstimate.estimate(projectJson, {…})` → `src/generated/estimate.json` (total, lots, materials avec `source`, `habitableNet`) ; Scene 5 se construit depuis ce JSON — plus aucun prix en dur ;
   - `VERANDAS_METRICS` migré vers un `generated/metrics.json` dérivé de `projects/residence-verandas/generated/manifest.json` + `estimate.json` ;
   - trancher le `0,637` non sourcé de S4 (retirer par défaut).
4. **Identité** : activer `@remotion/google-fonts` (déjà installé) avec une paire éditoriale/technique validée charte ; référencer `brand/archicam-icon.svg` dans l'outro de S6 ; remplacer `✓`/`→` par les glyphes exacts de l'UI réelle (capturés via l'axe 1).
5. **Purger ou activer** `@remotion/motion-blur` et `@remotion/shapes` (motion-blur utile sur les transitions de caméra de S3 ; shapes utile pour le Wipe si non couvert par transitions).

**Effort** : moyen. **Impact** : structurel — à faire **avant** les axes 1 et 3 (les nouveaux assets vidéo/3D atterrissent dans une orchestration déjà propre).

---

## 6. Feuille de route priorisée

| Lot | Contenu | Effort | Gain |
|---|---|---|---|
| **L1 — Fiabilité** | `export_estimate.mjs` → `estimate.json` ; `metrics.json` depuis `manifest.json` ; retirer le `0,637` non sourcé ; fontes Google ; `archicam-icon.svg` en outro | Faible | Fort (conformité au principe « ne jamais inventer ») |
| **L2 — Structure** | `TransitionSeries` visuels-only (transitions en queue de scène), whoosh au milieu de transition, purge des deps mortes | Moyen | Fort |
| **L3 — Voix** | MFA → `narration_aligned.json` + fallback + QA frames | Moyen | Fort |
| **L4 — Diffusion** | `ArchiCamHeroLoop` (12–15 s, boucle parfaite, `-an`) + intégration `accueil.html` ; 9:16 re-stagé | Faible→moyen | Très fort |
| **L5 — Vérité visuelle** | `capture_app_video.py` (5 séquences A–E) + remux mp4 → remplace PNG S2/S6 | Moyen | Fort |
| **L6 — 3D native** | `HouseModel.tsx` R3F depuis `project.json` + course solaire 8 h→19 h → remplace le faux soleil de S3 | Élevé | Fort |

Ordre recommandé : L1 → L2 → L3 → L4 → L5 → L6 (L4 et L5 intervertibles selon la priorité « site web » vs « authenticité produit »). Aucun lot ne régénère Veo/TTS : les caches `veo_ledger.json` et `requests.json` restent intacts ; seuls les WAV (locaux) et mp4 capturés transitent hors git.

---

*Diagnostic établi sur lecture exhaustive des deux dépôts (aucune exécution de rendu : binaires gitignored absents du clone). Chaque affirmation renvoie aux fichiers et fonctions cités.*

---

## Addendum (02/12/2026, après implémentation L1–L5)

**Bug app confirmé sur `main`** : la modale « Estimation FCFA » de l'éditeur ne s'ouvre plus — `js/promoterAnalysis.js` → `resolveCostEstimate()` cherche `window.CostEstimate`, mais `js/costEstimate.js` chargé en script classique n'expose qu'une liaison lexicale globale (pas de propriété `window`). `renderPromoter()` fait donc échouer `render()` avant `dialog.showModal()`. Correctif proposé (une ligne, fin de `js/costEstimate.js`) :

```js
if (typeof window !== 'undefined') window.CostEstimate = CostEstimate;
```

Les lots L1–L5 sont implémentés dans `remotion-studio` (métriques sourcées, `TransitionSeries`, scène S0 « La table du cabinet », hero loop + 9:16, alignement mot-à-mot, captures vidéo temps réel Playwright avec intégration scènes 2/6).
