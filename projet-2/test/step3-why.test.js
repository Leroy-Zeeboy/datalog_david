'use strict';
// Tests de l'étape 3 : la commande locale why.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { scenario } = require('../scenario');
const { Client } = require('../src/client/client');

// Un client prêt : accueil + politique + instantané. `sent` enregistre tout ce qu'il enverrait au serveur.
async function readyClient() {
  const [hello, publication, snapshot, mute, kick] = structuredClone(await scenario());
  const sent = [];
  const client = new Client({ send: (line) => sent.push(line) });
  await client.handle(hello);
  await client.handle(publication);
  await client.handle(snapshot);
  return { client, sent, snapshot, mute, kick };
}

test('why avant muted : autorisé ; après muted : refusé avec la sourdine expliquée', async () => {
  const { client, mute } = await readyClient();
  try {
    assert.equal(client.why('why;gbroadcast;atelier').text, 'Autorisé (révision 1)');
    await client.handle(mute);
    assert.equal(client.why('why;gbroadcast;atelier').text, 'Refusé (révision 2) : vous êtes en sourdine dans ce groupe.');
  } finally { client.close(); }
});

test('why n’envoie aucune ligne au serveur', async () => {
  const { client, sent, mute } = await readyClient();
  try {
    client.why('why;gbroadcast;atelier');
    await client.handle(mute);
    client.why('why;gbroadcast;atelier');
    client.why('why;kick;atelier;carol');
    client.why('why;deliver;atelier');
    assert.deepEqual(sent, []);
  } finally { client.close(); }
});

test('refus de modération : rôle insuffisant, cible non membre, soi-même', async () => {
  const { client } = await readyClient();
  try {
    assert.match(client.why('why;kick;atelier;carol').text, /propriétaire ou administrateur du groupe/);
    assert.equal(client.why('why;mute;atelier;carol').allowed, false);
  } finally { client.close(); }
});

test('refus quand l’utilisateur n’est pas membre', async () => {
  const [hello, publication, snapshot] = structuredClone(await scenario());
  hello.sender = 'zoe'; // zoe n'est pas dans la liste des membres
  const client = new Client();
  try {
    await client.handle(hello); await client.handle(publication); await client.handle(snapshot);
    assert.equal(client.why('why;gbroadcast;atelier').text, 'Refusé (révision 1) : vous n’êtes pas membre de ce groupe.');
  } finally { client.close(); }
});

test('la propriétaire peut modérer, mais pas elle-même ni un membre absent', async () => {
  const [hello, publication, snapshot] = structuredClone(await scenario());
  hello.sender = 'alice';
  const client = new Client();
  try {
    await client.handle(hello); await client.handle(publication); await client.handle(snapshot);
    assert.equal(client.why('why;kick;atelier;carol').text, 'Autorisé (révision 1)');
    assert.match(client.why('why;kick;atelier;alice').text, /vous-même/);
    assert.match(client.why('why;kick;atelier;zoe').text, /zoe n’est pas membre/);
  } finally { client.close(); }
});

test('décision indisponible : sans politique, sans instantané, groupe suspendu, donnée privée, commande inconnue', async () => {
  const bare = new Client();
  assert.match(bare.why('why;gbroadcast;atelier').text, /^Décision indisponible/);
  bare.close();

  const { client, kick } = await readyClient();
  try {
    assert.match(client.why('why;gbroadcast;autre').text, /aucun instantané/);
    assert.match(client.why('why;deliver;atelier').text, /blocages personnels/);
    assert.match(client.why('why;fly;atelier').text, /ne sait pas évaluer/);
    assert.match(client.why('why;kick;atelier').text, /manque la cible/);
    assert.match(client.why('why;gbroadcast').text, /syntaxe/);
    await client.handle({ ...kick, revision: 9 }); // trou de révision -> groupe suspendu
    assert.match(client.why('why;gbroadcast;atelier').text, /suspendue \(gap\)/);
  } finally { client.close(); }
});

test('les faits privés et hors vocabulaire n’empêchent pas la décision', async () => {
  const { client } = await readyClient();
  try {
    client.groups.get('atelier').facts.push({ predicate: 'invited', terms: ['atelier', 'dan'] });
    client.groups.get('atelier').facts.push({ predicate: 'setting', terms: ['atelier', 'capacity', '10'] });
    assert.equal(client.why('why;gbroadcast;atelier').allowed, true);
  } finally { client.close(); }
});
