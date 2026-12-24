/**
 * CATALOGUE DES ACTIONS de l'assistant IA (AGENT_ACTIONS) : chaque action proposée par le modèle
 * sous la forme [[ACTION:id:param|Libellé]] a un libellé par défaut et une fonction run(slug, param).
 * Les paramètres passent par les listes blanches de js/assistantActions.js.
 *
 * Extrait de js/aiAssistant.js. Fabrique : aiAssistant.js lui passe les fonctions qu'il possède
 * (navigation entre vues, flux IA, confirmations). tests/assistant-catalog.test.cjs vérifie la
 * forme du catalogue et l'application des listes blanches avec de fausses dépendances.
 */
const AssistantCatalog = (() => {
  /** Fonctions de js/aiAssistant.js dont le catalogue a besoin. */
  const DEPENDENCIES = ["buildCrossPageUrl","clickViewerButton","confirmApplyComplianceFix","confirmApplyPlanPatch","confirmInjectEditorialBrief","confirmLoadGeneratedPlan","detectPage","detectProjectSlug","openAiStudioTabFlow","openStudioPipelineCard","runCanonicalSuiteFlow","runCompareProjectsFlow","runComplianceAutoFixFlow","runCreateAbVariantsFlow","runDocumentSafetyPass","runEditorialBriefFlow","runExportValidationPvFlow","runGeneratePlanBriefFlow","runPlanPatchFlow","runPlayHeroFilmFlow","runSemanticCheckFlow","runSyncStyleBibleFlow","saveRevisionSnapshot","triggerAccueilButton","triggerEditorAdvancedButton","triggerEditorButton","triggerViewerControl"];

  /**
   * @param {object} deps  fonctions de DEPENDENCIES (et, facultatif, AssistantActions)
   * @returns {Record<string, { defaultLabel: string, run: Function }>}
   */
  function create(deps) {
    const missing = DEPENDENCIES.filter(name => typeof deps[name] !== 'function');
    if (missing.length) throw new Error(`AssistantCatalog : dépendances manquantes (${missing.join(', ')})`);
    const { buildCrossPageUrl, clickViewerButton, confirmApplyComplianceFix, confirmApplyPlanPatch, confirmInjectEditorialBrief, confirmLoadGeneratedPlan, detectPage, detectProjectSlug, openAiStudioTabFlow, openStudioPipelineCard, runCanonicalSuiteFlow, runCompareProjectsFlow, runComplianceAutoFixFlow, runCreateAbVariantsFlow, runDocumentSafetyPass, runEditorialBriefFlow, runExportValidationPvFlow, runGeneratePlanBriefFlow, runPlanPatchFlow, runPlayHeroFilmFlow, runSemanticCheckFlow, runSyncStyleBibleFlow, saveRevisionSnapshot, triggerAccueilButton, triggerEditorAdvancedButton, triggerEditorButton, triggerViewerControl } = deps;
    const { ALLOWED_AMBIANCES, ALLOWED_FLOOR_FINISHES, ALLOWED_FACADE_FINISHES, ALLOWED_TOOLS, ALLOWED_TEMPLATES, parseCartoucheParam } = deps.AssistantActions || globalThis.AssistantActions;

    return {
      // 0. Chaîne complète, Conception générative, Patch naturel, Auto-fix PMR/RE2020, Éditorial & Variantes A/B
      run_studio_pipeline: {
        defaultLabel: 'Lancer la chaîne complète (Plan → Meublage → APS · Devis · Cahier · Catalogue)',
        run: (slug, param) => openStudioPipelineCard(slug, param, { autoStart: Boolean(String(param || '').trim()) })
      },
      generate_plan_brief: {
        defaultLabel: 'Générer un plan 2D/3D depuis un brief',
        run: (_slug, param) => runGeneratePlanBriefFlow(param)
      },
      confirm_load_generated_plan: {
        defaultLabel: 'Charger le plan généré dans l’éditeur',
        run: () => confirmLoadGeneratedPlan()
      },
      apply_plan_patch: {
        defaultLabel: 'Préparer une modification du plan',
        run: (slug, param) => runPlanPatchFlow(slug, param)
      },
      confirm_apply_plan_patch: {
        defaultLabel: 'Appliquer la modification sur le plan (Ctrl+Z)',
        run: () => confirmApplyPlanPatch()
      },
      autofix_compliance: {
        defaultLabel: 'Corriger automatiquement PMR & RE2020',
        run: (slug) => runComplianceAutoFixFlow(slug)
      },
      confirm_apply_compliance_fix: {
        defaultLabel: 'Appliquer les corrections PMR / RE2020',
        run: () => confirmApplyComplianceFix()
      },
      inject_editorial_brief: {
        defaultLabel: 'Rédiger Parti architectural & Description',
        run: (slug) => runEditorialBriefFlow(slug)
      },
      confirm_inject_editorial_brief: {
        defaultLabel: 'Injecter dans le dossier & les PDF',
        run: () => confirmInjectEditorialBrief()
      },
      create_ab_variants: {
        defaultLabel: 'Créer Variantes A / B chiffrées',
        run: (slug) => runCreateAbVariantsFlow(slug)
      },
      // 1. Documents, BIM & conformité avancée
      resolve_document_safety: {
        defaultLabel: 'Sécuriser les documents PDF (Porte E & cartouche)',
        run: (slug) => runDocumentSafetyPass(slug)
      },
      set_cartouche: {
        defaultLabel: 'Mettre à jour le cartouche PDF',
        run: (slug, param) => {
          const metaUpdates = parseCartoucheParam(param);
          if (!Object.keys(metaUpdates).length) return triggerEditorButton('btn-project-info', 'open_project_info', slug);
          return runDocumentSafetyPass(slug, { metaUpdates });
        }
      },
      generate_aps: {
        defaultLabel: 'Générer l’APS Auto PDF',
        run: (slug) => triggerEditorButton('btn-aps', 'generate_aps', slug)
      },
      generate_apd: {
        defaultLabel: 'Ouvrir le Dossier APD / Permis PDF',
        run: (slug) => triggerEditorButton('btn-apd-dossier', 'generate_apd', slug)
      },
      generate_catalog: {
        defaultLabel: 'Générer le Catalogue Premium PDF',
        run: (slug) => triggerEditorButton('btn-export-premium', 'generate_catalog', slug)
      },
      generate_tech_drawings: {
        defaultLabel: 'Ouvrir Coupes 2D & Toiture',
        run: (slug) => triggerEditorButton('btn-tech-drawings', 'generate_tech_drawings', slug)
      },
      generate_estimate: {
        defaultLabel: 'Ouvrir Métré & Estimation FCFA / Excel',
        run: (slug) => triggerEditorButton('btn-estimate', 'generate_estimate', slug)
      },
      export_ifc: {
        defaultLabel: 'Exporter la maquette en IFC (BIM)',
        run: (slug) => triggerEditorAdvancedButton('btn-export-ifc', 'export_ifc', slug)
      },
      export_gbxml: {
        defaultLabel: 'Exporter en gbXML (thermique)',
        run: (slug) => triggerEditorAdvancedButton('btn-export-gbxml', 'export_gbxml', slug)
      },
      run_compliance: {
        defaultLabel: 'Vérifier la conformité PLU / RE2020 / PMR',
        run: (slug) => triggerEditorAdvancedButton('btn-run-compliance', 'run_compliance', slug)
      },
      run_bioclimatic: {
        defaultLabel: 'Lancer l’analyse bioclimatique',
        run: (slug) => triggerEditorAdvancedButton('btn-run-bioclimatic', 'run_bioclimatic', slug)
      },
      run_structural: {
        defaultLabel: 'Lancer l’analyse structurelle',
        run: (slug) => triggerEditorAdvancedButton('btn-run-structural', 'run_structural', slug)
      },
      compose_planbook: {
        defaultLabel: 'Composer le Cahier de plans A3',
        run: (slug) => triggerAccueilButton('#workspace-book', 'compose_planbook', slug)
      },
      print_planbook: {
        defaultLabel: 'Imprimer l’aperçu A4 du cahier',
        run: (slug) => triggerAccueilButton('[data-print="planbook"]', 'print_planbook', slug)
      },
      export_json: {
        defaultLabel: 'Exporter le project.json',
        run: (slug) => triggerEditorButton('btn-export-json', 'export_json', slug)
      },
      open_project_info: {
        defaultLabel: 'Compléter le cartouche PDF',
        run: (slug) => triggerEditorButton('btn-project-info', 'open_project_info', slug)
      },
      open_deliverables: {
        defaultLabel: 'Ouvrir les livrables APS / APD',
        run: (slug) => {
          const btn = document.getElementById('btn-deliverables') || document.getElementById('home-deliverables');
          if (btn && !btn.hidden) { btn.click(); return true; }
          return triggerEditorButton('btn-deliverables', 'open_deliverables', slug);
        }
      },

      // 2. Gestion du dossier, variantes & collaboration client
      open_revisions: {
        defaultLabel: 'Ouvrir le journal des révisions (V1, V2…)',
        run: (slug) => triggerEditorButton('btn-revisions', 'open_revisions', slug)
      },
      save_revision: {
        defaultLabel: 'Enregistrer une révision datée',
        run: (slug, param) => saveRevisionSnapshot(slug, param)
      },
      compare_versions: {
        defaultLabel: 'Comparer avec la dernière sauvegarde',
        run: (slug) => triggerEditorAdvancedButton('btn-compare-versions', 'compare_versions', slug)
      },
      open_variants: {
        defaultLabel: 'Comparer Variantes A / B',
        run: (slug) => triggerEditorButton('btn-variants', 'open_variants', slug)
      },
      generate_variants: {
        defaultLabel: 'Générer des variantes d’aménagement',
        run: (slug) => triggerEditorAdvancedButton('btn-generate-variants', 'generate_variants', slug)
      },
      open_annotations: {
        defaultLabel: 'Ouvrir les annotations client 2D / 3D',
        run: (slug) => triggerEditorButton('btn-annotations', 'open_annotations', slug)
      },
      open_cabinet: {
        defaultLabel: 'Ouvrir le Profil Cabinet',
        run: (slug) => triggerEditorButton('btn-cabinet', 'open_cabinet', slug)
      },
      save_project: {
        defaultLabel: 'Enregistrer le dossier',
        run: (slug) => triggerEditorButton('btn-save', 'save_project', slug)
      },
      open_meeting: {
        defaultLabel: 'Passer en mode Réunion client',
        run: (slug) => {
          const target = slug || detectProjectSlug();
          if (!target) return false;
          location.href = `accueil.html?project=${encodeURIComponent(target)}#meeting`;
          return true;
        }
      },
      open_index: {
        defaultLabel: 'Ouvrir l’index des dossiers',
        run: () => {
          const btn = document.getElementById('door-open');
          if (btn) { btn.click(); return true; }
          location.href = './';
          return true;
        }
      },

      // 3. Visite 3D, ambiances matériaux, course solaire & cinéma
      set_ambiance: {
        defaultLabel: 'Changer l’ambiance matériaux 3D',
        run: (slug, param) => {
          const preset = ALLOWED_AMBIANCES.has(String(param || '').trim()) ? String(param).trim() : 'villa-tropicale';
          return triggerViewerControl(() => {
            const btn = document.querySelector(`[data-ambiance="${preset}"]`);
            if (!btn) return false;
            btn.click();
            return true;
          }, 'set_ambiance', slug, preset);
        }
      },
      set_finish: {
        defaultLabel: 'Appliquer les finitions sols / façades',
        run: (slug, param) => {
          const parts = String(param || '').split(',').map(s => s.trim()).filter(Boolean);
          let floorVal = null;
          let facadeVal = null;
          for (const p of parts) {
            const [k, v = ''] = p.split('=');
            if (k === 'floor' && ALLOWED_FLOOR_FINISHES.has(v)) floorVal = v;
            if (k === 'facade' && ALLOWED_FACADE_FINISHES.has(v)) facadeVal = v;
          }
          if (floorVal === null && facadeVal === null) return false;
          return triggerViewerControl(() => {
            let applied = false;
            if (floorVal !== null) {
              const sel = document.getElementById('client-floor');
              if (sel) { sel.value = floorVal; sel.dispatchEvent(new Event('change', { bubbles: true })); applied = true; }
            }
            if (facadeVal !== null) {
              const sel = document.getElementById('client-facade');
              if (sel) { sel.value = facadeVal; sel.dispatchEvent(new Event('change', { bubbles: true })); applied = true; }
            }
            return applied;
          }, 'set_finish', slug, param);
        }
      },
      set_solar_hour: {
        defaultLabel: 'Régler l’heure de course solaire',
        run: (slug, param) => {
          const num = Number(param);
          const hour = Number.isFinite(num) ? Math.max(7, Math.min(20, Math.round(num * 4) / 4)) : 17;
          return triggerViewerControl(() => {
            const presetBtn = document.querySelector(`[data-solar-hour="${hour}"]`);
            if (presetBtn) { presetBtn.click(); return true; }
            const range = document.getElementById('client-hour');
            if (!range) return false;
            range.value = String(hour);
            range.dispatchEvent(new Event('input', { bubbles: true }));
            range.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }, 'set_solar_hour', slug, String(hour));
        }
      },
      toggle_solar_play: {
        defaultLabel: 'Animer la course du soleil',
        run: (slug) => clickViewerButton('solar-play', 'toggle_solar_play', slug)
      },
      toggle_night: {
        defaultLabel: 'Basculer Jour / Nuit',
        run: (slug) => clickViewerButton('btn-night', 'toggle_night', slug)
      },
      toggle_section_3d: {
        defaultLabel: 'Activer / désactiver la Coupe 3D',
        run: (slug) => clickViewerButton('btn-section', 'toggle_section_3d', slug)
      },
      toggle_explode_3d: {
        defaultLabel: 'Activer / désactiver la Vue éclatée',
        run: (slug) => clickViewerButton('btn-explode', 'toggle_explode_3d', slug)
      },
      toggle_timelapse_4d: {
        defaultLabel: 'Lancer le Chantier 4D',
        run: (slug) => clickViewerButton('btn-timelapse', 'toggle_timelapse_4d', slug)
      },
      toggle_clearances: {
        defaultLabel: 'Afficher / masquer les Gabarits indicatifs',
        run: (slug) => clickViewerButton('btn-clearance-guides', 'toggle_clearances', slug)
      },
      toggle_plan_compare: {
        defaultLabel: 'Comparer Plan 2D / Maquette 3D',
        run: (slug) => clickViewerButton('btn-plan-compare', 'toggle_plan_compare', slug)
      },
      toggle_present_mode: {
        defaultLabel: 'Passer en mode Présentation plein écran',
        run: (slug) => clickViewerButton('btn-present', 'toggle_present_mode', slug)
      },
      open_gallery: {
        defaultLabel: 'Ouvrir la Galerie de vues',
        run: (slug) => clickViewerButton('btn-renders', 'open_gallery', slug)
      },
      open_sublimate: {
        defaultLabel: 'Sublimer les vues avec l’IA',
        run: (slug) => triggerEditorButton('btn-sublimate', 'open_sublimate', slug)
      },
      export_video: {
        defaultLabel: 'Exporter l’animation vidéo',
        run: (slug) => clickViewerButton('btn-export-video', 'export_video', slug)
      },
      export_ai_sequence: {
        defaultLabel: 'Exporter la Séquence pour l’IA',
        run: (slug) => clickViewerButton('btn-ai-sequence', 'export_ai_sequence', slug)
      },
      open_bioclimatic: {
        defaultLabel: 'Ouvrir le Studio IA & Bioclimatique',
        run: (slug) => openAiStudioTabFlow(slug, 'bioclimatic')
      },
      open_ai_studio: {
        defaultLabel: 'Ouvrir Studio IA',
        run: (slug, param) => openAiStudioTabFlow(slug, param)
      },
      sync_style_bible: {
        defaultLabel: 'Consulter la Bible de Style',
        run: (slug) => runSyncStyleBibleFlow(slug)
      },
      run_semantic_check: {
        defaultLabel: 'Contrôle sémantique VLM 5 points',
        run: (slug, param) => runSemanticCheckFlow(slug, param)
      },
      capture_canonical_suite: {
        defaultLabel: 'Capturer les caméras canoniques 3D',
        run: (slug) => runCanonicalSuiteFlow(slug)
      },
      import_dxf: {
        defaultLabel: 'Importer un plan CAO DXF',
        run: (slug) => triggerEditorAdvancedButton('btn-import-dxf', 'import_dxf', slug)
      },
      export_dxf: {
        defaultLabel: 'Exporter le plan en DXF',
        run: (slug) => triggerEditorAdvancedButton('btn-export-dxf', 'export_dxf', slug)
      },
      export_validation_pv: {
        defaultLabel: 'Éditer le PV de validation PDF',
        run: (slug) => runExportValidationPvFlow(slug)
      },
      play_hero_film: {
        defaultLabel: 'Lire le film architectural HD',
        run: (slug) => runPlayHeroFilmFlow(slug)
      },
      compare_projects: {
        defaultLabel: 'Comparer deux dossiers du cabinet',
        run: (slug, param) => runCompareProjectsFlow(slug, param)
      },
      view_3d: {
        defaultLabel: 'Ouvrir la visite 3D immersive',
        run: (slug) => {
          const btn = document.getElementById('btn-preview') || document.getElementById('btn-visit');
          if (btn) { btn.click(); return true; }
          location.href = slug ? `index.html?project=${encodeURIComponent(slug)}` : 'index.html';
          return true;
        }
      },

      // 4. Éditeur 2D/3D (modélisation, niveaux, import & modèles)
      set_floor: {
        defaultLabel: 'Changer de niveau (RDC / Étage 1)',
        run: (slug, param) => {
          const lvl = String(param || '').trim() === '1' ? '1' : '0';
          if (detectPage() !== 'editor') {
            location.href = buildCrossPageUrl('editor.html', slug, 'set_floor', lvl);
            return true;
          }
          const btn = document.querySelector(`[data-level="${lvl}"]`);
          if (btn) { btn.click(); return true; }
          return false;
        }
      },
      select_tool: {
        defaultLabel: 'Activer un outil de dessin 2D',
        run: (slug, param) => {
          const tool = ALLOWED_TOOLS.has(String(param || '').trim()) ? String(param).trim() : 'select';
          if (detectPage() !== 'editor') {
            location.href = buildCrossPageUrl('editor.html', slug, 'select_tool', tool);
            return true;
          }
          const btn = document.querySelector(`[data-tool="${tool}"]`);
          if (btn) { btn.click(); return true; }
          return false;
        }
      },
      see_on_plan: {
        defaultLabel: 'Voir sur le plan',
        run: (_slug, param) => {
          const [level, x, z] = String(param || '').split(',').map(Number);
          const editor = globalThis.EditorAPI;
          if (![level, x, z].every(Number.isFinite) || !editor?.focusWorldPoint) return false;
          editor.switchLevel(level);
          editor.focusWorldPoint(x, z);
          return true;
        }
      },
      editor_undo: {
        defaultLabel: 'Annuler la dernière action (Ctrl+Z)',
        run: (slug) => triggerEditorButton('btn-undo', 'editor_undo', slug)
      },
      editor_redo: {
        defaultLabel: 'Rétablir l’action (Ctrl+Y)',
        run: (slug) => triggerEditorButton('btn-redo', 'editor_redo', slug)
      },
      load_template: {
        defaultLabel: 'Charger un modèle de départ',
        run: (slug, param) => {
          const tpl = ALLOWED_TEMPLATES.has(String(param || '').trim()) ? String(param).trim() : 'villa-f4';
          if (detectPage() !== 'editor') {
            location.href = buildCrossPageUrl('editor.html', slug, 'load_template', tpl);
            return true;
          }
          if (tpl === 'villa-serena') {
            const vBtn = document.getElementById('btn-import-villa') || document.getElementById('empty-start-villa');
            if (vBtn) { vBtn.click(); return true; }
          }
          const btn = document.querySelector(`[data-starter-template="${tpl}"]`);
          if (btn) { btn.click(); return true; }
          return false;
        }
      },
      open_ai_read: {
        defaultLabel: 'Ouvrir la Lecture IA du plan',
        run: (slug) => triggerEditorButton('btn-ai-read', 'open_ai_read', slug)
      },
      open_vector_pdf: {
        defaultLabel: 'Extraction Vectoriel PDF (0 $)',
        run: (slug) => triggerEditorButton('btn-vector-pdf', 'open_vector_pdf', slug)
      },
      open_plan_cleanup: {
        defaultLabel: 'Ouvrir le Nettoyage de plan',
        run: (slug) => triggerEditorButton('btn-plan-cleanup', 'open_plan_cleanup', slug)
      },
      auto_furnish: {
        defaultLabel: 'Meubler automatiquement les pièces',
        run: (slug) => triggerEditorButton('btn-auto-furnish', 'auto_furnish', slug)
      },
      view_split: {
        defaultLabel: 'Basculer en vue partagée 2D + 3D',
        run: (slug) => {
          if (detectPage() !== 'editor') {
            location.href = buildCrossPageUrl('editor.html', slug, 'view_split');
            return true;
          }
          const btn = document.querySelector('[data-view-mode="split"]');
          if (btn) { btn.click(); return true; }
          return false;
        }
      },
      view_2d: {
        defaultLabel: 'Ouvrir l’éditeur de plan 2D',
        run: (slug) => {
          location.href = slug ? `editor.html?project=${encodeURIComponent(slug)}` : 'editor.html';
          return true;
        }
      }

    };
  }

  return { create, DEPENDENCIES };
})();

if (typeof window !== 'undefined') window.AssistantCatalog = AssistantCatalog;
if (typeof module !== 'undefined') module.exports = AssistantCatalog;
