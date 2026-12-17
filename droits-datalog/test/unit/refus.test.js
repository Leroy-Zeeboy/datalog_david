'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');
const { createGroups, factsFor } = require('../../src/server/groups');
const { reasonsFor, visibleFactsFor } = require('../../src/common/policy/reasons');
const { start } = require('../../src/server/server');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const codes = reasons => (reasons ?? []).map(r => r.code);

// Client de test qui garde la réponse complète (policy, reasons) et le server-hello.
async function connect(port, sender) {
  const socket = createConnection(port, '127.0.0.1');
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  socket.write(`${JSON.stringify({ sender, action: 'client-hello' })}\n`);
  const hello = await next();
  return {
    hello,
    send: async command => { socket.write(`${JSON.stringify({ sender, ...command })}\n`); return next(); },
    raw: async text => { socket.write(`${text}\n`); return next(); },
    close: () => socket.destroy(),
  };
}

describe('Étape 6 : motifs de refus (moteur)', function () {
  let policy, groups;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });
  beforeEach(function () {
    groups = createGroups();
    groups.get('atelier').members.add('carol');
    groups.get('atelier').roles.set('carol', 'member');
  });

  const why = (user, action, dest = '-', group = 'atelier') => {
    const facts = factsFor(group, groups);
    const request = { user, action, group, dest };
    const verdict = policy.decide(request, facts);
    return { verdict, reasons: reasonsFor(request, verdict.obstacles, visibleFactsFor(user, group, facts)) };
  };

  it('sourdine : motif muted, une seule fois même si plusieurs règles échouent', function () {
    groups.get('atelier').muted.add('bob');
    const { verdict, reasons } = why('bob', 'gbroadcast');
    assert.equal(verdict.allowed, false);
    assert.deepEqual(codes(reasons), ['muted']);
  });

  it('send=admins : motif send-admins-only pour un simple membre', function () {
    groups.get('atelier').settings.send = 'admins';
    assert.deepEqual(codes(why('bob', 'gbroadcast').reasons), ['send-admins-only']);
  });

  it('rang, propriétaire, administrateur, départ', function () {
    assert.deepEqual(codes(why('bob', 'kick', 'alice').reasons), ['rank-required']);
    assert.deepEqual(codes(why('bob', 'promote', 'carol').reasons), ['owner-required', ]);
    assert.deepEqual(codes(why('bob', 'set').reasons), ['admin-required']);
    assert.deepEqual(codes(why('alice', 'leave').reasons), ['owner-cannot-leave']);
    assert.deepEqual(codes(why('bob', 'join').reasons), ['already-member']);
  });

  it('cible invalide : ban d\'un administrateur, unmute sans sourdine, invite d\'un membre', function () {
    groups.get('atelier').roles.set('bob', 'admin');
    assert.deepEqual(codes(why('alice', 'ban', 'bob').reasons), ['target-protected']);
    assert.deepEqual(codes(why('alice', 'unmute', 'carol').reasons), ['not-muted']);
    assert.deepEqual(codes(why('bob', 'invite', 'carol').reasons), ['target-already-member']);
  });

  it('extérieur : refus général, sauf son propre bannissement', function () {
    assert.deepEqual(why('dave', 'members').reasons, []);
    assert.deepEqual(why('dave', 'gbroadcast').reasons, []);
    groups.get('atelier').banned.add('dave');
    assert.deepEqual(codes(why('dave', 'join').reasons), ['banned']);
  });

  it('les blocages ne sont jamais visibles', function () {
    const facts = [...factsFor('atelier', groups), { predicate: 'blocked', terms: ['bob', 'alice'] }];
    assert.ok(!visibleFactsFor('alice', 'atelier', facts).some(f => f.predicate === 'blocked'));
  });
});

describe('Étape 6 : scénarios TCP', function () {
  let server, alice, bob, carol;
  beforeEach(async function () {
    server = await start({ port: 0 });
    const port = server.address().port;
    [alice, bob, carol] = await Promise.all(['alice', 'bob', 'carol'].map(n => connect(port, n)));
  });
  afterEach(function () { for (const c of [alice, bob, carol]) c.close(); server.close(); });

  const G = 'atelier';
  const members = async who => (await who.send({ action: 'members', group: G })).members.map(m => m.name);
  const events = async who => (await who.send({ action: 'states', group: G })).events;

  describe('A. motifs', function () {
    it('Bob en sourdine : denied + motif muted + empreinte', async function () {
      await alice.send({ action: 'mute', group: G, dest: 'bob' }); // Alice, propriétaire, est au-dessus de Bob
      const reply = await bob.send({ action: 'gbroadcast', group: G, msg: 'Bonjour' });
      assert.equal(reply.status, 'denied');
      assert.equal(reply.code, 'not-allowed');
      assert.deepEqual(reply.reasons, [{ code: 'muted', message: 'Vous êtes en sourdine dans ce groupe.' }]);
      assert.equal(reply.policy, server.policy.fingerprint);
    });
    it('gbroadcast sans msg : invalid-request avant le moteur', async function () {
      assert.deepEqual(await bob.send({ action: 'gbroadcast', group: G }), { status: 'invalid-request' });
    });
    it('Carol extérieure : refus général sans motif ni trace du moteur', async function () {
      for (const action of ['members', 'msgs', 'states']) {
        const reply = await carol.send({ action, group: G });
        assert.deepEqual(reply, { status: 'denied', code: 'not-allowed', policy: server.policy.fingerprint });
      }
      assert.ok(!JSON.stringify(await carol.send({ action: 'members', group: G })).includes('obstacle'));
    });
    it('aucun blocage révélé dans les refus', async function () {
      await bob.send({ action: 'block', dest: 'alice' });
      const reply = await bob.send({ action: 'kick', group: G, dest: 'alice', reason: 'x' });
      assert.ok(!JSON.stringify(reply).includes('blocked'));
      assert.deepEqual(codes(reply.reasons), ['rank-required']);
    });
  });

  describe('B. can', function () {
    it('Alice peut exclure Bob : allowed true, rien ne change, puis kick réel', async function () {
      const check = { action: 'can', what: 'kick', group: G, dest: 'bob', reason: 'Hors sujet' };
      assert.deepEqual(await alice.send(check), { status: 'ok', what: 'kick', allowed: true });
      assert.deepEqual(await members(alice), ['alice', 'bob']);
      assert.deepEqual(await events(alice), []);
      assert.deepEqual(await alice.send({ action: 'kick', group: G, dest: 'bob', reason: 'Hors sujet' }), { status: 'ok' });
      assert.deepEqual(await members(alice), ['alice']);
      assert.deepEqual((await events(alice)).map(e => e.type), ['kicked']);
    });
    it('Bob ne peut pas exclure Alice : allowed false + motif rank-required, rien ne change', async function () {
      const reply = await bob.send({ action: 'can', what: 'kick', group: G, dest: 'alice', reason: 'Hors sujet' });
      assert.deepEqual(reply, {
        status: 'ok', what: 'kick', allowed: false,
        reasons: [{ code: 'rank-required', message: 'Il faut un rang supérieur à celui de la cible.' }],
      });
      assert.deepEqual(await members(alice), ['alice', 'bob']);
      assert.deepEqual(await events(alice), []);
      // La commande réelle donne le même motif.
      const real = await bob.send({ action: 'kick', group: G, dest: 'alice', reason: 'Hors sujet' });
      assert.deepEqual(real.reasons, reply.reasons);
    });
    it('Carol extérieure : allowed false sans motif précis', async function () {
      const reply = await carol.send({ action: 'can', what: 'members', group: G });
      assert.deepEqual(reply, { status: 'ok', what: 'members', allowed: false, reasons: [] });
    });
    it('can mal formé : invalid-request ; can ne s\'applique pas à lui-même ni à block', async function () {
      assert.deepEqual(await bob.send({ action: 'can', group: G }), { status: 'invalid-request' });
      assert.deepEqual(await bob.send({ action: 'can', what: 'danse', group: G }), { status: 'invalid-request' });
      assert.deepEqual(await bob.send({ action: 'can', what: 'can', group: G }), { status: 'invalid-request' });
      assert.deepEqual(await bob.send({ action: 'can', what: 'kick', group: G, dest: 'alice' }), { status: 'invalid-request' }); // reason manquant
      assert.deepEqual(await alice.send({ action: 'can', what: 'set', group: G, key: 'send', value: 'open' }), { status: 'invalid-request' });
    });
    it('un changement d\'état modifie la réponse de can : chaque commande réelle est réévaluée', async function () {
      const check = { action: 'can', what: 'join', group: G };
      assert.equal((await carol.send(check)).allowed, false);
      await bob.send({ action: 'invite', group: G, dest: 'carol' });
      assert.equal((await carol.send(check)).allowed, true);
    });
  });

  describe('C. version de la politique', function () {
    it('server-hello annonce id et empreinte ; refus et événements portent la même empreinte', async function () {
      const { policy } = alice.hello;
      assert.equal(policy.id, 'chat.v1');
      assert.equal(typeof policy.fingerprint, 'string');
      assert.equal(policy.fingerprint, server.policy.fingerprint);
      assert.equal((await bob.send({ action: 'kick', group: G, dest: 'alice', reason: 'x' })).policy, policy.fingerprint);
      await alice.send({ action: 'invite', group: G, dest: 'carol' });
      assert.deepEqual((await events(bob)).map(e => e.policy), [policy.fingerprint]);
    });
    it('le journal garde action, décision et version, et sépare les diagnostics', async function () {
      const entries = [];
      const s2 = await start({ port: 0, log: e => entries.push(e) });
      const c = await connect(s2.address().port, 'bob');
      const reply = await c.send({ action: 'kick', group: G, dest: 'alice', reason: 'x' });
      c.close(); s2.close();
      assert.deepEqual(entries.map(e => [e.action, e.decision, e.policy, e.fingerprint]),
        [['kick', 'denied', 'chat.v1', s2.policy.fingerprint]]);
      assert.ok(entries[0].obstacles.length > 0);   // diagnostic interne : journal seulement
      assert.ok(!('obstacles' in reply));
    });
    it('capacité 3 → 2 : même join, décision et empreinte différentes, JavaScript inchangé', async function () {
      await alice.send({ action: 'invite', group: G, dest: 'carol' });
      assert.deepEqual(await carol.send({ action: 'join', group: G }), { status: 'ok' });
      const dave = await connect(server.address().port, 'dave');
      await bob.send({ action: 'invite', group: G, dest: 'dave' });
      // Trois membres : plein. On libère, puis on rejoue avec la politique à deux places.
      await carol.send({ action: 'leave', group: G });
      assert.deepEqual(await dave.send({ action: 'join', group: G }), { status: 'ok' });
      dave.close();

      const two = await start({ port: 0, source: SOURCE.replace('capacity(3).', 'capacity(2).') });
      const [a2, b2, c2] = await Promise.all(['alice', 'bob', 'carol'].map(n => connect(two.address().port, n)));
      await a2.send({ action: 'invite', group: G, dest: 'carol' });
      const refused = await c2.send({ action: 'join', group: G });
      assert.equal(refused.status, 'denied');
      assert.notEqual(refused.policy, server.policy.fingerprint);
      assert.notEqual(a2.hello.policy.fingerprint, alice.hello.policy.fingerprint);
      for (const c of [a2, b2, c2]) c.close();
      two.close();
    });
    it('texte invalide : le serveur ne démarre pas', async function () {
      await assert.rejects(() => start({ port: 0, source: 'allow(U, A :- ' }));
    });
  });
});