# ESTLC · Cycle 2 · Projet 2 — Vérifier les droits côté client

Client d'une messagerie TCP qui **charge les règles Datalog publiées par le serveur**, garde **une copie des faits du groupe**,
**prédit ses droits en local** (`why`) et **contrôle les événements reçus** avant de modifier sa copie. Le serveur interactif
(étape 5) permet de tester le tout sur un vrai dialogue TCP.

## Prérequis et démarrage
Node.js 22 ou plus récent.
```
npm ci
npm test                                  # 64 tests
npm run --silent scenario > scenario.ndjson
node src/client/replay.js scenario.ndjson --why "why;gbroadcast;atelier"    # rejeu du banc fourni
node src/client/replay.js exemples/etape-3.ndjson                           # exemple : commandes why placées dans le fichier
npm run chat-server                       # serveur interactif (port 7013)
npm run chat-client -- bob                # terminal d'un client (dans un autre terminal)
```

## Ce qui a été réalisé
| Étape | Travail | Fichiers principaux |
|---|---|---|
| 1 | Vérifier la politique annoncée : annonce, SHA-256, domaine, empreinte | `src/client/policy-check.js` |
| 2 | Copie du groupe par instantané et événements ordonnés (doublon, trou, empreinte, type inconnu) | `src/client/group-store.js`, `src/common/transitions.js` |
| 3 | Commande locale `why` : autorisé, refusé avec raison, ou décision indisponible | `src/client/why.js` |
| 4 | Contrôle du droit de l'auteur d'un événement avant application ; signalement des incohérences | `src/client/event-control.js` |
| 5 | Serveur interactif, cadrage des lignes, session client, terminal TCP | `src/server/chat-server.js`, `src/common/ndjson.js`, `src/client/session.js` |

Chaque étape a sa note dans `docs/etape-N.md` et ses tests dans `test/stepN-*.test.js`.

## Organisation
```
scenario.js                    banc de rejeu fourni (génère scenario.ndjson, serveur de rejeu)
src/common/                    partagé client/serveur : politique Datalog, transitions, cadrage NDJSON
  policy/chat.dl, domain.js, policy.js
src/client/
  policy-check.js              étape 1  — vérification de la politique
  group-store.js               étape 2  — une copie par groupe
  why.js                       étape 3  — commande locale why
  event-control.js             étape 4  — contrôle d'un événement
  client.js                    le client : relie toutes les pièces
  session.js, connection.js, net-client.js    étape 5 — dialogue, socket, terminal
  replay.js, format.js         rejeu d'un fichier et affichage
src/server/                    étape 5 — serveur interactif
exemples/                      fichier de rejeu avec des commandes why
test/                          tests par étape ; testlib/ : outils des tests TCP
docs/                          une note par étape
```

## Comment ça fonctionne (en bref)
1. `server-hello` annonce la version des règles ; `policy-ok` apporte le texte. Le client ne les charge qu'après quatre contrôles.
2. `facts-ok` donne l'état du groupe à une révision ; chaque `event` doit être la révision suivante, avec la même empreinte.
3. `why` évalue les règles sur la copie locale, sans rien envoyer. Il dit « indisponible » quand il manque une donnée.
4. À la réception d'un événement, le client évalue le droit de l'auteur **avec la copie d'avant l'événement** : permis → appliqué ;
   refusé → incohérence signalée, copie conservée ; ordre ou version douteux → nouvel instantané demandé (`facts`) sur la même connexion.

## Hypothèses et limites
- `promoted` / `demoted` : le rôle est lu dans `event.role` (à défaut `admin` / aucun rôle) ; le PDF ne précise pas le format.
- La politique ne juge que `mute` et `kick` : les autres types d'événements sont appliqués mais marqués « non vérifiés ».
- Après une incohérence, le groupe est suspendu (décisions indisponibles) jusqu'au prochain instantané.
- La confiance dans l'annonce de la politique dépend du canal TCP, qui n'est ni chiffré ni authentifié ici.
- `join` est un service de démonstration hors politique.
