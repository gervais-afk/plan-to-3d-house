# Estimation et avant-métré

Estimation indicative en FCFA (`js/costEstimate.js`) et lot béton armé / HA. Le panneau **Estimation FCFA** de l'éditeur, l'APS automatique et le devis PDF utilisent ce même module.

## Devis estimatif PDF (`js/devisPdf.js`)

Complément « papier » du panneau Estimation et du classeur Excel :

- **bouton** `Devis estimatif PDF` dans la fenêtre *Estimation FCFA* de l'éditeur ;
- **cockpit 3D** (`index.html`) : *Outils → Estimation & devis → Télécharger le devis estimatif · PDF*, à côté du BQE Excel ;
- **livret de réunion** (`js/meetingMode.js`) : chapitre *Estimation* et chapitre *Validation* ;
- **fiche projet / portail client** (`accueil.html`) : bouton `Devis estimatif (PDF)`, module autorisé aux invités **si le partage du budget est activé** (voir plus bas) ;
- **chaîne complète** du copilote (livrable *Devis & Métré*, produit en PDF cartouché **et** en `.xlsx`).

Document A4 relié, produit localement (jsPDF local, aucun envoi du projet) :

1. **Page de garde** — cartouche du dossier (maître d'ouvrage, localisation, agence, phase, indice, date), synthèse des surfaces, standing retenu, enveloppe travaux en fourchette (bas – haut, mi-point, ordre de grandeur au m²), total par lot ;
2. **Bordereau quantitatif estimatif** — un poste par ligne (désignation, quantité, unité, prix unitaire, montant), prix non sourcés signalés par un astérisque, total des postes ;
3. **Phasage indicatif par étapes de chantier** — ventilation des travaux (hors imprévus et taxes de permis) en 5 tranches d'avancement (implantation & fondations, élévation & structure BA, mise hors d'eau, mise hors d'air & réseaux, finitions & livraison) avec fourchette basse/haute et cumul médian ; affiché dans l'éditeur, le devis PDF, le livret de réunion et le cockpit 3D (strictement soumis à `meta.budgetShared`) ;
4. **Annexes et enveloppe globale**, puis **conditions et réserves** (TTC/HT, fourchette indicative, hors foncier et honoraires, quantités géométriques, caractère non contractuel) et bloc **Bon pour accord** (maître d'ouvrage / architecte).

Règles identiques à l'APS et au catalogue : **aucune mention légale n'est inventée**. Un champ non renseigné est masqué du cartouche et signalé en bas de page. Les montants restent une **fourchette d'avant-projet**, jamais un engagement de prix.

## Équivalent EUR (parité fixe) & Bilan promoteur (`js/promoterAnalysis.js`)

- **Parité officielle FCFA / EUR** : `CostEstimate.EUR_PARITY_XAF` (`655,957 FCFA = 1 EUR`, parité fixe CEMAC/BEAC) permet d'afficher un repère indicatif en euros dans l'éditeur et le cockpit (soumis au même verrou `meta.budgetShared` pour les clients invités).
- **Bilan promoteur & rentabilité** : dans la fenêtre *Estimation FCFA* de l'éditeur, le panneau *Bilan promoteur & rentabilité* calcule en direct le prix de revient complet sur `1` à `N` unités (travaux, foncier, études/commercialisation, frais financiers), la marge prévisionnelle VEFA, le point mort de pré-commercialisation ainsi que le rendement locatif brut/net et le délai de retour. Le bouton **Bilan promoteur PDF** génère une fiche A4 locale (`pdfSafe()`, mention « non contractuel »).

### Diffusion à l'invité : `meta.budgetShared`

L'enveloppe chiffrée reste une donnée d'agence. Le serveur ne l'envoie au client invité que si `meta.budgetShared === true` — booléen **explicite, `false` par défaut, jamais déduit** d'un rôle ni d'un montant :

- l'architecte l'active dans *Projet* de l'éditeur (`js/editor.js`) ou dans le mini-formulaire du jalon cartouche (`js/aiAssistant.js`) ; `/api/save-project` refuse toute autre valeur que `true`/`false` (`projectProblem`) ;
- le routage statique (`server/static.js`) supprime `project.estimate` du `project.json` servi à quiconque n'est pas architecte sans partage ; l'empreinte `X-Project-Model-Hash` continue de porter sur le fichier complet ;
- sans partage, l'invité ne voit ni le panneau *Estimation* du cockpit 3D (`atlas-bqe`, `atlas-bqe-xlsx`, `atlas-bqe-pdf`), ni l'export devis de la fiche projet, ni les CTA du livret de réunion : le message « L'enveloppe budgétaire n'est pas partagée sur ce dossier. » remplace les montants. `CostEstimate` reste capable de recalculer une fourchette à partir de la géométrie (l'architecte peut donc rebasculer le partage à tout moment, d'une réunion à un envoi).

```js
// Navigateur (jsPDF chargé à la demande) ou tests Node (JsPDF injecté)
await DevisPdf.exportPDF(project, estimate, { cabinet, save: false });
DevisPdf.buildModel(project, estimate, { cabinet }); // modèle testable sans PDF
```

## Règles communes avec le calculateur public

`js/calculatorBridge.js` est la seule table de correspondance entre le calculateur public et l'atelier (`moy` ↔ `moyen`, `prelaque` ↔ `prelaquee`, `peri` ↔ `peripherie`…). Dans *Estimation FCFA → Estimation d'un prospect*, collez le lien reçu : les réglages sont repris, les surfaces déclarées sont comparées au plan, et ce qui ne peut pas être repris est signalé. *Copier le lien de ce projet* fait l'inverse.

- **Toiture : comprise dans le prix au m²** (règle par défaut, des deux côtés). Son prix au m² n'est affiché qu'en repère et ne s'ajoute pas au total.
  Pour rétablir l'ancien calcul du calculateur public, où la toiture s'ajoutait au total et à la TVA, mettez `roofMode: "ajoutee"` dans son `config.js` (`"incluse"` par défaut), puis redéployez. L'atelier n'a pas ce réglage : dans ce mode, les deux totaux ne concordent plus dès qu'une toiture est choisie.
- **TVA 19,25 %** : sur travaux (toiture comprise), imprévus, études et extérieurs ; jamais sur le terrain ni la taxe de permis. Dans l'atelier, seulement pour une référence publiée hors taxes.
- **Permis à Yaoundé** : 1 % des travaux **hors taxes**.
- **Écart connu** : les valeurs centrales sont identiques, pas les fourchettes. Le public applique −10 % / +15 % au total ; l'atelier additionne la fourchette publiée de chaque poste.

`tests/public-calculator-parity.test.cjs` compare les deux moteurs. Après toute modification de `moteur.js`, recopiez-le dans `tests/fixtures/public-calculator/`.

## Outils de décision (`js/estimateDecisionSupport.js`)

- **Éco / Standard / Premium** (`compareTiers`) : un standing publié par gamme, écart au Standard en montant et en %. Une gamme absente de la référence est indiquée comme telle.
- **Trésorerie de chantier** (`cashflow`) : courbe en S des cinq tranches, permis au démarrage, imprévus répartis ; le dernier point est égal à l'enveloppe. **La durée et l'enchaînement des tranches sont des hypothèses**, à caler sur le planning de l'entreprise.
- **Indice de confiance** (`confidence`) : part du montant du bordereau par origine du prix (mercuriale du cabinet, référence publiée, saisie, hypothèse). Il mesure la traçabilité, pas l'exactitude.
- **Sensibilité à ±10 %** (`PromoterAnalysis.sensitivity`) : béton, acier, foncier, prix de vente, occupation ; un seul facteur varie à la fois.

## Feuille des demandes (Google Sheets)

`docs/apps-script/celluleSure.js` contient la fonction à coller dans le projet Apps Script pour qu'une saisie de visiteur ne devienne jamais une formule. Colonnes P (lien WhatsApp) et Q (statut de relance) exclues ; protections anti-spam existantes inchangées.

## Avant-métré Béton armé & HA

`CostEstimate.estimate(project, { structure: { … } })` ajoute les postes BA/HA
au bordereau et à `bordereauCSV()`, sans modifier le budget global au m².
Les anciens postes, identifiants et champs restent disponibles.
Exemple de paramètres :

```js
const result = CostEstimate.estimate(project, {
  structure: {
    enabled: true,
    foundationLevel: 0,
    concretePrice: 75000,
    ha12Price: 7800,
    ha10Price: 5400,
    stirrupDiameter: 6, // 6 ou 8
    stirrupPrice: 3500
  }
});
console.log(result.structure.volumes, result.structure.steel);
console.log(result.structure.warnings);
```

- Semelles : 0,60 × 0,25 m sous les murs extérieurs au niveau de fondation
  uniquement (`type: 'ext'`, ou épaisseur ≥ 20 cm en l'absence de type).
- Poteaux : 20 × 20 cm, hauteur du niveau (`config.levelHeights`, sinon `config.wallHeight`, 2,8 m par défaut), aux
  jonctions non colinéaires de chaque niveau, T/X compris. Pas de poteau ajouté
  sur une simple subdivision droite ni de raidisseur intermédiaire automatique.
- Chaînages : deux lignes de 20 × 20 cm sur tous les murs, à chaque niveau.
  Volumes bruts sur axes, sans déduction des jonctions béton ; perte de 5 %.
- Longitudinaux : 4 HA12/poteau, 4 HA10/chaînage. Provision de 40 cm par fil
  et raccords supplémentaires au-delà de 12 m ; ce n'est pas un calcul d'ancrage.
- Cadres : HA6 (ou HA8), tous les 20 cm, enrobage 2,5 cm, périmètre à l'axe
  de l'acier et deux crochets provisionnels de 6 cm. Quantités par ligne
  continue ; intersections de cadres non déduites.
- Acier théorique : longueur × diamètre²/162 kg/m. Achats :
  `ceil(longueur × 1,10 / 12)` par diamètre. Il s'agit d'une provision mutualisée,
  pas d'un plan de coupe optimisé. `massKg` exclut les chutes ; `bars` les inclut.

Les prix sont des repères utilisateur, non des tarifs fournisseurs vérifiés.
Le dosage de 350 kg/m³ ne garantit pas une classe de résistance. Les sections,
recouvrements, crochets et enrobages doivent être validés par un ingénieur avec
l'étude de sol et les charges du bâtiment. **Armatures des semelles, dalles et
linteaux, coffrage et main-d'œuvre non compris** : ce lot est partiel. La dalle
de couverture reste dans son poste existant. Ne pas additionner le bordereau
au budget au m². Les avertissements sont disponibles dans `result.structure`
et exportés dans le CSV lorsque le lot est activé.

Fonctions pures exposées en navigateur et Node : `structureSettings()`,
`structuralGeometry()`, `reinforcedConcrete()`, `steelKgPerMeter()`.
