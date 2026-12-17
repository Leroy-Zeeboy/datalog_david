'use strict';
// Tests de l'étape 5 : le serveur interactif, avec des sockets brutes.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createChatServer } = require('../src/server/chat-server');
const { waitFor, rawClient } = require('../testlib/helpers');

async function withServer(body) {
  const server = await createChatServer();
  try { await body(server); } finally { await server.close(); }
}

test('le serveur attend client-hello avant d’accueillir, puis policy-ok et facts-ok répondent aux demandes', () => withServer(async (server) => {
  const bob = await rawClient(server.port);
  bob.send({ sender: 'bob', action: 'policy' }); // trop tôt
  await bob.waitFor('error');
  assert.equal(bob.last('error').code, 'hello-required');
  assert.equal(bob.received.some((m) => m.action === 'policy-ok'), false);

  bob.send({ sender: 'bob', action: 'client-hello' });
  await bob.waitFor('server-hello');
  assert.equal(bob.last('server-hello').policy.fingerprint, server.fingerprint);

  bob.send({ sender: 'bob', action: 'policy' });
  await bob.waitFor('policy-ok');
  const policy = bob.last('policy-ok');
  assert.equal(policy.fingerprint, server.fingerprint);
  assert.match(policy.source, /allow\(U, "facts"/); // la règle de consultation est publiée

  bob.send({ sender: 'bob', action: 'facts', group: 'atelier' });
  await bob.waitFor('facts-ok');
  const snapshot = bob.last('facts-ok');
  assert.equal(snapshot.revision, 1);
  assert.deepEqual(snapshot.facts, server.publicFacts('atelier'));
  assert.equal(snapshot.facts.some((f) => f.predicate === 'blocked'), false); // blocage de Carol : privé
  bob.close();
}));

test('une commande avec un autre sender que le nom présenté est rejetée', () => withServer(async (server) => {
  const bob = await rawClient(server.port);
  bob.send({ sender: 'bob', action: 'client-hello' });
  await bob.waitFor('server-hello');
  bob.send({ sender: 'alice', action: 'facts', group: 'atelier' });
  await bob.waitFor('error');
  assert.equal(bob.last('error').code, 'sender-mismatch');
  assert.equal(bob.received.some((m) => m.action === 'facts-ok'), false);
  bob.close();
}));

test('un compte extérieur est refusé sans fait privé ; après son entrée dans le groupe il reçoit l’instantané', () => withServer(async (server) => {
  const zoe = await rawClient(server.port);
  zoe.send({ sender: 'zoe', action: 'client-hello' });
  await zoe.waitFor('server-hello');

  zoe.send({ sender: 'zoe', action: 'facts', group: 'atelier' });
  await zoe.waitFor('facts-denied');
  assert.deepEqual(zoe.last('facts-denied'), { action: 'facts-denied', status: 'denied', code: 'not-allowed' });

  zoe.send({ sender: 'zoe', action: 'join', group: 'atelier' });
  await zoe.waitFor('done');
  zoe.send({ sender: 'zoe', action: 'facts', group: 'atelier' });
  await zoe.waitFor('facts-ok');
  assert.equal(zoe.last('facts-ok').revision, 2);
  assert.deepEqual(zoe.last('facts-ok').facts, server.publicFacts('atelier'));
  assert.ok(zoe.last('facts-ok').facts.some((f) => f.predicate === 'member' && f.terms[1] === 'zoe'));
  zoe.close();
}));

test('un groupe inconnu reçoit le même refus qu’un groupe interdit', () => withServer(async (server) => {
  const bob = await rawClient(server.port);
  bob.send({ sender: 'bob', action: 'client-hello' });
  await bob.waitFor('server-hello');
  bob.send({ sender: 'bob', action: 'facts', group: 'inexistant' });
  await bob.waitFor('facts-denied');
  assert.equal(bob.last('facts-denied').code, 'not-allowed');
  bob.close();
}));

test('une ligne coupée en deux morceaux et deux lignes dans un seul envoi sont bien cadrées', () => withServer(async (server) => {
  const bob = await rawClient(server.port);
  bob.write('{"sender":"bob","act');
  await new Promise((resolve) => setTimeout(resolve, 30)); // le serveur reçoit bien deux paquets séparés
  bob.write('ion":"client-hello"}\n');
  await bob.waitFor('server-hello');

  bob.write('{"sender":"bob","action":"policy"}\n{"sender":"bob","action":"facts","group":"atelier"}\n');
  await waitFor(() => bob.received.length >= 3, 'deux réponses');
  assert.deepEqual(bob.received.slice(1).map((m) => m.action), ['policy-ok', 'facts-ok']); // dans l'ordre des demandes
  bob.close();
}));

test('un JSON illisible reçoit une erreur et la connexion reste utilisable', () => withServer(async (server) => {
  const bob = await rawClient(server.port);
  bob.write('ceci n’est pas du json\n');
  await bob.waitFor('error');
  assert.equal(bob.last('error').code, 'bad-json');
  bob.send({ sender: 'bob', action: 'client-hello' });
  await bob.waitFor('server-hello');
  bob.close();
}));

test('Bob ne peut pas exclure Carol : le serveur refuse et Carol reste membre', () => withServer(async (server) => {
  const bob = await rawClient(server.port);
  bob.send({ sender: 'bob', action: 'client-hello' });
  await bob.waitFor('server-hello');
  bob.send({ sender: 'bob', action: 'kick', group: 'atelier', dest: 'carol' });
  await bob.waitFor('denied');
  assert.equal(bob.last('denied').code, 'not-allowed');
  assert.ok(server.publicFacts('atelier').some((f) => f.predicate === 'member' && f.terms[1] === 'carol'));
  assert.equal(server.revision('atelier'), 1);
  bob.close();
}));
