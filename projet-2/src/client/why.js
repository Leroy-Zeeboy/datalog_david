'use strict';
const LOCAL_ACTIONS = {
  gbroadcast: { needsDest: false },
  kick: { needsDest: true },
  mute: { needsDest: true },
};

const PRIVATE_ACTIONS = new Set(['deliver']);


function parseWhy(line) {
  const [command, action, group, dest] = line.split(';').map((part) => part.trim());
  if (command !== 'why' || !action || !group) {
    return { ok: false, status: 'usage', text: 'Commande incomplète, syntaxe : why;<commande>;<groupe>[;<cible>]' };
  }
  if (PRIVATE_ACTIONS.has(action)) {
    return { ok: false, status: 'unavailable', reason: 'la remise à chaque destinataire dépend de blocages personnels que le client ne connaît pas.' };
  }
  const known = LOCAL_ACTIONS[action];
  if (!known) {
    return { ok: false, status: 'unavailable', reason: `le client ne sait pas évaluer la commande « ${action} ».` };
  }
  if (known.needsDest && !dest) {
    return { ok: false, status: 'unavailable', reason: `il manque la cible (syntaxe : why;${action};${group};<cible>).` };
  }
  return { ok: true, request: { action, group, dest: known.needsDest ? dest : '-' } };
}

function factsForEngine(facts, edbPredicates) {
  return facts.filter((f) => edbPredicates.has(f.predicate));
}

function explainRefusal(request, user, obstacles, actor = null) {
  const { group, dest } = request;
  const same = (o, ...terms) => terms.every((t, i) => o.terms[i] === t);
  const find = (test) => obstacles.some(test);

  if (find((o) => o.kind === 'positive-no-match' && o.predicate === 'member' && same(o, group, user))) {
    return actor ? `${actor} n’est pas membre de ce groupe.` : 'vous n’êtes pas membre de ce groupe.';
  }
  if (find((o) => o.kind === 'negative-contradicted' && o.predicate === 'muted' && same(o, group, user))) {
    return actor ? `${actor} est en sourdine dans ce groupe.` : 'vous êtes en sourdine dans ce groupe.';
  }
  if (find((o) => o.kind === 'positive-no-match' && o.predicate === 'member' && same(o, group, dest))) {
    return `${dest} n’est pas membre de ce groupe.`;
  }
  if (find((o) => o.kind === 'comparison-false')) {
    return actor ? `${actor} ne peut pas viser son propre compte.` : 'vous ne pouvez pas viser vous-même.';
  }
  if (find((o) => o.kind === 'negative-contradicted' && o.predicate === 'role' && same(o, group, dest, 'owner'))) {
    return `${dest} est propriétaire du groupe : on ne peut pas le viser.`;
  }
  if (find((o) => o.kind === 'negative-contradicted' && o.predicate === 'role' && same(o, group, dest, 'admin'))) {
    return `${dest} est administrateur : seul un propriétaire peut le viser.`;
  }
  if (find((o) => o.kind === 'positive-no-match' && o.predicate === 'role' && same(o, group, user))) {
    return actor ? `${actor} n’est ni propriétaire ni administrateur du groupe.` : 'il faut être propriétaire ou administrateur du groupe pour cela.';
  }
  return 'aucune règle de la politique ne permet cette commande.';
}

function formatAnswer({ status, revision, reason }) {
  if (status === 'allowed') return `Autorisé (révision ${revision})`;
  if (status === 'denied') return `Refusé (révision ${revision}) : ${reason}`;
  return `Décision indisponible : ${reason}`;
}

function answerWhy(client, line) {
  const unavailable = (reason) => finish({ status: 'unavailable', reason });

  const parsed = parseWhy(line);
  if (!parsed.ok) return parsed.status === 'usage' ? { status: 'usage', allowed: null, text: parsed.text } : unavailable(parsed.reason);

  const { request } = parsed;
  if (!client.decisionsAvailable) return unavailable('la politique n’est pas vérifiée.');
  if (!client.name) return unavailable('le nom n’a pas été confirmé par server-hello.');
  const copy = client.groups.get(request.group);
  if (!copy) return unavailable(`aucun instantané du groupe ${request.group} (demandez facts).`);
  if (copy.suspended) return unavailable(`la copie du groupe ${request.group} est suspendue (${copy.suspended}) : demandez facts.`);

  const user = client.name;
  const facts = factsForEngine(copy.facts, client.edbPredicates);
  const decision = client.policy.decide({ user, ...request }, facts);

  return finish(decision.allowed
    ? { status: 'allowed', revision: copy.revision }
    : { status: 'denied', revision: copy.revision, reason: explainRefusal(request, user, decision.obstacles) });
}

function finish(result) {
  const allowed = result.status === 'allowed' ? true : result.status === 'denied' ? false : null; // null = pas de décision
  return { ...result, allowed, text: formatAnswer(result) };
}

module.exports = { answerWhy, parseWhy, explainRefusal, factsForEngine, formatAnswer, LOCAL_ACTIONS };
