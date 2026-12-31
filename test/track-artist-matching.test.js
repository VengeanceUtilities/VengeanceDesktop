'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { artistsCompatible, scoreImportedCandidate, makeCleanSearchQuery } = require('../src/server/server');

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

test('erkennt eingebetteten Artist im Video-Titel und blockiert falsche Songs desselben Kuenstlers', () => {
  const q = makeCleanSearchQuery('City Morgue', 'ZillaKami - FROSTY (Official Music Video)');
  assert.strictEqual(q, 'ZillaKami FROSTY');

  const exactMatch = scoreImportedCandidate('ZillaKami - FROSTY (Official Music Video)', 'City Morgue', 170, {
    title: 'FROSTY', artist: 'ZillaKami', duration: 171
  });
  const wrongSong1 = scoreImportedCandidate('ZillaKami - FROSTY (Official Music Video)', 'City Morgue', 170, {
    title: 'PEELING SCABS', artist: 'City Morgue, ZillaKami & SosMula', duration: 141
  });
  const wrongSong2 = scoreImportedCandidate('ZillaKami - FROSTY (Official Music Video)', 'City Morgue', 170, {
    title: 'Jupiter', artist: 'City Morgue', duration: 150
  });
  const wrongSong3 = scoreImportedCandidate('ZillaKami - FROSTY (Official Music Video)', 'City Morgue', 170, {
    title: 'Numb', artist: 'City Morgue', duration: 165
  });

  assert.ok(exactMatch >= 70, `exact match expected >= 70, got ${exactMatch}`);
  assert.ok(wrongSong1 < 0, `PEELING SCABS must be negative, got ${wrongSong1}`);
  assert.ok(wrongSong2 < 0, `Jupiter must be negative, got ${wrongSong2}`);
  assert.ok(wrongSong3 < 0, `Numb must be negative, got ${wrongSong3}`);
});
