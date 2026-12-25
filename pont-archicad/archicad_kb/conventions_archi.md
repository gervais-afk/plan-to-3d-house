# conventions_archi.md — Lot Architecture (`ARC-*`)

Règles pratiques pour la conception et la génération des éléments architecturaux (contexte Cameroun / CEMAC).

## Épaisseurs & hauteurs de référence
- **Murs extérieurs** : l'épaisseur vient du profil du cabinet (`cabinets/*.json`), `0.15 m` pour ArchiCam ; les agglos de 20 restent possibles (`0.20 m` à `0.25 m`, `type: "ext"`).
- **Murs intérieurs / refends (agglos de 15 + enduits)** : `0.15 m` (`type: "int"`).
- **Cloisons légères / salles d'eau** : `0.10 m` à `0.12 m`.
- **Hauteur sous plafond standard** : `2.80 m` (RDC villa), jusqu'à `3.00 m` (standing / R+1).
- **Allèges & ouvertures** :
  - Porte d'entrée : `w = 0.90–1.20 m`, `h = 2.10 m`, `sill = 0.00 m` (`Entrance Door` / `Double Entrance Door`).
  - Porte intérieure : `w = 0.80–0.90 m`, `h = 2.10 m`, `sill = 0.00 m` (`Internal Door`).
  - Fenêtre courante : `w = 1.20 m`, `h = 1.25 m`, `sill = 0.95 m` (`European Tilt-Turn Window` / `Sliding Window`).
  - Vasistas salle d'eau : `w = 0.50–0.60 m`, `h = 0.50 m`, `sill = 1.60 m`.
  - Baie vitrée / terrasse : `w >= 1.80 m`, `h = 2.10–2.20 m`, `sill = 0.00 m` (`Sliding Window`).

## Toitures tropicales
- **4 pentes classique** : pente `22°–26°`, débord `0.65–0.80 m` (protection soleil & pluies battantes).
- **Toiture mixte** : corps principal en 4 pentes (`22°–24°`) + dalle terrasse plate étanchée (`thickness: 0.22 m`) sur le porche ou la véranda.
- **Règle absolue** : suivre le polygone exact des murs extérieurs, jamais une boîte englobante rectangulaire brute.

## Calques cibles (gabarit `.tpl`)
- `ARC-Murs-Ext`, `ARC-Cloisons`, `ARC-Menuiseries`, `ARC-Dalles-Finition`, `ARC-Toiture`, `ARC-Zones`, `ARC-Mobilier`, `ARC-Cotations`.
