#!/usr/bin/env python3
"""
Audit et réparation non destructive d'un export IFC4 Archicad (ifcopenshell).

Fonctionnalités :
  1. Audit complet : schéma, étages/altitudes, comptes, proxies, fenêtres mal typées (Fen-* en IfcDoor),
     présence des Pset_Custom et éléments avec Cout_Unitaire == 0.
  2. Réparation non destructive (--fix) dans une COPIE `*_FIXED.ifc` :
       - Retyper les IfcDoor dont le nom commence par `Fen` vers IfcWindow
         (en conservant GlobalId, Placement, Representation, relations IfcRelFillsElement et Psets).
       - Hydrater facultativement un rapport des unités/élévations suspectes.

Usage (avec le venv Archi Cam AI qui contient ifcopenshell 0.8.5) :
  python tools/audit-and-fix-ifc.py "<fichier.ifc>"
  python tools/audit-and-fix-ifc.py "<fichier.ifc>" --fix
"""
import argparse
import os
import re
import sys
from collections import Counter

import ifcopenshell
import ifcopenshell.util.element as el

FEN_RE = re.compile(r"^fen[-_\s]", re.IGNORECASE)


def audit_model(model, label=""):
    print(f"\n=== AUDIT IFC ({label}) ===")
    print(f"Schema : {model.schema}")
    storeys = model.by_type("IfcBuildingStorey")
    print(f"Etages : {len(storeys)}")
    for s in storeys:
        print(f"  - {s.Name!r:<22} Elevation={s.Elevation}")

    counts = {
        "IfcWall": len(model.by_type("IfcWall")),
        "IfcSlab": len(model.by_type("IfcSlab")),
        "IfcColumn": len(model.by_type("IfcColumn")),
        "IfcBeam": len(model.by_type("IfcBeam")),
        "IfcDoor": len(model.by_type("IfcDoor")),
        "IfcWindow": len(model.by_type("IfcWindow")),
        "IfcRoof": len(model.by_type("IfcRoof")),
        "IfcStair": len(model.by_type("IfcStair")),
        "IfcSpace": len(model.by_type("IfcSpace")),
        "IfcBuildingElementProxy": len(model.by_type("IfcBuildingElementProxy")),
    }
    print("Comptes :", ", ".join(f"{k}={v}" for k, v in counts.items()))

    mis_windows = [d for d in model.by_type("IfcDoor") if d.Name and FEN_RE.match(d.Name)]
    print(f"Fenetres mal typees en IfcDoor (Fen-*) : {len(mis_windows)}")

    zero_cost = 0
    with_custom = 0
    for e in model.by_type("IfcBuildingElement"):
        ps = el.get_psets(e)
        cust = ps.get("Pset_Custom")
        if cust:
            with_custom += 1
            cu = cust.get("Cout_Unitaire")
            if cu is None or cu == 0 or cu == 0.0:
                zero_cost += 1
    print(f"Pset_Custom : {with_custom} elements | Cout_Unitaire == 0 : {zero_cost}")

    proxies = model.by_type("IfcBuildingElementProxy")
    if proxies:
        top = Counter((p.Name or "Sans nom") for p in proxies).most_common(5)
        print(f"Proxies : {top}")

    print(f"Relations Voids/Fills : {len(model.by_type('IfcRelVoidsElement'))} / {len(model.by_type('IfcRelFillsElement'))}")
    orphans = sum(1 for e in model.by_type("IfcBuildingElement") if el.get_container(e) is None)
    print(f"Orphelins sans etage : {orphans}")

    return {"mis_windows": len(mis_windows), "zero_cost": zero_cost, "spaces": counts["IfcSpace"], "proxies": counts["IfcBuildingElementProxy"]}


def retype_fen_doors_to_windows(model):
    """Retyper les IfcDoor nommés Fen-* en IfcWindow tout en préservant les relations IFC."""
    targets = [d for d in model.by_type("IfcDoor") if d.Name and FEN_RE.match(d.Name)]
    fixed = 0
    for door in targets:
        attrs = {
            "GlobalId": door.GlobalId,
            "OwnerHistory": door.OwnerHistory,
            "Name": door.Name,
            "Description": door.Description,
            "ObjectType": door.ObjectType,
            "ObjectPlacement": door.ObjectPlacement,
            "Representation": door.Representation,
            "Tag": door.Tag,
            "OverallHeight": getattr(door, "OverallHeight", None),
            "OverallWidth": getattr(door, "OverallWidth", None),
        }
        win = model.create_entity("IfcWindow", **attrs)
        # Rebrancher toutes les références inverses (IfcRelFillsElement, IfcRelContainedInSpatialStructure, IfcRelDefinesByProperties, etc.)
        for inv in list(model.get_inverse(door)):
            for i in range(len(inv)):
                val = inv[i]
                if val == door:
                    inv[i] = win
                elif isinstance(val, tuple) and door in val:
                    inv[i] = tuple(win if x == door else x for x in val)
        model.remove(door)
        fixed += 1
    return fixed


def main():
    parser = argparse.ArgumentParser(description="Audit et correction IFC4 non destructive (ArchiCam Studio).")
    parser.add_argument("ifc", nargs="?", default=DEFAULT_IFC, help="Chemin du fichier .ifc source")
    parser.add_argument("--fix", action="store_true", help="Écrire une copie *_FIXED.ifc avec les fenêtres retypées")
    args = parser.parse_args()

    if not os.path.exists(args.ifc):
        print(f"[ERREUR] Fichier introuvable : {args.ifc}", file=sys.stderr)
        sys.exit(1)

    model = ifcopenshell.open(args.ifc)
    audit_model(model, "AVANT")

    if args.fix:
        fixed_wins = retype_fen_doors_to_windows(model)
        base, ext = os.path.splitext(args.ifc)
        out_path = f"{base}_FIXED{ext}"
        model.write(out_path)
        print(f"\n[OK] {fixed_wins} fenetre(s) retypee(s) IfcDoor -> IfcWindow")
        print(f"[OK] Copie corrigee ecrite : {out_path}")
        reloaded = ifcopenshell.open(out_path)
        audit_model(reloaded, "APRES")


if __name__ == "__main__":
    main()
