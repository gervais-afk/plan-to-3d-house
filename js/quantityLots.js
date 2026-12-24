/**
 * LOTS DU BORDEREAU — postes métrés sur le plan, au-delà des achats déjà chiffrés par `costEstimate.js`.
 *
 * Chaque poste porte sa quantité et la règle de calcul qui l'a produite. AUCUN PRIX ICI : un poste sans prix
 * sourcé dans le projet reste « prix à compléter », sans montant, et n'entre dans aucun total.
 * Ce qui ne se déduit pas du plan (profondeur des fouilles, nombre de prises…) n'est pas inventé : la règle
 * le dit, ou l'ouvrage figure dans NOT_COVERED.
 */
const QuantityLots = (() => {
  /** Lots dans l'ordre du chantier ; `lot` d'un poste vaut l'un de ces identifiants. */
  const LOTS = {
    terrassement: 'Lot 01 — Terrassement',
    structure: 'Lot 02 — Fondations et béton armé',
    maconnerie: 'Lot 03 — Maçonnerie',
    couverture: 'Lot 04 — Charpente, couverture et étanchéité',
    enduits: 'Lot 05 — Enduits et plafonds',
    menuiseries: 'Lot 06 — Menuiseries et garde-corps',
    revetements: 'Lot 07 — Revêtements de sol et mur',
    plomberie: 'Lot 08 — Plomberie sanitaire',
    electricite: 'Lot 09 — Électricité',
    peinture: 'Lot 10 — Peinture'
  };

  /** Ouvrages que le plan ne permet pas de quantifier : cités dans le devis plutôt que passés sous silence. */
  const NOT_COVERED = [
    'Installation de chantier, implantation, volume des fouilles, remblais et évacuation des terres (étude de sol).',
    'Armatures des semelles, dalles et linteaux, coffrages et main-d’œuvre de gros œuvre (étude de structure).',
    'Nombre de prises, d’interrupteurs et de circuits, tableau électrique, climatisation et ventilation (plans techniques).',
    'Production d’eau chaude, longueurs de réseaux, fosse septique, puisard, clôture et aménagements extérieurs.',
    'Meubles de cuisine, placards et quincaillerie particulière.'
  ];

  const FLOORS = { parquet: 'Parquet', oak: 'Parquet', wood: 'Parquet', stone: 'Pierre ou dallage', marble: 'Marbre',
    concrete: 'Sol béton, finition à préciser', deck: 'Platelage bois', carpet: 'Moquette' };
  const plain = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const WET = /\bw\W?c\b|toil|douche|\bbains?\b|salles?\s+d\W?\s*eau|\bs\W?d\W?[eb]\b|sanitaire/;
  const TERRACE = /terrass|balcon|veranda|loggia/;
  /** Appareils sanitaires : le modèle du meuble fait foi, son nom sert à défaut (« Lave-mains », « Évier inox »). */
  const FIXTURES = [
    ['wc', 'Cuvette de WC avec réservoir', /^toilet$/, /cuvette|\bwc\b/],
    ['lavabo', 'Lavabo, vasque ou lave-mains', /^(?:vanity|basin|washbasin)$/, /lavabo|vasque|lave\W?mains/],
    ['douche', 'Douche', /^shower/, /\bdouche/],
    ['baignoire', 'Baignoire', /^bathtub/, /baignoire/],
    ['bidet', 'Bidet', /^bidet/, /\bbidet/],
    ['evier', 'Évier de cuisine', /^(?:sink|kitchenSink)$/, /\bevier/]
  ];

  const levelOf = item => Number(item?.level) || 0;
  const r1 = value => Math.round(value * 10) / 10;
  const metres = value => value.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const length = wall => Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1]);
  const polygon = room => Array.isArray(room?.poly) && room.poly.length >= 3 ? room.poly : room?.bounds
    ? [[room.bounds.xMin, room.bounds.zMin], [room.bounds.xMax, room.bounds.zMin], [room.bounds.xMax, room.bounds.zMax], [room.bounds.xMin, room.bounds.zMax]] : [];
  const edges = poly => poly.map((a, i) => [a, poly[(i + 1) % poly.length]]);
  const area = poly => Math.abs(edges(poly).reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0)) / 2;
  const perimeter = room => edges(polygon(room)).reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
  const holeArea = s => Math.abs(s.xMax - s.xMin) * Math.abs(s.zMax - s.zMin) || 0;

  /** Surface d'une pièce prise par une trémie (rectangle), par découpes successives du polygone. */
  function overlap(room, hole) {
    let poly = polygon(room);
    const sides = [[0, hole.xMin, 1], [0, hole.xMax, -1], [1, hole.zMin, 1], [1, hole.zMax, -1]];
    for (const [axis, limit, sign] of sides) {
      const inside = p => (p[axis] - limit) * sign >= 0;
      poly = edges(poly).flatMap(([a, b]) => {
        const t = (limit - a[axis]) / (b[axis] - a[axis]);
        const cut = inside(a) !== inside(b) ? [[a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]] : [];
        return [...(inside(a) ? [a] : []), ...cut];
      });
      if (poly.length < 3) return 0;
    }
    return area(poly);
  }

  /** Longueur du contour d'une terrasse qui n'est pas adossée à un mur (parallèle, à moins de 30 cm). */
  function openEdge(room, walls) {
    let free = 0;
    for (const [a, b] of edges(polygon(room))) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.max(1, Math.ceil(len / 0.05));
      if (!len) continue;
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps * len, p = [a[0] + ux * t, a[1] + uz * t];
        const backed = walls.some(w => {
          const wl = length(w), wx = (w.to[0] - w.from[0]) / wl, wz = (w.to[1] - w.from[1]) / wl;
          if (!wl || Math.abs(ux * wz - uz * wx) > 0.1) return false;
          const along = (p[0] - w.from[0]) * wx + (p[1] - w.from[1]) * wz;
          const away = Math.abs((p[0] - w.from[0]) * wz - (p[1] - w.from[1]) * wx);
          return away < 0.3 && along > -0.2 && along < wl + 0.2;
        });
        if (!backed) free += len / steps;
      }
    }
    return free;
  }

  /**
   * Postes sans prix sourcé.
   * @param project projet complet (murs, pièces, meubles, trémies…)
   * @param ctx { quantities, roomArea, openingSize, isExterior, wallHeight, footingLength, footingWidth, roofType }
   * @returns {Array<{id, lot, label, quantity, unit, rule}>}
   */
  function build(project, ctx) {
    const list = key => (Array.isArray(project?.[key]) ? project[key] : []).filter(Boolean);
    const q = ctx.quantities, rooms = list('rooms'), stairs = list('stairwells');
    const walls = list('walls').filter(w => Array.isArray(w.from) && Array.isArray(w.to));
    const levels = [...rooms, ...walls].map(levelOf);
    const ground = levels.length ? Math.min(...levels) : 0, top = rooms.reduce((max, r) => Math.max(max, levelOf(r)), ground);
    const sum = (items, value) => items.reduce((total, item) => total + value(item), 0);
    const out = [];
    const add = (lot, id, label, quantity, unit, rule) => {
      const value = unit === 'u' || unit === 'ens.' ? quantity : r1(quantity);
      if (value > 0) out.push({ id, lot, label, quantity: value, unit, rule });
    };

    const at = (items, test) => items.filter(item => test(levelOf(item)));
    const wet = rooms.filter(r => WET.test(plain(r.name)));
    const slabRoof = ctx.roofType === 'dalle';
    const terraces = at(rooms, l => l > ground).filter(r => !r.habitable && TERRACE.test(plain(r.name)));
    const openings = walls.flatMap(wall => (Array.isArray(wall.openings) ? wall.openings : []).map(op =>
      ({ ...ctx.openingSize(op, ctx.wallHeight(wall)), type: op.type, sill: Number(op.sill) || 0, ext: ctx.isExterior(wall) })));
    const groundArea = sum(at(rooms, l => l === ground), ctx.roomArea);

    // --- Terrassement et gros œuvre
    add('terrassement', 'decapage', 'Décapage et mise à niveau de l’emprise', groundArea, 'm²', 'Surface des pièces et vérandas du niveau le plus bas.');
    add('terrassement', 'fouilles', `Fouilles en rigole, ${metres(ctx.footingWidth)} m de large`, ctx.footingLength, 'ml',
      'Longueur des semelles sous murs extérieurs. Profondeur à fixer par l’étude de sol.');
    add('structure', 'dallage', 'Dallage du niveau bas', groundArea, 'm²', 'Surface des pièces et vérandas du niveau le plus bas. Épaisseur à fixer par l’étude de structure.');
    const upper = at(rooms, l => l > ground);
    add('structure', 'planchers', 'Planchers des étages', upper.length ? Math.max(0, sum(upper, ctx.roomArea) - sum(at(stairs, l => l > ground), holeArea)) : 0, 'm²',
      'Surface des pièces et terrasses des étages, trémies d’escalier déduites.');
    add('structure', 'escalier', 'Escalier intérieur', top > ground ? stairs.length || top - ground : 0, 'u', 'Un escalier par trémie du plan ; à défaut, un par étage.');
    add('structure', 'linteaux', 'Linteaux au-dessus des ouvertures', sum(openings.filter(o => o.type !== 'open' || !o.fullHeight), o => o.w + 0.4), 'ml',
      'Largeur de chaque ouverture, plus 20 cm d’appui de chaque côté.');
    add('maconnerie', 'arase', 'Arase étanche en pied de murs', sum(at(walls, l => l === ground), length), 'ml', 'Longueur des murs du niveau le plus bas.');
    add('maconnerie', 'appuis', 'Appuis de fenêtre', sum(openings.filter(o => o.type !== 'door' && o.type !== 'open' && o.sill > 0.1), o => o.w), 'ml', 'Largeur des fenêtres dont l’allège dépasse 10 cm.');
    add('maconnerie', 'arcs', 'Arcs de façade', list('facade').filter(f => f.kind === 'arch').length, 'u', 'Nombre d’arcs dessinés en façade, retours compris.');
    add('maconnerie', 'colonnes', 'Colonnes dessinées au plan (fût, base et chapiteau)', list('columns').length, 'u',
      'Nombre de colonnes du plan. L’ossature en béton armé des jonctions de murs est comptée au lot 02.');

    // --- Étanchéité, enduits et plafonds
    add('couverture', 'pergola', 'Pergola', sum(list('canopies').filter(c => c.type === 'pergola'), holeArea), 'm²', 'Emprise au sol des pergolas dessinées.');
    add('couverture', 'etancheite-terrasses', 'Étanchéité des terrasses d’étage', sum(terraces.filter(r => !slabRoof || levelOf(r) < top), ctx.roomArea), 'm²',
      'Surface des terrasses et balcons d’étage ; la toiture-terrasse étanchée est comptée à part.');
    add('couverture', 'etancheite-eau', 'Étanchéité des sols de pièces d’eau', sum(wet, ctx.roomArea), 'm²', 'Surface des toilettes, douches et salles d’eau, relevés non compris.');
    const inside = 2 * q.intArea + q.extArea;
    add('enduits', 'enduit-interieur', 'Enduit des murs intérieurs', inside, 'm²', 'Deux faces des cloisons et face intérieure des murs extérieurs, ouvertures déduites.');
    add('enduits', 'enduit-facade', 'Enduit de façade', q.extArea, 'm²', 'Face extérieure des murs extérieurs, ouvertures déduites.');
    const habitable = rooms.filter(r => r.habitable), underSlab = habitable.filter(r => slabRoof || levelOf(r) < top);
    const ceilingSlab = sum(underSlab, ctx.roomArea), ceilingRoof = sum(habitable, ctx.roomArea) - ceilingSlab;
    add('enduits', 'plafond-dalle', 'Enduit de plafond sous dalle', ceilingSlab, 'm²', 'Pièces habitables situées sous un étage ou une toiture-terrasse.');
    add('enduits', 'faux-plafond', 'Faux plafond sous couverture', ceilingRoof, 'm²', 'Pièces habitables du dernier niveau, sous la charpente.');

    // --- Menuiseries : une ligne par type et par dimension
    const groups = new Map();
    for (const o of openings) {
      if (o.type === 'open') continue; // passage libre : pas de menuiserie
      const door = o.type === 'door', tall = !door && o.sill <= 0.1 && o.h >= 2;
      const kind = door ? (o.ext ? 'Porte extérieure' : 'Porte intérieure') : tall ? 'Baie ou porte-fenêtre' : o.type === 'bay' ? 'Baie vitrée' : 'Fenêtre';
      const key = `${['Porte extérieure', 'Porte intérieure', 'Baie ou porte-fenêtre', 'Baie vitrée', 'Fenêtre'].indexOf(kind)}|${kind}|${o.w.toFixed(2)}|${o.h.toFixed(2)}`;
      groups.set(key, (groups.get(key) || 0) + 1);
    }
    [...groups].map(([key, count]) => [...key.split('|'), count]).sort((a, b) => a[0] - b[0] || b[2] * b[3] - a[2] * a[3]).forEach(([, kind, w, h, count]) =>
      add('menuiseries', `menuiserie-${plain(kind).replace(/[^a-z]+/g, '-')}-${w}x${h}`, `${kind} ${metres(Number(w))} × ${metres(Number(h))} m`, count, 'u',
        'Nombre d’ouvertures du plan de ce type et de cette dimension (largeur × hauteur).'));
    add('menuiseries', 'garde-corps', 'Garde-corps des terrasses d’étage', sum(terraces, r => openEdge(r, at(walls, l => l === levelOf(r)))), 'ml',
      'Contour des terrasses d’étage non adossé à un mur. Rampe d’escalier non comprise.');

    // --- Revêtements : le carrelage est déjà un achat chiffré
    const floors = new Map();
    for (const room of rooms) {
      if (/^tiles?$/i.test(room.floorType || '')) continue;
      const label = FLOORS[room.floorType] || 'Revêtement de sol non précisé au plan';
      const holes = sum(at(stairs, l => l === levelOf(room) && l > ground), hole => overlap(room, hole));
      floors.set(label, (floors.get(label) || 0) + Math.max(0, ctx.roomArea(room) - holes));
    }
    for (const [label, value] of floors) add('revetements', `sol-${plain(label).replace(/[^a-z]+/g, '-')}`, label, value, 'm²',
      'Surface des pièces ayant ce revêtement au plan, trémies déduites, chutes non comprises.');
    const gaps = sum(openings.filter(o => o.type === 'door' || o.type === 'open' || o.sill <= 0.1), o => o.w * (o.ext ? 1 : 2));
    add('revetements', 'plinthes', 'Plinthes', Math.max(0, 2 * q.intLength + q.extLength - gaps), 'ml', 'Longueur des faces de murs intérieures, portes et baies déduites.');
    add('revetements', 'faience', 'Faïence des pièces d’eau', sum(wet, perimeter), 'ml', 'Périmètre des pièces d’eau, portes non déduites. Hauteur de pose à fixer.');

    // --- Plomberie : appareils réellement placés dans le plan
    const count = Object.fromEntries(FIXTURES.map(([id]) => [id, 0]));
    for (const item of list('furniture')) {
      const name = plain(item.name);
      const found = item.model ? FIXTURES.find(f => f[2].test(item.model)) : FIXTURES.find(f => f[3].test(name));
      if (found) count[found[0]]++;
    }
    const fixtures = sum(Object.values(count), n => n);
    for (const [id, label] of FIXTURES) add('plomberie', `sanitaire-${id}`, label, count[id], 'u', 'Nombre d’appareils placés dans le plan.');
    if (!fixtures) add('plomberie', 'sanitaire-a-implanter', 'Équipement sanitaire des pièces d’eau', wet.length, 'ens.', 'Un ensemble par pièce d’eau : aucun appareil n’est encore placé dans le plan.');
    add('plomberie', 'points-eau', 'Alimentation et évacuation des appareils', fixtures, 'u', 'Un raccordement par appareil sanitaire placé dans le plan.');

    // --- Électricité : le plan ne porte pas de réseau ; seule une base minimale est quantifiable
    const lights = list('lights').filter(l => l.type !== 'floor' && l.type !== 'table');
    add('electricite', 'points-lumineux', 'Points lumineux avec commande', sum(rooms, r => Math.max(1, lights.filter(l => l.room && l.room === r.id).length)), 'u',
      'Base minimale : un par pièce ou véranda, ou le nombre de luminaires fixes placés au plan s’il est supérieur.');
    add('electricite', 'distribution', 'Distribution électrique, prises et tableau', q.habitable, 'm²', 'Surface habitable à équiper. Nombre de prises et de circuits à fixer par le plan électrique.');

    // --- Peinture : mêmes surfaces que les enduits et plafonds
    add('peinture', 'peinture-murs', 'Peinture des murs intérieurs', inside, 'm²', 'Même surface que l’enduit intérieur, faïence non déduite.');
    add('peinture', 'peinture-plafonds', 'Peinture des plafonds', ceilingSlab + ceilingRoof, 'm²', 'Surface des pièces habitables.');
    add('peinture', 'peinture-facade', 'Peinture de façade', q.extArea, 'm²', 'Même surface que l’enduit de façade.');
    return out;
  }

  return { LOTS, NOT_COVERED, build };
})();

if (typeof window !== 'undefined') window.QuantityLots = QuantityLots;
if (typeof module !== 'undefined') module.exports = QuantityLots;
