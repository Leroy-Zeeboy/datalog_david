'use strict';

function describe(report) {
  switch (report.type) {
    case 'hello': return `Accueil : ${report.name}, politique annoncée ${report.announced?.id}`;
    case 'policy-loaded': return `Politique ${report.id} vérifiée et chargée`;
    case 'policy-rejected': return `Politique REFUSÉE (contrôle « ${report.failed} ») : ${report.reason}`;
    case 'snapshot-loaded': return `Copie du groupe ${report.group} chargée (révision ${report.revision})`;
    case 'snapshot-rejected': return `Instantané REFUSÉ (${report.group}) : ${report.reason}`;
    case 'snapshot-denied': return `Le serveur refuse l'instantané demandé (${report.code}).`;
    case 'event-applied': return `Événement « ${report.event.type} » appliqué (révision ${report.event.revision})${report.verified ? '' : ' [type sans règle : non vérifié]'}`;
    case 'event-inconsistent': return `INCOHÉRENCE : « ${report.event.type} » par ${report.event.by} sur ${report.event.dest} refusé par les règles (${report.reason.replace(/\.$/, '')}) — copie conservée, nouvel instantané demandé.`;
    case 'event-unavailable': return `Vérification indisponible pour « ${report.event.type} » (${report.status}) — copie conservée, nouvel instantané demandé pour ${report.resync}.`;
    case 'event-ignored': return `Événement « ${report.event.type} » non appliqué : ${report.status}`;
    case 'chat-message': return `[${report.group}] ${report.sender} : ${report.text}`;
    case 'server-reply': {
      const r = report.reply;
      if (r.action === 'done') return `Serveur : « ${r.command} » accepté${r.revision ? ` (révision ${r.revision})` : ''}${r.delivered ? `, remis à ${r.delivered.join(', ') || 'personne'}` : ''}`;
      return `Serveur : « ${r.command} » refusé (${r.code})`;
    }
    case 'server-error': return `Erreur du serveur : ${report.code}`;
    case 'bad-line': return `Ligne illisible reçue : ${report.line}`;
    default: return `(message « ${report.action} » non géré)`;
  }
}

module.exports = { describe };
