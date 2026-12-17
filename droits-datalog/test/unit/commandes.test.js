'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const f = (predicate, ...terms) => ({ predicate, terms });

// État de départ : atelier existe, Alice propriétaire, Bob membre, Carol extérieure.
const BASE = [
  f('group', 'atelier'),
  f('setting', 'atelier', 'join', 'invite'), f('setting', 'atelier', 'send', 'all'),
  f('setting', 'atelier', 'invite', 'all'),
  f('member', 'atelier', 'alice'), f('role', 'atelier', 'alice', 'owner'),
  f('member', 'atelier', 'bob'), f('role', 'atelier', 'bob', 'member'),
];

describe('Étape 2 : règles commande par commande', function () {
  let policy;
  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });

  const ok = (user, action, group, dest, facts = BASE) =>
    policy.decide({ user, action, group, dest }, facts).allowed;

  describe('A. cgroupe, join, leave', function () {
    it('cgroupe : nom libre autorisé, nom pris refusé', function () {
      assert.equal(ok('bob', 'cgroupe', 'projet'), true);
      assert.equal(ok('bob', 'cgroupe', 'atelier'), false);
    });
    it('join : refusé sans invitation, autorisé avec', function () {
      assert.equal(ok('carol', 'join', 'atelier'), false);
      assert.equal(ok('carol', 'join', 'atelier', '-', [...BASE, f('invited', 'atelier', 'carol')]), true);
    });
    it('join : refusé si déjà membre, banni (même invité) ou groupe absent', function () {
      assert.equal(ok('bob', 'join', 'atelier', '-', [...BASE, f('invited', 'atelier', 'bob')]), false);
      assert.equal(ok('carol', 'join', 'atelier', '-',
        [...BASE, f('invited', 'atelier', 'carol'), f('banned', 'atelier', 'carol')]), false);
      assert.equal(ok('carol', 'join', 'inconnu', '-', []), false);
    });
    it('leave : Bob peut partir, Carol et Alice (propriétaire) non', function () {
      assert.equal(ok('bob', 'leave', 'atelier'), true);
      assert.equal(ok('carol', 'leave', 'atelier'), false);
      assert.equal(ok('alice', 'leave', 'atelier'), false);
    });
  });

  describe('B. members, msgs, states, gbroadcast', function () {
    for (const action of ['members', 'msgs', 'states']) {
      it(`${action} : membre autorisé, extérieure refusée`, function () {
        assert.equal(ok('bob', action, 'atelier'), true);
        assert.equal(ok('carol', action, 'atelier'), false);
      });
    }
    it("kick n'est pas une consultation : Bob membre refusé", function () {
      assert.equal(ok('bob', 'kick', 'atelier', 'alice'), false);
    });
    it('gbroadcast : Alice livre à Bob, Carol refusée', function () {
      const v = policy.decide({ user: 'alice', action: 'gbroadcast', group: 'atelier' }, BASE);
      assert.equal(v.allowed, true);
      assert.deepEqual(v.recipients, ['bob']);
      assert.equal(ok('carol', 'gbroadcast', 'atelier'), false);
    });
  });

  describe('C. invite, kick, ban, unban', function () {
    it('invite : Bob invite Carol ; refusé si déjà invitée, membre ou bannie', function () {
      assert.equal(ok('bob', 'invite', 'atelier', 'carol'), true);
      assert.equal(ok('bob', 'invite', 'atelier', 'carol', [...BASE, f('invited', 'atelier', 'carol')]), false);
      assert.equal(ok('alice', 'invite', 'atelier', 'bob'), false);
      assert.equal(ok('bob', 'invite', 'atelier', 'carol', [...BASE, f('banned', 'atelier', 'carol')]), false);
      assert.equal(ok('carol', 'invite', 'atelier', 'bob'), false);
    });
    it('kick : Alice exclut Bob ; Bob ne peut pas exclure Alice ni lui-même', function () {
      assert.equal(ok('alice', 'kick', 'atelier', 'bob'), true);
      assert.equal(ok('bob', 'kick', 'atelier', 'alice'), false);
      assert.equal(ok('alice', 'kick', 'atelier', 'alice'), false);
      assert.equal(ok('alice', 'kick', 'atelier', 'carol'), false); // pas membre
    });
    it('ban : Alice bannit ; refusé si déjà banni ou si Bob demande', function () {
      assert.equal(ok('alice', 'ban', 'atelier', 'bob'), true);
      assert.equal(ok('alice', 'ban', 'atelier', 'carol'), true);
      assert.equal(ok('alice', 'ban', 'atelier', 'bob', [...BASE, f('banned', 'atelier', 'bob')]), false);
      assert.equal(ok('bob', 'ban', 'atelier', 'carol'), false);
    });
    it('unban : Alice lève un bannissement existant seulement', function () {
      const banni = [...BASE, f('banned', 'atelier', 'carol')];
      assert.equal(ok('alice', 'unban', 'atelier', 'carol', banni), true);
      assert.equal(ok('alice', 'unban', 'atelier', 'carol'), false);
      assert.equal(ok('bob', 'unban', 'atelier', 'carol', banni), false);
    });
  });
});