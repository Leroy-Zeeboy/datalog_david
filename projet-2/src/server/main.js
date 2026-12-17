'use strict';
// Lance le serveur interactif :  npm run chat-server   (PORT=7013 par défaut)
const { createChatServer } = require('./chat-server');

createChatServer({ port: Number(process.env.PORT ?? 7013) })
  .then((server) => console.log(`Serveur de messagerie sur ${server.host}:${server.port} (politique ${server.fingerprint.slice(0, 12)}…)`))
  .catch((error) => { console.error(error.message); process.exitCode = 1; });
