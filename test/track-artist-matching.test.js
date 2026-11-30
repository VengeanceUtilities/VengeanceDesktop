'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { artistsCompatible, scoreImportedCandidate } = require('../src/server/server');

test('erkennt gleiche Interpreten trotz Topic-/VEVO-Zusaetzen', () => {
  assert.strictEqual(artistsCompatible('Lil Peep', 'Lil Peep - Topic'), true);
  assert.strictEqual(artistsCompatible('Lil Peep', 'Lil Peep VEVO'), true);
  assert.strictEqual(artistsCompatible('Drake', 'Drake'), true);
});

test('unterscheidet gleichnamige Songs verschiedener Interpreten', () => {
  assert.strictEqual(artistsCompatible('Lil Peep', 'Drake'), false);
  assert.strictEqual(artistsCompatible('Lil Peep', 'Lil Tracy'), false);
});

test('unbekannte Interpreten blockieren die Aufloesung nicht', () => {
  assert.strictEqual(artistsCompatible('', 'Drake'), true);
  assert.strictEqual(artistsCompatible('unknown artist', 'Drake'), true);
});

test('Suchranking bevorzugt den passenden Interpreten bei gleichem Titel', () => {
  const wanted = scoreImportedCandidate('IDGAF', 'Lil Peep', 215, {
    title: 'IDGAF', artist: 'Lil Peep', duration: 215
  });
  const sameTitleOtherArtist = scoreImportedCandidate('IDGAF', 'Lil Peep', 215, {
    title: 'IDGAF (feat. Yeat)', artist: 'Drake', duration: 215
  });
  assert.ok(wanted > sameTitleOtherArtist, `erwartet ${wanted} > ${sameTitleOtherArtist}`);
  assert.ok(sameTitleOtherArtist < 0, 'fremder Interpret muss negativ bewertet werden');
});
