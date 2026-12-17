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

// Alice propriétaire, Bob membre ou admin ; Carol membre sauf si carol: false.
const facts = ({ send = 'all', join = 'invite', invite = 'all', bob = 'member', carol = true, extra = [] } = {}) => [
  f('group', 'atelier'),
  f('setting', 'atelier', 'send', send), f('setting', 'atelier', 'join', join),
  f('setting', 'atelier', 'invite', invite),
  f('member', 'atelier', 'alice'), f('role', 'atelier', 'alice', 'owner'),
  f('member', 'atelier', 'bob'), f('role', 'atelier', 'bob', bob),
  ...(carol ? [f('member', 'atelier', 'carol'), f('role', 'atelier', 'carol', 'member')] : []),
  ...extra,
];

describe('Étape 5 : réglages, capacité et blocages (moteur)', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });
  const decide = (user, action, dest, list, group = 'atelier') =>
    policy.decide({ user, action, group, dest }, list);
  const ok = (...args) => decide(...args).allowed;

  describe('A. réglages', function () {
    it('set : propriétaire et admin autorisés, simple membre refusé', function () {
      assert.equal(ok('alice', 'set', '-', facts()), true);
      assert.equal(ok('bob', 'set', '-', facts({ bob: 'admin' })), true);
      assert.equal(ok('bob', 'set', '-', facts()), false);
    });
    it('send : all → admins → all pour un simple membre', function () {
      assert.equal(ok('bob', 'gbroadcast', '-', facts({ send: 'all' })), true);
      assert.equal(ok('bob', 'gbroadcast', '-', facts({ send: 'admins' })), false);
      assert.equal(ok('bob', 'gbroadcast', '-', facts({ send: 'all' })), true);
      assert.equal(ok('alice', 'gbroadcast', '-', facts({ send: 'admins' })), true);
      assert.equal(ok('bob', 'gbroadcast', '-', facts({ send: 'admins', bob: 'admin' })), true);
    });
    it('invite : all → membre invite ; admins → propriétaire et admins seulement', function () {
      assert.equal(ok('bob', 'invite', 'dave', facts({ invite: 'all' })), true);
      assert.equal(ok('bob', 'invite', 'dave', facts({ invite: 'admins' })), false);
      assert.equal(ok('alice', 'invite', 'dave', facts({ invite: 'admins' })), true);
      const deja = [f('invited', 'atelier', 'dave')];
      assert.equal(ok('alice', 'invite', 'dave', facts({ invite: 'admins', extra: deja })), false);
    });
    it('factsFor : une seule valeur par réglage, atelier prêt avec join=invite, send=all, invite=all', function () {
      const groups = createGroups();
      const valeurs = () => factsFor('atelier', groups).filter(x => x.predicate === 'setting')
        .map(x => x.terms.slice(1).join('=')).sort();
      assert.deepEqual(valeurs(), ['invite=all', 'join=invite', 'send=all']);
      groups.get('atelier').settings.send = 'admins';
      assert.deepEqual(valeurs(), ['invite=all', 'join=invite', 'send=admins']);
    });
  });

  describe('B. capacité de trois membres', function () {
    const invite = [f('invited', 'atelier', 'dave')];
    it('à deux membres, Carol prend la dernière place ; à trois, Dave est refusé même invité', function () {
      const deux = facts({ carol: false, extra: [f('invited', 'atelier', 'carol')] });
      assert.equal(ok('carol', 'join', '-', deux), true);
      assert.equal(ok('dave', 'join', '-', facts({ extra: invite })), false);
    });
    it('libérer une place : la même demande de Dave réussit', function () {
      assert.equal(ok('dave', 'join', '-', facts({ carol: false, extra: invite })), true);
    });
    it('les deux modes passent par la capacité', function () {
      assert.equal(ok('dave', 'join', '-', facts({ join: 'open', carol: false })), true);
      assert.equal(ok('dave', 'join', '-', facts({ join: 'open' })), false);
      assert.equal(ok('dave', 'join', '-', facts({ join: 'invite', carol: false })), false);   // sans invitation
      assert.equal(ok('dave', 'join', '-', facts({ join: 'invite', carol: false, extra: invite })), true);
    });
    it('membre ou banni : refusé même avec de la place', function () {
      assert.equal(ok('bob', 'join', '-', facts({ join: 'open', carol: false })), false);
      const banni = [f('banned', 'atelier', 'dave'), f('invited', 'atelier', 'dave')];
      assert.equal(ok('dave', 'join', '-', facts({ join: 'open', carol: false, extra: banni })), false);
      assert.equal(ok('dave', 'join', '-', facts({ join: 'invite', carol: false, extra: banni })), false);
    });
    it('un membre ajouté dans un autre groupe ne change pas la place dans atelier', function () {
      const autre = [f('group', 'projet'), f('member', 'projet', 'x'), f('member', 'projet', 'y'),
        f('member', 'projet', 'z'), f('member', 'projet', 'w')];
      assert.equal(ok('dave', 'join', '-', facts({ join: 'open', carol: false, extra: autre })), true);
    });
  });

  describe('C. blocages', function () {
    it('block / unblock : autorisés vers un autre compte, groupe "-" ; refusés vers soi', function () {
      assert.equal(ok('bob', 'block', 'alice', [], '-'), true);
      assert.equal(ok('bob', 'unblock', 'alice', [], '-'), true);
      assert.equal(ok('bob', 'block', 'bob', [], '-'), false);
      assert.equal(ok('bob', 'unblock', 'bob', [], '-'), false);
    });
    it('destinataires : sans blocage Bob et Carol ; avec blocked(bob, alice) Carol seule', function () {
      const sans = decide('alice', 'gbroadcast', '-', facts());
      assert.deepEqual([...sans.recipients].sort(), ['bob', 'carol']);
      const avec = decide('alice', 'gbroadcast', '-', facts({ extra: [f('blocked', 'bob', 'alice')] }));
      assert.equal(avec.allowed, true);                       // Alice peut toujours publier
      assert.deepEqual(avec.recipients, ['carol']);
    });
    it('sens du blocage : l\'envoi de Bob parvient encore à Alice', function () {
      const v = decide('bob', 'gbroadcast', '-', facts({ extra: [f('blocked', 'bob', 'alice')] }));
      assert.deepEqual([...v.recipients].sort(), ['alice', 'carol']);
    });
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

describe('Étape 5 : scénarios TCP', function () {
  let server, alice, bob, carol, dave;
  beforeEach(async function () {
    server = await start({ port: 0 });
    const port = server.address().port;
    [alice, bob, carol, dave] = await Promise.all(['alice', 'bob', 'carol', 'dave'].map(n => connect(port, n)));
  });
  afterEach(function () { for (const c of [alice, bob, carol, dave]) c.close(); server.close(); });

  const G = 'atelier';
  const ok = { status: 'ok' };
  const denied = { status: 'denied', code: 'not-allowed' };
  const invalid = { status: 'invalid-request' };
  const delivered = { status: 'delivered' };
  const lastRecipients = group => [...server.state.groups.get(group).messages.at(-1).recipients].sort();
  const joindre = async (nom, client) => {
    await alice.send({ action: 'invite', group: G, dest: nom });
    return client.send({ action: 'join', group: G });
  };

  describe('A. set', function () {
    it('send : Bob obtient accord, refus, accord quand Alice alterne all / admins / all', async function () {
      const envoi = () => bob.send({ action: 'gbroadcast', group: G, msg: 'Salut' });
      assert.deepEqual(await envoi(), delivered);
      assert.deepEqual(await alice.send({ action: 'set', group: G, key: 'send', value: 'admins' }), ok);
      assert.deepEqual(await envoi(), denied);
      assert.deepEqual(await alice.send({ action: 'set', group: G, key: 'send', value: 'all' }), ok);
      assert.deepEqual(await envoi(), delivered);
      const { events } = await alice.send({ action: 'states', group: G });
      assert.deepEqual(events[0], { type: 'setting', by: 'alice', key: 'send', value: 'admins' });
      assert.deepEqual(events[1], { type: 'setting', by: 'alice', key: 'send', value: 'all' });
    });
    it('invite : admins refuse Bob, all le réautorise (invitation réinitialisée entre deux essais)', async function () {
      assert.deepEqual(await bob.send({ action: 'invite', group: G, dest: 'carol' }), ok);
      assert.deepEqual(await carol.send({ action: 'join', group: G }), ok);       // invitation consommée
      assert.deepEqual(await carol.send({ action: 'leave', group: G }), ok);
      await alice.send({ action: 'set', group: G, key: 'invite', value: 'admins' });
      assert.deepEqual(await bob.send({ action: 'invite', group: G, dest: 'carol' }), denied);
      await alice.send({ action: 'set', group: G, key: 'invite', value: 'all' });
      assert.deepEqual(await bob.send({ action: 'invite', group: G, dest: 'carol' }), ok);
    });
    it('join : en mode open, Carol entre sans invitation', async function () {
      assert.deepEqual(await carol.send({ action: 'join', group: G }), denied);
      assert.deepEqual(await alice.send({ action: 'set', group: G, key: 'join', value: 'open' }), ok);
      assert.deepEqual(await carol.send({ action: 'join', group: G }), ok);
    });
    it('validation et autorisation : denied pour Bob, invalid-request pour une valeur interdite', async function () {
      assert.deepEqual(await bob.send({ action: 'set', group: G, key: 'send', value: 'admins' }), denied);
      assert.deepEqual(await alice.send({ action: 'set', group: G, key: 'send', value: 'open' }), invalid);
      assert.deepEqual(await alice.send({ action: 'set', group: G, key: 'join', value: 'admins' }), invalid);
      assert.deepEqual(await alice.send({ action: 'set', group: G, key: 'couleur', value: 'all' }), invalid);
      assert.deepEqual(await alice.send({ action: 'set', group: G, key: 'send' }), invalid);
      assert.deepEqual(await alice.send({ action: 'set', group: G, key: 'constructor', value: 'all' }), invalid);
      assert.deepEqual(await bob.send({ action: 'gbroadcast', group: G, msg: 'Salut' }), delivered);  // réglage inchangé
      assert.deepEqual((await alice.send({ action: 'states', group: G })).events, []);               // historique inchangé
    });
    it('un réglage d\'atelier ne change pas celui de projet', async function () {
      await bob.send({ action: 'cgroupe', group: 'projet' });                     // Bob y est propriétaire
      await bob.send({ action: 'invite', group: 'projet', dest: 'dave' });
      await alice.send({ action: 'invite', group: G, dest: 'dave' });
      assert.deepEqual(await dave.send({ action: 'join', group: G }), ok);
      assert.deepEqual(await dave.send({ action: 'join', group: 'projet' }), ok);  // simple membre des deux
      await alice.send({ action: 'set', group: G, key: 'send', value: 'admins' });
      assert.deepEqual(await dave.send({ action: 'gbroadcast', group: G, msg: 'x' }), denied);
      assert.deepEqual(await dave.send({ action: 'gbroadcast', group: 'projet', msg: 'x' }), delivered);
    });
  });

  describe('B. capacité', function () {
    it('Carol prend la dernière place, Dave est refusé même invité, puis réussit après un départ', async function () {
      assert.deepEqual(await joindre('carol', carol), ok);                         // 3 membres
      assert.deepEqual(await joindre('dave', dave), denied);                       // plein, invité
      assert.deepEqual(await carol.send({ action: 'leave', group: G }), ok);       // une place se libère
      assert.deepEqual(await dave.send({ action: 'join', group: G }), ok);         // même demande : acceptée
    });
    it('mode open : le groupe plein refuse aussi', async function () {
      await alice.send({ action: 'set', group: G, key: 'join', value: 'open' });
      assert.deepEqual(await carol.send({ action: 'join', group: G }), ok);
      assert.deepEqual(await dave.send({ action: 'join', group: G }), denied);
    });
    it('un autre groupe ne consomme pas la place d\'atelier', async function () {
      await bob.send({ action: 'cgroupe', group: 'projet' });
      await bob.send({ action: 'invite', group: 'projet', dest: 'carol' });
      assert.deepEqual(await carol.send({ action: 'join', group: 'projet' }), ok);
      assert.deepEqual(await joindre('dave', dave), ok);                           // atelier : 3e membre
    });
  });

  describe('C. block / unblock', function () {
    beforeEach(async function () { assert.deepEqual(await joindre('carol', carol), ok); });
    const envoiAlice = () => alice.send({ action: 'gbroadcast', group: G, msg: 'Bonjour' });

    it('Bob et Carol reçoivent, puis Carol seule après block, puis les deux après unblock', async function () {
      assert.deepEqual(await envoiAlice(), delivered);
      assert.deepEqual(lastRecipients(G), ['bob', 'carol']);
      assert.deepEqual(await bob.send({ action: 'block', dest: 'alice' }), ok);
      assert.deepEqual(await envoiAlice(), delivered);                             // même accusé, sans count
      assert.deepEqual(lastRecipients(G), ['carol']);
      assert.deepEqual(await bob.send({ action: 'unblock', dest: 'alice' }), ok);
      assert.deepEqual(await envoiAlice(), delivered);
      assert.deepEqual(lastRecipients(G), ['bob', 'carol']);
    });
    it('sens : Bob bloque Alice, mais son envoi parvient encore à Alice', async function () {
      await bob.send({ action: 'block', dest: 'alice' });
      assert.deepEqual(await bob.send({ action: 'gbroadcast', group: G, msg: 'Salut' }), delivered);
      assert.deepEqual(lastRecipients(G), ['alice', 'carol']);
    });
    it('confidentialité : le blocage n\'apparaît ni dans states ni dans les autres réponses', async function () {
      await bob.send({ action: 'block', dest: 'alice' });
      await envoiAlice();
      const texte = JSON.stringify([
        await alice.send({ action: 'states', group: G }),
        await carol.send({ action: 'msgs', group: G }),
        await alice.send({ action: 'members', group: G }),
        await envoiAlice(),
      ]);
      assert.ok(!/block/.test(texte));
      assert.ok(!/count/.test(texte));
    });
    it('validation et répétition : compte inconnu, soi-même, répétition idempotente', async function () {
      assert.deepEqual(await bob.send({ action: 'block', dest: 'zoe' }), invalid);
      assert.deepEqual(await bob.send({ action: 'block' }), invalid);
      assert.deepEqual(await bob.send({ action: 'block', dest: 'bob' }), denied);
      assert.deepEqual(await bob.send({ action: 'block', dest: 'alice' }), ok);
      assert.deepEqual(await bob.send({ action: 'block', dest: 'alice' }), ok);    // même réponse
      assert.deepEqual(await bob.send({ action: 'unblock', dest: 'alice' }), ok);
      assert.deepEqual(await bob.send({ action: 'unblock', dest: 'alice' }), ok);
      assert.deepEqual(await envoiAlice(), delivered);
      assert.deepEqual(lastRecipients(G), ['bob', 'carol']);
    });
  });
});