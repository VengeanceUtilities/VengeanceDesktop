/*
 * Listening recap.
 *
 * Playback time is sampled from the media element itself (currentTime deltas),
 * so seeking, buffering and background throttling cannot inflate the numbers.
 * Everything is aggregated per day to keep the stored payload small.
 */

(function () {
'use strict';

var STATS_KEY = 'vengeance_listen_stats';
var MAX_DAYS = 400;
var MAX_META = 1500;
var COUNT_AFTER_MS = 30000;
var DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
var MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

var statsData = null;
var savePending = false;
var saveTimer = 0;
var sessionKey = '';
var sessionMs = 0;
var sessionCounted = false;
var secondsCarry = 0;
var lastCt = 0;
var activeRange = 'week';
var seeded = false;

function dayKey(date) {
  var d = date || new Date();
  var m = String(d.getMonth() + 1).padStart(2, '0');
  var day = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + m + '-' + day;
}

function parseDayKey(key) {
  var parts = String(key || '').split('-');
  if (parts.length !== 3) return null;
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return isNaN(d.getTime()) ? null : d;
}

function cleanArtistName(value) {
  return String(value || '').replace(/\s+-\s+topic$/i, '').replace(/vevo$/i, '').trim();
}

function hashHue(text) {
  var h = 0;
  var s = String(text || '');
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

function escapeText(value) {
  if (typeof escapeHtml === 'function') {
    try { return escapeHtml(String(value == null ? '' : value)); } catch (_) {}
  }
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatListenTime(seconds) {
  var s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return s + ' sec';
  var m = Math.round(s / 60);
  if (m < 60) return m + ' min';
  var h = Math.floor(m / 60);
  var rest = m % 60;
  return h + ' hr' + (rest ? ' ' + rest + ' min' : '');
}

function loadStats() {
  if (statsData) return statsData;
  var parsed = null;
  try { parsed = JSON.parse(localStorage.getItem(STATS_KEY) || 'null'); } catch (_) { parsed = null; }
  if (!parsed || typeof parsed !== 'object') parsed = { v: 1, days: {}, meta: {} };
  if (!parsed.days || typeof parsed.days !== 'object') parsed.days = {};
  if (!parsed.meta || typeof parsed.meta !== 'object') parsed.meta = {};
  statsData = parsed;
  return statsData;
}

function saveStats(force) {
  if (!statsData) return;
  if (!force) {
    if (savePending) return;
    savePending = true;
    saveTimer = setTimeout(function () { savePending = false; saveStats(true); }, 15000);
    return;
  }
  try { localStorage.setItem(STATS_KEY, JSON.stringify(statsData)); } catch (_) {}
}

function pruneStats() {
  var data = loadStats();
  var keys = Object.keys(data.days);
  if (keys.length > MAX_DAYS) {
    keys.sort();
    for (var i = 0; i < keys.length - MAX_DAYS; i++) delete data.days[keys[i]];
  }
  var metaKeys = Object.keys(data.meta);
  if (metaKeys.length > MAX_META) {
    metaKeys.sort(function (a, b) { return (data.meta[a].m || 0) - (data.meta[b].m || 0); });
    for (var j = 0; j < metaKeys.length - MAX_META; j++) delete data.meta[metaKeys[j]];
  }
}

function ensureDay(key) {
  var data = loadStats();
  var day = data.days[key];
  if (!day) {
    day = { s: 0, t: {}, a: {}, tp: {}, ap: {} };
    data.days[key] = day;
  }
  if (!day.t) day.t = {};
  if (!day.a) day.a = {};
  if (!day.tp) day.tp = {};
  if (!day.ap) day.ap = {};
  return day;
}

function trackKeyFor(track) {
  if (!track) return '';
  if (typeof getTrackCanonicalId === 'function') {
    try {
      var key = getTrackCanonicalId(track);
      if (key) return key;
    } catch (_) {}
  }
  return String(track.id || track.url || track.title || '');
}

function rememberTrackMeta(key, track) {
  if (!key || !track) return;
  var data = loadStats();
  var thumb = track.thumbnail || track.thumb || track.cover || '';
  data.meta[key] = {
    t: String(track.title || 'Unknown title'),
    a: String(cleanArtistName(track.artist) || ''),
    p: String(track.platform || ''),
    i: String(track.id || ''),
    u: String(track.url || ''),
    th: String(thumb || ''),
    m: Date.now()
  };
}

function addSeconds(track, seconds) {
  if (!track || !seconds || seconds <= 0) return;
  var key = trackKeyFor(track);
  if (!key) return;
  var day = ensureDay(dayKey());
  var artist = cleanArtistName(track.artist);
  day.s = (day.s || 0) + seconds;
  day.t[key] = (day.t[key] || 0) + seconds;
  if (artist) day.a[artist] = (day.a[artist] || 0) + seconds;
  var meta = loadStats().meta[key];
  if (!meta || meta.t !== String(track.title || '')) rememberTrackMeta(key, track);
  saveStats(false);
}

function countPlay(track) {
  var key = trackKeyFor(track);
  if (!key) return;
  var day = ensureDay(dayKey());
  var artist = cleanArtistName(track.artist);
  day.tp[key] = (day.tp[key] || 0) + 1;
  if (artist) day.ap[artist] = (day.ap[artist] || 0) + 1;
  saveStats(false);
}

function getAudio() {
  if (typeof el !== 'undefined' && el && el.nativeAudio) return el.nativeAudio;
  return document.getElementById('native-audio');
}

// Playback time comes from media time, not wall-clock timers: a paused or
// buffering element reports no progress, so idle time never counts.
function sampleListen() {
  var track = (typeof state !== 'undefined' && state) ? state.currentTrack : null;
  var audio = getAudio();
  var key = track ? trackKeyFor(track) : '';
  if (key !== sessionKey) {
    sessionKey = key;
    sessionMs = 0;
    sessionCounted = false;
    secondsCarry = 0;
    lastCt = audio ? (Number(audio.currentTime) || 0) : 0;
  }
  if (!track || !audio) return;
  var ct = Number(audio.currentTime) || 0;
  var step = ct - lastCt;
  lastCt = ct;
  if (audio.paused || audio.ended) return;
  if (!(step > 0) || step > 3) return;
  var rate = Number(audio.playbackRate) || 1;
  var listened = step / rate;
  sessionMs += listened * 1000;
  secondsCarry += listened;
  if (secondsCarry >= 1) {
    var whole = Math.floor(secondsCarry);
    secondsCarry -= whole;
    addSeconds(track, whole);
  }
  if (!sessionCounted && sessionMs >= COUNT_AFTER_MS) {
    sessionCounted = true;
    countPlay(track);
  }
}

function flushStats() {
  saveStats(true);
  pruneStats();
}

// Older builds never tracked anything, but the play history already holds
// what people listened to. Import it once so the first recap is not empty.
function seedFromHistory() {
  if (seeded) return;
  var data = loadStats();
  if (data.seeded) { seeded = true; return; }
  var history = (typeof state !== 'undefined' && state && Array.isArray(state.history)) ? state.history : [];
  if (!history.length) return;
  seeded = true;
  history.forEach(function (track) {
    if (!track || !track.title) return;
    var key = trackKeyFor(track);
    if (!key) return;
    var when = Number(track.playedAt) || 0;
    var day = ensureDay(when ? dayKey(new Date(when)) : dayKey());
    var artist = cleanArtistName(track.artist);
    var duration = Number(track.duration) || 0;
    var seconds = Math.min(900, Math.max(30, duration || 180));
    day.s = (day.s || 0) + seconds;
    day.t[key] = (day.t[key] || 0) + seconds;
    if (artist) day.a[artist] = (day.a[artist] || 0) + seconds;
    day.tp[key] = (day.tp[key] || 0) + 1;
    if (artist) day.ap[artist] = (day.ap[artist] || 0) + 1;
    rememberTrackMeta(key, track);
  });
  data.seeded = true;
  pruneStats();
  saveStats(true);
}
function daysInRange(range) {
  var data = loadStats();
  var keys = Object.keys(data.days);
  keys.sort();
  var now = new Date();
  var out = [];
  if (range === 'all') {
    if (!keys.length) return out;
    var first = parseDayKey(keys[0]) || now;
    var cursor = new Date(first.getFullYear(), first.getMonth(), first.getDate());
    var guard = 0;
    while (cursor.getTime() <= now.getTime() && guard < MAX_DAYS + 10) {
      out.push(dayKey(cursor));
      cursor.setDate(cursor.getDate() + 1);
      guard++;
    }
    return out;
  }
  var span = range === 'week' ? 7 : (range === 'month' ? 30 : 365);
  for (var i = span - 1; i >= 0; i--) {
    var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push(dayKey(d));
  }
  return out;
}

function collectRange(range) {
  var data = loadStats();
  var days = daysInRange(range);
  var result = { seconds: 0, plays: 0, days: [], tracks: {}, artists: {} };
  days.forEach(function (key) {
    var day = data.days[key];
    var seconds = day ? (day.s || 0) : 0;
    result.days.push({ key: key, seconds: seconds });
    if (!day) return;
    result.seconds += seconds;
    result.plays += Object.keys(day.tp || {}).reduce(function (sum, k) { return sum + (day.tp[k] || 0); }, 0);
    Object.keys(day.t || {}).forEach(function (k) {
      var item = result.tracks[k] || (result.tracks[k] = { key: k, seconds: 0, plays: 0 });
      item.seconds += day.t[k] || 0;
    });
    Object.keys(day.tp || {}).forEach(function (k) {
      var item = result.tracks[k];
      if (item) item.plays += day.tp[k] || 0;
    });
    Object.keys(day.a || {}).forEach(function (name) {
      var item = result.artists[name] || (result.artists[name] = { name: name, seconds: 0, plays: 0 });
      item.seconds += day.a[name] || 0;
    });
    Object.keys(day.ap || {}).forEach(function (name) {
      var item = result.artists[name];
      if (item) item.plays += day.ap[name] || 0;
    });
  });
  return result;
}

function chartSeries(range, days) {
  if (range === 'year' || range === 'all') {
    var buckets = {};
    days.forEach(function (item) {
      var d = parseDayKey(item.key);
      if (!d) return;
      var label = MONTH_LABELS[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2);
      var bucket = buckets[label] || (buckets[label] = { label: label, seconds: 0, sort: d.getFullYear() * 12 + d.getMonth() });
      bucket.seconds += item.seconds;
    });
    return Object.keys(buckets).map(function (k) { return buckets[k]; })
      .sort(function (a, b) { return a.sort - b.sort; })
      .slice(-12);
  }
  return days.map(function (item) {
    var d = parseDayKey(item.key);
    return {
      label: d ? (range === 'week' ? DAY_LABELS[d.getDay()] : String(d.getDate())) : '',
      seconds: item.seconds,
      isToday: item.key === dayKey()
    };
  });
}

function listeningStreak() {
  var data = loadStats();
  var streak = 0;
  var cursor = new Date();
  // A day still counts when it started yesterday and the streak just broke today.
  if (!(data.days[dayKey(cursor)] || {}).s) cursor.setDate(cursor.getDate() - 1);
  for (var i = 0; i < MAX_DAYS; i++) {
    var day = data.days[dayKey(cursor)];
    if (!day || !day.s) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function trackFromMeta(key) {
  var meta = loadStats().meta[key] || {};
  return {
    key: key,
    title: meta.t || 'Unknown title',
    artist: meta.a || '',
    platform: meta.p || '',
    id: meta.i || '',
    url: meta.u || '',
    thumbnail: meta.th || ''
  };
}

function thumbFor(track) {
  if (track && track.thumbnail) return track.thumbnail;
  if (track && typeof getTrackThumbUrl === 'function') {
    try { return getTrackThumbUrl(track) || ''; } catch (_) {}
  }
  return '';
}

function renderChart(series, range) {
  var host = document.getElementById('stats-chart');
  if (!host) return;
  var max = 0;
  series.forEach(function (item) { if (item.seconds > max) max = item.seconds; });
  if (!series.length || max <= 0) { host.innerHTML = ''; return; }
  var showLabels = series.length <= 31;
  var step = range === 'month' ? 5 : 1;
  var html = '';
  series.forEach(function (item, index) {
    var pct = max > 0 ? Math.max(2, Math.round((item.seconds / max) * 100)) : 0;
    var label = '';
    if (showLabels) {
      if (range === 'month') label = (index % step === 0) ? item.label : '';
      else label = item.label;
    }
    html += '<div class="stats-bar-wrap' + (item.isToday ? ' is-today' : '') + '" title="' + escapeText(item.label + ' - ' + formatListenTime(item.seconds)) + '">'
      + '<div class="stats-bar" style="height:' + pct + '%"></div>'
      + '<span class="stats-bar-label">' + escapeText(label) + '</span>'
      + '</div>';
  });
  host.innerHTML = html;
}

function avatarClass(name) {
  return 'style="--avatar-hue:' + hashHue(name) + '"';
}

function initialsFor(name) {
  var parts = String(name || '?').trim().split(/\s+/);
  var first = (parts[0] || '?').charAt(0);
  var second = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return (first + second).toUpperCase();
}

function readJsonObject(key) {
  try {
    var raw = localStorage.getItem(key);
    var parsed = raw ? JSON.parse(raw) : null;
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch (_) { return {}; }
}

var ARTIST_META_KEY = 'vengeance_artist_meta_cache';
var artistMetaCache = null;
var artistImgPending = {};

function readArtistMeta() {
  if (artistMetaCache) return artistMetaCache;
  artistMetaCache = readJsonObject(ARTIST_META_KEY, {}) || {};
  return artistMetaCache;
}

function artistAvatarFor(name) {
  var key = String(name || '').toLowerCase().trim();
  if (!key) return '';
  var meta = readArtistMeta();
  var entry = meta[key];
  return (entry && entry.avatar) ? String(entry.avatar) : '';
}

function artistAvatarHtml(name, thumbMap) {
  var src = artistAvatarFor(name);
  if (!src && thumbMap) {
    src = thumbMap[String(name || '').toLowerCase().trim()] || '';
  }
  if (src) {
    return '<span class="stats-avatar"><img src="' + escapeText(src) + '" alt="" loading="lazy" referrerpolicy="no-referrer"></span>';
  }
  return '<span class="stats-avatar">' + escapeText(initialsFor(name)) + '</span>';
}

function artistThumbMap() {
  var data = loadStats();
  var map = {};
  var meta = (data && data.meta) || {};
  for (var key in meta) {
    if (!Object.prototype.hasOwnProperty.call(meta, key)) continue;
    var entry = meta[key];
    if (!entry || !entry.a || !entry.th) continue;
    var lower = String(entry.a).toLowerCase().trim();
    if (!lower || map[lower]) continue;
    map[lower] = String(entry.th);
  }
  return map;
}

function paintArtistAvatar(name, url) {
  var rows = document.querySelectorAll('#stats-top-artists .stats-artist-row');
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-artist') !== name) continue;
    var box = rows[i].querySelector('.stats-avatar');
    if (!box) continue;
    box.innerHTML = '<img src="' + escapeText(url) + '" alt="" loading="lazy" referrerpolicy="no-referrer">';
  }
}

function cacheArtistAvatar(name, url) {
  if (!url) return;
  var key = String(name || '').toLowerCase().trim();
  if (!key) return;
  var all = readJsonObject(ARTIST_META_KEY, {}) || {};
  var entry = all[key] || {};
  if (entry.avatar === url) return;
  entry.avatar = url;
  all[key] = entry;
  artistMetaCache = all;
  try { localStorage.setItem(ARTIST_META_KEY, JSON.stringify(all)); } catch (_) {}
}

function fetchArtistAvatar(name, port) {
  if (artistImgPending[name]) return;
  artistImgPending[name] = true;
  var url = 'http://127.0.0.1:' + port + '/api/artist?name=' + encodeURIComponent(name);
  var controller = (typeof AbortController === 'function') ? new AbortController() : null;
  var timer = controller ? setTimeout(function () { controller.abort(); }, 7000) : 0;
  fetch(url, controller ? { signal: controller.signal } : undefined)
    .then(function (res) { return res.json(); })
    .then(function (data) {
      var art = (data && data.success && data.artist) ? (data.artist.avatar || data.artist.banner || '') : '';
      if (!art) return;
      cacheArtistAvatar(name, art);
      paintArtistAvatar(name, art);
    })
    .catch(function () {})
    .then(function () {
      if (timer) clearTimeout(timer);
      delete artistImgPending[name];
    });
}

function hydrateArtistImages(names) {
  var port = (typeof state !== 'undefined' && state && state.serverPort) || 0;
  if (!port || typeof fetch !== 'function') return;
  var wanted = [];
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    if (!name || artistAvatarFor(name)) continue;
    wanted.push(name);
  }
  if (!wanted.length) return;
  var index = 0;
  function next() {
    if (index >= wanted.length) return;
    var name = wanted[index++];
    fetchArtistAvatar(name, port);
    setTimeout(next, 220);
  }
  next();
}

function renderArtists(artists) {
  var host = document.getElementById('stats-top-artists');
  var hint = document.getElementById('stats-top-artists-hint');
  if (!host) return;
  var list = artists.slice(0, 10);
  var max = list.length ? list[0].seconds : 1;
  var thumbs = artistThumbMap();
  if (hint) hint.textContent = list.length ? 'top ' + list.length : '';
  if (!list.length) { host.innerHTML = '<p class="recap-none">No artists in this period.</p>'; return; }
  host.innerHTML = list.map(function (item, index) {
    var pct = Math.max(4, Math.round((item.seconds / (max || 1)) * 100));
    return '<button type="button" class="stats-artist-row" data-artist="' + escapeText(item.name) + '">'
      + '<span class="stats-rank">' + (index + 1) + '</span>'
      + artistAvatarHtml(item.name, thumbs)
      + '<span class="stats-artist-body">'
      + '<span class="stats-artist-name">' + escapeText(item.name) + '</span>'
      + '<span class="stats-artist-track"><span class="stats-artist-fill" style="width:' + pct + '%"></span></span>'
      + '</span>'
      + '<span class="stats-artist-time">' + escapeText(formatListenTime(item.seconds)) + '</span>'
      + '</button>';
  }).join('');
  hydrateArtistImages(list.map(function (item) { return item.name; }));
}

function renderTracks(tracks) {
  var host = document.getElementById('stats-top-tracks');
  var hint = document.getElementById('stats-top-tracks-hint');
  if (!host) return;
  var list = tracks.slice(0, 10);
  if (hint) hint.textContent = list.length ? 'top ' + list.length : '';
  if (!list.length) { host.innerHTML = '<p class="recap-none">No tracks in this period.</p>'; return; }
  host.innerHTML = list.map(function (item, index) {
    var track = trackFromMeta(item.key);
    var thumb = thumbFor(track);
    var cover = thumb
      ? '<span class="stats-track-cover"><img src="' + escapeText(thumb) + '" alt="" loading="lazy"></span>'
      : '<span class="stats-track-cover stats-track-cover-empty">&#9835;</span>';
    return '<button type="button" class="stats-track-row" data-index="' + index + '">'
      + '<span class="stats-rank">' + (index + 1) + '</span>'
      + cover
      + '<span class="stats-track-meta">'
      + '<span class="stats-track-title">' + escapeText(track.title) + '</span>'
      + '<span class="stats-track-artist">' + escapeText(track.artist || 'Unknown artist') + '</span>'
      + '</span>'
      + '<span class="stats-track-stat">'
      + '<strong>' + escapeText(formatListenTime(item.seconds)) + '</strong>'
      + '<span>' + (item.plays || 0) + (item.plays === 1 ? ' play' : ' plays') + '</span>'
      + '</span>'
      + '</button>';
  }).join('');
}

var currentTrackList = [];

function sortTracks(tracks) {
  return Object.keys(tracks).map(function (k) { return tracks[k]; }).sort(function (a, b) {
    if (b.seconds !== a.seconds) return b.seconds - a.seconds;
    return (b.plays || 0) - (a.plays || 0);
  });
}

function sortArtists(artists) {
  return Object.keys(artists).map(function (k) { return artists[k]; }).sort(function (a, b) {
    if (b.seconds !== a.seconds) return b.seconds - a.seconds;
    return (b.plays || 0) - (a.plays || 0);
  });
}

function setText(id, value) {
  var node = document.getElementById(id);
  if (node) node.textContent = value;
}

function rangeLabel(range) {
  if (range === 'week') return 'this week';
  if (range === 'month') return 'the last 30 days';
  if (range === 'year') return 'the last 12 months';
  return 'all time';
}

function chartHintFor(range) {
  if (range === 'week') return 'last 7 days';
  if (range === 'month') return 'last 30 days';
  if (range === 'year') return 'month by month';
  return 'month by month';
}

function renderStatsView() {
  seedFromHistory();
  var data = loadStats();
  var collected = collectRange(activeRange);
  var allTime = collectRange('all');
  if (collected.seconds <= 0 && activeRange !== 'all' && allTime.seconds > 0) {
    activeRange = 'all';
    collected = allTime;
  }
  document.querySelectorAll('#view-stats .stats-tab').forEach(function (tab) {
    tab.classList.toggle('active', tab.getAttribute('data-range') === activeRange);
  });
  var emptyEl = document.getElementById('stats-empty');
  var gridEl = document.querySelector('#view-stats .recap-grid');
  var panels = document.querySelectorAll('#view-stats .recap-panel, #view-stats .recap-columns');
  var hasAny = allTime.seconds > 0;
  if (emptyEl) emptyEl.hidden = hasAny;
  if (gridEl) gridEl.hidden = !hasAny;
  panels.forEach(function (node) { node.hidden = !hasAny; });
  if (!hasAny) {
    setText('recap-sub', 'Start playing something and this page fills up on its own.');
    return;
  }
  var tracks = sortTracks(collected.tracks);
  var artists = sortArtists(collected.artists);
  var streak = listeningStreak();
  setText('stats-total-time', formatListenTime(collected.seconds));
  setText('stats-total-plays', String(collected.plays));
  setText('stats-total-artists', String(artists.length));
  setText('stats-streak', String(streak));
  setText('stats-total-hint', rangeLabel(activeRange));
  var topArtist = artists.length ? artists[0].name : '';
  var sub = formatListenTime(collected.seconds) + ' of music' + (topArtist ? ' - ' + topArtist + ' leads the way' : '');
  setText('recap-sub', sub);
  renderChart(chartSeries(activeRange, collected.days), activeRange);
  setText('stats-chart-hint', chartHintFor(activeRange));
  renderArtists(artists);
  currentTrackList = tracks.slice(0, 10).map(function (item) { return trackFromMeta(item.key); });
  renderTracks(tracks);
  bindRowActions();
}

function bindRowActions() {
  document.querySelectorAll('#stats-top-artists .stats-artist-row').forEach(function (row) {
    row.addEventListener('click', function () {
      var name = row.getAttribute('data-artist') || '';
      if (!name) return;
      if (typeof openArtistProfile === 'function') openArtistProfile(name);
    });
  });
  document.querySelectorAll('#stats-top-tracks .stats-track-row').forEach(function (row) {
    row.addEventListener('click', function () {
      var index = Number(row.getAttribute('data-index'));
      var track = currentTrackList[index];
      if (!track || typeof playTrack !== 'function') return;
      playTrack(track, currentTrackList.slice(), index);
    });
  });
}

function resetStats() {
  statsData = { v: 1, days: {}, meta: {}, seeded: true };
  seeded = true;
  try { localStorage.setItem(STATS_KEY, JSON.stringify(statsData)); } catch (_) {}
  renderStatsView();
}

function bindStatsView() {
  document.querySelectorAll('#view-stats .stats-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      var next = tab.getAttribute('data-range');
      if (!next || next === activeRange) return;
      activeRange = next;
      renderStatsView();
    });
  });
  var resetBtn = document.getElementById('btn-clear-stats');
  var confirmBox = document.getElementById('stats-confirm');
  var cancelBtn = document.getElementById('stats-confirm-cancel');
  var okBtn = document.getElementById('stats-confirm-ok');
  if (resetBtn && confirmBox) resetBtn.addEventListener('click', function () { confirmBox.hidden = false; });
  if (cancelBtn && confirmBox) cancelBtn.addEventListener('click', function () { confirmBox.hidden = true; });
  if (okBtn && confirmBox) okBtn.addEventListener('click', function () { confirmBox.hidden = true; resetStats(); });
  if (confirmBox) confirmBox.addEventListener('click', function (event) { if (event.target === confirmBox) confirmBox.hidden = true; });
}

window.renderStatsView = renderStatsView;

bindStatsView();

var audioEl = getAudio();
if (audioEl && audioEl.addEventListener) {
  audioEl.addEventListener('timeupdate', sampleListen);
  audioEl.addEventListener('playing', function () { lastCt = Number(audioEl.currentTime) || 0; });
}
setInterval(sampleListen, 1000);

window.addEventListener('beforeunload', flushStats);
document.addEventListener('visibilitychange', function () { if (document.hidden) flushStats(); });

})();
