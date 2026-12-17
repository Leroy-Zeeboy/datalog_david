'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');
const { createGroups, factsFor } = require('../../src/server/groups');
const { start } = require('../../src/server/server');
const { plain } = require('./aide');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const f = (predicate, ...terms) => ({ predicate, terms });

// Un groupe : on donne les rôles, éventuellement les sourdines et bannis.
const groupFacts = (roles, { muted = [], banned = [] } = {}) => [
  f('group', 'atelier'),
  f('setting', 'atelier', 'join', 'invite'), f('setting', 'atelier', 'send', 'all'),
  f('setting', 'atelier', 'invite', 'all'),
  ...Object.entries(roles).flatMap(([user, role]) => [f('member', 'atelier', user), f('role', 'atelier', user, role)]),
  ...muted.map(user => f('muted', 'atelier', user)),
  ...banned.map(user => f('banned', 'atelier', user)),
];

describe('Étape 4 : rôles, rangs et sourdine (moteur)', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });
  const ok = (user, action, dest, facts) =>
    policy.decide({ user, action, group: 'atelier', dest }, facts).allowed;

  const SIMPLE = groupFacts({ alice: 'owner', bob: 'member', carol: 'member' });
  const ADMIN = groupFacts({ alice: 'owner', bob: 'admin', carol: 'member', dave: 'admin' });

  it('promote : Alice promeut un membre ; refusée sur un admin ; un admin ne promeut pas', function () {
    assert.equal(ok('alice', 'promote', 'bob', SIMPLE), true);
    assert.equal(ok('alice', 'promote', 'bob', ADMIN), false);       // seconde promotion
    assert.equal(ok('bob', 'promote', 'carol', ADMIN), false);       // administrateur
    assert.equal(ok('alice', 'promote', 'alice', SIMPLE), false);    // le propriétaire
  });

  it('demote : Alice rétrograde un admin ; refusée sur le propriétaire ou un simple membre', function () {
    assert.equal(ok('alice', 'demote', 'bob', ADMIN), true);
    assert.equal(ok('alice', 'demote', 'alice', ADMIN), false);
    assert.equal(ok('alice', 'demote', 'carol', ADMIN), false);
    assert.equal(ok('bob', 'demote', 'dave', ADMIN), false);
  });

  it('mute : Bob admin met Carol en sourdine, pas Alice ni Dave ; pas deux fois', function () {
    assert.equal(ok('bob', 'mute', 'carol', ADMIN), true);
    assert.equal(ok('bob', 'mute', 'alice', ADMIN), false);
    assert.equal(ok('bob', 'mute', 'dave', ADMIN), false);           // même rang
    assert.equal(ok('alice', 'mute', 'carol', groupFacts({ alice: 'owner', carol: 'member' }, { muted: ['carol'] })), false);
    assert.equal(ok('carol', 'mute', 'bob', ADMIN), false);
  });

  it('unmute : admin ou propriétaire lèvent une sourdine existante, pas un simple membre', function () {
    const facts = groupFacts({ alice: 'owner', bob: 'admin', carol: 'member', dave: 'member' }, { muted: ['carol'] });
    assert.equal(ok('bob', 'unmute', 'carol', facts), true);
    assert.equal(ok('alice', 'unmute', 'carol', facts), true);
    assert.equal(ok('bob', 'unmute', 'carol', ADMIN), false);        // pas de sourdine
    assert.equal(ok('dave', 'unmute', 'carol', facts), false);       // simple membre
  });

  it('kick : même rang refusé entre deux admins, le propriétaire peut exclure un admin', function () {
    assert.equal(ok('bob', 'kick', 'dave', ADMIN), false);
    assert.equal(ok('dave', 'kick', 'bob', ADMIN), false);
    assert.equal(ok('alice', 'kick', 'dave', ADMIN), true);
    assert.equal(ok('bob', 'kick', 'carol', ADMIN), true);           // admin > membre
    assert.equal(ok('bob', 'kick', 'alice', ADMIN), false);
  });

  it('ban : la cible ne peut être ni propriétaire, ni admin, ni déjà bannie', function () {
    assert.equal(ok('alice', 'ban', 'carol', ADMIN), true);
    assert.equal(ok('alice', 'ban', 'bob', ADMIN), false);
    assert.equal(ok('alice', 'ban', 'alice', ADMIN), false);
    assert.equal(ok('alice', 'ban', 'carol', groupFacts({ alice: 'owner' }, { banned: ['carol'] })), false);
  });

  it('unban : un admin lève un bannissement', function () {
    const facts = groupFacts({ alice: 'owner', bob: 'admin' }, { banned: ['carol'] });
    assert.equal(ok('bob', 'unban', 'carol', facts), true);
    assert.equal(ok('alice', 'unban', 'carol', facts), true);
  });

  it('gbroadcast : sourdine bloque un membre mais pas le propriétaire ni un admin', function () {
    const send = (user, facts) => ok(user, 'gbroadcast', '-', facts);
    const muet = groupFacts({ alice: 'owner', bob: 'admin', carol: 'member' }, { muted: ['carol', 'bob'] });
    assert.equal(send('carol', muet), false);
    assert.equal(send('bob', muet), true);                           // fait muted subsistant
    assert.equal(send('alice', muet), true);
    assert.equal(send('carol', groupFacts({ alice: 'owner', carol: 'member' })), true);
  });
});

describe('Étape 4 : faits de rôle et de sourdine', function () {
  it('factsFor : un seul rôle par membre, muted seulement pour les membres', function () {
    const groups = createGroups();
    const atelier = groups.get('atelier');
    atelier.roles.set('bob', 'admin');
    atelier.muted.add('bob');
    atelier.muted.add('ancien');                                     // plus membre : ignoré
    const facts = factsFor('atelier', groups);
    assert.ok(facts.some(x => x.predicate === 'role' && x.terms.join() === 'atelier,bob,admin'));
    assert.ok(!facts.some(x => x.predicate === 'role' && x.terms.join() === 'atelier,bob,member'));
    assert.deepEqual(facts.filter(x => x.predicate === 'muted').map(x => x.terms), [['atelier', 'bob']]);
  });
});

async function connect(port, sender) {
  const socket = createConnection(port, '127.0.0.1');
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  socket.write(`${JSON.stringify({ sender, action: 'client-hello' })}\n`);
  await next();
  return {
    send: async command => { socket.write(`${JSON.stringify({ sender, ...command })}\n`); return plain(await next()); },
    close: () => socket.destroy(),
  };
}

describe('Étape 4 : scénarios TCP', function () {
  let server, alice, bob, carol, dave;
  beforeEach(async function () {
    server = await start({ port: 0 });
    const port = server.address().port;
    [alice, bob, carol, dave] = await Promise.all(['alice', 'bob', 'carol', 'dave'].map(n => connect(port, n)));
    // Carol entre par invitation (le groupe est limité à trois membres).
    await alice.send({ action: 'invite', group: 'atelier', dest: 'carol' });
    await carol.send({ action: 'join', group: 'atelier' });
  });
  afterEach(function () { for (const c of [alice, bob, carol, dave]) c.close(); server.close(); });

  const G = 'atelier';
  const ok = { status: 'ok' };
  const denied = { status: 'denied', code: 'not-allowed' };
  const roles = async who => Object.fromEntries((await who.send({ action: 'members', group: G })).members.map(m => [m.name, m.role]));

  it('promotion : members montre les rôles, une seconde promotion est refusée', async function () {
    assert.deepEqual(await alice.send({ action: 'promote', group: G, dest: 'bob' }), ok);
    assert.deepEqual(await roles(alice), { alice: 'owner', bob: 'admin', carol: 'member' });
    assert.deepEqual(await alice.send({ action: 'promote', group: G, dest: 'bob' }), denied);
    assert.deepEqual(await bob.send({ action: 'promote', group: G, dest: 'carol' }), denied);
  });

  it('sourdine : Carol muette puis promue peut de nouveau envoyer', async function () {
    await alice.send({ action: 'mute', group: G, dest: 'carol' });
    assert.deepEqual(await carol.send({ action: 'gbroadcast', group: G, msg: 'Salut' }), denied);
    await alice.send({ action: 'promote', group: G, dest: 'carol' });
    assert.equal((await carol.send({ action: 'gbroadcast', group: G, msg: 'Salut' })).status, 'delivered');
    await alice.send({ action: 'unmute', group: G, dest: 'carol' });
    const { events } = await alice.send({ action: 'states', group: G });
    assert.deepEqual(events.map(e => e.type).slice(-3), ['muted', 'promoted', 'unmuted']);
  });

  it('rang : Bob admin met Carol en sourdine mais pas Alice ; après demote il perd ses droits', async function () {
    await alice.send({ action: 'promote', group: G, dest: 'bob' });
    assert.deepEqual(await bob.send({ action: 'mute', group: G, dest: 'carol' }), ok);
    assert.deepEqual(await bob.send({ action: 'mute', group: G, dest: 'alice' }), denied);
    assert.deepEqual(await alice.send({ action: 'demote', group: G, dest: 'bob' }), ok);
    assert.deepEqual(await bob.send({ action: 'unmute', group: G, dest: 'carol' }), denied);
  });

  it('deux admins de même rang ne s\'excluent pas ; le propriétaire peut exclure un admin', async function () {
    await alice.send({ action: 'promote', group: G, dest: 'bob' });
    await alice.send({ action: 'promote', group: G, dest: 'carol' });
    assert.deepEqual(await bob.send({ action: 'kick', group: G, dest: 'carol', reason: 'x' }), denied);
    assert.deepEqual(await carol.send({ action: 'kick', group: G, dest: 'bob', reason: 'x' }), denied);
    assert.deepEqual(await alice.send({ action: 'kick', group: G, dest: 'carol', reason: 'x' }), ok);
  });

  it('départ ou exclusion : rôle et sourdine disparaissent', async function () {
    await alice.send({ action: 'mute', group: G, dest: 'carol' });
    await alice.send({ action: 'kick', group: G, dest: 'carol', reason: 'x' });
    await alice.send({ action: 'invite', group: G, dest: 'carol' });
    await carol.send({ action: 'join', group: G });
    assert.equal((await carol.send({ action: 'gbroadcast', group: G, msg: 'Re' })).status, 'delivered'); // plus muette
    assert.equal((await roles(alice)).carol, 'member');
  });
});