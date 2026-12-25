/**
 * IFC IMPORT — Lecture directe d'un fichier BIM STEP IFC (IFC2X3 / IFC4)
 * vers la structure ArchiCam Studio (`walls`, `rooms`, `columns`, `stairwells`, `levels`, `config`).
 *
 * 100 % local (navigateur + Node.js), zéro dépendance externe :
 *  - parse les entités STEP ISO-10303-21 (IFC2X3 et IFC4), unités (`IFCSIUNIT`) et encodages `\X2\…\X0\` / `\X\..` ;
 *  - résout les chaînes `IFCLOCALPLACEMENT` et représentations (`SweptSolid`, `Axis`/`Curve2D`, `Tessellation`, `MappedRepresentation`, découpes booléennes) ;
 *  - extrait les niveaux (`IFCBUILDINGSTOREY`), murs (`IFCWALL` / `IFCWALLSTANDARDCASE`), ouvertures (`IFCOPENINGELEMENT` + `IFCDOOR` / `IFCWINDOW`),
 *    pièces (`IFCSPACE` ou repli dalles), poteaux (`IFCCOLUMN`), escaliers et trémies (`IFCSTAIR`, réservations de dalles) ;
 *  - normalise le repère IFC (X Est, Y Nord, Z haut) vers ArchiCam (X Est, Z Sud = -Y) en décalant à l'origine `(0, 0)`.
 */
const IfcImport = (() => {
  'use strict';

  const MAX_BYTES = 24 * 1024 * 1024;
  const NON_HABITABLE_RE = /(porche|terrasse|v[ée]randa|balcon|garage|abri|auvent|cour|jardin|carport|loggia|d[ée]gagement|circulation|couloir|hall|wc|toilette|salle\s*d['’]?eau|sdb)/i;
  const STRUCTURAL_STOREY_RE = /(fondation|foundation|infra|sous-?sol\s*fond|linteau|coffrage|chainage|cha[îi]nage|arase|poutre)/i;
  const UNIT_PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 100, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 0.001, MICRO: 1e-6 };

  const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
  const r3 = v => Math.round((Number(v) || 0) * 1000) / 1000;

  /** Décode les chaînes STEP (\X2\...\X0\, \X4\...\X0\, \X\XX, \S\c, ''). */
  function decodeStepText(raw) {
    if (raw == null) return '';
    let s = String(raw).replace(/''/g, "'");
    s = s.replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex) => {
      let out = '';
      for (let i = 0; i + 3 < hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
      return out;
    });
    s = s.replace(/\\X4\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex) => {
      let out = '';
      for (let i = 0; i + 7 < hex.length; i += 8) out += String.fromCodePoint(parseInt(hex.slice(i, i + 8), 16));
      return out;
    });
    s = s.replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    s = s.replace(/\\S\\(.)/g, (_, ch) => String.fromCharCode(ch.charCodeAt(0) + 128));
    return s.trim();
  }

  /** Parse récursivement les arguments d'une entité STEP. */
  function parseArgList(str, state) {
    const out = [];
    const n = str.length;
    while (state.i < n) {
      while (state.i < n && (str[state.i] === ' ' || str[state.i] === '\t' || str[state.i] === '\r' || str[state.i] === '\n')) state.i++;
      if (state.i >= n) break;
      const ch = str[state.i];
      if (ch === ')') { state.i++; return out; }
      if (ch === ',') { state.i++; continue; }
      if (ch === '(') {
        state.i++;
        out.push(parseArgList(str, state));
      } else if (ch === "'") {
        state.i++;
        let text = '';
        while (state.i < n) {
          const c = str[state.i++];
          if (c === "'") {
            if (str[state.i] === "'") { text += "'"; state.i++; }
            else break;
          } else text += c;
        }
        out.push(decodeStepText(text));
      } else {
        const start = state.i;
        while (state.i < n && !',()'.includes(str[state.i])) state.i++;
        const tok = str.slice(start, state.i).trim();
        if (state.i < n && str[state.i] === '(' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(tok)) {
          state.i++;
          out.push({ tag: tok.toUpperCase(), args: parseArgList(str, state) });
        } else if (tok === '$' || tok === '*') {
          out.push(null);
        } else if (tok.startsWith('#')) {
          out.push({ ref: parseInt(tok.slice(1), 10) });
        } else if (tok.startsWith('.') && tok.endsWith('.')) {
          out.push({ enum: tok.slice(1, -1).toUpperCase() });
        } else {
          const num = Number(tok);
          out.push(tok !== '' && Number.isFinite(num) ? num : tok);
        }
      }
    }
    return out;
  }

  /** Indexe toutes les entités STEP (#id = TYPE(...);) sans parser les arguments à l'avance. */
  function parseStepEntities(content) {
    if (typeof content !== 'string') throw new Error('Contenu IFC invalide.');
    if (content.length > MAX_BYTES) throw new Error('Fichier IFC trop volumineux (limite 24 Mo).');
    if (!content.includes('ISO-10303-21;') || !content.includes('DATA;')) {
      throw new Error('Fichier IFC STEP invalide (en-tête ISO-10303-21 manquant).');
    }
    const schemaMatch = /FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i.exec(content);
    const schema = schemaMatch ? schemaMatch[1].toUpperCase() : 'IFC2X3';
    const dataIdx = content.indexOf('DATA;');
    const endIdx = content.indexOf('ENDSEC;', dataIdx);
    const body = endIdx > dataIdx ? content.slice(dataIdx + 5, endIdx) : content.slice(dataIdx + 5);

    const entities = new Map();
    const byType = new Map();
    const len = body.length;
    let inStr = false;
    let recStart = 0;

    for (let i = 0; i < len; i++) {
      const ch = body[i];
      if (ch === "'") {
        if (inStr && body[i + 1] === "'") { i++; continue; }
        inStr = !inStr;
      } else if (ch === ';' && !inStr) {
        const rec = body.slice(recStart, i).trim();
        recStart = i + 1;
        if (!rec || rec[0] !== '#') continue;
        const eq = rec.indexOf('=');
        const open = rec.indexOf('(', eq + 1);
        const close = rec.lastIndexOf(')');
        if (eq < 1 || open < eq || close <= open) continue;
        const id = parseInt(rec.slice(1, eq).trim(), 10);
        const type = rec.slice(eq + 1, open).trim().toUpperCase();
        const raw = rec.slice(open + 1, close);
        if (!Number.isFinite(id) || !type) continue;
        const entry = { id, type, raw, args: null };
        entities.set(id, entry);
        let list = byType.get(type);
        if (!list) { list = []; byType.set(type, list); }
        list.push(entry);
      }
    }

    const argsOf = ent => {
      if (!ent) return [];
      if (ent.args === null) ent.args = parseArgList(ent.raw, { i: 0 });
      return ent.args;
    };
    const get = ref => {
      if (!ref) return null;
      const id = typeof ref === 'object' ? ref.ref : ref;
      return Number.isFinite(id) ? entities.get(id) || null : null;
    };

    return { schema, entities, byType, argsOf, get };
  }

  /** Détecte le facteur d'échelle vers le mètre depuis IFCUNITASSIGNMENT. */
  function detectLengthScale(doc) {
    const assigns = doc.byType.get('IFCUNITASSIGNMENT') || [];
    for (const ua of assigns) {
      const list = doc.argsOf(ua)[0];
      if (!Array.isArray(list)) continue;
      for (const ref of list) {
        const u = doc.get(ref);
        if (!u) continue;
        const a = doc.argsOf(u);
        if (u.type === 'IFCSIUNIT' && a[1]?.enum === 'LENGTHUNIT' && a[3]?.enum === 'METRE') {
          const factor = a[2]?.enum ? (UNIT_PREFIX[a[2].enum] || 1) : 1;
          return { scale: factor, unit: factor === 0.001 ? 'mm' : factor === 0.01 ? 'cm' : 'm' };
        }
        if (u.type === 'IFCCONVERSIONBASEDUNIT' && a[1]?.enum === 'LENGTHUNIT') {
          const name = String(a[2] || '').toUpperCase();
          if (name.includes('FOOT') || name.includes('FEET')) return { scale: 0.3048, unit: 'ft' };
          if (name.includes('INCH')) return { scale: 0.0254, unit: 'in' };
        }
      }
    }
    return { scale: 1, unit: 'm' };
  }

  // Algèbre 3D légère pour résoudre les chaînes IFCLOCALPLACEMENT
  const norm3 = ([x, y, z]) => {
    const m = Math.hypot(x, y, z) || 1;
    return [x / m, y / m, z / m];
  };
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const IDENTITY = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

  function applyPt(T, p) {
    const x = p[0] || 0, y = p[1] || 0, z = p[2] || 0;
    return [
      T.o[0] + x * T.x[0] + y * T.y[0] + z * T.z[0],
      T.o[1] + x * T.x[1] + y * T.y[1] + z * T.z[1],
      T.o[2] + x * T.x[2] + y * T.y[2] + z * T.z[2]
    ];
  }
  function applyVec(T, v) {
    const x = v[0] || 0, y = v[1] || 0, z = v[2] || 0;
    return [
      x * T.x[0] + y * T.y[0] + z * T.z[0],
      x * T.x[1] + y * T.y[1] + z * T.z[1],
      x * T.x[2] + y * T.y[2] + z * T.z[2]
    ];
  }
  function composeT(parent, local) {
    return {
      o: applyPt(parent, local.o),
      x: norm3(applyVec(parent, local.x)),
      y: norm3(applyVec(parent, local.y)),
      z: norm3(applyVec(parent, local.z))
    };
  }

  function buildResolver(doc, scale) {
    const placeCache = new Map();

    const readCoords = (ref, raw = false) => {
      const ent = doc.get(ref);
      if (!ent || !Array.isArray(doc.argsOf(ent)[0])) return [0, 0, 0];
      const arr = doc.argsOf(ent)[0];
      const k = raw ? 1 : scale;
      return [(Number(arr[0]) || 0) * k, (Number(arr[1]) || 0) * k, (Number(arr[2]) || 0) * k];
    };

    const readDir = ref => {
      const ent = doc.get(ref);
      if (!ent || !Array.isArray(doc.argsOf(ent)[0])) return null;
      const arr = doc.argsOf(ent)[0];
      return norm3([Number(arr[0]) || 0, Number(arr[1]) || 0, Number(arr[2]) || 0]);
    };

    const readAxis2 = ref => {
      const ent = doc.get(ref);
      if (!ent) return IDENTITY;
      const a = doc.argsOf(ent);
      const o = readCoords(a[0]);
      if (ent.type === 'IFCAXIS2PLACEMENT2D') {
        const refX = readDir(a[1]) || [1, 0, 0];
        const x = norm3([refX[0], refX[1], 0]);
        const z = [0, 0, 1];
        const y = norm3(cross3(z, x));
        return { o, x, y, z };
      }
      const z = readDir(a[1]) || [0, 0, 1];
      let refX = readDir(a[2]);
      if (!refX) refX = Math.abs(z[2]) < 0.99 ? [0, 0, 1] : [1, 0, 0];
      const proj = dot3(refX, z);
      const x = norm3([refX[0] - proj * z[0], refX[1] - proj * z[1], refX[2] - proj * z[2]]);
      const y = norm3(cross3(z, x));
      return { o, x, y, z };
    };

    const readTransformOp = ref => {
      const ent = doc.get(ref);
      if (!ent) return IDENTITY;
      const a = doc.argsOf(ent);
      // IFCCARTESIANTRANSFORMATIONOPERATOR3D: (Axis1, Axis2, LocalOrigin, Scale, Axis3)
      const o = readCoords(a[2]);
      const x = readDir(a[0]) || [1, 0, 0];
      const z = (a[4] ? readDir(a[4]) : null) || [0, 0, 1];
      const y = (a[1] ? readDir(a[1]) : null) || norm3(cross3(z, x));
      return { o, x, y, z };
    };

    const resolvePlacement = ref => {
      const id = typeof ref === 'object' ? ref?.ref : ref;
      if (!Number.isFinite(id)) return IDENTITY;
      if (placeCache.has(id)) return placeCache.get(id);
      const ent = doc.get(id);
      if (!ent || ent.type !== 'IFCLOCALPLACEMENT') return IDENTITY;
      const a = doc.argsOf(ent);
      const local = readAxis2(a[1]);
      const parent = a[0] ? resolvePlacement(a[0]) : IDENTITY;
      const res = composeT(parent, local);
      placeCache.set(id, res);
      return res;
    };

    return { readCoords, readAxis2, readTransformOp, resolvePlacement };
  }

  /** Extrait des points 2D/3D mondiaux depuis un item de représentation géométrique. */
  function collectRepItems(doc, res, productEnt) {
    const shapeEnt = doc.get(doc.argsOf(productEnt)[6]);
    if (!shapeEnt) return [];
    const reps = doc.argsOf(shapeEnt)[2];
    if (!Array.isArray(reps)) return [];
    const out = [];
    for (const repRef of reps) {
      const rep = doc.get(repRef);
      if (!rep) continue;
      const ra = doc.argsOf(rep);
      const repId = String(ra[1] || '').toUpperCase();
      const repType = String(ra[2] || '').toUpperCase();
      const items = Array.isArray(ra[3]) ? ra[3] : [];
      for (const itemRef of items) out.push({ repId, repType, itemRef });
    }
    return out;
  }

  function extractItemGeometry(doc, res, itemRef, baseTransform, depth = 0) {
    if (depth > 8) return [];
    const ent = doc.get(itemRef);
    if (!ent) return [];
    const a = doc.argsOf(ent);

    if (ent.type === 'IFCMAPPEDITEM') {
      const mapEnt = doc.get(a[0]);
      if (!mapEnt) return [];
      const ma = doc.argsOf(mapEnt);
      const mapOrigin = res.readAxis2(ma[0]);
      const opT = res.readTransformOp(a[1]);
      const srcRep = doc.get(ma[1]);
      if (!srcRep) return [];
      const repItems = doc.argsOf(srcRep)[3];
      if (!Array.isArray(repItems)) return [];
      const combined = composeT(baseTransform, composeT(opT, mapOrigin));
      return repItems.flatMap(sub => extractItemGeometry(doc, res, sub, combined, depth + 1));
    }

    if (ent.type === 'IFCBOOLEANCLIPPINGRESULT' || ent.type === 'IFCBOOLEANRESULT') {
      return extractItemGeometry(doc, res, a[1], baseTransform, depth + 1);
    }

    if (ent.type === 'IFCEXTRUDEDAREASOLID') {
      const prof = doc.get(a[0]);
      const solidPos = res.readAxis2(a[1]);
      const T = composeT(baseTransform, solidPos);
      const depthM = (Number(a[3]) || 0) * doc._scale;
      if (!prof) return [];
      const pa = doc.argsOf(prof);
      if (prof.type === 'IFCRECTANGLEPROFILEDEF') {
        const p2 = res.readAxis2(pa[2]);
        const PT = composeT(T, p2);
        const xDim = (Number(pa[3]) || 0) * doc._scale;
        const yDim = (Number(pa[4]) || 0) * doc._scale;
        const corners = [
          [-xDim / 2, -yDim / 2, 0], [xDim / 2, -yDim / 2, 0],
          [xDim / 2, yDim / 2, 0], [-xDim / 2, yDim / 2, 0]
        ].map(pt => applyPt(PT, pt));
        return [{ kind: 'rectSolid', T: PT, xDim, yDim, depth: depthM, pts: corners }];
      }
      if (prof.type === 'IFCARBITRARYCLOSEDPROFILEDEF' || prof.type === 'IFCARBITRARYPROFILEDEFWITHVOIDS') {
        const polyPts = readCurvePts(doc, res, pa[2], T);
        return polyPts.length >= 3 ? [{ kind: 'polySolid', T, depth: depthM, pts: polyPts }] : [];
      }
      return [];
    }

    if (ent.type === 'IFCPOLYLINE' || ent.type === 'IFCINDEXEDPOLYCURVE' || ent.type === 'IFCTRIMMEDCURVE') {
      const pts = readCurvePts(doc, res, itemRef, baseTransform);
      return pts.length >= 2 ? [{ kind: 'curve', pts }] : [];
    }

    if (ent.type === 'IFCPOLYGONALFACESET' || ent.type === 'IFCTRIANGULATEDFACESET') {
      const listEnt = doc.get(a[0]);
      const pts = readPointList(doc, listEnt, baseTransform);
      return pts.length >= 3 ? [{ kind: 'mesh', pts }] : [];
    }

    if (ent.type === 'IFCFACETEDBREP' || ent.type === 'IFCSHELLBASEDSURFACEMODEL') {
      const pts = readBrepPts(doc, res, ent, baseTransform);
      return pts.length >= 3 ? [{ kind: 'mesh', pts }] : [];
    }

    return [];
  }

  function readPointList(doc, listEnt, T) {
    if (!listEnt) return [];
    const rawList = doc.argsOf(listEnt)[0];
    if (!Array.isArray(rawList)) return [];
    const k = doc._scale;
    return rawList.map(c => applyPt(T, [(Number(c[0]) || 0) * k, (Number(c[1]) || 0) * k, (Number(c[2]) || 0) * k]));
  }

  function readCurvePts(doc, res, curveRef, T) {
    const ent = doc.get(curveRef);
    if (!ent) return [];
    const a = doc.argsOf(ent);
    if (ent.type === 'IFCPOLYLINE' && Array.isArray(a[0])) {
      return a[0].map(p => applyPt(T, res.readCoords(p)));
    }
    if (ent.type === 'IFCINDEXEDPOLYCURVE') {
      const allPts = readPointList(doc, doc.get(a[0]), T);
      const segs = Array.isArray(a[1]) ? a[1] : null;
      if (!segs || !segs.length) return allPts;
      const ordered = [];
      for (const seg of segs) {
        const idxArr = Array.isArray(seg?.args?.[0]) ? seg.args[0] : (Array.isArray(seg?.args) ? seg.args : []);
        for (const idx of idxArr) {
          const p = allPts[(Number(idx) || 1) - 1];
          if (p) ordered.push(p);
        }
      }
      return ordered.length >= 2 ? ordered : allPts;
    }
    if (ent.type === 'IFCTRIMMEDCURVE') {
      const basis = doc.get(a[0]);
      if (basis && basis.type === 'IFCLINE') {
        const la = doc.argsOf(basis);
        const p0 = res.readCoords(la[0]);
        const vEnt = doc.get(la[1]);
        const dir = vEnt ? res.readCoords(doc.argsOf(vEnt)[0], true) : [1, 0, 0];
        const len = vEnt ? (Number(doc.argsOf(vEnt)[1]) || 1) : 1;
        const t1 = Array.isArray(a[1]) && typeof a[1][0] === 'number' ? a[1][0] : 0;
        const t2 = Array.isArray(a[2]) && typeof a[2][0] === 'number' ? a[2][0] : 1;
        return [
          applyPt(T, [p0[0] + dir[0] * len * t1, p0[1] + dir[1] * len * t1, p0[2]]),
          applyPt(T, [p0[0] + dir[0] * len * t2, p0[1] + dir[1] * len * t2, p0[2]])
        ];
      }
    }
    return [];
  }

  function readBrepPts(doc, res, brepEnt, T) {
    const pts = [];
    const seen = new Set();
    const walkFaces = shellRef => {
      const shell = doc.get(shellRef);
      if (!shell) return;
      const faces = doc.argsOf(shell)[0];
      if (!Array.isArray(faces)) return;
      for (const fRef of faces) {
        if (pts.length > 600) break;
        const f = doc.get(fRef);
        const bounds = f ? doc.argsOf(f)[0] : null;
        if (!Array.isArray(bounds)) continue;
        for (const bRef of bounds) {
          const b = doc.get(bRef);
          const loop = b ? doc.get(doc.argsOf(b)[0]) : null;
          const poly = loop ? doc.argsOf(loop)[0] : null;
          if (!Array.isArray(poly)) continue;
          for (const ptRef of poly) {
            const id = ptRef?.ref;
            if (id && seen.has(id)) continue;
            if (id) seen.add(id);
            pts.push(applyPt(T, res.readCoords(ptRef)));
          }
        }
      }
    };
    const arg0 = doc.argsOf(brepEnt)[0];
    if (Array.isArray(arg0)) arg0.forEach(walkFaces);
    else walkFaces(arg0);
    return pts;
  }

  /** Résume l'axe d'un ensemble de points 2D en [from, to, thick]. */
  function fitAxisFromPts(pts3, fallbackT) {
    if (!pts3 || pts3.length < 2) return null;
    const pts = pts3.map(p => [p[0], -p[1]]); // Repère plan ArchiCam : X = X, Z = -Y
    let mx = 0, mz = 0;
    pts.forEach(p => { mx += p[0]; mz += p[1]; });
    mx /= pts.length; mz /= pts.length;

    let sxx = 0, szz = 0, sxz = 0;
    pts.forEach(([x, z]) => {
      const dx = x - mx, dz = z - mz;
      sxx += dx * dx; szz += dz * dz; sxz += dx * dz;
    });
    let angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    if (!Number.isFinite(angle) && fallbackT) {
      angle = Math.atan2(-fallbackT.x[1], fallbackT.x[0]);
    }
    const ux = Math.cos(angle), uz = Math.sin(angle);
    const nx = -uz, nz = ux;
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    pts.forEach(([x, z]) => {
      const u = (x - mx) * ux + (z - mz) * uz;
      const v = (x - mx) * nx + (z - mz) * nz;
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    });
    const spanU = uMax - uMin, spanV = vMax - vMin;
    if (spanU >= spanV) {
      return {
        from: [mx + ux * uMin, mz + uz * uMin],
        to: [mx + ux * uMax, mz + uz * uMax],
        thick: spanV
      };
    }
    return {
      from: [mx + nx * vMin, mz + nz * vMin],
      to: [mx + nx * vMax, mz + nz * vMax],
      thick: spanU
    };
  }

  function pointToSeg(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return { len: 0, dist: Math.hypot(px - ax, pz - az), t: 0, at: 0 };
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (len * len)));
    return { len, t, at: t * len, dist: Math.hypot(px - (ax + t * dx), pz - (az + t * dz)) };
  }

  function polygonArea2D(poly) {
    let s = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) / 2;
  }

  /** Parse un fichier STEP IFC (IFC2X3 / IFC4) et retourne un projet ArchiCam Studio. */
  function parseIFC(content, options = {}) {
    const doc = parseStepEntities(content);
    const { scale, unit } = detectLengthScale(doc);
    doc._scale = scale;
    const res = buildResolver(doc, scale);
    const warnings = [];

    const projEnt = (doc.byType.get('IFCPROJECT') || [])[0];
    const projectName = projEnt ? (doc.argsOf(projEnt)[2] || '') : '';

    // 1. Niveaux (IFCBUILDINGSTOREY) & rattachement des produits
    const storeyMap = new Map();
    for (const st of doc.byType.get('IFCBUILDINGSTOREY') || []) {
      const a = doc.argsOf(st);
      const elev = (Number(a[9]) || 0) * scale;
      storeyMap.set(st.id, { id: st.id, name: String(a[2] || `Niveau`), elev, elems: new Set() });
    }
    for (const rel of doc.byType.get('IFCRELCONTAINEDINSPATIALSTRUCTURE') || []) {
      const a = doc.argsOf(rel);
      const st = storeyMap.get(a[5]?.ref);
      if (st && Array.isArray(a[4])) a[4].forEach(r => r?.ref && st.elems.add(r.ref));
    }
    for (const rel of doc.byType.get('IFCRELAGGREGATES') || []) {
      const a = doc.argsOf(rel);
      const st = storeyMap.get(a[4]?.ref);
      if (st && Array.isArray(a[5])) a[5].forEach(r => r?.ref && st.elems.add(r.ref));
    }

    const elemStorey = new Map();
    for (const st of storeyMap.values()) {
      for (const elId of st.elems) elemStorey.set(elId, st);
    }

    const wallEnts = [...(doc.byType.get('IFCWALLSTANDARDCASE') || []), ...(doc.byType.get('IFCWALL') || [])];
    const spaceEnts = doc.byType.get('IFCSPACE') || [];
    const slabEnts = doc.byType.get('IFCSLAB') || [];
    const colEnts = doc.byType.get('IFCCOLUMN') || [];
    const stairEnts = [...(doc.byType.get('IFCSTAIR') || []), ...(doc.byType.get('IFCSTAIRFLIGHT') || [])];

    // Compter les murs / pièces par étage pour séparer les étages habitables des sous-niveaux structuraux
    const storeyHasArch = new Set();
    [...wallEnts, ...spaceEnts].forEach(ent => {
      const st = elemStorey.get(ent.id);
      if (st) storeyHasArch.add(st.id);
    });
    const allStoreys = [...storeyMap.values()].sort((a, b) => a.elev - b.elev);
    let mainStoreys = allStoreys.filter(st => {
      if (st.elev < -0.5) return false;
      if (STRUCTURAL_STOREY_RE.test(st.name) && !storeyHasArch.has(st.id)) return false;
      return storeyHasArch.has(st.id) || st.elems.size > 0;
    });
    if (!mainStoreys.length) mainStoreys = allStoreys.length ? allStoreys : [{ id: -1, name: 'RDC', elev: 0, elems: new Set() }];

    const storeyLevelIndex = new Map();
    mainStoreys.forEach((st, idx) => storeyLevelIndex.set(st.id, idx));

    const resolveLevel = ent => {
      const st = elemStorey.get(ent.id);
      if (!st) return 0;
      if (storeyLevelIndex.has(st.id)) return storeyLevelIndex.get(st.id);
      if (st.elev < -0.5) return -1; // sous-niveau fondation ignoré si étage principal présent
      // Sous-niveau structural (linteau, coffrage, toiture) rattaché à l'étage principal inférieur le plus proche
      let bestIdx = 0;
      for (let i = 0; i < mainStoreys.length; i++) {
        if (mainStoreys[i].elev <= st.elev + 0.05) bestIdx = i;
      }
      return bestIdx;
    };

    // Hauteurs d'étage calculées depuis les élévations
    const floorDiffs = [];
    for (let i = 1; i < mainStoreys.length; i++) {
      const d = mainStoreys[i].elev - mainStoreys[i - 1].elev;
      if (d >= 2.1 && d <= 8.0) floorDiffs.push(r2(d));
    }
    const defaultFloorH = floorDiffs[0] || 3.0;
    const defaultWallH = r2(Math.max(2.2, defaultFloorH - 0.2));
    const levelHeights = {};
    floorDiffs.forEach((fh, idx) => {
      if (Math.abs(fh - defaultFloorH) >= 0.05) levelHeights[idx] = r2(Math.max(2.2, fh - 0.2));
    });

    // 2. Murs & mapping wallId -> { wall, T }
    const wallById = new Map();
    const walls = [];
    let skippedFoundation = 0;

    for (const wEnt of wallEnts) {
      const lvl = resolveLevel(wEnt);
      if (lvl < 0) { skippedFoundation++; continue; }
      const wa = doc.argsOf(wEnt);
      const wName = String(wa[2] || '');
      const W_T = res.resolvePlacement(wa[5]);
      const repItems = collectRepItems(doc, res, wEnt);

      let axisSeg = null;
      let bodyThick = 0;
      const bodyPts = [];

      for (const ri of repItems) {
        const geoms = extractItemGeometry(doc, res, ri.itemRef, W_T);
        for (const g of geoms) {
          if (ri.repId === 'AXIS' && g.pts && g.pts.length >= 2) {
            const p0 = g.pts[0], p1 = g.pts[g.pts.length - 1];
            axisSeg = { from: [p0[0], -p0[1]], to: [p1[0], -p1[1]] };
          } else if (g.kind === 'rectSolid') {
            const dx = g.xDim, dy = g.yDim;
            const longIsX = dx >= dy;
            const L = longIsX ? dx : dy;
            const thick = Math.min(dx, dy);
            bodyThick = Math.max(bodyThick, thick);
            if (!axisSeg && L > 0.05) {
              // Retirer le prolongement d'une demi-épaisseur si le mur est notablement plus long qu'épais
              const trim = L > thick * 2.1 ? thick / 2 : 0;
              const halfL = Math.max(0.05, L / 2 - trim);
              const pA = applyPt(g.T, longIsX ? [-halfL, 0, 0] : [0, -halfL, 0]);
              const pB = applyPt(g.T, longIsX ? [halfL, 0, 0] : [0, halfL, 0]);
              axisSeg = { from: [pA[0], -pA[1]], to: [pB[0], -pB[1]] };
            }
          } else if (g.pts) {
            bodyPts.push(...g.pts);
          }
        }
      }

      if (!axisSeg && bodyPts.length >= 2) {
        const fit = fitAxisFromPts(bodyPts, W_T);
        if (fit) {
          axisSeg = { from: fit.from, to: fit.to };
          if (!bodyThick) bodyThick = fit.thick;
        }
      } else if (axisSeg && !bodyThick && bodyPts.length >= 2) {
        const dx = axisSeg.to[0] - axisSeg.from[0], dz = axisSeg.to[1] - axisSeg.from[1];
        const L = Math.hypot(dx, dz) || 1;
        const nx = -dz / L, nz = dx / L;
        let mn = Infinity, mx = -Infinity;
        for (const p of bodyPts) {
          const v = (p[0] - axisSeg.from[0]) * nx + (-p[1] - axisSeg.from[1]) * nz;
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
        if (mx > mn && mx - mn < 0.7) bodyThick = mx - mn;
      }

      if (!axisSeg) continue;
      const len = Math.hypot(axisSeg.to[0] - axisSeg.from[0], axisSeg.to[1] - axisSeg.from[1]);
      if (len < 0.1) continue;
      const thick = r2(Math.min(0.55, Math.max(0.08, bodyThick || 0.2)));
      const type = /cloison|int|partition/i.test(wName) ? 'int' : (/ext|facade|façade/i.test(wName) || thick >= 0.2 ? 'ext' : 'int');

      const wallObj = {
        level: lvl,
        type,
        thick,
        from: [r3(axisSeg.from[0]), r3(axisSeg.from[1])],
        to: [r3(axisSeg.to[0]), r3(axisSeg.to[1])],
        openings: []
      };
      walls.push(wallObj);
      wallById.set(wEnt.id, { wall: wallObj, T: W_T, len });
    }
    if (skippedFoundation) {
      warnings.push(`${skippedFoundation} mur(s) de fondation sous -0,50 m écartés du plan habitable.`);
    }

    // 3. Ouvertures (IFCRELVOIDSELEMENT -> IFCOPENINGELEMENT -> IFCRELFILLSELEMENT -> IFCDOOR/IFCWINDOW)
    const openingHost = new Map(); // openingId -> hostEntId
    for (const rel of doc.byType.get('IFCRELVOIDSELEMENT') || []) {
      const a = doc.argsOf(rel);
      if (a[4]?.ref && a[5]?.ref) openingHost.set(a[5].ref, a[4].ref);
    }
    const openingFill = new Map(); // openingId -> fillingEnt
    for (const rel of doc.byType.get('IFCRELFILLSELEMENT') || []) {
      const a = doc.argsOf(rel);
      const filler = doc.get(a[5]);
      if (a[4]?.ref && filler) openingFill.set(a[4].ref, filler);
    }

    const slabVoids = [];
    let openingsCount = 0;

    for (const [openId, hostId] of openingHost.entries()) {
      const openEnt = doc.get(openId);
      if (!openEnt) continue;
      const oa = doc.argsOf(openEnt);
      const openName = String(oa[2] || '');
      const O_T = res.resolvePlacement(oa[5]);
      const openGeoms = collectRepItems(doc, res, openEnt).flatMap(ri => extractItemGeometry(doc, res, ri.itemRef, O_T));

      const hostWall = wallById.get(hostId);
      if (!hostWall) {
        // Réservation dans une dalle (Trémie)
        const hostEnt = doc.get(hostId);
        if (hostEnt && hostEnt.type === 'IFCSLAB') {
          const slabLvl = Math.max(1, resolveLevel(hostEnt));
          const pts = openGeoms.flatMap(g => g.pts || []);
          if (pts.length >= 3) {
            const xs = pts.map(p => p[0]), zs = pts.map(p => -p[1]);
            const b = { level: slabLvl, xMin: r2(Math.min(...xs)), xMax: r2(Math.max(...xs)), zMin: r2(Math.min(...zs)), zMax: r2(Math.max(...zs)) };
            if (b.xMax - b.xMin > 0.4 && b.zMax - b.zMin > 0.4) slabVoids.push(b);
          }
        }
        continue;
      }

      const filler = openingFill.get(openId);
      const fa = filler ? doc.argsOf(filler) : null;
      const fillName = String(fa?.[2] || openName || '');
      const F_T = filler ? res.resolvePlacement(fa[5]) : O_T;
      const centerW = [F_T.o[0], -F_T.o[1]];

      // Dimensions L × H
      let w = filler ? (Number(fa[9]) || 0) * scale : 0;
      let h = filler ? (Number(fa[8]) || 0) * scale : 0;
      let minZ = F_T.o[2];
      if ((!w || !h) && openGeoms.length) {
        const g0 = openGeoms[0];
        if (g0.kind === 'rectSolid') {
          w = w || Math.max(g0.xDim, g0.yDim);
          h = h || g0.depth;
        }
        const pts = openGeoms.flatMap(g => g.pts || []);
        if (pts.length) {
          minZ = Math.min(...pts.map(p => p[2]));
          if (!w) {
            const fit = fitAxisFromPts(pts, O_T);
            if (fit) w = Math.hypot(fit.to[0] - fit.from[0], fit.to[1] - fit.from[1]);
          }
        }
      }
      w = r2(Math.max(0.4, w || 0.9));
      const isDoor = filler
        ? (filler.type === 'IFCDOOR' && !/fen|window|vitre|ch[âa]ssis/i.test(fillName))
        : false;
      const type = !filler ? 'open' : (isDoor ? 'door' : (w >= 2.0 ? 'bay' : 'window'));
      h = r2(Math.max(0.4, h || (type === 'door' ? 2.1 : 1.2)));
      const wallBaseZ = hostWall.T.o[2];
      const relZ = r2(Math.max(0, minZ - wallBaseZ));
      const sill = type === 'door' && relZ < 0.2 ? 0 : (relZ > 0 ? relZ : (type === 'window' ? 0.9 : 0));

      const proj = pointToSeg(centerW[0], centerW[1], hostWall.wall.from[0], hostWall.wall.from[1], hostWall.wall.to[0], hostWall.wall.to[1]);
      hostWall.wall.openings.push({
        type,
        level: hostWall.wall.level,
        at: r2(Math.max(w / 2, Math.min(Math.max(w / 2, proj.len - w / 2), proj.at))),
        w,
        h,
        sill
      });
      openingsCount++;
    }

    walls.forEach(w => w.openings.sort((a, b) => a.at - b.at));

    // 4. Pièces (IFCSPACE en priorité, sinon repli sur les dalles IFCSLAB par niveau)
    const rooms = [];
    for (const sp of spaceEnts) {
      const lvl = resolveLevel(sp);
      if (lvl < 0) continue;
      const sa = doc.argsOf(sp);
      const rawName = (typeof sa[7] === 'string' && sa[7]) || (typeof sa[2] === 'string' && sa[2]) || '';
      const name = rawName.trim() || `Pièce ${rooms.length + 1}`;
      const S_T = res.resolvePlacement(sa[5]);
      const geoms = collectRepItems(doc, res, sp).flatMap(ri => extractItemGeometry(doc, res, ri.itemRef, S_T));
      const pts3 = geoms.flatMap(g => g.pts || []);
      if (pts3.length < 3) continue;
      // Garder le contour unique plancher (X, -Y)
      const poly = [];
      for (const p of pts3) {
        const px = r3(p[0]), pz = r3(-p[1]);
        if (!poly.some(q => Math.hypot(q[0] - px, q[1] - pz) < 0.02)) poly.push([px, pz]);
      }
      if (poly.length < 3) continue;
      const xs = poly.map(p => p[0]), zs = poly.map(p => p[1]);
      const bounds = { xMin: r3(Math.min(...xs)), xMax: r3(Math.max(...xs)), zMin: r3(Math.min(...zs)), zMax: r3(Math.max(...zs)) };
      const area = r2(polygonArea2D(poly));
      if (area < 0.3) continue;
      const habitable = !NON_HABITABLE_RE.test(name);
      const isRect = poly.length === 4 && Math.abs(area - (bounds.xMax - bounds.xMin) * (bounds.zMax - bounds.zMin)) < 0.05;
      rooms.push({
        id: `ifc-r-${rooms.length + 1}`,
        name,
        level: lvl,
        bounds,
        ...(isRect ? {} : { poly }),
        floorType: habitable ? 'parquet' : 'stone',
        habitable,
        desc: ''
      });
    }

    if (!rooms.length && slabEnts.length) {
      let slabIdx = 0;
      for (const sl of slabEnts) {
        const lvl = resolveLevel(sl);
        if (lvl < 0) continue;
        const sa = doc.argsOf(sl);
        const S_T = res.resolvePlacement(sa[5]);
        const geoms = collectRepItems(doc, res, sl).flatMap(ri => extractItemGeometry(doc, res, ri.itemRef, S_T));
        const pts3 = geoms.flatMap(g => g.pts || []);
        if (pts3.length < 3) continue;
        const xs = pts3.map(p => p[0]), zs = pts3.map(p => -p[1]);
        const xMin = r2(Math.min(...xs)), xMax = r2(Math.max(...xs));
        const zMin = r2(Math.min(...zs)), zMax = r2(Math.max(...zs));
        if ((xMax - xMin) * (zMax - zMin) < 1.5) continue;
        slabIdx++;
        rooms.push({
          id: `ifc-slab-${slabIdx}`,
          name: String(sa[2] || `Zone ${slabIdx}`).replace(/^Dalle\s*/i, '').trim() || `Zone ${slabIdx}`,
          level: lvl,
          bounds: { xMin, xMax, zMin, zMax },
          floorType: 'tile',
          habitable: true,
          desc: ''
        });
      }
      if (rooms.length) {
        warnings.push('Aucune zone IFCSPACE dans le fichier : emprises issues des dalles (utilisez « Pièce auto (W) » pour découper les pièces).');
      }
    }

    // 5. Poteaux (IFCCOLUMN) & Escaliers / Trémies (IFCSTAIR + réservations dalles)
    const columns = [];
    for (const col of colEnts) {
      const lvl = resolveLevel(col);
      if (lvl < 0) continue;
      const ca = doc.argsOf(col);
      const C_T = res.resolvePlacement(ca[5]);
      const geoms = collectRepItems(doc, res, col).flatMap(ri => extractItemGeometry(doc, res, ri.itemRef, C_T));
      const pts3 = geoms.flatMap(g => g.pts || []);
      let cx = C_T.o[0], cz = -C_T.o[1], size = 0.25, h = defaultWallH;
      if (pts3.length >= 2) {
        const xs = pts3.map(p => p[0]), zs = pts3.map(p => -p[1]), ys = pts3.map(p => p[2]);
        cx = (Math.min(...xs) + Math.max(...xs)) / 2;
        cz = (Math.min(...zs) + Math.max(...zs)) / 2;
        size = Math.max(0.15, Math.min(0.8, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))));
        const spanZ = Math.max(...ys) - Math.min(...ys);
        if (spanZ > 0.5) h = spanZ;
      }
      columns.push({ level: lvl, x: r2(cx), z: r2(cz), size: r2(size), h: r2(h) });
    }

    const STAIR_FROM_ENUM = {
      STRAIGHT_RUN_STAIR: 'straight',
      HALF_TURN_STAIR: 'return',
      QUARTER_TURN_STAIR: 'quarter',
      HALF_WINDING_STAIR: 'returnWinder',
      QUARTER_WINDING_STAIR: 'winder',
      SPIRAL_STAIR: 'helical'
    };
    const stairwells = [...slabVoids];
    for (const st of stairEnts) {
      const baseLvl = Math.max(0, resolveLevel(st));
      const upperLvl = Math.max(1, baseLvl + 1);
      const sa = doc.argsOf(st);
      const S_T = res.resolvePlacement(sa[5]);
      const geoms = collectRepItems(doc, res, st).flatMap(ri => extractItemGeometry(doc, res, ri.itemRef, S_T));
      const pts3 = geoms.flatMap(g => g.pts || []);
      if (pts3.length < 3) continue;
      const xs = pts3.map(p => p[0]), zs = pts3.map(p => -p[1]);
      const w = {
        level: upperLvl,
        xMin: r2(Math.min(...xs)), xMax: r2(Math.max(...xs)),
        zMin: r2(Math.min(...zs)), zMax: r2(Math.max(...zs)),
        stairType: STAIR_FROM_ENUM[sa[8]?.enum] || 'return'
      };
      if (w.xMax - w.xMin < 0.6 || w.zMax - w.zMin < 0.6) continue;
      const dup = stairwells.find(ex => ex.level === w.level
        && Math.abs((ex.xMin + ex.xMax) - (w.xMin + w.xMax)) < 1.2
        && Math.abs((ex.zMin + ex.zMax) - (w.zMin + w.zMax)) < 1.2);
      if (dup) {
        dup.stairType = w.stairType;
      } else {
        stairwells.push(w);
      }
    }

    // 6. Décalage global vers (0, 0) sur tous les niveaux réunis
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const grow = (x, z) => {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    };
    walls.forEach(w => { grow(w.from[0], w.from[1]); grow(w.to[0], w.to[1]); });
    rooms.forEach(r => { grow(r.bounds.xMin, r.bounds.zMin); grow(r.bounds.xMax, r.bounds.zMax); });
    columns.forEach(c => grow(c.x, c.z));
    if (!Number.isFinite(minX)) { minX = 0; minZ = 0; maxX = 0; maxZ = 0; }

    walls.forEach(w => {
      w.from = [r3(w.from[0] - minX), r3(w.from[1] - minZ)];
      w.to = [r3(w.to[0] - minX), r3(w.to[1] - minZ)];
    });
    rooms.forEach(r => {
      r.bounds = { xMin: r3(r.bounds.xMin - minX), xMax: r3(r.bounds.xMax - minX), zMin: r3(r.bounds.zMin - minZ), zMax: r3(r.bounds.zMax - minZ) };
      if (r.poly) r.poly = r.poly.map(([x, z]) => [r3(x - minX), r3(z - minZ)]);
    });
    columns.forEach(c => { c.x = r2(c.x - minX); c.z = r2(c.z - minZ); });
    stairwells.forEach(s => {
      s.xMin = r2(s.xMin - minX); s.xMax = r2(s.xMax - minX);
      s.zMin = r2(s.zMin - minZ); s.zMax = r2(s.zMax - minZ);
    });

    const levelIndices = [...new Set([0, ...walls.map(w => w.level), ...rooms.map(r => r.level)])].sort((a, b) => a - b);
    const levels = levelIndices.map(id => ({
      id,
      name: id === 0 ? 'RDC' : (mainStoreys[id]?.name || `Étage ${id}`),
      elevation: r2(mainStoreys[id] ? Math.max(0, mainStoreys[id].elev - (mainStoreys[0]?.elev || 0)) : id * defaultFloorH)
    }));

    return {
      schema: doc.schema,
      unit,
      scaleToMeters: scale,
      meta: { name: projectName || String(options.filename || 'Projet IFC').replace(/\.ifc$/i, '').slice(0, 80) },
      config: {
        wallHeight: defaultWallH,
        floorHeight: defaultFloorH,
        ...(Object.keys(levelHeights).length ? { levelHeights } : {})
      },
      levels,
      walls,
      rooms,
      columns,
      stairwells,
      stats: {
        entitiesRead: doc.entities.size,
        levelsCount: levels.length,
        wallsCreated: walls.length,
        openingsImported: openingsCount,
        roomsCreated: rooms.length,
        columnsCreated: columns.length,
        stairwellsCreated: stairwells.length,
        widthM: r2(Math.max(0, maxX - minX)),
        depthM: r2(Math.max(0, maxZ - minZ))
      },
      warnings
    };
  }

  return {
    parseIFC,
    parseStepEntities,
    decodeStepText
  };
})();

if (typeof window !== 'undefined') window.IfcImport = IfcImport;
if (typeof module !== 'undefined' && module.exports) module.exports = IfcImport;
