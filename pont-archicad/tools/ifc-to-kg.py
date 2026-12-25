#!/usr/bin/env python3
"""
Projette un fichier IFC4 dans un Graphe de Connaissances plat (JSON) + script Cypher Neo4j
en appliquant strictement :
  - Variante A : entites `IfcRel*` conservees comme noeuds distincts
  - Exclusion stricte de la geometrie lourde (`Representation`, `RepresentationMaps`,
    `ConnectionGeometry`, `AxisCurve`) pour eviter l'explosion du graphe
  - Indexation `(source_file, step_id)` + `GlobalId`
  - Enrichment semantique via `archicad_kb/ontology.jsonld` (regles R1-R5)

Usage :
  python tools/ifc-to-kg.py "<fichier.ifc>"
"""
import argparse
import json
import os
import re
import sys
import time
from collections import Counter

import ifcopenshell
import ifcopenshell.util.element as el

EXCLUDE_ATTRS = {"Representation", "RepresentationMaps", "ConnectionGeometry", "AxisCurve"}
FEN_RE = re.compile(r"^fen[-_\s]", re.IGNORECASE)
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "livraison", "kg")


def classify_element(e, psets):
    cls = e.is_a()
    common_wall = psets.get("Pset_WallCommon", {})
    custom = psets.get("Pset_Custom", {})
    flags = []

    if cls == "IfcWall":
        lb = common_wall.get("LoadBearing")
        ext = common_wall.get("IsExternal")
        ac_class = "ac:MurPorteurAgglo20" if (lb is True or ext is True or (e.Name and "ext" in e.Name.lower())) else "ac:CloisonAgglo15"
        rule = "R1_MUR_PORTEUR" if ac_class == "ac:MurPorteurAgglo20" else "R2_CLOISON"
    elif cls == "IfcColumn":
        ac_class, rule = "ac:PoteauBA", None
    elif cls == "IfcBeam":
        ac_class, rule = "ac:PoutreBA", None
    elif cls == "IfcSlab":
        ac_class, rule = "ac:DalleBA", None
    elif cls == "IfcRoof":
        ac_class, rule = "ac:ToitureAluzinc", None
    elif cls == "IfcDoor":
        ac_class, rule = "ac:Porte", None
        if e.Name and FEN_RE.match(e.Name):
            flags.append("R3_FENETRE_MAL_TYPEE")
    elif cls == "IfcWindow":
        ac_class, rule = "ac:Fenetre", None
    elif cls == "IfcSpace":
        ac_class, rule = "ac:PieceHabitable", None
    else:
        ac_class, rule = None, None

    # R0 : la classe écrite par le pont l'emporte sur toute déduction
    if custom.get("Classe_Ontologie"):
        ac_class, rule = custom["Classe_Ontologie"], "R0_CLASSE_DECLAREE"

    if custom and cls != "IfcSpace":
        cu = custom.get("Cout_Unitaire")
        if cu is None or cu == 0 or cu == 0.0:
            flags.append("R4_PRIX_MANQUANT")

    return ac_class, rule, flags


def main():
    parser = argparse.ArgumentParser(description="Projette un IFC vers un graphe JSON (Variante A) + requêtes Cypher Neo4j.")
    parser.add_argument("ifc")
    args = parser.parse_args()

    if not os.path.exists(args.ifc):
        print(f"[ERREUR] Fichier introuvable : {args.ifc}", file=sys.stderr)
        sys.exit(1)

    t0 = time.perf_counter()
    source_file = os.path.basename(args.ifc)
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", os.path.splitext(source_file)[0]).strip("_")
    model = ifcopenshell.open(args.ifc)

    nodes = {}
    edges = []
    seen_ids = set()
    ac_counts = Counter()
    flag_counts = Counter()

    # Noeuds cibles : structure spatiale, elements metiers, relations IfcRel* pertinentes, Pset_Custom
    target_entities = []
    for t in ("IfcProject", "IfcSite", "IfcBuilding", "IfcBuildingStorey", "IfcSpace", "IfcBuildingElement", "IfcOpeningElement"):
        target_entities.extend(model.by_type(t))
    for t in ("IfcRelContainedInSpatialStructure", "IfcRelAggregates", "IfcRelVoidsElement", "IfcRelFillsElement"):
        target_entities.extend(model.by_type(t))

    for ent in target_entities:
        sid = ent.id()
        if sid in seen_ids:
            continue
        seen_ids.add(sid)

        props = {
            "step_id": sid,
            "source_file": source_file,
            "ifc_class": ent.is_a(),
        }
        if hasattr(ent, "GlobalId") and ent.GlobalId:
            props["GlobalId"] = ent.GlobalId
        if hasattr(ent, "Name") and ent.Name is not None:
            props["Name"] = str(ent.Name)
        if ent.is_a("IfcSpace") and ent.LongName:
            props["LongName"] = str(ent.LongName)
        if ent.is_a("IfcBuildingStorey"):
            props["Elevation"] = ent.Elevation

        if ent.is_a("IfcBuildingElement") or ent.is_a("IfcSpace"):
            psets = el.get_psets(ent)
            ac_class, rule, flags = classify_element(ent, psets)
            if ac_class:
                props["ac_class"] = ac_class
                ac_counts[ac_class] += 1
            if rule:
                props["matched_rule"] = rule
            if flags:
                props["flags"] = flags
                for f in flags:
                    flag_counts[f] += 1
            cust = psets.get("Pset_Custom")
            if cust:
                props["Pset_Custom"] = {k: v for k, v in cust.items() if k != "id"}

        nodes[str(sid)] = {
            "labels": ["IfcEntity", ent.is_a()],
            "properties": props,
        }

    # Relations dirigees Variante A (sans attributs geometriques lourds)
    for ent in target_entities:
        sid = ent.id()
        if not ent.is_a("IfcRelationship"):
            continue
        info = ent.get_info(recursive=False)
        for attr, val in info.items():
            if attr in EXCLUDE_ATTRS or attr in ("id", "type", "GlobalId", "OwnerHistory", "Name", "Description"):
                continue
            if isinstance(val, ifcopenshell.entity_instance) and val.id() in seen_ids:
                edges.append({"from": sid, "rel": attr, "to": val.id()})
            elif isinstance(val, (tuple, list)):
                for idx, item in enumerate(val):
                    if isinstance(item, ifcopenshell.entity_instance) and item.id() in seen_ids:
                        edges.append({"from": sid, "rel": attr, "to": item.id(), "idx": idx})

    # Liens de navigation et quantites mesures dans Archicad (archicad-vers-ia.cjs)
    metre = None
    side = args.ifc[:-4] + ".liens.json"
    if os.path.exists(side):
        with open(side, encoding="utf-8") as f:
            extra = json.load(f)
        by_guid = {n["properties"]["GlobalId"]: n["properties"] for n in nodes.values() if "GlobalId" in n["properties"]}
        for guid, item in extra["elements"].items():
            if guid in by_guid and "quantite" in item:
                by_guid[guid].update(quantite=item["quantite"], unite=item["unite"])
        for guid, names in extra.get("alertes", {}).items():
            if guid in by_guid:
                by_guid[guid]["flags"] = by_guid[guid].get("flags", []) + names
                flag_counts.update(names)
        for link in extra["liens"]:
            if link["from"] in by_guid and link["to"] in by_guid:
                edges.append({"from": by_guid[link["from"]]["step_id"], "rel": link["rel"], "to": by_guid[link["to"]]["step_id"]})
        metre = extra["metre"]

    os.makedirs(OUT_DIR, exist_ok=True)
    kg_path = os.path.join(OUT_DIR, f"{slug}_kg.json")
    cypher_path = os.path.join(OUT_DIR, f"{slug}_queries.cypher")

    elapsed = round(time.perf_counter() - t0, 2)
    kg = {
        "meta": {
            "source_file": source_file,
            "schema": model.schema,
            "strategy": "Variante A (IfcRel* reifies, geometrie exclue)",
            "reserved_step_id_start": 1_000_000_000,
            "node_count": len(nodes),
            "edge_count": len(edges),
            "elapsed_s": elapsed,
            "ac_class_counts": dict(ac_counts.most_common()),
            "flags": dict(flag_counts.most_common()),
        },
        **({"metre": metre} if metre is not None else {}),
        "nodes": nodes,
        "edges": edges,
    }
    with open(kg_path, "w", encoding="utf-8") as f:
        json.dump(kg, f, ensure_ascii=False, indent=2)

    cypher = f"""// Index obligatoires ArchiCam Knowledge Graph (Variante A)
CREATE INDEX ifc_entity_source_step IF NOT EXISTS FOR (n:IfcEntity) ON (n.source_file, n.step_id);
CREATE INDEX ifc_entity_globalid IF NOT EXISTS FOR (n:IfcEntity) ON (n.GlobalId);

// 1. Audit ouvertures mur <-> vide <-> fenetre/porte (regle R3)
MATCH (w:IfcWall)<-[:RelatingBuildingElement]-(:IfcRelVoidsElement)
      -[:RelatedOpeningElement]->(o:IfcOpeningElement)<-[:RelatingOpeningElement]-(:IfcRelFillsElement)
      -[:RelatedBuildingElement]->(f:IfcEntity)
WHERE f:IfcDoor AND f.Name STARTS WITH 'Fen-'
RETURN w.GlobalId AS MurId, o.GlobalId AS OuvertureId, f.Name AS Nom, f.GlobalId AS FenetreId;

// 2. Postes a Cout_Unitaire == 0 (regle R4)
MATCH (e:IfcEntity)
WHERE e.source_file = '{source_file}' AND 'R4_PRIX_MANQUANT' IN coalesce(e.flags, [])
RETURN e.ifc_class AS Classe, e.ac_class AS Ontologie, e.Name AS Nom, e.GlobalId AS GlobalId;

// 3. Contenance structurelle (poteaux / dalles) par etage
MATCH (s:IfcBuildingStorey)<-[:RelatingStructure]-(:IfcRelContainedInSpatialStructure)
      -[:RelatedElements]->(el:IfcEntity)
WHERE el:IfcColumn OR el:IfcSlab
RETURN s.Name AS Etage, s.Elevation AS Elevation, el.ifc_class AS Type, el.Name AS Element, el.GlobalId AS GlobalId
ORDER BY s.Elevation, el.ifc_class;
"""
    with open(cypher_path, "w", encoding="utf-8") as f:
        f.write(cypher)

    print(f"\n=== GRAPHE DE CONNAISSANCES GENERE ({elapsed} s) ===")
    print(f"  Source   : {source_file} ({model.schema})")
    print(f"  Noeuds   : {len(nodes)} (Variante A, geometrie exclue)")
    print(f"  Aretes   : {len(edges)}")
    print(f"  Classes  : {dict(ac_counts.most_common())}")
    print(f"  Alertes  : {dict(flag_counts.most_common())}")
    print(f"  JSON     : {kg_path}")
    print(f"  Cypher   : {cypher_path}\n")


if __name__ == "__main__":
    main()
