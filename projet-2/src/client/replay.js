'use strict';
// Rejeu d'un fichier de scénario : node src/client/replay.js scenario.ndjson
// Chaque ligne du fichier est un message JSON du serveur ; on les donne au client dans l'ordre.
const { readFileSync } = require('node:fs');
const { Client } = require('./client');
const { describe } = require('./format');

async function main() {
  // usage : node src/client/replay.js scenario.ndjson [--why "why;gbroadcast;atelier"]
  const args = process.argv.slice(2);
  const file = args[0];
  if (!file) throw new Error('usage : node src/client/replay.js scenario.ndjson [--why "why;gbroadcast;atelier"]');
  const whyIndex = args.indexOf('--why');
  const whyCommand = whyIndex >= 0 ? args[whyIndex + 1] : null;
  const lines = readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '');
  const client = new Client();
  try {
    for (const line of lines) {
      if (line.startsWith('why;')) { // commande locale placée dans le fichier, comme si l'utilisateur la tapait
        console.log(`${client.name ?? '?'}> ${line}\n${client.why(line).text}`);
        continue;
      }
      const report = await client.handle(JSON.parse(line));
      console.log(describe(report));
      const changed = ['snapshot-loaded', 'event-applied', 'event-ignored', 'event-inconsistent', 'event-unavailable'].includes(report.type);
      if (whyCommand && changed) console.log(`${client.name}> ${whyCommand}\n${client.why(whyCommand).text}`);
    }
    console.log(`Décisions locales : ${client.decisionsAvailable ? 'disponibles' : 'indisponibles'}`);
  } finally { client.close(); }
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
