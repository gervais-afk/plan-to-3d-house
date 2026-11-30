'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const AiPrompt = require('../js/aiPrompt.js');
const AIEnhance = require('../js/aiEnhance.js');
const FidelityCheck = require('../js/fidelityCheck.js');
const DeliverableGate = require('../js/deliverableGate.js');
const PlateOverlay = require('../js/plateOverlay.js');
const RenderStudio = require('../js/renderStudio.js');

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Lot A — styleBible persistante, seed déterministe et profils 2D coupe/toiture dans AiPrompt', () => {
  const bible = {
    paletteName: 'Calm Luxury Tropical',
    facadeFinish: 'Enduit minéral blanc cassé, soubassement travertin',
    floorFinish: 'Travertin adouci et chêne clair',
    woodTone: 'Chêne brossé',
    joineryFinish: 'Aluminium anthracite mat',
    lightingMood: 'Lumière équatoriale 10h30',
    seed: 42001,
    anchors: {
      exterior: 'projects/villa-serena/generated/images/facade-sud.jpg',
      interior: 'projects/villa-serena/generated/images/sejour.jpg'
    }
  };
  const v1 = AiPrompt.styleBibleVersion(bible);
  const v2 = AiPrompt.styleBibleVersion({ ...bible });
  const v3 = AiPrompt.styleBibleVersion({ ...bible, woodTone: 'Teck foncé' });
  assert.equal(v1, v2, 'version déterministe pour une même Bible');
  assert.notEqual(v1, v3, 'la version change dès qu’un matériau de la Bible change');

  const seedA = AiPrompt.deterministicSeed('villa-serena', 'photor-cuisine', 'abcd1234', 42001);
  const seedB = AiPrompt.deterministicSeed('villa-serena', 'photor-cuisine', 'abcd1234', 42001);
  const seedC = AiPrompt.deterministicSeed('villa-serena', 'photor-sejour', 'abcd1234', 42001);
  assert.equal(seedA, seedB, 'graine identique pour une même vue et même plan');
  assert.notEqual(seedA, seedC, 'graines distinctes entre deux pièces');

  const sec = AiPrompt.build({ kind: 'section2d', styleBible: bible, planVersion: 'abcd1234' });
  assert.match(sec.prompt, /orthographic 2D section silhouette/i);
  assert.match(sec.prompt, /sky area completely clean/i);
  assert.match(sec.prompt, /Locked project style bible/i);
  assert.equal(sec.tags.styleBibleVersion, v1);

  const roof = AiPrompt.build({ kind: 'roof2d', styleBible: bible });
  assert.match(roof.prompt, /2D architectural roof plan/i);
});

test('Lot A — DeliverableGate détecte les rendus obsolètes (planVersion modifié) et échecs sémantiques VLM', () => {
  const item = {
    id: 'photor-sejour',
    file: 'projects/villa-serena/generated/images/sejour.jpg',
    ai: true,
    fidelity: { version: 2, verdict: 'faithful', score: 0.95 },
    recipe: { planVersion: '1111aaaa', seed: 1234 }
  };

  assert.equal(DeliverableGate.isEligible(item, { currentPlanVersion: '1111aaaa' }), true);
  const stale = DeliverableGate.evaluate(item, { currentPlanVersion: '2222bbbb' });
  assert.equal(stale.eligible, false, 'Porte E bloque un rendu IA lorsque le plan a changé');
  assert.equal(stale.status, 'plan_changed');
  assert.equal(stale.stalePlan, true);

  const vlmBad = {
    ...item,
    semanticCheck: {
      passed: false,
      checks: { noPeople: false, openingsPreserved: true, roofConform: true, roomCoherent: true, noSpuriousText: true },
      issues: ['Mannequin détecté dans le séjour']
    }
  };
  const vlmEval = DeliverableGate.evaluate(vlmBad, { currentPlanVersion: '1111aaaa' });
  assert.equal(vlmEval.eligible, false, 'Porte E bloque un rendu IA recalé au contrôle VLM 5 points');
  assert.equal(vlmEval.status, 'semantic_fail');
  assert.match(vlmEval.reason, /Mannequin/);
});

test('Lot A — sublimateWithAI : boucle auto-retry fermée (max 2 essais), ancre par défaut et recette complète', async () => {
  const imageCalls = [];
  let savedMetadata = null;
  const project = {
    meta: { name: 'Test Villa' },
    walls: [{ level: 0, from: [0, 0], to: [6, 0], type: 'ext', openings: [{ type: 'window', at: 3, w: 1.4, h: 1.3, sill: 0.95 }] }],
    rooms: [{ id: 'sejour', name: 'Séjour', level: 0, bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 5 }, floorType: 'oak' }],
    styleBible: {
      paletteName: 'Calm Luxury',
      facadeFinish: 'Enduit blanc',
      seed: 1000,
      anchors: { interior: TINY_PNG }
    }
  };

  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('api/ai/status')) return { ok: true, json: async () => ({ configured: true }) };
    if (u.startsWith('api/gallery/media')) {
      return {
        ok: true,
        json: async () => ({ images: [], renders: ['projects/demo/generated/renders/sejour.jpg'] })
      };
    }
    if (u.endsWith('sejour.jpg')) {
      return { ok: true, blob: async () => ({ type: 'image/png', arrayBuffer: async () => Buffer.from(TINY_PNG.split(',')[1], 'base64') }) };
    }
    if (u === 'api/ai/images') {
      const body = JSON.parse(init.body);
      imageCalls.push(body);
      return { ok: true, json: async () => ({ data: [{ b64_json: TINY_PNG.split(',')[1], media_type: 'image/png' }] }) };
    }
    if (u.startsWith('api/save-generated')) {
      const body = JSON.parse(init.body);
      savedMetadata = body.metadata;
      return { ok: true, json: async () => ({ ok: true, item: { id: body.id, ...body.metadata } }) };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const res = await AIEnhance.sublimateWithAI('demo', {
    project,
    fetch: mockFetch,
    confirm: () => true,
    maxAttempts: 2,
    fidelityCheck: async ({ attempt }) => (
      attempt === 1
        ? { version: 2, verdict: 'review', score: 0.58, worstTile: { row: 0, col: 1, score: 0.3 } }
        : { version: 2, verdict: 'faithful', score: 0.94 }
    )
  });

  assert.equal(res.created.length, 1);
  assert.equal(imageCalls.length, 2, 'relance automatiquement 1 fois après un premier verdict review');
  assert.equal(imageCalls[0].input_references.length, 2, 'ancre intérieure styleBible jointe par défaut');
  assert.ok(Number.isInteger(imageCalls[0].seed), 'seed déterministe transmis');
  assert.match(imageCalls[1].prompt, /CRITICAL GEOMETRIC CORRECTION/, 'retryHint injecté au 2e essai');
  assert.equal(savedMetadata.fidelity.verdict, 'faithful', 'conserve le meilleur essai (faithful)');
  assert.equal(savedMetadata.recipe.attempts, 2);
  assert.equal(savedMetadata.recipe.planVersion, AiPrompt.planVersion(project));
  assert.equal(savedMetadata.recipe.styleBibleVersion, AiPrompt.styleBibleVersion(project.styleBible));
});

test('Lot B — FidelityCheck.comparePlanSilhouetteGray détecte une intrusion dans le ciel/toiture (cas Coupe B–B)', () => {
  const w = 120, h = 90;
  const makeSection = (withInventedRoofWall) => {
    const g = new Float32Array(w * h).fill(250); // papier clair
    const rect = (x0, y0, x1, y1, val) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g[y * w + x] = val;
    };
    // Bloc bâtiment horizontal (RDC + R+1)
    rect(24, 42, 96, 80, 120);
    rect(28, 46, 92, 60, 210);
    rect(28, 63, 92, 76, 210);
    // Toiture triangulaire symétrique propre au centre
    for (let y = 26; y < 42; y++) {
      const span = Math.round(((y - 26) / 16) * 26);
      for (let x = 60 - span; x <= 60 + span; x++) g[y * w + x] = 95;
    }
    if (withInventedRoofWall) {
      // Muret/extension oblique inventé dans le ciel au-dessus de la terrasse gauche + droite
      rect(6, 4, 44, 38, 80);
      rect(78, 4, 114, 36, 80);
    }
    return g;
  };

  const ref = makeSection(false);
  const cleanAi = makeSection(false);
  const driftedAi = makeSection(true);

  const ok = FidelityCheck.comparePlanSilhouetteGray(ref, cleanAi, w, h);
  assert.equal(ok.mode, 'plan2d-silhouette');
  assert.equal(ok.verdict, 'faithful');
  assert.equal(ok.skyIntrusion, 0);

  const bad = FidelityCheck.comparePlanSilhouetteGray(ref, driftedAi, w, h);
  assert.equal(bad.verdict, 'unfaithful', 'bloque toute matière inventée dans le ciel au-dessus de la toiture');
  assert.ok(bad.skyIntrusion > 0.06, `skyIntrusion mesuré (${bad.skyIntrusion})`);
  const hint = FidelityCheck.retryGuidance(bad);
  assert.match(hint, /upper sky\/roof margin/i, 'génère une consigne ciblée de correction toiture');
});

test('Lot B — PlateOverlay génère une surcouche vectorielle propre d’altitudes et d’étiquettes pièces', () => {
  const verandas = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects/residence-verandas/project.json'), 'utf8'));
  const secSpec = PlateOverlay.specFromProject(verandas, { kind: 'section2d', title: 'Coupe transversale B–B' });
  assert.ok(secSpec.altitudes.length >= 4, 'dérive fondations, RDC, étage, terrasse et faîtage');
  const svgSec = PlateOverlay.buildOverlaySvg(secSpec, 1200, 896);
  assert.match(svgSec, /<svg /);
  assert.match(svgSec, /Coupe transversale B–B/);
  assert.match(svgSec, /0,00/);

  const planSpec = PlateOverlay.specFromProject(verandas, { kind: 'plan2d', level: 0, title: 'Plan RDC' });
  assert.ok(planSpec.labels.length >= 5, 'étiquettes des pièces du RDC dérivées du modèle');
  const svgPlan = PlateOverlay.buildOverlaySvg(planSpec, 1200, 896);
  assert.match(svgPlan, /m²/);
  assert.match(svgPlan, />N</);
});

test('Lot B — RenderStudio.preflightRgba et canonicalCameras assurent une entrée Three.js fiable', () => {
  const w = 160, h = 90;
  // Image trop sombre / mur plat obstruant
  const flatDark = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h * 4; i += 4) { flatDark[i] = 18; flatDark[i + 1] = 18; flatDark[i + 2] = 18; flatDark[i + 3] = 255; }
  const bad = RenderStudio.preflightRgba(flatDark, w, h, { targetRatio: 16 / 9 });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.length >= 2);

  // Image équilibrée 16:9 avec dégradé naturel
  const balanced = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    const v = Math.round(60 + (x / w) * 120 + (y / h) * 40);
    balanced[p] = v; balanced[p + 1] = v; balanced[p + 2] = v; balanced[p + 3] = 255;
  }
  const good = RenderStudio.preflightRgba(balanced, w, h, { targetRatio: 16 / 9 });
  assert.equal(good.ok, true, `pré-contrôle valide: ${good.issues.join(', ')}`);

  const serena = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects/villa-serena/project.json'), 'utf8'));
  const cams = RenderStudio.canonicalCameras(serena);
  assert.ok(cams.length >= 5, 'caméras canoniques façade + aérienne + pièces principales');
  assert.ok(cams.every(c => c.aspectRatio === '16:9' && c.pos.length === 3 && c.look.length === 3));
});

test('Lot C — Golden Set (Villa Serena & Résidence des Vérandas) : audit réel Porte E et simulation Bible/recettes 100 % reproductible', () => {
  const realExpectations = [
    { slug: 'villa-serena', minImages: 2, minEligible: 0, expectBlocked: true, paletteName: 'Tropical Bois & Enduit Chaud' },
    { slug: 'residence-verandas', minImages: 15, minEligible: 4, expectBlocked: true, paletteName: 'Calm Luxury Sauge & Pierre' }
  ];

  for (const cfg of realExpectations) {
    const project = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', cfg.slug, 'project.json'), 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', cfg.slug, 'generated/manifest.json'), 'utf8'));
    const images = (manifest.items || []).filter(i => i.type === 'image');

    // 1. Audit honnête des médias réels sur disque : aucun écart géométrique/non vérifié n'est maquillé
    const realAudit = AIEnhance.auditReproducibility({ images }, project);
    assert.equal(realAudit.summary.currentPlanVersion, AiPrompt.planVersion(project));
    assert.ok(realAudit.summary.total >= cfg.minImages, `${cfg.slug} : ${realAudit.summary.total} rendus IA réels`);
    assert.ok(realAudit.summary.eligible >= cfg.minEligible, `${cfg.slug} : ${realAudit.summary.eligible} éligibles Porte E`);
    if (cfg.expectBlocked) {
      assert.ok(realAudit.summary.eligible < realAudit.summary.total, `${cfg.slug} : Porte E continue de bloquer les rendus non vérifiés/infidèles`);
    }

    // 2. Simulation Golden Set avec Bible persistante, ancres réelles du projet et recettes reproductibles
    const clone = JSON.parse(JSON.stringify(project));
    const refs = images.map(i => i.reference || i.file).filter(Boolean);
    const bible = AiPrompt.normalizeStyleBible({
      paletteName: cfg.paletteName,
      anchors: {
        exterior: refs[0] || `projects/${cfg.slug}/generated/images/facade.jpg`,
        interior: refs[refs.length - 1] || refs[0] || `projects/${cfg.slug}/generated/images/interieur.jpg`
      },
      seed: 424242
    });
    clone.styleBible = bible;
    const planVer = AiPrompt.planVersion(clone);
    const bibleVer = AiPrompt.styleBibleVersion(bible);
    assert.ok(clone.styleBible.paletteName, `${cfg.slug} possède une styleBible normalisée`);
    assert.ok(clone.styleBible.anchors.exterior, `${cfg.slug} déclare une ancre extérieure`);
    assert.ok(clone.styleBible.anchors.interior, `${cfg.slug} déclare une ancre intérieure`);

    const goldenImages = Array.from({ length: 7 }, (_, idx) => ({
      id: `photor-golden-${idx + 1}`,
      type: 'image',
      ai: true,
      file: `projects/${cfg.slug}/generated/images/photor-golden-${idx + 1}.png`,
      fidelity: { version: 2, verdict: 'faithful', score: 0.78 },
      recipe: {
        planVersion: planVer,
        styleBibleVersion: bibleVer,
        seed: AiPrompt.deterministicSeed(cfg.slug, `shot-${idx + 1}`, planVer, bible.seed)
      }
    }));

    const goldenAudit = AIEnhance.auditReproducibility({ images: goldenImages }, clone);
    assert.ok(goldenAudit.summary.total >= 7, `${cfg.slug} Golden Set : ${goldenAudit.summary.total} rendus IA`);
    assert.equal(goldenAudit.summary.eligible, goldenAudit.summary.total, `${cfg.slug} Golden Set : 100 % éligibles Porte E`);
    assert.equal(goldenAudit.summary.stalePlan, 0, `${cfg.slug} Golden Set : zéro rendu obsolète`);
    assert.equal(goldenAudit.summary.staleBible, 0, `${cfg.slug} Golden Set : zéro rendu hors Bible`);
    assert.equal(goldenAudit.summary.reproducible, goldenAudit.summary.total, `${cfg.slug} Golden Set : 100 % portent leur recette`);
  }
});
