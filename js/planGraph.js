/**
 * GRAPHE DU PLAN : qui touche quoi, qui dessert quoi, qui éclaire quoi — calculé depuis le plan ouvert.
 * Il sert à deux choses, sans IA et sans Archicad :
 *   - precheck(projet) : le contrôle avant métré, affiché en tête de l'estimation ;
 *   - ask(projet, question) : les réponses de l'assistant qui se cherchent dans le plan au lieu de se deviner.
 *
 * Les liens portent les mêmes noms que l'ontologie du pont Archicad (ac:dessert, ac:communiqueAvec, ac:eclaire,
 * ac:borde, ac:supporte). La circulation vient de HouseAuto et les défauts de tracé de ArchitectCopilot :
 * ce module ne refait aucun de ces calculs.
 */
const PlanGraph = (() => {
  const LIT = new Set(['window', 'bay']);
  const plain = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ');
  const comma = (value, digits = 2) => value.toFixed(digits).replace('.', ',');
  const many = (n, word, plural = `${word}s`) => `${n} ${n > 1 ? plural : word}`;
  const isOutside = id => /^outside(-\d+)?$/.test(id);
  const wallCenter = w => ({ x: (w.from[0] + w.to[0]) / 2, z: (w.from[1] + w.to[1]) / 2 });
  const deps = name => (typeof globalThis !== 'undefined' ? globalThis[name] : undefined);

  /** Longueur commune, en plan, de deux murs parallèles et superposés d'un étage à l'autre. */
  function sharedLength(a, b, gap = 0.2) {
    const ux = (a.to[0] - a.from[0]) / a.length, uz = (a.to[1] - a.from[1]) / a.length;
    const along = p => (p[0] - a.from[0]) * ux + (p[1] - a.from[1]) * uz;
    const away = p => Math.abs((p[1] - a.from[1]) * ux - (p[0] - a.from[0]) * uz);
    if (Math.max(away(b.from), away(b.to)) > gap) return 0;
    return Math.max(0, Math.min(a.length, Math.max(along(b.from), along(b.to))) - Math.max(0, Math.min(along(b.from), along(b.to))));
  }

  /** Surface commune à deux pièces, par sondage régulier (au plus 60 × 60 points). */
  function sharedArea(a, b) {
    const A = a.bounds, B = b.bounds, inside = deps('roomContains');
    const x0 = Math.max(A.xMin, B.xMin), x1 = Math.min(A.xMax, B.xMax), z0 = Math.max(A.zMin, B.zMin), z1 = Math.min(A.zMax, B.zMax);
    if (!(x1 > x0) || !(z1 > z0)) return 0;
    if (typeof inside !== 'function') return (x1 - x0) * (z1 - z0);
    const n = 60;
    let hits = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = x0 + (x1 - x0) * (i + 0.5) / n, z = z0 + (z1 - z0) * (j + 0.5) / n;
      if (inside(a, x, z) && inside(b, x, z)) hits++;
    }
    return (x1 - x0) * (z1 - z0) * hits / (n * n);
  }

  /** @returns {null | { rooms, walls, openings, links: { de, rel, vers }[], edges, start }} null si le plan est vide */
  function build(project) {
    const HouseAuto = deps('HouseAuto');
    if (!HouseAuto?.circulation || !project?.walls?.length) return null;
    const flow = HouseAuto.circulation(project);
    const links = [], openings = [];
    const link = (de, rel, vers) => links.push({ de, rel, vers });
    const walls = flow.data.walls.map((wall, index) => ({ id: `mur:${index}`, index, level: wall.level, wall, length: wall.length, rooms: new Set() }));
    for (const node of walls) {
      const w = node.wall;
      if (!(w.length > 0)) continue;
      const dx = (w.to[0] - w.from[0]) / w.length, dz = (w.to[1] - w.from[1]) / w.length, reach = (w.thick || 0.2) / 2 + 0.3;
      const sides = at => [1, -1].map(s => flow.roomAt(w.level, w.from[0] + dx * at - dz * reach * s, w.from[1] + dz * at + dx * reach * s));
      for (const part of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const room of sides(w.length * part)) if (room) node.rooms.add(room.id);
      node.rooms.forEach(id => link(node.id, 'ac:borde', id));
      w.openings.forEach((op, i) => {
        const found = [...new Set(sides(op.at).filter(Boolean).map(r => r.id))];
        const item = { id: `ouverture:${node.index}:${i}`, op, type: op.type, level: w.level, wall: node, rooms: found, x: w.from[0] + dx * op.at, z: w.from[1] + dz * op.at };
        openings.push(item);
        found.forEach(id => link(item.id, LIT.has(op.type) ? 'ac:eclaire' : 'ac:dessert', id));
      });
    }
    for (const low of walls) for (const high of walls) {
      if (high.level === low.level + 1 && low.length > 0 && high.length > 0 && sharedLength(low.wall, high.wall) > 0.3) link(low.id, 'ac:supporte', high.id);
    }
    for (const e of flow.edges) if (!isOutside(e.a) && !isOutside(e.b)) link(e.a, 'ac:communiqueAvec', e.b);
    return { ...flow, walls, openings, links };
  }

  const levelName = level => (level ? `étage ${level}` : 'rez-de-chaussée');
  const several = graph => new Set(graph.rooms.map(r => r.level)).size > 1;
  /** Nom affiché d'un espace ; le niveau n'est précisé que si la maison en a plusieurs. */
  function label(graph, id) {
    if (isOutside(id)) return id === 'outside' ? 'l’extérieur' : 'l’extérieur de l’étage';
    const room = graph.rooms.find(r => r.id === id);
    if (!room || graph.voids.includes(room)) return 'un couloir non dessiné';
    return several(graph) ? `${room.name} (${levelName(room.level)})` : room.name;
  }

  /** Étages dont aucune pièce habitable n'est reliée à l'entrée : il manque l'escalier, pas une porte par pièce. */
  function lostLevels(flow) {
    const lost = new Set(flow.unreachable.map(r => r.level).filter(level => level > 0));
    flow.data.rooms.forEach(r => { if (r.habitable && r.area >= 2 && !flow.unreachable.includes(r)) lost.delete(r.level); });
    return [...lost].sort((a, b) => a - b);
  }

  /** Pièces habitables reliées à l'entrée, mais seulement en ressortant de la maison. */
  function onlyFromOutside(flow) {
    const inner = flow.edges.filter(e => !isOutside(e.a) && !isOutside(e.b)), reached = new Set([flow.start.id]);
    for (let size = 0; size !== reached.size;) {
      size = reached.size;
      inner.forEach(e => { if (reached.has(e.a)) reached.add(e.b); else if (reached.has(e.b)) reached.add(e.a); });
    }
    return flow.data.rooms.filter(r => r.habitable && r.area >= 2 && !reached.has(r.id) && !flow.unreachable.includes(r));
  }

  // ── Contrôle avant métré ────────────────────────────────────────────────────
  /** Défauts de tracé qui changent une quantité ; `compte` = ce que le défaut fait au métré. */
  const DRAWING = {
    'walls.overlap': { texte: 'Deux murs sont dessinés l’un sur l’autre.', compte: 'La maçonnerie est comptée deux fois à cet endroit.' },
    'walls.zero_length': { texte: 'Un mur est trop court pour être réel.', compte: 'C’est sûrement un reste de tracé.' },
    'openings.outside_wall': { texte: 'Une porte ou une fenêtre dépasse de son mur.', compte: 'La surface du mur peut être faussée.' },
    'openings.overlap': { texte: 'Deux ouvertures se chevauchent dans le même mur.', compte: 'L’une des deux est peut-être comptée en trop.' },
    'openings.height_exceeds_wall': { texte: 'Une ouverture est plus haute que son mur.', compte: 'La surface du mur peut être faussée.' }
  };

  /**
   * Contrôle du plan avant de le chiffrer.
   * @returns {null | { points: { code, texte, compte, level, x, z }[], murs: number, pieces: number }}
   */
  function precheck(project) {
    const HouseAuto = deps('HouseAuto'), Copilot = deps('ArchitectCopilot');
    if (!HouseAuto?.circulation || !Copilot?.diagnoseProject || !project?.walls?.length || !project?.rooms?.length) return null;
    const flow = HouseAuto.circulation(project), points = [], named = room => label(flow, room.id);
    const place = entity => {
      const [kind, , index, sub] = String(entity || '').split(':');
      if (kind === 'room') return flow.data.rooms[+index]?.center;
      const wall = flow.data.walls[+index];
      if (!wall) return null;
      const op = kind === 'opening' && project.walls[+index]?.openings?.[+sub];
      if (!op || !Number.isFinite(op.at) || !wall.length) return wallCenter(wall);
      const t = op.at / wall.length;
      return { x: wall.from[0] + (wall.to[0] - wall.from[0]) * t, z: wall.from[1] + (wall.to[1] - wall.from[1]) * t };
    };
    for (const finding of Copilot.diagnoseProject(project).findings) {
      const known = DRAWING[finding.code];
      if (!known) continue;
      const at = place(finding.entityIds[0]);
      points.push({ code: finding.code, texte: known.texte, compte: known.compte, level: finding.level || 0, x: at?.x, z: at?.z });
    }
    // Toutes les paires de pièces du même niveau : ArchitectCopilot ne voit pas deux rectangles alignés.
    const rooms = flow.data.rooms;
    rooms.forEach((a, i) => rooms.slice(i + 1).forEach(b => {
      const area = a.level === b.level ? sharedArea(a, b) : 0;
      if (area < 0.05) return; // simple contact : sans effet sur le métré
      points.push({ code: 'rooms.overlap', texte: `${named(a)} et ${named(b)} se chevauchent sur ${comma(area, 1)} m².`, compte: 'Leur surface commune est comptée deux fois.', level: a.level,
        x: (Math.max(a.bounds.xMin, b.bounds.xMin) + Math.min(a.bounds.xMax, b.bounds.xMax)) / 2, z: (Math.max(a.bounds.zMin, b.bounds.zMin) + Math.min(a.bounds.zMax, b.bounds.zMax)) / 2 });
    }));
    if (!flow.start) points.push({ code: 'entree', texte: 'Aucune porte d’entrée trouvée au rez-de-chaussée.', compte: 'Une porte manque sûrement au devis.', level: 0 });
    else {
      const lost = lostLevels(flow);
      for (const level of lost) {
        const room = flow.unreachable.find(r => r.level === level);
        points.push({ code: 'etage', texte: `Étage ${level} : aucun escalier dessiné n’y mène.`, compte: flow.data.stairwells?.some(s => s.level === level) ? 'Vérifiez la position de l’escalier.' : 'Le métré suppose un escalier, sans déduire sa trémie du plancher.', level, x: room.center.x, z: room.center.z });
      }
      for (const room of flow.unreachable.filter(r => !lost.includes(r.level))) points.push({ code: 'acces', texte: `${named(room)} : aucune porte ni passage pour y entrer.`, compte: 'Une porte manque peut-être au devis.', level: room.level, x: room.center.x, z: room.center.z });
    }
    if (flow.start) for (const room of onlyFromOutside(flow)) {
      points.push({ code: 'exterieur', texte: `${named(room)} : on n’y entre que par l’extérieur.`, compte: 'Une porte ou un couloir manque peut-être.', level: room.level, x: room.center.x, z: room.center.z });
    }
    for (const space of flow.voids) {
      points.push({ code: 'couloir', texte: `Un couloir d’environ ${comma(space.area, 1)} m²${several(flow) ? ` (${levelName(space.level || 0)})` : ''} n’est pas dessiné comme une pièce.`, compte: 'Sa surface manque au métré.', level: space.level || 0, x: (space.bounds.xMin + space.bounds.xMax) / 2, z: (space.bounds.zMin + space.bounds.zMax) / 2 });
    }
    return { points, murs: project.walls.length, pieces: project.rooms.length };
  }

  // ── Questions ───────────────────────────────────────────────────────────────
  const roomKey = name => ` ${plain(name).replace(/\bch\.?\s/g, 'chambre ').replace(/\b(sdb|salle de bains?)\b/g, 'bain').replace(/\bs\.?d\.?e\b\.?|\bsalle d eau\b/g, 'eau').replace(/\bw\.?c\b\.?|\btoilettes?\b/g, 'wc').replace(/[^a-z0-9]+/g, ' ').trim()} `;

  /** Pièces citées dans la question, dans l'ordre. Un nom partagé par plusieurs pièces les rend toutes. */
  function roomsIn(graph, question) {
    const text = roomKey(question), found = [];
    const rooms = graph.rooms.filter(r => !graph.voids.includes(r)).map(r => ({ room: r, key: roomKey(r.name) })).filter(r => r.key.trim().length > 1);
    // « à l'étage » ou « au rez-de-chaussée » départage les pièces de même nom.
    const level = /\betage( 1)?\b/.test(text) ? 1 : /\b(rez|rdc)\b/.test(text) ? 0 : null;
    const pick = list => { const kept = level === null ? list : list.filter(r => r.level === level); return kept.length ? kept : list; };
    let rest = text;
    for (const key of [...new Set(rooms.map(r => r.key))].sort((a, b) => b.length - a.length)) {
      const at = rest.indexOf(key);
      if (at < 0) continue;
      found.push({ at, rooms: pick(rooms.filter(r => r.key === key).map(r => r.room)) });
      rest = rest.slice(0, at) + ' '.repeat(key.length) + rest.slice(at + key.length);
    }
    return found.sort((a, b) => a.at - b.at).map(f => f.rooms);
  }

  const see = (item, text = 'Voir sur le plan') => (item && Number.isFinite(item.x) ? `[[ACTION:see_on_plan:${item.level || 0},${item.x.toFixed(2)},${item.z.toFixed(2)}|${text}]]` : '');
  const seeRoom = room => see({ level: room.level, x: room.center.x, z: room.center.z }, `Voir ${String(room.name).replace(/[|\]]/g, '')}`);
  const list = items => items.map(i => `- ${i}`).join('\n');
  const SOURCE = '\n\nRéponse lue dans votre plan, sans IA.';
  const reply = (text, ...actions) => ({ text: `${text}${SOURCE}${actions.filter(Boolean).length ? `\n${actions.filter(Boolean).slice(0, 4).join('\n')}` : ''}` });

  function answerWindows(graph) {
    const lit = new Set(graph.links.filter(l => l.rel === 'ac:eclaire').map(l => l.vers));
    const dark = graph.rooms.filter(r => r.habitable && !graph.voids.includes(r) && !lit.has(r.id));
    if (!dark.length) return reply('**Toutes les pièces habitables ont au moins une fenêtre.**');
    return reply(`**${many(dark.length, 'pièce')} sans fenêtre :**\n${list(dark.map(r => label(graph, r.id)))}`, ...dark.map(seeRoom));
  }

  function answerPath(graph, rooms) {
    let goal = rooms.at(-1), origin = rooms.length > 1 ? rooms[0] : [graph.start].filter(Boolean);
    const near = (list, other) => (list.length > 1 && other.length === 1 && list.filter(r => r.level === other[0].level).length === 1 ? list.filter(r => r.level === other[0].level) : list);
    if (rooms.length > 1) { goal = near(goal, origin); origin = near(origin, goal); }
    const doubt = [goal, origin].find(list => list.length > 1), from = origin[0];
    if (doubt) return reply(`Plusieurs pièces portent ce nom : ${doubt.map(r => label(graph, r.id)).join(', ')}. Précisez l’étage dans la question, ou donnez-leur des noms différents.`);
    if (!from) return reply('Je ne trouve pas de porte d’entrée au rez-de-chaussée : le chemin ne peut pas être calculé.');
    const target = goal[0], path = graph.path(from.id, target.id);
    if (path === null) return reply(`**On ne peut pas aller de ${label(graph, from.id)} à ${label(graph, target.id)}** : aucune porte ni aucun passage ne les relie. Une porte manque peut-être sur le plan.`, seeRoom(target));
    if (!path.length) return reply(`On entre directement dans ${label(graph, target.id)}.`, seeRoom(target));
    return reply(`**Pour aller de ${label(graph, from.id)} à ${label(graph, target.id)} :**\n${[from.id, ...path.map(s => s.into)].map(id => label(graph, id)).join(' → ')}${path.some(s => isOutside(s.into)) ? '\n\nIl faut ressortir de la maison : une porte ou un couloir manque peut-être sur le plan.' : ''}`, seeRoom(target));
  }

  function answerNeighbours(graph, room) {
    const next = [...new Set(graph.edges.filter(e => e.a === room.id || e.b === room.id).map(e => (e.a === room.id ? e.b : e.a)))];
    if (!next.length) return reply(`**${label(graph, room.id)} n’a ni porte ni passage.**`, seeRoom(room));
    return reply(`**${label(graph, room.id)} communique avec :**\n${list(next.map(id => label(graph, id)))}`, seeRoom(room));
  }

  function answerAccess(graph) {
    if (!graph.start) return reply('Je ne trouve pas de porte d’entrée au rez-de-chaussée : je ne peux pas dire quelles pièces sont accessibles.');
    const cut = graph.unreachable, outer = onlyFromOutside(graph);
    if (!cut.length && !outer.length) return reply(`**Toutes les pièces habitables sont reliées à l’entrée** (${label(graph, graph.start.id)}).`);
    const lost = lostLevels(graph);
    return reply([
      lost.length ? `Aucun escalier dessiné ne mène à ${lost.map(l => `l’étage ${l}`).join(', ')}.` : '',
      cut.length ? `**${many(cut.length, 'pièce')} sans accès depuis l’entrée :**\n${list(cut.map(r => label(graph, r.id)))}` : '',
      outer.length ? `**${many(outer.length, 'pièce')} où l’on n’entre que par l’extérieur :**\n${list(outer.map(r => label(graph, r.id)))}` : ''
    ].filter(Boolean).join('\n\n'), ...cut.concat(outer).map(seeRoom));
  }

  /** Ce qui dépend d'un mur. Toujours géométrique : le graphe ne sait pas si un mur est porteur. */
  function answerWall(graph, wall) {
    if (!wall) return reply('Cliquez d’abord sur le mur dans le plan, puis reposez la question : je vous dirai ce qui en dépend.');
    const has = graph.openings.filter(o => o.wall === wall), lit = has.filter(o => LIT.has(o.type)).length, doors = has.length - lit;
    const above = graph.links.filter(l => l.rel === 'ac:supporte' && l.de === wall.id).length;
    const names = [...wall.rooms].map(id => label(graph, id));
    const facts = [
      names.length > 1 ? `il sépare ${names.join(', ')}` : names.length ? `il borde ${names[0]}` : 'il ne borde aucune pièce dessinée',
      has.length ? `il contient ${[[lit, many(lit, 'fenêtre')], [doors, many(doors, 'porte ou passage', 'portes ou passages')]].filter(([n]) => n).map(([, t]) => t).join(' et ')}` : 'il ne contient ni porte ni fenêtre',
      above ? `${many(above, 'mur')} de l’étage ${above > 1 ? 'sont posés' : 'est posé'} au-dessus` : 'aucun mur d’étage n’est dessiné au-dessus'
    ];
    return reply(`**Le mur sélectionné (${comma(wall.length)} m, ${levelName(wall.level)}) :**\n${list(facts)}\n\n⚠️ Le plan ne dit pas si ce mur est porteur : les dalles et la toiture peuvent aussi s’appuyer dessus. **Seul l’ingénieur peut autoriser sa suppression.**`,
      see({ level: wall.level, ...wallCenter(wall.wall) }));
  }

  function answerPrices(project) {
    const C = typeof CostEstimate !== 'undefined' ? CostEstimate : null; // simple constante de page, absente de globalThis
    if (!C?.estimate) return null;
    const { missing, missingCount } = C.estimate(project, project.estimate).coverage;
    if (!missingCount) return reply('**Tous les postes du bordereau ont un prix.**');
    const shown = missing.slice(0, 12).map(m => m.label);
    return reply(`**${many(missingCount, 'poste')} sans prix validé :**\n${list(shown)}${missingCount > shown.length ? `\n- … et ${missingCount - shown.length} autres` : ''}\n\nIls ne sont pas dans le total du bordereau.`);
  }

  /**
   * Réponse exacte à une question de fait sur le plan, ou null : l'assistant IA prend alors le relais.
   * Une demande de conseil (« comment améliorer… ») n'est jamais interceptée.
   */
  function ask(project, question, { selectedWall = null } = {}) {
    const q = plain(question);
    if (q.length > 160 || /amelior|propos|conseil|optimis|recommand|idee|pourquoi|analys|agrandi|deplac|ajout|corrig|modifi|dessin|genere|simul/.test(q)) return null;
    const about = {
      price: /\b(sans|pas (encore )?(de|d)|aucun|manqu\w*)\b.*\b(prix|tarif)/.test(q),
      windows: /\b(pieces?|chambres?)\b/.test(q) && /\b(sans|pas de|aucune)\b.*\bfenetres?\b/.test(q),
      access: /\b(sans (acces|porte)|inaccessibles?|isolees?|pas (de porte|accessibles?|reliees?))\b/.test(q),
      wall: /\b(ce|le) mur\b/.test(q) && /\b(enlev\w*|supprim\w*|casse\w*|abat\w*|retir\w*|repose\w*|depend\w*|porteur|supporte|au dessus)\b/.test(q),
      path: /\b(par ou|comment|chemin|trajet|passe t on)\b/.test(q) && /\b(aller|vais|va t on|acceder|entrer|rejoindre|arriver|atteindre)\b|\bchemin\b|\btrajet\b/.test(q),
      near: /\b(communiqu\w*|donne\w* sur|reliee? a|voisines?|a cote)\b/.test(q)
    };
    if (about.price) return answerPrices(project);
    if (!Object.values(about).some(Boolean)) return null;
    const graph = build(project);
    if (!graph) return null;
    if (about.wall) return answerWall(graph, graph.walls[selectedWall] || null);
    if (about.windows) return answerWindows(graph);
    const rooms = roomsIn(graph, question);
    if (about.path && rooms.length) return answerPath(graph, rooms);
    if (about.near && rooms.length === 1 && rooms[0].length === 1) return answerNeighbours(graph, rooms[0][0]);
    return about.access && !rooms.length ? answerAccess(graph) : null;
  }

  /** Faits du graphe, en texte court, pour l'assistant IA quand la question demande un avis. */
  function facts(project) {
    const graph = build(project);
    if (!graph) return '';
    const lit = new Set(graph.links.filter(l => l.rel === 'ac:eclaire').map(l => l.vers));
    const rooms = graph.rooms.filter(r => !graph.voids.includes(r)).slice(0, 40).map(r => {
      const next = [...new Set(graph.edges.filter(e => e.a === r.id || e.b === r.id).map(e => label(graph, e.a === r.id ? e.b : e.a)))];
      return `${label(graph, r.id)} : ${next.length ? `ouvre sur ${next.join(', ')}` : 'aucune porte'}${lit.has(r.id) ? '' : ', sans fenêtre'}`;
    });
    return rooms.join(' ; ').slice(0, 2400);
  }

  return { build, precheck, ask, facts };
})();

if (typeof globalThis !== 'undefined') globalThis.PlanGraph = PlanGraph;
if (typeof module !== 'undefined') module.exports = PlanGraph;
