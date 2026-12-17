'use strict';
const { createConnection } = require('node:net');
const { createInterface } = require('node:readline');


const [sender = 'alice', ...rest] = process.argv.slice(2);
const commands = (rest.length ? rest : ['Bonjour le groupe']).map(arg => {
  if (arg.trim().startsWith('{')) return { ...JSON.parse(arg), sender };
  return { sender, action: 'gbroadcast', group: 'atelier', msg: arg };
});

const socket = createConnection(Number(process.env.PORT ?? 7011), '127.0.0.1');
const replies = createInterface({ input: socket });
let welcomed = false;

socket.on('connect', () => {
  socket.write(`${JSON.stringify({ sender, action: 'client-hello' })}\n`);
});
socket.on('error', error => { console.error(error.message); process.exitCode = 1; });
replies.on('line', line => {
  console.log(line);
  try { // les motifs d'un refus sont affichés en clair
    for (const reason of JSON.parse(line).reasons ?? []) console.log(`  -> ${reason.message}`);
  } catch { /* ligne non JSON : rien à afficher */ }
  if (!welcomed) {
    try {
      const response = JSON.parse(line);
      if (response?.action !== 'server-hello' || response.sender !== sender) {
        throw new Error('Le serveur n’a pas confirmé le nom présenté.');
      }
      welcomed = true;
    } catch (error) { socket.destroy(error); return; }
  }
  // On attend chaque réponse avant d'envoyer la commande suivante.
  if (commands.length) socket.write(`${JSON.stringify(commands.shift())}\n`);
  else socket.end();
});