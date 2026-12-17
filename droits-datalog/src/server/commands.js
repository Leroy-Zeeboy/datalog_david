'use strict';
const { createGroup, removeMember, factsFor, blockFacts } = require('./groups');
const { reasonsFor, visibleFactsFor } = require('../common/policy/reasons');

const ACCOUNTS = ['alice', 'bob', 'carol', 'dave'];

// Réglages permis : une clé, et les valeurs acceptées pour cette clé.
const SETTINGS = { join: ['open', 'invite'], send: ['all', 'admins'], invite: ['all', 'admins'] };

const isName = value => typeof value === 'string' && value.trim() !== '' && value !== '-';

// Les effets : exécutés seulement après un accord de la politique.
const ACTIONS = {
  cgroupe: {
    apply: ({ user, input, groups }) => {
      createGroup(groups, input.group, user);
      groups.get(input.group).events.push({ type: 'created', user });
      return { status: 'ok' };
    },
  },
  join: {
    apply: ({ user, group }) => {
      group.members.add(user);
      group.invited.delete(user); // l'invitation est consommée à l'entrée
      group.events.push({ type: 'joined', user });
      return { status: 'ok' };
    },
  },
  leave: {
    apply: ({ user, group }) => {
      removeMember(group, user);
      group.events.push({ type: 'left', user });
      return { status: 'ok' };
    },
  },
  members: {
    apply: ({ group }) => ({
      status: 'ok',
      members: [...group.members].map(name => ({ name, role: group.roles.get(name) ?? 'member' })),
    }),
  },
  msgs: {
    apply: ({ group }) => ({
      status: 'ok',
      messages: group.messages.map(({ sender, msg }) => ({ sender, msg })),
    }),
  },
  states: {
    apply: ({ group }) => ({ status: 'ok', events: group.events.map(e => ({ ...e })) }),
  },
  gbroadcast: {
    needs: ['msg'],
    apply: ({ user, input, group, verdict }) => {
      group.messages.push({ sender: user, msg: input.msg, recipients: verdict.recipients });
      // Pas de count : il révélerait qu'un membre a bloqué l'expéditeur.
      return { status: 'delivered' };
    },
  },
  invite: {
    needs: ['dest'],
    apply: ({ user, input, group }) => {
      group.invited.add(input.dest);
      group.events.push({ type: 'invited', by: user, user: input.dest });
      return { status: 'ok' };
    },
  },
  kick: {
    needs: ['dest', 'reason'],
    apply: ({ user, input, group }) => {
      removeMember(group, input.dest);
      group.events.push({ type: 'kicked', by: user, user: input.dest, reason: input.reason });
      return { status: 'ok' };
    },
  },
  ban: {
    needs: ['dest', 'reason'],
    apply: ({ user, input, group }) => {
      group.banned.add(input.dest);
      removeMember(group, input.dest);
      group.invited.delete(input.dest);
      group.events.push({ type: 'banned', by: user, user: input.dest, reason: input.reason });
      return { status: 'ok' };
    },
  },
  unban: {
    needs: ['dest'],
    apply: ({ user, input, group }) => {
      group.banned.delete(input.dest); // ne rétablit ni l'appartenance ni l'invitation
      group.events.push({ type: 'unbanned', by: user, user: input.dest });
      return { status: 'ok' };
    },
  },
  promote: {
    needs: ['dest'],
    apply: ({ user, input, group }) => {
      group.roles.set(input.dest, 'admin');
      group.events.push({ type: 'promoted', by: user, user: input.dest });
      return { status: 'ok' };
    },
  },
  demote: {
    needs: ['dest'],
    apply: ({ user, input, group }) => {
      group.roles.set(input.dest, 'member');
      group.events.push({ type: 'demoted', by: user, user: input.dest });
      return { status: 'ok' };
    },
  },
  mute: {
    needs: ['dest'],
    apply: ({ user, input, group }) => {
      group.muted.add(input.dest);
      group.events.push({ type: 'muted', by: user, user: input.dest });
      return { status: 'ok' };
    },
  },
  unmute: {
    needs: ['dest'],
    apply: ({ user, input, group }) => {
      group.muted.delete(input.dest);
      group.events.push({ type: 'unmuted', by: user, user: input.dest });
      return { status: 'ok' };
    },
  },
  set: {
    needs: ['key', 'value'],
    // Validation : la valeur doit être permise pour la clé choisie.
    validate: input => Object.hasOwn(SETTINGS, input.key) && SETTINGS[input.key].includes(input.value),
    apply: ({ user, input, group }) => {
      group.settings[input.key] = input.value;
      group.events.push({ type: 'setting', by: user, key: input.key, value: input.value });
      return { status: 'ok' };
    },
  },
  block: {
    noGroup: true,
    needs: ['dest'],
    apply: ({ user, input, blocks }) => {
      if (!blocks.has(user)) blocks.set(user, new Set());
      blocks.get(user).add(input.dest);   // répéter donne le même ok
      return { status: 'ok' };
    },
  },
  unblock: {
    noGroup: true,
    needs: ['dest'],
    apply: ({ user, input, blocks }) => {
      blocks.get(user)?.delete(input.dest);
      return { status: 'ok' };
    },
  },
};

// 1. La demande est-elle bien formée ?
function isWellFormed(user, input) {
  if (!input || typeof input !== 'object' || input.sender !== user) return false;
  if (input.action === 'can') {
    // can : « puis-je ? ». what doit désigner une action de groupe, avec ses propres champs.
    if (typeof input.what !== 'string' || !Object.hasOwn(ACTIONS, input.what) || ACTIONS[input.what].noGroup) return false;
    return isWellFormed(user, { ...input, action: input.what });
  }
  const action = Object.hasOwn(ACTIONS, input.action) ? ACTIONS[input.action] : null;
  if (!action) return false;
  if (!action.noGroup && !isName(input.group)) return false; // block et unblock n'ont pas de groupe
  for (const field of action.needs ?? []) {
    if (field === 'dest') {
      if (!ACCOUNTS.includes(input.dest)) return false;
    } else if (field === 'msg') {
      if (typeof input.msg !== 'string' || !input.msg.trim()) return false;
    } else if (typeof input[field] !== 'string' || !input[field].trim()) return false; // reason, key, value
  }
  return action.validate ? action.validate(input) : true;
}

// 2. Le point de décision unique : commande réelle et can passent par ici.
// Aucun effet : on construit la demande, on décrit le groupe, on interroge le moteur.
function evaluate(user, input, policy, groups, blocks) {
  const action = ACTIONS[input.action];
  const group = action.noGroup ? '-' : input.group;
  const request = { user, action: input.action, group, dest: input.dest ?? '-' };
  const facts = factsFor(group, groups);
  // Pour un envoi, on joint les blocages qui visent l'expéditeur (jamais montrés au client).
  const decisionFacts = input.action === 'gbroadcast' ? [...facts, ...blockFacts(user, blocks)] : facts;
  const verdict = policy.decide(request, decisionFacts);
  return { action, group, request, facts, verdict };
}

// Les motifs que ce demandeur peut connaître (liste vide : refus général).
function reasonsOf({ request, facts, verdict }) {
  const visible = visibleFactsFor(request.user, request.group, facts);
  return reasonsFor(request, verdict.obstacles, visible);
}

// Point d'entrée unique : validation, décision, effet.
// log : fonction facultative ; elle reçoit action, décision et version de la politique
// (les diagnostics internes restent dans le journal, jamais dans la réponse).
function dispatch(user, input, policy, groups, blocks, log = () => {}) {
  const version = { policy: policy.id, fingerprint: policy.fingerprint };
  if (!isWellFormed(user, input)) {
    log({ user, action: input?.action, decision: 'invalid', ...version });
    return { status: 'invalid-request' };
  }

  // can : même décision que la commande réelle, mais aucun effet.
  if (input.action === 'can') {
    const { what, ...rest } = input;
    const e = evaluate(user, { ...rest, action: what }, policy, groups, blocks);
    log({ user, action: `can:${what}`, decision: e.verdict.allowed ? 'allowed' : 'denied', obstacles: e.verdict.obstacles, ...version });
    if (e.verdict.allowed) return { status: 'ok', what, allowed: true };
    return { status: 'ok', what, allowed: false, reasons: reasonsOf(e) };
  }

  const e = evaluate(user, input, policy, groups, blocks);
  log({ user, action: input.action, decision: e.verdict.allowed ? 'allowed' : 'denied', obstacles: e.verdict.obstacles, ...version });
  if (!e.verdict.allowed) {
    const reasons = reasonsOf(e);
    const reply = { status: 'denied', code: 'not-allowed', policy: policy.fingerprint };
    if (reasons.length) reply.reasons = reasons;
    return reply;
  }

  // 3. Que fait le serveur après un accord ?
  const before = groups.get(e.group)?.events.length ?? 0;
  const reply = e.action.apply({
    user, input, verdict: e.verdict, groups, blocks, group: groups.get(e.group),
  });
  // Les événements ajoutés par cette commande portent l'empreinte de la politique qui l'a autorisée.
  groups.get(e.group)?.events.slice(before).forEach(event => { event.policy = policy.fingerprint; });
  return reply;
}

module.exports = { dispatch, ACCOUNTS };