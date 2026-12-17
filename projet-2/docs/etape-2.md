# Étape 2 — Construire une copie de l'état du groupe

## Ce qui a été fait
- `src/client/transitions.js` : une table « type d'événement → nouveaux faits » (muted, unmuted, joined, left,
  kicked, invited, banned, unbanned, promoted, demoted, setting). Fonctions pures : l'ancienne liste n'est jamais modifiée.
- `src/client/group-store.js` : `GroupStore`, une copie par groupe (faits, révision, empreinte, état suspendu).
  - `applySnapshot` remplace tout le groupe concerné (et écarte les faits privés `blocked`).
  - `checkOrder` décide si l'événement est le suivant attendu ; `commit` l'applique ; `apply` fait les deux.
- `src/client/client.js` : gère `facts-ok` (exige une politique vérifiée et la même empreinte) et `event`.
- `test/step2-groups.test.js` : 12 tests.

## Règles de décision devant un événement
| Cas | Résultat | Effet sur la copie |
|---|---|---|
| révision = courante + 1 | `applied` | avance |
| révision ≤ courante | `duplicate` | aucun |
| révision > courante + 1 | `gap` | groupe suspendu |
| empreinte différente | `policy-mismatch` | groupe suspendu, état conservé |
| type inconnu | `unknown-type` | groupe suspendu |
| aucun instantané | `no-snapshot` | aucune copie créée |
| groupe suspendu | `suspended` | ignoré jusqu'à un nouvel instantané (facts) |

## Choix à connaître
- `checkOrder` et `commit` sont séparés : l'étape 4 insérera le contrôle du droit entre les deux.
- `promoted`/`demoted` : le PDF ne donne pas le format. Hypothèse : le rôle est dans `event.role` ;
  à défaut `promoted` donne `admin` et `demoted` retire le rôle.
- Les faits `invited`, `banned`, `setting` sont gardés dans la copie, mais ne sont pas dans le vocabulaire
  de la politique : l'étape 3 ne transmettra au moteur que les prédicats déclarés.
- À ce stade, l'exclusion de Carol par Bob est encore appliquée : c'est le travail de l'étape 4.
