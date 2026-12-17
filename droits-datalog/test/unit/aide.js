'use strict';
// Aide pour les anciens tests TCP : l'étape 6 ajoute policy et reasons aux refus, et
// policy aux événements. Les anciens tests comparent le contenu de l'étape qu'ils vérifient.
function plain(reply) {
  if (!reply || typeof reply !== 'object') return reply;
  const { policy, reasons, ...rest } = reply;
  if (Array.isArray(rest.events)) rest.events = rest.events.map(({ policy: p, ...event }) => event);
  return rest;
}
module.exports = { plain };