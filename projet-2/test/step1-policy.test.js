'use strict';
// Tests de l'étape 1 : la politique reçue doit correspondre à l'annonce.
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { scenario } = require('../scenario');
const { verifyPolicy } = require('../src/client/policy-check');
const { Client } = require('../src/client/client');

const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const copy = (value) => structuredClone(value);

// Un jeu de messages neuf à chaque test : [server-hello, policy-ok].
async function messages() {
  const [hello, publication] = await scenario();
  return { hello: copy(hello), publication: copy(publication) };
}

test('publication intacte : la politique est acceptée', async () => {
  const { hello, publication } = await messages();
  const result = await verifyPolicy(hello, publication);
  try {
    assert.equal(result.ok, true);
    assert.equal(result.policy.fingerprint, hello.policy.fingerprint);
  } finally { result.policy?.close(); }
});

test('texte modifié sans mettre à jour le SHA-256 : refus « sha256 »', async () => {
  const { hello, publication } = await messages();
  publication.source = publication.source.replace('"mute"', '"mut3"');
  const result = await verifyPolicy(hello, publication);
  assert.equal(result.ok, false);
  assert.equal(result.failed, 'sha256');
});

test('autre texte valide, SHA-256 recalculé, ancienne annonce : refus « empreinte »', async () => {
  const { hello, publication } = await messages();
  // On supprime la règle qui laissait les administrateurs publier : le texte reste valide.
  publication.source = publication.source.split('\n').filter((l) => !l.includes('role(G, U, "admin"), member') && !l.includes('member(G, U), role(G, U, "admin")')).join('\n');
  publication.sha256 = sha(publication.source);
  const result = await verifyPolicy(hello, publication);
  assert.equal(result.ok, false);
  assert.equal(result.failed, 'empreinte');
});

test('domaine incomplet : refus « domaine »', async () => {
  const sansPredicat = await messages();
  sansPredicat.publication.domain.predicates = sansPredicat.publication.domain.predicates.filter(([n]) => n !== 'can_moderate');
  assert.equal((await verifyPolicy(sansPredicat.hello, sansPredicat.publication)).failed, 'domaine');

  const sansSymbole = await messages();
  sansSymbole.publication.domain.atoms = sansSymbole.publication.domain.atoms.filter((a) => a !== 'kick');
  assert.equal((await verifyPolicy(sansSymbole.hello, sansSymbole.publication)).failed, 'domaine');

  const mauFormé = await messages();
  delete mauFormé.publication.domain.predicates;
  assert.equal((await verifyPolicy(mauFormé.hello, mauFormé.publication)).failed, 'domaine');
});

test("annonce différente de policy-ok : refus « annonce »", async () => {
  const autreEmpreinte = await messages();
  autreEmpreinte.hello.policy.fingerprint = 'empreinte-B';
  assert.equal((await verifyPolicy(autreEmpreinte.hello, autreEmpreinte.publication)).failed, 'annonce');

  const autreId = await messages();
  autreId.hello.policy.id = 'chat.v2';
  assert.equal((await verifyPolicy(autreId.hello, autreId.publication)).failed, 'annonce');
});

test('le client : décisions indisponibles tant que la politique n’est pas vérifiée', async () => {
  const { hello, publication } = await messages();
  const client = new Client();
  try {
    assert.equal(client.decisionsAvailable, false);
    await client.handle(hello);
    assert.equal(client.decisionsAvailable, false); // accueil seul : pas encore de règles

    const bad = copy(publication); bad.source += '\n';
    assert.equal((await client.handle(bad)).type, 'policy-rejected');
    assert.equal(client.decisionsAvailable, false);

    assert.equal((await client.handle(publication)).type, 'policy-loaded'); // nouvel échange valide
    assert.equal(client.decisionsAvailable, true);

    // Une empreinte annoncée différente en cours de session coupe les décisions locales.
    const changed = copy(hello); changed.policy.fingerprint = 'empreinte-B';
    await client.handle(changed);
    assert.equal(client.decisionsAvailable, false);
  } finally { client.close(); }
});

test('policy-ok sans server-hello préalable est refusé', async () => {
  const { publication } = await messages();
  const client = new Client();
  try {
    const report = await client.handle(publication);
    assert.equal(report.type, 'policy-rejected');
    assert.equal(client.decisionsAvailable, false);
  } finally { client.close(); }
});
