'use strict';

const readline = require('node:readline');
const { connectClient } = require('./connection');
const { describe } = require('./format');

function option(args, flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : fallback;
}

function main() {
  const args = process.argv.slice(2);
  const name = args[0];
  if (!name || name.startsWith('--')) throw new Error('usage : node src/client/net-client.js <nom> [--port 7013] [--groups atelier,cafe]');
  const port = Number(option(args, '--port', 7013));
  const groups = option(args, '--groups', 'atelier').split(',');

  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  const show = (text) => { readline.clearLine(process.stdout, 0); readline.cursorTo(process.stdout, 0); console.log(text); terminal.prompt(true); };
  const connection = connectClient({ port, name, groups, onReport: (report) => show(describe(report)) });
  const { client } = connection;

  terminal.on('line', (line) => {
    const [command, a, b] = line.trim().split(';');
    try {
      if (command === 'quit') return terminal.close();
      if (command === 'why') show(client.why(line.trim()).text);
      else if (command === 'say') client.request('gbroadcast', { group: a, msg: line.trim().split(';').slice(2).join(';') });
      else if (['mute', 'kick'].includes(command)) client.request(command, { group: a, dest: b });
      else if (['join', 'facts'].includes(command)) client.request(command, { group: a });
      else if (command) show('Commandes : why;… | say;groupe;texte | mute;groupe;nom | kick;groupe;nom | join;groupe | facts;groupe | quit');
    } catch (error) { show(`Impossible : ${error.message}`); }
    terminal.prompt(true);
  });
  terminal.on('close', async () => { await connection.close(); process.exit(0); });
  terminal.setPrompt(`${name}> `);
  terminal.prompt();
}

if (require.main === module) { try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; } }
