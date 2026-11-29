(function (global) {
  'use strict';

  // Smart Shuffle: like Spotify's — while shuffle is on, every Nth track is a
  // related suggestion from outside the current queue (never a track you
  // already have queued). Suggestions are marked in the queue with a sparkle.
  var KEY = 'vengeance_smart_shuffle';
  var LEGACY_KEY = 'riff_smart_shuffle';
  var EVERY = 3;            // every 3rd shuffled track is a suggestion
  var BUFFER_TARGET = 3;    // prefetch this many candidates before injecting
  var BUFFER_MAX = 6;
  var FETCH_COOLDOWN = 15000;

  var counter = 0;
  var buffer = [];
  var fetching = false;
  var lastFetchAt = 0;
  var stats = { injected: 0, fetched: 0, failed: 0 };

  function store() {
    try { return global.localStorage || null; } catch (e) { return null; }
  }

  function canonId(t) {
    if (!t) return '';
    if (typeof global.getTrackCanonicalId === 'function') {
      var id = global.getTrackCanonicalId(t);
      if (id) return String(id).trim();
    }
    return t.id ? String(t.id).trim() : '';
  }

  function normKey(t) {
    if (!t || !t.artist || !t.title) return '';
    if (typeof global.getTrackNormalizedKey === 'function') {
      var k = global.getTrackNormalizedKey(t.artist, t.title);
      if (k) return k;
    }
    return (String(t.artist) + '::' + String(t.title)).toLowerCase();
  }

  function isBlocked(t) {
    if (!t) return true;
    if (typeof global.isTrackBlocked === 'function' && global.isTrackBlocked(t)) return true;
    if (typeof global.isArtistBlocked === 'function' && global.isArtistBlocked(t.artist)) return true;
    if (typeof global.isTrackFailedOrUnavailable === 'function' && global.isTrackFailedOrUnavailable(t)) return true;
    return false;
  }

  function buildAvoid(state, includeBuffer) {
    var ids = new Set();
    var keys = new Set();
    function add(t) {
      if (!t) return;
      var id = canonId(t);
      if (id) ids.add(id);
      var k = normKey(t);
      if (k && k !== '::') keys.add(k);
    }
    ((state && state.queue) || []).forEach(add);
    if (includeBuffer) buffer.forEach(add);
    return { ids: ids, keys: keys };
  }

  function isDuplicate(t, avoid) {
    var id = canonId(t);
    if (id && avoid.ids.has(id)) return true;
    var k = normKey(t);
    if (k && k !== '::' && avoid.keys.has(k)) return true;
    return false;
  }

  var SmartShuffle = {
    KEY: KEY,
    EVERY: EVERY,

    isEnabled: function () {
      var s = store();
      if (!s) return false;
      var v = s.getItem(KEY);
      if (v === null) v = s.getItem(LEGACY_KEY);
      return v === '1';
    },

    setEnabled: function (on) {
      var s = store();
      if (s) {
        s.setItem(KEY, on ? '1' : '0');
        if (s.getItem(LEGACY_KEY) !== null) s.removeItem(LEGACY_KEY);
      }
      SmartShuffle.reset();
    },

    reset: function () {
      counter = 0;
      buffer.length = 0;
      fetching = false;
      lastFetchAt = 0;
    },

    stats: function () { return { injected: stats.injected, fetched: stats.fetched, failed: stats.failed, buffered: buffer.length, counter: counter }; },

    isSuggestion: function (t) {
      return !!(t && t._smartSuggestion === true);
    },

    bufferedCount: function () { return buffer.length; },

    // Called once per shuffle advance. Returns a suggestion track to play next
    // or null. Counts advances so every Nth track becomes a suggestion.
    onShuffleAdvance: function (state) {
      if (!SmartShuffle.isEnabled()) return null;
      counter++;
      if (counter < EVERY) return null;
      var t = SmartShuffle.takeCandidate(state);
      if (!t) return null;
      counter = 0;
      stats.injected++;
      return t;
    },

    takeCandidate: function (state) {
      var avoid = buildAvoid(state, false);
      while (buffer.length) {
        var cand = buffer.shift();
        if (!cand || !cand.title) continue;
        if (isBlocked(cand)) continue;
        if (isDuplicate(cand, avoid)) continue;
        return cand;
      }
      return null;
    },

    // Inserts a suggestion directly after the current track, keeping the
    // shuffle bookkeeping (played indices) consistent.
    insertSuggestion: function (state, track) {
      if (!state || !Array.isArray(state.queue) || !track) return -1;
      var base = typeof state.queueIndex === 'number' ? state.queueIndex : -1;
      var idx = Math.max(0, Math.min(base + 1, state.queue.length));
      track._smartSuggestion = true;
      state.queue.splice(idx, 0, track);

      var set = state._shufflePlayedIndices;
      if (set && typeof set.forEach === 'function') {
        var shifted = [];
        set.forEach(function (i) { shifted.push(i >= idx ? i + 1 : i); });
        if (typeof set.clear === 'function') {
          set.clear();
          shifted.forEach(function (i) { set.add(i); });
        }
      }
      if (Array.isArray(state.queueHistory)) {
        state.queueHistory = state.queueHistory.map(function (i) { return i >= idx ? i + 1 : i; });
      }
      return idx;
    },

    // Drops a suggestion back out of the queue (used when the user removes it).
    removeSuggestion: function (state, track) {
      if (!state || !Array.isArray(state.queue) || !track) return -1;
      var idx = state.queue.indexOf(track);
      if (idx < 0) return -1;
      state.queue.splice(idx, 1);
      var set = state._shufflePlayedIndices;
      if (set && typeof set.forEach === 'function') {
        var shifted = [];
        set.forEach(function (i) { shifted.push(i > idx ? i - 1 : i); });
        if (typeof set.clear === 'function') {
          set.clear();
          shifted.forEach(function (i) { set.add(i); });
        }
      }
      if (Array.isArray(state.queueHistory)) {
        state.queueHistory = state.queueHistory.map(function (i) { return i > idx ? i - 1 : i; });
      }
      return idx;
    },

    acceptCandidates: function (list, state) {
      if (!Array.isArray(list)) return 0;
      var avoid = buildAvoid(state, true);
      var added = 0;
      for (var i = 0; i < list.length && buffer.length < BUFFER_MAX; i++) {
        var t = list[i];
        if (!t || !t.title || !t.artist) continue;
        if (isBlocked(t)) continue;
        if (isDuplicate(t, avoid)) continue;
        avoid.ids.add(canonId(t));
        var k = normKey(t);
        if (k) avoid.keys.add(k);
        buffer.push(t);
        added++;
      }
      return added;
    },

    // Prefetches related tracks so the next injection never has to wait.
    ensureBuffer: function (state) {
      if (!SmartShuffle.isEnabled()) return Promise.resolve(0);
      if (fetching || buffer.length >= BUFFER_TARGET) return Promise.resolve(0);
      var now = Date.now();
      if (now - lastFetchAt < FETCH_COOLDOWN) return Promise.resolve(0);
      if (!state || !state.currentTrack) return Promise.resolve(0);
      if (typeof global.fetch !== 'function') return Promise.resolve(0);
      var port = state.serverPort || 38472;
      lastFetchAt = now;
      fetching = true;

      var seedTrack = state.currentTrack;
      var seeds = [{
        artist: seedTrack.artist || '',
        title: seedTrack.title || '',
        id: seedTrack.id || '',
        weight: 3
      }];
      var avoid = buildAvoid(state, true);
      var blockedArtists = (typeof global.getBlockedArtists === 'function') ? global.getBlockedArtists() : [];

      var profilePromise = (typeof global.computeTasteProfile === 'function')
        ? Promise.resolve(global.computeTasteProfile()).catch(function () { return null; })
        : Promise.resolve(null);

      return profilePromise.then(function (profile) {
        var payload = {
          platform: 'youtube',
          limit: 10,
          refresh: true,
          history: Array.isArray(state.history) ? state.history.slice(0, 20) : [],
          favorites: Array.isArray(state.favorites) ? state.favorites.slice(0, 15) : [],
          seeds: (profile && Array.isArray(profile.seeds) && profile.seeds.length) ? profile.seeds.concat(seeds) : seeds,
          avoid: {
            ids: Array.from(avoid.ids),
            keys: Array.from(avoid.keys),
            artists: Array.isArray(blockedArtists) ? blockedArtists : []
          }
        };
        if (profile) payload.clientProfile = profile;
        return global.fetch('http://127.0.0.1:' + port + '/api/vibe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }).then(function (res) {
        return res && typeof res.json === 'function' ? res.json() : null;
      }).then(function (data) {
        if (!data || !data.success || !Array.isArray(data.tracks)) { stats.failed++; return 0; }
        var added = SmartShuffle.acceptCandidates(data.tracks, state);
        stats.fetched += added;
        return added;
      }).catch(function () {
        stats.failed++;
        return 0;
      }).then(function (added) {
        fetching = false;
        return added;
      });
    }
  };

  global.SmartShuffle = SmartShuffle;
  if (typeof global.window !== 'undefined' && global.window !== global) global.window.SmartShuffle = SmartShuffle;
})(typeof window !== 'undefined' ? window : this);
