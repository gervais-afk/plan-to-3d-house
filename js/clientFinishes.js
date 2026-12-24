/** Bibliothèque de finitions générées localement, sans téléchargement de textures. */
class ClientFinishes {
  constructor(hs) {
    this.hs = hs;
    this.library = new Map();
    this.floors = hs.finishFloorMeshes.filter(mesh => mesh.userData.room.habitable);
    this.facade = hs.facadeMaterial;
    this.floorDefaults = this.floors.map(mesh => this.snapshot(mesh.material));
    this.facadeDefault = this.snapshot(this.facade);
  }

  snapshot(material) {
    const { map, normalMap, roughnessMap, roughness, metalness } = material;
    return { map, normalMap, roughnessMap, roughness, metalness };
  }

  getPreset(id) {
    if (this.library.has(id)) return this.library.get(id);
    // Une tuile en mètres ; les cartes couleur, normale et rugosité partagent les UV.
    const settings = {
      oak: [1.6, 0.55, [201, 166, 119]], tile: [1.2, 0.38, [64, 67, 71]],
      concrete: [2, 0.70, [165, 160, 153]], plaster: [1, 0.93, [239, 237, 230]],
      timber: [1.4, 0.76, [144, 105, 74]], stone: [1.8, 0.88, [159, 152, 139]]
    };
    const [meters, roughness, rgb] = settings[id];
    const size = 256;
    const canvas = this.hs.makeCanvas(size), ctx = canvas.getContext('2d');
    const image = ctx.createImageData(size, size);
    const noise = (x, y) => {
      const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return value - Math.floor(value) - 0.5;
    };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let shift = noise(x, y) * 11;
      const u = x / size, v = y / size;
      if (id === 'oak' || id === 'timber') {
        const horizontal = id === 'oak', a = horizontal ? u : v, b = horizontal ? v : u;
        const rows = b * (horizontal ? 8 : 10), row = Math.floor(rows);
        const along = (a + (row % 3) / 3) % 1;
        shift += 32 * noise(row, 2) + 7 * Math.sin(b * 360 + 1.4 * Math.sin(a * Math.PI * 4));
        if (rows % 1 < 0.045 || (horizontal && along < 0.009)) shift -= 43;
      } else if (id === 'tile') {
        shift += noise(x >> 7, y >> 7) * 17;
        if (x % 128 < 2 || y % 128 < 2) shift += 44;
      } else if (id === 'stone') {
        const band = v * 7, block = (u * 3 + Math.floor(band) * 0.5) % 3;
        shift += noise(Math.floor(block), Math.floor(band)) * 72 + 9 * Math.sin((x + y * 0.8) * 0.26);
        if (band % 1 < 0.075 || block % 1 < 0.025) shift -= 45;
      } else if (id === 'concrete') {
        shift += 8 * Math.sin(u * Math.PI * 4) * Math.cos(v * Math.PI * 6) + 4 * Math.sin((u + v) * Math.PI * 12);
      }
      const i = (y * size + x) * 4;
      rgb.forEach((value, channel) => { image.data[i + channel] = value + shift; });
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const map = new THREE.CanvasTexture(canvas);
    map.encoding = THREE.sRGBEncoding;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = Math.min(4, this.hs.maxAnisotropy);
    const pbr = this.hs.getPbrMaps(map, `client-${id}`);
    const preset = { map, ...pbr, roughness, metalness: id === 'tile' ? 0.025 : 0 };
    [map, pbr.normalMap, pbr.roughnessMap].forEach(tex => tex.repeat.setScalar(1 / meters));
    this.library.set(id, preset);
    return preset;
  }

  apply(material, maps) {
    if (material.map.encoding !== maps.map.encoding) material.needsUpdate = true;
    Object.assign(material, maps);
  }

  setFloor(id) {
    const preset = id && this.getPreset(id);
    this.floors.forEach((mesh, index) => this.apply(mesh.material, preset || this.floorDefaults[index]));
  }

  setFacade(id) {
    this.apply(this.facade, id ? this.getPreset(id) : this.facadeDefault);
  }

  applyPalette(paletteId) {
    const palette = ClientFinishes.PALETTES[paletteId] || ClientFinishes.PALETTES.origin;
    this.setFloor(palette.floor);
    this.setFacade(palette.facade);
    return palette;
  }
}

ClientFinishes.PALETTES = {
  origin: {
    id: 'origin',
    label: 'Origine du projet',
    floor: '',
    facade: '',
    standing: 'Référence du dossier',
    note: 'Finitions d’origine de la maquette.'
  },
  'pierre-chaux': {
    id: 'pierre-chaux',
    label: 'Pierre & Chaux',
    floor: 'oak',
    facade: 'stone',
    standing: 'Standing (+8 à +12 % sur le poste façades/sols)',
    note: 'Parement pierre naturelle · Parquet chêne clair · Standing (+8 à +12 %).'
  },
  'beton-bois': {
    id: 'beton-bois',
    label: 'Béton & Bois contemporain',
    floor: 'concrete',
    facade: 'timber',
    standing: 'Haut de gamme (+12 à +18 % sur finitions)',
    note: 'Bardage bois contemporain · Béton ciré · Haut de gamme (+12 à +18 %).'
  },
  'villa-tropicale': {
    id: 'villa-tropicale',
    label: 'Villa tropicale claire',
    floor: 'tile',
    facade: 'plaster',
    standing: 'Confort maîtrisé (enveloppe de référence)',
    note: 'Crépi clair réflectif · Carrelage frais anthracite · Enveloppe maîtrisée.'
  }
};

/** Surcoûts indicatifs en FCFA/m² (marché Cameroun, fourniture + pose, non contractuel). */
ClientFinishes.FINISH_RATES_XAF = {
  floor: {
    '': 0,
    tile: 3500,
    oak: 14000,
    concrete: 18000
  },
  facade: {
    '': 0,
    plaster: 1500,
    timber: 16000,
    stone: 22000
  }
};

/**
 * Calcule le delta budgétaire indicatif en FCFA d'une combinaison sols + façades
 * à partir des surfaces réelles mesurées sur le projet (`CostEstimate.quantities`).
 */
ClientFinishes.estimateDelta = function estimateDelta(project, choice = {}, options = {}) {
  const CE = options.CostEstimate
    || (typeof window !== 'undefined' && window.CostEstimate)
    || (typeof require === 'function' ? (() => { try { return require('./costEstimate.js'); } catch { return null; } })() : null);
  if (!CE || !project) return null;

  const floor = String(choice.floor || '');
  const facade = String(choice.facade || '');
  const floorRate = ClientFinishes.FINISH_RATES_XAF.floor[floor] ?? 0;
  const facadeRate = ClientFinishes.FINISH_RATES_XAF.facade[facade] ?? 0;

  const q = CE.quantities(project);
  const base = CE.estimate(project, { standing: options.standing || 'moyen', ...(project.estimate || {}) });
  const floorArea = Number(q.habitable || 0);
  const facadeArea = Number(q.extArea || 0);

  const floorDelta = Math.round(floorArea * floorRate);
  const facadeDelta = Math.round(facadeArea * facadeRate);
  const deltaMid = floorDelta + facadeDelta;
  const roundK = v => Math.round(v / 1000) * 1000;
  const deltaLow = deltaMid > 0 ? Math.max(1000, roundK(deltaMid * 0.85)) : 0;
  const deltaHigh = deltaMid > 0 ? Math.max(deltaLow, roundK(deltaMid * 1.15)) : 0;
  const baseMid = Number(base.total?.mid || 0);
  const baseLow = Number(base.total?.low || 0);
  const baseHigh = Number(base.total?.high || 0);
  const deltaPct = baseMid > 0 ? Math.round((deltaMid / baseMid) * 1000) / 10 : 0;

  return {
    floor,
    facade,
    floorArea: Math.round(floorArea * 10) / 10,
    facadeArea: Math.round(facadeArea * 10) / 10,
    floorDelta,
    facadeDelta,
    deltaLow,
    deltaMid: roundK(deltaMid),
    deltaHigh,
    deltaPct,
    baseLow,
    baseHigh,
    projectedLow: baseLow + deltaLow,
    projectedHigh: baseHigh + deltaHigh,
    isOrigin: deltaMid === 0
  };
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ClientFinishes;
}
