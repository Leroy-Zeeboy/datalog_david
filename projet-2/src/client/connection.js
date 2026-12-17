'use strict';

const net = require('node:net');
const { LineReader, encode } = require('../common/ndjson');
const { Session } = require('./session');

function connectClient({ host = '127.0.0.1', port, name, groups = ['atelier'], onReport = () => {} }) {
  const socket = net.createConnection({ host, port });
  const reader = new LineReader();
  const session = new Session({ groups, send: (line) => socket.write(`${line}\n`) });
  let queue = Promise.resolve();

  async function handleLine(line) {
    let message;
    try { message = JSON.parse(line); } catch { return onReport({ type: 'bad-line', line }); }
    onReport(await session.receive(message));
  }

  socket.on('connect', () => session.start(name));
  socket.on('error', () => socket.destroy());
  socket.on('data', (chunk) => {
    let lines;
    try { lines = reader.push(chunk); } catch { socket.destroy(); return; }
    for (const line of lines) queue = queue.then(() => handleLine(line));
  });

  return {
    session,
    client: session.client,
    socket,
    idle: () => queue,
    async close() { await queue; socket.destroy(); session.close(); },
  };
}

module.exports = { connectClient, encode };
