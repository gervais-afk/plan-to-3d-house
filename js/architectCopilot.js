/**
 * ARCHITECT COPILOT — Façade unifiée vers ArchiCam AI (Lot 2)
 *
 * Remplace l'ancien copilote isolé (PLU/RE2020 stateless) par une passerelle cohérente :
 * - Diagnostic local déterministe adapté au contexte tropical / Cameroun (FCFA, bioclimatique, PMR, Bible de Style).
 * - Délégation conversationnelle & actions exécutables vers le Copilote Agent unique (`window.__archicamAssistant`).
 * - Aucun raccourci clavier en conflit (`⌘J / Ctrl+J` reste géré par ArchiCam AI).
 */

const ArchitectCopilot = (() => {
  const CONFIG = {
    name: 'ArchiCam AI',
    version: '2.0',
    currency: 'FCFA',
    climateContext: 'tropical-cameroun',
    themes: {
      light: { primary: '#9A6F3E', bg: '#FAF9F6', text: '#1A1815' },
      dark: { primary: '#C49A62', bg: '#161412', text: '#F4F1EC' }
    }
  };

  const state = {
    isOpen: false,
    theme: 'light',
    messages: [],
    suggestions: []
  };

  function computeRoomArea(room) {
    if (!room) return 0;
    if (Number.isFinite(Number(room.area)) && Number(room.area) > 0) return Number(room.area);
    const pts = Array.isArray(room.polygon) ? room.polygon : (Array.isArray(room.points) ? room.points : []);
    if (pts.length >= 3) {
      let sum = 0;
      for (let i = 0; i < pts.length; i += 1) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const ax = Array.isArray(a) ? Number(a[0]) : Number(a?.x || 0);
        const ay = Array.isArray(a) ? Number(a[1]) : Number(a?.y || 0);
        const bx = Array.isArray(b) ? Number(b[0]) : Number(b?.x || 0);
        const by = Array.isArray(b) ? Number(b[1]) : Number(b?.y || 0);
        sum += ax * by - bx * ay;
      }
      return Math.abs(sum) * 0.5;
    }
    const w = Number(room.width || room.w || 0);
    const d = Number(room.depth || room.h || room.height || 0);
    return w > 0 && d > 0 ? w * d : 0;
  }

  function calculateMetrics(project = {}) {
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const openings = Array.isArray(project?.openings) && project.openings.length
      ? project.openings
      : walls.flatMap(w => (Array.isArray(w?.openings) ? w.openings : []));
    const habitableM2 = Number(rooms.reduce((acc, r) => acc + computeRoomArea(r), 0).toFixed(1));
    const wallHeight = Number(project?.config?.wallHeight || 2.8);
    const windows = openings.filter(o => o && o.type === 'window');
    const doors = openings.filter(o => o && o.type === 'door');
    const glazingM2 = Number(windows.reduce((acc, w) => acc + (Number(w.width || 1.2) * Number(w.height || 1.35)), 0).toFixed(1));
    const glazingRatioPct = habitableM2 > 0 ? Math.round((glazingM2 / habitableM2) * 100) : 0;

    return {
      wallsCount: walls.length,
      roomsCount: rooms.length,
      doorsCount: doors.length,
      windowsCount: windows.length,
      habitableM2,
      wallHeight,
      glazingM2,
      glazingRatioPct,
      hasStyleBible: Boolean(project?.styleBible && Object.keys(project.styleBible).length)
    };
  }

  function analyze(project = {}) {
    const m = calculateMetrics(project);
    const suggestions = [];

    if (m.roomsCount === 0 || m.wallsCount === 0) {
      suggestions.push({
        type: 'programme',
        priority: 'high',
        title: 'Maquette à initialiser',
        description: 'Importez un plan DXF/PDF vectoriel ou générez un avant-projet depuis un brief dans ArchiCam AI.'
      });
      state.suggestions = suggestions;
      return suggestions;
    }

    if (m.wallHeight < 2.7) {
      suggestions.push({
        type: 'bioclimatic',
        priority: 'high',
        title: `Hauteur sous plafond faible (${m.wallHeight} m)`,
        description: 'En climat tropical (Douala / Yaoundé), visez 2,80 m à 3,00 m pour favoriser le tirage thermique et le confort.'
      });
    } else {
      suggestions.push({
        type: 'bioclimatic',
        priority: 'info',
        title: `Confort de volume validé (HSP ${m.wallHeight} m)`,
        description: `Surface estimée ~${m.habitableM2} m² sur ${m.roomsCount} pièce(s) avec ${m.windowsCount} fenêtre(s).`
      });
    }

    if (m.glazingRatioPct < 15) {
      suggestions.push({
        type: 'light',
        priority: 'medium',
        title: `Éclairement naturel à renforcer (${m.glazingRatioPct} % vitrage)`,
        description: 'Augmentez les ouvertures traversantes protégées par des débords de toiture ou brise-soleil bois.'
      });
    } else if (m.glazingRatioPct > 32) {
      suggestions.push({
        type: 'solar',
        priority: 'medium',
        title: `Exposition solaire élevée (${m.glazingRatioPct} % vitrage)`,
        description: 'Protégez les baies Est/Ouest par une véranda ou une pergola afin de limiter les apports thermiques.'
      });
    }

    const narrowDoors = (Array.isArray(project?.openings) ? project.openings : [])
      .filter(o => o && o.type === 'door' && Number(o.width || 0.9) < 0.85);
    if (narrowDoors.length > 0) {
      suggestions.push({
        type: 'pmr',
        priority: 'high',
        title: `${narrowDoors.length} porte(s) inférieure(s) à 0,85 m`,
        description: 'Lancez la correction automatique PMR dans ArchiCam AI pour élargir les passages à 0,90 m.'
      });
    }

    if (!m.hasStyleBible) {
      suggestions.push({
        type: 'reproducibility',
        priority: 'medium',
        title: 'Bible de Style IA non définie',
        description: 'Définissez la Bible de Style du dossier (façades, bois, sols, lumière) pour garantir des rendus IA stables et reproductibles.'
      });
    }

    if (typeof CostEstimate !== 'undefined' && typeof CostEstimate.estimate === 'function') {
      try {
        const est = CostEstimate.estimate(project);
        if (est && Number.isFinite(est.total)) {
          suggestions.push({
            type: 'budget',
            priority: 'info',
            title: `Enveloppe estimative : ~${Math.round(est.total).toLocaleString('fr-FR')} ${est.currency || 'FCFA'}`,
            description: est.perM2
              ? `Soit ~${Math.round(est.perM2).toLocaleString('fr-FR')} ${est.currency || 'FCFA'}/m² — ouvrez le Devis FCFA ou comparez deux variantes.`
              : 'Estimation indicative calculée à partir des quantités de la maquette.'
          });
        }
      } catch { /* estimation non disponible */ }
    }

    state.suggestions = suggestions;
    return suggestions;
  }

  function sendMessage(prompt) {
    const clean = String(prompt || '').trim();
    if (!clean) return false;
    state.messages.push({ role: 'user', text: clean });
    if (typeof window !== 'undefined' && window.__archicamAssistant?.ask) {
      window.__archicamAssistant.ask(clean);
      return true;
    }
    return false;
  }

  function toggle() {
    if (typeof window !== 'undefined' && window.__archicamAssistant?.toggle) {
      window.__archicamAssistant.toggle();
      state.isOpen = !state.isOpen;
      return state.isOpen;
    }
    return false;
  }

  function open(prompt) {
    if (typeof window !== 'undefined' && window.__archicamAssistant?.open) {
      window.__archicamAssistant.open(prompt);
      state.isOpen = true;
      return true;
    }
    return false;
  }

  function clearConversation() {
    state.messages = [];
  }

  function setTheme(theme) {
    if (CONFIG.themes[theme]) state.theme = theme;
  }

  return {
    CONFIG,
    analyze,
    suggest: analyze,
    generateSuggestions: analyze,
    updateSuggestions: analyze,
    calculateMetrics,
    checkCompliance: analyze,
    suggestImprovements: analyze,
    sendMessage,
    addMessage: (role, text) => state.messages.push({ role, text }),
    clearConversation,
    saveConversation: () => {},
    loadConversation: () => state.messages,
    clearHistory: clearConversation,
    toggle,
    open,
    getState: () => ({ ...state }),
    setTheme,
    handleKeyboard: () => false,
    state
  };
})();

if (typeof window !== 'undefined') {
  window.ArchitectCopilot = ArchitectCopilot;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ArchitectCopilot;
}
