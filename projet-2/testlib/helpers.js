'use strict';
// Petits outils communs aux tests TCP de l'étape 5.
const net = require('node:net');
const { once } = require('node:events');
const { LineReader, encode } = require('../src/common/ndjson');

// Attend qu'une condition devienne vraie (les messages arrivent de façon asynchrone).
async function waitFor(condition, label = 'condition', timeout = 3000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error(`délai dépassé : ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// Une socket « brute » : on écrit et on lit les octets nous-mêmes, sans le code du client.
async function rawClient(port) {
  const socket = net.connect(port, '127.0.0.1');
  await once(socket, 'connect');
  const reader = new LineReader();
  const received = [];
  socket.on('data', (chunk) => reader.push(chunk).forEach((line) => received.push(JSON.parse(line))));
  return {
    received,
    send: (message) => socket.write(encode(message)),
    write: (text) => socket.write(text),
    close: () => socket.destroy(),
    waitFor: (action) => waitFor(() => received.some((m) => m.action === action), `réception de ${action}`),
    last: (action) => received.filter((m) => m.action === action).at(-1),
  };
}

module.exports = { waitFor, rawClient };
