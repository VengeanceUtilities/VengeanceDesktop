'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'modules', 'smart-shuffle.js'), 'utf8');

function makeStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    _map: map
  };
}

function load(overrides = {}) {
  const win = Object.assign({
    localStorage: makeStorage(),
    getTrackCanonicalId: t => {
      if (!t) return '';
      return String(t.platform || 'youtube') + ':' + String(t.id || '');
    },
    getTrackNormalizedKey: (artist, title) => (String(artist || '') + '::' + String(title || '')).toLowerCase(),
    isTrackBlocked: () => false,
    isArtistBlocked: () => false,
    isTrackFailedOrUnavailable: () => false,
    computeTasteProfile: async () => ({ seeds: [{ artist: 'Seed Artist', title: 'Seed Track', id: 'seed', weight: 2 }] }),
    fetch: async () => ({ json: async () => ({ success: true, tracks: [] }) })
  }, overrides);
  const factory = new Function('window', SOURCE + '\n;return window.SmartShuffle;');
  const api = factory(win);
  return { api, win };
}

function queueState(ids, queueIndex = 0) {
  return {
    queue: ids.map(([artist, title, id]) => ({ artist, title, id, platform: 'youtube' })),
    queueIndex,
    _shufflePlayedIndices: new Set(),
    queueHistory: [],
    currentTrack: null
  };
}

test('smart shuffle is off by default and persists the toggle', () => {
  const { api, win } = load();
  assert.strictEqual(api.isEnabled(), false);
  const state = queueState([['A', 'One', '1']]);
  assert.strictEqual(api.onShuffleAdvance(state), null);
  api.setEnabled(true);
  assert.strictEqual(api.isEnabled(), true);
  assert.strictEqual(win.localStorage.getItem('vengeance_smart_shuffle'), '1');
  api.setEnabled(false);
  assert.strictEqual(api.isEnabled(), false);
  assert.strictEqual(win.localStorage.getItem('vengeance_smart_shuffle'), '0');
});

test('reads and updates vengeance_smart_shuffle state', () => {
  const { api, win } = load();
  win.localStorage.setItem('vengeance_smart_shuffle', '1');
  assert.strictEqual(api.isEnabled(), true);
  api.setEnabled(false);
  assert.strictEqual(api.isEnabled(), false);
  assert.strictEqual(win.localStorage.getItem('vengeance_smart_shuffle'), '0');
});

test('every third shuffle advance yields a suggestion when upcoming tracks exist', () => {
  const { api } = load();
  api.setEnabled(true);
  const state = queueState([['A', 'One', '1'], ['D', 'Four', '4']], 0);
  state.currentTrack = state.queue[0];
  const candidates = [
    { artist: 'B', title: 'Two', id: '2', platform: 'youtube' },
    { artist: 'C', title: 'Three', id: '3', platform: 'youtube' }
  ];
  api.acceptCandidates(candidates, state);
  assert.strictEqual(api.bufferedCount(), 2);
  assert.strictEqual(api.onShuffleAdvance(state), null);
  assert.strictEqual(api.onShuffleAdvance(state), null);
  const third = api.onShuffleAdvance(state);
  assert.ok(third);
  assert.strictEqual(third.title, 'Two');
  assert.strictEqual(api.onShuffleAdvance(state), null);
  assert.strictEqual(api.onShuffleAdvance(state), null);
  const sixth = api.onShuffleAdvance(state);
  assert.ok(sixth);
  assert.strictEqual(sixth.title, 'Three');
  assert.strictEqual(api.onShuffleAdvance(state), null);

  // When no upcoming tracks remain, SmartShuffle injects immediately.
  const endState = queueState([['A', 'One', '1']], 0);
  api.acceptCandidates([{ artist: 'E', title: 'Immediate', id: '5', platform: 'youtube' }], endState);
  const immediate = api.onShuffleAdvance(endState);
  assert.ok(immediate);
  assert.strictEqual(immediate.title, 'Immediate');
});

test('candidates already queued, blocked or malformed are rejected', () => {
  const { api } = load({
    isTrackBlocked: t => t && t.id === 'blocked',
    isArtistBlocked: artist => String(artist).toLowerCase() === 'banned'
  });
  api.setEnabled(true);
  const state = queueState([['A', 'One', '1']]);
  const added = api.acceptCandidates([
    { artist: 'A', title: 'One', id: '1' },
    { artist: 'A', title: 'One', id: 'other-id' },
    { artist: 'X', title: 'Blocked one', id: 'blocked' },
    { artist: 'Banned', title: 'Nope', id: '9' },
    { artist: 'B', title: '', id: '10' },
    { artist: 'Fresh', title: 'Good', id: '11' }
  ], state);
  assert.strictEqual(added, 1);
  assert.strictEqual(api.bufferedCount(), 1);
});

test('insertSuggestion places the track next up and keeps shuffle bookkeeping aligned', () => {
  const { api } = load();
  api.setEnabled(true);
  const state = queueState([['A', 'One', '1'], ['B', 'Two', '2'], ['C', 'Three', '3']], 0);
  state._shufflePlayedIndices = new Set([0, 2]);
  state.queueHistory = [0, 2];
  const suggestion = { artist: 'New', title: 'Surprise', id: 's1', platform: 'youtube' };
  const at = api.insertSuggestion(state, suggestion);
  assert.strictEqual(at, 1);
  assert.strictEqual(state.queue.length, 4);
  assert.strictEqual(state.queue[1].title, 'Surprise');
  assert.strictEqual(state.queue[1]._smartSuggestion, true);
  assert.deepStrictEqual(Array.from(state._shufflePlayedIndices).sort(), [0, 3]);
  assert.deepStrictEqual(state.queueHistory, [0, 3]);
  const removed = api.removeSuggestion(state, suggestion);
  assert.strictEqual(removed, 1);
  assert.strictEqual(state.queue.length, 3);
  assert.deepStrictEqual(Array.from(state._shufflePlayedIndices).sort(), [0, 2]);
});

test('ensureBuffer fetches related tracks and dedupes against the queue', async () => {
  const requested = [];
  const { api } = load({
    fetch: async (url, init) => {
      requested.push({ url, body: JSON.parse(init.body) });
      return {
        json: async () => ({
          success: true,
          tracks: [
            { artist: 'A', title: 'One', id: '1' },
            { artist: 'Fresh', title: 'New one', id: '77' },
            { artist: 'Fresh', title: 'New one', id: '77-dup' }
          ]
        })
      };
    }
  });
  api.setEnabled(true);
  const state = queueState([['A', 'One', '1'], ['B', 'Two', '2']], 0);
  state.currentTrack = state.queue[0];
  state.serverPort = 45678;
  const added = await api.ensureBuffer(state);
  assert.strictEqual(added, 1);
  assert.strictEqual(api.bufferedCount(), 1);
  assert.strictEqual(requested.length, 1);
  assert.ok(requested[0].url.endsWith('/api/vibe'));
  assert.ok(requested[0].body.seeds.some(s => s.id === '1'));
  assert.ok(requested[0].body.avoid.ids.includes('youtube:1'));
  const picked = api.onShuffleAdvance(Object.assign({}, state, { queue: state.queue }));
  assert.strictEqual(picked, null, 'only every third advance injects');
});

test('ensureBuffer stays dormant while smart shuffle is off', async () => {
  let calls = 0;
  const { api } = load({ fetch: async () => { calls++; return { json: async () => ({}) }; } });
  const state = queueState([['A', 'One', '1']]);
  state.currentTrack = state.queue[0];
  const added = await api.ensureBuffer(state);
  assert.strictEqual(added, 0);
  assert.strictEqual(calls, 0);
});
