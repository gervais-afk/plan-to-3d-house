"""Contrôle d'un fichier IFC exporté par ArchiCam (js/bimExport.js) avec ifcopenshell — ce qu'Archicad lira à l'import.

Usage : python -I tools/valider-ifc.py fichier.ifc [autre.ifc …]
Sortie : un rapport par fichier ; code de retour 1 si une erreur bloquante est trouvée.
Outil de développement : ifcopenshell (pip install ifcopenshell) n'est pas une dépendance de l'atelier.

Vérifie :
  - schéma : lecture STEP et validation des types/attributs/cardinalités (ifcopenshell.validate) ;
  - structure spatiale : Projet → Site → Bâtiment → Niveaux, niveaux à altitudes croissantes ;
  - rattachement : chaque mur, porte, fenêtre, dalle, poteau, toiture et pièce appartient à un niveau ;
  - ouvertures : chaque IfcOpeningElement perce un mur (IfcRelVoidsElement) et porte une menuiserie (IfcRelFillsElement) ;
  - géométrie : chaque mur, dalle et menuiserie produit un solide (booléens des percements compris).
"""
import sys
from collections import Counter

# Console Windows (cp1252) : sortie en UTF-8 pour les accents et les symboles du rapport.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

try:
    import ifcopenshell
    import ifcopenshell.geom
    import ifcopenshell.validate
except ImportError:
    print("ifcopenshell est absent : pip install ifcopenshell")
    sys.exit(2)

PRODUCTS = ("IfcWall", "IfcDoor", "IfcWindow", "IfcSlab", "IfcColumn", "IfcStair", "IfcRoof", "IfcSpace")
SOLIDS = ("IfcWall", "IfcSlab", "IfcDoor", "IfcWindow", "IfcColumn", "IfcStair", "IfcRoof")


class Collect:
    """Journal minimal attendu par ifcopenshell.validate."""

    def __init__(self):
        self.errors = []

    def error(self, message, *args):
        self.errors.append(str(message) % args if args else str(message))

    warning = info = debug = lambda self, *a, **k: None

    def __getattr__(self, name):  # tolère les autres niveaux de journal
        return lambda *a, **k: None


def storey_of(element):
    for rel in getattr(element, "ContainedInStructure", None) or []:
        return rel.RelatingStructure
    for rel in getattr(element, "Decomposes", None) or []:  # pièces : IfcRelAggregates sous le niveau
        return rel.RelatingObject
    return None


def check(path):
    errors, notes = [], []
    model = ifcopenshell.open(path)
    notes.append(f"schéma {model.schema}, {len(list(model))} entités")

    log = Collect()
    ifcopenshell.validate.validate(model, log)
    errors += [f"schéma : {e}" for e in log.errors[:20]]
    if len(log.errors) > 20:
        errors.append(f"schéma : … {len(log.errors) - 20} autres")

    projects, sites, buildings = model.by_type("IfcProject"), model.by_type("IfcSite"), model.by_type("IfcBuilding")
    storeys = model.by_type("IfcBuildingStorey")
    if len(projects) != 1 or not sites or not buildings:
        errors.append(f"structure : {len(projects)} projet(s), {len(sites)} site(s), {len(buildings)} bâtiment(s)")
    if not storeys:
        errors.append("structure : aucun niveau (IfcBuildingStorey)")
    elevations = [(s.Name, float(s.Elevation or 0)) for s in storeys]
    if [e for _, e in elevations] != sorted(e for _, e in elevations):
        errors.append(f"niveaux : altitudes non croissantes {elevations}")
    notes.append("niveaux : " + ", ".join(f"{n} ({e:+.2f} m)" for n, e in elevations))
    for storey in storeys:
        parents = [r.RelatingObject for r in storey.Decomposes or []]
        if not any(p.is_a("IfcBuilding") for p in parents):
            errors.append(f"niveau {storey.Name} : non rattaché au bâtiment")

    counts = {}
    for kind in PRODUCTS:
        items = model.by_type(kind)
        counts[kind] = len(items)
        orphans = [e for e in items if storey_of(e) is None]
        if orphans:
            errors.append(f"{kind} : {len(orphans)} élément(s) hors de tout niveau")
    notes.append("éléments : " + ", ".join(f"{k[3:]} {v}" for k, v in counts.items()))

    unfilled = Counter()
    for opening in model.by_type("IfcOpeningElement"):
        if not opening.VoidsElements:
            errors.append(f"ouverture {opening.GlobalId} : ne perce aucun mur")
        if not opening.HasFillings:
            unfilled[opening.Name or "sans nom"] += 1
    if unfilled:
        notes.append("ouvertures sans menuiserie (baies libres, trémies) : " + ", ".join(f"{n} × {c}" for n, c in unfilled.items()))
    for kind in ("IfcDoor", "IfcWindow"):
        for item in model.by_type(kind):
            if not item.FillsVoids:
                errors.append(f"{kind} {item.Name} : ne remplit aucune ouverture")

    settings = ifcopenshell.geom.settings()
    failed = 0
    for kind in SOLIDS:
        for item in model.by_type(kind):
            try:
                shape = ifcopenshell.geom.create_shape(settings, item)
                if not shape.geometry.verts:
                    raise ValueError("solide vide")
            except Exception as error:  # noqa: BLE001 — on veut le motif quel qu'il soit
                failed += 1
                if failed <= 10:
                    errors.append(f"géométrie {kind} {item.Name} : {error}")
    if failed > 10:
        errors.append(f"géométrie : … {failed - 10} autres échecs")
    return errors, notes


def main(paths):
    blocking = False
    for path in paths:
        try:
            errors, notes = check(path)
        except Exception as error:  # noqa: BLE001
            errors, notes = [f"lecture impossible : {error}"], []
        status = "OK" if not errors else f"{len(errors)} problème(s)"
        print(f"\n== {path} : {status}")
        for line in notes:
            print(f"   · {line}")
        for line in errors:
            print(f"   ✗ {line}")
        blocking = blocking or bool(errors)
    return 1 if blocking else 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1:]))
