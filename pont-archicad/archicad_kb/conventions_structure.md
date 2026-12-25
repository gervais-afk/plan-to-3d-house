# conventions_structure.md — Lot Structure (`STR-*`)

Règles de **pré-implantation géométrique uniquement** (contexte Cameroun / béton armé local).
> ⚠️ **Avertissement obligatoire** : les sections, dosages (ex. `350 kg/m³`), enrobages et armatures ne sont **jamais** dimensionnés par l'IA. Ils doivent être calculés et validés par un ingénieur structure avec une étude de sol.

## Sections courantes de pré-dimensionnement (cohérentes avec `js/costEstimate.js`)
- **Semelles isolées / filantes** (niveau fondation uniquement) : `0.60 × 0.25 m` (murs extérieurs porteurs).
- **Poteaux BA** : `0.20 × 0.20 m` (ou `0.15 × 0.20 m` selon projet).
- **Chaînages / poutres courantes** : `0.20 × 0.20 m` (chaînages) / `0.20 × 0.40 m` (poutres porteuses courantes).
- **Dalle porteuse / plancher** : `0.16 m` à `0.20 m`.

## Règles d'implantation déterministes
1. **Un seul point d'origine** : `(0, 0, 0)` strictement partagé avec le lot `ARC-*`.
2. **Poteaux** : ancrés aux nœuds d'intersection non colinéaires (L, T, X) de la trame ou des murs porteurs. Pas de poteau sur une simple subdivision droite.
3. **Continuité verticale** : en R+1, vérifier l'alignement vertical des poteaux et trémies d'escalier entre le niveau `0` et le niveau `1` (`js/multiLevelAlign.js`).
4. **Poutres** : relient exactement deux axes de poteaux consécutifs.

## Calques cibles (gabarit `.tpl`)
- `STR-Fondations`, `STR-Poteaux`, `STR-Poutres`, `STR-Voiles`, `STR-Dalles`, `STR-Axes`.
- Utiliser une combinaison de calques **Coffrage / Structure** masquant les cloisons non porteuses, enduits et mobilier.
