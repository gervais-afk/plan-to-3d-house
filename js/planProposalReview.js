(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.PlanProposalReview = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const Correction = (typeof window !== 'undefined' && window.PlanCorrection)
    || (typeof require === 'function' ? require('./planCorrection.js') : null);
  const MIN_REASON = 10; // un motif plus court ne dit pas pourquoi l'anomalie est gardée

  const VALID_ACTIONS = new Set(['accepted', 'corrected', 'ignored']);

  function formatPosition(pos) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) return 'position inconnue';
    return `x ${pos.x.toFixed(2)} m, z ${pos.z.toFixed(2)} m`;
  }

  function formatToVerifyItem(item) {
    const type = item && item.type ? item.type : 'élément';
    const label = item && item.label ? `${item.label} — ` : '';
    const reason = item && item.reason ? item.reason : 'À vérifier.';
    return `[${type}] ${label}${reason} (${formatPosition(item && item.position)})`;
  }

  function assessProposal(ai, out, opts) {
    const options = opts || {};
    const warnings = [];
    const sourceOpenings = Array.isArray(ai && ai.openings) ? ai.openings.length : 0;
    const walls = Array.isArray(out && out.walls) ? out.walls : [];
    const rooms = Array.isArray(out && out.rooms) ? out.rooms : [];
    const columns = Array.isArray(out && out.columns) ? out.columns : [];
    const mappedOpenings = walls.reduce((sum, wall) => sum + ((wall.openings && wall.openings.length) || 0), 0);
    const unmatchedOpenings = Math.max(0, sourceOpenings - mappedOpenings);
    const toVerify = Array.isArray(out && out.toVerify) ? out.toVerify.slice() : [];
    const topology = (out && out.topology) || null;

    if (options.scale === 'ai') warnings.push(`Échelle estimée par IA${out && out.reference ? ` à partir de « ${out.reference} »` : ''} : vérifiez-la avec une cote connue.`);
    if (options.scaleTrust === 'single') warnings.push('Échelle calée sur une seule cote : contrôlez-la sur une seconde avant de vous fier aux surfaces.');
    if (!walls.some(wall => wall.type === 'ext')) warnings.push('Aucun mur extérieur reconnu avec certitude : contrôlez le périmètre.');
    if (unmatchedOpenings) warnings.push(`${unmatchedOpenings} ouverture(s) n’ont pas été rattachées à un mur.`);
    if (rooms.length < 2) warnings.push('Peu de pièces ont été détectées ; comparez-les aux libellés du document.');
    if (columns.length) warnings.push(`${columns.length} poteau(x)/colonne(s) détecté(s) : leur position doit être vérifiée sur le document source.`);
    if (topology && Array.isArray(topology.errors) && topology.errors.length) {
      warnings.push(`Validation topologique : ${topology.errors.length} erreur(s) détectée(s) (score ${topology.score}/100).`);
    }
    const uncertainCount = toVerify.filter(item => item && item.uncertain === true).length;
    if (uncertainCount) {
      warnings.push(`${uncertainCount} élément(s) ou zone(s) floue(s)/non cotée(s) marqué(s) incertain(s) dans « À vérifier ».`);
    }
    if (toVerify.length) {
      warnings.push(`${toVerify.length} élément(s) écarté(s) consigné(s) dans la liste « À vérifier ».`);
    }
    warnings.push('La lecture ne fournit pas de score de confiance par élément : l’indice affiché est un contrôle de cohérence calculé par l’atelier. Tous les traits proposés doivent être relus avant application.');
    return { warnings, unmatchedOpenings, mappedOpenings, toVerify, uncertainCount, topology };
  }

  function centroidOfProposal(proposal) {
    const pts = [];
    if (proposal && Array.isArray(proposal.walls)) {
      proposal.walls.forEach(w => {
        if (Array.isArray(w.from) && w.from.length >= 2) pts.push({ x: w.from[0], z: w.from[1] });
        if (Array.isArray(w.to) && w.to.length >= 2) pts.push({ x: w.to[0], z: w.to[1] });
      });
    }
    if (!pts.length && proposal && Array.isArray(proposal.rooms)) {
      proposal.rooms.forEach(r => {
        if (r && r.bounds) {
          pts.push({
            x: (Number(r.bounds.xMin) + Number(r.bounds.xMax)) / 2,
            z: (Number(r.bounds.zMin) + Number(r.bounds.zMax)) / 2
          });
        }
      });
    }
    if (!pts.length) return { x: 0, z: 0 };
    const sum = pts.reduce((acc, p) => ({ x: acc.x + p.x, z: acc.z + p.z }), { x: 0, z: 0 });
    return { x: sum.x / pts.length, z: sum.z / pts.length };
  }

  function posMatch(a, b, tol = 0.25) {
    if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.z) || !Number.isFinite(b.x) || !Number.isFinite(b.z)) return false;
    return Math.hypot(a.x - b.x, a.z - b.z) <= tol;
  }
  const validPos = p => (p && Number.isFinite(p.x) && Number.isFinite(p.z) ? { x: p.x, z: p.z } : null);
  const GLOBAL_CODES = ['coverage-low', 'coverage-high', 'walls-isolated'];
  const GLOBAL_LABELS = { 'coverage-low': 'Pièces manquantes', 'coverage-high': 'Pièces qui se recouvrent', 'walls-isolated': 'Murs isolés' };

  /**
   * Machine à états pure pour la revue visuelle d'une proposition IA/vectorielle.
   * Chaque élément est vert (fiable / validé), orange (à vérifier) ou rouge (erreur bloquante).
   *
   * Une erreur rouge se lève de trois façons : une correction modifie la proposition et le contrôle
   * rejoué ne la trouve plus ; l'élément fautif est laissé hors de l'import ; ou l'architecte écrit
   * pourquoi il la garde (motif consigné). « Accepter » sans motif ne la lève pas.
   *
   * Les corrections sont une liste d'opérations rejouée sur la proposition de départ : en annuler
   * une ne défait pas les autres.
   */
  function createReviewSession(assessment, proposal) {
    const safeAssessment = assessment || {};
    const safeProposal = proposal || { walls: [], rooms: [], columns: [], furniture: [] };
    const topo = safeAssessment.topology;
    const live = Boolean(topo && Array.isArray(topo.issues) && (safeProposal.walls || []).length);
    const items = [];
    const ops = [];
    let working = Correction.workingCopy(safeProposal);
    let ratings = [];
    let check = null;

    function addItem(fields) {
      const item = Object.assign({
        severity: 'warning', label: '', reason: 'À vérifier.', position: null, uncertain: false,
        status: 'pending', correction: null, note: null, key: null, code: null, score: null, excludable: false
      }, fields);
      items.push(item);
      return item;
    }

    const toVerify = (Array.isArray(safeAssessment.toVerify) ? safeAssessment.toVerify : []).filter(Boolean);
    const merged = new Set(); // une pièce rejetée est signalée une fois, en rouge

    if (topo && Array.isArray(topo.errors)) {
      topo.errors.forEach((err, idx) => {
        const text = typeof err === 'string' ? err : (err && err.reason) || String(err);
        const issue = live ? topo.issues.find(i => i.message === text) : null;
        if (issue && GLOBAL_CODES.includes(issue.code)) return; // recalculé sur la proposition elle-même
        const twin = issue?.code === 'room-polygon' ? toVerify.find(v => !merged.has(v) && v.type === 'pièce' && issue.message.endsWith(v.reason) && v.label && issue.message.includes(v.label)) : null;
        if (twin) merged.add(twin);
        addItem({
          id: `topo-err-${idx}`,
          source: 'topology',
          type: issue?.code === 'room-polygon' ? 'pièce' : 'topologie',
          severity: 'error',
          code: issue ? issue.code : null,
          label: issue?.label || `Anomalie topologique #${idx + 1}`,
          reason: text,
          position: validPos(err && err.position) || validPos(twin && twin.position),
          excludable: issue?.code === 'room-polygon'
        });
      });
    }

    toVerify.forEach((entry, idx) => {
      if (merged.has(entry)) return;
      const position = validPos(entry.position);
      addItem({
        id: `verify-${idx}`,
        source: 'toVerify',
        type: entry.type || 'élément',
        severity: entry.blocking === true || entry.severity === 'error' ? 'error' : 'warning',
        code: Number.isFinite(entry.declaredArea) ? 'area' : null,
        label: entry.label || '',
        reason: entry.reason || 'À vérifier.',
        position,
        uncertain: Boolean(entry.uncertain),
        key: keyOf(entry, position),
        raw: entry
      });
    });

    /** Élément du tracé visé par un point de revue (les éléments écartés n'en ont pas). */
    function keyOf(entry, position) {
      if (Number.isFinite(entry.declaredArea)) return (working.rooms.find(r => r.name === entry.roomName) || {}).review?.key || null;
      if (!entry.uncertain) return null;
      if (entry.type === 'mur') return working.walls.find(w => w.uncertain === true && posMatch(position, Correction.wallMid(w), 0.35))?.review.key || null;
      if (entry.type === 'pièce') {
        const named = r => entry.label && r.name && entry.label.toUpperCase() === r.name.toUpperCase();
        return working.rooms.find(r => r.uncertain === true && (posMatch(position, Correction.roomMid(r), 0.5) || named(r)))?.review.key || null;
      }
      if (entry.type === 'ouverture') {
        for (const w of working.walls) for (const o of w.openings || []) {
          if (o.uncertain === true && posMatch(position, Correction.openingPoint(w, o), 0.7)) return o.review.key;
        }
      }
      return null;
    }

    const findItem = id => items.find(it => it.id === id) || null;

    /** Rejoue les corrections, puis tous les contrôles. */
    function refresh() {
      working = Correction.workingCopy(safeProposal);
      ops.forEach(op => {
        const item = findItem(op.itemId);
        op.result = Correction.applyFix(working, item, op.fixId, op.value);
        item.note = op.result.message;
      });

      check = live ? Correction.inspect(working) : null;
      if (check) {
        check.issues.filter(i => GLOBAL_CODES.includes(i.code)).forEach(issue => {
          const known = items.find(it => it.code === issue.code);
          if (known) known.reason = issue.message;
          else addItem({ id: `topo-${issue.code}`, source: 'topology', type: 'topologie', severity: 'error', code: issue.code, label: GLOBAL_LABELS[issue.code], reason: issue.message });
        });
      }
      const isolated = check ? check.isolatedWalls : [];

      // Espace fermé par des murs mais sans pièce : la couverture globale peut rester bonne et le cacher.
      const empty = check && !check.issues.some(i => i.code === 'coverage-low') ? Correction.missingContours(working) : [];
      const hole = findItem('space-empty') || (empty.length ? addItem({ id: 'space-empty', source: 'topology', type: 'pièce', code: 'space-empty' }) : null);
      if (hole) {
        hole.gone = !empty.length && !ops.some(op => op.itemId === hole.id) && hole.status === 'pending';
        if (empty.length) {
          const xs = empty[0].map(p => p[0]), zs = empty[0].map(p => p[1]);
          hole.reason = `${empty.length} espace(s) fermé(s) par des murs sans pièce.`;
          hole.position = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
        }
      }

      items.forEach(item => {
        const tried = ops.filter(op => op.itemId === item.id);
        if (GLOBAL_CODES.includes(item.code)) {
          const present = check.issues.some(i => i.code === item.code);
          if (item.code === 'walls-isolated') item.position = isolated.length ? Correction.wallMid(working.walls[isolated[0]]) : null;
          if (item.justified) return;
          item.status = present ? 'pending' : 'corrected';
          if (present && tried.length) item.note = `${item.note} ; l’anomalie demeure`;
          if (!present) item.correction = tried.length ? item.note : 'levée par une autre correction';
        } else if (item.code === 'area' && !item.justified) {
          const room = Correction.findKey(working, item.key);
          const ok = !room || Correction.areaMatches(room.target, item.raw.declaredArea);
          item.status = !room ? 'ignored' : ok ? 'corrected' : 'pending';
          item.correction = ok ? item.note : null;
          if (!ok && tried.length) item.note = `${item.note} ; la surface ne correspond toujours pas`;
        } else if (tried.length) {
          const ok = tried.every(op => op.result.ok);
          item.status = !ok ? 'pending' : tried.some(op => op.fixId === 'remove') ? 'ignored' : 'corrected';
          item.correction = ok ? item.note : null;
        }
      });

      ratings = Correction.score(working);
      ratings.forEach(r => {
        const item = items.find(it => it.key === r.key);
        if (item) {
          item.score = r.score;
          if (item.source === 'confidence') Object.assign(item, { position: r.position, reason: r.reasons.length ? `Indice ${r.score}/100 : ${r.reasons.join(' ; ')}.` : 'Indice 100/100.' });
        } else if (r.score < Correction.RELIABLE) {
          addItem({ id: `conf-${r.key}`, source: 'confidence', type: r.kind, label: r.label, key: r.key, position: r.position, score: r.score, reason: `Indice ${r.score}/100 : ${r.reasons.join(' ; ')}.` });
        }
      });
      // Un doute disparaît avec son élément, ou dès que l'indice redevient bon.
      items.filter(it => it.source === 'confidence').forEach(it => {
        it.gone = !ratings.some(r => r.key === it.key) && it.status === 'pending';
        it.cleared = it.status === 'pending' && it.score >= Correction.RELIABLE;
      });
    }
    refresh();

    const shown = () => items.filter(it => !it.gone && !it.cleared);
    const view = it => Object.assign({}, it, { fixes: it.status === 'pending' || (it.key && it.status !== 'ignored') ? Correction.fixesFor(it, working) : [] });

    /** Enregistre une correction géométrique. Renvoie { ok, message, item }. */
    function applyFix(id, fixId, value) {
      const item = findItem(id);
      if (!item) return { ok: false, message: 'point de revue introuvable' };
      item.justified = false;
      const op = { itemId: id, fixId, value };
      ops.push(op);
      refresh();
      const { ok, message } = op.result;
      if (!ok) { ops.splice(ops.indexOf(op), 1); item.status = 'pending'; refresh(); item.note = message; }
      return { ok, message, item: Object.assign({}, item) };
    }

    function resolveItem(id, action, correction) {
      if (!VALID_ACTIONS.has(action)) {
        throw new Error(`Action de revue invalide : ${action}`);
      }
      const item = findItem(id);
      if (!item) return null;
      const text = correction !== undefined && correction !== null ? String(correction).trim() : '';
      if (item.severity === 'error') {
        if (action === 'ignored' && item.excludable) {
          item.status = 'ignored';
          item.correction = 'pièce laissée hors de l’import';
        } else if (text.length < MIN_REASON) {
          return Object.assign({ needsReason: true }, item);
        } else {
          item.justified = true;
          item.status = action;
          item.correction = text;
        }
        return Object.assign({}, item);
      }
      if (action === 'ignored' && item.key) return applyFix(id, 'remove').item;
      if (action === 'corrected' && text && item.key && item.type === 'pièce') return applyFix(id, 'rename', text).item;
      item.status = action;
      item.correction = text || null;
      return Object.assign({}, item);
    }

    function resetItem(id) {
      const item = findItem(id);
      if (!item) return null;
      for (let i = ops.length - 1; i >= 0; i--) if (ops[i].itemId === id) ops.splice(i, 1);
      Object.assign(item, { status: 'pending', correction: null, note: null, justified: false });
      refresh();
      return Object.assign({}, item);
    }

    const getItems = () => shown().map(view);
    const pendingErrors = () => shown().filter(it => it.severity === 'error' && it.status === 'pending');
    const getBlockingPending = () => pendingErrors().map(it => Object.assign({}, it));

    function canApply() {
      const hasWalls = working.walls.length > 0;
      const hasRooms = working.rooms.length > 0;
      const allowWallsOnly = safeProposal.source === 'pdf-vector';
      if (proposal && (!hasWalls || (!hasRooms && !allowWallsOnly))) return false;
      return pendingErrors().length === 0;
    }

    function getFocusTarget(id) {
      const item = findItem(id);
      if (!item) return null;
      if (validPos(item.position)) return { x: item.position.x, z: item.position.z, scale: 95, exact: true };
      const center = centroidOfProposal(working);
      return { x: center.x, z: center.z, scale: 55, exact: false };
    }

    /** Point suivant à traiter après `id` : les erreurs d'abord, puis les indices les plus bas. */
    function nextPending(id) {
      const queue = shown().filter(it => it.status === 'pending')
        .sort((a, b) => (a.severity === 'error' ? 0 : 1) - (b.severity === 'error' ? 0 : 1) || (a.score ?? 60) - (b.score ?? 60));
      if (!queue.length) return null;
      return Object.assign({}, queue[(queue.findIndex(it => it.id === id) + 1) % queue.length]);
    }

    function itemColor(item) {
      if (item.status === 'accepted' || item.status === 'corrected') return 'green';
      if (item.status === 'ignored') return 'muted';
      return item.severity === 'error' ? 'red' : 'orange';
    }

    function elementColor(el) {
      const item = shown().find(it => it.key && it.key === el.review.key);
      if (item) return itemColor(item);
      return el.uncertain === true ? 'orange' : 'green';
    }

    function getOverlayItems() {
      const walls = working.walls.map((w, idx) => ({
        index: idx,
        from: w.from,
        to: w.to,
        thick: w.thick || 0.2,
        type: w.type || 'ext',
        color: elementColor(w),
        openings: (w.openings || []).map(o => ({ type: o.type, at: o.at, w: o.w, color: elementColor(o) }))
      }));
      const rooms = working.rooms.map((r, idx) => ({
        index: idx,
        id: r.id,
        name: r.name,
        bounds: r.bounds,
        poly: r.poly || null,
        color: elementColor(r)
      }));
      const markers = shown().map(it => ({
        id: it.id,
        type: it.type,
        label: it.label || it.type,
        reason: it.reason,
        severity: it.severity,
        status: it.status,
        position: it.position,
        color: itemColor(it)
      }));
      return {
        walls,
        rooms,
        markers,
        counts: {
          green: walls.filter(w => w.color === 'green').length + rooms.filter(r => r.color === 'green').length,
          orange: walls.filter(w => w.color === 'orange').length + rooms.filter(r => r.color === 'orange').length + markers.filter(m => m.color === 'orange').length,
          red: markers.filter(m => m.color === 'red').length
        }
      };
    }

    /** Proposition corrigée, sans indices de lecture, avec le journal des décisions. */
    function applyDecisions() {
      return Object.assign({}, Correction.strip(working), {
        reviewDecisions: shown().map(it => ({
          id: it.id,
          type: it.type,
          severity: it.severity,
          status: it.status,
          correction: it.correction,
          ...(it.justified ? { kept: true } : {})
        }))
      });
    }

    return {
      getItems,
      getBlockingPending,
      resolveItem,
      applyFix,
      resetItem,
      canApply,
      getFocusTarget,
      nextPending,
      getConfidence: () => ({ ratings: ratings.map(r => ({ kind: r.kind, key: r.key, label: r.label, position: r.position, score: r.score, level: r.level, reasons: r.reasons })), summary: Correction.summary(ratings) }),
      getTopology: () => check,
      getOverlayItems,
      applyDecisions
    };
  }

  function statusBadgeLabel(item) {
    if (item.justified) return 'Gardé, motif noté';
    if (item.status === 'accepted') return 'Validé';
    if (item.status === 'corrected') return 'Corrigé';
    if (item.status === 'ignored') return item.key || item.excludable ? 'Retiré' : 'Ignoré';
    return item.severity === 'error' ? 'Bloquant' : 'À vérifier';
  }

  function appendInteractiveActions(doc, li, item, session, opts) {
    li.setAttribute('data-review-item', item.id);
    const bar = doc.createElement('div');
    bar.className = 'ed-ai-item-actions';
    const changed = () => { if (typeof opts.onChange === 'function') opts.onChange(session, item.id); };
    const button = (label, action, run) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ed-ai-btn';
      btn.textContent = label;
      if (action) {
        btn.setAttribute('data-review-action', action);
        btn.setAttribute('data-review-id', item.id);
      }
      if (run) btn.addEventListener('click', run); else btn.disabled = true;
      bar.appendChild(btn);
      return btn;
    };
    /** Saisie dans la liste même : le plan reste visible pendant qu'on écrit. */
    const ask = (labelText, value, confirmText, submit) => {
      if (li.querySelector && li.querySelector('[data-review-form]')) return;
      const form = doc.createElement('div');
      form.className = 'ed-ai-form';
      form.setAttribute('data-review-form', item.id);
      const label = doc.createElement('label');
      const span = doc.createElement('span');
      span.textContent = labelText;
      const input = doc.createElement('input');
      input.type = 'text';
      input.value = value;
      input.maxLength = 200;
      label.appendChild(span);
      label.appendChild(input);
      const error = doc.createElement('span');
      error.className = 'ed-ai-err';
      error.setAttribute('role', 'alert');
      const ok = doc.createElement('button');
      ok.type = 'button';
      ok.className = 'ed-ai-btn';
      ok.setAttribute('data-review-confirm', item.id);
      ok.textContent = confirmText;
      const send = () => { const message = submit(input.value); if (message) error.textContent = message; else changed(); };
      ok.addEventListener('click', send);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
      [label, ok, error].forEach(node => form.appendChild(node));
      li.appendChild(form);
      input.focus();
    };

    const badge = doc.createElement('span');
    const colorClass = (item.status === 'accepted' || item.status === 'corrected')
      ? 'is-green'
      : item.status === 'ignored'
        ? 'is-muted'
        : item.severity === 'error' ? 'is-red' : 'is-orange';
    badge.className = `ed-ai-badge ${colorClass}`;
    badge.textContent = statusBadgeLabel(item);
    bar.appendChild(badge);

    if (item.position && typeof opts.onFocus === 'function') button('Voir sur le plan', null, () => opts.onFocus(item));

    if (item.status !== 'pending') {
      button('Revenir dessus', 'reset', () => { session.resetItem(item.id); changed(); });
    }
    const fixes = item.fixes || [];
    fixes.forEach(fix => {
      const btn = button(fix.label, 'corrected', () => {
        if (fix.input === undefined) { session.applyFix(item.id, fix.id); changed(); return; }
        ask('Nom de la pièce', fix.input, 'Renommer', value => {
          const res = session.applyFix(item.id, fix.id, value);
          return res.ok ? '' : `Correction impossible : ${res.message}.`;
        });
      });
      btn.setAttribute('data-review-fix', fix.id);
    });
    if (item.severity === 'error') {
      if (!fixes.length && item.status === 'pending') {
        button('Corriger', 'corrected', null).title = 'Aucune correction automatique : reprenez l’échelle ou la lecture, ou corrigez le tracé dans l’éditeur.';
      }
      if (item.excludable && item.status === 'pending') button('Importer sans cette pièce', 'ignored', () => { session.resolveItem(item.id, 'ignored'); changed(); });
      if (item.status === 'pending' || item.justified) button('Garder tel quel…', 'accepted', () => ask('Pourquoi garder cette anomalie ?', '', 'Confirmer',
        value => (session.resolveItem(item.id, 'accepted', value).needsReason ? `Écrivez un motif d’au moins ${MIN_REASON} caractères.` : '')));
    } else if (item.status !== 'ignored') {
      if (item.status !== 'corrected') button('Valider', 'accepted', () => { session.resolveItem(item.id, 'accepted'); changed(); }).className += item.status === 'accepted' ? ' is-active' : '';
      button(item.key ? 'Retirer du tracé' : 'Ignorer', 'ignored', () => { session.resolveItem(item.id, 'ignored'); changed(); });
    }

    const trace = item.correction || item.note;
    if (trace) {
      const note = doc.createElement('span');
      note.className = 'ed-ai-pos';
      note.textContent = item.justified ? `Motif : ${trace}` : item.correction ? `Correction : ${trace}` : `Essai : ${trace}`;
      bar.appendChild(note);
    }

    li.appendChild(bar);
  }

  function describeItem(doc, li, item) {
    const typeTag = doc.createElement('strong');
    typeTag.textContent = `[${item.type || 'élément'}] `;
    li.appendChild(typeTag);
    li.appendChild(doc.createTextNode(`${item.label && !item.reason.includes(item.label) ? `${item.label} — ` : ''}${item.reason || 'À vérifier.'} `));
    if (item.position) {
      const pos = doc.createElement('span');
      pos.className = 'ed-ai-pos';
      pos.textContent = `(${formatPosition(item.position)})`;
      li.appendChild(pos);
    }
  }

  /** Revue interactive : état général, doutes un par un, erreurs, puis points à vérifier. */
  function renderSession(doc, container, session, opts) {
    const add = (tag, text, className) => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      node.textContent = text;
      container.appendChild(node);
      return node;
    };
    const items = session.getItems();
    const blocking = session.getBlockingPending().length;
    add('p', blocking
      ? `${blocking} anomalie(s) bloquante(s) en rouge : corrigez-les, ou écrivez pourquoi vous les gardez.`
      : 'Aucune anomalie bloquante en attente. Sur le plan : vert = fiable ou validé, orange = à vérifier, rouge = bloquant.', blocking ? 'ed-ai-err' : 'ed-ai-ok');

    const { summary } = session.getConfidence();
    add('p', `Indice de cohérence : ${summary.reliable} élément(s) fiable(s), ${summary.check} à vérifier, ${summary.doubtful} douteux, sur ${summary.total}.`, 'ed-ai-confidence');

    const left = items.filter(it => it.status === 'pending').length;
    if (left && typeof opts.onNext === 'function') {
      const next = add('button', `Voir le doute suivant (${left})`, 'ed-ai-btn ed-ai-next');
      next.type = 'button';
      next.addEventListener('click', () => opts.onNext(session));
    }

    const list = (title, group) => {
      add('h4', title);
      const ul = doc.createElement('ul');
      ul.className = 'ed-ai-verify-list';
      group.forEach(item => {
        const li = doc.createElement('li');
        if (item.severity === 'error' && item.status === 'pending') li.className = 'is-blocking';
        describeItem(doc, li, item);
        appendInteractiveActions(doc, li, item, session, opts);
        ul.appendChild(li);
      });
      container.appendChild(ul);
    };
    const errors = items.filter(it => it.severity === 'error');
    const others = items.filter(it => it.severity !== 'error').sort((a, b) => (a.score ?? 60) - (b.score ?? 60));
    if (errors.length) list(blocking ? `Anomalies bloquantes (${blocking})` : 'Anomalies traitées', errors);
    if (others.length) list(`À vérifier (${others.length})`, others);
    else add('p', 'Aucun autre élément à vérifier.');
  }

  function renderReview(container, assessment, opts) {
    if (!container || typeof container.ownerDocument === 'undefined') return;
    const doc = container.ownerDocument;
    while (container.firstChild) container.removeChild(container.firstChild);
    const session = opts && opts.session ? opts.session : null;

    const modeP = doc.createElement('p');
    modeP.textContent = (opts && opts.mode === 'replace')
      ? 'Mode : remplacer le tracé existant.'
      : 'Mode : ajouter au tracé existant.';
    container.appendChild(modeP);

    if (session) renderSession(doc, container, session, opts);

    const topo = assessment && assessment.topology;
    if (topo && !session) {
      const topoTitle = doc.createElement('h4');
      topoTitle.textContent = `Validation topologique — score ${topo.score}/100 (${topo.valid ? 'conforme' : 'anomalies détectées'})`;
      container.appendChild(topoTitle);
      const topoWarnings = topo.warnings || [];
      if ((topo.errors || []).length || topoWarnings.length) {
        const ul = doc.createElement('ul');
        (topo.errors || []).forEach(text => {
          const li = doc.createElement('li');
          li.className = 'ed-ai-err';
          li.textContent = text;
          ul.appendChild(li);
        });
        topoWarnings.forEach(text => {
          const li = doc.createElement('li');
          li.textContent = text;
          ul.appendChild(li);
        });
        container.appendChild(ul);
      }
    }

    const toVerify = (assessment && assessment.toVerify) || [];
    if (!session) {
      const verifyTitle = doc.createElement('h4');
      verifyTitle.textContent = `À vérifier (${toVerify.length})`;
      container.appendChild(verifyTitle);
      if (toVerify.length) {
        const ul = doc.createElement('ul');
        ul.className = 'ed-ai-verify-list';
        toVerify.forEach(item => {
          const li = doc.createElement('li');
          describeItem(doc, li, { type: item.type, label: item.label, reason: item.reason || 'À vérifier.', position: item.position });
          ul.appendChild(li);
        });
        container.appendChild(ul);
      } else {
        const okP = doc.createElement('p');
        okP.textContent = 'Aucun élément écarté lors de la conversion.';
        container.appendChild(okP);
      }
    }

    // En revue interactive, les comptes de départ seraient faux dès la première correction.
    const warnings = ((assessment && assessment.warnings) || []).concat(session && topo ? topo.warnings || [] : [])
      .filter(text => !session || !/^Validation topologique|dans « À vérifier »|dans la liste « À vérifier »/.test(text));
    if (warnings.length) {
      const warnTitle = doc.createElement('h4');
      warnTitle.textContent = 'Points d’attention';
      container.appendChild(warnTitle);
      const ul = doc.createElement('ul');
      warnings.forEach(text => {
        const li = doc.createElement('li');
        li.textContent = text;
        ul.appendChild(li);
      });
      container.appendChild(ul);
    }
  }

  return {
    assessProposal,
    createReviewSession,
    formatPosition,
    formatToVerifyItem,
    renderReview
  };
});
