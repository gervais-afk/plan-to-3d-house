# Estimation et avant-métré

Estimation indicative en FCFA (`js/costEstimate.js`) et lot béton armé / HA. Le panneau **Estimation FCFA** de l'éditeur, l'APS automatique et le devis PDF utilisent ce même module.

## Devis client et métré entreprises (`js/devisPdf.js`)

Deux PDF distincts, téléchargés par deux boutons :

| | Devis client | Métré entreprises |
|---|---|---|
| Fonction | `DevisPdf.exportPDF` | `DevisPdf.exportMetrePDF` |
| Fichier | `<slug>-devis-estimatif.pdf` | `<slug>-metre-entreprises.pdf` |
| Contenu | Enveloppe, grands postes, phasage, conditions, accord | Quantités par lot avec leur règle, cases vides pour les prix, ouvrages non quantifiés, réserves, remise de l'offre |
| Ne contient jamais | Détail du bordereau, prix « à compléter » | Enveloppe, prix repères du cabinet, écart : l'entreprise qui chiffre ne voit pas le budget du client |
| Client invité | Oui si `meta.budgetShared` | Jamais |

### Devis client

Complément « papier » du panneau Estimation et du classeur Excel :

- **boutons** `Devis client PDF` et `Métré entreprises PDF` dans la fenêtre *Estimation FCFA* de l'éditeur ;
- **cockpit 3D** (`index.html`) : *Outils → Estimation & devis*, un bouton par document, à côté du BQE Excel ;
- **livret de réunion** (`js/meetingMode.js`) : devis aux chapitres *Estimation* et *Validation*, métré au chapitre *Validation* (cabinet seulement) ;
- **fiche projet / portail client** (`accueil.html`) : boutons `Devis client (PDF)`, proposé à l'invité **si le partage du budget est activé** (voir plus bas), et `Métré entreprises (PDF)`, cabinet seulement ;
- **chaîne complète** du copilote (livrable *Devis & Métré*, produit en devis PDF, métré PDF **et** `.xlsx`).

Document A4 relié, produit localement (jsPDF local, aucun envoi du projet) :

1. **Couverture** commune aux livrables, puis **synthèse financière** — enveloppe travaux en fourchette, surfaces, lots, sous-totaux, annexes et enveloppe globale, rappel que le second œuvre (étapes 4 et 5 du phasage) y est déjà compris, montants **hors taxes**, puis TVA de 19,25 % et totaux TTC (hors taxe de permis et terrain). Quand le référentiel ne dit pas si ses prix sont HT ou TTC, c'est une convention du cabinet et le devis l'écrit ; si la TVA est déjà incluse, elle n'est pas ajoutée ;
2. **Phasage indicatif par étapes de chantier** — ventilation des travaux (hors imprévus et taxes de permis) en 5 tranches d'avancement (implantation & fondations, élévation & structure BA, mise hors d'eau, mise hors d'air & réseaux, finitions & livraison) avec fourchette basse/haute et cumul médian ; affiché dans l'éditeur, le devis PDF, le livret de réunion et le cockpit 3D (strictement soumis à `meta.budgetShared`) ;
3. **Conditions et réserves** (TVA, fourchette indicative, hors foncier et honoraires, quantités géométriques, caractère non contractuel) et bloc **Bon pour accord** (maître d'ouvrage / maître d'œuvre).

Règles identiques à l'APS et au catalogue : **aucune mention légale n'est inventée**. Un champ non renseigné est masqué du document et signalé à l'écran au moment de l'export. Les montants restent une **fourchette d'avant-projet**, jamais un engagement de prix.

## Contrôle avant métré (`js/planGraph.js`)

En haut de l'estimation, un encadré signale les défauts du plan qui faussent les quantités : murs dessinés l'un sur l'autre, ouvertures hors du mur ou superposées, pièces qui se chevauchent, pièces sans accès, étage sans escalier, couloirs non dessinés. Chaque ligne a un bouton « Voir » qui mène à l'endroit concerné sur le plan. Avant le devis client en PDF, l'application rappelle les points restants. C'est un avertissement : rien n'est bloqué et le plan n'est jamais modifié.

`PlanGraph.precheck(projet)` rend `{ points: [{ code, texte, compte, level, x, z }], murs, pieces }`. La circulation vient de `HouseAuto.circulation`, les défauts de tracé de `ArchitectCopilot.diagnoseProject`.

Le même graphe répond à l'assistant dans l'éditeur, sans IA ni coût, pour les questions de fait (pièces sans fenêtre, chemin d'une pièce à l'autre, ce qui dépend du mur sélectionné, postes sans prix) : `PlanGraph.ask(projet, question)`. Une demande de conseil part à l'IA, avec les liaisons calculées. Un client n'a pas accès à ces réponses. Pour un mur, le graphe dit ce qui le touche, jamais s'il est porteur.

## Bordereau par lots (`js/quantityLots.js`)

`estimate().materials` porte tous les postes : achats chiffrés (`costEstimate.js`) et postes métrés sans prix (`quantityLots.js`). Chacun a un `lot`, une `rule` (règle de calcul) et une quantité.

- **Aucun prix inventé.** Sans prix publié ni prix validé par le cabinet : `unitPrice` et `cost` valent `null`, `priceOrigin` vaut `a-completer`. Le poste est affiché « prix à compléter » dans les outils du cabinet (éditeur, Excel, CSV), avec une case vide dans le métré, et n'entre dans aucun total. Tester avec `CostEstimate.isPriced(poste)`, jamais avec `cost > 0`.
- **Compléter un prix** : onglet *Prix du cabinet* (voir ci-dessous), pour tous les projets ; ou, pour un seul envoi, dans la case « à compléter » de l'export Excel.
- **Couverture** (`estimate().coverage`) : total chiffré, nombre de postes sans prix, écart bas / central / haut avec l'enveloppe, ouvrages non quantifiables. L'enveloppe au m² est un calcul distinct, jamais ajusté sur le bordereau.
- **Murs** : le *rôle* (façade ou cloison) vient de `wall.type` ; le *parpaing* vient de l'épaisseur réelle (20 à partir de 20 cm, 15 à partir de 12,5 cm, sinon 10). Une façade de 15 cm reste donc un mur extérieur. L'épaisseur ne décide du rôle que si le type manque.
- **Équipements** : les sanitaires sont ceux placés dans le plan ; l'électricité se limite à une base (un point lumineux par pièce, surface à équiper) tant qu'il n'y a pas de plan électrique.
- **Auvents** : une toiture en pente dessinée sous le dernier niveau est ajoutée à la couverture, au même prix sourcé.

## Équivalent EUR (parité fixe) & Bilan promoteur (`js/promoterAnalysis.js`)

- **Parité officielle FCFA / EUR** : `CostEstimate.EUR_PARITY_XAF` (`655,957 FCFA = 1 EUR`, parité fixe CEMAC/BEAC) permet d'afficher un repère indicatif en euros dans l'éditeur et le cockpit (soumis au même verrou `meta.budgetShared` pour les clients invités).
- **Bilan promoteur & rentabilité** : dans la fenêtre *Estimation FCFA* de l'éditeur, le panneau *Bilan promoteur & rentabilité* calcule en direct le prix de revient complet sur `1` à `N` unités (travaux, foncier, études/commercialisation, frais financiers), la marge prévisionnelle VEFA, le point mort de pré-commercialisation ainsi que le rendement locatif brut/net et le délai de retour. Le bouton **Bilan promoteur PDF** génère une fiche A4 locale (`pdfSafe()`, mention « non contractuel »).

### Diffusion à l'invité : `meta.budgetShared`

L'enveloppe chiffrée reste une donnée d'agence. Le serveur ne l'envoie au client invité que si `meta.budgetShared === true` — booléen **explicite, `false` par défaut, jamais déduit** d'un rôle ni d'un montant :

- l'architecte l'active dans *Projet* de l'éditeur (`js/editor.js`) ou dans le mini-formulaire du jalon cartouche (`js/aiAssistant.js`) ; `/api/save-project` refuse toute autre valeur que `true`/`false` (`projectProblem`) ;
- le routage statique (`server/static.js`) supprime `project.estimate` du `project.json` servi à quiconque n'est pas architecte sans partage ; l'empreinte `X-Project-Model-Hash` continue de porter sur le fichier complet ;
- sans partage, l'invité ne voit ni le panneau *Estimation* du cockpit 3D (`atlas-bqe`, `atlas-bqe-xlsx`, `atlas-bqe-pdf`), ni l'export devis de la fiche projet, ni les CTA du livret de réunion (même avec partage, il ne voit ni le métré, ni le BQE en CSV ou Excel, ni le tableau du bordereau de la fiche projet : ce sont des documents de travail du cabinet) : le message « L'enveloppe budgétaire n'est pas partagée sur ce dossier. » remplace les montants. `CostEstimate` reste capable de recalculer une fourchette à partir de la géométrie (l'architecte peut donc rebasculer le partage à tout moment, d'une réunion à un envoi).

```js
// Navigateur (jsPDF chargé à la demande) ou tests Node (JsPDF injecté)
await DevisPdf.exportPDF(project, estimate, { cabinet, save: false });
await DevisPdf.exportMetrePDF(project, estimate, { cabinet, save: false });
DevisPdf.buildModel(project, estimate, { cabinet }); // modèle testable sans PDF
```

## Prix du cabinet (`js/cabinetPrices.js`)

Onglet *Prix du cabinet* de la fenêtre *Estimation FCFA* de l'éditeur : une ligne par poste du projet ouvert, puis les autres tarifs. Les prix valent pour tous les projets et sont enregistrés dans `.cabinet/mercuriale.json` (ignoré par Git, à sauvegarder à part), sous `items` : `{ price, unit, status, source, date, city, labour, label }`.

- **`valide`** : exige une source et une date (écran et serveur). Lui seul chiffre le bordereau, et seulement si l'unité est celle du poste.
- **`a-valider`** : gardé, affiché, jamais compté. Un tarif qui a un repère public (parpaing, béton…) garde alors ce repère.
- **Propositions d'Archi Cam AI** : estimations internes non vérifiées, hors main-d'œuvre ; elles remplissent les seuls postes vides, « à valider ».
- **Enveloppe** : les prix du bordereau ne la modifient pas. Exception : clôture, portail, pavés, fosse et puisard changent les extérieurs du budget global quand la parcelle est dessinée.
- **Alerte d'écart** (`CostEstimate.crossCheck`) : compare le total poste par poste à la fourchette des travaux au m², hors imprévus et permis. Alerte si le total la dépasse, s'il l'atteint alors que des postes n'ont pas de prix, ou s'il reste en dessous quand tous en ont un. Elle s'affiche dans l'éditeur et avant le téléchargement du devis client ; elle ne bloque rien et n'est jamais imprimée.
- **Présenter au client** (`js/buildShow.js`, `js/buildShowModel.js`) : plein écran où la maison du projet se construit pendant que le budget monte. Les cinq étapes suivent `estimate.phases` (travaux seuls, valeur centrale) ; la sixième ajoute imprévus, permis et TVA et retombe sur le total du devis client. Les prix internes du cabinet n'y figurent jamais. Commandes : curseur, Page suivante / précédente, Espace, souris ou doigt pour tourner. Sans toit en pente dessiné, une dalle couvre le dernier niveau ; arbres et socle sont un décor.
- **Prix du projet** : un prix saisi dans *Phasage & Achats* passe devant celui du cabinet. Un prix égal au tarif courant n'est pas figé dans le projet.
- **Confidentialité** : ces prix figurent dans l'éditeur, l'Excel et le CSV du cabinet ; jamais dans le devis client, le métré ou le cahier de plans (`internal: true`). La visite 3D et la page d'accueil ne les chargent pas encore.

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

`docs/apps-script/Code.gs` est le script complet qui reçoit les demandes dans Google Sheets (colonnes A à O, première ligne libre ; un lien P ou un statut Q existant n'est jamais modifié, et les lignes suivantes reprennent la formule P2 et le menu Q2). Aucune saisie de visiteur ne devient une formule, seul un lien du calculateur est gardé, et un doublon n'est retenu qu'après l'écriture. L'adresse `NOTIFY_EMAIL` est à renseigner avant de coller. Mise à jour : Déployer > Gérer les déploiements > Nouvelle version, pour garder la même adresse `/exec`. Tests : `tests/apps-script-leads.test.cjs`.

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
