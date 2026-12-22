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
    if (!room || typeof room !== 'object') return 0;
    const explicitArea = Number(room.area);
    if (Number.isFinite(explicitArea) && explicitArea > 0) return explicitArea;

    const polygon = Array.isArray(room.poly) ? room.poly
      : Array.isArray(room.polygon) ? room.polygon
        : Array.isArray(room.points) ? room.points : [];
    if (polygon.length >= 3) {
      const points = polygon.map(point => {
        if (Array.isArray(point)) return [Number(point[0]), Number(point[1])];
        return [Number(point?.x), Number(point?.z ?? point?.y)];
      });
      if (points.every(point => point.every(Number.isFinite))) {
        let twiceArea = 0;
        for (let i = 0; i < points.length; i++) {
          const a = points[i], b = points[(i + 1) % points.length];
          twiceArea += a[0] * b[1] - b[0] * a[1];
        }
        const polygonArea = Math.abs(twiceArea) / 2;
        if (polygonArea > 0) return polygonArea;
      }
    }

    const bounds = room.bounds && typeof room.bounds === 'object' ? room.bounds : room;
    const minMaxWidth = Number(bounds.xMax) - Number(bounds.xMin);
    const minMaxDepth = Number(bounds.zMax) - Number(bounds.zMin);
    const width = Number.isFinite(minMaxWidth) && minMaxWidth > 0
      ? minMaxWidth
      : Number(bounds.w ?? bounds.width ?? room.w ?? room.width);
    const depth = Number.isFinite(minMaxDepth) && minMaxDepth > 0
      ? minMaxDepth
      : Number(bounds.d ?? bounds.depth ?? room.d ?? room.depth ?? room.h ?? room.height);
    return Number.isFinite(width) && Number.isFinite(depth) && width > 0 && depth > 0 ? width * depth : 0;
  }

  function openingDimension(opening, shortName, longName) {
    const value = opening?.[shortName] ?? opening?.[longName];
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  function collectOpenings(project, walls) {
    const openings = [];
    const seenObjects = new Set();
    const seenSignatures = new Set();
    const signature = (opening, context = {}) => {
      const type = String(opening?.type || '').toLowerCase();
      const level = opening?.level ?? context.level ?? 0;
      const wallRef = opening?.wallId ?? opening?.wallIndex ?? context.wallId ?? context.wallIndex;
      const roomRef = opening?.roomId ?? context.roomId;
      const at = Number.isFinite(Number(opening?.at)) ? Number(opening.at).toFixed(4) : '';
      const width = openingDimension(opening, 'w', 'width').toFixed(4);
      const height = openingDimension(opening, 'h', 'height').toFixed(4);
      const id = opening?.id ?? opening?._id;
      if (id !== undefined && id !== null) return `id:${id}:${level}`;
      if (wallRef !== undefined && wallRef !== null) return `wall:${wallRef}:${level}:${type}:${at}:${width}:${height}`;
      if (roomRef !== undefined && roomRef !== null) return `room:${roomRef}:${level}:${type}:${at}:${width}:${height}`;
      return null; // Sans identifiant de mur, deux baies identiques peuvent être distinctes.
    };
    const add = (opening, context) => {
      if (!opening || typeof opening !== 'object') return;
      if (seenObjects.has(opening)) return;
      seenObjects.add(opening);
      const key = signature(opening, context);
      if (key && seenSignatures.has(key)) return;
      if (key) seenSignatures.add(key);
      openings.push(opening);
    };

    (Array.isArray(project?.openings) ? project.openings : []).forEach(opening => add(opening, {}));
    walls.forEach((wall, wallIndex) => {
      (Array.isArray(wall?.openings) ? wall.openings : []).forEach(opening => add(opening, {
        wallId: wall?.id,
        wallIndex,
        level: wall?.level
      }));
    });
    (Array.isArray(project?.rooms) ? project.rooms : []).forEach(room => {
      (Array.isArray(room?.openings) ? room.openings : []).forEach(opening => add(opening, {
        roomId: room?.id,
        level: room?.level
      }));
    });
    return openings;
  }

  function calculateMetrics(project = {}) {
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const openings = collectOpenings(project, walls);
    const habitableM2 = Number(rooms.filter(room => room?.habitable !== false).reduce((acc, room) => acc + computeRoomArea(room), 0).toFixed(1));
    const wallHeight = Number(project?.config?.wallHeight || 2.8);
    const windows = openings.filter(opening => opening && opening.type === 'window');
    const glazedOpenings = openings.filter(opening => opening && (opening.type === 'window' || opening.type === 'bay'));
    const doors = openings.filter(opening => opening && opening.type === 'door');
    const glazingM2Raw = glazedOpenings.reduce((sum, opening) => {
      const width = openingDimension(opening, 'w', 'width');
      const height = openingDimension(opening, 'h', 'height');
      return width > 0 && height > 0 ? sum + width * height : sum;
    }, 0);
    const glazingM2 = Number(glazingM2Raw.toFixed(2));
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

    const projectOpenings = collectOpenings(project, Array.isArray(project?.walls) ? project.walls : []);
    const narrowDoors = projectOpenings
      .filter(opening => opening && opening.type === 'door' && openingDimension(opening, 'w', 'width') > 0 && openingDimension(opening, 'w', 'width') < 0.85);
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
