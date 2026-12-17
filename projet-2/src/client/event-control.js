'use strict';

const { factsForEngine, explainRefusal } = require('./why');

const EVENT_COMMANDS = { muted: 'mute', kicked: 'kick' };


function controlEvent(policy, edbPredicates, copyBefore, event) {
  const action = EVENT_COMMANDS[event.type];
  if (!action) return { status: 'unchecked' };

  const request = { user: event.by, action, group: event.group, dest: event.dest };
  const facts = factsForEngine(copyBefore.facts, edbPredicates);
  const decision = policy.decide(request, facts);

  if (decision.allowed) return { status: 'allowed' };
  return { status: 'refused', reason: explainRefusal(request, event.by, decision.obstacles, event.by) };
}

module.exports = { controlEvent, EVENT_COMMANDS };
