'use strict';

const { Client } = require('./client');

class Session {
  constructor({ send, groups = ['atelier'] }) {
    this.sendLine = send;
    this.groups = groups;     
    this.pending = new Set();  
    this.client = new Client({ send });
  }

  start(name) {
    this.sendLine(JSON.stringify({ sender: name, action: 'client-hello' }));
  }

  requestFacts(group) {
    if (this.pending.has(group)) return; 
    this.pending.add(group);
    this.client.request('facts', { group });
  }

  async receive(message) {
    const report = await this.client.handle(message);
    switch (report.type) {
      case 'hello': this.client.request('policy'); break;
      case 'policy-loaded': this.groups.forEach((group) => this.requestFacts(group)); break;
      case 'snapshot-loaded': this.pending.delete(report.group); break;
      case 'snapshot-rejected': this.pending.delete(report.group); break;
      case 'snapshot-denied': this.pending.clear(); break;
      default: if (report.resync) this.requestFacts(report.resync);
    }
    return report;
  }

  close() { this.client.close(); }
}

module.exports = { Session };
