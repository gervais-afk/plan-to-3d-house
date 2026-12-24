/**
 * PROMPTS IA PILOTÉS PAR LE PROJET
 * Le rendu IA n'est plus une illustration générique : son prompt est déduit du modèle (pièce, finitions
 * réellement affichées, soleil calculé par SolarStudy, ville du métré). Le socle de fidélité géométrique reste
 * toujours en tête et n'est jamais modifié par les données.
 * Les `tags` renvoyés sont enregistrés dans le manifeste pour savoir, plus tard, de quel état du projet
 * provient chaque image (pièce, finitions, heure, version du plan).
 */
const AiPrompt = (() => {
  const FIDELITY = {
    interior: 'Create a high-end Calm Luxury architectural interior visualization based on the attached Three.js reference. Preserve the original camera viewpoint, crop, perspective, room dimensions, structural geometry, wall and ceiling outlines, doors, windows, glazing, and the position and scale of all architectural elements. Do not invent rooms, openings, structural components, or alter the silhouette. Upgrade materials and light only.',
    exterior: 'Create a high-end Calm Luxury architectural exterior visualization based on the attached Three.js reference. Preserve the original camera viewpoint, crop, perspective, building volumes, roof lines, facade geometry, doors, windows, glazing, terraces, and the position and scale of all architectural elements. Do not invent storeys, wings, openings, structural components, or alter the silhouette. Upgrade materials, landscape and light only.',
    plan2d: 'Transform this exact 2D architectural floor plan drawing into an elite, magazine-quality colored presentation floor plan (strict top-down view, plan de vente / plan commercial colorisé, Architectural Digest / Detail editorial style). Preserve the strict 2D orthogonal top-down projection and the exact geometry of all walls, partitions, doors, windows, verandas, and room boundaries: do not rotate, shift, slant, tilt into 3D perspective, or invent new rooms or walls.',
    section2d: 'Transform this exact 2D architectural cross-section drawing into an ultra-crisp Calm Luxury colored architectural presentation section. Strictly preserve the exact orthographic 2D section silhouette, foundation footings, floor slab levels, horizontal terrace parapets/guardrails, symmetrical roof truss pitch and ridge height, and every cut wall and opening from the reference. Do not invent sloping walls, extra roofs, dormers, chimneys, or elements in the empty sky margin.',
    roof2d: 'Transform this exact 2D architectural roof plan drawing into an ultra-crisp Calm Luxury colored presentation roof plan (strict orthographic top-down view). Strictly preserve the exact ridge lines, hip/valley intersections, roof slopes, overhangs, and structural truss cutaway boundaries from the reference. Do not rotate, tilt into perspective, or alter the roof footprint.'
  };

  const CLOSING = {
    interior: 'Keep the existing furniture layout and circulation clear; add only sparse, correctly scaled styling where it cannot conceal or alter the architecture. Avoid people, vehicles, neighboring buildings, text, captions, logos, watermarks, and decorative elements that are not supported by the reference.',
    exterior: 'Keep every existing tree, hedge, fence, path and terrace exactly where the reference shows it, translating simplified 3D trees and hedges into authentic local tropical species (mango trees, palms, bougainvillea, broad-leaf shrubs): do not remove, add or move trees, and every shadow must be cast by an object visible in the image. Keep each opening as it is: an open bay stays open, a door stays a door, a window stays a window; do not turn openings into sliding glass doors. Do not place furniture, beds, rugs, lamps or curtains outdoors. Keep planting low and away from openings so it never hides or alters the architecture. Avoid people, vehicles, neighboring buildings, text, captions, logos, watermarks, and elements not supported by the reference.',
    plan2d: 'Infill solid walls with deep matte charcoal poché and subtle cast shadows. Add tastefully scaled minimalist top-down furniture and subtle potted plants. Keep all spaces clearly readable, with clean linen-white background, crisp lines, and refined architectural palette. No perspective distortion, no tilt, strictly 2D flat top-down. No text, logos or watermarks added.',
    section2d: 'Use refined architectural materials (honed travertine, warm oak timber trusses, matte lime plaster, subtle ground hatch below grade) on a clean warm linen-white background. Keep the sky area completely clean above the roof profile. Do not render people, vehicles, logos, watermarks, or invented text annotations.',
    roof2d: 'Render standing-seam / corrugated matte charcoal-slate roof sheets with subtle directional sun shading, warm timber structure in the cutaway zone, and restrained tropical landscaping strictly outside the building footprint. Strictly 2D flat top-down orthographic view, no text, logos or watermarks added.'
  };

  /**
   * Mise en scène « vitrine » (o.styling = 'showcase') : le bâtiment reste intouchable, le décor est dessiné.
   * Sans elle, l'IA se contentait de refaire la maquette en plus net.
   */
  const SHOWCASE_LOCK = 'ABSOLUTE LOCK: the walls, openings, columns, arches, balconies, stairs, roof shape and camera come from the reference and never move, appear, disappear or change size. Everything below is styling placed on or around that locked architecture.';
  const SHOWCASE_INTERIOR = {
    common: 'Go far beyond a simple re-render: deliver a finished, art-directed interior worthy of a luxury magazine cover. Design the ceiling as a feature: a shallow gypsum tray or floating panel with concealed warm LED cove, slim timber slats or a fine wood inlay, recessed spots and one sculptural pendant suited to the room, all inside the existing ceiling outline and above every lintel. Give every existing piece of furniture a premium version at the same place and the same footprint: real upholstery weave, stitched leather, solid iroko and walnut, honed stone, brushed brass. Layer the light: cove, wall washers, lamps and daylight with soft believable shadows. Wall finishes may be upgraded on existing walls only: textured lime plaster, fluted wood panel, travertine or book-matched stone. Add curtains at existing windows, art inspired by Cameroonian craft (Bamileke ndop textile, Bamoun bronze, raffia, carved wood), books, plants and tableware at true scale, never in front of an opening or a circulation path.',
    living: 'Dress the main blank wall as a media wall with a large slim television, a floating walnut console, vertical slats and hidden LED light.',
    dining: 'Set the table for guests, with a long sculptural pendant centred above the existing table.',
    kitchen: 'Premium cabinet fronts, stone backsplash, integrated appliances, under-cabinet light and fresh local produce on the worktop.',
    suite: 'Upholstered headboard wall, layered hotel-grade bed linen, bedside pendants and a slim wall television.',
    bedroom: 'Upholstered headboard, layered bed linen, bedside lights and a slim wall television when a blank wall faces the bed.',
    bathroom: 'Large-format stone, backlit mirror, brushed brass fittings, folded towels and a small plant.',
    office: 'Bespoke shelving on a blank wall, task lamp and a large monitor.',
    circulation: 'Warm wall lights, a slim console if width allows, and one artwork.'
  };
  const SHOWCASE_EXTERIOR = 'Go far beyond a simple re-render: deliver a hero marketing photograph with instant wow effect. You may enrich the facade skin with premium materials on existing wall surfaces only, keeping every edge and opening: partial natural stone or travertine cladding, fluted or vertical timber-look panels, textured mineral render, crisp mouldings around arches, slim bronze-black window frames, glass or fine metal balustrades inside the existing railing outline, quality roof tiles in the existing roof shape. Add architectural lighting: wall washers, veranda downlights and path lights. Design the grounds around the building: clean paved driveway, lawn, layered tropical planting (royal palms, bougainvillea, frangipani, strelitzia) kept low and clear of the facade, a subtle neighbourhood skyline far behind, dramatic but natural sky. Place one or two modern premium cars (no readable plate or logo) on the driveway, at true scale and never hiding an opening.';
  const SHOWCASE_PEOPLE = 'Include one to three real Black African people, Cameroonian, with natural deep brown skin, authentic hair (braids, natural afro, short fade) and elegant contemporary clothing, some with tasteful local wax or ndop details. Candid natural gestures, correct anatomy and hands, true human scale (about 1.70 m against a 2.10 m door), mid-ground, never hiding a door, window, column or arch.';
  const SHOWCASE_CLOSING = 'No text, captions, logos or watermarks. Photorealistic architectural photography, straight verticals, real camera exposure, rich but believable contrast.';

  // Identifiants des finitions (sélecteurs client, ClientFinishes) et des sols du modèle (room.floorType).
  const FLOORS = {
    oak: 'light natural oak parquet with fine matte oil finish',
    parquet: 'warm natural oak parquet with fine matte oil finish',
    tile: 'large-format anthracite grey porcelain tiles with tight joints',
    tiles: 'large-format light porcelain tiles with tight joints',
    concrete: 'seamless polished waxed concrete (béton ciré) floor',
    stone: 'honed natural limestone slabs'
  };
  const FACADES = {
    plaster: 'smooth white mineral render (crépi blanc)',
    timber: 'contemporary vertical timber cladding',
    stone: 'natural stone facade cladding'
  };

  // Usage déduit du nom de la pièce : règles ordonnées, la première qui correspond l'emporte.
  const ROOM_USES = [
    [/cuisine|kitchen/, 'kitchen', 'a calm contemporary kitchen with clean worktops'],
    [/s(é|e)jour|salon|living|v(é|e)randa/, 'living', 'an airy living room open to its glazing'],
    [/suite|parental/, 'suite', 'a serene master suite'],
    [/chambre|bedroom/, 'bedroom', 'a quiet, restful bedroom'],
    [/salle d.?eau|salle de bain|bain|douche|wc|toilette/, 'bathroom', 'a refined bathroom with water-resistant finishes'],
    [/bureau|office/, 'office', 'a focused home office'],
    [/hall|entr(é|e)e|d(é|e)gagement|couloir|circulation/, 'circulation', 'an entrance and circulation space'],
    [/salle (à|a) manger|dining/, 'dining', 'a dining room']
  ];

  const CLIMATES = {
    douala: 'humid coastal tropical climate of Douala, Cameroon: warm luminous equatorial daylight, soft hazy tropical sky, lush broad-leaf plants, palms and mango foliage',
    'buea-kribi': 'coastal tropical climate of Cameroon: warm equatorial daylight, soft hazy sky, lush palms and broad-leaf vegetation',
    yaounde: 'green hilly equatorial climate of Yaoundé: clear tropical sky, dense green vegetation',
    ebolowa: 'equatorial forest climate: humid sky, dense green vegetation',
    bafoussam: 'cool western highlands climate: clear sky, green terraced vegetation',
    bamenda: 'cool western highlands climate: clear sky, green terraced vegetation',
    ngaoundere: 'Adamawa plateau climate: open sky, savanna grasses and scattered trees',
    garoua: 'dry Sudanian climate: bright sky, savanna trees, dry grasses',
    maroua: 'Sahelian climate: bright dry sky, sparse acacias and dry grasses'
  };

  CLIMATES.buea = CLIMATES.kribi = CLIMATES['buea-kribi'];

  const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const compass = azimuth => COMPASS[Math.round(((azimuth % 360) + 360) % 360 / 45) % 8];

  /**
   * Soleil géographique (indépendant de l'orientation du modèle) : azimut depuis le nord et hauteur en degrés.
   * Sans géolocalisation, on reprend la trajectoire indicative de SolarStudy avec un nord à 0°.
   */
  function sunAt(hour, geo, solar) {
    if (!solar || !Number.isFinite(hour)) return null;
    if (geo) {
      const p = solar.position(hour, 0, { ...geo, north: 0 });
      return { hour, azimuth: p.azimuth, altitude: p.altitude };
    }
    const p = solar.sample(hour, 0);
    const azimuth = (Math.atan2(p.x, -p.z) * 180 / Math.PI + 360) % 360;
    return { hour, azimuth, altitude: Math.asin(Math.max(-1, Math.min(1, p.y))) * 180 / Math.PI };
  }

  function lightPhrase(sun, night, kind) {
    const inside = kind === 'interior';
    if (night || (sun && sun.altitude < 0)) {
      return inside
        ? 'Blue-hour evening: deep blue dusk sky beyond the glazing, warm 2700 K lamps, soft pools of light, no harsh light.'
        : 'Blue-hour evening: deep blue dusk sky, warm 2700 K interior lamps glowing through the existing glazing, discreet garden lighting.';
    }
    if (!sun) return inside ? 'Soft natural daylight filtered through the existing glazing.' : 'Soft natural daylight under a luminous sky.';
    const from = compass(sun.azimuth), alt = sun.altitude;
    if (alt < 15) return `Low golden-hour sun from the ${from}: long warm raking light and soft long shadows${inside ? ' through the existing openings' : ' across the facades'}.`;
    if (alt < 40) return `Warm directional sunlight from the ${from} at mid height: crisp but gentle shadows${inside ? ', light filtered through the existing glazing' : ' on the facades and terraces'}.`;
    return `High tropical midday sun from the ${from}: bright, softened by roof overhangs and verandas, short shadows${inside ? ', diffuse luminous interior light' : ''}.`;
  }

  function roomUse(room) {
    const name = String(room?.name || '').toLowerCase();
    const rule = ROOM_USES.find(([pattern]) => pattern.test(name));
    return rule ? { use: rule[1], phrase: rule[2] } : null;
  }

  /** Empreinte courte FNV-1a (8 caractères hex) déterministe navigateur/Node. */
  function hashText(text) {
    const source = String(text ?? '');
    let hash = 0x811c9dc5;
    for (let i = 0; i < source.length; i++) {
      hash ^= source.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  /** Graine numérique déterministe reproductible par projet, vue et version de plan. */
  function deterministicSeed(slug, itemId, planVer = '', baseSeed = null) {
    if (Number.isInteger(baseSeed) && baseSeed >= 0 && baseSeed <= 2147483647) {
      const offset = parseInt(hashText(`${slug || ''}:${itemId || ''}:${planVer || ''}`).slice(0, 4), 16) || 0;
      return (baseSeed + offset) % 2147483647;
    }
    const hex = hashText(`seed:${slug || 'project'}:${itemId || 'view'}:${planVer || 'v1'}`);
    return (parseInt(hex, 16) % 2147483646) + 1;
  }

  /** Normalise la Bible Matériaux & Lumière d'un projet (persistée dans project.json). */
  function normalizeStyleBible(raw) {
    const b = raw && typeof raw === 'object' ? raw : {};
    const clean = (v, max = 140) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
    const seedNum = Number(b.seed);
    return {
      paletteName: clean(b.paletteName || 'Calm Luxury Tropical', 80),
      facadeFinish: clean(b.facadeFinish || '', 140),
      floorFinish: clean(b.floorFinish || '', 140),
      woodTone: clean(b.woodTone || '', 120),
      joineryFinish: clean(b.joineryFinish || '', 120),
      lightingMood: clean(b.lightingMood || '', 160),
      strictNoPeople: b.strictNoPeople !== false,
      seed: Number.isInteger(seedNum) && seedNum >= 0 && seedNum <= 2147483647 ? seedNum : null,
      anchors: {
        exterior: clean(b.anchors?.exterior || '', 260) || null,
        interior: clean(b.anchors?.interior || '', 260) || null
      },
      cameras: Array.isArray(b.cameras) ? b.cameras.slice(0, 24) : []
    };
  }

  function styleBibleVersion(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const norm = normalizeStyleBible(raw);
    return hashText(JSON.stringify({
      paletteName: norm.paletteName,
      facadeFinish: norm.facadeFinish,
      floorFinish: norm.floorFinish,
      woodTone: norm.woodTone,
      joineryFinish: norm.joineryFinish,
      lightingMood: norm.lightingMood,
      strictNoPeople: norm.strictNoPeople,
      seed: norm.seed,
      anchors: norm.anchors
    }));
  }

  function styleBiblePhrase(raw, kind) {
    if (!raw || typeof raw !== 'object') return '';
    const norm = normalizeStyleBible(raw);
    const cues = [];
    if (norm.paletteName) cues.push(`project palette "${norm.paletteName}"`);
    if (kind !== 'interior' && norm.facadeFinish) cues.push(`facade: ${norm.facadeFinish}`);
    if (norm.floorFinish) cues.push(`flooring: ${norm.floorFinish}`);
    if (norm.woodTone) cues.push(`timber/millwork: ${norm.woodTone}`);
    if (norm.joineryFinish) cues.push(`joinery & frames: ${norm.joineryFinish}`);
    if (norm.lightingMood) cues.push(`lighting consistency: ${norm.lightingMood}`);
    if (!cues.length) return '';
    return `Locked project style bible (keep strictly identical across every view of this building): ${cues.join('; ')}.`;
  }

  /** Empreinte courte et stable de la géométrie (murs + pièces) : change dès que le plan change. */
  function planVersion(data) {
    const source = JSON.stringify({ walls: data?.walls || [], rooms: (data?.rooms || []).map(r => [r.id, r.bounds, r.level]) });
    return hashText(source);
  }

  function inventoryPhrase(inv, kind) {
    if (!inv || typeof inv !== 'object' || kind === 'plan2d' || kind === 'section2d' || kind === 'roof2d') return '';
    const bits = [];
    if (Number.isFinite(inv.wallHeight) && inv.wallHeight > 0) bits.push(`ceiling height ${Number(inv.wallHeight).toFixed(2)} m`);
    const counts = [];
    if (Number.isInteger(inv.windows)) counts.push(`${inv.windows} window${inv.windows === 1 ? '' : 's'}`);
    if (Number.isInteger(inv.bays)) counts.push(`${inv.bays} large bay${inv.bays === 1 ? '' : 's'}`);
    if (Number.isInteger(inv.doors)) counts.push(`${inv.doors} door${inv.doors === 1 ? '' : 's'}`);
    if (Number.isInteger(inv.columns) && inv.columns > 0) counts.push(`${inv.columns} column${inv.columns === 1 ? '' : 's'}`);
    if (counts.length) bits.push(`visible openings/structure in frame: exactly ${counts.join(', ')}`);
    if (Array.isArray(inv.furnitureNames) && inv.furnitureNames.length && kind === 'interior') {
      bits.push(`visible furniture already placed: ${inv.furnitureNames.slice(0, 6).join(', ')}`);
    }
    if (!bits.length) return '';
    const blankRule = inv.blankWalls > 0
      ? ' Keep all blank walls completely solid with zero invented windows, doors, niches, or extra partitions.'
      : ' Do not add, remove, widen, or shift any opening.';
    return `Strict geometric inventory locked to the camera frustum: ${bits.join('; ')}.${blankRule}`;
  }

  /**
   * @param {object} o
   * @param {'interior'|'exterior'|'plan2d'} o.kind
   * @param {object} [o.room]      pièce du modèle ({ name, floorType })
   * @param {object} [o.finishes]  { floor, facade } : identifiants choisis ('' ou absent = finition du projet)
   * @param {object} [o.sun]       { hour, azimuth, altitude } (voir sunAt)
   * @param {boolean} [o.night]
   * @param {string} [o.city]      clé de ville du métré (douala, yaounde…)
   * @param {string} [o.planVersion]
   * @param {object} [o.inventory] inventaire géométrique visible dans le frustum ({ windows, doors, bays, columns, wallHeight, furnitureNames, blankWalls })
   * @param {boolean} [o.hasStructuralGuide] si une 2e référence d'arêtes/profondeur géométriques est jointe
   * @param {boolean} [o.hasStyleAnchor] si une référence de cohérence matériaux/lumière du projet est jointe
   * @param {number} [o.anchorIndex] index 1-based de l'image ancre dans input_references
   * @param {string} [o.styling] 'showcase' : plafond dessiné, lumières, TV, décor, voitures, jardin, personnes ; sinon rendu sobre
   * @param {boolean} [o.people] false : pas de personne dans la mise en scène
   * @param {string} [o.retryHint] consigne ciblée en cas de ré-essai après écart FidelityCheck
   */
  function build(o = {}) {
    const kind = FIDELITY[o.kind] ? o.kind : 'interior';
    const finishes = o.finishes || {};
    const floorId = FLOORS[finishes.floor] ? finishes.floor : (FLOORS[o.room?.floorType] ? o.room.floorType : null);
    const facadeId = FACADES[finishes.facade] ? finishes.facade : null;
    const use = kind === 'interior' ? roomUse(o.room) : null;
    const climate = CLIMATES[o.city] || null;
    const parts = [FIDELITY[kind]];

    const showcase = o.styling === 'showcase' && (kind === 'interior' || kind === 'exterior');
    if (showcase) parts[0] = parts[0].replace(/ Upgrade [^.]*\.$/, '');
    const is2dPlate = kind === 'plan2d' || kind === 'section2d' || kind === 'roof2d';
    if (o.hasStructuralGuide && !is2dPlate) {
      parts.push('Reference image 1 provides the exact framing, camera perspective, and material zones; reference image 2 is a pure geometric architectural line/depth blueprint locking every wall edge, ceiling line, lintel, sill, column, and opening boundary—align all architecture strictly to reference image 2 with zero drift.');
    }
    const invLine = inventoryPhrase(o.inventory, kind);
    if (invLine) parts.push(invLine);

    const bibleLine = styleBiblePhrase(o.styleBible, kind);
    const bibleVer = styleBibleVersion(o.styleBible);

    if (kind === 'plan2d') {
      parts.push(floorId && FLOORS[finishes.floor]
        ? `Render all habitable floors in ${FLOORS[floorId]}; wet rooms in matching light porcelain tiles; verandas and porches in fine-jointed outdoor stone paving.`
        : 'Render floor finishes according to space: warm natural oak parquet in bedrooms, polished light stone or porcelain tiles in living spaces and kitchen, fine-jointed outdoor stone paving on verandas and porches.');
      if (bibleLine) parts.push(bibleLine);
    } else if (kind === 'section2d' || kind === 'roof2d') {
      if (bibleLine) parts.push(bibleLine);
    } else {
      if (use) parts.push(`The space is ${use.phrase}${o.room?.name ? ` (« ${o.room.name} »)` : ''}.`);
      // Sans finition choisie, la façade garde sa couleur : un essai réel avait viré un enduit blanc au beige.
      const materials = kind === 'interior'
        ? [floorId ? `floor in ${FLOORS[floorId]}` : null, 'walls in light warm mineral lime plaster', showcase ? 'designed ceiling in warm off-white with timber accents' : 'clean flat matte off-white ceiling', 'matte black aluminium window frames']
        : [facadeId ? `facade in ${FACADES[facadeId]}` : showcase ? 'main facade colour as in the reference, enriched with premium accents' : 'facade colour and finish exactly as in the reference', 'matte black aluminium window frames', 'restrained natural stone details'];
      parts.push(`Materials, exactly as specified by the project: ${materials.filter(Boolean).join(', ')}.`);
      if (bibleLine) parts.push(bibleLine);
      parts.push(lightPhrase(o.sun, o.night, kind));
      if (climate) parts.push(kind === 'exterior' ? `Site context: ${climate}.` : `Views through the glazing show a ${climate.split(':')[0]} with soft green vegetation.`);
      if (o.hasStyleAnchor) {
        const idx = Number.isInteger(o.anchorIndex) && o.anchorIndex >= 2 ? o.anchorIndex : (o.hasStructuralGuide ? 3 : 2);
        parts.push(`Match the exact plaster tone, timber grain, stone finish, and daylight mood of reference image ${idx} so this view belongs seamlessly to the same building, without copying its geometry.`);
      }
    }
    if (typeof o.retryHint === 'string' && o.retryHint.trim()) {
      parts.push(o.retryHint.trim());
    }
    if (showcase) {
      parts.push(SHOWCASE_LOCK);
      if (kind === 'interior') parts.push(SHOWCASE_INTERIOR.common, SHOWCASE_INTERIOR[use?.use] || '');
      else parts.push(SHOWCASE_EXTERIOR, 'Each opening stays what it is: an open bay stays open, a door stays a door, a window stays a window. Do not place furniture, beds, rugs, lamps or curtains outdoors, except weatherproof seating on an existing terrace or veranda.');
      // Une salle d'eau se montre sans personne.
      if (o.people !== false && use?.use !== 'bathroom') parts.push(SHOWCASE_PEOPLE);
      parts.push(SHOWCASE_CLOSING);
    } else parts.push(CLOSING[kind]);

    const tags = {
      kind,
      room: o.room?.id || null,
      use: use?.use || null,
      floor: floorId,
      facade: facadeId,
      hour: o.sun && Number.isFinite(o.sun.hour) ? Math.round(o.sun.hour * 100) / 100 : null,
      sun: o.sun && !o.night ? `${compass(o.sun.azimuth)} ${Math.round(o.sun.altitude)}°` : (o.night ? 'night' : null),
      city: climate ? o.city : null,
      planVersion: o.planVersion || null,
      ...(bibleVer ? { styleBibleVersion: bibleVer } : {}),
      ...(o.hasStructuralGuide ? { multiPass: true } : {}),
      ...(o.hasStyleAnchor ? { styleAnchor: true } : {}),
      ...(showcase ? { styling: 'showcase' } : {})
    };
    return { prompt: parts.filter(Boolean).join(' '), tags };
  }

  const FLOOR_LABELS_FR = {
    oak: 'parquet chêne naturel',
    parquet: 'parquet bois chaleureux',
    wood: 'parquet bois',
    tile: 'carrelage grand format',
    tiles: 'carrelage clair',
    concrete: 'béton ciré',
    stone: 'pierre naturelle',
    marble: 'marbre clair'
  };

  const WARM_COPY = {
    living: 'Un espace de vie accueillant et lumineux, pensé pour les moments partagés et la douceur du quotidien.',
    dining: 'Un lieu convivial et baigné de lumière naturelle, conçu pour réunir famille et invités dans le calme.',
    kitchen: 'Une cuisine contemporaine fonctionnelle et chaleureuse, aux lignes sobres et aux circulations fluides.',
    suite: 'Un refuge apaisant et élégant, dédié au repos, à l’intimité et à la lumière douce.',
    bedroom: 'Une chambre sereine et confortable, imaginée comme un cocon reposant aux proportions équilibrées.',
    bathroom: 'Une pièce d’eau soignée aux finitions minérales, pensée comme une parenthèse de bien-être.',
    office: 'Un espace de travail calme et inspirant, propice à la concentration dans une atmosphère chaleureuse.',
    circulation: 'Un seuil lumineux qui distribue naturellement les espaces et accompagne le regard vers les pièces de vie.'
  };

  /**
   * Génère un descriptif court, chaleureux et strictement fidèle aux données réelles de la pièce
   * (nom, surface mesurée, niveau, revêtement de sol) — sans jamais inventer d’équipement inexistant.
   */
  function warmRoomCaption(room, options = {}) {
    const rawName = String(room?.name || options.label || '').trim();
    const displayName = rawName.replace(/\s*—\s*Rendu IA$/i, '').replace(/^Vue\s+—\s+/i, '').trim() || 'Espace intérieur';
    const match = roomUse({ name: displayName });
    const baseSentence = match ? WARM_COPY[match.use] : 'Un volume harmonieux pensé pour le confort, la lumière naturelle et la qualité des matières.';
    const areaVal = Number.isFinite(room?.area) && room.area > 0
      ? room.area
      : (room?.bounds ? Math.max(0, room.bounds.xMax - room.bounds.xMin) * Math.max(0, room.bounds.zMax - room.bounds.zMin) : 0);
    const details = [];
    if (areaVal >= 1) details.push(`${Math.round(areaVal * 10) / 10} m²`.replace('.', ','));
    if (Number(room?.level) > 0) details.push(`à l’étage R+${Number(room.level)}`);
    const floorKey = options.floor || room?.floorType;
    if (floorKey && FLOOR_LABELS_FR[floorKey]) details.push(`sol en ${FLOOR_LABELS_FR[floorKey]}`);
    const qualifier = details.length ? ` (${details.join(' · ')})` : '';
    return `${displayName}${qualifier} — ${baseSentence}`;
  }

  /**
   * Construit un prompt vidéo réaliste (Seedance / Runway Gen-4 / Luma / Veo / Wan VACE)
   * combinant fidélité architecturale stricte, cinématographie très lente et vie naturelle
   * (personnages en mouvement doux + végétation/ciel/lumière extérieure vivants).
   */
  function buildVideoPrompt({ kind = 'exterior', movement = '', room = null, city = 'douala', livingPeople = true, livingEnvironment = true, pace = 'slow' } = {}) {
    const inside = kind === 'interior';
    const climate = CLIMATES[city] || CLIMATES.douala;
    const isContemplative = pace === 'contemplative' || pace === 'contemplatif';
    const roomName = typeof room === 'string' ? room : room?.name;
    const paceCue = isContemplative
      ? 'Ultra-slow, meditative architectural cinema gimbal glide (24 fps, 35mm prime lens, buttery stabilization, lingering smoothly so every volume and material breathes).'
      : 'Very slow, fluid architectural steadicam glide (24 fps, natural depth of field, zero abrupt camera cuts or rapid turns).';
    const lock = inside
      ? 'Strictly preserve the exact architecture, walls, floor plan, ceiling lines, doors, windows, columns, and furniture proportions from the reference frame. Do not alter or invent structural geometry.'
      : 'Strictly preserve the exact building volumes, rooflines, facades, verandas, columns, doors, windows, and garden layout from the reference frame. Do not alter or invent storeys or openings.';
    const parts = [lock, paceCue];
    if (movement) parts.push(`Camera motion: ${movement}.`);
    if (roomName && inside) parts.push(`Interior setting: « ${roomName} » bathed in soft natural light.`);
    if (livingEnvironment) {
      parts.push(inside
        ? `Living environment: warm daylight and dappled sunbeams drift subtly across the floor and lime-plaster walls; sheer linen curtains breathe gently in a soft breeze; through the glazing, tropical garden trees and palms sway naturally in the wind (${climate.split(':')[0]}).`
        : `Living environment (${climate}): a gentle tropical breeze smoothly sways palm fronds, mango leaves, hedges, and grass; soft high clouds drift across the warm sky, creating subtle shifting dappled shadows across the facade, veranda, and lawn; distant birds glide across the upper sky.`);
    }
    if (livingPeople) {
      parts.push(inside
        ? 'Natural human presence: one or two stylishly dressed Black African (Cameroonian) residents appear naturally in the background — relaxing calmly in the seating area or strolling unhurriedly toward the veranda with subtle, lifelike posture and head movement, never obstructing the architecture.'
        : 'Natural human presence: two or three Black African (Cameroonian) residents dressed in understated contemporary attire bring authentic human scale — strolling calmly along the garden path, stepping onto the shaded veranda, or conversing softly on the terrace with fluid, realistic motion.');
    }
    parts.push('Photorealistic architectural film color grading, natural filmic dynamic range, crisp textures, no text, no watermarks, no morphing walls.');
    return parts.join(' ');
  }

  return {
    build, buildVideoPrompt, sunAt, planVersion, hashText, deterministicSeed,
    normalizeStyleBible, styleBibleVersion, styleBiblePhrase,
    compass, warmRoomCaption, FLOORS, FACADES
  };
})();

if (typeof module !== 'undefined') module.exports = AiPrompt;
