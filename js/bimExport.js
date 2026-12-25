/**
 * BIM EXPORT — Export vers formats BIM (IFC, gbXML)
 * 
 * Convertit le projet en formats standards BIM :
 * - IFC (Industry Foundation Classes) : format ouvert pour l'échange BIM
 * - gbXML (Green Building XML) : format pour l'analyse énergétique
 * 
 * Limites documentées :
 * - IFC2X3 : niveaux, murs percés, portes, fenêtres, dalles, pièces, colonnes, escaliers, toitures (pas de mobilier)
 * - gbXML basique (zones thermiques, surfaces)
 * - Ne gère pas les attributs avancés (phases, propriétés personnalisées)
 * 
 * Compatible navigateur et Node.js.
 */
const BIMExport = (() => {
  'use strict';

  // =====================================================================
  // EXPORT IFC
  // =====================================================================

  const GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
  /** Identifiant IFC : 128 bits écrits sur 22 caractères (le premier vaut 0 à 3). */
  function ifcGuid() {
    let s = GUID_CHARS[Math.floor(Math.random() * 4)];
    while (s.length < 22) s += GUID_CHARS[Math.floor(Math.random() * 64)];
    return s;
  }
  /** Texte STEP : apostrophes doublées, caractères accentués en \X2\…\X0\. */
  function stepText(value) {
    return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "''")
      .replace(/[^\x20-\x7e]+/g, run => `\\X2\\${[...Array(run.length).keys()].map(i => run.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('')}\\X0\\`);
  }
  /** Nombre réel STEP : toujours un point décimal, jamais d'exposant. */
  function real(n) {
    const s = (Math.round((Number(n) || 0) * 1e5) / 1e5).toFixed(5).replace(/0+$/, '');
    return s === '-0.' ? '0.' : s;
  }
  const levelOf = item => Math.max(0, Math.floor(Number(item?.level) || 0));
  /** Hauteurs du projet (HSP et altitude par niveau). Sans configuration : 2,50 m. */
  function heights(project) {
    const LH = typeof LevelHeights !== 'undefined' ? LevelHeights
      : (typeof require === 'function' ? require('./levelHeights.js') : null);
    const config = project?.config;
    if (LH && config && Number(config.wallHeight) > 0) {
      return { wall: level => LH.wallHeight(config, level), floor: level => LH.floorElevation(config, level) };
    }
    return { wall: () => 2.5, floor: level => level * 2.7 };
  }
  function roomOutline(room) {
    if (Array.isArray(room?.poly) && room.poly.length >= 3) return room.poly;
    const b = room?.bounds || { xMin: 0, xMax: 10, zMin: 0, zMax: 10 };
    return [[b.xMin, b.zMin], [b.xMax, b.zMin], [b.xMax, b.zMax], [b.xMin, b.zMax]];
  }

  /**
   * Exporte le projet au format IFC2X3 (STEP) : niveaux, murs percés, portes, fenêtres, dalles avec trémies,
   * pièces, colonnes, escaliers et toitures. Repère IFC : X = x du plan, Y = −z, Z = altitude.
   * @param {object} project
   * @param {object} options
   * @returns {string} — contenu IFC
   */
  function exportToIFC(project, options = {}) {
    const opts = { projectName: project.name || project.meta?.name || 'Projet', siteName: 'Site', buildingName: 'Bâtiment', ...options };
    const H = heights(project);
    const data = [];
    const add = entity => { data.push(`#${data.length + 1}=${entity};`); return `#${data.length}`; };
    const list = refs => `(${refs.join(',')})`;
    const t = value => `'${stepText(value)}'`;
    const pt2 = (x, y) => add(`IFCCARTESIANPOINT((${real(x)},${real(y)}))`);
    const pt3 = (x, y, z) => add(`IFCCARTESIANPOINT((${real(x)},${real(y)},${real(z)}))`);
    const dir3 = (x, y, z) => add(`IFCDIRECTION((${real(x)},${real(y)},${real(z)}))`);

    // Auteur, unités et contexte géométrique
    const person = add(`IFCPERSON($,$,'ArchiCam',$,$,$,$,$)`);
    const org = add(`IFCORGANIZATION($,'ArchiCam',$,$,$)`);
    const pao = add(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
    const appli = add(`IFCAPPLICATION(${org},'1.0','ArchiCam','ArchiCam')`);
    const now = Math.floor(Date.now() / 1000);
    const owner = add(`IFCOWNERHISTORY(${pao},${appli},$,.ADDED.,$,$,$,${now})`);
    const head = name => `'${ifcGuid()}',${owner},${name === null ? '$' : t(name)},$`;
    const units = add(`IFCUNITASSIGNMENT(${list([
      add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)'), add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)'),
      add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)'), add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')])})`);
    const origin = pt3(0, 0, 0), up = dir3(0, 0, 1), east = dir3(1, 0, 0);
    const axis0 = add(`IFCAXIS2PLACEMENT3D(${origin},${up},${east})`);
    const context = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${axis0},$)`);
    const projectRef = add(`IFCPROJECT(${head(opts.projectName)},$,$,$,${list([context])},${units})`);

    const place = (parent, x = 0, y = 0, z = 0, ux = 1, uy = 0) => add(`IFCLOCALPLACEMENT(${parent || '$'},${
      add(`IFCAXIS2PLACEMENT3D(${pt3(x, y, z)},${up},${ux === 1 && !uy ? east : dir3(ux, uy, 0)})`)})`);
    const shape = (kind, items) => add(`IFCPRODUCTDEFINITIONSHAPE($,$,${list([
      add(`IFCSHAPEREPRESENTATION(${context},'Body','${kind}',${list(items)})`)])})`);
    const extrude = (profile, depth, z = 0) => add(`IFCEXTRUDEDAREASOLID(${profile},${
      z ? add(`IFCAXIS2PLACEMENT3D(${pt3(0, 0, z)},${up},${east})`) : axis0},${up},${real(depth)})`);
    const rectProfile = (cx, cy, w, d) => add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${
      add(`IFCAXIS2PLACEMENT2D(${pt2(cx, cy)},$)`)},${real(w)},${real(d)})`);
    const polyProfile = outline => {
      const pts = outline.map(([x, z]) => pt2(x, -z));
      return add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${add(`IFCPOLYLINE(${list([...pts, pts[0]])})`)})`);
    };
    const boxShape = (cx, cy, w, d, h) => shape('SweptSolid', [extrude(rectProfile(cx, cy, w, d), h)]);

    // Site, bâtiment et niveaux
    const site = add(`IFCSITE(${head(opts.siteName)},$,${place(null)},$,$,.ELEMENT.,$,$,$,$,$)`);
    const sitePlace = `#${Number(site.slice(1)) - 1}`;
    const buildingPlace = place(sitePlace);
    const building = add(`IFCBUILDING(${head(opts.buildingName)},$,${buildingPlace},$,$,.ELEMENT.,$,$,$)`);
    const walls = project.walls || [], rooms = project.rooms || [], columns = project.columns || [], canopies = project.canopies || [], stairwells = project.stairwells || [];
    const levels = [...new Set([0, ...walls.map(levelOf), ...rooms.map(levelOf), ...canopies.map(levelOf),
      ...stairwells.map(s => Math.max(0, levelOf(s) - 1)), ...stairwells.map(s => Math.max(1, levelOf(s)))])].sort((a, b) => a - b);
    const storeys = new Map(levels.map(level => {
      const elevation = H.floor(level), placement = place(buildingPlace, 0, 0, elevation);
      const ref = add(`IFCBUILDINGSTOREY(${head(level ? `Niveau ${level}` : 'Rez-de-chaussée')},$,${placement},$,$,.ELEMENT.,${real(elevation)})`);
      return [level, { ref, placement, elevation, items: [], spaces: [] }];
    }));
    const aggregate = (parent, children) => children.length && add(`IFCRELAGGREGATES(${head(null)},${parent},${list(children)})`);
    aggregate(projectRef, [site]);
    aggregate(site, [building]);
    aggregate(building, [...storeys.values()].map(s => s.ref));

    // Percement d'un mur ou d'une dalle : boîte (centre cx,cy ; base z) retranchée à l'élément.
    const voidIn = (hostRef, hostPlace, name, cx, cy, z, w, d, h) => {
      const placement = place(hostPlace, cx, cy, z);
      const ref = add(`IFCOPENINGELEMENT(${head(name)},$,${placement},${boxShape(0, 0, w, d, h)},$)`);
      add(`IFCRELVOIDSELEMENT(${head(null)},${hostRef},${ref})`);
      return { ref, placement };
    };

    walls.forEach((wall, i) => {
      const dx = wall.to[0] - wall.from[0], dy = -(wall.to[1] - wall.from[1]);
      const length = Math.hypot(dx, dy);
      if (!(length > 0.001)) return;
      const storey = storeys.get(levelOf(wall)), thick = wall.thick || 0.2, height = H.wall(levelOf(wall));
      const placement = place(storey.placement, wall.from[0], -wall.from[1], 0, dx / length, dy / length);
      // Prolongé d'une demi-épaisseur à chaque bout : les angles se ferment comme dans la maquette.
      const ref = add(`IFCWALLSTANDARDCASE(${head(`${wall.type === 'ext' ? 'Mur extérieur' : 'Cloison'} ${i + 1}`)},$,${placement},${
        boxShape(length / 2, 0, length + thick, thick, height)},$)`);
      storey.items.push(ref);
      (wall.openings || []).forEach(op => {
        const w = Number(op.w) || 1, sill = Number(op.sill) || 0;
        const h = Number(op.h) || (op.type === 'door' ? 2.1 : 1.2);
        const at = Number.isFinite(op.at) ? op.at : length / 2;
        const hole = voidIn(ref, placement, 'Ouverture', at, 0, sill, w, thick + 0.1, Math.min(h, height - sill));
        if (!['door', 'window', 'bay'].includes(op.type)) return;
        const label = op.type === 'door' ? 'Porte' : op.type === 'bay' ? 'Baie' : 'Fenêtre';
        const filled = add(`${op.type === 'door' ? 'IFCDOOR' : 'IFCWINDOW'}(${head(`${label} ${Math.round(w * 100)} × ${Math.round(h * 100)}`)},$,${
          place(hole.placement)},${boxShape(0, 0, w, 0.05, h)},$,${real(h)},${real(w)})`);
        add(`IFCRELFILLSELEMENT(${head(null)},${hole.ref},${filled})`);
        storey.items.push(filled);
      });
    });

    rooms.forEach(room => {
      const level = levelOf(room), storey = storeys.get(level), outline = roomOutline(room);
      const placement = place(storey.placement);
      const slab = add(`IFCSLAB(${head(`Dalle ${room.name || ''}`.trim())},$,${placement},${shape('SweptSolid', [extrude(polyProfile(outline), 0.2, -0.2)])},$,.FLOOR.)`);
      storey.items.push(slab);
      const xs = outline.map(p => p[0]), zs = outline.map(p => p[1]);
      (project.stairwells || []).filter(s => (Number(s.level) || 1) === level).forEach(s => {
        const x0 = Math.max(s.xMin, Math.min(...xs)), x1 = Math.min(s.xMax, Math.max(...xs));
        const z0 = Math.max(s.zMin, Math.min(...zs)), z1 = Math.min(s.zMax, Math.max(...zs));
        if (x1 - x0 > 0.05 && z1 - z0 > 0.05) voidIn(slab, placement, 'Trémie', (x0 + x1) / 2, -(z0 + z1) / 2, -0.25, x1 - x0, z1 - z0, 0.3);
      });
      storey.spaces.push(add(`IFCSPACE(${head(room.name || 'Pièce')},$,${place(storey.placement)},${
        shape('SweptSolid', [extrude(polyProfile(outline), H.wall(level))])},${t(room.name || 'Pièce')},.ELEMENT.,.INTERNAL.,$)`));
    });

    columns.forEach((c, i) => {
      const storey = storeys.get(levelOf(c)) || storeys.get(0), size = Number(c.size) || 0.3;
      storey.items.push(add(`IFCCOLUMN(${head(`Colonne ${i + 1}`)},$,${place(storey.placement, c.x, -c.z, 0)},${
        boxShape(0, 0, size, size, Number(c.h) || H.wall(levelOf(c)))},$)`));
    });

    const STAIR_ENUM = { straight: '.STRAIGHT_RUN_STAIR.', return: '.HALF_TURN_STAIR.', returnWinder: '.HALF_WINDING_STAIR.', quarter: '.QUARTER_TURN_STAIR.', winder: '.QUARTER_WINDING_STAIR.', helical: '.SPIRAL_STAIR.' };
    const HA = typeof HouseAuto !== 'undefined' ? HouseAuto : null;
    stairwells.forEach((s, i) => {
      if (!s || ![s.xMin, s.xMax, s.zMin, s.zMax].every(Number.isFinite) || s.xMax <= s.xMin || s.zMax <= s.zMin) return;
      if (HA?.stairFits && !HA.stairFits(s)) return;
      const upper = Math.max(1, Math.floor(Number(s.level) || 1)), lower = upper - 1;
      const storey = storeys.get(lower) || storeys.get(levels[0]);
      const upperStorey = storeys.get(upper);
      const rise = Math.max(0.5, (upperStorey ? upperStorey.elevation : H.floor(upper)) - storey.elevation);
      let blocks = [], count = 16;
      if (HA?.stairGeometry) {
        const g = HA.stairGeometry(s, rise);
        count = g.risers;
        blocks = [...g.flights.flatMap(f => f.treads), ...(g.landings || [])];
      } else {
        const risers = count, dx = s.xMax - s.xMin, dz = s.zMax - s.zMin, alongX = dx >= dz;
        for (let k = 0; k < risers; k++) {
          const y = (k + 1) * rise / risers;
          blocks.push(alongX
            ? { xMin: s.xMin + k * dx / risers, xMax: s.xMin + (k + 1) * dx / risers, zMin: s.zMin, zMax: s.zMax, y }
            : { xMin: s.xMin, xMax: s.xMax, zMin: s.zMin + k * dz / risers, zMax: s.zMin + (k + 1) * dz / risers, y });
        }
      }
      const stepH = Math.min(0.18, rise / count);
      const solids = blocks.map(b => {
        const z0 = Math.max(0, b.y - stepH), h = Math.max(0.04, b.y - z0);
        if (Array.isArray(b.poly) && b.poly.length >= 3) return extrude(polyProfile(b.poly), h, z0);
        const w = b.xMax - b.xMin, d = b.zMax - b.zMin;
        if (!(w > 0.02 && d > 0.02)) return null;
        return extrude(rectProfile((b.xMin + b.xMax) / 2, -(b.zMin + b.zMax) / 2, w, d), h, z0);
      }).filter(Boolean);
      if (!solids.length) return;
      const shapeEnum = STAIR_ENUM[s.stairType] || '.HALF_TURN_STAIR.';
      storey.items.push(add(`IFCSTAIR(${head(s.name || `Escalier ${i + 1}`)},$,${place(storey.placement)},${shape('SweptSolid', solids)},$,${shapeEnum})`));
    });

    canopies.forEach((c, i) => {
      if (!Array.isArray(c.vertices) || !Array.isArray(c.faces) || !c.faces.length) return;
      const storey = storeys.get(levelOf(c)) || storeys.get(0);
      const pts = c.vertices.map(([x, y, z]) => pt3(x, -z, y - storey.elevation));
      const faces = c.faces.map(face => add(`IFCFACE(${list([add(`IFCFACEOUTERBOUND(${add(`IFCPOLYLOOP(${list(face.map(k => pts[k]))})`)},.T.)`)])})`));
      const model = add(`IFCSHELLBASEDSURFACEMODEL(${list([add(`IFCOPENSHELL(${list(faces)})`)])})`);
      storey.items.push(add(`IFCROOF(${head(c.name || `Toiture ${i + 1}`)},$,${place(storey.placement)},${shape('SurfaceModel', [model])},$,.NOTDEFINED.)`));
    });

    storeys.forEach(s => {
      if (s.items.length) add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${head(null)},${list(s.items)},${s.ref})`);
      aggregate(s.ref, s.spaces);
    });

    return [
      'ISO-10303-21;', 'HEADER;',
      "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
      `FILE_NAME(${t(`${opts.projectName}.ifc`)},'${new Date(now * 1000).toISOString().slice(0, 19)}',('ArchiCam'),('ArchiCam'),'ArchiCam','ArchiCam','');`,
      "FILE_SCHEMA(('IFC2X3'));", 'ENDSEC;', 'DATA;', ...data, 'ENDSEC;', 'END-ISO-10303-21;'
    ].join('\n');
  }

  /**
   * Génère un GUID pour IFC.
   */
  function generateGUID() {
    return 'xxxxxxxx_xxxx_xxxx_xxxx_xxxxxxxxxxxx'.replace(/[x]/g, () => {
      return Math.floor(Math.random() * 16).toString(16).toUpperCase();
    });
  }

  // =====================================================================
  // EXPORT gbXML
  // =====================================================================

  /**
   * Exporte le projet au format gbXML (analyse énergétique).
   * @param {object} project
   * @param {object} options
   * @returns {string} — contenu gbXML
   */
  function exportToGbXML(project, options = {}) {
    const opts = {
      projectName: project.name || 'Projet',
      ...options
    };

    const lines = [];
    const H = heights(project);
    
    // En-tête XML
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push('<gbXML version="0.37" useSIUnitsForAbsorptance="true">');
    
    // Projet
    lines.push(`<Project id="${escapeXML(opts.projectName)}">`);
    lines.push(`  <Name>${escapeXML(opts.projectName)}</Name>`);
    
    // Zones thermiques (pièces)
    lines.push('  <Zone>');
    const rooms = project.rooms || [];
    for (const room of rooms) {
      lines.push(`    <Zone id="${escapeXML(room.id || room.name)}">`);
      lines.push(`      <Name>${escapeXML(room.name || 'Pièce')}</Name>`);
      
      // Volume
      const area = room.area || Math.abs(roomOutline(room).reduce((s, [x, z], i, p) => { const n = p[(i + 1) % p.length]; return s + x * n[1] - n[0] * z; }, 0)) / 2;
      const volume = area * H.wall(levelOf(room));
      
      lines.push(`      <Area>${area.toFixed(2)}</Area>`);
      lines.push(`      <Volume>${volume.toFixed(2)}</Volume>`);
      
      // Type de zone
      const zoneType = room.type === 'sejour' ? 'LivingRoom' : 
                       room.type === 'chambre' ? 'Bedroom' :
                       room.type === 'cuisine' ? 'Kitchen' :
                       room.type === 'sdb' ? 'Bathroom' : 'Office';
      lines.push(`      <ZoneType>${zoneType}</ZoneType>`);
      
      lines.push('    </Zone>');
    }
    lines.push('  </Zone>');
    
    // Surfaces (murs)
    lines.push('  <Surface>');
    const walls = project.walls || [];
    for (const wall of walls) {
      const length = Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1]);
      const base = H.floor(levelOf(wall));
      const height = base + H.wall(levelOf(wall));
      const area = length * (height - base);
      
      lines.push(`    <Surface id="Wall_${walls.indexOf(wall)}">`);
      lines.push(`      <Area>${area.toFixed(2)}</Area>`);
      
      // Type de surface
      const surfaceType = wall.type === 'ext' ? 'ExteriorWall' : 'InteriorWall';
      lines.push(`      <SurfaceType>${surfaceType}</SurfaceType>`);
      
      // Construire le polygone
      lines.push('      <PlanarGeometry>');
      lines.push('        <PolyLoop>');
      lines.push(`          <CartesianPoint>${wall.from[0]} ${wall.from[1]} ${base}</CartesianPoint>`);
      lines.push(`          <CartesianPoint>${wall.to[0]} ${wall.to[1]} ${base}</CartesianPoint>`);
      lines.push(`          <CartesianPoint>${wall.to[0]} ${wall.to[1]} ${height}</CartesianPoint>`);
      lines.push(`          <CartesianPoint>${wall.from[0]} ${wall.from[1]} ${height}</CartesianPoint>`);
      lines.push('        </PolyLoop>');
      lines.push('      </PlanarGeometry>');
      
      // Ouvertures
      const openings = wall.openings || [];
      for (const opening of openings) {
        lines.push(`      <Opening type="${opening.type}">`);
        lines.push(`        <Area>${(opening.w * (Number(opening.h) || 1.2)).toFixed(2)}</Area>`);
        lines.push('      </Opening>');
      }
      
      lines.push('    </Surface>');
    }
    lines.push('  </Surface>');
    
    lines.push('</Project>');
    lines.push('</gbXML>');

    return lines.join('\n');
  }

  /**
   * Échappe les caractères XML.
   */
  function escapeXML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  // =====================================================================
  // PIPELINE COMPLET
  // =====================================================================

  /**
   * Exporte vers tous les formats BIM supportés.
   * @param {object} project
   * @param {object} options
   * @returns {object} — { ifc, gbxml }
   */
  function exportAll(project, options = {}) {
    return {
      ifc: exportToIFC(project, options),
      gbxml: exportToGbXML(project, options),
      stats: {
        walls: (project.walls || []).length,
        rooms: (project.rooms || []).length,
        openings: (project.walls || []).reduce((sum, w) => sum + (w.openings?.length || 0), 0)
      }
    };
  }

  // =====================================================================
  // EXPORT
  // =====================================================================

  return {
    exportToIFC,
    exportToGbXML,
    exportAll,
    generateGUID,
    escapeXML
  };
})();

// Compatibilité Node.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = BIMExport;
}
