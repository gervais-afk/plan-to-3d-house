/**
 * PARCELLE, CLÔTURE & VRD — Calculs purs (emprise terrain, reculs réglementaires, clôture,
 * portail, voirie/pavés et assainissement) et chiffrage indicatif FCFA (Cameroun).
 *
 * Module UMD sans état : fonctionne en navigateur et sous Node.js.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.SiteVrd = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VRD_DEFAULTS = Object.freeze({
    fenceHeight: 2.1,
    fenceThick: 0.2,
    gateSide: 'south',
    gateWidth: 4.0,
    gateAt: 0.5,
    fenceWallPrice: 18500,   // FCFA / m² (agglos 15 + enduit + fondation filante clôture)
    gatePrice: 450000,       // FCFA / unité (portail + portillon métallique)
    pavingPrice: 12500,      // FCFA / m² (pavés autobloquants posés)
    septicTankPrice: 1200000,// FCFA forfait fosse septique toutes eaux (≈ 3 m³)
    soakawayPrice: 350000    // FCFA forfait puisard + regards
  });

  const GATES = ['south', 'north', 'west', 'east'];
  const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const clamp = (v, min, max, fallback) => Math.min(max, Math.max(min, num(v, fallback)));

  function buildingFootprint(project) {
    let xMin = Infinity, xMax = -Infinity, zMin = Infinity, zMax = -Infinity;
    const grow = (x, z) => {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    };
    for (const w of project?.walls || []) {
      if (Array.isArray(w?.from)) grow(w.from[0], w.from[1]);
      if (Array.isArray(w?.to)) grow(w.to[0], w.to[1]);
    }
    for (const r of project?.rooms || []) {
      if (Array.isArray(r?.poly) && r.poly.length >= 3) {
        r.poly.forEach(p => grow(p[0], p[1]));
      } else if (r?.bounds) {
        grow(r.bounds.xMin, r.bounds.zMin);
        grow(r.bounds.xMax, r.bounds.zMax);
      }
    }
    if (!Number.isFinite(xMin)) return { valid: false, xMin: -5, xMax: 5, zMin: -5, zMax: 5, w: 10, d: 10 };
    return {
      valid: true,
      xMin: r2(xMin), xMax: r2(xMax), zMin: r2(zMin), zMax: r2(zMax),
      w: r2(xMax - xMin), d: r2(zMax - zMin)
    };
  }

  /** Génère une parcelle cohérente autour du bâti (5 m avant, 3 m côtés et arrière). */
  function suggestSite(project) {
    const b = buildingFootprint(project);
    const parcel = {
      xMin: r2(b.xMin - 3),
      xMax: r2(b.xMax + 3),
      zMin: r2(b.zMin - 3),
      zMax: r2(b.zMax + 5)
    };
    return {
      parcel,
      fence: {
        enabled: true,
        height: VRD_DEFAULTS.fenceHeight,
        thick: VRD_DEFAULTS.fenceThick,
        gateSide: 'south',
        gateWidth: Math.min(4.0, Math.max(2.5, r2((parcel.xMax - parcel.xMin) * 0.25))),
        gateAt: 0.5
      },
      paving: [
        {
          name: 'Allée & cour d’accès',
          xMin: r2((parcel.xMin + parcel.xMax) / 2 - 2.2),
          xMax: r2((parcel.xMin + parcel.xMax) / 2 + 2.2),
          zMin: r2(b.zMax),
          zMax: r2(parcel.zMax - 0.1)
        }
      ],
      sanitation: {
        septicTank: true,
        soakaway: true,
        x: r2(parcel.xMax - 1.5),
        z: r2(parcel.zMax - 1.8),
        users: 6
      }
    };
  }

  function normalizeSite(site) {
    if (!site || typeof site !== 'object' || Array.isArray(site)) return null;
    const p = site.parcel;
    if (!p || typeof p !== 'object') return null;
    const xMin = num(p.xMin, NaN), xMax = num(p.xMax, NaN);
    const zMin = num(p.zMin, NaN), zMax = num(p.zMax, NaN);
    if (![xMin, xMax, zMin, zMax].every(Number.isFinite) || xMax - xMin < 2 || zMax - zMin < 2) return null;

    const fIn = site.fence && typeof site.fence === 'object' ? site.fence : {};
    const fence = {
      enabled: fIn.enabled !== false,
      height: clamp(fIn.height, 1.0, 3.5, VRD_DEFAULTS.fenceHeight),
      thick: clamp(fIn.thick, 0.12, 0.4, VRD_DEFAULTS.fenceThick),
      gateSide: GATES.includes(fIn.gateSide) ? fIn.gateSide : VRD_DEFAULTS.gateSide,
      gateWidth: clamp(fIn.gateWidth, 0, 8.0, VRD_DEFAULTS.gateWidth),
      gateAt: clamp(fIn.gateAt, 0.1, 0.9, VRD_DEFAULTS.gateAt)
    };

    const paving = Array.isArray(site.paving)
      ? site.paving.map((pv, i) => {
        if (!pv || typeof pv !== 'object') return null;
        const px0 = num(pv.xMin, NaN), px1 = num(pv.xMax, NaN);
        const pz0 = num(pv.zMin, NaN), pz1 = num(pv.zMax, NaN);
        if (![px0, px1, pz0, pz1].every(Number.isFinite) || px1 <= px0 + 0.2 || pz1 <= pz0 + 0.2) return null;
        return {
          name: String(pv.name || `Zone pavée ${i + 1}`).slice(0, 60),
          xMin: r2(px0), xMax: r2(px1), zMin: r2(pz0), zMax: r2(pz1)
        };
      }).filter(Boolean)
      : [];

    const sanIn = site.sanitation && typeof site.sanitation === 'object' ? site.sanitation : {};
    const sanitation = {
      septicTank: sanIn.septicTank !== false,
      soakaway: sanIn.soakaway !== false,
      x: r2(clamp(sanIn.x, xMin + 0.6, xMax - 0.6, xMax - 1.5)),
      z: r2(clamp(sanIn.z, zMin + 0.6, zMax - 0.6, zMax - 1.8)),
      users: Math.round(clamp(sanIn.users, 2, 50, 6))
    };

    return {
      parcel: { xMin: r2(xMin), xMax: r2(xMax), zMin: r2(zMin), zMax: r2(zMax) },
      fence,
      paving,
      sanitation
    };
  }

  /** Décale toutes les coordonnées du site (ex. recentrage projet). */
  function shiftSite(site, dx, dz) {
    const s = normalizeSite(site);
    if (!s) return null;
    s.parcel.xMin = r2(s.parcel.xMin + dx);
    s.parcel.xMax = r2(s.parcel.xMax + dx);
    s.parcel.zMin = r2(s.parcel.zMin + dz);
    s.parcel.zMax = r2(s.parcel.zMax + dz);
    s.paving = s.paving.map(pv => ({
      ...pv,
      xMin: r2(pv.xMin + dx), xMax: r2(pv.xMax + dx),
      zMin: r2(pv.zMin + dz), zMax: r2(pv.zMax + dz)
    }));
    s.sanitation.x = r2(s.sanitation.x + dx);
    s.sanitation.z = r2(s.sanitation.z + dz);
    return s;
  }

  /** Calcule les 4 segments de clôture (en intégrant l'ouverture du portail) pour la 2D et la 3D. */
  function fenceSegments(site) {
    const s = normalizeSite(site);
    if (!s || !s.fence.enabled) return { segments: [], gate: null };
    const { xMin, xMax, zMin, zMax } = s.parcel;
    const f = s.fence;
    const sides = [
      { id: 'south', from: [xMin, zMax], to: [xMax, zMax], len: xMax - xMin },
      { id: 'north', from: [xMin, zMin], to: [xMax, zMin], len: xMax - xMin },
      { id: 'west', from: [xMin, zMin], to: [xMin, zMax], len: zMax - zMin },
      { id: 'east', from: [xMax, zMin], to: [xMax, zMax], len: zMax - zMin }
    ];
    const segments = [];
    let gate = null;
    for (const side of sides) {
      if (side.id !== f.gateSide || f.gateWidth <= 0.4 || side.len <= f.gateWidth + 0.4) {
        segments.push({ side: side.id, from: side.from, to: side.to });
        continue;
      }
      const mid = side.len * f.gateAt;
      const t0 = Math.max(0.2, Math.min(side.len - f.gateWidth - 0.2, mid - f.gateWidth / 2));
      const t1 = t0 + f.gateWidth;
      const ux = (side.to[0] - side.from[0]) / side.len;
      const uz = (side.to[1] - side.from[1]) / side.len;
      const pt = d => [r2(side.from[0] + ux * d), r2(side.from[1] + uz * d)];
      segments.push({ side: side.id, from: side.from, to: pt(t0) });
      segments.push({ side: side.id, from: pt(t1), to: side.to });
      gate = { side: side.id, from: pt(t0), to: pt(t1), width: r2(f.gateWidth) };
    }
    return { segments, gate };
  }

  /** Calcule la surface parcelle, les retraits réels sur limites et le CES. */
  function computeSetbacks(site, project) {
    const s = normalizeSite(site);
    if (!s) return null;
    const p = s.parcel;
    const plotW = r2(p.xMax - p.xMin);
    const plotD = r2(p.zMax - p.zMin);
    const plotArea = r2(plotW * plotD);
    const b = buildingFootprint(project);
    if (!b.valid) return { plotW, plotD, plotArea, ces: null, setbacks: null };

    const buildingArea = r2(b.w * b.d);
    const south = r2(p.zMax - b.zMax);
    const north = r2(b.zMin - p.zMin);
    const west = r2(b.xMin - p.xMin);
    const east = r2(p.xMax - b.xMax);
    const frontKey = s.fence.gateSide;
    const map = { south, north, west, east };
    const front = map[frontKey];
    const sideValues = Object.entries(map).filter(([k]) => k !== frontKey).map(([, v]) => v);
    return {
      plotW, plotD, plotArea, buildingArea,
      ces: plotArea > 0 ? Math.round((buildingArea / plotArea) * 1000) / 1000 : null,
      setbacks: { south, north, west, east, front, minSide: r2(Math.min(...sideValues)) }
    };
  }

  /** Métré et estimation FCFA des ouvrages VRD (clôture, portail, pavés, assainissement). */
  function computeQuantities(site, customPrices = {}) {
    const s = normalizeSite(site);
    if (!s) return null;
    const pr = {
      fenceWallPrice: clamp(customPrices.fenceWallPrice, 0, 1e6, VRD_DEFAULTS.fenceWallPrice),
      gatePrice: clamp(customPrices.gatePrice, 0, 5e7, VRD_DEFAULTS.gatePrice),
      pavingPrice: clamp(customPrices.pavingPrice, 0, 1e6, VRD_DEFAULTS.pavingPrice),
      septicTankPrice: clamp(customPrices.septicTankPrice, 0, 5e7, VRD_DEFAULTS.septicTankPrice),
      soakawayPrice: clamp(customPrices.soakawayPrice, 0, 5e7, VRD_DEFAULTS.soakawayPrice)
    };
    const { segments, gate } = fenceSegments(s);
    const fenceLength = r2(segments.reduce((sum, seg) => sum + Math.hypot(seg.to[0] - seg.from[0], seg.to[1] - seg.from[1]), 0));
    const fenceArea = r2(fenceLength * s.fence.height);
    const fenceBlocks15 = Math.ceil(fenceArea * 12.5 * 1.05);
    const fenceConcreteM3 = r2(fenceLength * 0.4 * 0.2 + fenceLength * 0.15 * 0.15);
    const pavingArea = r2(s.paving.reduce((sum, pv) => sum + (pv.xMax - pv.xMin) * (pv.zMax - pv.zMin), 0));

    const items = [];
    if (fenceArea > 0) {
      items.push({
        id: 'vrd-cloture',
        label: `Mur de clôture H ${s.fence.height.toFixed(2).replace('.', ',')} m (maçonnerie, fondation & enduit)`,
        quantity: fenceArea,
        unit: 'm²',
        unitPrice: pr.fenceWallPrice,
        cost: Math.round(fenceArea * pr.fenceWallPrice)
      });
    }
    if (gate) {
      items.push({
        id: 'vrd-portail',
        label: `Portail métallique + portillon (${gate.width.toFixed(1).replace('.', ',')} m)`,
        quantity: 1,
        unit: 'u',
        unitPrice: pr.gatePrice,
        cost: Math.round(pr.gatePrice)
      });
    }
    if (pavingArea > 0) {
      items.push({
        id: 'vrd-paves',
        label: 'Voirie & cour en pavés autobloquants posés',
        quantity: pavingArea,
        unit: 'm²',
        unitPrice: pr.pavingPrice,
        cost: Math.round(pavingArea * pr.pavingPrice)
      });
    }
    if (s.sanitation.septicTank) {
      items.push({
        id: 'vrd-fosse',
        label: `Fosse septique toutes eaux (${s.sanitation.users} usagers)`,
        quantity: 1,
        unit: 'ft',
        unitPrice: pr.septicTankPrice,
        cost: Math.round(pr.septicTankPrice)
      });
    }
    if (s.sanitation.soakaway) {
      items.push({
        id: 'vrd-puisard',
        label: 'Puisard d’infiltration & regards de visite',
        quantity: 1,
        unit: 'ft',
        unitPrice: pr.soakawayPrice,
        cost: Math.round(pr.soakawayPrice)
      });
    }

    const totalCost = items.reduce((sum, item) => sum + item.cost, 0);
    return {
      plotArea: r2((s.parcel.xMax - s.parcel.xMin) * (s.parcel.zMax - s.parcel.zMin)),
      fenceLength,
      fenceArea,
      fenceBlocks15,
      fenceConcreteM3,
      gateWidth: gate ? gate.width : 0,
      pavingArea,
      hasSepticTank: s.sanitation.septicTank,
      hasSoakaway: s.sanitation.soakaway,
      items,
      totalCost,
      lowCost: Math.round(totalCost * 0.9),
      highCost: Math.round(totalCost * 1.15)
    };
  }

  return {
    VRD_DEFAULTS,
    buildingFootprint,
    suggestSite,
    normalizeSite,
    shiftSite,
    fenceSegments,
    computeSetbacks,
    computeQuantities
  };
});
