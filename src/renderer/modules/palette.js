(function (global) {
  'use strict';

  // Ctrl+K palette: jump to any song you already have, or run a command without
  // hunting through menus. Everything it uses is local - no requests, no new state.

  var MAX_TRACKS = 3000;
  var TRACK_RESULTS = 8;
  var COMMAND_RESULTS = 8;

  var ICONS = {
    play: 'M8 5v14l11-7z',
    next: 'M5 4l10 8-10 8zM19 5v14',
    prev: 'M19 20L9 12l10-8zM5 19V5',
    shuffle: 'M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5',
    repeat: 'M17 1l4 4-4 4M3 11V9a4 4 0 014-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 01-4 4H3',
    music: 'M9 18V5l12-2v13M9 18a3 3 0 11-6 0 3 3 0 016 0zm12-2a3 3 0 11-6 0 3 3 0 016 0z',
    lyrics: 'M4 6h16M4 12h10M4 18h7',
    tv: 'M3 7h18v12H3zM8 3l4 4 4-4',
    mini: 'M3 5h18v14H3zM14 13h5v4h-5z',
    compass: 'M12 2a10 10 0 100 20 10 10 0 000-20zm4 6l-2.5 5.5L8 16l2.5-5.5z',
    heart: 'M12 21s-7-4.6-9-9a5 5 0 019-3 5 5 0 019 3c-2 4.4-9 9-9 9z',
    disc: 'M12 3a9 9 0 100 18 9 9 0 000-18zm0 6a3 3 0 100 6 3 3 0 000-6z',
    folder: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z',
    clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zm0 4v5l4 2',
    chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    queue: 'M4 6h16M4 12h10M4 18h7M17 15v6M14 18h6',
    gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zm8 3l2 1-2 4-2-.6a6 6 0 01-2 1.2L15.4 20h-4.8l-.6-2.4a6 6 0 01-2-1.2L6 17l-2-4 2-1v-2l-2-1 2-4 2 .6a6 6 0 012-1.2L11.4 4h4.8l.6 2.4a6 6 0 012 1.2L21 7l2 4-2 1z',
    moon: 'M20 15a8 8 0 11-9-11 7 7 0 009 11z',
    refresh: 'M21 12a9 9 0 11-3-6.7M21 3v6h-6',
    search: 'M11 4a7 7 0 100 14 7 7 0 000-14zm9 16l-4.5-4.5',
    copy: 'M9 9h10v12H9zM5 15H3V3h12v2',
    logs: 'M4 4h16v16H4zM8 9h8M8 13h8M8 17h4'
  };

  function icon(name) {
    var d = ICONS[name] || ICONS.music;
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + d + '"/></svg>';
  }

  function trackKey(t) {
    if (!t) return '';
    var id = t.id ? String(t.id) : '';
    if (id) return 'id:' + id;
    return ((t.artist || '') + '::' + (t.title || '')).toLowerCase();
  }

  function thumbFor(t) {
    if (!t) return '';
    var base = t.localThumbnail || t.thumbnail || t.cover || t.image || t.artworkUrl || '';
    if (!base && t.id && /^[a-zA-Z0-9_-]{11}$/.test(String(t.id))) {
      base = 'https://i.ytimg.com/vi/' + t.id + '/hqdefault.jpg';
    }
    return typeof base === 'string' ? base : '';
  }

  function pool() {
    var s = global.state || {};
    var out = [];
    var seen = Object.create(null);
    function add(t) {
      if (!t || !t.title || out.length >= MAX_TRACKS) return;
      var key = trackKey(t);
      if (!key || seen[key]) return;
      seen[key] = 1;
      out.push(t);
    }
    if (s.currentTrack) add(s.currentTrack);
    (s.history || []).forEach(add);
    (s.favorites || []).forEach(add);
    (s.localTracks || []).forEach(add);
    (s.queue || []).forEach(add);
    return out;
  }

  // Substring hits always beat scattered subsequence hits, so typing "we" keeps
  // "We Don't Talk Anymore" above a track that merely contains w and e somewhere.
  function score(query, text) {
    if (!query) return 1;
    if (!text) return -1;
    var t = String(text).toLowerCase();
    var q = query.toLowerCase();
    var at = t.indexOf(q);
    if (at === 0) return 1200 - t.length * 0.5;
    if (at > 0) return 1000 - at * 6 - (t.length - q.length) * 0.5;
    var ti = 0;
    var sum = 0;
    for (var i = 0; i < q.length; i++) {
      var found = t.indexOf(q.charAt(i), ti);
      if (found < 0) return -1;
      var boundary = found === 0 || /[\s\-_/(\[.]/.test(t.charAt(found - 1));
      sum += boundary ? 14 : 5;
      ti = found + 1;
    }
    return sum - t.length * 0.25;
  }

  function sleepPill(minutes) {
    return function () {
      var btn = document.querySelector('[data-sleep-minutes="' + minutes + '"]');
      if (btn) btn.click();
    };
  }

  function commands() {
    var api = global.electronAPI || {};
    return [
      { id: 'playpause', label: 'Play / Pause', hint: 'Space', icon: 'play', keywords: 'play pause toggle stop resume', run: function () { if (global.togglePlayPause) global.togglePlayPause(); } },
      { id: 'next', label: 'Next track', hint: 'Ctrl Shift →', icon: 'next', keywords: 'next skip forward', run: function () { if (global.playNext) global.playNext(); } },
      { id: 'prev', label: 'Previous track', hint: 'Ctrl Shift ←', icon: 'prev', keywords: 'previous back', run: function () { if (global.playPrev) global.playPrev(); } },
      { id: 'shuffle', label: 'Toggle shuffle', icon: 'shuffle', keywords: 'random mix order', run: function () { if (global.toggleShuffle) global.toggleShuffle(); } },
      { id: 'repeat', label: 'Toggle repeat', icon: 'repeat', keywords: 'loop', run: function () { if (global.toggleRepeat) global.toggleRepeat(); } },
      { id: 'lyrics', label: 'Toggle lyrics panel', icon: 'lyrics', keywords: 'text subtitles', run: function () { var b = document.getElementById('btn-toggle-lyrics-panel'); if (b) b.click(); } },
      { id: 'karaoke', label: 'Open TV karaoke', icon: 'tv', keywords: 'fullscreen karaoke party', run: function () { if (global.openTvKaraoke) global.openTvKaraoke(); } },
      { id: 'mini', label: 'Toggle mini player', icon: 'mini', keywords: 'small window compact', run: function () { if (global.toggleMiniWindow) global.toggleMiniWindow(); } },
      { id: 'discover', label: 'Go to Discover', icon: 'compass', keywords: 'home search new', run: function () { if (global.switchView) global.switchView('discover'); } },
      { id: 'favorites', label: 'Go to Favorites', icon: 'heart', keywords: 'liked saved', run: function () { if (global.switchView) global.switchView('favorites'); } },
      { id: 'albums', label: 'Go to Albums', icon: 'disc', keywords: 'records', run: function () { if (global.switchView) global.switchView('albums'); } },
      { id: 'local', label: 'Go to Local files', icon: 'folder', keywords: 'offline library disk', run: function () { if (global.switchView) global.switchView('local'); } },
      { id: 'history', label: 'Go to History', icon: 'clock', keywords: 'recent played', run: function () { if (global.switchView) global.switchView('history'); } },
      { id: 'stats', label: 'Go to Listening stats', icon: 'chart', keywords: 'statistics numbers top artists', run: function () { if (global.switchView) global.switchView('stats'); } },
      { id: 'queue', label: 'Go to Queue', icon: 'queue', keywords: 'up next playlist order', run: function () { if (global.switchView) global.switchView('queue'); } },
      { id: 'settings', label: 'Open Settings', icon: 'gear', keywords: 'preferences options', run: function () { if (global.switchView) global.switchView('settings'); } },
      { id: 'sleep15', label: 'Sleep timer: 15 minutes', icon: 'moon', keywords: 'timer sleep stop', run: sleepPill('15') },
      { id: 'sleep30', label: 'Sleep timer: 30 minutes', icon: 'moon', keywords: 'timer sleep stop', run: sleepPill('30') },
      { id: 'sleep60', label: 'Sleep timer: 60 minutes', icon: 'moon', keywords: 'timer sleep stop', run: sleepPill('60') },
      { id: 'sleepEnd', label: 'Sleep timer: end of track', icon: 'moon', keywords: 'timer sleep stop last', run: sleepPill('end') },
      { id: 'sleepOff', label: 'Sleep timer: turn off', icon: 'moon', keywords: 'timer cancel clear', run: sleepPill('off') },
      { id: 'update', label: 'Check for updates', icon: 'refresh', keywords: 'upgrade version new release', run: function () { if (api.checkForUpdates) api.checkForUpdates(); } },
      { id: 'logs', label: 'Open logs folder', icon: 'logs', keywords: 'debug support report', run: function () { if (api.openLogsFolder) api.openLogsFolder(); } },
      { id: 'diag', label: 'Copy diagnostics', icon: 'copy', keywords: 'support bug report paste', run: function () {
        if (!api.getDiagnostics) return;
        Promise.resolve(api.getDiagnostics()).then(function (d) {
          var text = typeof d === 'string' ? d : JSON.stringify(d, null, 2);
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
          else { var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
          if (global.showToast) global.showToast('Diagnostics copied', 'success');
        }).catch(function () {});
      } }
    ];
  }

  var state = { open: false, query: '', items: [], index: 0, mode: 'all', lastFocus: null };
  var backdrop = null;
  var input = null;
  var list = null;

  function ensureDom() {
    if (backdrop) return;
    backdrop = document.createElement('div');
    backdrop.className = 'cmdk-backdrop hidden';
    backdrop.id = 'cmdk-backdrop';
    backdrop.innerHTML = [
      '<div class="cmdk-panel" role="dialog" aria-modal="true" aria-label="Quick actions">',
      '  <div class="cmdk-input-row">',
      '    <span class="cmdk-input-icon">' + icon('search') + '</span>',
      '    <input id="cmdk-input" type="text" autocomplete="off" spellcheck="false" placeholder="Search your music or type > for commands">',
      '    <kbd class="cmdk-esc">Esc</kbd>',
      '  </div>',
      '  <div class="cmdk-list" id="cmdk-list" role="listbox"></div>',
      '  <div class="cmdk-footer">',
      '    <span><kbd>&uarr;</kbd><kbd>&darr;</kbd> navigate</span>',
      '    <span><kbd>&crarr;</kbd> play / run</span>',
      '    <span><kbd>esc</kbd> close</span>',
      '  </div>',
      '</div>'
    ].join('');
    document.body.appendChild(backdrop);
    input = backdrop.querySelector('#cmdk-input');
    list = backdrop.querySelector('#cmdk-list');

    input.addEventListener('input', function () {
      state.query = input.value;
      state.index = 0;
      render();
    });
    backdrop.addEventListener('mousedown', function (e) {
      if (e.target === backdrop) close();
    });
    list.addEventListener('mousemove', function (e) {
      var row = e.target.closest('.cmdk-row');
      if (!row) return;
      var i = Number(row.dataset.index);
      if (Number.isFinite(i) && i !== state.index) {
        state.index = i;
        paintActive();
      }
    });
    list.addEventListener('click', function (e) {
      var row = e.target.closest('.cmdk-row');
      if (!row) return;
      state.index = Number(row.dataset.index);
      activate();
    });
  }

  function paintActive() {
    if (!list) return;
    var rows = list.querySelectorAll('.cmdk-row');
    rows.forEach(function (row, i) {
      var on = i === state.index;
      row.classList.toggle('active', on);
      row.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
    });
  }

  function buildResults(query) {
    var commandMode = query.charAt(0) === '>';
    var q = (commandMode ? query.slice(1) : query).trim();
    var items = [];

    if (!commandMode) {
      var scored = [];
      pool().forEach(function (t) {
        var s = Math.max(score(q, t.title || ''), score(q, (t.artist || '') + ' ' + (t.title || '')) - 40, score(q, t.artist || '') - 80);
        if (s < 0) return;
        scored.push({ s: s, t: t });
      });
      scored.sort(function (a, b) { return b.s - a.s; });
      var tracks = scored.slice(0, q ? TRACK_RESULTS : 6).map(function (entry) {
        var t = entry.t;
        return {
          kind: 'track',
          label: t.title || 'Unknown track',
          sub: t.artist || '',
          art: thumbFor(t),
          track: t,
          list: scored.map(function (e) { return e.t; })
        };
      });
      items = items.concat(tracks);
    }

    var cmdScored = [];
    commands().forEach(function (c) {
      var s = Math.max(score(q, c.label), score(q, c.label + ' ' + (c.keywords || '')) - 30);
      if (s < 0) return;
      cmdScored.push({ s: s, c: c });
    });
    cmdScored.sort(function (a, b) { return b.s - a.s; });
    items = items.concat(cmdScored.slice(0, q ? COMMAND_RESULTS : 6).map(function (entry) {
      return { kind: 'command', label: entry.c.label, sub: entry.c.hint || '', icon: entry.c.icon, run: entry.c.run };
    }));

    if (!commandMode && q.length >= 2) {
      items.push({
        kind: 'web',
        label: 'Search everything for "' + q + '"',
        sub: 'Finds tracks that are not in your library yet',
        icon: 'search',
        query: q
      });
    }
    return items;
  }

  function render() {
    if (!list) {
      if (global.console) global.console.error('[palette] missing nodes', { backdrop: !!backdrop, input: !!input, list: !!list });
      return;
    }
    var items = buildResults(state.query);
    state.items = items;
    if (state.index >= items.length) state.index = 0;
    list.innerHTML = '';
    if (!items.length) {
      var empty = document.createElement('div');
      empty.className = 'cmdk-empty';
      empty.textContent = 'Nothing found. Try a different word.';
      list.appendChild(empty);
      return;
    }

    var lastKind = null;
    var rows = [];
    items.forEach(function (item, i) {
      if (item.kind !== lastKind) {
        lastKind = item.kind;
        var head = document.createElement('div');
        head.className = 'cmdk-group';
        head.textContent = item.kind === 'track'
          ? (state.query.trim() ? 'Your music' : 'Recent')
          : (item.kind === 'web' ? 'Search' : 'Commands');
        list.appendChild(head);
      }
      var row = document.createElement('div');
      row.className = 'cmdk-row';
      row.dataset.index = String(rows.length);
      row.setAttribute('role', 'option');

      var lead;
      if (item.kind === 'track' && item.art) {
        lead = document.createElement('img');
        lead.className = 'cmdk-art';
        lead.src = item.art;
        lead.alt = '';
        lead.onerror = function () { lead.style.visibility = 'hidden'; };
      } else {
        lead = document.createElement('span');
        lead.className = 'cmdk-icon';
        lead.innerHTML = icon(item.icon || 'music');
      }
      row.appendChild(lead);

      var text = document.createElement('span');
      text.className = 'cmdk-text';
      var title = document.createElement('span');
      title.className = 'cmdk-title';
      title.textContent = item.label;
      text.appendChild(title);
      if (item.sub && item.kind !== 'command') {
        var sub = document.createElement('span');
        sub.className = 'cmdk-sub';
        sub.textContent = item.sub;
        text.appendChild(sub);
      }
      row.appendChild(text);

      if (item.kind === 'command' && item.sub) {
        var hint = document.createElement('span');
        hint.className = 'cmdk-hint';
        hint.textContent = item.sub;
        row.appendChild(hint);
      }

      list.appendChild(row);
      rows.push(row);
    });
    state.index = Math.min(state.index, rows.length - 1);
    paintActive();
  }

  function activate() {
    var item = state.items[state.index];
    if (!item) return;
    close();
    if (item.kind === 'track') {
      if (global.playTrack) {
        var list_ = item.list || [];
        var idx = list_.indexOf(item.track);
        global.playTrack(item.track, list_, idx >= 0 ? idx : -1, 'palette');
      }
      return;
    }
    if (item.kind === 'web') {
      if (typeof global.performSearch === 'function') {
        var searchInput = document.getElementById('search-input');
        if (searchInput) searchInput.value = item.query;
        global.performSearch(item.query);
      }
      return;
    }
    try { item.run(); } catch (_) {}
  }

  function open(initialQuery, mode) {
    ensureDom();
    if (!state.open) state.lastFocus = document.activeElement;
    state.open = true;
    state.mode = mode || 'all';
    state.query = initialQuery || '';
    state.index = 0;
    input.value = state.query;
    backdrop.classList.remove('hidden');
    render();
    window.requestAnimationFrame(function () {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    backdrop.classList.add('hidden');
    if (state.lastFocus && state.lastFocus.focus) {
      try { state.lastFocus.focus(); } catch (_) {}
    }
    state.lastFocus = null;
  }

  function isOpen() { return state.open; }

  document.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;

    if (mod && !e.altKey && (e.code === 'KeyK' || e.code === 'KeyP')) {
      // Ctrl+P only counts with Shift (Ctrl+Shift+P), Ctrl+P stays with the app.
      if (e.code === 'KeyP' && !e.shiftKey) return;
      if (e.repeat) return;
      e.preventDefault();
      e.stopPropagation();
      if (state.open) close();
      else open(e.code === 'KeyP' ? '>' : '', 'all');
      return;
    }

    if (!state.open) return;

    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.code === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      if (state.items.length) {
        state.index = (state.index + 1) % state.items.length;
        paintActive();
      }
      return;
    }
    if (e.code === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (state.items.length) {
        state.index = (state.index - 1 + state.items.length) % state.items.length;
        paintActive();
      }
      return;
    }
    if (e.code === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      activate();
      return;
    }
    // Typing in the palette must not trigger player shortcuts behind it.
    e.stopPropagation();
  }, true);

  // One quiet nudge so the shortcut is actually discoverable after the update.
  try {
    if (!global.localStorage.getItem('vengeance_palette_hint')) {
      setTimeout(function () {
        if (state.open) return;
        global.localStorage.setItem('vengeance_palette_hint', '1');
        if (global.showToast) global.showToast('Press Ctrl+K for quick actions', 'success');
      }, 12000);
    }
  } catch (_) {}

  global.VengeancePalette = { open: open, close: close, isOpen: isOpen };
})(window);
