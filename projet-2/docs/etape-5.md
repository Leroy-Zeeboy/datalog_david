# Étape 5 — Faire répondre le serveur aux commandes (dialogue TCP réel)

## Ce qui a été fait
- `src/common/ndjson.js` : `LineReader`, le **cadrage** des messages (une ligne = un message JSON). Il garde la ligne
  incomplète, rend plusieurs lignes reçues ensemble, absorbe `\r\n`, et ne casse pas un caractère accentué coupé entre deux paquets.
- `src/server/chat-server.js` : le serveur interactif. Il attend `client-hello`, lie le nom à la connexion, contrôle `sender`
  sur chaque commande, répond à `policy` et `facts`, traite `mute`, `kick`, `gbroadcast`, `join`, et envoie les `event` aux membres connectés.
- `src/common/policy/chat.dl` + `domain.js` : règle de consultation `allow(U, "facts", G, "-") :- … member(G, U).` et atome `facts`.
- `src/common/transitions.js` : les transitions de l'étape 2, maintenant **partagées** par le client et le serveur.
- `src/client/session.js` : enchaîne le dialogue (hello → policy → facts) et redemande `facts` sur la même connexion après un trou,
  une incohérence, un type inconnu ou une autre empreinte.
- `src/client/connection.js` : branche une session sur une socket. `src/client/net-client.js` : le terminal interactif.
- Tests : `step5-framing` (7), `step5-server` (7), `step5-dialogue` (7).

## Le dialogue
```
C → S {"sender":"bob","action":"client-hello"}
S → C server-hello            (politique annoncée)
C → S {"sender":"bob","action":"policy"}       S → C policy-ok
C → S {"sender":"bob","action":"facts","group":"atelier"}       S → C facts-ok  |  facts-denied
S → C event                   (à chaque changement public, pour les membres connectés)
```

## Lancer une démonstration
```
npm run chat-server                   # terminal 1 (port 7013, variable PORT)
npm run chat-client -- bob            # terminal 2
npm run chat-client -- alice          # terminal 3
```
Commandes du terminal : `why;gbroadcast;atelier`, `say;atelier;Bonjour`, `mute;atelier;bob`, `kick;atelier;carol`,
`join;cafe`, `facts;atelier`, `quit`. Essayez : Alice tape `mute;atelier;bob`, puis Bob tape `why;gbroadcast;atelier`.

## Données publiques et privées
Le serveur garde `blocked(carol, bob)` (Carol a bloqué Bob). Cette donnée sert à la remise réelle des messages mais n'est jamais
dans un instantané. Conséquence visible : `why` autorise Bob à publier, mais son message n'est remis qu'à Alice.

## Choix à connaître
- `join` est un service de démonstration **hors politique** (le projet n'impose pas de règle d'entrée) ; il permet de tester l'accès d'un compte extérieur.
- Un groupe inconnu et un groupe interdit reçoivent le même `facts-denied`, pour ne pas révéler l'existence d'un groupe.
- `server.injectEvent` (réservé aux tests) simule un serveur qui se trompe, pour vérifier la détection d'incohérence et la reprise.
