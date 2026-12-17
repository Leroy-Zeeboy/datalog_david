'use strict';
// Tests de l'étape 4 : contrôler le droit de l'auteur avant d'appliquer un événement.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { scenario } = require('../scenario');
const { Client } = require('../src/client/client');

const memberNames = (client) =>
  client.groups.get('atelier').facts.filter((f) => f.predicate === 'member').map((f) => f.terms[1]).sort();

// Client prêt (accueil + politique + instantané). `name` : qui est connecté (bob par défaut).
async function readyClient(name = 'bob') {
  const [hello, publication, snapshot, mute, kick] = structuredClone(await scenario());
  hello.sender = name;
  const client = new Client();
  await client.handle(hello); await client.handle(publication); await client.handle(snapshot);
  return { client, snapshot, mute, kick };
}

test('muted par Alice : appliqué, la copie avance à la révision 2', async () => {
  const { client, mute } = await readyClient();
  try {
    const report = await client.handle(mute);
    assert.equal(report.type, 'event-applied');
    assert.equal(report.verified, true);
    assert.equal(client.groups.get('atelier').revision, 2);
    assert.match(client.why('why;gbroadcast;atelier').text, /sourdine/);
  } finally { client.close(); }
});

test('kicked par Bob : signalé comme incohérent, Carol reste membre, la révision 3 n’est pas appliquée', async () => {
  const { client, mute, kick } = await readyClient();
  try {
    await client.handle(mute);
    const report = await client.handle(kick);
    assert.equal(report.type, 'event-inconsistent');
    assert.match(report.reason, /bob n’est ni propriétaire ni administrateur/);
    assert.deepEqual(memberNames(client), ['alice', 'bob', 'carol']);
    assert.equal(client.groups.get('atelier').revision, 2);
    assert.equal(client.groups.isReady('atelier'), false); // décisions suspendues
    assert.ok(client.resync.has('atelier'));               // il faudra redemander facts
  } finally { client.close(); }
});

test('même exclusion par Alice : autorisée, Carol et ses faits sont retirés (copie d’avant l’événement)', async () => {
  const { client, kick } = await readyClient();
  try {
    const report = await client.handle({ ...kick, by: 'alice', revision: 2 });
    assert.equal(report.type, 'event-applied');
    assert.deepEqual(memberNames(client), ['alice', 'bob']);
    assert.equal(client.groups.get('atelier').revision, 2);
  } finally { client.close(); }
});

test('exclure deux fois la même personne : le second événement est incohérent (la cible n’est plus membre)', async () => {
  const { client, kick } = await readyClient();
  try {
    await client.handle({ ...kick, by: 'alice', revision: 2 });
    const second = await client.handle({ ...kick, by: 'alice', revision: 3 });
    assert.equal(second.type, 'event-inconsistent');
    assert.match(second.reason, /carol n’est pas membre/);
  } finally { client.close(); }
});

test('mute d’un simple membre par un simple membre : incohérent', async () => {
  const { client, mute } = await readyClient('carol');
  try {
    const report = await client.handle({ ...mute, by: 'carol', dest: 'bob' });
    assert.equal(report.type, 'event-inconsistent');
    assert.deepEqual(client.groups.get('atelier').facts.filter((f) => f.predicate === 'muted'), []);
  } finally { client.close(); }
});

test('révision manquante : vérification indisponible, copie conservée, facts à redemander', async () => {
  const { client, kick } = await readyClient();
  try {
    const report = await client.handle({ ...kick, by: 'alice', revision: 5 });
    assert.equal(report.type, 'event-unavailable');
    assert.equal(report.status, 'gap');
    assert.equal(report.resync, 'atelier');
    assert.deepEqual(memberNames(client), ['alice', 'bob', 'carol']);
  } finally { client.close(); }
});

test('autre empreinte de politique : vérification indisponible, dernier état valide conservé', async () => {
  const { client, mute } = await readyClient();
  try {
    const report = await client.handle({ ...mute, policy: 'autre-empreinte' });
    assert.equal(report.type, 'event-unavailable');
    assert.equal(report.status, 'policy-mismatch');
    assert.equal(client.groups.get('atelier').revision, 1);
  } finally { client.close(); }
});

test('événement avant le premier instantané : ignoré, aucune copie', async () => {
  const [hello, publication, , mute] = structuredClone(await scenario());
  const client = new Client();
  try {
    await client.handle(hello); await client.handle(publication);
    assert.equal((await client.handle(mute)).status, 'no-snapshot');
    assert.equal(client.groups.get('atelier'), null);
  } finally { client.close(); }
});

test('un nouvel instantané valide permet de reprendre après une incohérence', async () => {
  const { client, snapshot, kick } = await readyClient();
  try {
    await client.handle(kick); // révision 2 attendue : ici la 3 -> trou ; on repart d'un instantané
    assert.equal(client.groups.isReady('atelier'), false);
    await client.handle({ ...snapshot, revision: 3 });
    assert.equal(client.groups.isReady('atelier'), true);
    assert.equal(client.resync.size, 0);
    assert.equal(client.why('why;gbroadcast;atelier').text, 'Autorisé (révision 3)');
  } finally { client.close(); }
});

test('type sans règle (unmuted, joined) : appliqué mais marqué non vérifié', async () => {
  const { client, mute } = await readyClient();
  try {
    await client.handle(mute);
    const report = await client.handle({ ...mute, type: 'unmuted', revision: 3 });
    assert.equal(report.type, 'event-applied');
    assert.equal(report.verified, false);
    assert.equal(client.why('why;gbroadcast;atelier').allowed, true);
  } finally { client.close(); }
});

test('type d’événement inconnu : signalé, groupe suspendu', async () => {
  const { client, mute } = await readyClient();
  try {
    const report = await client.handle({ ...mute, type: 'teleported' });
    assert.equal(report.type, 'event-unavailable');
    assert.equal(report.status, 'unknown-type');
  } finally { client.close(); }
});

test('doublon d’un événement déjà appliqué : ignoré', async () => {
  const { client, mute } = await readyClient();
  try {
    await client.handle(mute);
    assert.equal((await client.handle(mute)).status, 'duplicate');
  } finally { client.close(); }
});
