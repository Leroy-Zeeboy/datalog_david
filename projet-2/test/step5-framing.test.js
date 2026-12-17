'use strict';
// Tests de l'étape 5 : le cadrage des lignes (LineReader).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { LineReader } = require('../src/common/ndjson');

test('une ligne complète est rendue immédiatement', () => {
  assert.deepEqual(new LineReader().push('{"a":1}\n'), ['{"a":1}']);
});

test('une ligne coupée en deux morceaux est rendue quand elle est complète', () => {
  const reader = new LineReader();
  assert.deepEqual(reader.push('{"action":"fa'), []);
  assert.deepEqual(reader.push('cts"}\n'), ['{"action":"facts"}']);
});

test('deux lignes reçues ensemble sont rendues dans l’ordre', () => {
  assert.deepEqual(new LineReader().push('{"n":1}\n{"n":2}\n'), ['{"n":1}', '{"n":2}']);
});

test('une ligne et le début de la suivante dans le même envoi', () => {
  const reader = new LineReader();
  assert.deepEqual(reader.push('{"n":1}\n{"n"'), ['{"n":1}']);
  assert.deepEqual(reader.push(':2}\n'), ['{"n":2}']);
});

test('un caractère accentué coupé entre deux paquets n’est pas abîmé', () => {
  const octets = Buffer.from('{"msg":"été"}\n', 'utf8');
  const reader = new LineReader();
  const coupe = octets.indexOf(0xc3) + 1; // au milieu du premier « é »
  assert.deepEqual(reader.push(octets.subarray(0, coupe)), []);
  assert.deepEqual(reader.push(octets.subarray(coupe)), ['{"msg":"été"}']);
});

test('les fins de ligne \\r\\n et les lignes vides sont absorbées', () => {
  assert.deepEqual(new LineReader().push('{"n":1}\r\n\n{"n":2}\n'), ['{"n":1}', '{"n":2}']);
});

test('une ligne qui ne se termine jamais est refusée au-delà de la taille maximale', () => {
  const reader = new LineReader({ maxLength: 10 });
  assert.throws(() => reader.push('x'.repeat(50)), /trop longue/);
});
