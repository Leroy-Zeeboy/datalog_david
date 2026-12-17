'use strict';

const net = require('node:net');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Policy } = require('../common/policy/policy');
const { DOMAIN, PRIVATE_PREDICATES } = require('../common/policy/domain');
const { LineReader, encode } = require('../common/ndjson');
const { applyTransition, fact } = require('../common/transitions');

const POLICY_FILE = join(__dirname, '../common/policy/chat.dl');
const NAME_FORMAT = /^[A-Za-z0-9_-]{1,32}$/;
const EDB = new Set(DOMAIN.predicates.filter(([, , kind]) => kind === 'edb').map(([name]) => name));
EDB.delete('request'); 

function initialGroups() {
  return new Map([
    ['atelier', { revision: 1, facts: [
      fact('member', 'atelier', 'alice'), fact('member', 'atelier', 'bob'), fact('member', 'atelier', 'carol'),
      fact('role', 'atelier', 'alice', 'owner'),
      fact('blocked', 'carol', 'bob'),
    ] }],
    ['cafe', { revision: 1, facts: [
      fact('member', 'cafe', 'dave'), fact('member', 'cafe', 'eve'), fact('role', 'cafe', 'dave', 'owner'),
    ] }],
  ]);
}

async function createChatServer({ host = '127.0.0.1', port = 0 } = {}) {
  const source = await readFile(POLICY_FILE, 'utf8');
  const policy = await Policy.load(DOMAIN, source);
  const groups = initialGroups();
  const online = new Map(); 
  const sockets = new Set();

  const send = (socket, message) => { if (!socket.destroyed) socket.write(encode(message)); };
  const error = (socket, code) => send(socket, { action: 'error', code });
  const sendTo = (names, message) => {
    for (const name of new Set(names)) for (const socket of online.get(name) ?? []) send(socket, message);
  };

  const membersOf = (group) => (groups.get(group)?.facts ?? [])
    .filter((f) => f.predicate === 'member').map((f) => f.terms[1]);
  const publicFacts = (group) => groups.get(group).facts
    .filter((f) => !PRIVATE_PREDICATES.has(f.predicate))
    .map((f) => ({ predicate: f.predicate, terms: [...f.terms] }));

  function decide(user, action, group, dest = '-') {
    const facts = (groups.get(group)?.facts ?? []).filter((f) => EDB.has(f.predicate));
    return policy.decide({ user, action, group, dest }, facts);
  }

  function change(group, type, by, dest, audience) {
    const g = groups.get(group);
    const event = { action: 'event', group, revision: g.revision + 1, policy: policy.fingerprint, type, by };
    if (dest) event.dest = dest;
    g.facts = applyTransition(g.facts, event);
    g.revision = event.revision;
    sendTo(audience, event);
    return event;
  }

  const handlers = {
    policy(socket) {
      send(socket, { action: 'policy-ok', id: policy.id, fingerprint: policy.fingerprint, sha256: policy.sha256, source: policy.source, domain: DOMAIN });
    },

    facts(socket, name, msg) {
     
      if (!groups.has(msg.group) || !decide(name, 'facts', msg.group).allowed) {
        return send(socket, { action: 'facts-denied', status: 'denied', code: 'not-allowed' });
      }
      send(socket, { action: 'facts-ok', group: msg.group, revision: groups.get(msg.group).revision, policy: policy.fingerprint, facts: publicFacts(msg.group) });
    },

    mute: (socket, name, msg) => moderate(socket, name, msg, 'mute', 'muted'),
    kick: (socket, name, msg) => moderate(socket, name, msg, 'kick', 'kicked'),

    gbroadcast(socket, name, msg) {
      const decision = decide(name, 'gbroadcast', msg.group);
      if (!decision.allowed) return send(socket, { action: 'denied', command: 'gbroadcast', group: msg.group, code: 'not-allowed' });
      sendTo(decision.recipients, { action: 'message', sender: name, group: msg.group, msg: msg.msg });
      send(socket, { action: 'done', command: 'gbroadcast', group: msg.group, delivered: decision.recipients });
    },

    join(socket, name, msg) {
      const g = groups.get(msg.group);
      if (!g || membersOf(msg.group).includes(name)) {
        return send(socket, { action: 'denied', command: 'join', group: msg.group, code: 'not-allowed' });
      }
      const event = change(msg.group, 'joined', name, null, [...membersOf(msg.group), name]);
      send(socket, { action: 'done', command: 'join', group: msg.group, revision: event.revision });
    },
  };

  function moderate(socket, name, msg, command, type) {
    if (typeof msg.dest !== 'string' || !decide(name, command, msg.group, msg.dest).allowed) {
      return send(socket, { action: 'denied', command, group: msg.group, code: 'not-allowed' });
    }
    const event = change(msg.group, type, name, msg.dest, [...membersOf(msg.group), msg.dest]);
    send(socket, { action: 'done', command, group: msg.group, revision: event.revision });
  }

  function handleLine(socket, session, line) {
    let msg;
    try { msg = JSON.parse(line); } catch { return error(socket, 'bad-json'); }
    if (!msg || typeof msg !== 'object' || typeof msg.action !== 'string') return error(socket, 'bad-message');

    if (msg.action === 'client-hello') {
      if (session.name) return error(socket, 'already-introduced');
      if (typeof msg.sender !== 'string' || !NAME_FORMAT.test(msg.sender)) return error(socket, 'bad-name');
      session.name = msg.sender;
      if (!online.has(msg.sender)) online.set(msg.sender, new Set());
      online.get(msg.sender).add(socket);
      return send(socket, { sender: msg.sender, action: 'server-hello', msg: `Bienvenue ${msg.sender}`, policy: { id: policy.id, fingerprint: policy.fingerprint } });
    }
    if (!session.name) return error(socket, 'hello-required');      
    if (msg.sender !== session.name) return error(socket, 'sender-mismatch'); 
    if (!Object.hasOwn(handlers, msg.action)) return error(socket, 'unknown-command');
    if (msg.action !== 'policy' && typeof msg.group !== 'string') return error(socket, 'bad-message');
    return handlers[msg.action](socket, session.name, msg);
  }

  const server = net.createServer((socket) => {
    sockets.add(socket);
    const session = { name: null };
    const reader = new LineReader();
    socket.on('error', () => socket.destroy());
    socket.on('data', (chunk) => {
      let lines;
      try { lines = reader.push(chunk); } catch { error(socket, 'line-too-long'); return socket.destroy(); }
      for (const line of lines) handleLine(socket, session, line);
    });
    socket.on('close', () => {
      sockets.delete(socket);
      if (session.name) online.get(session.name)?.delete(socket);
    });
  });
  await new Promise((resolve) => server.listen(port, host, resolve));

  return {
    host,
    port: server.address().port,
    fingerprint: policy.fingerprint,
    publicFacts,
    revision: (group) => groups.get(group).revision,
    
    injectEvent(group, event) {
      sendTo(membersOf(group), { action: 'event', group, policy: policy.fingerprint, ...event });
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
      policy.close();
    },
  };
}

module.exports = { createChatServer };
