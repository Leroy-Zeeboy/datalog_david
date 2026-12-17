'use strict';
const { createServer } = require('node:net');
const { createInterface } = require('node:readline');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Policy } = require('../common/policy/policy');
const { DOMAIN } = require('../common/policy/domain');
const { createGroups } = require('./groups');
const { dispatch, ACCOUNTS } = require('./commands');

// Démarre le serveur. Un état neuf (groupes) par serveur : pratique pour les tests.
// log : fonction facultative (action, décision, version de la politique). id : version de la politique.
async function start({ port = Number(process.env.PORT ?? 7011), source, id, log } = {}) {
  source ??= await readFile(join(__dirname, '../common/policy/chat.dl'), 'utf8');
  // Chargée avant d'écouter : si le texte est invalide, on s'arrête ici, sans aucune connexion.
  const policy = await Policy.load(DOMAIN, source, id);
  const groups = createGroups();
  const blocks = new Map(); // blocage personnel : bloqueur -> Set des comptes bloqués
  const server = createServer(socket => {
    socket.on('error', () => socket.destroy());
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    const reply = value => socket.write(`${JSON.stringify(value)}\n`);
    let user;
    lines.on('line', line => {
      let input;
      try { input = JSON.parse(line); } catch { reply({ status: 'invalid-json' }); return; }
      if (!user) {
        if (input?.action !== 'client-hello' || !ACCOUNTS.includes(input.sender)) {
          reply({ status: 'invalid-request' });
          return;
        }
        user = input.sender;
        reply({
          sender: user, action: 'server-hello', msg: `Bienvenue ${user}`,
          policy: { id: policy.id, fingerprint: policy.fingerprint },
        });
        return;
      }
      try { reply(dispatch(user, input, policy, groups, blocks, log)); } catch {
        reply({ status: 'policy-error' });
      }
    });
  });
  server.on('close', () => policy.close());
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  server.state = { groups, blocks }; // lecture seule, pour les tests
  server.policy = policy;            // lecture seule : id et empreinte, pour les tests
  return server;
}

module.exports = { start };

if (require.main === module) {
  // POLICY_FILE et POLICY_ID permettent de lancer le serveur avec une autre version des règles.
  const run = async () => {
    const source = process.env.POLICY_FILE ? await readFile(process.env.POLICY_FILE, 'utf8') : undefined;
    const log = entry => console.log(JSON.stringify({ log: 'decision', ...entry }));
    const server = await start({ source, id: process.env.POLICY_ID, log });
    console.log(`Banc TCP local sur le port ${server.address().port}`);
    console.log(`Politique ${server.policy.id} (${server.policy.fingerprint})`);
  };
  run().catch(error => { console.error(error.message); process.exitCode = 1; });
}