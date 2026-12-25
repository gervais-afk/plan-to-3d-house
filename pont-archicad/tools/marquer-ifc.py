#!/usr/bin/env python3
"""Écrit dans l'IFC le sens relu dans Archicad (fichier .liens.json voisin), sous le nom Pset_Custom.

Certains traducteurs d'Archicad n'exportent pas les propriétés personnelles : ce passage évite d'en dépendre.
Appelé par archicad-vers-ia.cjs.
"""
import json
import sys

import ifcopenshell
import ifcopenshell.guid
import ifcopenshell.util.element as el

path = sys.argv[1]
with open(path[:-4] + ".liens.json", encoding="utf-8") as f:
    data = json.load(f)["elements"]
model = ifcopenshell.open(path)
owner = next(iter(model.by_type("IfcOwnerHistory")), None)
done, absent, trous = 0, [], 0
for guid, item in data.items():
    if not item["pset"]:
        continue
    try:
        entity = model.by_guid(guid)
    except RuntimeError:
        if item.get("trou"):
            trous += 1
        else:
            absent.append(guid)
        continue
    if "Pset_Custom" not in el.get_psets(entity):
        props = [model.create_entity("IfcPropertySingleValue", Name=k, NominalValue=model.create_entity("IfcText", v)) for k, v in item["pset"].items()]
        pset = model.create_entity("IfcPropertySet", GlobalId=ifcopenshell.guid.new(), OwnerHistory=owner, Name="Pset_Custom", HasProperties=props)
        model.create_entity("IfcRelDefinesByProperties", GlobalId=ifcopenshell.guid.new(), OwnerHistory=owner, RelatedObjects=[entity], RelatingPropertyDefinition=pset)
    done += 1
model.write(path)
print(f"\n  IFC        : {done} éléments décrits dans {path}")
if trous:
    print(f"               {trous} passages libres : simples trous dans l'IFC, leurs liens entre pièces sont dans le graphe")
if absent:
    print(f"  ATTENTION  : {len(absent)} élément(s) d'Archicad absent(s) de l'export IFC")
