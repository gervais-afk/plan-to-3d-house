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

  // --- Contrat JSON du copilote (aucune action textuelle ou code du modèle n'est exécutable) ---
  const COPILOT_SCHEMA_VERSION = 1;
  const COPILOT_OPERATION_TYPES = new Set([
    'move_furniture', 'remove_furniture', 'adjust_opening', 'fix_level_height',
    'set_roof_style', 'move_wall_endpoint', 'rename_room', 'add_canopy'
  ]);
  const COPILOT_CHECKS = new Set(['furniture', 'doors', 'walls', 'openings', 'levels', 'roof', 'rooms', 'rplus1', 'codeCompliance']);
  const STRUCTURAL_OPERATIONS = new Set(['adjust_opening', 'fix_level_height', 'set_roof_style', 'move_wall_endpoint', 'add_canopy']);
  const OPERATION_KEYS = {
    move_furniture: ['type', 'entityId', 'x', 'z', 'unit'],
    remove_furniture: ['type', 'entityId'],
    adjust_opening: ['type', 'entityId', 'width', 'at', 'unit'],
    fix_level_height: ['type', 'level', 'height', 'unit'],
    set_roof_style: ['type', 'style'],
    move_wall_endpoint: ['type', 'entityId', 'endpoint', 'x', 'z', 'unit'],
    rename_room: ['type', 'entityId', 'name'],
    add_canopy: ['type', 'kind', 'width', 'depth', 'unit']
  };
  const REQUIRED_CHECKS = {
    move_furniture: ['furniture', 'doors'],
    remove_furniture: ['furniture', 'doors'],
    adjust_opening: ['openings', 'doors', 'rplus1', 'codeCompliance'],
    fix_level_height: ['levels', 'rplus1', 'codeCompliance'],
    set_roof_style: ['roof', 'rplus1'],
    move_wall_endpoint: ['walls', 'openings', 'rplus1', 'codeCompliance'],
    rename_room: ['rooms'],
    add_canopy: ['roof', 'rooms', 'rplus1']
  };

  const isObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
  const isFiniteIn = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
  const isEntityId = (value, kind) => {
    if (typeof value !== 'string') return false;
    const level = '(?:0|[1-9]\\d?)';
    const index = '(?:0|[1-9]\\d{0,5})';
    const pattern = kind === 'opening' ? `^opening:${level}:${index}:${index}$` : `^${kind}:${level}:${index}$`;
    return new RegExp(pattern).test(value);
  };
  const operationChecks = operations => [...new Set((Array.isArray(operations) ? operations : []).flatMap(op => REQUIRED_CHECKS[op?.type] || []))];
  const requiresStructuralConfirmation = operations => Array.isArray(operations) && operations.some(op => STRUCTURAL_OPERATIONS.has(op?.type));

  function validateCopilotOperation(op, index = 0) {
    const errors = [];
    if (!isObject(op) || !COPILOT_OPERATION_TYPES.has(op.type)) return [`operations[${index}].type non autorisé`];
    const allowed = new Set(OPERATION_KEYS[op.type]);
    for (const key of Object.keys(op)) if (!allowed.has(key)) errors.push(`operations[${index}].${key} n’est pas autorisé`);
    const entityKinds = {
      move_furniture: 'furniture', remove_furniture: 'furniture', adjust_opening: 'opening',
      move_wall_endpoint: 'wall', rename_room: 'room'
    };
    if (entityKinds[op.type] && !isEntityId(op.entityId, entityKinds[op.type])) {
      errors.push(`operations[${index}].entityId invalide`);
    }
    if (op.type === 'move_furniture') {
      if (!isFiniteIn(op.x, -1000, 1000) || !isFiniteIn(op.z, -1000, 1000)) errors.push(`operations[${index}] : x et z doivent être en mètres, bornés à ±1000`);
      if (op.unit !== 'm') errors.push(`operations[${index}].unit doit valoir "m"`);
    } else if (op.type === 'adjust_opening') {
      if (op.unit !== 'm') errors.push(`operations[${index}].unit doit valoir "m"`);
      if (!('width' in op) && !('at' in op)) errors.push(`operations[${index}] doit préciser width et/ou at`);
      if ('width' in op && !isFiniteIn(op.width, 0.3, 5)) errors.push(`operations[${index}].width doit être en mètres, entre 0,30 et 5`);
      if ('at' in op && !isFiniteIn(op.at, 0, 1000)) errors.push(`operations[${index}].at doit être en mètres, entre 0 et 1000`);
    } else if (op.type === 'fix_level_height') {
      if (!Number.isInteger(op.level) || op.level < 0 || op.level > 99) errors.push(`operations[${index}].level doit être un niveau entier entre 0 et 99`);
      if (!isFiniteIn(op.height, 2.2, 5.5)) errors.push(`operations[${index}].height doit être en mètres, entre 2,20 et 5,50`);
      if (op.unit !== 'm') errors.push(`operations[${index}].unit doit valoir "m"`);
    } else if (op.type === 'set_roof_style') {
      if (!['hip', 'flat', 'none'].includes(op.style)) errors.push(`operations[${index}].style doit valoir hip, flat ou none`);
    } else if (op.type === 'move_wall_endpoint') {
      if (!['from', 'to'].includes(op.endpoint)) errors.push(`operations[${index}].endpoint doit valoir from ou to`);
      if (!isFiniteIn(op.x, -1000, 1000) || !isFiniteIn(op.z, -1000, 1000)) errors.push(`operations[${index}] : x et z doivent être en mètres, bornés à ±1000`);
      if (op.unit !== 'm') errors.push(`operations[${index}].unit doit valoir "m"`);
    } else if (op.type === 'rename_room') {
      if (typeof op.name !== 'string' || !op.name.trim() || op.name.trim().length > 60) errors.push(`operations[${index}].name doit contenir de 1 à 60 caractères`);
    } else if (op.type === 'add_canopy') {
      if (!['pergola', 'slab'].includes(op.kind)) errors.push(`operations[${index}].kind doit valoir pergola ou slab`);
      if (!isFiniteIn(op.width, 1.5, 20)) errors.push(`operations[${index}].width doit être en mètres, entre 1,50 et 20`);
      if (!isFiniteIn(op.depth, 1.5, 8)) errors.push(`operations[${index}].depth doit être en mètres, entre 1,50 et 8`);
      if (op.unit !== 'm') errors.push(`operations[${index}].unit doit valoir "m"`);
    }
    return errors;
  }

  function validateCopilotProposal(proposal) {
    const errors = [];
    if (!isObject(proposal)) return { ok: false, errors: ['La proposition doit être un objet JSON.'], requiresStructuralConfirmation: false };
    const allowedKeys = new Set(['schemaVersion', 'baseRevision', 'proposalId', 'summary', 'operations', 'constraints', 'expectedChecks']);
    for (const key of Object.keys(proposal)) if (!allowedKeys.has(key)) errors.push(`${key} n’est pas autorisé dans le contrat du copilote`);
    if (proposal.schemaVersion !== COPILOT_SCHEMA_VERSION) errors.push(`schemaVersion doit valoir ${COPILOT_SCHEMA_VERSION}`);
    if (typeof proposal.baseRevision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(proposal.baseRevision)) errors.push('baseRevision invalide');
    if (typeof proposal.proposalId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(proposal.proposalId)) errors.push('proposalId invalide');
    if (typeof proposal.summary !== 'string' || !proposal.summary.trim() || proposal.summary.trim().length > 500) errors.push('summary doit contenir de 1 à 500 caractères');

    const operations = Array.isArray(proposal.operations) ? proposal.operations : [];
    if (!operations.length || operations.length > 20) errors.push('operations doit contenir de 1 à 20 opérations');
    operations.forEach((op, index) => errors.push(...validateCopilotOperation(op, index)));

    const constraints = proposal.constraints;
    if (!isObject(constraints)) {
      errors.push('constraints doit être un objet');
    } else {
      const constraintKeys = new Set(['preserveRoomBounds', 'maxFurnitureDisplacementM', 'requireStructuralConfirmation']);
      for (const key of Object.keys(constraints)) if (!constraintKeys.has(key)) errors.push(`constraints.${key} n’est pas autorisé`);
      if (typeof constraints.preserveRoomBounds !== 'boolean') errors.push('constraints.preserveRoomBounds doit être booléen');
      if (!isFiniteIn(constraints.maxFurnitureDisplacementM, 0, 10)) errors.push('constraints.maxFurnitureDisplacementM doit être en mètres, entre 0 et 10');
      if (typeof constraints.requireStructuralConfirmation !== 'boolean') errors.push('constraints.requireStructuralConfirmation doit être booléen');
    }
    const structural = requiresStructuralConfirmation(operations);
    if (structural && constraints?.requireStructuralConfirmation !== true) errors.push('Une opération structurelle exige une confirmation explicite de l’architecte');

    const checks = Array.isArray(proposal.expectedChecks) ? proposal.expectedChecks : [];
    if (!checks.length || checks.some(check => typeof check !== 'string' || !COPILOT_CHECKS.has(check))) errors.push('expectedChecks doit lister uniquement des validateurs autorisés');
    if (new Set(checks).size !== checks.length) errors.push('expectedChecks contient des doublons');
    for (const required of operationChecks(operations)) if (!checks.includes(required)) errors.push(`expectedChecks doit inclure ${required}`);

    return { ok: errors.length === 0, errors, requiresStructuralConfirmation: structural };
  }

  function parseEntityId(entityId, expectedKind) {
    if (!isEntityId(entityId, expectedKind)) return null;
    const parts = entityId.split(':').map(Number);
    return expectedKind === 'opening'
      ? { level: parts[1], wallIndex: parts[2], itemIndex: parts[3] }
      : { level: parts[1], itemIndex: parts[2] };
  }

  function furniture2D() {
    if (typeof Furniture2D !== 'undefined') return Furniture2D;
    if (typeof globalThis !== 'undefined' && globalThis.Furniture2D) return globalThis.Furniture2D;
    if (typeof require === 'function') { try { return require('./furniture2d.js'); } catch { /* pas disponible */ } }
    return null;
  }

  function applyCopilotOperations(project, proposal) {
    const validation = validateCopilotProposal(proposal);
    if (!validation.ok) return { ok: false, error: validation.errors.join(' · '), failedRule: 'proposal.schema', errors: validation.errors, changes: [] };
    if (!isObject(project)) return { ok: false, error: 'Projet absent ou invalide.', failedRule: 'proposal.project', changes: [] };
    let next;
    try { next = JSON.parse(JSON.stringify(project)); } catch { return { ok: false, error: 'Le projet ne peut pas être cloné pour simulation.', failedRule: 'proposal.clone', changes: [] }; }
    const changes = [];
    const fail = (rule, error) => ({ ok: false, error, failedRule: rule, changes: [] });
    const furnitureApi = furniture2D();
    const baseFurniture = Array.isArray(next.furniture) ? next.furniture : [];
    const removedFurnitureIndexes = new Set();
    const touchedFurnitureIndexes = new Set();

    for (let opIndex = 0; opIndex < proposal.operations.length; opIndex++) {
      const op = proposal.operations[opIndex];
      if (op.type === 'move_furniture' || op.type === 'remove_furniture') {
        const target = parseEntityId(op.entityId, 'furniture');
        const item = baseFurniture[target.itemIndex];
        if (!item || (Number(item.level) || 0) !== target.level) return fail('furniture.target_missing', `Règle furniture.target_missing : ${op.entityId} ne désigne aucun meuble du niveau ${target.level}.`);
        if (touchedFurnitureIndexes.has(target.itemIndex)) return fail('furniture.duplicate_operation', `Règle furniture.duplicate_operation : ${op.entityId} est ciblé plusieurs fois dans la même proposition.`);
        touchedFurnitureIndexes.add(target.itemIndex);
        if (op.type === 'remove_furniture') {
          const before = { ...item };
          removedFurnitureIndexes.add(target.itemIndex);
          changes.push({ type: op.type, entityId: op.entityId, level: target.level, before, after: null });
          continue;
        }
        const before = { x: Number(item.x), z: Number(item.z), level: target.level };
        if (![before.x, before.z].every(Number.isFinite)) return fail('furniture.position_unverifiable', `Règle furniture.position_unverifiable : position actuelle de ${op.entityId} non vérifiable.`);
        const displacement = Math.hypot(op.x - before.x, op.z - before.z);
        if (displacement > proposal.constraints.maxFurnitureDisplacementM + 1e-9) return fail('furniture.displacement_limit', `Règle furniture.displacement_limit : déplacement de ${displacement.toFixed(2)} m supérieur à la limite de ${proposal.constraints.maxFurnitureDisplacementM.toFixed(2)} m.`);
        const moved = { ...item, x: op.x, z: op.z };
        if (proposal.constraints.preserveRoomBounds) {
          const rooms = (Array.isArray(next.rooms) ? next.rooms : []).filter(room => (Number(room.level) || 0) === target.level);
          const room = item.room
            ? rooms.find(candidate => String(candidate.id) === String(item.room))
            : rooms.find(candidate => furnitureApi?.roomContainsPoint?.(candidate, before.x, before.z));
          if (!room || !furnitureApi?.footprintInsideRoom || !furnitureApi.footprintInsideRoom(moved, room)) {
            return fail('furniture.room_bounds', `Règle furniture.room_bounds : ${op.entityId} sortirait de sa pièce ou son emprise ne peut pas être vérifiée.`);
          }
        }
        if (Math.abs(before.x - op.x) < 1e-9 && Math.abs(before.z - op.z) < 1e-9) continue;
        Object.assign(item, { x: op.x, z: op.z });
        changes.push({ type: op.type, entityId: op.entityId, level: target.level, before, after: { x: op.x, z: op.z, level: target.level }, unit: 'm' });
        continue;
      }

      if (op.type === 'adjust_opening') {
        const target = parseEntityId(op.entityId, 'opening');
        const wall = (Array.isArray(next.walls) ? next.walls : [])[target.wallIndex];
        const openings = Array.isArray(wall?.openings) ? wall.openings : (wall?.opening ? [wall.opening] : []);
        const opening = openings[target.itemIndex];
        if (!wall || !opening || (Number(wall.level) || 0) !== target.level) return fail('opening.target_missing', `Règle opening.target_missing : ${op.entityId} ne désigne aucune ouverture de ce niveau.`);
        const from = wall.from, to = wall.to;
        if (!Array.isArray(from) || !Array.isArray(to) || ![...from, ...to].slice(0, 4).every(value => Number.isFinite(Number(value)))) return fail('opening.wall_geometry', `Règle opening.wall_geometry : géométrie du mur de ${op.entityId} non vérifiable.`);
        const length = Math.hypot(Number(to[0]) - Number(from[0]), Number(to[1]) - Number(from[1]));
        const width = op.width ?? Number(opening.w ?? opening.width);
        const at = op.at ?? (opening.at !== undefined ? Number(opening.at) : Number(opening.pos) <= 1 ? Number(opening.pos) * length : Number(opening.pos));
        if (!(length > 0) || !Number.isFinite(width) || !Number.isFinite(at)) return fail('opening.dimensions_unverifiable', `Règle opening.dimensions_unverifiable : largeur ou position de ${op.entityId} absente.`);
        if (width > length - 0.1 || at < width / 2 + 0.05 || at > length - width / 2 - 0.05) return fail('opening.wall_bounds', `Règle opening.wall_bounds : l’ouverture ${op.entityId} dépasserait les limites du mur.`);
        for (let i = 0; i < openings.length; i++) {
          if (i === target.itemIndex) continue;
          const other = openings[i], otherWidth = Number(other.w ?? other.width), otherAt = other.at !== undefined ? Number(other.at) : Number(other.pos) <= 1 ? Number(other.pos) * length : Number(other.pos);
          if (Number.isFinite(otherWidth) && Number.isFinite(otherAt) && Math.abs(otherAt - at) < (otherWidth + width) / 2 + 0.1) return fail('opening.clearance', `Règle opening.clearance : l’ouverture ${op.entityId} chevaucherait une autre ouverture du mur.`);
        }
        const oldAt = opening.at !== undefined && opening.at !== null && Number.isFinite(Number(opening.at)) ? Number(opening.at)
          : opening.pos !== undefined && Number.isFinite(Number(opening.pos)) ? (Number(opening.pos) >= 0 && Number(opening.pos) <= 1 ? Number(opening.pos) * length : Number(opening.pos)) : NaN;
        const before = { at: Number.isFinite(oldAt) ? oldAt : null, width: Number(opening.w ?? opening.width) };
        if (Number.isFinite(oldAt) && Math.abs(oldAt - at) < 1e-9 && Number.isFinite(before.width) && Math.abs(before.width - width) < 1e-9) continue;
        opening.at = at;
        opening.w = width;
        if ('width' in opening) opening.width = width;
        changes.push({ type: op.type, entityId: op.entityId, level: target.level, before, after: { at, width }, unit: 'm' });
        continue;
      }

      if (op.type === 'fix_level_height') {
        const hasLevel = (Array.isArray(next.walls) && next.walls.some(wall => (Number(wall.level) || 0) === op.level)) ||
          (Array.isArray(next.rooms) && next.rooms.some(room => (Number(room.level) || 0) === op.level)) ||
          (Array.isArray(next.stairwells) && next.stairwells.some(item => (Number(item.level) || 0) === op.level));
        if (!hasLevel) return fail('level.target_missing', `Règle level.target_missing : le niveau ${op.level} est absent du projet.`);
        if (!isObject(next.config)) next.config = {};
        const oldHeight = Number(next.config.levelHeights?.[op.level] ?? next.config.wallHeight);
        const oldFloorHeight = Number(next.config.floorHeight);
        const nextFloorHeight = op.level === 0 && (!Number.isFinite(oldFloorHeight) || oldFloorHeight < op.height + 0.2)
          ? Math.round((op.height + 0.2) * 100) / 100 : oldFloorHeight;
        if (Number.isFinite(oldHeight) && Math.abs(oldHeight - op.height) < 1e-9 && oldFloorHeight === nextFloorHeight) continue;
        const heights = isObject(next.config.levelHeights) ? { ...next.config.levelHeights } : {};
        heights[op.level] = op.height;
        next.config.levelHeights = heights;
        if (op.level === 0) next.config.wallHeight = op.height;
        if (op.level === 0) next.config.floorHeight = nextFloorHeight;
        changes.push({ type: op.type, entityId: `level:${op.level}`, level: op.level, before: { height: Number.isFinite(oldHeight) ? oldHeight : null, floorHeight: Number.isFinite(oldFloorHeight) ? oldFloorHeight : null }, after: { height: op.height, floorHeight: op.level === 0 ? next.config.floorHeight : Number.isFinite(oldFloorHeight) ? oldFloorHeight : null }, unit: 'm' });
        continue;
      }

      if (op.type === 'set_roof_style') {
        if (!isObject(next.config)) next.config = {};
        const before = next.config.roofStyle || 'auto';
        if (before === op.style) continue;
        next.config.roofStyle = op.style;
        changes.push({ type: op.type, entityId: 'roof:project', level: null, before: { style: before }, after: { style: op.style } });
        continue;
      }

      if (op.type === 'move_wall_endpoint') {
        const target = parseEntityId(op.entityId, 'wall');
        const wall = (Array.isArray(next.walls) ? next.walls : [])[target.itemIndex];
        if (!wall || (Number(wall.level) || 0) !== target.level || !Array.isArray(wall[op.endpoint])) return fail('wall.target_missing', `Règle wall.target_missing : ${op.entityId} ne désigne pas un mur exploitable.`);
        const from = wall.from, to = wall.to;
        if (!Array.isArray(from) || !Array.isArray(to) || ![...from, ...to].slice(0, 4).every(value => Number.isFinite(Number(value)))) return fail('wall.geometry_unverifiable', `Règle wall.geometry_unverifiable : géométrie du mur ${op.entityId} non vérifiable.`);
        const before = [...wall[op.endpoint]];
        const after = [op.x, op.z];
        const other = wall[op.endpoint === 'from' ? 'to' : 'from'];
        const length = Math.hypot(after[0] - Number(other[0]), after[1] - Number(other[1]));
        if (!Number.isFinite(length) || length < 0.3) return fail('wall.minimum_length', `Règle wall.minimum_length : le mur ${op.entityId} ferait moins de 0,30 m.`);
        const oldLength = Math.hypot(Number(to[0]) - Number(from[0]), Number(to[1]) - Number(from[1]));
        const openings = Array.isArray(wall.openings) ? wall.openings : (wall.opening ? [wall.opening] : []);
        for (const opening of openings) {
          const width = Number(opening.w ?? opening.width);
          const at = opening.at !== undefined ? Number(opening.at)
            : opening.pos !== undefined ? (Number(opening.pos) >= 0 && Number(opening.pos) <= 1 ? Number(opening.pos) * oldLength : Number(opening.pos)) : NaN;
          if (!Number.isFinite(width) || !Number.isFinite(at) || at < width / 2 || at > length - width / 2) return fail('wall.openings_bounds', `Règle wall.openings_bounds : le déplacement couperait une ouverture du mur ${op.entityId}.`);
        }
        if (Math.abs(Number(before[0]) - after[0]) < 1e-9 && Math.abs(Number(before[1]) - after[1]) < 1e-9) continue;
        wall[op.endpoint] = after;
        changes.push({ type: op.type, entityId: op.entityId, level: target.level, endpoint: op.endpoint, before: { [op.endpoint]: before }, after: { [op.endpoint]: after }, unit: 'm' });
        continue;
      }

      if (op.type === 'rename_room') {
        const target = parseEntityId(op.entityId, 'room');
        const room = (Array.isArray(next.rooms) ? next.rooms : [])[target.itemIndex];
        if (!room || (Number(room.level) || 0) !== target.level) return fail('room.target_missing', `Règle room.target_missing : ${op.entityId} ne désigne aucune pièce du niveau ${target.level}.`);
        const before = room.name || '';
        room.name = op.name.trim();
        if (before !== room.name) changes.push({ type: op.type, entityId: op.entityId, level: target.level, before: { name: before }, after: { name: room.name } });
        continue;
      }

      if (op.type === 'add_canopy') {
        const walls = Array.isArray(next.walls) ? next.walls.filter(wall => (Number(wall.level) || 0) === 0) : [];
        const rooms = Array.isArray(next.rooms) ? next.rooms.filter(room => (Number(room.level) || 0) === 0) : [];
        const points = walls.flatMap(wall => [wall.from, wall.to]).filter(point => Array.isArray(point) && point.length >= 2 && point.slice(0, 2).every(value => Number.isFinite(Number(value))));
        for (const room of rooms) {
          const bounds = room.bounds;
          if (bounds && [bounds.xMin, bounds.xMax, bounds.zMin, bounds.zMax].every(value => Number.isFinite(Number(value)))) {
            points.push([Number(bounds.xMin), Number(bounds.zMin)], [Number(bounds.xMax), Number(bounds.zMax)]);
          }
        }
        if (!points.length) return fail('canopy.bounds_unverifiable', 'Règle canopy.bounds_unverifiable : aucune emprise mesurée au rez-de-chaussée pour positionner la pergola ou l’auvent.');
        const xs = points.map(point => Number(point[0])), zs = points.map(point => Number(point[1]));
        const bounds = { xMin: Math.min(...xs), xMax: Math.max(...xs), zMin: Math.min(...zs), zMax: Math.max(...zs) };
        if (!(bounds.xMax > bounds.xMin) || op.width > bounds.xMax - bounds.xMin + 1e-6) return fail('canopy.width_bounds', `Règle canopy.width_bounds : largeur ${op.width.toFixed(2)} m supérieure à l’emprise disponible (${Math.max(0, bounds.xMax - bounds.xMin).toFixed(2)} m).`);
        if (!Array.isArray(next.canopies)) next.canopies = [];
        if (!Array.isArray(next.rooms)) next.rooms = [];
        const x = Math.round(((bounds.xMin + bounds.xMax) / 2) * 100) / 100;
        const z = Math.round((bounds.zMax + op.depth / 2) * 100) / 100;
        const suffix = `${String(proposal.proposalId).slice(0, 16)}-${opIndex}`;
        const canopy = { id: `copilot-canopy-${suffix}`, name: op.kind === 'pergola' ? 'Pergola bioclimatique' : 'Auvent / terrasse couverte', kind: op.kind, type: op.kind === 'pergola' ? 'pergola' : 'slab', level: 0, x, z, w: op.width, d: op.depth, y: Number(next.config?.wallHeight) || 2.8 };
        next.canopies.push(canopy);
        const room = { id: `copilot-terrace-${suffix}`, name: op.kind === 'pergola' ? 'Terrasse sous pergola' : 'Terrasse couverte', level: 0,
          bounds: { xMin: Math.round((x - op.width / 2) * 100) / 100, xMax: Math.round((x + op.width / 2) * 100) / 100, zMin: bounds.zMax, zMax: Math.round((bounds.zMax + op.depth) * 100) / 100 },
          area: Math.round(op.width * op.depth * 100) / 100, floorType: 'terrace', habitable: false, covered: op.kind === 'slab', openSpace: op.kind === 'pergola', desc: 'Extension extérieure proposée par le copilote.' };
        next.rooms.push(room);
        changes.push({ type: op.type, entityId: canopy.id, level: 0, before: null, after: { kind: op.kind, x, z, width: op.width, depth: op.depth, roomId: room.id }, unit: 'm' });
      }
    }
    if (removedFurnitureIndexes.size) {
      next.furniture = baseFurniture.filter((_, index) => !removedFurnitureIndexes.has(index));
    }
    return { ok: true, project: next, changes, requiresStructuralConfirmation: validation.requiresStructuralConfirmation };
  }

  function canonicalProjectJson(project) {
    const walk = (value, path = []) => {
      if (Array.isArray(value)) return `[${value.map((item, index) => walk(item, path.concat(String(index)))).join(',')}]`;
      if (isObject(value)) {
        const keys = Object.keys(value).filter(key => value[key] !== undefined && !(path.length === 1 && path[0] === 'meta' && key === 'updated')).sort();
        return `{${keys.map(key => `${JSON.stringify(key)}:${walk(value[key], path.concat(key))}`).join(',')}}`;
      }
      if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
      if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
      throw new Error('Le projet contient une valeur non sérialisable.');
    };
    if (!isObject(project)) throw new TypeError('Projet JSON invalide pour calculer baseRevision.');
    return walk(project);
  }

  let nodeCrypto = null;
  if (typeof module !== 'undefined' && typeof require === 'function') {
    try { nodeCrypto = require('node:crypto'); } catch { try { nodeCrypto = require('crypto'); } catch { /* WebCrypto fallback */ } }
  }

  async function computeBaseRevision(project) {
    const canonical = canonicalProjectJson(project);
    if (nodeCrypto?.createHash) return `sha256:${nodeCrypto.createHash('sha256').update(canonical).digest('hex')}`;
    const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!cryptoApi?.subtle || typeof TextEncoder === 'undefined') throw new Error('SHA-256 indisponible : impossible de protéger la proposition contre un projet obsolète.');
    const bytes = new TextEncoder().encode(canonical);
    const digest = await cryptoApi.subtle.digest('SHA-256', bytes);
    return `sha256:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
  }

  function createProposalId() {
    if (nodeCrypto?.randomUUID) return nodeCrypto.randomUUID();
    const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
    return `copilot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }

  const HARD_DIAGNOSTIC_CODES = new Set([
    'furniture.overlap', 'furniture.outside_room',
    'doors.swing_blocked', 'doors.clearance_blocked',
    'walls.zero_length', 'walls.overlap', 'openings.outside_wall', 'openings.overlap', 'openings.height_exceeds_wall',
    'levels.height_below_minimum', 'rplus1.stairwell', 'rplus1.roof'
  ]);

  function diagnosticFindingKey(finding) {
    const entityIds = Array.isArray(finding?.entityIds) ? finding.entityIds.slice().sort().join(',') : '';
    // Les libellés et mesures peuvent changer sans que le constat géométrique soit nouveau
    // (par exemple un renommage de pièce qui chevauche déjà une autre pièce).
    return [finding?.code || '', finding?.severity || '', finding?.level ?? '', entityIds,
      finding?.evidence?.rule || ''].join('|');
  }

  async function simulateCopilotProposal(project, proposal, { diagnoseProject } = {}) {
    const schema = validateCopilotProposal(proposal);
    if (!schema.ok) return { ok: false, failedRule: 'proposal.schema', error: schema.errors.join(' · '), errors: schema.errors, changes: [], blockers: [] };
    let currentRevision;
    try { currentRevision = await computeBaseRevision(project); }
    catch (error) { return { ok: false, failedRule: 'proposal.revision_unverifiable', error: `Révision du projet non vérifiable : ${String(error?.message || error)}`, changes: [], blockers: [] }; }
    if (currentRevision !== proposal.baseRevision) {
      return { ok: false, stale: true, failedRule: 'proposal.stale', error: 'Règle proposal.stale : le projet a changé depuis le diagnostic. Proposition refusée sans mutation ; relancez le diagnostic.', changes: [], blockers: [] };
    }
    const simulation = applyCopilotOperations(project, proposal);
    if (!simulation.ok) return { ...simulation, stale: false, blockers: [] };
    if (typeof diagnoseProject !== 'function') {
      return { ok: false, failedRule: 'revalidation.unavailable', error: 'Règle revalidation.unavailable : les validateurs concernés ne sont pas disponibles, proposition refusée sans mutation.', changes: [], blockers: [] };
    }
    let before, after;
    try {
      before = diagnoseProject(project);
      after = diagnoseProject(simulation.project);
      if (!before || !Array.isArray(before.findings) || !after || !Array.isArray(after.findings)) throw new Error('rapport de diagnostic invalide');
    } catch (error) {
      return { ok: false, failedRule: 'revalidation.failed', error: `Règle revalidation.failed : impossible de relancer les validateurs (${String(error?.message || error)}).`, changes: [], blockers: [] };
    }

    const removedFurnitureIndexes = new Set(proposal.operations
      .filter(operation => operation.type === 'remove_furniture')
      .map(operation => parseEntityId(operation.entityId, 'furniture')?.itemIndex)
      .filter(Number.isInteger));
    const survivingFurnitureIndexes = (Array.isArray(project.furniture) ? project.furniture : [])
      .map((_, index) => index).filter(index => !removedFurnitureIndexes.has(index));
    const afterFindingKey = finding => {
      const entityIds = (Array.isArray(finding?.entityIds) ? finding.entityIds : []).map(id => {
        const match = /^furniture:(\d+):(\d+)$/.exec(id);
        if (!match) return id;
        const originalIndex = survivingFurnitureIndexes[Number(match[2])];
        return Number.isInteger(originalIndex) ? `furniture:${match[1]}:${originalIndex}` : id;
      });
      return diagnosticFindingKey({ ...finding, entityIds });
    };
    const beforeKeys = new Set(before.findings.map(diagnosticFindingKey));
    const afterKeys = new Set(after.findings.map(afterFindingKey));
    const added = after.findings.filter(finding => !beforeKeys.has(afterFindingKey(finding)));
    const resolved = before.findings.filter(finding => !afterKeys.has(diagnosticFindingKey(finding)));
    const newBlocking = added.filter(finding => finding.severity === 'error');
    const hardFailures = newBlocking.filter(finding => HARD_DIAGNOSTIC_CODES.has(finding.code));
    const missingChecks = proposal.expectedChecks.filter(check => !after.checks || !Object.prototype.hasOwnProperty.call(after.checks, check));
    const blockers = [
      ...hardFailures.map(finding => ({ rule: finding.code, message: finding.evidence?.message || finding.code, entityIds: finding.entityIds || [] })),
      ...newBlocking.filter(finding => !HARD_DIAGNOSTIC_CODES.has(finding.code)).map(finding => ({ rule: finding.code, message: finding.evidence?.message || finding.code, entityIds: finding.entityIds || [] })),
      ...missingChecks.map(check => ({ rule: `revalidation.${check}`, message: `Validateur attendu « ${check} » absent du rapport après simulation.` }))
    ];
    const delta = {
      added,
      resolved,
      unchanged: after.findings.filter(finding => beforeKeys.has(afterFindingKey(finding))),
      checks: Object.fromEntries(proposal.expectedChecks.map(check => [check, {
        before: before.checks?.[check] || { status: 'unverifiable', findings: 0 },
        after: after.checks?.[check] || { status: 'unverifiable', findings: 0 }
      }]))
    };
    if (blockers.length) {
      const first = blockers[0];
      return {
        ok: false,
        blocked: true,
        failedRule: first.rule,
        error: `Règle ${first.rule} : ${first.message}. Proposition non appliquée.`,
        blockers,
        changes: [],
        diagnostics: { before, after, delta }
      };
    }
    return {
      ok: true,
      project: simulation.project,
      changes: simulation.changes,
      requiresStructuralConfirmation: simulation.requiresStructuralConfirmation,
      diagnostics: { before, after, delta },
      blockers: []
    };
  }

  return {
    ALLOWED_AMBIANCES, ALLOWED_FLOOR_FINISHES, ALLOWED_FACADE_FINISHES, ALLOWED_TOOLS, ALLOWED_TEMPLATES, ALLOWED_PHASES,
    ALLOWED_STUDIO_TABS, parseCartoucheParam, parseActionTags,
    COPILOT_SCHEMA_VERSION, COPILOT_OPERATION_TYPES, COPILOT_CHECKS, STRUCTURAL_OPERATIONS,
    validateCopilotOperation, validateCopilotProposal, operationChecks, requiresStructuralConfirmation,
    parseEntityId, applyCopilotOperations, canonicalProjectJson, computeBaseRevision, createProposalId,
    HARD_DIAGNOSTIC_CODES, diagnosticFindingKey, simulateCopilotProposal
  };
})();

if (typeof window !== 'undefined') window.AssistantActions = AssistantActions;
if (typeof module !== 'undefined') module.exports = AssistantActions;
