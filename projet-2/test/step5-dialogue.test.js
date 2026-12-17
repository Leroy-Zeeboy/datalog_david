'use strict';
// Tests de l'étape 5 : de vrais clients (Session + socket TCP) face au serveur interactif.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createChatServer } = require('../src/server/chat-server');
const { connectClient } = require('../src/client/connection');
const { waitFor } = require('../testlib/helpers');

// Connecte un client et attend qu'il ait sa copie initiale (ou le refus du serveur).
async function connect(server, name, groups = ['atelier']) {
  const reports = [];
  const connection = connectClient({ port: server.port, name, groups, onReport: (r) => reports.push(r) });
  const types = (type) => reports.filter((r) => r.type === type);
  await waitFor(() => types('snapshot-loaded').length + types('snapshot-denied').length > 0, `copie initiale de ${name}`);
  return { ...connection, reports, types };
}
async function withServer(body) {
  const server = await createChatServer();
  try { await body(server); } finally { await server.close(); }
}
const names = (client) => client.groups.get('atelier').facts.filter((f) => f.predicate === 'member').map((f) => f.terms[1]);

test('le dialogue s’enchaîne seul : politique vérifiée, puis copie du groupe à la révision 1', () => withServer(async (server) => {
  const bob = await connect(server, 'bob');
  try {
    assert.deepEqual(bob.reports.slice(0, 3).map((r) => r.type), ['hello', 'policy-loaded', 'snapshot-loaded']);
    assert.equal(bob.client.groups.get('atelier').revision, 1);
    assert.deepEqual(bob.client.groups.get('atelier').facts, server.publicFacts('atelier'));
    assert.equal(bob.client.why('why;gbroadcast;atelier').text, 'Autorisé (révision 1)');
  } finally { await bob.close(); }
}));

test('Alice met Bob en sourdine : l’événement arrive, la copie de Bob passe à la révision 2 et why refuse', () => withServer(async (server) => {
  const bob = await connect(server, 'bob');
  const alice = await connect(server, 'alice');
  try {
    alice.client.request('mute', { group: 'atelier', dest: 'bob' });
    await waitFor(() => bob.types('event-applied').length === 1, 'événement muted chez Bob');
    assert.equal(bob.types('event-applied')[0].verified, true);
    assert.equal(bob.client.groups.get('atelier').revision, 2);
    assert.match(bob.client.why('why;gbroadcast;atelier').text, /^Refusé \(révision 2\).*sourdine/);

    // Le serveur confirme avec son état réel.
    bob.client.request('gbroadcast', { group: 'atelier', msg: 'Bonjour' });
    await waitFor(() => bob.types('server-reply').length === 1, 'réponse du serveur à Bob');
    assert.equal(bob.types('server-reply')[0].reply.action, 'denied');
  } finally { await bob.close(); await alice.close(); }
}));

test('why ne génère aucun envoi ; la publication réelle tient compte du blocage privé de Carol', () => withServer(async (server) => {
  const bob = await connect(server, 'bob');
  const alice = await connect(server, 'alice');
  try {
    let written = 0;
    const write = bob.socket.write.bind(bob.socket);
    bob.socket.write = (...args) => { written += 1; return write(...args); };
    bob.client.why('why;gbroadcast;atelier'); bob.client.why('why;kick;atelier;carol'); bob.client.why('why;deliver;atelier');
    assert.equal(written, 0);

    // why prédit le droit de publier (autorisé) ; la remise exclut Carol, qui a bloqué Bob (donnée privée).
    assert.equal(bob.client.why('why;gbroadcast;atelier').allowed, true);
    bob.client.request('gbroadcast', { group: 'atelier', msg: 'Bonjour' });
    await waitFor(() => bob.types('server-reply').length === 1, 'réponse du serveur');
    assert.deepEqual(bob.types('server-reply')[0].reply.delivered, ['alice']);
    await waitFor(() => alice.types('chat-message').length === 1, 'message reçu par Alice');
    assert.equal(alice.types('chat-message')[0].text, 'Bonjour');
  } finally { await bob.close(); await alice.close(); }
}));

test('notification incohérente : signalée, puis la session redemande facts et reprend depuis l’instantané du serveur', () => withServer(async (server) => {
  const bob = await connect(server, 'bob');
  try {
    server.injectEvent('atelier', { revision: 2, type: 'kicked', by: 'bob', dest: 'carol' }); // le serveur « se trompe »
    await waitFor(() => bob.types('event-inconsistent').length === 1, 'incohérence signalée');
    await waitFor(() => bob.types('snapshot-loaded').length === 2, 'nouvel instantané');
    assert.ok(names(bob.client).includes('carol'));            // Carol est restée membre
    assert.equal(bob.client.groups.get('atelier').revision, 1); // la révision 2 n'a jamais été acceptée
    assert.equal(bob.client.groups.isReady('atelier'), true);   // décisions de nouveau disponibles
    assert.equal(bob.client.resync.size, 0);
  } finally { await bob.close(); }
}));

test('révision manquante, type inconnu et autre empreinte déclenchent une resynchronisation', () => withServer(async (server) => {
  const bob = await connect(server, 'bob');
  try {
    server.injectEvent('atelier', { revision: 9, type: 'muted', by: 'alice', dest: 'bob' });
    await waitFor(() => bob.types('snapshot-loaded').length === 2, 'reprise après un trou');
    assert.equal(bob.types('event-unavailable')[0].status, 'gap');

    server.injectEvent('atelier', { revision: 2, type: 'teleported', by: 'alice', dest: 'bob' });
    await waitFor(() => bob.types('snapshot-loaded').length === 3, 'reprise après un type inconnu');
    assert.equal(bob.types('event-unavailable')[1].status, 'unknown-type');

    server.injectEvent('atelier', { revision: 2, type: 'muted', by: 'alice', dest: 'bob', policy: 'autre-empreinte' });
    await waitFor(() => bob.types('snapshot-loaded').length === 4, 'reprise après une autre empreinte');
    assert.equal(bob.types('event-unavailable')[2].status, 'policy-mismatch');
    assert.equal(bob.client.groups.isReady('atelier'), true);
  } finally { await bob.close(); }
}));

test('un compte extérieur : instantané refusé ; après join, sa copie correspond aux faits publics du serveur', () => withServer(async (server) => {
  const zoe = await connect(server, 'zoe');
  try {
    assert.equal(zoe.types('snapshot-denied').length, 1);
    assert.equal(zoe.client.groups.get('atelier'), null);
    assert.match(zoe.client.why('why;gbroadcast;atelier').text, /^Décision indisponible/);

    zoe.client.request('join', { group: 'atelier' });
    await waitFor(() => zoe.types('server-reply').length === 1, 'entrée dans le groupe');
    zoe.client.request('facts', { group: 'atelier' });
    await waitFor(() => zoe.types('snapshot-loaded').length === 1, 'instantané de Zoe');
    assert.deepEqual(zoe.client.groups.get('atelier').facts, server.publicFacts('atelier'));
    assert.equal(zoe.client.why('why;gbroadcast;atelier').text, 'Autorisé (révision 2)');
  } finally { await zoe.close(); }
}));

test('deux groupes suivis : une exclusion dans atelier laisse la copie de cafe intacte', () => withServer(async (server) => {
  const dave = await connect(server, 'dave', ['cafe']);
  const alice = await connect(server, 'alice', ['atelier']);
  const bob = await connect(server, 'bob', ['atelier']);
  try {
    alice.client.request('kick', { group: 'atelier', dest: 'carol' });
    await waitFor(() => bob.types('event-applied').length === 1, 'exclusion reçue');
    assert.equal(bob.client.groups.get('atelier').revision, 2);
    assert.equal(dave.client.groups.get('cafe').revision, 1);
    assert.deepEqual(dave.client.groups.get('cafe').facts, server.publicFacts('cafe'));
  } finally { await bob.close(); await alice.close(); await dave.close(); }
}));
