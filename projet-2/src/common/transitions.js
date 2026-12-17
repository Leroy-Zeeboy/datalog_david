'use strict';


const fact = (predicate, ...terms) => ({ predicate, terms });
const same = (a, b) => a.predicate === b.predicate && a.terms.join('\u0000') === b.terms.join('\u0000');

const add = (facts, f) => (facts.some((x) => same(x, f)) ? facts : [...facts, f]);

const remove = (facts, predicate, prefix) =>
  facts.filter((x) => !(x.predicate === predicate && prefix.every((t, i) => x.terms[i] === t)));


const withoutMember = (facts, g, who) =>
  remove(remove(remove(facts, 'member', [g, who]), 'role', [g, who]), 'muted', [g, who]);

const TRANSITIONS = {
  muted:    (f, e) => add(f, fact('muted', e.group, e.dest)),
  unmuted:  (f, e) => remove(f, 'muted', [e.group, e.dest]),
  joined:   (f, e) => add(remove(f, 'invited', [e.group, e.by]), fact('member', e.group, e.by)),
  left:     (f, e) => withoutMember(f, e.group, e.by),
  kicked:   (f, e) => withoutMember(f, e.group, e.dest),
  invited:  (f, e) => add(f, fact('invited', e.group, e.dest)),
  banned:   (f, e) => add(remove(withoutMember(f, e.group, e.dest), 'invited', [e.group, e.dest]), fact('banned', e.group, e.dest)),
  unbanned: (f, e) => remove(f, 'banned', [e.group, e.dest]),
  
  promoted: (f, e) => add(remove(f, 'role', [e.group, e.dest]), fact('role', e.group, e.dest, e.role ?? 'admin')),
  demoted:  (f, e) => (e.role ? add(remove(f, 'role', [e.group, e.dest]), fact('role', e.group, e.dest, e.role)) : remove(f, 'role', [e.group, e.dest])),
  setting:  (f, e) => add(remove(f, 'setting', [e.group, e.key]), fact('setting', e.group, e.key, e.value)),
};

const isKnownType = (type) => Object.hasOwn(TRANSITIONS, type);

function applyTransition(facts, event) {
  if (!isKnownType(event.type)) throw new Error(`type d'événement inconnu : ${event.type}`);
  return TRANSITIONS[event.type](facts, event);
}

module.exports = { applyTransition, isKnownType, fact };
