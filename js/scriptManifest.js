/**
 * MANIFESTE DES SCRIPTS — source unique de l'ordre de chargement (sans étape de build).
 *
 * - `editor` : balises <script> de editor.html, générées par `node tools/sync-scripts.cjs`
 *   entre les repères <!-- scripts:editor:start --> et <!-- scripts:editor:end -->.
 * - `visitCommon`, `cover`, `three`, `threeExtras`, `viewer` : listes chargées à la demande par
 *   js/workspace.js (couverture du dossier et visite 3D, sur index.html et accueil.html).
 *
 * L'ordre compte : un script qui utilise, au chargement, un global fourni par un autre doit venir
 * après lui. tests/script-manifest.test.cjs le vérifie. Une référence volontairement différée
 * (utilisée seulement plus tard, dans un gestionnaire ou après un test d'existence) se déclare dans
 * `deferredUses`, pour que l'exception soit écrite et relue plutôt que tolérée en silence.
 */
const ScriptManifest = (() => {
  const js = names => names.map(name => `js/${name}.js`);

  const groups = {
    editor: [
      // Socle : icônes, animations, modèle de données et chargement du projet
      ...js(['icons', 'motion', 'levelHeights', 'facadeElements', 'siteVrd', 'houseDataCore', 'data', 'projectLoader']),
      'assets/vendor/pdf.min.js',
      // Métré, estimation et exports
      ...js(['quantityLots', 'costEstimate', 'cabinetPrices', 'calculatorBridge', 'estimateDecisionSupport', 'xlsxExport', 'devisPdf', 'promoterAnalysis', 'habitability']),
      // Modules stratégiques
      ...js(['vectorization', 'dxfImport', 'ifcImport', 'structuralAnalysis', 'bimExport', 'bioclimaticAudit', 'bioclimaticAnalysis',
        'smartAnnotations', 'realtimeCollaboration', 'versionComparison', 'sketchRecognition', 'variantGenerator',
        'codeCompliance', 'rplus1Checker']),
      // Modules PDF premium et livrables
      ...js(['woodGrain', 'pdfIdentity', 'sheetClassifier', 'technicalDrawings', 'planGeometry', 'planBook', 'planSymbols', 'pdfVectorExtract', 'planHomography',
        'clientBrochurePremium', 'aiPrompt', 'fidelityCheck', 'plateOverlay', 'deliverableGate', 'deliverableChecklist', 'aiEnhance',
        'apsGenerator', 'apdDossier', 'variantComparator']),
      // Vue 3D temps réel et mobilier
      'assets/vendor/three/three.min.js',
      ...js(['furniture2d', 'doorGeometry', 'architectCopilot', 'planGraph', 'autoFurnish', 'editorLive3d', 'buildShowModel', 'buildShow', 'confirmDialog', 'editorGeometry', 'editorTour', 'editorDiagnostic', 'editorLoad', 'editorExport', 'editorSave', 'editorHistory', 'editorSpatial', 'editorDraw', 'editorPanelProject', 'editorPanelInspect', 'editorPanelLibrary', 'editorInput']),
      // Éditeur puis ses extensions (elles s'appuient sur window.EditorAPI)
      ...js(['editor', 'planCleanup', 'aiTopology', 'planCorrection', 'planProposalReview', 'editorAI', 'editorEstimate', 'editorStudioTools',
        'editorAdvanced', 'editorArchicad', 'editorPremium'])
    ],
    // Chargés en `defer` après l'analyse de la page.
    editorDeferred: js(['commandPalette', 'assistantActions', 'assistantMarkdown', 'assistantVoice', 'assistantFlows', 'assistantPipeline', 'assistantCatalog', 'aiAssistant']),

    visitCommon: js(['motion', 'levelHeights', 'facadeElements', 'siteVrd', 'houseDataCore', 'viewOrder', 'deliverableGate', 'plateOverlay', 'quantityLots', 'costEstimate', 'xlsxExport', 'devisPdf',
      'technicalDrawings', 'variantComparator', 'pdfIdentity', 'deliverableChecklist', 'apdDossier', 'meetingMode', 'bioclimaticAudit',
      'validationPvPdf', 'confirmDialog', 'sharePack']),
    cover: js(['coverImage', 'home']),
    three: ['assets/vendor/three/three.min.js'],
    // Facultatifs : la visite reste utilisable si l'un d'eux manque.
    threeExtras: ['GLTFLoader.js', 'RGBELoader.js', 'RoomEnvironment.js'].map(name => `assets/vendor/three/${name}`),
    viewer: js(['icons', 'data', 'projectLoader', 'doorGeometry', 'planGeometry', 'scene', 'variantState', 'solarStudy', 'realism', 'assets', 'presentationPlan',
      'renderStudio', 'aiSequence', 'filmExport', 'scrollTour', 'walkController', 'minimap', 'clientFinishes', 'solarOptions', 'clientTools',
      'clientVariants', 'clientDecisions', 'clientFeedback', 'woodGrain', 'clientBrochure', 'sheetClassifier', 'planBook', 'aiPrompt',
      'fidelityCheck', 'gateReviewUI', 'aiStudioSuite', 'app', 'presentMode'])
  };

  // Globals fournis par les bibliothèques tierces (non analysables).
  const vendorGlobals = {
    'assets/vendor/pdf.min.js': ['pdfjsLib'],
    'assets/vendor/three/three.min.js': ['THREE']
  };

  // Références à un global chargé APRÈS le script qui l'utilise : légitimes uniquement si l'usage
  // est différé (gestionnaire d'événement, appel ultérieur, test `window.X?.…`). Rempli et contrôlé
  // par tests/script-manifest.test.cjs.
  const deferredUses = {
    // Tests `typeof X !== 'undefined'` / `window.X` au moment de l'appel
    'js/motion.js': ['Icons'],
    'js/deliverableGate.js': ['FidelityCheck'],
    'js/pdfIdentity.js': ['WoodGrain'],
    // Le devis se charge avec les métrés ; la charte des PDF n'est lue qu'au moment d'exporter
    'js/devisPdf.js': ['PdfIdentity'],
    'js/technicalDrawings.js': ['PdfIdentity'],
    'js/planBook.js': ['FidelityCheck', 'DeliverableGate', 'THREE'],
    'js/presentationPlan.js': ['RenderStudio'],
    'js/clientBrochurePremium.js': ['AiPrompt', 'DeliverableGate'],
    'js/clientBrochure.js': ['AiPrompt'],
    'js/renderStudio.js': ['AiSequence', 'AiPrompt', 'FidelityCheck', 'houseScene'],
    'js/assistantPipeline.js': ['CostEstimate', 'XlsxExport', 'PlanBook'],
    // Utilisé seulement à l'affichage d'un résultat, après le chargement complet
    'js/solarOptions.js': ['clientNumber'],
    // `houseScene` est aussi un nom de paramètre : la scène est passée à l'appel
    'js/assets.js': ['houseScene'],
    'js/aiStudioSuite.js': ['houseScene']
  };

  return { groups, vendorGlobals, deferredUses };
})();

if (typeof window !== 'undefined') window.ScriptManifest = ScriptManifest;
if (typeof module !== 'undefined') module.exports = ScriptManifest;
