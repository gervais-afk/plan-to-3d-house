// Harnais de l'éditeur : exécute le vrai js/editor.js sous Node (node:vm) avec un mini DOM,
// pour tester son comportement par window.EditorAPI, la souris et le clavier, sans navigateur.
// Sert de filet de sécurité avant de découper editor.js (voir tests/editor-behaviour.test.cjs).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');

/** Modules js/editor*.js chargés avant editor.js selon le manifeste (sauf editorLive3d, vue 3D). */
function editorModules() {
  const { editor } = require('../../js/scriptManifest.js').groups;
  return editor.slice(0, editor.indexOf('js/editor.js')).filter(src => /^js\/editor(?!Live3d)[A-Z]\w*\.js$/.test(src));
}
const PdfIdentity = require('../../js/pdfIdentity.js');
const CostEstimate = require('../../js/costEstimate.js');
const Habitability = require('../../js/habitability.js');

/** Mini DOM suffisant pour exécuter js/editor.js dans node:vm sans navigateur. */
function createEditorSandbox({ realHouseAuto = false, furniture2d = false, panelDom = false, inputDom = false } = {}) {
  const byId = new Map();

  function parseHtmlControls(html, container) {
    container._children = [];
    container._controls = [];
    container._missingNodes = [];

    const missingMatch = /<div[^>]*data-pdf-missing[^>]*>([\s\S]*?)<\/div>/i.exec(html);
    if (missingMatch) {
      const node = makeEl('div');
      node.dataset.pdfMissing = '';
      node.innerHTML = missingMatch[1];
      node.textContent = missingMatch[1].replace(/<[^>]+>/g, '')
        .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      node.classList.toggle('is-ok', /class="[^"]*\bis-ok\b/.test(missingMatch[0]));
      container._missingNodes.push(node);
    }

    const fieldRe = /<(input|select|textarea)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/gi;
    let m;
    while ((m = fieldRe.exec(html)) !== null) {
      const tag = m[1].toLowerCase();
      const attrs = m[2];
      const inner = m[3] || '';
      const el = makeEl(tag);
      const idM = /\bid="([^"]*)"/.exec(attrs);
      if (idM) { el.id = idM[1]; byId.set(el.id, el); }
      const keyM = /\bdata-key="([^"]*)"/.exec(attrs);
      if (keyM) el.dataset.key = keyM[1];
      const sheetM = /\bdata-sheet="([^"]*)"/.exec(attrs);
      if (sheetM) el.dataset.sheet = sheetM[1];
      const projM = /\bdata-proj="([^"]*)"/.exec(attrs);
      if (projM) el.dataset.proj = projM[1];
      const typeM = /\btype="([^"]*)"/.exec(attrs);
      if (typeM) el.type = typeM[1];
      if (tag === 'textarea') {
        el.value = inner
          .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
          .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      } else if (tag === 'select') {
        const selM = /<option\b[^>]*value="([^"]*)"[^>]*\bselected\b/i.exec(inner);
        el.value = selM ? selM[1] : '';
      } else if (el.type === 'checkbox') {
        el.checked = /\bchecked\b/.test(attrs);
      } else {
        const valM = /\bvalue="([^"]*)"/.exec(attrs);
        el.value = valM ? valM[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&') : '';
      }
      container._controls.push(el);
    }

    const btnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
    while ((m = btnRe.exec(html)) !== null) {
      const el = makeEl('button');
      const idM = /\bid="([^"]*)"/.exec(m[1]);
      if (idM) { el.id = idM[1]; byId.set(el.id, el); }
      const projM = /\bdata-proj="([^"]*)"/.exec(m[1]);
      if (projM) el.dataset.proj = projM[1];
      const wpM = /\bdata-wp="([^"]*)"/.exec(m[1]);
      if (wpM) el.dataset.wp = wpM[1];
      container._controls.push(el);
    }

    const checksTitle = makeEl('h4');
    checksTitle.dataset.checksTitle = '';
    const checksList = makeEl('ul');
    checksList.dataset.checksList = '';
    container._checksTitle = checksTitle;
    container._checksList = checksList;
  }

  function makeEl(tag = 'div', id = '') {
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      type: '',
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      open: false,
      textContent: '',
      style: {},
      dataset: {},
      _innerHTML: '',
      _controls: [],
      _missingNodes: [],
      children: [],
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        toggle: (c, force) => {
          if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
          else if (force) classes.add(c); else classes.delete(c);
        },
        contains: c => classes.has(c)
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(evt) {
        const type = typeof evt === 'string' ? evt : evt.type;
        const payload = typeof evt === 'string' ? { type, target: el } : (evt.target ? evt : Object.assign(evt, { target: el }));
        (listeners.get(type) || []).forEach(fn => fn(payload));
        if (typeof el['on' + type] === 'function') el['on' + type](payload);
        return !payload.defaultPrevented;
      },
      click() { el.dispatchEvent('click'); },
      showModal() { el.open = true; },
      close() { el.open = false; el.dispatchEvent('close'); },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      contains(other) { return other === el || el.children.some(c => c && typeof c.contains === 'function' && c.contains(other)); },
      append(...nodes) { el.children.push(...nodes); },
      appendChild(child) { el.children.push(child); return child; },
      replaceChildren(...nodes) { el.children = nodes.slice(); },
      getBoundingClientRect() { return { left: 0, top: 0, width: 900, height: 600 }; },
      querySelector(sel) {
        if (sel === '[data-checks-list]') return el._checksList || null;
        if (sel === '[data-checks-title]') return el._checksTitle || null;
        if (sel === '[data-pdf-missing]') return el._missingNodes[0] || null;
        if (sel === '[data-lib]') return makeEl('button');
        const dm = /^\[data-(key|sheet|proj)="([^"]+)"\]$/.exec(sel);
        if (dm) {
          const prop = dm[1];
          return el._controls.find(c => c.dataset[prop] === dm[2]) || null;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '[data-key]') return el._controls.filter(c => c.dataset.key !== undefined);
        if (sel === '[data-pdf-missing]') return el._missingNodes.slice();
        if (sel === '[data-add-void]') return [];
        if (sel === '[data-wp]') return el._controls.filter(c => c.dataset.wp !== undefined);
        if (sel === 'button') return el.children.filter(c => c && c.tagName === 'BUTTON');
        if (sel === '[data-lib]') return [makeEl('button')];
        return [];
      }
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return el._innerHTML; },
      set(val) {
        el._innerHTML = String(val);
        parseHtmlControls(el._innerHTML, el);
      }
    });
    // Canvas créés à la volée (vignettes du mobilier) : contexte muet, hors du journal du plan.
    if (tag === 'canvas') el.getContext = () => new Proxy({ measureText: () => ({ width: 20 }) }, { get: (t, p) => (p in t ? t[p] : () => {}) });
    if (id) byId.set(id, el);
    return el;
  }

  const noop = () => {};
  // Contexte 2D espion : enregistre chaque instruction de dessin (méthode et arguments) et chaque
  // réglage (couleurs, police, épaisseur…), pour comparer le rendu avant et après un changement.
  const drawLog = [];
  const ctx2d = new Proxy({ measureText: () => ({ width: 20 }) }, {
    get(target, prop) {
      if (prop in target) return (...args) => { drawLog.push([String(prop), ...args]); return target[prop](...args); };
      if (typeof prop === 'symbol') return undefined;
      return (...args) => { drawLog.push([prop, ...args]); };
    },
    set(target, prop, value) { drawLog.push(['=' + String(prop), value]); return true; }
  });

  const canvas = makeEl('canvas', 'ed-canvas');
  canvas.width = 900;
  canvas.height = 600;
  canvas.clientWidth = 900;
  canvas.clientHeight = 600;
  canvas.getContext = () => ctx2d;

  const ids = [
    'ed-stage', 'ed-drop-overlay', 'ed-hint', 'ed-coords', 'ed-scale',
    'ed-props', 'ed-library', 'ed-project-name', 'ed-save-state', 'ed-toast',
    'ed-ghost-toggle', 'btn-new', 'btn-open', 'btn-import-villa', 'btn-cabinet',
    'btn-project-info', 'file-plan', 'btn-ai-read', 'btn-plan-cleanup', 'btn-undo',
    'btn-redo', 'btn-save', 'btn-export-json', 'btn-preview',
    'dlg-open', 'dlg-open-list', 'dlg-open-status', 'dlg-open-close', 'file-json',
    'dlg-cabinet', 'cabinet-name', 'cabinet-architect', 'cabinet-logo',
    'cabinet-logo-preview', 'cabinet-remove-logo', 'cabinet-status', 'cabinet-close', 'cabinet-save',
    'dlg-project-info', 'dlg-project-info-body', 'dlg-project-info-close'
  ];
  ids.forEach(id => makeEl(id.startsWith('dlg-') ? 'dialog' : 'div', id));
  const panelTabButtons = [];
  const toolButtons = [];
  if (panelDom) {
    ['ed-dossier-pane', 'ed-quick-bar', 'ed-status-metrics'].forEach(id => makeEl('div', id));
    ['inspect', 'furniture', 'dossier'].forEach(tab => {
      const b = makeEl('button'); b.dataset.panelTab = tab; panelTabButtons.push(b);
    });
    ['select', 'wall-ext', 'furniture', 'camera', 'measure'].forEach(t => {
      const b = makeEl('button'); b.dataset.tool = t; toolButtons.push(b);
    });
  }
  const menuEls = [];
  if (inputDom) {
    makeEl('div', 'ed-length-hud').hidden = true;
    makeEl('button', 'ed-scale-cal');
    makeEl('div', 'ed-opacity-wrap').hidden = true;
    makeEl('input', 'ed-quick-opacity');
    makeEl('a', 'btn-back-project');
    ['menu-dossier', 'menu-exports'].forEach(id => {
      const menu = makeEl('details', id);
      menu.open = false;
      menuEls.push(menu);
    });
  }

  const docListeners = new Map();
  const document = {
    getElementById: id => byId.get(id) || null,
    createElement: tag => makeEl(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      const type = typeof evt === 'string' ? evt : evt.type;
      const payload = typeof evt === 'string' ? { type } : evt;
      (docListeners.get(type) || []).forEach(fn => fn(payload));
    },
    querySelector: sel => {
      if (sel === 'dialog[open]') {
        return [...byId.values()].find(e => e.tagName === 'DIALOG' && e.open) || null;
      }
      if (sel === '[data-pdf-missing]') {
        return [...byId.values()].flatMap(e => e._missingNodes)[0] || null;
      }
      const dm = /^\[data-(key|sheet|proj)="([^"]+)"\]$/.exec(sel);
      if (dm) {
        const prop = dm[1];
        return [...byId.values()].flatMap(e => e._controls || []).find(c => c.dataset[prop] === dm[2]) || null;
      }
      return null;
    },
    querySelectorAll: sel => {
      if (sel === '[data-pdf-missing]') {
        return [...byId.values()].flatMap(e => e._missingNodes);
      }
      if (sel === '#ed-panel-tabs [data-panel-tab]') return panelTabButtons;
      if (sel === '#ed-tools button') return toolButtons;
      if (sel === '.ed-menu') return menuEls;
      return [];
    },
    body: makeEl('body')
  };

  const windowListeners = new Map();
  const windowObj = {
    devicePixelRatio: 1,
    addEventListener: (type, fn) => { if (!windowListeners.has(type)) windowListeners.set(type, []); windowListeners.get(type).push(fn); },
    removeEventListener: (type, fn) => { const list = windowListeners.get(type) || []; const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); },
    confirm: () => true,
    open: () => null,
    HOUSE_DATA: { meta: {}, config: {}, walls: [], rooms: [] }
  };

  const sandbox = {
    window: windowObj,
    document,
    PdfIdentity,
    CostEstimate,
    Habitability,
    Image: class { set src(_) {} },
    localStorage: { getItem: () => null, setItem: noop },
    fetch: async () => ({ ok: false }),
    setTimeout, clearTimeout,
    console
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js', 'planGeometry.js'), 'utf8'), sandbox, { filename: 'js/planGeometry.js' });
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js', 'levelHeights.js'), 'utf8'), sandbox, { filename: 'js/levelHeights.js' });
  const coreCode = fs.readFileSync(path.join(ROOT, 'js', 'houseDataCore.js'), 'utf8');
  vm.runInNewContext(coreCode, sandbox, { filename: 'js/houseDataCore.js' });
  if (realHouseAuto) {
    // js/projectLoader.js : sans XMLHttpRequest, il ne charge aucun projet et expose seulement HouseAuto.
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js', 'projectLoader.js'), 'utf8'), sandbox, { filename: 'js/projectLoader.js' });
  }
  sandbox.HouseAuto = windowObj.HouseAuto || sandbox.HouseAuto || {
    geometryVersion: () => '00000000',
    diagnose: () => ({ unreachable: [], voids: [], roof: [], footprintFill: 1 }),
    stairFits: () => true
  };
  const code = fs.readFileSync(path.join(ROOT, 'js', 'editor.js'), 'utf8');
  // Modules de l'éditeur (js/editorGeometry.js, editorTour.js…) exécutés DANS le bac à sable, comme
  // dans le navigateur : ils y trouvent window, document et le fetch simulé.
  // Dessin réel du mobilier (js/furniture2d.js), sur demande : il change aussi le catalogue et l'aimantation.
  if (furniture2d) vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js', 'furniture2d.js'), 'utf8'), sandbox, { filename: 'js/furniture2d.js' });
  for (const src of editorModules()) vm.runInNewContext(fs.readFileSync(path.join(ROOT, src), 'utf8'), sandbox, { filename: src });
  vm.runInNewContext(code, sandbox, { filename: 'js/editor.js' });
  return { api: windowObj.EditorAPI, document, byId, canvas, sandbox, windowListeners, drawLog };
}

/** Projet de démonstration lu sur disque (copie indépendante). */
function demoProject(slug) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', slug, 'project.json'), 'utf8'));
}

/**
 * Ouvre l'éditeur sur un projet et renvoie des commandes de haut niveau :
 * clic / déplacement / relâché sur le plan en mètres, touches clavier.
 */
function openEditor(project, options = {}) {
  const harness = createEditorSandbox(options);
  const { api, canvas, windowListeners } = harness;
  if (project) api.loadProject(project, { keepExtras: true });
  const at = (x, z) => { const s = api.toScreen(x, z); return { clientX: s.x, clientY: s.y }; };
  const pointer = (type, x, z, extra = {}) => {
    const evt = { type, button: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...at(x, z), ...extra };
    if (['mousedown', 'mousemove', 'dblclick', 'wheel', 'contextmenu'].includes(type)) canvas.dispatchEvent(evt);
    (windowListeners.get(type) || []).forEach(fn => fn(evt));
    return evt;
  };
  const click = (x, z, extra) => { pointer('mousedown', x, z, extra); pointer('mouseup', x, z, extra); };
  const wheel = (x, z, deltaY = -120, extra = {}) => pointer('wheel', x, z, { deltaY, ...extra });
  const key = (code, extra = {}) => {
    const evt = { type: 'keydown', code, key: extra.key ?? code, defaultPrevented: false,
      target: { closest: () => null }, preventDefault() { this.defaultPrevented = true; }, ...extra };
    (windowListeners.get(evt.type) || []).forEach(fn => fn(evt));
    return evt;
  };
  const keyup = (code, extra = {}) => key(code, { type: 'keyup', ...extra });
  const walls = () => api.allLevelItems('walls');
  return { ...harness, at, pointer, click, wheel, key, keyup, walls };
}

module.exports = { ROOT, editorModules, createEditorSandbox, demoProject, openEditor };
