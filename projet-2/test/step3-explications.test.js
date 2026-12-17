'use strict';
// Tests complémentaires de l'étape 3 : explications de refus selon les rôles, et analyse de la ligne why.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { scenario } = require('../scenario');
const { Client } = require('../src/client/client');
const { parseWhy } = require('../src/client/why');

// Client de `name`, avec un groupe où `extra` s'ajoute aux faits de l'instantané.
async function clientFor(name, extra = []) {
  const [hello, publication, snapshot] = structuredClone(await scenario());
  hello.sender = name;
  snapshot.facts.push(...extra);
  const client = new Client();
  await client.handle(hello); await client.handle(publication); await client.handle(snapshot);
  return client;
}
const role = (who, r) => ({ predicate: 'role', terms: ['atelier', who, r] });

test('un administrateur peut exclure un simple membre', async () => {
  const bob = await clientFor('bob', [role('bob', 'admin')]);
  try { assert.equal(bob.why('why;kick;atelier;carol').allowed, true); } finally { bob.close(); }
});

test('un administrateur ne peut pas viser la propriétaire ni un autre administrateur', async () => {
  const bob = await clientFor('bob', [role('bob', 'admin'), role('carol', 'admin')]);
  try {
    assert.match(bob.why('why;kick;atelier;alice').text, /alice est propriétaire/);
    assert.match(bob.why('why;mute;atelier;carol').text, /carol est administrateur/);
  } finally { bob.close(); }
});

test('un administrateur en sourdine peut quand même publier', async () => {
  const bob = await clientFor('bob', [role('bob', 'admin'), { predicate: 'muted', terms: ['atelier', 'bob'] }]);
  try { assert.equal(bob.why('why;gbroadcast;atelier').text, 'Autorisé (révision 1)'); } finally { bob.close(); }
});

test('une cible n’est demandée que pour kick et mute', () => {
  assert.deepEqual(parseWhy('why;gbroadcast;atelier').request, { action: 'gbroadcast', group: 'atelier', dest: '-' });
  assert.deepEqual(parseWhy('why;kick;atelier;carol').request, { action: 'kick', group: 'atelier', dest: 'carol' });
  assert.equal(parseWhy('kick;atelier;carol').ok, false);
});
