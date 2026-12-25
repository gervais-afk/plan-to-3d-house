#!/usr/bin/env python3
"""Contrôle une maquette IFC avant tout métré. Ne modifie jamais la maquette.

  - doublons            : même classe, même place, même volume, mêmes dimensions (empreinte SHA-256) ;
  - chevauchements      : volume compté deux fois, avec l'élément à réduire selon la priorité de structure ;
  - appuis              : qui porte quoi (liens « ac:supporte ») et éléments posés sur rien ;
  - volumes             : volume Archicad comparé au volume recalculé depuis l'IFC (écart de plus de 2 %) ;
  - pièces              : pièces sans accès depuis les autres ;
  - articles manquants  : proposition à valider par un humain (voir articles.py).

  python tools/controler-ifc.py ifc/villa-serena.ifc     -> livraison/controle/villa-serena.json
Appelé par archicad-vers-ia.cjs. Les liens d'appui et les alertes rejoignent alors le graphe.
"""
import hashlib
import json
import multiprocessing
import os
import re
import sys
from collections import Counter, defaultdict

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element as el
import ifcopenshell.util.placement
import numpy as np
import shapely

from articles import EMPTY, ROOT, Proposer, code_of, describe, read_json

TOL = 0.02          # 2 cm : tolérance de contact
MIN_OVERLAP = 0.005  # 5 litres : en dessous, simple jeu de dessin
MIN_GAP = 0.02      # 2 % d'écart de volume
SUPPORT = ("IfcFooting", "IfcColumn", "IfcWall", "IfcBeam", "IfcSlab", "IfcRoof", "IfcStair", "IfcMember", "IfcPile")


def family(e):
    return next((c for c in SUPPORT if e.is_a(c)), e.is_a())


def meshes(model):
    """Triangles de chaque élément porteur, en mètres ; les couches d'un mur composite sont rattachées au mur."""
    skip = {e.id() for e in model.by_type("IfcOpeningElement")}
    include = [e for c in (*SUPPORT, "IfcBuildingElementPart") for e in model.by_type(c) if e.Representation and e.id() not in skip]
    if not include:
        return {}
    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    out = defaultdict(list)
    it = ifcopenshell.geom.iterator(settings, model, max(1, multiprocessing.cpu_count() - 1), include=include)
    if it.initialize():
        while True:
            shape = it.get()
            v = np.array(shape.geometry.verts, dtype=float).reshape(-1, 3)
            f = np.array(shape.geometry.faces, dtype=int).reshape(-1, 3)
            if len(f):
                e = model.by_id(shape.id)
                parent = el.get_aggregate(e) if e.is_a("IfcBuildingElementPart") else None
                out[(parent or e).id()].append((bool(parent), v[f]))
            if not it.next():
                break
    # un parent qui a sa propre forme n'est pas compté une seconde fois avec ses couches
    return {i: np.concatenate([t for part, t in ts if part == all(p for p, _ in ts)]) for i, ts in out.items()}


def simple_key(e):
    """Portes, fenêtres, équipements : place, type et dimensions suffisent pour reconnaître un doublon."""
    if not e.ObjectPlacement:
        return None
    kind = el.get_type(e)
    place = np.round(ifcopenshell.util.placement.get_local_placement(e.ObjectPlacement), 3) + 0.0
    size = [getattr(e, k, None) for k in ("OverallWidth", "OverallHeight")]
    what = size if any(size) else kind and kind.Name
    return hashlib.sha256(f"{e.is_a()}|{place.tolist()}|{what}".encode()).hexdigest()


class Solid:
    def __init__(self, entity, tri):
        self.e, self.family, self.guid = entity, family(entity), entity.GlobalId
        self.volume = abs(float(np.einsum("ij,ij->i", tri[:, 0], np.cross(tri[:, 1], tri[:, 2])).sum() / 6))
        pts = tri.reshape(-1, 3)
        self.low, self.high = pts.min(0), pts.max(0)
        flat = shapely.polygons(tri[:, :, :2])
        self.plan = shapely.union_all(shapely.make_valid(flat[shapely.area(flat) > 1e-8]))
        self.tri = tri
        sig = [entity.is_a(), *np.round((self.low + self.high) / 2, 3).tolist(), round(self.volume, 4), *np.round(self.high - self.low, 3).tolist()]
        self.hash = hashlib.sha256("|".join(str(x + 0.0 if isinstance(x, float) else x) for x in sig).encode()).hexdigest()

    def contains(self, pts):
        """Point dans la matière : une verticale vers le haut traverse un nombre impair de faces."""
        t = self.tri[(self.tri[:, :, 2].max(1) > pts[:, 2].min())]
        a, b, c = t[:, 0], t[:, 1], t[:, 2]
        det = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])
        ok = np.abs(det) > 1e-12
        a, b, c, det = a[ok], b[ok], c[ok], det[ok]
        dx, dy = pts[:, None, 0] - a[None, :, 0], pts[:, None, 1] - a[None, :, 1]
        u = (dx * (c[:, 1] - a[:, 1]) - dy * (c[:, 0] - a[:, 0])) / det
        v = (dy * (b[:, 0] - a[:, 0]) - dx * (b[:, 1] - a[:, 1])) / det
        z = a[:, 2] + u * (b[:, 2] - a[:, 2]) + v * (c[:, 2] - a[:, 2])
        return ((u >= 0) & (v >= 0) & (u + v < 1) & (z > pts[:, None, 2])).sum(1) % 2 == 1


def shared_volume(a, b, zone, low, high):
    """Volume commun, trous et pentes compris, mesuré sur une grille fixe : même maquette, même résultat."""
    x0, y0, x1, y1 = zone.bounds
    grid = np.stack(np.meshgrid(*[lo + (np.arange(12) + shift) / 12 * (hi - lo) for lo, hi, shift in ((x0, x1, 0.4871), (y0, y1, 0.5137), (low, high, 0.4953))]), -1).reshape(-1, 3)
    return float((a.contains(grid) & b.contains(grid)).mean() * (x1 - x0) * (y1 - y0) * (high - low))


def main(path):
    model = ifcopenshell.open(path)
    onto = read_json(os.path.join(ROOT, "archicad_kb", "ontology.jsonld"))
    side_path = path[:-4] + ".liens.json"
    side = read_json(side_path) if os.path.exists(side_path) else None
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", os.path.splitext(os.path.basename(path))[0]).strip("_")
    solids = [Solid(model.by_id(i), t) for i, t in sorted(meshes(model).items())]
    alerts = defaultdict(list)

    def ref(s):
        source = el.get_psets(s.e).get("Pset_Custom", {}).get("Id_ArchiCam")
        return {"id": s.guid, "classe": s.e.is_a(), "nom": s.e.Name, **({"origine": source} if source else {})}

    # 1. Doublons
    first, unique, doubles = {}, [], []
    for s in solids:
        if s.hash in first:
            doubles.append({"garder": ref(first[s.hash]), "en_trop": ref(s), "volume_m3": round(s.volume, 3)})
            alerts[s.guid].append("C1_DOUBLON")
        else:
            first[s.hash] = s
            unique.append(s)

    drawn, places = {s.guid for s in solids}, {}
    for e in model.by_type("IfcElement"):
        if e.GlobalId in drawn or e.is_a("IfcOpeningElement") or e.is_a("IfcBuildingElementPart"):
            continue
        key = simple_key(e)
        if key in places:
            doubles.append({"garder": {"id": places[key].GlobalId, "classe": e.is_a(), "nom": places[key].Name}, "en_trop": {"id": e.GlobalId, "classe": e.is_a(), "nom": e.Name}})
            alerts[e.GlobalId].append("C1_DOUBLON")
        elif key:
            places[key] = e

    # 2 et 3. Chevauchements et appuis
    body = [s for s in unique if s.family in SUPPORT]
    tree = shapely.STRtree([s.plan for s in body])
    rank = {c: i for i, c in enumerate(onto["prioriteStructure"])}
    overlaps, supports, held, touching = [], [], set(), defaultdict(set)
    for i, j in tree.query([s.plan for s in body], predicate="dwithin", distance=TOL).T:
        if i >= j:
            continue
        a, b = body[i], body[j]
        z = min(a.high[2], b.high[2]) - max(a.low[2], b.low[2])
        zone = a.plan.intersection(b.plan)
        area = zone.area
        lower, upper = (a, b) if a.low[2] <= b.low[2] else (b, a)
        if z < -TOL:
            continue
        if a.family == b.family == "IfcWall" and z > TOL:
            touching[a.guid].add(b.guid)
            touching[b.guid].add(a.guid)
        slope = "IfcRoof" in (a.family, b.family)
        if area > 1e-3 and (abs(z) <= TOL or slope):
            supports.append({"from": lower.guid, "rel": "ac:supporte", "to": upper.guid})
            held.add(upper.guid)
            if slope:
                held.add(next(s for s in (a, b) if s.family == "IfcRoof").guid)
            continue
        held.add(upper.guid)  # contact de côté ou élément traversant : l'élément n'est pas en l'air
        if z > TOL and a.family in rank and b.family in rank and area * z > MIN_OVERLAP:
            common = shared_volume(a, b, zone, max(a.low[2], b.low[2]), min(a.high[2], b.high[2]))
            if common <= MIN_OVERLAP:
                continue
            keep, cut = (a, b) if rank[a.family] <= rank[b.family] else (b, a)
            overlaps.append({"garder": ref(keep), "a_reduire": ref(cut), "volume_m3": round(common, 3)})
            alerts[cut.guid].append("C2_CHEVAUCHEMENT")
    ground = min((s.low[2] for s in body), default=0)
    floating = [ref(s) for s in body if s.guid not in held and s.low[2] > ground + 0.3]
    for f in floating:
        alerts[f["id"]].append("C3_SANS_APPUI")

    # 4. Volume Archicad contre volume recalculé. À un angle, Archicad et l'IFC ne donnent pas la matière
    #    au même mur : chaque mur a droit à cette part, mais l'ensemble des murs doit rester à 2 %.
    def corner(s):
        if s.family != "IfcWall":
            return 0
        sides = shapely.length(shapely.linestrings(np.stack([(q := shapely.get_coordinates(s.plan.minimum_rotated_rectangle))[:2], q[1:3]])))
        return float(sides.min() ** 2 * (s.high[2] - s.low[2])) * len(touching[s.guid])

    gaps, compared, walls = [], 0, [0.0, 0.0]
    for s in unique:
        known = (side or {}).get("elements", {}).get(s.guid, {}).get("volume")
        if known:
            compared += 1
            if s.family == "IfcWall":
                walls = [walls[0] + known, walls[1] + s.volume]
            if abs(known - s.volume) > MIN_GAP * known + corner(s):
                gaps.append({**ref(s), "archicad_m3": round(known, 3), "ifc_m3": round(s.volume, 3), "ecart_pct": round(100 * (s.volume - known) / known, 1)})
                alerts[s.guid].append("C4_VOLUME")

    if abs(walls[0] - walls[1]) > MIN_GAP * walls[0]:
        gaps.append({"classe": "IfcWall", "nom": "ensemble des murs", "archicad_m3": round(walls[0], 3), "ifc_m3": round(walls[1], 3), "ecart_pct": round(100 * (walls[1] / walls[0] - 1), 1)})

    # 5. Pièces sans accès
    lonely = []
    if side:
        rooms = {s.GlobalId: s.LongName or s.Name for s in model.by_type("IfcSpace")}
        near = defaultdict(set)
        for x in side["liens"]:
            if x["rel"] == "ac:communiqueAvec":
                near[x["from"]].add(x["to"])
        lonely = [{"id": g, "nom": n} for g, n in rooms.items() if not near[g]] if len(rooms) > 1 else []
        for r in lonely:
            alerts[r["id"]].append("C5_PIECE_SANS_ACCES")

    # 6. Articles manquants : proposés, jamais écrits
    proposer, proposals, silent = Proposer((side or {}).get("cabinet")), [], []
    for e in model.by_type("IfcElement"):
        if e.is_a("IfcOpeningElement") or e.is_a("IfcBuildingElementPart") or e.is_a("IfcGeographicElement") or code_of(el.get_psets(e)).upper() not in EMPTY:
            continue
        item = {"id": e.GlobalId, "classe": e.is_a(), "nom": e.Name}
        known = el.get_psets(e).get("Pset_Custom", {}).get("Classe_Ontologie")
        answer = None if known else proposer.propose(describe(model, e), e.is_a())  # classe connue sans article : absence voulue
        (proposals if answer else silent).append({**item, **({"classe_ontologie": known} if known else {}), **(answer or {})})
        alerts[e.GlobalId].append("C6_ARTICLE_A_CHOISIR")

    checked = len(solids) + len(places) + sum("volume_m3" not in d for d in doubles)
    fingerprint = hashlib.sha256("".join(sorted([s.hash for s in solids] + list(places))).encode()).hexdigest()[:16]
    result = {
        "maquette": os.path.basename(path), "empreinte": fingerprint, "elements_controles": checked,
        "doublons": doubles, "chevauchements": overlaps, "sans_appui": floating, "ecarts_de_volume": gaps, "volumes_compares": compared, "volume_murs_m3": {"archicad": round(walls[0], 3), "ifc": round(walls[1], 3)},
        "pieces_sans_acces": lonely, "articles_proposes": proposals, "articles_a_choisir": silent, "appuis": supports,
    }
    out = os.path.join(ROOT, "livraison", "controle", f"{slug}.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    if side:
        side["liens"] = [x for x in side["liens"] if x["rel"] != "ac:supporte"] + supports
        side["alertes"] = alerts
        with open(side_path, "w", encoding="utf-8") as f:
            json.dump(side, f, ensure_ascii=False, indent=1)

    def line(label, items, detail=""):
        print(f"    {'[OK]' if not items else '[À VOIR]':<9}{label:<34}{len(items)}{detail if items else ''}")

    print(f"\n  Contrôle   : {checked} éléments, empreinte {fingerprint}")
    line("Doublons", doubles)
    line("Chevauchements", overlaps, f" ({sum(o['volume_m3'] for o in overlaps):.2f} m³ comptés deux fois)")
    line("Éléments sans appui", floating)
    line(f"Écarts de volume (sur {compared})", gaps)
    if walls[0]:
        print(f"             murs : {walls[0]:.2f} m³ dans Archicad, {walls[1]:.2f} m³ dans l'IFC")
    if side:
        line("Pièces sans accès", lonely, " : " + ", ".join(r["nom"] for r in lonely))
    line("Éléments sans article", proposals + silent, f" ; {len(proposals)} proposition(s) à valider")
    print(f"    {len(supports)} liens d'appui trouvés\n    Détail : {out}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage : python tools/controler-ifc.py <fichier.ifc>")
    main(sys.argv[1])
