/**
 * CODE COMPLIANCE — Vérification de conformité réglementaire
 * 
 * Vérifie automatiquement la conformité d'un projet selon :
 * - PLU (Plan Local d'Urbanisme) : CES, COS, hauteur, recul, espaces verts
 * - RE2020 (Réglementation Environnementale) : Bbio simplifié, baies vitrées
 * - PMR (Personnes à Mobilité Réduite) : accessibilité
 * - Habitabilité : surfaces minimales, hauteur sous plafond
 * 
 * Compatible navigateur et Node.js.
 */
const CodeCompliance = (() => {
  'use strict';

  // =====================================================================
  // RÈGLES RÉGLEMENTAIRES
  // =====================================================================

  const PLU_RULES = {
    // Coefficient d'Emprise au Sol (max 40% en zone résidentielle)
    maxCES: 0.40,
    // Coefficient d'Occupation des Sol (max 1.5 en zone résidentielle)
    maxCOS: 1.5,
    // Hauteur maximale (12m en zone résidentielle)
    maxHeight: 12,
    // Recul par rapport aux limites (3m minimum)
    minSetback: 3,
    // Espaces verts minimum (20% de la surface du terrain)
    minGreenSpace: 0.20
  };

  const RE2020_RULES = {
    // Besoin Bioclimatique (Bbio) max selon zone
    // Zone H1a (nord) : 60, H2c (sud) : 50, H3 (littoral) : 45
    maxBbio: {
      H1: 60,
      H2: 55,
      H3: 45
    },
    // Ratio baies vitrées / surface habitable (min 1/6)
    minBayRatio: 1 / 6,
    // Surface de baies minimum par pièce habitable
    minBayPerRoom: 0.5 // m²
  };

  const PMR_RULES = {
    // Largeur minimum passage
    minCirculationWidth: 1.20,
    // Largeur minimum porte
    minDoorWidth: 0.90,
    // Pente maximum rampe
    maxRampSlope: 0.05,
    // Espace rotation minimum
    minRotationDiameter: 1.50,
    // Hauteur seuil maximum
    maxThresholdHeight: 0.02
  };

  const HABITABILITY_RULES = {
    // Surfaces minimales par type de pièce (m²)
    minSurface: {
      sejour: 14,
      chambre: 9,
      cuisine: 7,
      sdb: 3.5,
      wc: 1.5,
      bureau: 6,
      default: 5
    },
    // Hauteur sous plafond minimum
    minCeilingHeight: 2.20,
    // Éclairage naturel obligatoire pour pièces habitables
    requireNaturalLight: true
  };

  // =====================================================================
  // VÉRIFICATION PLU
  // =====================================================================

  /**
   * Vérifie la conformité au PLU.
   * @param {object} project — { rooms, walls, terrain }
   * @param {object} terrain — { area, width, depth }
   * @returns {object} — { compliant: bool, violations: [], warnings: [] }
   */
  function checkPLU(project, terrain) {
    const violations = [];
    const warnings = [];
    
    if (!terrain || !terrain.area) {
      return { compliant: true, violations, warnings: ['Terrain non défini, vérification PLU ignorée'] };
    }
    
    // 1. CES (Coefficient d'Emprise au Sol)
    const builtArea = computeBuiltArea(project);
    const ces = builtArea / terrain.area;
    
    if (ces > PLU_RULES.maxCES) {
      violations.push({
        rule: 'CES',
        value: round2(ces * 100) + '%',
        limit: (PLU_RULES.maxCES * 100) + '%',
        message: `Emprise au sol ${(ces * 100).toFixed(1)}% dépasse le maximum autorisé ${PLU_RULES.maxCES * 100}%`
      });
    }
    
    // 2. COS (Coefficient d'Occupation des Sol)
    const totalFloorArea = computeTotalFloorArea(project);
    const cos = totalFloorArea / terrain.area;
    
    if (cos > PLU_RULES.maxCOS) {
      violations.push({
        rule: 'COS',
        value: round2(cos),
        limit: PLU_RULES.maxCOS,
        message: `COS ${cos.toFixed(2)} dépasse le maximum autorisé ${PLU_RULES.maxCOS}`
      });
    }
    
    // 3. Hauteur maximale
    const maxHeight = computeMaxHeight(project);
    if (maxHeight > PLU_RULES.maxHeight) {
      violations.push({
        rule: 'Hauteur',
        value: round2(maxHeight) + 'm',
        limit: PLU_RULES.maxHeight + 'm',
        message: `Hauteur ${maxHeight.toFixed(2)}m dépasse le maximum autorisé ${PLU_RULES.maxHeight}m`
      });
    }
    
    // 4. Recul par rapport aux limites
    const setbacks = computeSetbacks(project, terrain);
    if (setbacks.min < PLU_RULES.minSetback) {
      warnings.push({
        rule: 'Recul',
        value: round2(setbacks.min) + 'm',
        limit: PLU_RULES.minSetback + 'm',
        message: `Recul minimum ${setbacks.min.toFixed(2)}m inférieur au recommandé ${PLU_RULES.minSetback}m`
      });
    }
    
    // 5. Espaces verts
    const greenSpace = computeGreenSpace(project, terrain);
    const greenRatio = greenSpace / terrain.area;
    
    if (greenRatio < PLU_RULES.minGreenSpace) {
      warnings.push({
        rule: 'Espaces verts',
        value: round2(greenRatio * 100) + '%',
        limit: (PLU_RULES.minGreenSpace * 100) + '%',
        message: `Espaces verts ${(greenRatio * 100).toFixed(1)}% inférieurs au minimum recommandé ${PLU_RULES.minGreenSpace * 100}%`
      });
    }
    
    return {
      compliant: violations.length === 0,
      violations,
      warnings,
      metrics: {
        ces: round2(ces),
        cos: round2(cos),
        maxHeight: round2(maxHeight),
        minSetback: round2(setbacks.min),
        greenRatio: round2(greenRatio)
      }
    };
  }

  function computeBuiltArea(project) {
    const rooms = project.rooms || [];
    return rooms.reduce((sum, r) => sum + (r.area || 0), 0);
  }

  function computeTotalFloorArea(project) {
    // Pour l'instant, même chose que builtArea (pas de multi-niveaux)
    return computeBuiltArea(project);
  }

  function computeMaxHeight(project) {
    // Hauteur par défaut si non spécifiée
    return project.config?.height || 2.5;
  }

  function computeSetbacks(project, terrain) {
    const rooms = project.rooms || [];
    if (rooms.length === 0) return { min: 0 };
    
    const bounds = computeBounds(rooms);
    
    // Recul par rapport aux 4 côtés du terrain
    const setbacks = [
      bounds.xMin - (terrain.xMin || 0),
      (terrain.xMax || terrain.width) - bounds.xMax,
      bounds.zMin - (terrain.zMin || 0),
      (terrain.zMax || terrain.depth) - bounds.zMax
    ];
    
    return { min: Math.min(...setbacks) };
  }

  function computeGreenSpace(project, terrain) {
    const builtArea = computeBuiltArea(project);
    return terrain.area - builtArea;
  }

  // =====================================================================
  // VÉRIFICATION RE2020
  // =====================================================================

  /**
   * Vérifie la conformité RE2020 (simplifié).
   * @param {object} project
   * @param {string} climateZone — 'H1'|'H2'|'H3'
   * @returns {object}
   */
  function checkRE2020(project, climateZone = 'H2') {
    const violations = [];
    const warnings = [];
    
    const rooms = project.rooms || [];
    const habitableRooms = rooms.filter(r => r.habitable !== false);
    
    // 1. Ratio baies vitrées / surface habitable
    const totalHabitableArea = habitableRooms.reduce((sum, r) => sum + (r.area || 0), 0);
    const totalBayArea = computeTotalBayArea(project);
    const bayRatio = totalBayArea / totalHabitableArea;
    
    if (bayRatio < RE2020_RULES.minBayRatio) {
      violations.push({
        rule: 'Ratio baies',
        value: `1/${round2(1 / bayRatio)}`,
        limit: `1/${round2(1 / RE2020_RULES.minBayRatio)}`,
        message: `Ratio baies/surface 1/${(1 / bayRatio).toFixed(1)} inférieur au minimum 1/${(1 / RE2020_RULES.minBayRatio).toFixed(0)}`
      });
    }
    
    // 2. Baies vitrées par pièce habitable
    for (const room of habitableRooms) {
      const bayArea = computeRoomBayArea(room);
      if (bayArea < RE2020_RULES.minBayPerRoom) {
        warnings.push({
          rule: 'Baies par pièce',
          room: room.name || room.id,
          value: round2(bayArea) + 'm²',
          limit: RE2020_RULES.minBayPerRoom + 'm²',
          message: `Pièce "${room.name || room.id}" : surface vitrée ${bayArea.toFixed(2)}m² inférieure au recommandé ${RE2020_RULES.minBayPerRoom}m²`
        });
      }
    }
    
    // 3. Bbio simplifié (estimation)
    const bbioEstimate = estimateBbio(project, climateZone);
    const maxBbio = RE2020_RULES.maxBbio[climateZone] || RE2020_RULES.maxBbio.H2;
    
    if (bbioEstimate > maxBbio) {
      warnings.push({
        rule: 'Bbio',
        value: round2(bbioEstimate),
        limit: maxBbio,
        message: `Bbio estimé ${bbioEstimate.toFixed(1)} dépasse le maximum ${maxBbio} pour zone ${climateZone} (vérification simplifiée)`
      });
    }
    
    return {
      compliant: violations.length === 0,
      violations,
      warnings,
      metrics: {
        bayRatio: round2(bayRatio),
        totalBayArea: round2(totalBayArea),
        bbioEstimate: round2(bbioEstimate),
        climateZone
      }
    };
  }

  function computeTotalBayArea(project) {
    const walls = project.walls || [];
    let total = 0;
    
    for (const wall of walls) {
      const openings = wall.openings || [];
      for (const op of openings) {
        if (op.type === 'window' || op.type === 'bay') {
          total += (op.w || 1) * (op.h || 1.2);
        }
      }
    }
    
    return total;
  }

  function computeRoomBayArea(room) {
    // Estimation : 20% de la surface de la pièce (simplifié)
    return (room.area || 0) * 0.20;
  }

  function estimateBbio(project, climateZone) {
    // Estimation très simplifiée du Bbio
    // Facteurs : orientation, isolation, baies vitrées
    
    const rooms = project.rooms || [];
    const totalArea = rooms.reduce((sum, r) => sum + (r.area || 0), 0);
    const totalBayArea = computeTotalBayArea(project);
    
    // Bbio de base selon zone
    let bbio = climateZone === 'H1' ? 50 : climateZone === 'H3' ? 40 : 45;
    
    // Pénalité si ratio baies faible
    const bayRatio = totalBayArea / totalArea;
    if (bayRatio < 0.15) bbio += 10;
    
    // Bonus si bonne compacité
    const bounds = computeBounds(rooms);
    const emprise = (bounds.xMax - bounds.xMin) * (bounds.zMax - bounds.zMin);
    const compactness = totalArea / emprise;
    if (compactness > 0.85) bbio -= 5;
    
    return Math.max(0, bbio);
  }

  // =====================================================================
  // VÉRIFICATION PMR
  // =====================================================================

  /**
   * Vérifie la conformité PMR (accessibilité).
   * @param {object} project
   * @returns {object}
   */
  function checkPMR(project) {
    const violations = [];
    const warnings = [];
    
    const rooms = project.rooms || [];
    const walls = project.walls || [];
    
    // 1. Largeur des circulations
    // (Simplifié : on vérifie que les passages entre pièces sont suffisants)
    const circulations = detectCirculations(project);
    for (const circ of circulations) {
      if (circ.width < PMR_RULES.minCirculationWidth) {
        violations.push({
          rule: 'Circulation',
          location: circ.location || 'Non spécifié',
          value: round2(circ.width) + 'm',
          limit: PMR_RULES.minCirculationWidth + 'm',
          message: `Largeur circulation ${circ.width.toFixed(2)}m inférieure au minimum ${PMR_RULES.minCirculationWidth}m`
        });
      }
    }
    
    // 2. Largeur des portes
    for (const wall of walls) {
      const openings = wall.openings || [];
      for (const op of openings) {
        if (op.type === 'door' && op.w < PMR_RULES.minDoorWidth) {
          violations.push({
            rule: 'Porte PMR',
            value: round2(op.w) + 'm',
            limit: PMR_RULES.minDoorWidth + 'm',
            message: `Largeur porte ${op.w.toFixed(2)}m inférieure au minimum ${PMR_RULES.minDoorWidth}m`
          });
        }
      }
    }
    
    // 3. Présence d'une chambre et SDB au RDC (pour PMR)
    const hasGroundFloorBedroom = rooms.some(r => r.type === 'chambre' && (r.level === 0 || !r.level));
    const hasGroundFloorBathroom = rooms.some(r => r.type === 'sdb' && (r.level === 0 || !r.level));
    
    if (!hasGroundFloorBedroom) {
      warnings.push({
        rule: 'Chambre RDC',
        message: 'Aucune chambre détectée au RDC (recommandé pour PMR)'
      });
    }
    
    if (!hasGroundFloorBathroom) {
      warnings.push({
        rule: 'SDB RDC',
        message: 'Aucune salle de bain détectée au RDC (recommandé pour PMR)'
      });
    }
    
    return {
      compliant: violations.length === 0,
      violations,
      warnings,
      metrics: {
        circulationsChecked: circulations.length,
        doorsChecked: walls.reduce((sum, w) => sum + (w.openings?.length || 0), 0)
      }
    };
  }

  function detectCirculations(project) {
    // Détection simplifiée : espaces entre pièces
    const rooms = project.rooms || [];
    const circulations = [];
    
    // Pour l'instant, on estime que les circulations sont les espaces non bâtis
    // Cette fonction devrait être améliorée avec une analyse topologique
    
    return circulations;
  }

  // =====================================================================
  // VÉRIFICATION HABITABILITÉ
  // =====================================================================

  /**
   * Vérifie l'habitabilité (surfaces minimales, hauteur).
   * @param {object} project
   * @returns {object}
   */
  function checkHabitability(project) {
    const violations = [];
    const warnings = [];
    
    const rooms = project.rooms || [];
    
    for (const room of rooms) {
      const area = room.area || 0;
      const minRequired = HABITABILITY_RULES.minSurface[room.type] || HABITABILITY_RULES.minSurface.default;
      
      // 1. Surface minimum
      if (area < minRequired) {
        violations.push({
          rule: 'Surface minimum',
          room: room.name || room.id,
          type: room.type,
          value: round2(area) + 'm²',
          limit: minRequired + 'm²',
          message: `Pièce "${room.name || room.id}" : surface ${area.toFixed(2)}m² inférieure au minimum ${minRequired}m² pour type ${room.type}`
        });
      }
      
      // 2. Hauteur sous plafond
      const height = room.height || project.config?.height || 2.5;
      if (height < HABITABILITY_RULES.minCeilingHeight) {
        violations.push({
          rule: 'Hauteur sous plafond',
          room: room.name || room.id,
          value: round2(height) + 'm',
          limit: HABITABILITY_RULES.minCeilingHeight + 'm',
          message: `Pièce "${room.name || room.id}" : hauteur ${height.toFixed(2)}m inférieure au minimum ${HABITABILITY_RULES.minCeilingHeight}m`
        });
      }
    }
    
    return {
      compliant: violations.length === 0,
      violations,
      warnings,
      metrics: {
        roomsChecked: rooms.length
      }
    };
  }

  // =====================================================================
  // RÉFÉRENTIEL PERMIS DE BÂTIR CAMEROUN (REPÈRES GÉNÉRAUX D'AVANT-PROJET)
  // =====================================================================

  const CAMEROON_RULES = {
    'residentiel-urbain': {
      label: 'Zone résidentielle urbaine (repère général)',
      maxCES: 0.50,
      maxCOS: 1.50,
      minFrontSetback: 4.0,
      minSideSetback: 2.0,
      recommendedCeilingM: 2.80,
      minCeilingM: 2.20,
      geotechFromLevels: 2,
      geotechFromAreaM2: 200
    },
    'lotissement-promoteur': {
      label: 'Lotissement / promotion immobilière (repère général)',
      maxCES: 0.55,
      maxCOS: 2.00,
      minFrontSetback: 4.0,
      minSideSetback: 2.5,
      recommendedCeilingM: 2.80,
      minCeilingM: 2.20,
      geotechFromLevels: 2,
      geotechFromAreaM2: 180
    },
    periurbain: {
      label: 'Zone périurbaine / parcelle individuelle (repère général)',
      maxCES: 0.45,
      maxCOS: 1.20,
      minFrontSetback: 5.0,
      minSideSetback: 3.0,
      recommendedCeilingM: 2.80,
      minCeilingM: 2.20,
      geotechFromLevels: 2,
      geotechFromAreaM2: 220
    }
  };

  const PERMIT_CHECKLIST_CM = [
    { id: 'titre-foncier', label: 'Titre foncier ou certificat de propriété (hors logiciel)', source: 'externe' },
    { id: 'certificat-urbanisme', label: 'Certificat d’urbanisme délivré par la mairie (hors logiciel)', source: 'externe' },
    { id: 'cartouche-dossier', label: 'Cartouche complet (maître d’ouvrage, localisation, architecte)', source: 'projet' },
    { id: 'plans-cotes', label: 'Plans d’architecture cotés (RDC / étages, façades, coupes)', source: 'projet' },
    { id: 'devis-estimatif', label: 'Devis estimatif indicatif en FCFA & notice descriptive', source: 'projet' },
    { id: 'assainissement', label: 'Implantation fosse septique, puisard et évacuation EP sur plan de masse', source: 'externe' },
    { id: 'etude-sol', label: 'Étude géotechnique et note de calcul béton armé (dès R+1 ou grande emprise)', source: 'conditionnel' }
  ];

  function projectRoomArea(room) {
    if (Number.isFinite(room?.area) && room.area > 0) return room.area;
    if (room?.bounds) {
      return Math.max(0, (room.bounds.xMax - room.bounds.xMin) * (room.bounds.zMax - room.bounds.zMin));
    }
    if (Array.isArray(room?.poly) && room.poly.length >= 3) {
      let sum = 0;
      for (let i = 0; i < room.poly.length; i += 1) {
        const [x1, y1] = room.poly[i];
        const [x2, y2] = room.poly[(i + 1) % room.poly.length];
        sum += x1 * y2 - x2 * y1;
      }
      return Math.abs(sum) / 2;
    }
    return 0;
  }

  /**
   * Vérifie les repères d'avant-projet pour un dossier de permis de bâtir au Cameroun.
   * Les seuils urbanistiques réels dépendent du POS / plan d'urbanisme de la commune :
   * ces contrôles constituent un pré-audit technique d'agence, jamais un avis juridique.
   *
   * @param {object} project
   * @param {object} [options] — { profile, terrain, city }
   * @returns {object}
   */
  function checkCameroonPermit(project, options = {}) {
    const violations = [];
    const warnings = [];
    const profileKey = CAMEROON_RULES[options.profile] ? options.profile : 'residentiel-urbain';
    const rules = CAMEROON_RULES[profileKey];
    const rooms = Array.isArray(project?.rooms) ? project.rooms : [];
    const walls = Array.isArray(project?.walls) ? project.walls : [];
    const meta = project?.meta || {};

    const levelsSet = new Set(rooms.map(r => Number(r.level) || 0));
    if (levelsSet.size === 0) levelsSet.add(0);
    const levelsCount = Math.max(1, levelsSet.size);
    const groundArea = rooms
      .filter(r => (Number(r.level) || 0) === 0)
      .reduce((sum, r) => sum + projectRoomArea(r), 0);
    const totalArea = rooms.reduce((sum, r) => sum + projectRoomArea(r), 0);

    // 1. Emprise au sol (CES) et COS si la surface de parcelle est renseignée (ou issue de project.site)
    const SV = typeof SiteVrd !== 'undefined' ? SiteVrd : typeof require === 'function' ? require('./siteVrd.js') : null;
    const siteStats = project?.site && SV ? SV.computeSetbacks(project.site, project) : null;
    const plotArea = Number(options.terrain?.area) || Number(project?.estimate?.plotArea) || Number(siteStats?.plotArea) || 0;
    let ces = null;
    let cos = null;
    if (plotArea > 0 && totalArea > 0) {
      ces = groundArea / plotArea;
      cos = totalArea / plotArea;
      if (ces > rules.maxCES) {
        warnings.push({
          rule: 'CES (repère Cameroun)',
          value: `${round2(ces * 100)}%`,
          limit: `${Math.round(rules.maxCES * 100)}%`,
          message: `Emprise au sol RDC (${(ces * 100).toFixed(1)}%) supérieure au repère usuel ${Math.round(rules.maxCES * 100)}% — vérifier le règlement de la commune`
        });
      }
      if (cos > rules.maxCOS) {
        warnings.push({
          rule: 'COS (repère Cameroun)',
          value: round2(cos),
          limit: rules.maxCOS,
          message: `COS estimé (${cos.toFixed(2)}) supérieur au repère usuel ${rules.maxCOS} — vérifier le POS local`
        });
      }
      if (siteStats?.setbacks) {
        if (siteStats.setbacks.front < rules.minFrontSetback) {
          warnings.push({
            rule: 'Recul façade avant',
            value: `${siteStats.setbacks.front}m`,
            limit: `${rules.minFrontSetback}m`,
            message: `Recul côté portail (${siteStats.setbacks.front.toFixed(2)} m) inférieur au repère usuel ${rules.minFrontSetback.toFixed(2)} m`
          });
        }
        if (siteStats.setbacks.minSide < rules.minSideSetback) {
          warnings.push({
            rule: 'Reculs latéraux/arrière',
            value: `${siteStats.setbacks.minSide}m`,
            limit: `${rules.minSideSetback}m`,
            message: `Recul sur limite (${siteStats.setbacks.minSide.toFixed(2)} m) inférieur au repère usuel ${rules.minSideSetback.toFixed(2)} m`
          });
        }
      }
    } else {
      warnings.push({
        rule: 'Parcelle',
        message: 'Surface du terrain non renseignée : le CES/COS et les reculs sur limites ne peuvent pas être calculés'
      });
    }

    // 2. Hauteur sous plafond en climat chaud
    const LH = typeof LevelHeights !== 'undefined' ? LevelHeights : typeof require === 'function' ? require('./levelHeights.js') : null;
    const ceilingHeight = LH.lowest({ ...project, config: { ...project?.config, wallHeight: project?.config?.wallHeight || project?.config?.height } });
    if (ceilingHeight < rules.minCeilingM) {
      violations.push({
        rule: 'Hauteur sous plafond',
        value: `${round2(ceilingHeight)}m`,
        limit: `${rules.minCeilingM}m`,
        message: `Hauteur sous plafond ${ceilingHeight.toFixed(2)}m inférieure au minimum d’habitabilité (${rules.minCeilingM}m)`
      });
    } else if (ceilingHeight < rules.recommendedCeilingM) {
      warnings.push({
        rule: 'Confort tropical (HSP)',
        value: `${round2(ceilingHeight)}m`,
        limit: `${rules.recommendedCeilingM}m`,
        message: `Hauteur sous plafond ${ceilingHeight.toFixed(2)}m inférieure au repère de confort tropical (${rules.recommendedCeilingM}m recommandés)`
      });
    }

    // 3. Exigence d'étude géotechnique / structure pour R+1 et grandes surfaces
    const needsGeotech = levelsCount >= rules.geotechFromLevels || totalArea >= rules.geotechFromAreaM2;
    if (needsGeotech) {
      warnings.push({
        rule: 'Étude de sol & structure',
        value: `R+${levelsCount - 1} · ${round2(totalArea)}m²`,
        message: `Projet en R+${levelsCount - 1} (${Math.round(totalArea)} m²) : prévoir étude géotechnique et note de calcul béton armé signée par un ingénieur`
      });
    }

    // 4. Contrôle d'usage : présence d'au moins une ouverture extérieure vitrée
    const glazedCount = walls.reduce((sum, w) => sum + (Array.isArray(w.openings) ? w.openings.filter(o => o.type === 'window' || o.type === 'bay').length : 0), 0);
    if (rooms.length > 0 && glazedCount === 0) {
      warnings.push({
        rule: 'Éclairage & ventilation',
        message: 'Aucune fenêtre ou baie détectée sur les murs : vérifier l’éclairage naturel et la ventilation des pièces de vie'
      });
    }

    // 5. Check-list opérationnelle des pièces du dossier de permis
    const hasCartouche = Boolean(meta.client && meta.location && (meta.architect || meta.agency));
    const hasPlans = rooms.length > 0 && walls.length >= 3;
    const hasEstimate = Boolean(totalArea > 0);
    const checklist = PERMIT_CHECKLIST_CM.map(item => {
      let status = 'a-joindre';
      if (item.id === 'cartouche-dossier') status = hasCartouche ? 'pret' : 'a-completer';
      else if (item.id === 'plans-cotes') status = hasPlans ? 'pret' : 'a-completer';
      else if (item.id === 'devis-estimatif') status = hasEstimate ? 'pret' : 'a-completer';
      else if (item.id === 'etude-sol') status = needsGeotech ? 'recommande' : 'optionnel';
      return { ...item, status };
    });

    return {
      standard: 'Cameroun (repères avant-projet)',
      profile: profileKey,
      profileLabel: rules.label,
      city: options.city || project?.estimate?.city || meta.location || 'Cameroun',
      compliant: violations.length === 0,
      violations,
      warnings,
      checklist,
      metrics: {
        levelsCount,
        groundAreaM2: round2(groundArea),
        totalAreaM2: round2(totalArea),
        plotAreaM2: round2(plotArea),
        ces: ces == null ? null : round2(ces),
        cos: cos == null ? null : round2(cos),
        ceilingHeightM: round2(ceilingHeight),
        glazedOpenings: glazedCount,
        needsGeotech
      },
      disclaimer: 'Repères techniques d’avant-projet à confirmer auprès de la mairie compétente et d’un architecte inscrit à l’ONAC.'
    };
  }

  // =====================================================================
  // RAPPORT COMPLET
  // =====================================================================

  /**
   * Génère un rapport de conformité complet.
   * @param {object} project
   * @param {object} options — { terrain, climateZone, checkPMR: bool, checkCameroon: bool, profile, city }
   * @returns {object}
   */
  function generateComplianceReport(project, options = {}) {
    const report = {
      timestamp: new Date().toISOString(),
      checks: {}
    };

    // 1. Permis de bâtir & repères Cameroun
    if (options.checkCameroon !== false) {
      report.checks.cameroon = checkCameroonPermit(project, options);
    }

    // 2. PLU (si terrain transmis)
    if (options.terrain) {
      report.checks.plu = checkPLU(project, options.terrain);
    }

    // 3. RE2020 (conservé pour rétrocompatibilité et projets hors Afrique)
    if (options.checkRE2020 !== false) {
      report.checks.re2020 = checkRE2020(project, options.climateZone);
    }

    // 4. PMR
    if (options.checkPMR !== false) {
      report.checks.pmr = checkPMR(project);
    }

    // 5. Habitabilité
    report.checks.habitability = checkHabitability(project);

    // Synthèse
    const allChecks = Object.values(report.checks);
    const allViolations = allChecks.flatMap(c => c.violations || []);
    const allWarnings = allChecks.flatMap(c => c.warnings || []);

    report.summary = {
      compliant: allViolations.length === 0,
      totalViolations: allViolations.length,
      totalWarnings: allWarnings.length,
      violations: allViolations,
      warnings: allWarnings
    };

    return report;
  }

  // =====================================================================
  // UTILITAIRES
  // =====================================================================

  function computeBounds(rooms) {
    if (rooms.length === 0) return { xMin: 0, xMax: 10, zMin: 0, zMax: 10 };

    const allBounds = rooms.map(r => r.bounds).filter(Boolean);
    if (allBounds.length === 0) return { xMin: 0, xMax: 10, zMin: 0, zMax: 10 };

    return {
      xMin: Math.min(...allBounds.map(b => b.xMin)),
      xMax: Math.max(...allBounds.map(b => b.xMax)),
      zMin: Math.min(...allBounds.map(b => b.zMin)),
      zMax: Math.max(...allBounds.map(b => b.zMax))
    };
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  // =====================================================================
  // EXPORT
  // =====================================================================

  return {
    // Vérifications individuelles
    checkCameroonPermit,
    checkPLU,
    checkRE2020,
    checkPMR,
    checkHabitability,

    // Rapport complet + alias de compatibilité UI
    generateComplianceReport,
    checkAll: generateComplianceReport,
    checkCompliance: generateComplianceReport,

    // Règles
    CAMEROON_RULES,
    PERMIT_CHECKLIST_CM,
    PLU_RULES,
    RE2020_RULES,
    PMR_RULES,
    HABITABILITY_RULES
  };
})();

// Compatibilité Node.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = CodeCompliance;
}
