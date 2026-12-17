'use strict';
// État des groupes et description de cet état pour le moteur Datalog.

function newGroup(owner, members = [owner]) {
  // roles : un seul rôle par membre (owner, admin ou member).
  const roles = new Map(members.map(user => [user, user === owner ? 'owner' : 'member']));
  return {
    members: new Set(members),
    roles,
    muted: new Set(),
    // Une seule valeur par réglage et par groupe.
    settings: { join: 'invite', send: 'all', invite: 'all' },
    invited: new Set(),
    banned: new Set(),
    messages: [],
    events: [],
  };
}

function createGroups() {
  const groups = new Map();
  groups.set('atelier', newGroup('alice', ['alice', 'bob']));
  return groups;
}

// Crée un groupe : le demandeur en est le premier membre et le propriétaire.
// Refuse si le nom est déjà pris (le groupe existant reste intact).
function createGroup(groups, name, owner) {
  if (groups.has(name)) return false;
  groups.set(name, newGroup(owner));
  return true;
}

// Retire un membre et tout ce qui lui est propre dans ce groupe (rôle, sourdine).
function removeMember(group, user) {
  group.members.delete(user);
  group.roles.delete(user);
  group.muted.delete(user);
}

// Les faits (EDB) d'un seul groupe. Groupe inconnu : aucun fait.
function factsFor(name, groups) {
  const group = groups.get(name);
  if (!group) return [];
  return [
    { predicate: 'group', terms: [name] },
    ...[...group.members].map(user => ({
      predicate: 'member', terms: [name, user],
    })),
    ...[...group.members].map(user => ({
      predicate: 'role', terms: [name, user, group.roles.get(user) ?? 'member'],
    })),
    ...[...group.muted].filter(user => group.members.has(user))
      .map(user => ({ predicate: 'muted', terms: [name, user] })),
    ...Object.entries(group.settings).map(([key, value]) => ({
      predicate: 'setting', terms: [name, key, value],
    })),
    ...[...group.invited].map(user => ({ predicate: 'invited', terms: [name, user] })),
    ...[...group.banned].map(user => ({ predicate: 'banned', terms: [name, user] })),
  ];
}

// Blocages qui visent l'expéditeur : blocked(bloqueur, expéditeur).
// blocks : Map bloqueur -> Set des comptes qu'il a bloqués (préférences privées).
function blockFacts(sender, blocks) {
  return [...blocks]
    .filter(([, blocked]) => blocked.has(sender))
    .map(([blocker]) => ({ predicate: 'blocked', terms: [blocker, sender] }));
}

module.exports = { newGroup, createGroups, createGroup, removeMember, factsFor, blockFacts };