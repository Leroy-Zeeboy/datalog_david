'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Policy } = require('../../src/common/policy/policy');
const { DOMAIN } = require('../../src/common/policy/domain');
const { createGroups, createGroup, factsFor } = require('../../src/server/groups');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../src/common/policy/chat.dl'), 'utf8');
const fact = (predicate, ...terms) => ({ predicate, terms });
const settings = g => [fact('setting', g, 'invite', 'all'), fact('setting', g, 'join', 'invite'), fact('setting', g, 'send', 'all')];
const sorted = list => [...list].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

describe('Étape 1 : faits et indépendance des groupes', function () {
  let policy;
  let groups;

  before(async function () { policy = await Policy.load(DOMAIN, SOURCE); });
  after(function () { policy.close(); });

  // État neuf avant chaque test : atelier (Alice, Bob) et projet (Bob seul, propriétaire).
  beforeEach(function () {
    groups = createGroups();
    assert.equal(createGroup(groups, 'projet', 'bob'), true);
  });

  const send = (user, group) =>
    policy.decide({ user, action: 'gbroadcast', group }, factsFor(group, groups));

  it('décrit atelier au démarrage', function () {
    assert.deepEqual(sorted(factsFor('atelier', groups)), sorted([
      fact('group', 'atelier'),
      fact('member', 'atelier', 'alice'), fact('member', 'atelier', 'bob'),
      fact('role', 'atelier', 'alice', 'owner'), fact('role', 'atelier', 'bob', 'member'),
      ...settings('atelier'),
    ]));
  });

  it('projet ne contient que Bob, propriétaire', function () {
    assert.deepEqual(sorted(factsFor('projet', groups)), sorted([
      fact('group', 'projet'),
      fact('member', 'projet', 'bob'),
      fact('role', 'projet', 'bob', 'owner'),
      ...settings('projet'),
    ]));
  });

  it('recréer projet est refusé et ne touche pas au groupe existant', function () {
    const avant = JSON.stringify(factsFor('projet', groups));
    assert.equal(createGroup(groups, 'projet', 'alice'), false);
    assert.equal(JSON.stringify(factsFor('projet', groups)), avant);
  });

  it('Alice : autorisée dans atelier, refusée dans projet', function () {
    assert.equal(send('alice', 'atelier').allowed, true);
    assert.equal(send('alice', 'projet').allowed, false);
  });

  it('Bob quitte atelier : son appartenance y disparaît, pas dans projet', function () {
    groups.get('atelier').members.delete('bob');
    assert.deepEqual(sorted(factsFor('atelier', groups)), sorted([
      fact('group', 'atelier'),
      fact('member', 'atelier', 'alice'),
      fact('role', 'atelier', 'alice', 'owner'),
      ...settings('atelier'),
    ]));
    assert.equal(send('bob', 'atelier').allowed, false);
    assert.equal(send('bob', 'projet').allowed, true);
  });

  it('invitation et bannissement : faits présents dans le groupe concerné seulement', function () {
    groups.get('atelier').invited.add('carol');
    groups.get('atelier').banned.add('dave');
    const atelier = factsFor('atelier', groups);
    assert.ok(atelier.some(f => f.predicate === 'invited' && f.terms.join() === 'atelier,carol'));
    assert.ok(atelier.some(f => f.predicate === 'banned' && f.terms.join() === 'atelier,dave'));
    const projet = factsFor('projet', groups);
    assert.deepEqual(projet.filter(f => f.predicate === 'invited' || f.predicate === 'banned'), []);
  });

  it('groupe inconnu : aucun fait, envoi refusé', function () {
    assert.deepEqual(factsFor('inconnu', groups), []);
    assert.equal(send('alice', 'inconnu').allowed, false);
  });
});