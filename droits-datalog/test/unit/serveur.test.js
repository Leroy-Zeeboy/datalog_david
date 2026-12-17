'use strict';
const assert = require('node:assert/strict');
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');
const { start } = require('../../src/server/server');
const { plain } = require('./aide');

// Petit client de test : une connexion, une commande à la fois, une réponse par commande.
async function connect(port, sender) {
  const socket = createConnection(port, '127.0.0.1');
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  socket.write(`${JSON.stringify({ sender, action: 'client-hello' })}\n`);
  await next();
  return {
    send: async command => { socket.write(`${JSON.stringify({ sender, ...command })}\n`); return plain(await next()); },
    raw: async text => { socket.write(`${text}\n`); return plain(await next()); },
    close: () => socket.destroy(),
  };
}

const names = reply => reply.members.map(m => m.name);

describe('Étape 3 : règles branchées sur le serveur TCP', function () {
  let server, port, alice, bob, carol;
  beforeEach(async function () {
    server = await start({ port: 0 });
    port = server.address().port;
    [alice, bob, carol] = await Promise.all([connect(port, 'alice'), connect(port, 'bob'), connect(port, 'carol')]);
  });
  afterEach(function () {
    for (const c of [alice, bob, carol]) c.close();
    server.close();
  });

  const A = 'atelier';
  const denied = { status: 'denied', code: 'not-allowed' };
  const ok = { status: 'ok' };

  it('validation : JSON illisible, sender incohérent, commande inconnue ou incomplète', async function () {
    assert.deepEqual(await bob.raw('{pas du json'), { status: 'invalid-json' });
    assert.deepEqual(await bob.send({ sender: 'alice', action: 'gbroadcast', group: A, msg: 'x' }), { status: 'invalid-request' });
    assert.deepEqual(await bob.send({ action: 'danse', group: A }), { status: 'invalid-request' });
    assert.deepEqual(await bob.send({ action: 'kick', group: A, reason: 'Hors sujet' }), { status: 'invalid-request' });
    assert.deepEqual(await bob.send({ action: 'gbroadcast', group: A }), { status: 'invalid-request' });
    assert.deepEqual(names(await bob.send({ action: 'members', group: A })), ['alice', 'bob']); // rien n'a changé
  });

  it('kick : invalid-request, denied, puis ok ; effets seulement après l\'accord', async function () {
    assert.deepEqual(await bob.send({ action: 'kick', group: A, reason: 'Hors sujet' }), { status: 'invalid-request' });
    assert.deepEqual(await bob.send({ action: 'kick', group: A, dest: 'alice', reason: 'Hors sujet' }), denied);
    assert.deepEqual(names(await alice.send({ action: 'members', group: A })), ['alice', 'bob']);
    assert.deepEqual(await alice.send({ action: 'kick', group: A, dest: 'bob', reason: 'Hors sujet' }), ok);
    assert.deepEqual(names(await alice.send({ action: 'members', group: A })), ['alice']);
    const { events } = await alice.send({ action: 'states', group: A });
    assert.deepEqual(events, [{ type: 'kicked', by: 'alice', user: 'bob', reason: 'Hors sujet' }]);
  });

  it('invitation : Carol refusée, Bob invite, Carol entre, envoie, puis part', async function () {
    assert.deepEqual(await carol.send({ action: 'join', group: A }), denied);
    assert.deepEqual(await bob.send({ action: 'invite', group: A, dest: 'carol' }), ok);
    assert.deepEqual(await bob.send({ action: 'invite', group: A, dest: 'carol' }), denied);
    assert.deepEqual(await carol.send({ action: 'members', group: A }), denied); // toujours extérieure
    assert.deepEqual(await carol.send({ action: 'join', group: A }), ok);
    assert.deepEqual(await carol.send({ action: 'join', group: A }), denied);    // déjà membre
    assert.deepEqual((await carol.send({ action: 'gbroadcast', group: A, msg: 'Salut' })), { status: 'delivered' });
    assert.deepEqual((await carol.send({ action: 'msgs', group: A })).messages, [{ sender: 'carol', msg: 'Salut' }]);
    assert.deepEqual(await carol.send({ action: 'leave', group: A }), ok);
    assert.deepEqual(await carol.send({ action: 'join', group: A }), denied);    // invitation consommée
    const { events } = await alice.send({ action: 'states', group: A });
    assert.deepEqual(events.map(e => e.type), ['invited', 'joined', 'left']);
  });

  it('ban : retire le membre, bloque join même invité ; unban ne réintègre pas', async function () {
    assert.deepEqual(await alice.send({ action: 'ban', group: A, dest: 'bob', reason: 'Règle enfreinte' }), ok);
    assert.deepEqual(names(await alice.send({ action: 'members', group: A })), ['alice']);
    assert.deepEqual(await alice.send({ action: 'invite', group: A, dest: 'bob' }), denied);
    assert.deepEqual(await bob.send({ action: 'join', group: A }), denied);
    assert.deepEqual(await alice.send({ action: 'unban', group: A, dest: 'bob' }), ok);
    assert.deepEqual(names(await alice.send({ action: 'members', group: A })), ['alice']);
    assert.deepEqual(await bob.send({ action: 'join', group: A }), denied);      // plus d'invitation
  });

  it('leave : le propriétaire ne peut pas partir', async function () {
    assert.deepEqual(await alice.send({ action: 'leave', group: A }), denied);
    assert.deepEqual(names(await alice.send({ action: 'members', group: A })), ['alice', 'bob']);
  });

  it('groupes isolés : Bob crée projet, Alice écrit dans atelier mais pas dans projet', async function () {
    assert.deepEqual(await bob.send({ action: 'cgroupe', group: 'projet' }), ok);
    assert.deepEqual(await bob.send({ action: 'cgroupe', group: 'projet' }), denied);
    assert.deepEqual(await alice.send({ action: 'gbroadcast', group: A, msg: 'Bonjour' }), { status: 'delivered' });
    assert.deepEqual(await alice.send({ action: 'gbroadcast', group: 'projet', msg: 'Bonjour' }), denied);
    assert.deepEqual(names(await bob.send({ action: 'members', group: 'projet' })), ['bob']);
    assert.deepEqual((await bob.send({ action: 'msgs', group: 'projet' })).messages, []);
    assert.deepEqual((await bob.send({ action: 'msgs', group: A })).messages, [{ sender: 'alice', msg: 'Bonjour' }]);
  });

  it('consultations refusées à Carol tant qu\'elle est extérieure', async function () {
    for (const action of ['members', 'msgs', 'states']) {
      assert.deepEqual(await carol.send({ action, group: A }), denied);
    }
  });

  it('politique invalide : le serveur ne démarre pas', async function () {
    await assert.rejects(start({ port: 0, source: 'allow(U :- ' }));
  });
});