// Mini DOM pour exécuter sous Node des scripts qui construisent leur interface par createElement
// (assistant IA : aucun innerHTML). Couvre l'arbre, les classes, data-*, styles, attributs, événements
// et des sélecteurs simples (#id, .classe, balise, [attr], [attr="v"], combinés et séparés par des virgules ou espaces).
class MiniNode {
  constructor(doc) { this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; }
  get parentElement() { return this.parentNode instanceof MiniElement ? this.parentNode : null; }
  get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
  set textContent(value) { this.childNodes.forEach(n => { n.parentNode = null; }); this.childNodes = []; if (value !== '' && value != null) this.append(String(value)); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() { const s = this.parentNode?.childNodes; return s ? s[s.indexOf(this) + 1] || null : null; }
  _adopt(node) {
    if (typeof node === 'string' || typeof node === 'number') node = this.ownerDocument.createTextNode(String(node));
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    return node;
  }
  /** Un fragment s'insère par ses enfants. */
  _expand(nodes) { return nodes.flatMap(n => (n instanceof MiniElement && n.tagName === '#FRAGMENT') ? n.childNodes.splice(0) : [n]); }
  append(...nodes) { for (const n of this._expand(nodes)) this.childNodes.push(this._adopt(n)); }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) { this.childNodes.unshift(...this._expand(nodes).map(n => this._adopt(n))); }
  insertBefore(node, ref) {
    if (!ref) return this.appendChild(node);
    for (const n of this._expand([node])) this.childNodes.splice(this.childNodes.indexOf(ref), 0, this._adopt(n));
    return node;
  }
  removeChild(node) { const i = this.childNodes.indexOf(node); if (i >= 0) this.childNodes.splice(i, 1); node.parentNode = null; return node; }
  replaceChildren(...nodes) { this.childNodes.forEach(n => { n.parentNode = null; }); this.childNodes = []; this.append(...nodes); }
  remove() { this.parentNode?.removeChild(this); }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
}

class MiniText extends MiniNode {
  constructor(doc, data) { super(doc); this.nodeType = 3; this.data = String(data); }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}

const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

class MiniElement extends MiniNode {
  constructor(doc, tag) {
    super(doc);
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.attributes = {};
    this.dataset = {};
    this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
    this._listeners = {};
    this.hidden = false; this.disabled = false; this.value = ''; this.checked = false;
    this.scrollTop = 0; this.scrollHeight = 0; this.offsetWidth = 320; this.offsetHeight = 480;
    const classes = new Set();
    this.classList = {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      toggle: (c, force) => { const on = force === undefined ? !classes.has(c) : Boolean(force); on ? classes.add(c) : classes.delete(c); return on; },
      contains: c => classes.has(c),
      get length() { return classes.size; },
      toString: () => [...classes].join(' ')
    };
    this._classes = classes;
  }
  get className() { return [...this._classes].join(' '); }
  set className(v) { this._classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => this._classes.add(c)); }
  get id() { return this.attributes.id || ''; }
  set id(v) { this.attributes.id = String(v); }
  get children() { return this.childNodes.filter(n => n instanceof MiniElement); }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get innerText() { return this.textContent; }
  set innerText(v) { this.textContent = v; }
  setAttribute(k, v) {
    v = String(v);
    if (k === 'class') this.className = v;
    else if (k.startsWith('data-')) this.dataset[camel(k.slice(5))] = v;
    else this.attributes[k] = v;
  }
  getAttribute(k) {
    if (k === 'class') return this.className || null;
    if (k.startsWith('data-')) return this.dataset[camel(k.slice(5))] ?? null;
    return k in this.attributes ? this.attributes[k] : null;
  }
  hasAttribute(k) { return this.getAttribute(k) !== null; }
  removeAttribute(k) { if (k.startsWith('data-')) delete this.dataset[camel(k.slice(5))]; else delete this.attributes[k]; }
  toggleAttribute(k, force) { const on = force === undefined ? !this.hasAttribute(k) : force; on ? this.setAttribute(k, '') : this.removeAttribute(k); return on; }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this._listeners[type] = (this._listeners[type] || []).filter(f => f !== fn); }
  dispatchEvent(event) {
    event.target ||= this;
    for (let el = this; el; el = el.parentNode) {
      event.currentTarget = el;
      for (const fn of [...(el._listeners?.[event.type] || [])]) fn.call(el, event);
      if (event._stopped || !event.bubbles) break;
    }
    return !event.defaultPrevented;
  }
  click() { if (!this.disabled) this.dispatchEvent(this.ownerDocument.createEvent('click', { bubbles: true })); }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  select() {}
  scrollIntoView() {}
  scrollTo() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  getBoundingClientRect() { return { left: 0, top: 0, right: this.offsetWidth, bottom: this.offsetHeight, width: this.offsetWidth, height: this.offsetHeight, x: 0, y: 0 }; }
  matches(selector) { return selector.split(',').some(s => matchCompound(this, s.trim())); }
  closest(selector) { for (let el = this; el instanceof MiniElement; el = el.parentNode) if (el.matches(selector)) return el; return null; }
  querySelectorAll(selector) {
    const out = [];
    const walk = node => { for (const c of node.children) { if (matchSelector(c, selector)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getContext() { return null; }
  toDataURL() { return 'data:image/png;base64,'; }
}

/** Un sélecteur composé (sans espace) : balise, #id, .classe, [attr], [attr="v"], :not(...) ignoré. */
function matchCompound(el, sel) {
  if (!sel) return false;
  sel = sel.replace(/:not\([^)]*\)/g, '').replace(/:[a-z-]+(\([^)]*\))?/g, '');
  const tag = /^[a-z][a-z0-9-]*/i.exec(sel);
  if (tag && el.tagName !== tag[0].toUpperCase()) return false;
  for (const [, kind, name] of sel.matchAll(/([#.])([\w-]+)/g)) {
    if (kind === '#' && el.id !== name) return false;
    if (kind === '.' && !el.classList.contains(name)) return false;
  }
  for (const [, name, value] of sel.matchAll(/\[([\w-]+)(?:[~^$*|]?="?([^"\]]*)"?)?\]/g)) {
    const actual = el.getAttribute(name);
    if (actual === null) return false;
    if (value !== undefined && actual !== value) return false;
  }
  return true;
}
/** Liste de sélecteurs (virgules), descendants séparés par des espaces (le « > » est traité comme descendant). */
function matchSelector(el, selector) {
  return selector.split(',').some(group => {
    const parts = group.trim().replace(/\s*>\s*/g, ' ').split(/\s+/).filter(Boolean);
    if (!parts.length || !matchCompound(el, parts[parts.length - 1])) return false;
    let node = el.parentNode, i = parts.length - 2;
    while (i >= 0 && node instanceof MiniElement) { if (matchCompound(node, parts[i])) i--; node = node.parentNode; }
    return i < 0;
  });
}

function createMiniDocument() {
  const doc = {
    readyState: 'complete',
    _listeners: {},
    createElement: tag => new MiniElement(doc, tag),
    createElementNS: (_, tag) => new MiniElement(doc, tag),
    createTextNode: text => new MiniText(doc, text),
    createDocumentFragment: () => new MiniElement(doc, '#fragment'),
    createEvent: (type, init = {}) => ({
      type, bubbles: Boolean(init.bubbles), defaultPrevented: false, target: null, ...init,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this._stopped = true; }, stopImmediatePropagation() { this._stopped = true; }
    }),
    addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { this._listeners[type] = (this._listeners[type] || []).filter(f => f !== fn); },
    dispatchEvent(event) { for (const fn of [...(this._listeners[event.type] || [])]) fn(event); return !event.defaultPrevented; },
    getElementById: id => doc.documentElement.querySelector(`#${id}`),
    querySelector: s => doc.documentElement.querySelector(s),
    querySelectorAll: s => doc.documentElement.querySelectorAll(s)
  };
  doc.documentElement = new MiniElement(doc, 'html');
  doc.head = new MiniElement(doc, 'head');
  doc.body = new MiniElement(doc, 'body');
  doc.documentElement.append(doc.head, doc.body);
  doc.activeElement = doc.body;
  return doc;
}

module.exports = { createMiniDocument, MiniElement, matchSelector };
