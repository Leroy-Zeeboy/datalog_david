# Étape 3 — Interroger les droits côté client (commande locale `why`)

## Ce qui a été fait
- `src/client/why.js` : tout le travail de `why`, en trois petites étapes lisibles :
  1. `parseWhy` lit la ligne `why;commande;groupe[;cible]` ;
  2. `factsForEngine` ne donne au moteur que les faits déclarés dans le vocabulaire (`member`, `role`, `muted`) ;
  3. `explainRefusal` traduit les « obstacles » du moteur en une phrase.
- `src/client/client.js` : méthode `client.why(ligne)`. Le client reçoit une fonction `send` (utilisée à l'étape 5) que `why` n'appelle jamais.
- `src/client/replay.js` : `node src/client/replay.js scenario.ndjson --why "why;gbroadcast;atelier"` pose la question après chaque changement de la copie.
- Tests : `test/step3-why.test.js` et `test/step3-explications.test.js`.

## Les entrées de la décision
| Entrée du moteur | D'où elle vient |
|---|---|
| utilisateur | nom confirmé par `server-hello` |
| action, groupe, cible | la ligne tapée |
| appartenance, rôles, sourdine | la copie du groupe (étape 2) |

## Trois réponses possibles
| Réponse | Exemple |
|---|---|
| Autorisé | `Autorisé (révision 1)` |
| Refusé | `Refusé (révision 2) : vous êtes en sourdine dans ce groupe.` |
| Décision indisponible | pas de politique vérifiée, pas d'instantané, groupe suspendu, cible manquante, commande inconnue, ou `deliver` (dépend des blocages personnels) |

## Comment le refus est expliqué
Le moteur renvoie la liste des conditions qui ont manqué. On choisit la plus parlante dans cet ordre :
non-membre, sourdine, cible non membre, soi-même, cible propriétaire, cible administrateur, rôle insuffisant.
Pour Bob muet, c'est le fait `muted(atelier, bob)` qui contredit la condition `not(muted(...))`.

## Limite assumée
Le client prédit le droit de **publier** (et de modérer) avec les faits publics. Il ne prédit pas la remise à chaque
destinataire : cela dépend des blocages privés, que seul le serveur connaît.
