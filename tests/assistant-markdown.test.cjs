// Rendu Markdown sûr de l'assistant (js/assistantMarkdown.js) : le texte du modèle ne devient jamais du HTML.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const M = require('../js/assistantMarkdown.js');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

// DOM minimal : createElement / createTextNode / append / textContent, sérialisé en HTML échappé.
function makeDocument() {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  class Text { constructor(t) { this.data = String(t); } get html() { return esc(this.data); } }
  class El {
    constructor(tag) { this.tag = tag.toLowerCase(); this.childNodes = []; this.attrs = {}; this.className = ''; }
    append(...nodes) { this.childNodes.push(...nodes.map(n => typeof n === 'string' ? new Text(n) : n)); }
    replaceChildren(...nodes) { this.childNodes = []; this.append(...nodes); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    get lastElementChild() { return [...this.childNodes].reverse().find(n => n instanceof El) || null; }
    set textContent(v) { this.childNodes = [new Text(v)]; }
    get html() {
      const attrs = { ...this.attrs, ...(this.className ? { class: this.className } : {}) };
      const a = Object.keys(attrs).sort().map(k => ` ${k}="${esc(attrs[k])}"`).join('');
      return `<${this.tag}${a}>${this.childNodes.map(n => n.html).join('')}</${this.tag}>`;
    }
    elements() { return this.childNodes.filter(n => n instanceof El).flatMap(n => [n, ...n.elements()]); }
  }
  return { createElement: t => new El(t), createTextNode: t => new Text(t) };
}
const doc = makeDocument();
function html(text, streaming = false) {
  const box = doc.createElement('div');
  M.render(box, text, { streaming, doc });
  const elements = box.elements();
  return { html: box.html, tags: elements.map(e => e.tag), attrs: elements.flatMap(e => Object.keys(e.attrs)) };
}

test('Injection : balises, attributs d’événement et liens restent du texte', () => {
  const cases = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">clic</a>',
    '[lien](javascript:alert(1))',
    '**<b onmouseover=alert(1)>gras</b>**',
    '- <iframe src="https://exemple.test"></iframe>',
    '# <svg onload=alert(1)>'
  ];
  for (const text of cases) {
    const { html: out, tags, attrs } = html(text);
    assert.ok(tags.every(t => ['p', 'ul', 'li', 'strong'].includes(t)), `${text} → seulement p, ul, li, strong (${tags})`);
    assert.doesNotMatch(out, /<(script|img|a|iframe|svg|b)\b/i, `${text} ne crée aucune balise active`);
    assert.deepEqual(attrs, [], `${text} ne crée aucun attribut`);
  }
  assert.equal(html('<script>alert(1)</script>').html, '<div><p>&lt;script&gt;alert(1)&lt;/script&gt;</p></div>');
});

test('Structure : paragraphes, titres, gras et listes', () => {
  assert.equal(html('# Titre\nTexte **important** ici').html,
    '<div><p><strong>Titre</strong></p><p>Texte <strong>important</strong> ici</p></div>');
  assert.equal(html('- un\n* deux\n• trois\n12. quatre').html,
    '<div><ul><li>un</li><li>deux</li><li>trois</li><li>quatre</li></ul></div>');
  assert.equal(html('- a\n\n- b').html, '<div><ul><li>a</li></ul><ul><li>b</li></ul></div>', 'une ligne vide coupe la liste');
  assert.equal(html('- a\npara\n- b').html, '<div><ul><li>a</li></ul><p>para</p><ul><li>b</li></ul></div>');
  assert.equal(html('##### cinq dièses\n#collé\n-collé\n1) non').html,
    '<div><p>##### cinq dièses</p><p>#collé</p><p>-collé</p><p>1) non</p></div>', 'seuls # à #### suivis d’un espace sont des titres');
  assert.equal(html('a\r\nb').html, '<div><p>a</p><p>b</p></div>', 'fins de ligne Windows');
  assert.equal(html('** pas fermé').html, '<div><p>** pas fermé</p></div>');
});

test('Flux en cours : curseur à la fin du dernier bloc, ou seul si le texte est vide', () => {
  assert.equal(html('- a\n- b', true).html,
    '<div><ul><li>a</li><li>b</li><span aria-hidden="true" class="ai-chat-cursor"></span></ul></div>');
  assert.equal(html('', true).html, '<div><span aria-hidden="true" class="ai-chat-cursor"></span></div>');
});

test('parse() décrit le texte sans DOM', () => {
  assert.deepEqual(M.parse('## Plan\n- **RDC** : 120 m²\nFin'), [
    { type: 'heading', text: 'Plan' },
    { type: 'list', items: [[{ text: 'RDC', bold: true }, { text: ' : 120 m²', bold: false }]] },
    { type: 'paragraph', parts: [{ text: 'Fin', bold: false }] }
  ]);
  assert.deepEqual(M.parse(null), []);
});

test('Câblage : l’assistant délègue au module, chargé partout avant lui et servi aux invités du portail', () => {
  const assistant = read('js/aiAssistant.js');
  assert.match(assistant, /AssistantMarkdown\.render\(/);
  assert.doesNotMatch(assistant, /\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/, 'aucun HTML brut dans l’assistant');
  for (const page of ['accueil.html', 'index.html', 'studio.html', 'editor.html']) {
    const src = read(page);
    const md = src.indexOf('js/assistantMarkdown.js'), ai = src.indexOf('js/aiAssistant.js');
    assert.ok(md > 0 && md < ai, `${page} charge assistantMarkdown.js avant aiAssistant.js`);
  }
  assert.match(read('server/privatePortal.js'), /'js\/assistantMarkdown\.js'/, 'sinon l’assistant casse dans le portail client');
});

test('Code en ligne : rendu en <code>, contenu jamais interprété', () => {
  assert.equal(html('Version `sb-3` · plan `p-12`').html,
    '<div><p>Version <code>sb-3</code> · plan <code>p-12</code></p></div>');
  assert.equal(html('`**pas gras**` et `<b onclick="x()">x</b>`').html,
    '<div><p><code>**pas gras**</code> et <code>&lt;b onclick=&quot;x()&quot;&gt;x&lt;/b&gt;</code></p></div>');
  assert.equal(html('- **HSP** : `2,80 m` **ok**').html,
    '<div><ul><li><strong>HSP</strong> : <code>2,80 m</code> <strong>ok</strong></li></ul></div>');
  assert.equal(html('`pas fermé').html, '<div><p>`pas fermé</p></div>');
  assert.equal(html('rien `` ici').html, '<div><p>rien `` ici</p></div>', 'code vide : texte tel quel');
  assert.deepEqual(M.parse('a `b`'), [{ type: 'paragraph', parts: [{ text: 'a ', bold: false }, { text: 'b', bold: false, code: true }] }]);
});

test('Titres : le gras du modèle (« ## **Synthèse** ») ne laisse pas d’astérisques', () => {
  assert.equal(html('## **Synthèse** du `plan`').html, '<div><p><strong>Synthèse du plan</strong></p></div>');
});

test('toPlainText : texte à lire à voix haute, sans marques Markdown', () => {
  assert.equal(M.toPlainText('## **Synthèse**\n- **RDC** : 120 m²\n- Version `sb-3`\n\n12. Fin **ok**'),
    'Synthèse\nRDC : 120 m²\nVersion sb-3\nFin ok');
  assert.equal(M.toPlainText('Prix : 3 * 4 = 12'), 'Prix : 3 * 4 = 12', 'une étoile seule n’est pas du Markdown');
  assert.equal(M.toPlainText(null), '');
});
