'use strict';
const { StringDecoder } = require('node:string_decoder');

class LineReader {
  constructor({ maxLength = 1024 * 1024 } = {}) {
    this.decoder = new StringDecoder('utf8'); // un caractère accentué peut être coupé entre deux paquets
    this.pending = '';                        // le début de la ligne qui n'est pas encore terminée
    this.maxLength = maxLength;
  }

  // chunk : Buffer ou texte reçu. Rend la liste des lignes complètes (sans le \n), dans l'ordre.
  push(chunk) {
    this.pending += typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    const parts = this.pending.split('\n');
    this.pending = parts.pop(); // le dernier morceau est soit '' (ligne terminée) soit une ligne incomplète
    if (this.pending.length > this.maxLength) throw new Error('ligne trop longue');
    return parts.map((line) => line.replace(/\r$/, '')).filter((line) => line.trim() !== '');
  }
}

// Écrit un message sur une socket : un objet JSON, une ligne.
const encode = (message) => `${JSON.stringify(message)}\n`;

module.exports = { LineReader, encode };
