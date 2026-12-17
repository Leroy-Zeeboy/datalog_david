'use strict';

const { createHash } = require('node:crypto');
const { Policy } = require('../common/policy/policy');

const refuse = (failed, reason) => ({ ok: false, failed, reason });

function domainHasShape(domain) {
  return Boolean(domain)
    && typeof domain.name === 'string'
    && Array.isArray(domain.predicates)
    && domain.predicates.every((p) => Array.isArray(p) && p.length === 3)
    && Array.isArray(domain.atoms);
}


async function verifyPolicy(hello, publication) {
  const announced = hello?.policy;
  if (!announced) return refuse('annonce', 'server-hello ne contient aucune annonce de politique.');

  if (publication.id !== announced.id || publication.fingerprint !== announced.fingerprint) {
    return refuse('annonce', 'policy-ok ne correspond pas à la version annoncée par server-hello.');
  }

  const sha256 = createHash('sha256').update(publication.source, 'utf8').digest('hex');
  if (sha256 !== publication.sha256) {
    return refuse('sha256', 'le texte des règles ne correspond pas à son SHA-256.');
  }

 
  if (!domainHasShape(publication.domain)) {
    return refuse('domaine', 'le domaine reçu est incomplet ou mal formé.');
  }
  let policy;
  try {
    policy = await Policy.load(publication.domain, publication.source, publication.id);
  } catch (error) {
    return refuse('domaine', `le moteur ne peut pas charger les règles avec ce vocabulaire (${error.message}).`);
  }

  if (policy.fingerprint !== announced.fingerprint) {
    policy.close(); 
    return refuse('empreinte', "l'empreinte calculée par le moteur diffère de celle annoncée.");
  }

  return { ok: true, policy };
}

module.exports = { verifyPolicy };
