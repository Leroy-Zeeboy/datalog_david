'use strict';

const { verifyPolicy } = require('./policy-check');
const { GroupStore } = require('./group-store');
const { answerWhy } = require('./why');
const { controlEvent } = require('./event-control');

class Client {
  
  constructor({ send = () => {} } = {}) {
    this.send = send;
    this.reset();
  }

  reset() {
    if (this.policy) this.policy.close();
    this.name = null;      
    this.announced = null; 
    this.domain = null;  
    this.policy = null;  
    this.edbPredicates = new Set();
    this.groups = new GroupStore(); 
    this.resync = new Set();       
  }

  // Les décisions locales ne sont possibles qu'avec une politique vérifiée.
  get decisionsAvailable() {
    return this.policy !== null;
  }

  async handle(message) {
    switch (message.action) {
      case 'server-hello': return this.onHello(message);
      case 'policy-ok': return this.onPolicy(message);
      case 'facts-ok': return this.onSnapshot(message);
      case 'event': return this.onEvent(message);
      case 'facts-denied': return { type: 'snapshot-denied', code: message.code };
      case 'message': return { type: 'chat-message', sender: message.sender, group: message.group, text: message.msg };
      case 'done': case 'denied': return { type: 'server-reply', reply: message };
      case 'error': return { type: 'server-error', code: message.code };
      default: return { type: 'ignored', action: message.action, message };
    }
  }

  onHello(hello) {
    this.reset();
    this.name = hello.sender;
    this.announced = hello.policy ?? null;
    return { type: 'hello', name: this.name, announced: this.announced };
  }

  async onPolicy(publication) {
    if (!this.announced) {
      return { type: 'policy-rejected', failed: 'annonce', reason: 'policy-ok reçu sans annonce préalable.' };
    }
    const result = await verifyPolicy({ policy: this.announced }, publication);
    if (this.policy) { this.policy.close(); this.policy = null; } // l'ancienne politique n'est plus valable
    if (!result.ok) {
      return { type: 'policy-rejected', failed: result.failed, reason: result.reason };
    }
    this.policy = result.policy;
    // Faits que l'on pourra fournir au moteur : ceux déclarés « edb », sauf `request` que le moteur reçoit à part.
    this.edbPredicates = new Set(publication.domain.predicates
      .filter(([, , kind]) => kind === 'edb').map(([name]) => name));
    this.edbPredicates.delete('request');
    this.domain = publication.domain;
    return { type: 'policy-loaded', id: result.policy.id, fingerprint: result.policy.fingerprint };
  }

  // Instantané : il faut une politique vérifiée, et l'instantané doit être fait avec CETTE politique.
  onSnapshot(snapshot) {
    if (!this.policy) {
      return { type: 'snapshot-rejected', group: snapshot.group, reason: 'politique non vérifiée' };
    }
    if (snapshot.policy !== this.policy.fingerprint) {
      return { type: 'snapshot-rejected', group: snapshot.group, reason: "empreinte différente de la politique chargée" };
    }
    const done = this.groups.applySnapshot(snapshot);
    this.resync.delete(snapshot.group); // la copie est de nouveau à jour
    return { type: 'snapshot-loaded', group: done.group, revision: done.revision };
  }

  
  onEvent(event) {
    const order = this.groups.checkOrder(event);

    if (order.status === 'duplicate' || order.status === 'no-snapshot' || order.status === 'suspended') {
      return { type: 'event-ignored', event, status: order.status };
    }
    if (order.status !== 'next') {
      this.resync.add(event.group);
      return { type: 'event-unavailable', event, status: order.status, resync: event.group };
    }

    
    const verdict = this.policy
      ? controlEvent(this.policy, this.edbPredicates, this.groups.get(event.group), event)
      : { status: 'unavailable' };

    if (verdict.status === 'unavailable') {
      this.resync.add(event.group);
      return { type: 'event-unavailable', event, status: 'no-policy', resync: event.group };
    }
    if (verdict.status === 'refused') {
      this.groups.suspend(event.group, 'inconsistent');
      this.resync.add(event.group);
      return { type: 'event-inconsistent', event, reason: verdict.reason, resync: event.group };
    }
    this.groups.commit(event);
    return { type: 'event-applied', event, status: 'applied', verified: verdict.status === 'allowed' };
  }

  
  request(action, fields = {}) {
    if (!this.send) throw new Error("aucune fonction d'envoi n'est branchée");
    if (!this.name) throw new Error("le nom n'a pas été confirmé par server-hello");
    this.send(JSON.stringify({ sender: this.name, action, ...fields }));
  }

  why(line) {
    return answerWhy(this, line);
  }

  close() {
    this.reset();
  }
}

module.exports = { Client };
