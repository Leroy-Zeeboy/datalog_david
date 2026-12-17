'use strict';
// Le vocabulaire de la politique : à compléter au fil du projet 1.
// Chaque prédicat est décrit par [nom, nombre de termes, sorte] ; les sortes sont
// 'edb', 'policy-fact', 'idb' et 'query' (voir policy.js).
const DOMAIN = {
  name: 'chat',
  predicates: [
    // Le contrat avec policy.js : ces trois lignes ne changent pas.
    ['request', 4, 'edb'],   // request(utilisateur, action, groupe, cible)
    ['allow', 4, 'query'],   // allow(utilisateur, action, groupe, cible)
    ['deliver', 1, 'query'], // deliver(destinataire)

    // Les faits que votre serveur fournit.
    ['group', 1, 'edb'],     // group(groupe)
    ['member', 2, 'edb'],    // member(groupe, utilisateur)
    ['role', 3, 'edb'],      // role(groupe, utilisateur, rôle)
    ['invited', 2, 'edb'],   // invited(groupe, utilisateur)
    ['banned', 2, 'edb'],    // banned(groupe, utilisateur)
    ['muted', 2, 'edb'],     // muted(groupe, utilisateur)
    ['setting', 3, 'edb'],   // setting(groupe, clé, valeur)
    ['blocked', 2, 'edb'],   // blocked(bloqueur, bloqué) : préférence privée

    // Faits écrits dans chat.dl.
    ['consult', 1, 'policy-fact'],  // consult(action)
    ['rank', 2, 'policy-fact'],     // rank(rôle, niveau)
    ['capacity', 1, 'policy-fact'], // capacity(nombre maximal de membres)

    // Relations déduites par les règles.
    ['above', 3, 'idb'],        // above(groupe, demandeur, cible) : rang strictement supérieur
    ['group_admin', 2, 'idb'],  // group_admin(groupe, utilisateur) : owner ou admin
    ['inviter', 2, 'idb'],      // inviter(groupe, utilisateur) : a le droit d'inviter
    ['size', 2, 'idb'],         // size(groupe, nombre de membres)
    ['has_room', 1, 'idb'],     // has_room(groupe) : il reste de la place
  ],
  // Tous les symboles écrits entre guillemets dans chat.dl doivent figurer ici.
  atoms: ['-', 'gbroadcast', 'cgroupe', 'join', 'leave', 'members', 'msgs', 'states',
    'invite', 'kick', 'ban', 'unban', 'owner', 'admin', 'member',
    'promote', 'demote', 'mute', 'unmute',
    'set', 'send', 'all', 'admins', 'open', 'block', 'unblock'],
};

module.exports = { DOMAIN };