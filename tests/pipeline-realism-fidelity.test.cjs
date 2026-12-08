const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const AiPrompt = require('../js/aiPrompt.js');
const FidelityCheck = require('../js/fidelityCheck.js');
const AIEnhance = require('../js/aiEnhance.js');
const PdfVectorExtract = require('../js/pdfVectorExtract.js');
const EditorAI = require('../js/editorAI.js');

const ROOT = path.join(__dirname, '..');

// ============================================================================
// LOT 1 : Anti-hallucination IA, passes structurelles, inventaire & ancre
// ============================================================================

test('Lot 1 — AiPrompt.build injecte le guide structurel, l’inventaire frustum, l’ancre de style et la consigne de ré-essai', () => {
  const { prompt, tags } = AiPrompt.build({
    kind: 'interior',
    room: { id: 'sejour', name: 'Séjour', floorType: 'parquet' },
    city: 'douala',
    hasStructuralGuide: true,
    hasStyleAnchor: true,
    anchorIndex: 3,
    inventory: {
      wallHeight: 2.9,
      windows: 1,
      bays: 1,
      doors: 2,
      columns: 1,
      blankWalls: 1,
      furnitureNames: ['Canapé', 'Table basse']
    },
    retryHint: 'CRITICAL GEOMETRIC CORRECTION: Keep the right bay glazed.'
  });

  assert.match(prompt, /reference image 2/i);
  assert.match(prompt, /ceiling height 2\.90 m/i);
  assert.match(prompt, /1 window, 1 large bay, 2 doors, 1 column/i);
  assert.match(prompt, /blank walls completely solid/i);
  assert.match(prompt, /reference image 3/i);
  assert.match(prompt, /CRITICAL GEOMETRIC CORRECTION: Keep the right bay glazed\./);
  assert.equal(tags.multiPass, true);
  assert.equal(tags.styleAnchor, true);
});

test('Lot 1 — FidelityCheck.compareStructuralGray valide un rendu aligné, bloque une ouverture murée et génère retryGuidance', () => {
  const W = 160, H = 90;
  // Carte d'arêtes structurelles pures (traits blancs 255 sur fond noir 0, comme renderStudio)
  const edges = new Float32Array(W * H).fill(0);
  const drawRect = (buf, x0, y0, w, h, val) => {
    for (let x = x0; x < x0 + w; x++) { buf[y0 * W + x] = val; buf[(y0 + h - 1) * W + x] = val; }
    for (let y = y0; y < y0 + h; y++) { buf[y * W + x0] = val; buf[y * W + (x0 + w - 1)] = val; }
  };
  // Plafond, sol, baie gauche et fenêtre droite
  for (let x = 0; x < W; x++) { edges[14 * W + x] = 255; edges[68 * W + x] = 255; }
  drawRect(edges, 16, 22, 36, 40, 255);
  drawRect(edges, 108, 24, 34, 34, 255);

  const synthAi = ({ keepRight = true, extraOblique = false } = {}) => {
    const g = new Float32Array(W * H).fill(205);
    for (let y = 0; y < 14; y++) for (let x = 0; x < W; x++) g[y * W + x] = 240;
    for (let y = 68; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = 115;
    for (let y = 22; y < 62; y++) for (let x = 16; x < 52; x++) g[y * W + x] = 52;
    if (keepRight) {
      for (let y = 24; y < 58; y++) for (let x = 108; x < 142; x++) g[y * W + x] = 56;
    }
    if (extraOblique) {
      for (let d = 0; d < 28; d++) {
        const x = 66 + d, y = 24 + d;
        for (let t = 0; t < 4; t++) g[y * W + Math.min(W - 1, x + t)] = 30;
      }
    }
    return g;
  };

  const projectedZones = {
    openings: [
      { type: 'bay', box: [16 / W, 22 / H, 52 / W, 62 / H] },
      { type: 'window', box: [108 / W, 24 / H, 142 / W, 58 / H] }
    ]
  };

  const good = FidelityCheck.compareStructuralGray(edges, synthAi({ keepRight: true }), W, H, { projectedZones });
  assert.equal(good.verdict, 'faithful', JSON.stringify(good));
  assert.equal(good.mode, 'structural');
  assert.equal(good.openingsAudit.checked, 2);
  assert.equal(good.openingsAudit.missingOpenings.length, 0);
  assert.equal(FidelityCheck.retryGuidance(good), '');

  const walled = FidelityCheck.compareStructuralGray(edges, synthAi({ keepRight: false }), W, H, { projectedZones });
  assert.notEqual(walled.verdict, 'faithful', JSON.stringify(walled));
  assert.ok(walled.openingsAudit.missingOpenings.length >= 1, 'Doit détecter l’ouverture droite murée');
  const guidance = FidelityCheck.retryGuidance(walled);
  assert.match(guidance, /CRITICAL GEOMETRIC CORRECTION/);
  assert.match(guidance, /window/i);
});

test('Lot 1 — AIEnhance.promptFor déduit l’inventaire du projet et sublimateWithAI joint les guides structurels', async () => {
  const project = {
    config: { wallHeight: 2.85 },
    rooms: [{ id: 'salon', name: 'Séjour', bounds: { xMin: 0, xMax: 6, zMin: 0, zMax: 5 }, floorType: 'parquet', level: 0 }],
    walls: [{
      from: [0, 0], to: [6, 0], level: 0, type: 'ext',
      openings: [{ type: 'bay', at: 3, w: 2.6, h: 2.15, sill: 0 }]
    }],
    columns: [],
    furniture: [{ name: 'Canapé', x: 3, z: 2.5, level: 0 }]
  };
  const built = AIEnhance.promptFor({ name: 'salon', exterior: false }, project, { hasStructuralGuide: true });
  assert.match(built.prompt, /1 large bay/i);
  assert.match(built.prompt, /reference image 2/i);
  assert.equal(built.room?.id, 'salon');

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  let capturedBody = null;
  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('api/ai/status')) {
      return { ok: true, json: async () => ({ configured: true }) };
    }
    if (u.includes('api/gallery/media')) {
      return { ok: true, json: async () => ({ renders: ['projects/demo/generated/renders/salon.jpg'], images: [] }) };
    }
    if (u.includes('salon.jpg')) {
      return {
        ok: true,
        blob: async () => new Blob([pngBytes], { type: 'image/png' }),
        arrayBuffer: async () => pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength),
        headers: { get: () => 'image/png' }
      };
    }
    if (u.includes('api/ai/images')) {
      capturedBody = JSON.parse(init.body);
      return { ok: true, json: async () => ({ data: [{ url: 'data:image/png;base64,iVBORw0KGgo=' }] }) };
    }
    if (u.includes('api/save-generated')) {
      return { ok: true, json: async () => ({ ok: true, file: 'projects/demo/generated/images/photor-salon.png' }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  const out = await AIEnhance.sublimateWithAI('demo', {
    project,
    fetch: mockFetch,
    confirm: () => true,
    structuralGuides: { salon: 'data:image/png;base64,BBB=' }
  });
  assert.equal(out.created.length, 1);
  assert.ok(capturedBody && Array.isArray(capturedBody.input_references));
  assert.equal(capturedBody.input_references.length, 2);
  assert.equal(capturedBody.input_references[1].image_url.url, 'data:image/png;base64,BBB=');
});

test('Lot 1 — aiStudioSuite.js utilise uniquement un modèle autorisé et renderStudio.js expose les passes structurelles', () => {
  const suiteSrc = fs.readFileSync(path.join(ROOT, 'js/aiStudioSuite.js'), 'utf8');
  assert.doesNotMatch(suiteSrc, /gemini-3\.1-flash-image-preview/);
  assert.match(suiteSrc, /google\/gemini-3\.1-flash-image/);

  const rsSrc = fs.readFileSync(path.join(ROOT, 'js/renderStudio.js'), 'utf8');
  for (const sym of ['applyArchitecturalCamera', 'captureStructuralPasses', 'computeFrustumInventory', 'customDepthMaterial.dispose()']) {
    assert.ok(rsSrc.includes(sym), `renderStudio.js doit contenir ${sym}`);
  }
});

// ============================================================================
// LOT 2 : Extraction vectorielle PDF -> 3D avancée
// ============================================================================

test('Lot 2 — PdfVectorExtract gère les arcs polylignes AutoCAD, murs scindés, baies, poteaux remplis, cotes HSP/allège et pièces en L', () => {
  const OPS = PdfVectorExtract.DEFAULT_OPS;
  const ppm = PdfVectorExtract.ptsPerMeterForDenominator(100);
  const pageH = 842;
  const toPdf = (xM, zM) => [40 + xM * ppm, pageH - (40 + zM * ppm)];
  const fnArray = [], argsArray = [];

  const addLine = (x1, z1, x2, z2) => {
    const [px1, py1] = toPdf(x1, z1), [px2, py2] = toPdf(x2, z2);
    fnArray.push(OPS.moveTo, OPS.lineTo, OPS.stroke);
    argsArray.push([px1, py1], [px2, py2], []);
  };
  const addWall = (x1, z1, x2, z2, thick = 0.20) => {
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
    const nx = (-dz / len) * (thick / 2), nz = (dx / len) * (thick / 2);
    addLine(x1 + nx, z1 + nz, x2 + nx, z2 + nz);
    addLine(x1 - nx, z1 - nz, x2 - nx, z2 - nz);
  };
  const addWindow = (x1, z1, x2, z2) => {
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
    const nx = -dz / len, nz = dx / len;
    for (const off of [-0.03, 0, 0.03]) addLine(x1 + nx * off, z1 + nz * off, x2 + nx * off, z2 + nz * off);
  };
  // Arc de porte polyligne (12 petits segments droits comme AutoCAD/Revit)
  const addPolylineDoorArc = (hx, hz, r, a0, a1, steps = 12) => {
    for (let i = 0; i < steps; i++) {
      const t0 = a0 + (a1 - a0) * (i / steps);
      const t1 = a0 + (a1 - a0) * ((i + 1) / steps);
      addLine(hx + r * Math.cos(t0), hz + r * Math.sin(t0), hx + r * Math.cos(t1), hz + r * Math.sin(t1));
    }
    addLine(hx, hz, hx + r * Math.cos(a1), hz + r * Math.sin(a1));
  };
  // Poteau carré rempli (0.30 × 0.30 m)
  const addFilledColumn = (cx, cz, size) => {
    const [px, py] = toPdf(cx - size / 2, cz + size / 2);
    fnArray.push(OPS.rectangle, OPS.fill);
    argsArray.push([px, py, size * ppm, size * ppm], []);
  };

  // Contour en L (Séjour en L : [0,0]→[8,0]→[8,4]→[4,4]→[4,7]→[0,7]→[0,0])
  // Mur Nord volontairement scindé en deux morceaux colinéaires (0..3.98 et 4.02..8) pour tester la soudure
  addWall(0, 0, 3.98, 0, 0.20);
  addWall(4.02, 0, 8, 0, 0.20);
  addWall(8, 0, 8, 4, 0.20);
  addWall(8, 4, 4, 4, 0.20);
  addWall(4, 4, 4, 7, 0.20);
  addWall(4, 7, 0, 7, 0.20);
  addWall(0, 7, 0, 0, 0.20);

  // Baie vitrée large de 2.60 m sur le mur Nord (doit devenir type 'bay')
  addWindow(1.2, 0, 3.8, 0);
  // Fenêtre de 1.40 m sur le mur Est avec annotation texte « 140x135 Allège 0,85 »
  addWindow(8, 1.3, 8, 2.7);
  // Porte polyligne AutoCAD 0.90 m sur le mur Ouest
  addPolylineDoorArc(0, 5.0, 0.90, -Math.PI / 2, 0, 12);
  // Poteau intérieur rempli à (4, 2)
  addFilledColumn(4.0, 2.0, 0.30);

  const textItem = (str, xM, zM) => {
    const [px, py] = toPdf(xM, zM);
    return { str, transform: [10, 0, 0, 10, px, py] };
  };
  const textContent = {
    items: [
      textItem('Échelle 1/100', 1, 8.2),
      textItem('HSP 2,95 m', 5, 8.2),
      textItem('Grand Séjour', 2.0, 2.0),
      textItem('140x135', 7.8, 2.0),
      textItem('Allège 0,85', 7.8, 2.25)
    ]
  };

  const confirmedScale = PdfVectorExtract.confirmScale({
    detectedDenominator: 100,
    witnessPdfPoints: 8 * ppm,
    witnessRealMeters: 8
  });
  const res = PdfVectorExtract.extract({
    operatorList: { fnArray, argsArray },
    textContent,
    pageHeightPt: pageH,
    confirmedScale
  });

  assert.equal(res.ok, true);
  assert.equal(res.walls.length, 6, 'Les deux tronçons colinéaires du mur Nord doivent fusionner en un seul mur (6 murs au total pour le L)');
  assert.equal(res.detectedWallHeight, 2.95, 'HSP 2,95 m doit être détectée');
  assert.ok(res.columns.length >= 1, 'Le poteau rempli 30×30 cm doit être extrait');
  assert.ok(res.doors.length >= 1, 'L’arc de porte polyligne AutoCAD doit être détecté');
  assert.ok(res.windows.some(w => w.type === 'bay' && w.w >= 2.4), 'La grande ouverture de 2,60 m doit être classée en bay');
  const eastWin = res.windows.find(w => w.type === 'window');
  assert.ok(eastWin, 'La fenêtre Est doit être détectée');
  assert.ok(Math.abs(eastWin.h - 1.35) < 0.05, `Hauteur annotée 1.35 m attendue, reçu ${eastWin.h}`);
  assert.ok(Math.abs(eastWin.sill - 0.85) < 0.05, `Allège annotée 0.85 m attendue, reçu ${eastWin.sill}`);

  const room = res.rooms.find(r => /Grand Séjour/i.test(r.name));
  assert.ok(room && Array.isArray(room.polygon) && room.polygon.length === 6, `La pièce en L doit avoir un polygone exact à 6 sommets, reçu ${room && room.polygon && room.polygon.length}`);
  assert.ok(Math.abs(room.area - 44) < 1.0, `Aire du L (8×4 + 4×3 = 44 m²) attendue, reçu ${room.area}`);

  // Vérifier la propagation vers EditorAI.vectorToProposal
  const { out: proposal } = EditorAI.vectorToProposal(res);
  assert.equal(proposal.detectedWallHeight, 2.95);
  assert.ok(proposal.columns && proposal.columns.length >= 1);
  assert.ok(proposal.walls.some(w => (w.openings || []).some(o => o.type === 'bay')));
  assert.ok(proposal.rooms.some(r => Array.isArray(r.polygon) && r.polygon.length === 6));
});

// ============================================================================
// LOT 3 : Moteur Three.js interne (PBR 1024/512, AO murs, vitrages, PMREM, bounce)
// ============================================================================

test('Lot 3 — scene.js et realism.js intègrent les améliorations PBR déterministes, AO murale, appuis et IBL tropicale', () => {
  const sceneSrc = fs.readFileSync(path.join(ROOT, 'js/scene.js'), 'utf8');
  assert.match(sceneSrc, /const S = 1024;/);
  assert.match(sceneSrc, /const size = 512;/);
  assert.match(sceneSrc, /applyWallContactAO\(/);
  assert.match(sceneSrc, /onBeforeCompile/);
  assert.match(sceneSrc, /this\.sillMaterial\b/);
  assert.match(sceneSrc, /isGlass:\s*true/);
  const wallTexMatch = sceneSrc.match(/getWallTexture\(\)\s*\{[\s\S]*?return tex;\s*\}/);
  assert.ok(wallTexMatch, 'getWallTexture doit être présent');
  const wallTexCodeOnly = wallTexMatch[0].replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(wallTexCodeOnly, /Math\.random\(/, 'getWallTexture ne doit plus utiliser Math.random()');

  const realismSrc = fs.readFileSync(path.join(ROOT, 'js/realism.js'), 'utf8');
  assert.match(realismSrc, /createWindowBounceLights/);
  assert.match(realismSrc, /windowBounceLights/);
  assert.match(realismSrc, /skyGradientColors/);
  // Une ShaderMaterial brute dans PMREMGenerator.fromScene (Three r128) noircit tous les matériaux PBR.
  const envSetup = realismSrc.match(/P\.setupEnvironment = function \(\) \{[\s\S]*?\n  \};/);
  assert.ok(envSetup, 'setupEnvironment doit être présent');
  assert.doesNotMatch(envSetup[0], /new THREE\.ShaderMaterial/);
});

test('Ciel d’environnement : dégradé zénith → horizon → sol, sans valeur invalide', () => {
  global.HouseScene = function HouseScene() {};
  global.THREE = global.THREE || require('../assets/vendor/three/three.min.js');
  delete require.cache[require.resolve('../js/realism.js')];
  require('../js/realism.js');
  const colors = HouseScene.prototype.skyGradientColors(new Float32Array([0, 24, 0, 24, 0, 0, 0, -24, 0, 0, 0, 0]));
  assert.ok(colors.every(Number.isFinite), 'aucun NaN, même pour un sommet à l’origine');
  const at = i => [...colors.slice(i * 3, i * 3 + 3)].map(v => Math.round(v * 255));
  assert.deepEqual(at(0), [0x6b, 0x9b, 0xd1]); // zénith
  assert.deepEqual(at(1), [0xf6, 0xea, 0xd6]); // horizon
  assert.deepEqual(at(2), [0xb8, 0x9f, 0x7d]); // sol
});
