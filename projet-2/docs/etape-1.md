# Étape 1 — Vérifier la politique annoncée

## Ce qui a été fait
- `src/client/policy-check.js` : `verifyPolicy(hello, publication)` fait quatre contrôles dans l'ordre
  (annonce → SHA-256 → domaine → empreinte du moteur) et dit lequel a échoué.
- `src/client/client.js` : classe `Client` (accueil, chargement de la politique, état « décisions disponibles »).
- `src/client/replay.js` : rejoue `scenario.ndjson` dans le client.
- `test/step1-policy.test.js` : 7 tests (intact, texte modifié, autre texte valide, domaine incomplet, annonce différente, client).

## Lancer
```
npm ci
npm test
npm run --silent scenario > scenario.ndjson
node src/client/replay.js scenario.ndjson
```

## Pourquoi cet ordre ?
| Contrôle | Ce qu'il détecte |
|---|---|
| annonce | policy-ok n'est pas la version annoncée par server-hello |
| sha256 | texte altéré en route (un caractère changé) |
| domaine | vocabulaire incomplet : le moteur refuse de charger les règles |
| empreinte | autre texte valide avec SHA-256 recalculé, mais ancienne annonce |

La confiance dans l'annonce dépend du canal et de l'identité du serveur (limite signalée par l'énoncé).
