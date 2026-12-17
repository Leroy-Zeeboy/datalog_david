# Étape 4 — Contrôler un événement reçu

## Ce qui a été fait
- `src/client/event-control.js` : `controlEvent` relie l'événement à la commande d'origine
  (`muted` → `mute`, `kicked` → `kick`) et demande aux règles locales si **l'auteur** (`by`) avait le droit.
  Les champs deviennent : `user = by`, `action`, `group`, `dest`.
- `src/client/client.js` : `onEvent` enchaîne **ordre** (étape 2) puis **droit** (étape 4) avant d'appliquer.
- `src/client/why.js` : `explainRefusal` peut maintenant parler d'une tierce personne (« bob n’est ni propriétaire ni administrateur… »).
- `src/client/replay.js` : affiche les nouveaux signalements.
- `test/step4-events.test.js` : 12 tests.

## Le point clé : évaluer AVANT de modifier
La demande est évaluée avec la copie **antérieure** à l'événement. Si Carol était retirée avant le contrôle,
la règle ne trouverait plus `member(atelier, carol)` et refuserait à tort une exclusion légitime d'Alice.

## Ce que le client rend pour un événement
| Situation | Compte rendu | Copie |
|---|---|---|
| dans l'ordre et permis | `event-applied` (`verified: true`) | avance |
| dans l'ordre mais refusé par les règles | `event-inconsistent` + raison | conservée, révision inchangée, groupe suspendu |
| révision manquante / autre empreinte / type inconnu | `event-unavailable` + `resync` | conservée, groupe suspendu |
| doublon / avant instantané / groupe déjà suspendu | `event-ignored` | inchangée |
| type sans règle (joined, unmuted…) | `event-applied` avec `verified: false` | avance |

Les groupes à resynchroniser sont dans `client.resync`. L'étape 5 enverra `facts` pour ces groupes ;
un nouvel instantané valide retire le groupe de la liste et reprend le suivi.

## Résultat sur le scénario fourni
```
Événement « muted » appliqué (révision 2)
INCOHÉRENCE : « kicked » par bob sur carol refusé par les règles (bob n’est ni propriétaire ni administrateur du groupe) — copie conservée, demandez facts.
```
Carol reste membre et la révision acceptée reste 2.

## Choix à connaître
- Après une incohérence, le groupe est **suspendu** : le client sait que le serveur annonce un état qu'il ne peut pas justifier,
  donc `why` répond « décision indisponible » jusqu'au prochain `facts`.
- Les types d'événements sans règle dans la politique (joined, left, invited, banned, unmuted, promoted…) ne peuvent pas être
  jugés : ils sont appliqués pour garder la copie à jour, mais signalés `verified: false`.
