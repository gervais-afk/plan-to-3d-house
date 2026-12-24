/**
 * Tests UI/UX/IHM — Finition éditoriale :
 *  - Modale de confirmation éditoriale (js/confirmDialog.js) + disparition de confirm() natif
 *  - Zéro emoji décoratif dans les pages HTML et modules UI actifs
 *  - Fenêtre Estimation structurée en 4 onglets + bandeau récapitulatif + barre d'état métriques
 *  - Sélecteur Clair / Sombre / Auto (js/themeToggle.js) + jetons :root[data-scheme="dark"]
 *  - Minimap 3D alignée sur la palette éditoriale (zéro teal/Tailwind)
 *  - Indicateur « Confort tropical » sur accueil.html
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const ConfirmDialog = require('../js/confirmDialog.js');
const ThemeToggle = require('../js/themeToggle.js');
const Contrast = require('../js/contrast.js');

const DECORATIVE_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u26A0\u2705\u274C\u2728\u270D\u2696\u23F3\u26A1]/u;

test('ConfirmDialog expose ask() et toast() et est autorisé dans le portail privé', () => {
  assert.equal(typeof ConfirmDialog.ask, 'function');
  assert.equal(typeof ConfirmDialog.toast, 'function');

  const portalServer = read('server/privatePortal.js');
  assert.match(portalServer, /'js\/confirmDialog\.js'/);
  assert.match(portalServer, /'js\/themeToggle\.js'/);

  const workspace = read('js/scriptManifest.js');
  assert.match(workspace, /'confirmDialog'/);
});

test('Plus aucun appel natif confirm() dans portal.js, clientDecisions.js, editor.js et editorAdvanced.js', () => {
  for (const rel of ['js/portal.js', 'js/clientDecisions.js', 'js/editor.js', 'js/editorAdvanced.js']) {
    const src = read(rel);
    assert.equal(/\bconfirm\s*\(/.test(src), false, `confirm() natif restant dans ${rel}`);
    assert.match(src, /ConfirmDialog\.ask\(/, `${rel} doit utiliser ConfirmDialog.ask()`);
  }
});

test('Zéro emoji décoratif dans les pages HTML et les modules UI actifs', () => {
  const files = [
    'accueil.html',
    'index.html',
    'studio.html',
    'editor.html',
    'portal.html',
    'js/editorAdvanced.js',
    'js/editorPremium.js',
    'js/architectCopilot.js',
    'js/aiStudioSuite.js',
    'js/aiAssistant.js'
  ];
  for (const rel of files) {
    const src = read(rel);
    const match = src.match(DECORATIVE_EMOJI_RE);
    assert.equal(match, null, `Emoji décoratif détecté dans ${rel} : ${match ? match[0] : ''}`);
  }
});

test('Fenêtre Estimation structurée en 4 onglets accessibles + bandeau récapitulatif + métriques barre d’état', () => {
  const editorHtml = read('editor.html');
  assert.match(editorHtml, /id="est-summary-strip"/);
  assert.match(editorHtml, /role="tablist"[^>]*aria-label="Sections de l’estimation"/);
  for (const id of ['est-tab-works', 'est-tab-phases', 'est-tab-prices', 'est-tab-promoter', 'est-panel-prices', 'est-panel-works', 'est-panel-phases', 'est-panel-promoter', 'est-phases-result', 'ed-status-metrics']) {
    assert.ok(editorHtml.includes(`id="${id}"`), `élément manquant dans editor.html : #${id}`);
  }

  const estimateJs = read('js/editorEstimate.js');
  assert.match(estimateJs, /function renderSummary/);
  assert.match(estimateJs, /function setEstTab/);
  assert.match(estimateJs, /ArrowRight/);

  const editorJs = read('js/editor.js');
  assert.match(editorJs, /function updateStatusMetrics/);
  assert.match(read('js/editorSave.js'), /state\.dataset\.state\s*=/, 'l’état d’enregistrement est exposé (js/editorSave.js)');
});

test('Sélecteur d’apparence (Auto / Clair / Sombre) et contrastes AA préservés dans tokens.css', () => {
  assert.deepEqual(ThemeToggle.MODES, ['auto', 'light', 'dark']);
  assert.equal(ThemeToggle.normalize('dark'), 'dark');
  assert.equal(ThemeToggle.normalize('light'), 'light');
  assert.equal(ThemeToggle.normalize('unknown'), 'auto');
  assert.equal(ThemeToggle.isEffectiveDark('dark'), true);
  assert.equal(ThemeToggle.isEffectiveDark('light'), false);

  const tokensCss = read('css/tokens.css');
  assert.match(tokensCss, /:root\[data-scheme="dark"\]\s*\{/);
  assert.match(tokensCss, /:root\[data-scheme="light"\]\s*\{/);

  // Contrast.extractSchemes doit continuer à parser clair et sombre et passer les couples AA.
  const schemes = Contrast.extractSchemes(tokensCss);
  const pairRatio = (t, fg, bg) => Contrast.ratio(Contrast.parseColor(t[fg]), Contrast.parseColor(t[bg]));
  for (const mode of ['light', 'dark']) {
    const t = schemes[mode];
    assert.ok(pairRatio(t, '--ink', '--paper') >= Contrast.AA_TEXT, `${mode}: ink/paper AA`);
    assert.ok(pairRatio(t, '--muted', '--paper') >= Contrast.AA_TEXT, `${mode}: muted/paper AA`);
    assert.ok(pairRatio(t, '--accent-ink', '--paper') >= Contrast.AA_TEXT, `${mode}: accent-ink/paper AA`);
    assert.ok(pairRatio(t, '--danger', '--paper') >= Contrast.AA_TEXT, `${mode}: danger/paper AA`);
  }

  assert.match(read('accueil.html'), /js\/themeToggle\.js/);
  assert.match(read('portal.html'), /js\/themeToggle\.js/);
  assert.match(read('portal.html'), /js\/confirmDialog\.js/);
});

test('Minimap 3D harmonisée sur les jetons éditoriaux (zéro teal / Tailwind) et confort tropical sur accueil.html', () => {
  const minimap = read('js/minimap.js');
  assert.equal(/#17796e|#111827|#6b7280|#5aa7c7|rgba\(23,\s*121,\s*110/i.test(minimap), false, 'anciennes couleurs en dur retirées de minimap.js');
  assert.match(minimap, /getComputedStyle/);
  assert.match(minimap, /--accent/);
  assert.match(minimap, /handleHover/);

  const homeJs = read('js/home.js');
  assert.match(homeJs, /BioclimaticAudit/);
  assert.match(homeJs, /Confort tropical/);
});
