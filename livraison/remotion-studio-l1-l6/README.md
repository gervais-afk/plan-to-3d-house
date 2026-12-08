# Livraison — Pipeline vidéo ArchiCam Studio (lots L1 → L6)

**Date :** 02/12/2026 · **Cible :** dépôt `gervais-afk/remotion-studio` (branche `archicam/video-motion-design`, 7 commits sur `main` @ `98142ff`)

Le token GitHub de la session Arena n'a pas de droit d'écriture sur `remotion-studio`
(« Resource not accessible by integration ») : la branche n'a pas pu être poussée
directement. Elle est livrée ici **intégralement**, en deux formats équivalents :

- `0001-…patch` → `0007-…patch` : série de patchs `git format-patch` (lisible, un fichier par lot) ;
- `archicam-video-motion-design.bundle` : bundle git (binaire, un seul fichier).

## Appliquer sur votre clone local de remotion-studio

### Option A — bundle (recommandé : branche prête à pousser)

```bash
cd /chemin/vers/remotion-studio
git fetch ../plan-to-3d-house/livraison/remotion-studio-l1-l6/archicam-video-motion-design.bundle \
    archicam/video-motion-design:archicam/video-motion-design
git push -u origin archicam/video-motion-design
```

### Option B — série de patchs

```bash
cd /chemin/vers/remotion-studio
git checkout -b archicam/video-motion-design
git am ../plan-to-3d-house/livraison/remotion-studio-l1-l6/*.patch
git push -u origin archicam/video-motion-design
```

Puis ouvrir la PR `archicam/video-motion-design` → `main` (corps ci-dessous), ou
demander à l'agent Arena de la créer une fois le token autorisé sur `remotion-studio`.

## Contenu des 7 commits

| # | Lot | Contenu |
|---|---|---|
| 0001 | **L1** | Source unique de vérité : `sync_project_metrics.mjs` → `metrics.json` (CostEstimate.estimate + manifest.json, 15 audits de fidélité) ; scènes 4/5 alimentées, `VERANDAS_METRICS` retiré |
| 0002 | **L2** | `TransitionSeries` en queue de scène — piste audio en montage absolu, 2032 f strictement conservés, zéro désynchronisation |
| 0003 | **S0** | « La table du cabinet » : arc problème → résolution (plan raturé, métré #REF!, relances, bascule dorée) + cache TTS par contenu (anti re-facturation) |
| 0004 | **L4** | `ArchiCamHeroLoop` 14 s muet (boucle parfaite : f0 = f419, 0 pixel de diff) + `ArchiCamVertical` 1080×1920 re-stagée |
| 0005 | **L3** | `align_narration.py` : alignement mot-à-mot hybride (respirations RMS réelles, self-test 3/3, snap 2–8 ms) + consommation Remotion avec repli |
| 0006 | **L5** | `capture_app_video.py` : 4 captures vidéo temps réel Playwright (mur, 2D+3D, coupe C/éclaté X, modale FCFA) + intégration scènes 2/6 + promesse « Tous vos projets · Un seul atelier » |
| 0007 | **L6** | Maquette R3F depuis `project.json` + course solaire **réelle** (table NOAA de `js/solarStudy.js`) + `ArchiCamPlanQuatreVies` (15 s, fil rouge) |

## Après application : génération locale des binaires (gitignés)

```bash
cd projects/archicam-studio
python scripts/generate_narration_gemini.py   # 1 appel TTS (S0), 6 en cache
python scripts/align_narration.py             # narration_aligned.json
python scripts/prepare_veo_keyframes.py && python scripts/generate_veo_clips.py  # si besoin (cachés par veo_ledger.json)
# app lancée (node serve.js, dépôt plan-to-3d-house) :
python scripts/capture_app_video.py           # mp4 temps réel + captures.json
npm run sync-metrics && npm run sync-house    # métriques + maquette (déjà committés, vérif --check)
npm run build && npm run build:hero && npm run build:vertical
```

## Note — bug remonté sur `plan-to-3d-house` (main)

La modale « Estimation FCFA » de l'éditeur ne s'ouvre pas : `js/promoterAnalysis.js`
cherch `window.CostEstimate` que `js/costEstimate.js` n'expose pas (liaison lexicale).
Correctif proposé (fin de `js/costEstimate.js`) :

```js
if (typeof window !== 'undefined') window.CostEstimate = CostEstimate;
```

Voir `docs/diagnostic-video-remotion.md` (branche `arena/e8e63f30-plan-to-3d-house`).

---

## Corps de PR prêt à coller (remotion-studio)

**Titre :** `feat: pipeline vidéo ArchiCam — L1→L6 (métriques sourcées, transitions, S0, déclinaisons, alignement, captures temps réel, 3D R3F)`

```markdown
## Résumé

7 commits implémentant la feuille de route issue du diagnostic vidéo : la vitrine
ArchiCam Studio passe d'un montage statique à un pipeline sourcé, reproductible et
multi-format — sans aucun appel Veo/TTS effectué (caches préservés).

## Vérification

- `tsc --noEmit` : 0 erreur sur les 7 commits
- `remotion compositions` : 4 compositions (2032 f / 420 f / 720 f / 450 f)
- QA pixel par pixel sur ~50 stills (seam de boucle = 0 diff, transitions en fondu
  contrôlé, vidéos temps réel consommées avec repli PNG, déterminisme solaire 0,0 %)
- Zéro appel API, zéro secret, dépôt plan-to-3d-house en lecture seule

## Détails par lot

Voir `livraison/remotion-studio-l1-l6/README.md` du dépôt plan-to-3d-house
(branche arena/e8e63f30-plan-to-3d-house) — table complète, commandes de
régénération locale des binaires gitignés, et bug app remonté
(window.CostEstimate) avec correctif d'une ligne.
```
