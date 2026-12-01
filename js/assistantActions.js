/**
 * Actions de l'assistant IA : listes blanches des paramètres et lecture des balises d'action.
 *
 * L'assistant peut proposer des actions dans sa réponse, sous la forme [[ACTION:id:param|Libellé]].
 * Ce module, sans DOM, décide ce qui est accepté ; js/aiAssistant.js exécute. Testé sous Node
 * (tests/assistant-actions.test.cjs) : c'est la frontière de sécurité entre le texte du modèle et
 * les actions dans l'application.
 */
const AssistantActions = (() => {
  // --- Listes blanches strictes des paramètres autorisés ---
  const ALLOWED_AMBIANCES = new Set(['origin', 'pierre-chaux', 'beton-bois', 'villa-tropicale']);
  const ALLOWED_FLOOR_FINISHES = new Set(['', 'oak', 'tile', 'concrete']);
  const ALLOWED_FACADE_FINISHES = new Set(['', 'plaster', 'timber', 'stone']);
  const ALLOWED_TOOLS = new Set([
    'select', 'calibrate', 'wall-ext', 'wall-int', 'door', 'window', 'open',
    'room-auto', 'room', 'room-poly', 'column', 'slab', 'stairwell', 'pergola',
    'furniture', 'camera', 'annotate', 'measure'
  ]);
  const ALLOWED_TEMPLATES = new Set(['villa-f4', 'studio', 'villa-serena']);
  const ALLOWED_PHASES = new Set(['ESQ', 'APS', 'APD', 'PC', 'DCE', 'EXE']);
  const ALLOWED_STUDIO_TABS = new Set(['site', 'inpaint', 'transition', 'voiceover', 'pano360', 'bioclimatic', 'repro']);

  /** Lit « phase=APS, revision=B, issueDate=today, clientVisible=true… » en ne gardant que les valeurs valides. */
  function parseCartoucheParam(paramStr, now = new Date()) {
    const out = {};
    const pairs = String(paramStr || '').split(',').map(s => s.trim()).filter(Boolean);
    for (const pair of pairs) {
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (k === 'phase' && ALLOWED_PHASES.has(v.toUpperCase())) {
        out.phase = v.toUpperCase();
      } else if (k === 'revision' && /^[A-Z0-9._-]{1,16}$/i.test(v)) {
        out.revision = v;
      } else if (k === 'issueDate') {
        if (v.toLowerCase() === 'today') out.issueDate = now.toISOString().slice(0, 10);
        else if (/^\d{4}-\d{2}-\d{2}$/.test(v)) out.issueDate = v;
      } else if (k === 'clientVisible' && (v === 'true' || v === 'false')) {
        out.clientVisible = v === 'true';
      } else if (k === 'budgetShared' && (v === 'true' || v === 'false')) {
        out.budgetShared = v === 'true';
      }
    }
    return out;
  }

  /**
   * Retire les balises [[ACTION:id:param|Libellé]] du texte et renvoie les actions acceptées :
   * identifiant connu, actions permises (jamais pour un invité du portail), sans doublon.
   * Les balises refusées disparaissent aussi du texte affiché.
   */
  function parseActionTags(rawText, { allowActions = false, isKnown = () => false, defaultLabel = () => '' } = {}) {
    const actions = [];
    const cleaned = String(rawText || '').replace(/\[\[ACTION:([a-z0-9_]+)(?::([^|\]]{1,80}))?\|([^\]]{1,80})\]\]/gi, (_, idRaw, paramRaw, labelRaw) => {
      const id = String(idRaw || '').toLowerCase();
      const param = String(paramRaw || '').trim();
      const dedupeKey = `${id}:${param}`;
      if (allowActions && isKnown(id) && !actions.some(a => `${a.id}:${a.param}` === dedupeKey)) {
        actions.push({ id, param, label: String(labelRaw || defaultLabel(id)).trim() });
      }
      return '';
    }).trim();
    return { cleaned, actions };
  }

  return {
    ALLOWED_AMBIANCES, ALLOWED_FLOOR_FINISHES, ALLOWED_FACADE_FINISHES, ALLOWED_TOOLS, ALLOWED_TEMPLATES, ALLOWED_PHASES,
    ALLOWED_STUDIO_TABS, parseCartoucheParam, parseActionTags
  };
})();

if (typeof window !== 'undefined') window.AssistantActions = AssistantActions;
if (typeof module !== 'undefined') module.exports = AssistantActions;
