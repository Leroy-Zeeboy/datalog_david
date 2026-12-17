'use strict';
// Tests de l'étape 2 : copie locale du groupe, ordre des événements, transitions.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { scenario } = require('../scenario');
const { GroupStore } = require('../src/client/group-store');
const { applyTransition, fact } = require('../src/client/transitions');
const { Client } = require('../src/client/client');

const has = (copy, predicate, ...terms) =>
  copy.facts.some((f) => f.predicate === predicate && f.terms.join() === terms.join());
const members = (copy) => copy.facts.filter((f) => f.predicate === 'member').map((f) => f.terms[1]).sort();

async function setup() {
  const [hello, publication, snapshot, mute, kick] = structuredClone(await scenario());
  return { hello, publication, snapshot, mute, kick };
}
const ev = (over) => ({ action: 'event', group: 'atelier', revision: 2, policy: 'empreinte', type: 'muted', by: 'alice', dest: 'bob', ...over });
const snap = (over) => ({ action: 'facts-ok', group: 'atelier', revision: 1, policy: 'empreinte',
  facts: [fact('member', 'atelier', 'alice'), fact('member', 'atelier', 'bob'), fact('role', 'atelier', 'alice', 'owner')], ...over });

test("après l'instantané, la copie contient les trois membres à la révision 1", async () => {
  const { snapshot } = await setup();
  const store = new GroupStore();
  store.applySnapshot(snapshot);
  const copy = store.get('atelier');
  assert.deepEqual(members(copy), ['alice', 'bob', 'carol']);
  assert.equal(copy.revision, 1);
  assert.equal(store.isReady('atelier'), true);
});

test('muted ajoute la sourdine de Bob (transition isolée) et rejouer ne la double pas', async () => {
  const { snapshot, mute } = await setup();
  const once = applyTransition(snapshot.facts, mute);
  const twice = applyTransition(once, mute);
  assert.ok(once.some((f) => f.predicate === 'muted' && f.terms[1] === 'bob'));
  assert.equal(twice.length, once.length);
  assert.equal(snapshot.facts.some((f) => f.predicate === 'muted'), false); // l'ancienne liste n'a pas bougé
});

test('événement muted via la copie : la révision avance à 2 ; le doublon est ignoré', async () => {
  const { snapshot, mute } = await setup();
  const store = new GroupStore();
  store.applySnapshot(snapshot);
  assert.equal(store.apply(mute).status, 'applied');
  const size = store.get('atelier').facts.length;
  assert.equal(store.get('atelier').revision, 2);
  assert.equal(store.apply(mute).status, 'duplicate');
  assert.equal(store.get('atelier').facts.length, size);
});

test('kicked retire membre, rôle et sourdine de la cible', () => {
  const facts = [fact('member', 'g', 'bob'), fact('role', 'g', 'bob', 'admin'), fact('muted', 'g', 'bob'), fact('member', 'g', 'alice')];
  const after = applyTransition(facts, { group: 'g', type: 'kicked', by: 'alice', dest: 'bob' });
  assert.deepEqual(after, [fact('member', 'g', 'alice')]);
});

test('révision manquante : le groupe est suspendu jusqu’à un nouvel instantané', async () => {
  const { snapshot, mute, kick } = await setup();
  const store = new GroupStore();
  store.applySnapshot(snapshot);
  assert.equal(store.apply({ ...kick, revision: 3 }).status, 'gap'); // la 2 n'est jamais arrivée
  assert.equal(store.isReady('atelier'), false);
  assert.equal(store.apply(mute).status, 'suspended');               // même l'événement attendu est ignoré
  assert.equal(store.get('atelier').revision, 1);
  store.applySnapshot({ ...snapshot, revision: 3 });                 // nouvel instantané valide
  assert.equal(store.isReady('atelier'), true);
  assert.equal(store.get('atelier').revision, 3);
});

test('événement avant le premier instantané : ignoré, aucune copie créée', async () => {
  const { mute } = await setup();
  const store = new GroupStore();
  assert.equal(store.apply(mute).status, 'no-snapshot');
  assert.equal(store.get('atelier'), null);
});

test('autre empreinte : le groupe est suspendu et le dernier état valide est conservé', async () => {
  const { snapshot, mute } = await setup();
  const store = new GroupStore();
  store.applySnapshot(snapshot);
  const before = structuredClone(store.get('atelier').facts);
  assert.equal(store.apply({ ...mute, policy: 'empreinte-B' }).status, 'policy-mismatch');
  assert.deepEqual(store.get('atelier').facts, before);
  assert.equal(store.isReady('atelier'), false);
});

test('type d’événement inconnu : signalé et groupe suspendu', async () => {
  const { snapshot } = await setup();
  const store = new GroupStore();
  store.applySnapshot(snapshot);
  assert.equal(store.apply({ ...ev(), policy: snapshot.policy, type: 'teleported' }).status, 'unknown-type');
  assert.equal(store.isReady('atelier'), false);
});

test('modifier atelier laisse une autre copie de groupe intacte', () => {
  const store = new GroupStore();
  store.applySnapshot(snap({ group: 'atelier' }));
  store.applySnapshot(snap({ group: 'cafe', facts: [fact('member', 'cafe', 'dave')] }));
  store.apply(ev({ type: 'muted', dest: 'bob' }));
  assert.equal(store.get('cafe').revision, 1);
  assert.deepEqual(store.get('cafe').facts, [fact('member', 'cafe', 'dave')]);
});

test('un nouvel instantané remplace les anciens faits et écarte les blocages privés', () => {
  const store = new GroupStore();
  store.applySnapshot(snap({ facts: [fact('member', 'atelier', 'alice'), fact('blocked', 'bob', 'alice')] }));
  assert.equal(store.get('atelier').facts.some((f) => f.predicate === 'blocked'), false);
  store.applySnapshot(snap({ revision: 5, facts: [fact('member', 'atelier', 'dave')] }));
  assert.deepEqual(store.get('atelier').facts, [fact('member', 'atelier', 'dave')]);
});

test('les autres transitions : joined, left, invited, banned, unbanned, promoted, demoted, setting, unmuted', () => {
  const g = 'g';
  let f = [fact('invited', g, 'dan'), fact('member', g, 'bob'), fact('role', g, 'bob', 'admin'), fact('muted', g, 'bob')];
  f = applyTransition(f, { group: g, type: 'joined', by: 'dan' });
  assert.ok(f.some((x) => x.predicate === 'member' && x.terms[1] === 'dan'));
  assert.equal(f.some((x) => x.predicate === 'invited' && x.terms[1] === 'dan'), false); // invitation consommée
  f = applyTransition(f, { group: g, type: 'unmuted', by: 'alice', dest: 'bob' });
  assert.equal(f.some((x) => x.predicate === 'muted'), false);
  f = applyTransition(f, { group: g, type: 'demoted', by: 'alice', dest: 'bob' });
  assert.equal(f.some((x) => x.predicate === 'role'), false);
  f = applyTransition(f, { group: g, type: 'promoted', by: 'alice', dest: 'bob', role: 'owner' });
  assert.ok(f.some((x) => x.predicate === 'role' && x.terms[2] === 'owner'));
  f = applyTransition(f, { group: g, type: 'setting', by: 'alice', key: 'capacity', value: '10' });
  f = applyTransition(f, { group: g, type: 'setting', by: 'alice', key: 'capacity', value: '20' });
  assert.deepEqual(f.filter((x) => x.predicate === 'setting'), [fact('setting', g, 'capacity', '20')]);
  f = applyTransition(f, { group: g, type: 'invited', by: 'alice', dest: 'eve' });
  f = applyTransition(f, { group: g, type: 'banned', by: 'alice', dest: 'eve' });
  assert.ok(f.some((x) => x.predicate === 'banned'));
  assert.equal(f.some((x) => x.predicate === 'invited' && x.terms[1] === 'eve'), false);
  f = applyTransition(f, { group: g, type: 'unbanned', by: 'alice', dest: 'eve' });
  assert.equal(f.some((x) => x.predicate === 'banned'), false);
  f = applyTransition(f, { group: g, type: 'left', by: 'bob' });
  assert.equal(f.some((x) => x.terms[1] === 'bob'), false);
});

test('le client : instantané refusé sans politique vérifiée ou avec une autre empreinte', async () => {
  const { hello, publication, snapshot } = await setup();
  const client = new Client();
  try {
    assert.equal((await client.handle(snapshot)).type, 'snapshot-rejected'); // pas de politique
    await client.handle(hello);
    await client.handle(publication);
    assert.equal((await client.handle({ ...snapshot, policy: 'autre' })).type, 'snapshot-rejected');
    assert.equal((await client.handle(snapshot)).type, 'snapshot-loaded');
    assert.equal(client.groups.get('atelier').revision, 1);
  } finally { client.close(); }
});
