'use strict';

const { applyTransition, isKnownType } = require('../common/transitions');
const { PRIVATE_PREDICATES } = require('../common/policy/domain');



class GroupStore {é

  constructor() {
    this.groups = new Map(); 
  }

  get(group) {
    return this.groups.get(group) ?? null;
  }

  
  isReady(group) {
    const copy = this.get(group);
    return copy !== null && copy.suspended === null;
  }

  
  applySnapshot(snapshot) {
    const facts = snapshot.facts
      .filter((f) => !PRIVATE_PREDICATES.has(f.predicate))
      .map((f) => ({ predicate: f.predicate, terms: [...f.terms] })); // copie : on ne garde pas l'objet reçu
    this.groups.set(snapshot.group, {
      revision: snapshot.revision,
      policy: snapshot.policy,
      facts,
      suspended: null,
    });
    return { status: 'applied', group: snapshot.group, revision: snapshot.revision };
  }

  
  checkOrder(event) {
    const copy = this.get(event.group);
    if (!copy) return { status: 'no-snapshot' };
    if (copy.suspended) return { status: 'suspended', reason: copy.suspended };
    if (event.policy !== copy.policy) return this.suspend(event.group, 'policy-mismatch');
    if (event.revision <= copy.revision) return { status: 'duplicate' };
    if (event.revision > copy.revision + 1) return this.suspend(event.group, 'gap');
    if (!isKnownType(event.type)) return this.suspend(event.group, 'unknown-type');
    return { status: 'next' };
  }

  suspend(group, reason) {
    this.get(group).suspended = reason;
    return { status: reason };
  }

 
  commit(event) {
    const copy = this.get(event.group);
    copy.facts = applyTransition(copy.facts, event);
    copy.revision = event.revision;
    return { status: 'applied', group: event.group, revision: event.revision };
  }

  
  apply(event) {
    const order = this.checkOrder(event);
    return order.status === 'next' ? this.commit(event) : order;
  }
}

module.exports = { GroupStore };
