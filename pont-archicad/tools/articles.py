#!/usr/bin/env python3
"""Propose un article de la mercuriale pour un élément IFC sans code. Ne modifie jamais la maquette.

Méthode du mémoire (IA neuro-symbolique) :
  1. BM25 : mots communs entre l'élément (type, matériau, calque, étage) et l'article ;
  2. TF-IDF sur des morceaux de mots : tolère les abréviations et les fautes ;
  3. RRF : fusion des deux classements ;
  4. ontologie : un article ne peut aller qu'aux classes IFC prévues dans ontology.jsonld (« articles »).
Aucun prix n'est lu ici. Si l'indice est trop faible, l'outil s'abstient.

  python tools/articles.py <fichier.ifc> --evaluer   compare les méthodes sur une maquette déjà codée
"""
import argparse
import json
import math
import os
import re
import unicodedata
from collections import Counter

import ifcopenshell
import ifcopenshell.util.element as el

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EMPTY = {"", "TBD", "NON_RENSEIGNE"}
K = 60


def plain(text):
    text = unicodedata.normalize("NFD", str(text or ""))
    return "".join(c for c in text if not unicodedata.combining(c)).lower()


def tokens(text):
    return [t for t in re.findall(r"[a-z0-9]+", plain(text)) if len(t) > 1]


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def code_of(psets):
    return next((str(p["Code_Article"]) for p in psets.values() if p.get("Code_Article")), "")


def describe(model, e):
    """Ce que la maquette dit de l'élément, sans son code article ni les données du pont."""
    kind, storey = el.get_type(e), el.get_container(e)
    parts = [e.Name, e.ObjectType, kind and kind.Name, storey and storey.Name]
    parts += [m.Name for m in el.get_materials(e) if hasattr(m, "Name")]
    parts += sorted({layer.Name for layer in el.get_layers(model, e) or []})
    return " ".join(str(p) for p in parts if p)


class Proposer:
    def __init__(self, cabinet=None):
        onto = read_json(os.path.join(ROOT, "archicad_kb", "ontology.jsonld"))
        self.allowed = onto["articles"]
        self.vocabulary = dict(onto["vocabulaire"])
        profile = os.path.join(ROOT, "cabinets", f"{cabinet}.json")
        if cabinet and os.path.exists(profile):
            self.vocabulary.update(read_json(profile).get("vocabulaire", {}))
        items = [i for i in read_json(os.path.join(ROOT, onto["sourceOfTruth"]["articles"]))["items"] if i["kind"] == "ouvrage"]
        self.codes = [i["code"] for i in items]
        self.labels = {i["code"]: i["label"] for i in items}
        self.official = {a.upper(): i["code"] for i in items for a in [i["code"], *i.get("aliases", [])]}
        docs = [plain(i["label"]) for i in items]
        self.docs = [tokens(d) for d in docs]
        self.df = Counter(t for d in self.docs for t in set(d))
        self.avg = sum(map(len, self.docs)) / len(self.docs)
        grams = [self.pieces(d) for d in docs]
        seen = Counter(g for c in grams for g in c)
        self.idf = {g: math.log((1 + len(docs)) / (1 + n)) + 1 for g, n in seen.items()}
        self.vectors = [self.vector(c) for c in grams]

    @staticmethod
    def pieces(text):
        """Morceaux de 3 à 5 lettres de chaque mot, bords compris."""
        return Counter(w[i:i + n] for w in (f" {t} " for t in text.split()) for n in (3, 4, 5) for i in range(max(1, len(w) - n + 1)))

    def vector(self, grams):
        v = {g: n * self.idf[g] for g, n in grams.items() if g in self.idf}
        size = math.sqrt(sum(x * x for x in v.values())) or 1
        return {g: x / size for g, x in v.items()}

    def tfidf(self, query):
        q = self.vector(self.pieces(query))
        return [sum(x * d.get(g, 0) for g, x in q.items()) for d in self.vectors]

    def translate(self, text):
        """Ajoute les mots de la mercuriale à côté des mots du métier (« parpaing » -> « agglos creux »)."""
        text = plain(text)
        extra = [new for old, new in self.vocabulary.items() if re.search(rf"(?<![a-z0-9]){re.escape(plain(old))}(?![a-z0-9])", text)]
        return " ".join([text, *map(plain, extra)])

    def bm25(self, query):
        out = []
        for doc in self.docs:
            tf, s = Counter(doc), 0.0
            for q in set(tokens(query)):
                if q in tf:
                    idf = math.log((len(self.docs) - self.df[q] + 0.5) / (self.df[q] + 0.5) + 1)
                    s += idf * tf[q] * 2.5 / (tf[q] + 1.5 * (0.25 + 0.75 * len(doc) / self.avg))
            out.append(s)
        return out

    def rank(self, text, ifc_class=None, method="complet"):
        """Classement [(code, score, indices)] ; un article sans aucun indice n'est jamais classé."""
        query = self.translate(text) if method in ("vocabulaire", "complet") else plain(text)
        lex, near = self.bm25(query), self.tfidf(query)
        if method == "bm25":
            near = [0.0] * len(lex)
        if method == "tfidf":
            lex = [0.0] * len(near)
        keep = [i for i, c in enumerate(self.codes) if (lex[i] > 0 or near[i] > 0) and (method != "complet" or ifc_class in self.allowed.get(c, []))]
        score = Counter()
        for scores in (lex, near):
            for r, i in enumerate(sorted((i for i in keep if scores[i] > 0), key=lambda i: (-scores[i], self.codes[i])), 1):
                score[i] += 1 / (K + r)
        return [(self.codes[i], s, lex[i]) for i, s in sorted(score.items(), key=lambda x: (-x[1], self.codes[x[0]]))]

    def propose(self, text, ifc_class):
        """Meilleur article, avec sa confiance. None = abstention, à décider par un humain."""
        possible = [c for c in self.codes if ifc_class in self.allowed.get(c, [])]
        ranked = self.rank(text, ifc_class)
        if not ranked and len(possible) == 1:  # aucun mot commun : seul le type d'élément désigne l'article
            return {"article": possible[0], "libelle": self.labels[possible[0]], "confiance": "faible", "autres": []}
        if not ranked:
            return None
        code, _, lexical = ranked[0]
        others = [x[2] for x in ranked[1:]]
        if lexical <= 0 and len(possible) > 1:
            return None
        sure = lexical > 1.3 * max(others, default=0)
        return {"article": code, "libelle": self.labels[code], "confiance": "bonne" if sure else "faible", "autres": [x[0] for x in ranked[1:3]]}


def evaluate(path):
    model, p = ifcopenshell.open(path), Proposer()
    cases, unknown = [], Counter()
    for e in model.by_type("IfcElement"):
        code = code_of(el.get_psets(e)).upper()
        if e.is_a("IfcOpeningElement") or code in EMPTY:
            continue
        if code in p.official:
            cases.append((e.is_a(), describe(model, e), p.official[code], code))
        else:
            unknown[code] += 1
    if not cases:
        raise SystemExit("Aucun élément codé reconnu par la mercuriale : évaluation impossible.")
    groups = {(c, code) for c, _, _, code in cases}
    print(f"\n  Référence  : {len(cases)} éléments, {len(groups)} sortes ; {sum(unknown.values())} éléments écartés ({len(unknown)} codes absents de la mercuriale)")
    majority = {c: Counter(g for k, _, g, _ in cases if k == c).most_common(1)[0][0] for c, *_ in cases}

    def show(name, good):
        by = {}
        for (c, _, _, code), ok in zip(cases, good):
            by.setdefault((c, code), []).append(ok)
        kinds = sum(sum(v) / len(v) for v in by.values()) / len(by)
        print(f"    {name:<40} {100 * sum(good) / len(good):5.1f} %  {100 * kinds:5.1f} %")
        return by

    print(f"    {'':<40} éléments  sortes")
    show("Réponse la plus fréquente par classe", [majority[c] == g for c, _, g, _ in cases])
    for name, method in (("BM25 seul", "bm25"), ("TF-IDF seul", "tfidf"), ("BM25 + TF-IDF (RRF)", "rrf"), ("+ vocabulaire du métier", "vocabulaire"), ("+ ontologie (méthode du pont)", "complet")):
        good = []
        for c, text, g, _ in cases:
            r = p.rank(text, c, method)
            good.append(bool(r) and r[0][0] == g)
        by = show(name, good)
    answers = [(p.propose(t, c), g) for c, t, g, _ in cases]
    sure = [(a, g) for a, g in answers if a and a["confiance"] == "bonne"]
    print(f"  Confiance bonne : {len(sure)} réponses, {sum(a['article'] == g for a, g in sure)} justes ; abstentions : {sum(a is None for a, _ in answers)}")
    wrong = [f"{c} {code}" for (c, code), v in by.items() if not all(v)]
    if wrong:
        print("  Erreurs restantes : " + ", ".join(sorted(wrong)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("ifc")
    parser.add_argument("--evaluer", action="store_true", required=True)
    evaluate(parser.parse_args().ifc)
