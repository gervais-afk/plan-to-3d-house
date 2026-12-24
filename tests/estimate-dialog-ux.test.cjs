const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const editor = read('editor.html');
const editorCss = read('css/editor.css');
const polishCss = read('css/polish.css');
const estimateJs = read('js/editorEstimate.js');
const inputJs = read('js/editorInput.js');
const tokensCss = read('css/tokens.css');

function tokenColor(name) {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(tokensCss);
  assert.ok(match, `Token --${name} introuvable ou non hexadécimal`);
  return match[1];
}

function relativeLuminance(hex) {
  const rgb = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  const linear = rgb.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const values = [relativeLuminance(foreground), relativeLuminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test('Le corps de la boîte d’estimation seul défile ; récapitulatif, onglets et actions restent hors de la zone', () => {
  const bodyStart = editor.indexOf('<div class="ed-est-body">', editor.indexOf('id="dlg-estimate"'));
  const formStart = editor.indexOf('<form id="est-form">', bodyStart);
  const formEnd = editor.indexOf('</form>', formStart);
  const promoter = editor.indexOf('id="est-panel-promoter"', formEnd);
  assert.ok(bodyStart > editor.indexOf('class="ed-est-tabs"'));
  assert.ok(formStart > bodyStart && formEnd > formStart);
  assert.ok(promoter > formEnd);
  assert.match(editor.slice(promoter), /<\/section>\s*<\/div>\s*<div class="ed-dialog-actions">/);
  assert.match(editorCss, /\.ed-est-body\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(editorCss, /\.ed-estimate\[open\]\s*\{\s*display:\s*flex/s);
  assert.match(polishCss, /\.ed-est-summary\s*\{\s*position:\s*static/s);
});

test('Les actions du pied se replient et les champs prix sont empilés sur petits écrans', () => {
  assert.match(editorCss, /\.ed-estimate \.ed-dialog-actions\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
  assert.match(editorCss, /\.ed-estimate \.ed-dialog-actions button\s*\{[^}]*min-height:\s*var\(--target\)/s);
  assert.match(polishCss, /@media\s*\(max-width:\s*640px\)[\s\S]*?\.ed-estimate \.ed-dialog-actions\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(polishCss, /\.ed-estimate \.ed-est-group \.ed-field\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(polishCss, /\.ed-estimate \.ed-est-tabs\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(polishCss, /\.ed-estimate \.ed-est-group \.ed-field label\s*\{[^}]*white-space:\s*normal/s);
  assert.match(editorCss, /\.ed-estimate\s*\{[^}]*width:\s*min\(820px,\s*calc\(100vw - 32px\)\)/s);
});

test('Sur petit écran, le dialogue peut défiler et le corps conserve une hauteur utile', () => {
  assert.match(polishCss, /@media\s*\(max-width:\s*640px\)[\s\S]*?#dlg-estimate\[open\]\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(polishCss, /#dlg-estimate \.ed-est-body\s*\{[^}]*min-height:\s*min\(45dvh,\s*360px\)/s);
  assert.match(polishCss, /#dlg-estimate \.ed-est-body\s*\{[^}]*overflow:\s*visible/s);
});

test('Le delta de scénario est un bloc lisible, coloré par état et contenu via textContent', () => {
  assert.match(estimateJs, /'ed-est-delta'/);
  assert.match(estimateJs, /deltaNote\.classList\.add\(delta < 0 \? 'is-saving'/);
  assert.match(editorCss, /\.ed-est-delta\s*\{[^}]*display:\s*block/s);
  assert.match(editorCss, /\.ed-est-delta\.is-saving\s*\{\s*color:\s*var\(--success\)/);
  assert.match(editorCss, /\.ed-est-delta\.is-increase\s*\{\s*color:\s*var\(--warning\)/);
  assert.match(estimateJs, /element\.textContent\s*=\s*String\(text\)/);
});

test('Le montant du bordereau garde FCFA avec le chiffre et le menu export s’ancre dans le viewport', () => {
  assert.match(estimateJs, /h\('strong', \{ class: 'tabular' \}, fmt\(item\.cost\)\)/);
  assert.doesNotMatch(estimateJs, /innerHTML/);
  assert.match(editorCss, /\.ed-est-materials li > strong\.tabular\s*\{[^}]*white-space:\s*nowrap/s);
  assert.match(editorCss, /\.ed-menu-right \.ed-menu-panel\s*\{[^}]*position:\s*fixed/s);
  assert.match(editorCss, /inset-inline:\s*12px/);
  assert.match(inputJs, /positionExportsPanel/);
  assert.match(inputJs, /--ed-menu-top/);
});

test('Les états du delta respectent le contraste AA sur la surface des cartes', () => {
  const surface = tokenColor('surface');
  for (const token of ['success', 'warning', 'muted']) {
    assert.ok(contrastRatio(tokenColor(token), surface) >= 4.5, `--${token} sous 4,5:1 sur --surface`);
  }
});

test('Les styles ajoutés ne codent aucune couleur hors tokens', () => {
  const relevant = `${editorCss.slice(editorCss.indexOf('.ed-estimate {'), editorCss.indexOf('.ed-estimate h4'))}\n${polishCss.slice(polishCss.indexOf('.ed-est-summary {'), polishCss.indexOf('@media (prefers-reduced-motion: reduce)', polishCss.indexOf('.ed-est-summary {')))}`;
  assert.doesNotMatch(relevant, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(relevant, /rgba?\(/i);
});
