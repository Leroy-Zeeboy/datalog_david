'use strict';
// Étape 6 : transformer le diagnostic du moteur en motifs lisibles pour le client.
// Ce module ne connaît ni les sockets ni l'état du serveur : il reçoit la demande,
// les obstacles du moteur et les faits que le demandeur a le droit de connaître.

const MESSAGES = {
  'muted': 'Vous êtes en sourdine dans ce groupe.',
  'send-admins-only': "L'envoi est réservé au propriétaire et aux administrateurs dans ce groupe.",
  'invite-admins-only': "Les invitations sont réservées au propriétaire et aux administrateurs dans ce groupe.",
  'rank-required': 'Il faut un rang supérieur à celui de la cible.',
  'owner-required': 'Seul le propriétaire peut faire cela.',
  'admin-required': 'Il faut être propriétaire ou administrateur du groupe.',
  'owner-cannot-leave': 'Le propriétaire ne peut pas quitter le groupe.',
  'already-member': 'Vous êtes déjà membre de ce groupe.',
  'banned': 'Vous êtes banni de ce groupe.',
  'name-taken': 'Ce nom de groupe est déjà utilisé.',
  'already-muted': 'Cette personne est déjà en sourdine.',
  'not-muted': "Cette personne n'est pas en sourdine.",
  'not-banned': "Cette personne n'est pas bannie.",
  'already-banned': 'Cette personne est déjà bannie.',
  'target-protected': 'Cette personne est propriétaire ou administratrice : elle ne peut pas être bannie.',
  'target-not-member': 'La cible doit être un simple membre.',
  'target-not-admin': 'La cible doit être un administrateur.',
  'target-already-member': 'Cette personne est déjà membre du groupe.',
  'target-banned': 'Cette personne est bannie de ce groupe.',
  'target-already-invited': 'Cette personne est déjà invitée.',
  'self-target': 'Vous ne pouvez pas viser votre propre compte.',
};

// Les faits qu'un demandeur peut connaître : tout le groupe s'il en est membre ;
// sinon seulement ce qui le concerne lui-même (son appartenance, son bannissement,
// son invitation). Les blocages personnels n'y figurent jamais.
function visibleFactsFor(user, group, facts) {
  const isMember = facts.some(f => f.predicate === 'member' && f.terms[0] === group && f.terms[1] === user);
  if (isMember) return facts.filter(f => f.predicate !== 'blocked');
  return facts.filter(f => ['member', 'invited', 'banned'].includes(f.predicate)
    && f.terms[0] === group && f.terms[1] === user);
}

// Rend une liste [{ code, message }], sans doublon. Liste vide : aucun motif précis
// ne peut être communiqué, le serveur garde alors le refus général not-allowed.
function reasonsFor(request, obstacles, visibleFacts) {
  const { user, action, group, dest } = request;
  const same = (terms, expected) => terms.length === expected.length && terms.every((t, i) => t === expected[i]);
  const has = (predicate, ...terms) => visibleFacts.some(f => f.predicate === predicate && same(f.terms, terms));
  const hit = (kind, predicate, ...terms) =>
    obstacles.some(o => o.kind === kind && o.predicate === predicate && same(o.terms, terms));
  const missing = (predicate, ...terms) => hit('positive-no-match', predicate, ...terms);
  const contradicted = (predicate, ...terms) => hit('negative-contradicted', predicate, ...terms);
  const codes = [];
  const add = code => { if (!codes.includes(code)) codes.push(code); };

  if (group === '-') {
    // Commandes personnelles (block, unblock) : seule la cible est en cause.
    if (user === dest && obstacles.some(o => o.kind === 'comparison-false')) add('self-target');
  } else if (!has('member', group, user)) {
    // Personne extérieure : seul ce qui la concerne elle-même peut être dit.
    if (action === 'join' && contradicted('banned', group, user) && has('banned', group, user)) add('banned');
  } else {
    switch (action) {
      case 'gbroadcast':
        if (contradicted('muted', group, user) && has('muted', group, user)) add('muted');
        if (missing('setting', group, 'send', 'all') && has('setting', group, 'send', 'admins')) add('send-admins-only');
        break;
      case 'invite':
        if (has('setting', group, 'invite', 'admins') && !has('role', group, user, 'owner')
          && !has('role', group, user, 'admin')) add('invite-admins-only');
        if (contradicted('member', group, dest)) add('target-already-member');
        if (contradicted('banned', group, dest)) add('target-banned');
        if (contradicted('invited', group, dest)) add('target-already-invited');
        break;
      case 'kick':
        if (missing('above', group, user, dest)) add('rank-required');
        break;
      case 'mute':
        if (missing('above', group, user, dest)) add('rank-required');
        if (contradicted('muted', group, dest) && has('muted', group, dest)) add('already-muted');
        break;
      case 'promote':
      case 'demote':
        if (missing('role', group, user, 'owner')) add('owner-required');
        if (action === 'promote' && missing('role', group, dest, 'member')) add('target-not-member');
        if (action === 'demote' && missing('role', group, dest, 'admin')) add('target-not-admin');
        break;
      case 'ban':
        if (missing('role', group, user, 'owner')) add('owner-required');
        if (contradicted('role', group, dest, 'owner') || contradicted('role', group, dest, 'admin')) add('target-protected');
        if (contradicted('banned', group, dest)) add('already-banned');
        break;
      case 'unban':
      case 'unmute':
      case 'set':
        if (missing('group_admin', group, user)) add('admin-required');
        if (action === 'unban' && missing('banned', group, dest)) add('not-banned');
        if (action === 'unmute' && missing('muted', group, dest)) add('not-muted');
        break;
      case 'leave':
        if (contradicted('role', group, user, 'owner')) add('owner-cannot-leave');
        break;
      case 'join':
        if (contradicted('member', group, user)) add('already-member');
        break;
      case 'cgroupe':
        if (contradicted('group', group)) add('name-taken');
        break;
      default:
        break;
    }
  }
  return codes.map(code => ({ code, message: MESSAGES[code] }));
}

module.exports = { reasonsFor, visibleFactsFor, MESSAGES };