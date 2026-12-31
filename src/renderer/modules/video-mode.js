/* Vengeance Desktop — Music Video Engine & Fullscreen Video Player */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  var STORAGE_HEIGHT = 'vengeance_video_height';
  var STORAGE_FIT = 'vengeance_video_fit';
  var STORAGE_LYRICS = 'vengeance_video_lyrics';
  var STORAGE_OVERRIDES = 'vengeance_video_overrides';
  var STORAGE_OFFSETS = 'vengeance_video_offsets';

  var SURFACES = [
    { video: 'right-panel-cover-video', art: 'right-panel-cover', isTv: false },
    { video: 'tv-cover-video', art: 'tv-cover', isTv: true }
  ];

  // Runtime state
  var mode = 'off'; // 'off' | 'fullscreen' | 'cover'
  var currentTrackKey = '';
  var currentVideo = null;
  var currentCandidates = [];
  var availCache = Object.create(null); // trackKey -> { available, video, candidates, rawCandidates, failedNet }
  var inflightAvail = Object.create(null);
  var loadToken = 0;
  var streamRetryCount = 0;
  var desiredHeight = loadPrefInt(STORAGE_HEIGHT, 720, [480, 720, 1080]);
  var fillFit = loadPrefStr(STORAGE_FIT, 'contain') === 'cover';
  var lyricsOverlayEnabled = loadPrefStr(STORAGE_LYRICS, '1') !== '0';

  var isDraggingSeek = false;
  var idleTimer = null;
  var flashTimer = null;
  var driftTimer = null;
  var loadWatchdogTimer = null;
  var streamFetchController = null;
  var sameVideoMidFails = 0;
  var revealSafetyTimer = null;
  var lastHardSeekAt = 0;
  var lastLyricText = '';

  function loadPrefStr(k, fallback) {
    try {
      var v = localStorage.getItem(k);
      return v === null ? fallback : v;
    } catch (_) { return fallback; }
  }

  function loadPrefInt(k, fallback, allowed) {
    try {
      var n = parseInt(localStorage.getItem(k), 10);
      if (allowed && allowed.indexOf(n) !== -1) return n;
      return isNaN(n) ? fallback : n;
    } catch (_) { return fallback; }
  }

  function savePref(k, val) {
    try { localStorage.setItem(k, String(val)); } catch (_) {}
  }

  function loadJsonMap(key) {
    try {
      var parsed = JSON.parse(localStorage.getItem(key) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) { return {}; }
  }

  function saveJsonMap(key, map, maxKeys) {
    try {
      var keys = Object.keys(map);
      if (keys.length > maxKeys) {
        var trimmed = {};
        keys.slice(keys.length - maxKeys).forEach(function (k) { trimmed[k] = map[k]; });
        map = trimmed;
      }
      localStorage.setItem(key, JSON.stringify(map));
    } catch (_) {}
  }

  function ensureServerPort() {
    if (typeof state !== 'undefined' && state && state.serverPort > 0) {
      return Promise.resolve(state.serverPort);
    }
    if (typeof window !== 'undefined' && window.electronAPI && typeof window.electronAPI.getServerPort === 'function') {
      return window.electronAPI.getServerPort().then(function (p) {
        if (p && typeof state !== 'undefined' && state) state.serverPort = p;
        return p || 38472;
      }).catch(function () { return 38472; });
    }
    return Promise.resolve(38472);
  }

  function getServerBase() {
    var port = (typeof state !== 'undefined' && state && state.serverPort > 0) ? state.serverPort : 38472;
    return 'http://127.0.0.1:' + port;
  }

  function getAudioEl() {
    return (typeof el !== 'undefined' && el && el.nativeAudio) || $('native-audio');
  }

  function getCurrentTrack() {
    return (typeof state !== 'undefined' && state && state.currentTrack) ? state.currentTrack : null;
  }

  function isPlayableOnlineTrack(track) {
    if (!track || !track.title) return false;
    var p = String(track.platform || '').toLowerCase();
    if (p === 'local' || p === 'downloaded' || p === 'offline') return false;
    if (track.isLocal || track.isOffline) return false;
    return true;
  }

  function makeTrackKey(track) {
    if (!track) return '';
    return String(track.artist || '').trim().toLowerCase() + '|' + String(track.title || '').trim().toLowerCase();
  }

  function getTrackOverride(trackKey) {
    if (!trackKey) return null;
    var map = loadJsonMap(STORAGE_OVERRIDES);
    return map[trackKey] || null;
  }

  function setTrackOverride(trackKey, videoObj) {
    if (!trackKey || !videoObj || !videoObj.id) return;
    var map = loadJsonMap(STORAGE_OVERRIDES);
    map[trackKey] = {
      id: videoObj.id,
      title: videoObj.title || '',
      channel: videoObj.channel || '',
      duration: Number(videoObj.duration) || 0,
      thumbnail: videoObj.thumbnail || '',
      url: videoObj.url || ('https://www.youtube.com/watch?v=' + videoObj.id)
    };
    saveJsonMap(STORAGE_OVERRIDES, map, 140);
  }

  function getVideoOffset(videoId) {
    if (!videoId) return 0;
    var map = loadJsonMap(STORAGE_OFFSETS);
    var v = Number(map[videoId]);
    return Number.isFinite(v) ? Math.max(-45, Math.min(45, v)) : 0;
  }

  function setVideoOffset(videoId, sec) {
    if (!videoId) return;
    var clamped = Math.round(Math.max(-45, Math.min(45, Number(sec) || 0)) * 100) / 100;
    var map = loadJsonMap(STORAGE_OFFSETS);
    if (Math.abs(clamped) < 0.01) delete map[videoId];
    else map[videoId] = clamped;
    saveJsonMap(STORAGE_OFFSETS, map, 250);
    updateOffsetReadouts();
    syncVideoToAudio(true);
  }

  function getToggleBtn() { return $('btn-toggle-video-mode'); }
  function getTvToggleBtn() { return $('btn-tvk-video-mode'); }
  function getReadyDot() { return $('video-mode-ready-dot'); }
  function getOverlay() { return $('v-video-player-overlay'); }
  function getFullscreenVideoEl() { return $('v-fullscreen-video'); }

  function isTvOpen() {
    var k = $('tv-karaoke');
    return !!(k && !k.classList.contains('hidden'));
  }

  function fmtDur(sec) {
    if (typeof formatDuration === 'function') return formatDuration(sec);
    var s = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(s / 60);
    var rem = s % 60;
    return m + ':' + (rem < 10 ? '0' : '') + rem;
  }

  function getSafeDuration() {
    if (typeof getReliableTrackDuration === 'function') {
      var d = getReliableTrackDuration();
      if (d > 0) return d;
    }
    var audio = getAudioEl();
    if (audio && Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
    var t = getCurrentTrack();
    return (t && Number(t.duration)) || 0;
  }

  function computeSuggestedIntroOffset() {
    if (!currentVideo) return 0;
    var vDur = Number(currentVideo.duration) || 0;
    var fs = getFullscreenVideoEl();
    if (vDur <= 0 && fs && Number.isFinite(fs.duration) && fs.duration > 0) vDur = fs.duration;
    var tDur = getSafeDuration();
    if (vDur <= 0 || tDur <= 0) return 0;
    var diff = Math.round((vDur - tDur) * 2) / 2;
    return (diff >= 2 && diff <= 75) ? diff : 0;
  }

  function showHudFlash(text) {
    var elFlash = $('v-vp-hud-flash');
    if (!elFlash) return;
    elFlash.textContent = text;
    elFlash.classList.remove('hidden');
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(function () {
      elFlash.classList.add('hidden');
    }, 950);
  }

  function setLoadingOverlay(show, message) {
    var box = $('v-vp-loading');
    var txt = $('v-vp-loading-text');
    if (txt && message) txt.textContent = message;
    if (box) box.classList.toggle('hidden', !show);
  }

  function setEmptyOverlay(show, title, sub) {
    var box = $('v-vp-empty');
    var t = $('v-vp-empty-title');
    var s = $('v-vp-empty-sub');
    if (t && title) t.textContent = title;
    if (s && sub) s.textContent = sub;
    if (box) box.classList.toggle('hidden', !show);
  }

  function updateButtonsUI() {
    var track = getCurrentTrack();
    var playable = isPlayableOnlineTrack(track);
    var cache = currentTrackKey ? availCache[currentTrackKey] : null;
    var override = currentTrackKey ? getTrackOverride(currentTrackKey) : null;
    var hasAuto = !!(override || (cache && cache.available));

    var btn = getToggleBtn();
    if (btn) {
      btn.classList.toggle('hidden', !playable);
      btn.classList.toggle('active', mode !== 'off');
      btn.title = mode === 'fullscreen'
        ? 'Close Fullscreen Video Player'
        : (hasAuto ? 'Open Fullscreen Music Video (Right-click: Cover Video)' : 'Open Video Player / Pick Video');
    }

    var dot = getReadyDot();
    if (dot) dot.classList.toggle('hidden', !playable || !hasAuto);

    var tvBtn = getTvToggleBtn();
    if (tvBtn) {
      tvBtn.classList.toggle('hidden', !playable);
      tvBtn.classList.toggle('active', mode !== 'off');
      tvBtn.title = mode === 'fullscreen'
        ? 'Close Fullscreen Video Player'
        : 'Open Fullscreen Video Player (Right-click: Cover Video)';
    }

    var rpVid = $('right-panel-cover-video');
    var rpExpand = $('btn-rp-expand-video');
    var rpShowing = !!(rpVid && rpVid.__ready && !rpVid.classList.contains('hidden'));
    if (rpExpand) rpExpand.classList.toggle('hidden', !rpShowing);

    var tvVid = $('tv-cover-video');
    var tvExpand = $('btn-tv-expand-video');
    var tvShowing = !!(tvVid && tvVid.__ready && !tvVid.classList.contains('hidden'));
    if (tvExpand) tvExpand.classList.toggle('hidden', !tvShowing);
  }

  function updateMetadataUI() {
    var track = getCurrentTrack();
    var titleEl = $('v-vp-track-title');
    var metaEl = $('v-vp-track-meta');
    var coverEl = $('v-vp-mini-cover');
    var posterEl = $('v-vp-poster');
    var badgeEl = $('v-vp-video-source-badge');

    var coverUrl = (track && (track.cover || track.thumbnail)) || '';
    if (titleEl) titleEl.textContent = (track && track.title) ? track.title : 'No track playing';

    var metaParts = [];
    if (track && track.artist) metaParts.push(track.artist);
    if (currentVideo && currentVideo.channel) metaParts.push(currentVideo.channel);
    else if (currentVideo && currentVideo.title) metaParts.push(currentVideo.title);
    if (metaEl) metaEl.textContent = metaParts.join(' • ') || 'Music Video';

    if (badgeEl) {
      badgeEl.textContent = currentVideo
        ? (currentVideo.channel || currentVideo.title || 'YouTube Video')
        : '';
    }

    if (coverEl) {
      if (coverUrl) { coverEl.src = coverUrl; coverEl.style.visibility = ''; }
      else coverEl.style.visibility = 'hidden';
    }
    if (posterEl) {
      if (coverUrl) {
        posterEl.src = coverUrl;
        posterEl.classList.remove('hidden');
      } else {
        posterEl.classList.add('hidden');
      }
    }
  }

  function syncControlsFromMainUI() {
    var audio = getAudioEl();
    var btnPlay = $('btn-vp-play');
    if (btnPlay) {
      var playing = !!(audio && !audio.paused && !audio.ended);
      var playIc = btnPlay.querySelector('.v-vp-play-icon');
      var pauseIc = btnPlay.querySelector('.v-vp-pause-icon');
      if (playIc) playIc.classList.toggle('hidden', playing);
      if (pauseIc) pauseIc.classList.toggle('hidden', !playing);
    }

    var syncClass = function (srcId, dstId, cls) {
      var s = $(srcId);
      var d = $(dstId);
      if (s && d) d.classList.toggle(cls, s.classList.contains(cls));
    };
    syncClass('btn-shuffle', 'btn-vp-shuffle', 'active');
    syncClass('btn-repeat', 'btn-vp-repeat', 'active');
    syncClass('btn-toggle-fav', 'btn-vp-fav', 'active');
    syncClass('btn-toggle-fav', 'btn-vp-fav', 'is-fav');

    var volSlider = $('v-vp-volume-slider');
    var mainVol = $('volume-slider');
    if (volSlider && mainVol && document.activeElement !== volSlider) {
      volSlider.value = mainVol.value;
    }

    var muteBtn = $('btn-vp-mute');
    var mainMutedIc = $('volume-muted-icon');
    if (muteBtn && mainMutedIc) {
      var muted = !mainMutedIc.classList.contains('hidden');
      muteBtn.classList.toggle('active', muted);
      var onIc = muteBtn.querySelector('.v-vp-vol-on');
      var offIc = muteBtn.querySelector('.v-vp-vol-off');
      if (onIc) onIc.classList.toggle('hidden', muted);
      if (offIc) offIc.classList.toggle('hidden', !muted);
    }

    var overlay = getOverlay();
    if (overlay) overlay.classList.toggle('vp-fill', fillFit);
    var fitBtn = $('btn-vp-fit');
    if (fitBtn) fitBtn.classList.toggle('active', fillFit);

    var lyrBtn = $('btn-vp-lyrics');
    if (lyrBtn) lyrBtn.classList.toggle('active', lyricsOverlayEnabled);

    var qBtns = document.querySelectorAll('#v-vp-quality-group [data-vp-height]');
    qBtns.forEach(function (b) {
      b.classList.toggle('active', parseInt(b.getAttribute('data-vp-height'), 10) === desiredHeight);
    });

    updateOffsetReadouts();
    updateProgressUI();
    updateLiveLyricsStrip();
  }

  function formatSignedSec(val, digits) {
    var v = Number(val) || 0;
    if (Math.abs(v) < 0.01) return digits === 2 ? '0.00s' : '0.0s';
    return (v > 0 ? '+' : '') + v.toFixed(digits) + 's';
  }

  function updateOffsetReadouts() {
    var vidId = currentVideo && currentVideo.id;
    var off = getVideoOffset(vidId);
    var lbl = $('v-vp-sync-label');
    var rd = $('v-vp-sync-readout');
    if (lbl) lbl.textContent = formatSignedSec(off, 1);
    if (rd) rd.textContent = formatSignedSec(off, 2);

    var autoBtn = $('btn-vp-sync-auto');
    if (autoBtn) {
      var introEst = computeSuggestedIntroOffset();
      if (introEst > 0) {
        autoBtn.textContent = 'Intro +' + introEst.toFixed(1) + 's';
        autoBtn.classList.remove('hidden');
        autoBtn.classList.toggle('active', Math.abs(off - introEst) < 0.3);
      } else {
        autoBtn.classList.add('hidden');
      }
    }

    var lyrOff = (typeof window !== 'undefined' && window.VengeanceLyricsOffset) ? window.VengeanceLyricsOffset.get() : 0;
    var lyrRd = $('v-vp-lyr-readout');
    if (lyrRd) lyrRd.textContent = formatSignedSec(lyrOff, 2);

    var syncBtn = $('btn-vp-sync');
    if (syncBtn) syncBtn.classList.toggle('active', Math.abs(off) >= 0.01 || Math.abs(lyrOff) >= 0.01);
  }

  function updateProgressUI() {
    if (mode !== 'fullscreen') return;
    var audio = getAudioEl();
    var dur = getSafeDuration();
    var cur = audio ? (Number(audio.currentTime) || 0) : 0;

    var curEl = $('v-vp-time-current');
    var durEl = $('v-vp-time-duration');
    var slider = $('v-vp-seek-slider');

    if (curEl) curEl.textContent = fmtDur(cur);
    if (durEl) durEl.textContent = fmtDur(dur);
    if (slider && !isDraggingSeek) {
      var val = dur > 0 ? Math.max(0, Math.min(1000, Math.round((cur / dur) * 1000))) : 0;
      slider.value = String(val);
    }
  }

  function updateLiveLyricsStrip() {
    var box = $('v-vp-lyrics-overlay');
    if (!box) return;
    if (mode !== 'fullscreen' || !lyricsOverlayEnabled) {
      box.classList.add('hidden');
      lastLyricText = '';
      return;
    }

    var text = '';
    var activeDom = document.querySelector('#lyrics-container .lyric-line.active, #lyrics-container .active');
    if (activeDom) {
      text = String(activeDom.innerText || activeDom.textContent || '').trim();
    } else if (typeof state !== 'undefined' && state && Array.isArray(state.syncedLyrics) && state.syncedLyrics.length) {
      var audio = getAudioEl();
      var lyrOff = (typeof window !== 'undefined' && window.VengeanceLyricsOffset) ? window.VengeanceLyricsOffset.get() : 0;
      var nowSec = (audio ? (Number(audio.currentTime) || 0) : 0) + lyrOff;
      for (var i = state.syncedLyrics.length - 1; i >= 0; i--) {
        var line = state.syncedLyrics[i];
        if (line && typeof line.time === 'number' && line.time <= nowSec + 0.12) {
          text = String(line.text || '').trim();
          break;
        }
      }
    }

    if (!text) {
      box.classList.add('hidden');
      lastLyricText = '';
      return;
    }
    if (text !== lastLyricText) {
      box.textContent = text;
      lastLyricText = text;
    }
    box.classList.remove('hidden');
  }

  function resetIdleTimer() {
    var overlay = getOverlay();
    if (!overlay || mode !== 'fullscreen') return;
    overlay.classList.remove('vp-idle');
    if (idleTimer) clearTimeout(idleTimer);

    var audio = getAudioEl();
    var drawer = $('v-vp-picker-drawer');
    var pop = $('v-vp-sync-popover');
    var keepVisible = (audio && audio.paused) ||
      (drawer && !drawer.classList.contains('hidden')) ||
      (pop && !pop.classList.contains('hidden'));

    if (!keepVisible) {
      idleTimer = setTimeout(function () {
        if (mode === 'fullscreen') {
          var ov = getOverlay();
          if (ov) ov.classList.add('vp-idle');
        }
      }, 2800);
    }
  }

  function clearVideoSurface(v) {
    if (!v) return;
    v.__clearing = true;
    v.__ready = false;
    v.__revealed = false;
    v.__pendingInitialSeek = false;
    try { v.pause(); } catch (_) {}
    v.removeAttribute('src');
    try { v.load(); } catch (_) {}
    v.classList.remove('is-ready');
    if (v.id !== 'v-fullscreen-video') v.classList.add('hidden');
    setTimeout(function () { v.__clearing = false; }, 40);
  }

  function clearAllVideoSurfaces() {
    if (revealSafetyTimer) { clearTimeout(revealSafetyTimer); revealSafetyTimer = null; }
    SURFACES.forEach(function (s) { clearVideoSurface($(s.video)); });
    clearVideoSurface(getFullscreenVideoEl());
  }

  function getActiveVideoEl() {
    if (mode === 'fullscreen') return getFullscreenVideoEl();
    if (mode === 'cover') {
      return isTvOpen() ? $('tv-cover-video') : $('right-panel-cover-video');
    }
    return null;
  }

  function revealActiveVideoSurface(v) {
    if (!v || v !== getActiveVideoEl()) return;
    v.__ready = true;
    v.__revealed = true;
    v.__pendingInitialSeek = false;
    if (revealSafetyTimer) { clearTimeout(revealSafetyTimer); revealSafetyTimer = null; }
    if (loadWatchdogTimer) { clearTimeout(loadWatchdogTimer); loadWatchdogTimer = null; }
    if (v.id === 'v-fullscreen-video') {
      v.classList.add('is-ready');
      setLoadingOverlay(false);
      setEmptyOverlay(false);
    } else {
      v.classList.remove('hidden');
    }
    var audio = getAudioEl();
    if (audio && !audio.paused && v.paused && v.readyState >= 2) {
      v.play().catch(function () {});
    }
    updateOffsetReadouts();
    updateButtonsUI();
  }

  function syncVideoToAudio(forceSeek) {
    var v = getActiveVideoEl();
    var audio = getAudioEl();
    if (!v || !audio || !v.getAttribute('src')) return;
    if (v.readyState < 1) return;

    var off = currentVideo ? getVideoOffset(currentVideo.id) : 0;
    var rawTarget = (Number(audio.currentTime) || 0) + off;
    var dur = Number(v.duration);
    var target = Math.max(0, rawTarget);
    if (Number.isFinite(dur) && dur > 0.5) {
      if (target >= dur - 0.15) {
        try { v.pause(); } catch (_) {}
        return;
      }
      target = Math.min(dur - 0.15, target);
    }

    var baseRate = Number(audio.playbackRate) > 0 ? audio.playbackRate : 1;
    var drift = (Number(v.currentTime) || 0) - target;
    var now = Date.now();

    if (v.__pendingInitialSeek) return;

    if (forceSeek || (Math.abs(drift) > 1.35 && !v.seeking && (now - lastHardSeekAt > 1600))) {
      if (Math.abs(drift) > 0.12 && !v.seeking) {
        lastHardSeekAt = now;
        try { v.currentTime = target; } catch (_) {}
      }
      v.playbackRate = baseRate;
    } else if (!audio.paused && !v.seeking && Math.abs(drift) > 0.08) {
      // Smooth rate catch-up prevents keyframe decode stutters
      var factor = Math.abs(drift) > 0.45 ? 0.14 : 0.06;
      v.playbackRate = drift > 0 ? Math.max(0.85, baseRate * (1 - factor)) : Math.min(1.16, baseRate * (1 + factor));
    } else {
      v.playbackRate = baseRate;
    }

    if (v.__revealed) {
      if (audio.paused) {
        if (!v.paused) try { v.pause(); } catch (_) {}
      } else if (v.paused && v.readyState >= 2) {
        v.play().catch(function () {});
      }
    }
  }

  function attachVideoSurfaceHandlers(v) {
    if (!v || v.__vpBound) return;
    v.__vpBound = true;

    v.addEventListener('loadeddata', function () {
      if (v.__clearing || !v.getAttribute('src') || v !== getActiveVideoEl()) return;
      streamRetryCount = 0;
      var audio = getAudioEl();
      var off = currentVideo ? getVideoOffset(currentVideo.id) : 0;
      var target = Math.max(0, ((audio && Number(audio.currentTime)) || 0) + off);
      var dur = Number(v.duration);
      if (Number.isFinite(dur) && dur > 0.5) target = Math.min(dur - 0.15, target);

      if (Math.abs((Number(v.currentTime) || 0) - target) > 0.35) {
        // Seek silently while poster/dark stage stays visible so 0:00 intro never flashes
        v.__pendingInitialSeek = true;
        lastHardSeekAt = Date.now();
        try { v.currentTime = target; } catch (_) {
          revealActiveVideoSurface(v);
          return;
        }
        if (revealSafetyTimer) clearTimeout(revealSafetyTimer);
        revealSafetyTimer = setTimeout(function () {
          if (v === getActiveVideoEl() && v.__pendingInitialSeek) {
            revealActiveVideoSurface(v);
          }
        }, 1200);
      } else {
        revealActiveVideoSurface(v);
      }
    });

    v.addEventListener('seeked', function () {
      if (v.__clearing || v !== getActiveVideoEl()) return;
      if (v.__pendingInitialSeek) {
        revealActiveVideoSurface(v);
      }
    });

    v.addEventListener('canplay', function () {
      if (v.__clearing || !v.getAttribute('src') || v !== getActiveVideoEl()) return;
      streamRetryCount = 0;
      if (!v.__pendingInitialSeek && !v.__revealed) {
        revealActiveVideoSurface(v);
      }
    });

    v.addEventListener('waiting', function () {
      if (v === getActiveVideoEl() && mode === 'fullscreen' && !v.__pendingInitialSeek) {
        setLoadingOverlay(true, 'Buffering video...');
        if (loadWatchdogTimer) clearTimeout(loadWatchdogTimer);
        var stallToken = loadToken;
        loadWatchdogTimer = setTimeout(function () {
          if (stallToken === loadToken && mode !== 'off' && v === getActiveVideoEl() && v.readyState < 3) {
            sameVideoMidFails++;
            handleVideoPlaybackError();
          }
        }, 12000);
      }
    });

    v.addEventListener('playing', function () {
      if (loadWatchdogTimer) { clearTimeout(loadWatchdogTimer); loadWatchdogTimer = null; }
      if (v === getActiveVideoEl()) {
        if (v.__pendingInitialSeek) revealActiveVideoSurface(v);
        if (mode === 'fullscreen') {
          v.classList.add('is-ready');
          setLoadingOverlay(false);
        }
      }
    });

    v.addEventListener('error', function () {
      if (v.__clearing || !v.getAttribute('src') || v !== getActiveVideoEl()) return;
      if (loadWatchdogTimer) { clearTimeout(loadWatchdogTimer); loadWatchdogTimer = null; }
      try {
        console.warn('[video-mode] media error code=', v.error && v.error.code, v.error && v.error.message);
      } catch (_) {}
      sameVideoMidFails++;
      handleVideoPlaybackError();
    });
  }

  function handleVideoPlaybackError() {
    if (!currentVideo || mode === 'off') return;
    if (loadWatchdogTimer) { clearTimeout(loadWatchdogTimer); loadWatchdogTimer = null; }
    var token = loadToken;
    streamRetryCount++;

    if (streamRetryCount === 1 && sameVideoMidFails <= 1) {
      if (mode === 'fullscreen') setLoadingOverlay(true, 'Refreshing stream...');
      loadStreamForVideo(currentVideo, desiredHeight, true, token);
      return;
    }

    if ((streamRetryCount === 2 || sameVideoMidFails === 2) && desiredHeight > 480) {
      if (mode === 'fullscreen') setLoadingOverlay(true, 'Switching to 480p fallback...');
      loadStreamForVideo(currentVideo, 480, true, token);
      return;
    }

    var idx = currentCandidates.findIndex(function (c) { return c.id === currentVideo.id; });
    if (idx !== -1 && idx + 1 < currentCandidates.length && streamRetryCount <= 4) {
      var nextCand = currentCandidates[idx + 1];
      currentVideo = nextCand;
      sameVideoMidFails = 0;
      updateMetadataUI();
      if (mode === 'fullscreen') setLoadingOverlay(true, 'Trying alternate upload...');
      loadStreamForVideo(nextCand, 480, true, token);
      return;
    }

    setLoadingOverlay(false);
    if (mode !== 'fullscreen') {
      // Instead of shutting down abruptly in cover mode, open Fullscreen Picker cleanly
      openFullscreenVideo();
      setEmptyOverlay(
        true,
        'Stream could not play automatically',
        'Pick another upload or adjust quality below.'
      );
      return;
    }
    setEmptyOverlay(
      true,
      'Could not load this video stream',
      'Try choosing another upload or lowering quality to 480p.'
    );
  }

  function loadStreamForVideo(video, height, bust, token) {
    if (!video || !video.id) return Promise.resolve(false);
    var targetEl = getActiveVideoEl();
    if (!targetEl) return Promise.resolve(false);
    attachVideoSurfaceHandlers(targetEl);

    SURFACES.forEach(function (s) {
      var elS = $(s.video);
      if (elS && elS !== targetEl) clearVideoSurface(elS);
    });
    var fsEl = getFullscreenVideoEl();
    if (fsEl && fsEl !== targetEl) clearVideoSurface(fsEl);

    clearVideoSurface(targetEl);
    if (loadWatchdogTimer) { clearTimeout(loadWatchdogTimer); loadWatchdogTimer = null; }
    if (streamFetchController) { try { streamFetchController.abort(); } catch (_) {} streamFetchController = null; }
    if (mode === 'fullscreen') {
      setEmptyOverlay(false);
      setLoadingOverlay(true, 'Loading stream (' + height + 'p)...');
    }

    streamFetchController = (typeof AbortController === 'function') ? new AbortController() : null;
    var localCtrl = streamFetchController;
    loadWatchdogTimer = setTimeout(function () {
      if (token === loadToken && mode !== 'off') {
        if (localCtrl) { try { localCtrl.abort(); } catch (_) {} }
        sameVideoMidFails++;
        handleVideoPlaybackError();
      }
    }, 15000);

    return ensureServerPort().then(function (port) {
      if (token !== loadToken || mode === 'off') return false;
      var url = 'http://127.0.0.1:' + port + '/api/video-stream?id=' + encodeURIComponent(video.id) +
        '&height=' + encodeURIComponent(height) + (bust ? '&bust=1' : '');

      return fetch(url, localCtrl ? { signal: localCtrl.signal } : undefined)
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (token !== loadToken || mode === 'off') return false;
          if (!data || !data.success || !data.streamUrl) {
            throw new Error((data && data.error) || 'No video stream');
          }
          targetEl.__clearing = false;
          targetEl.muted = true;
          targetEl.playsInline = true;
          targetEl.preload = 'auto';
          targetEl.src = data.streamUrl;
          targetEl.load();
          return true;
        });
    }).catch(function (err) {
      if (token !== loadToken || mode === 'off') return false;
      if (err && err.name === 'AbortError') return false;
      sameVideoMidFails++;
      handleVideoPlaybackError();
      return false;
    });
  }

  function fetchAvailabilityForTrack(track, bust) {
    if (!isPlayableOnlineTrack(track)) return Promise.resolve({ available: false, candidates: [] });
    var key = makeTrackKey(track);
    if (!key) return Promise.resolve({ available: false, candidates: [] });

    if (!bust && availCache[key] && !availCache[key].failedNet) return Promise.resolve(availCache[key]);
    if (!bust && inflightAvail[key]) return inflightAvail[key];

    var p = ensureServerPort().then(function (port) {
      var dur = Number(track.duration) || getSafeDuration() || 0;
      var qs = 'title=' + encodeURIComponent(track.title || '') +
        '&artist=' + encodeURIComponent(track.artist || '') +
        '&duration=' + encodeURIComponent(dur) +
        (track.id ? '&id=' + encodeURIComponent(track.id) : '') +
        (track.url ? '&url=' + encodeURIComponent(track.url) : '') +
        (track.platform ? '&platform=' + encodeURIComponent(track.platform) : '') +
        (bust ? '&bust=1' : '');

      return fetch('http://127.0.0.1:' + port + '/api/video-available?' + qs)
        .then(function (r) {
          if (!r.ok) throw new Error('status ' + r.status);
          return r.json();
        })
        .then(function (data) {
          var normalized = {
            available: !!(data && data.available && data.video && data.video.id),
            video: (data && data.video) || null,
            candidates: (data && Array.isArray(data.candidates)) ? data.candidates : [],
            rawCandidates: (data && Array.isArray(data.rawCandidates)) ? data.rawCandidates : [],
            failedNet: false
          };
          availCache[key] = normalized;
          if (key === currentTrackKey) updateButtonsUI();
          return normalized;
        });
    }).catch(function () {
      // Do not permanently cache transient network/startup failures
      return { available: false, video: null, candidates: [], rawCandidates: [], failedNet: true };
    }).finally(function () {
      delete inflightAvail[key];
    });

    inflightAvail[key] = p;
    return p;
  }

  function activateForCurrentTrack(bust) {
    var track = getCurrentTrack();
    if (!isPlayableOnlineTrack(track)) {
      stopVideoMode();
      return;
    }

    var token = ++loadToken;
    streamRetryCount = 0;
    sameVideoMidFails = 0;
    currentTrackKey = makeTrackKey(track);
    var override = getTrackOverride(currentTrackKey);

    updateMetadataUI();
    updateButtonsUI();
    syncControlsFromMainUI();

    if (mode === 'fullscreen') {
      setEmptyOverlay(false);
      setLoadingOverlay(true, override ? 'Loading chosen video...' : 'Finding official music video...');
    }

    if (override) {
      currentVideo = override;
      currentCandidates = [override];
      fetchAvailabilityForTrack(track, false).then(function (res) {
        if (token !== loadToken) return;
        var extra = (res.candidates && res.candidates.length) ? res.candidates : (res.rawCandidates || []);
        var merged = [override];
        extra.forEach(function (c) {
          if (c && c.id && c.id !== override.id) merged.push(c);
        });
        currentCandidates = merged;
        renderPickerList(merged);
      });
      updateMetadataUI();
      updateOffsetReadouts();
      loadStreamForVideo(override, desiredHeight, bust, token);
      return;
    }

    fetchAvailabilityForTrack(track, bust).then(function (res) {
      if (token !== loadToken || mode === 'off') return;
      var cands = (res.candidates && res.candidates.length) ? res.candidates : (res.rawCandidates || []);
      currentCandidates = cands;
      renderPickerList(cands);

      if (!res.available || !res.video) {
        currentVideo = null;
        clearAllVideoSurfaces();
        updateMetadataUI();
        setLoadingOverlay(false);
        if (mode !== 'fullscreen') {
          openFullscreenVideo();
        }
        setEmptyOverlay(
          true,
          'No automatic music video match',
          'Search YouTube or paste a video link to pick the right video.'
        );
        return;
      }

      currentVideo = res.video;
      updateMetadataUI();
      updateOffsetReadouts();
      loadStreamForVideo(res.video, desiredHeight, bust, token);
    });
  }

  function startDriftLoop() {
    if (driftTimer) return;
    driftTimer = setInterval(function () {
      if (mode === 'off') return;
      updateProgressUI();
      updateLiveLyricsStrip();
      syncVideoToAudio(false);
    }, 350);
  }

  function stopDriftLoop() {
    if (driftTimer) {
      clearInterval(driftTimer);
      driftTimer = null;
    }
  }

  function openFullscreenVideo() {
    var track = getCurrentTrack();
    if (!isPlayableOnlineTrack(track)) {
      if (typeof showToast === 'function') showToast('Play an online track to open Video Player', 'info', 2200);
      return;
    }
    var wasSame = (mode === 'fullscreen');
    mode = 'fullscreen';
    var overlay = getOverlay();
    if (overlay) overlay.classList.remove('hidden');
    closePickerDrawer();
    closeSyncPopover();
    startDriftLoop();
    if (!wasSame || !currentVideo) activateForCurrentTrack(false);
    resetIdleTimer();
  }

  function openCoverVideo() {
    var track = getCurrentTrack();
    if (!isPlayableOnlineTrack(track)) return;
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
    var overlay = getOverlay();
    if (overlay) overlay.classList.add('hidden');
    mode = 'cover';
    if (!isTvOpen()) {
      var panel = document.querySelector('.right-panel');
      if (panel && panel.classList.contains('is-collapsed')) panel.classList.remove('is-collapsed');
    }
    startDriftLoop();
    activateForCurrentTrack(false);
  }

  function stopVideoMode() {
    mode = 'off';
    loadToken++;
    if (loadWatchdogTimer) { clearTimeout(loadWatchdogTimer); loadWatchdogTimer = null; }
    if (streamFetchController) { try { streamFetchController.abort(); } catch (_) {} streamFetchController = null; }
    stopDriftLoop();
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
    var overlay = getOverlay();
    if (overlay) overlay.classList.add('hidden');
    closePickerDrawer();
    closeSyncPopover();
    clearAllVideoSurfaces();
    setLoadingOverlay(false);
    setEmptyOverlay(false);
    updateButtonsUI();
  }

  function closeSyncPopover() {
    var p = $('v-vp-sync-popover');
    if (p) p.classList.add('hidden');
  }

  function closePickerDrawer() {
    var d = $('v-vp-picker-drawer');
    if (d) d.classList.add('hidden');
  }

  function openPickerDrawer() {
    closeSyncPopover();
    var d = $('v-vp-picker-drawer');
    var input = $('v-vp-search-input');
    if (!d) return;
    d.classList.remove('hidden');
    renderPickerList(currentCandidates);
    var track = getCurrentTrack();
    if (input && track) {
      input.value = ((track.artist || '') + ' ' + (track.title || '')).trim();
    }
    resetIdleTimer();
    if (input) setTimeout(function () { input.focus(); input.select(); }, 30);
  }

  function renderPickerList(list) {
    var container = $('v-vp-picker-list');
    if (!container) return;
    container.innerHTML = '';

    var items = Array.isArray(list) ? list : [];
    if (!items.length) {
      var empty = document.createElement('div');
      empty.style.cssText = 'padding:18px;text-align:center;opacity:0.65;font-size:12.5px;';
      empty.textContent = 'No candidates yet — search YouTube or paste a video link above.';
      container.appendChild(empty);
      return;
    }

    items.forEach(function (cand) {
      if (!cand || !cand.id) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'v-vp-cand-item' + (currentVideo && currentVideo.id === cand.id ? ' active' : '');

      var img = document.createElement('img');
      img.className = 'v-vp-cand-thumb';
      img.alt = '';
      img.loading = 'lazy';
      img.src = cand.thumbnail || ('https://i.ytimg.com/vi/' + cand.id + '/hqdefault.jpg');

      var meta = document.createElement('div');
      meta.className = 'v-vp-cand-meta';

      var t = document.createElement('div');
      t.className = 'v-vp-cand-title';
      t.textContent = cand.title || cand.id;

      var sub = document.createElement('div');
      sub.className = 'v-vp-cand-sub';
      var parts = [];
      if (cand.channel) parts.push(cand.channel);
      if (cand.duration > 0) parts.push(fmtDur(cand.duration));
      if (cand.isRecommended) parts.push('Recommended');
      sub.textContent = parts.join(' • ');

      meta.appendChild(t);
      meta.appendChild(sub);
      btn.appendChild(img);
      btn.appendChild(meta);

      btn.addEventListener('click', function () {
        selectCandidateVideo(cand);
      });
      container.appendChild(btn);
    });
  }

  function selectCandidateVideo(cand) {
    if (!cand || !cand.id) return;
    var track = getCurrentTrack();
    if (track) setTrackOverride(makeTrackKey(track), cand);
    currentVideo = cand;
    streamRetryCount = 0;
    sameVideoMidFails = 0;
    loadToken++;
    closePickerDrawer();
    updateMetadataUI();
    updateOffsetReadouts();
    updateButtonsUI();
    renderPickerList(currentCandidates);
    loadStreamForVideo(cand, desiredHeight, false, loadToken);
    if (typeof showToast === 'function') showToast('Switched music video', 'success', 1600);
  }

  function performManualSearch(query) {
    var q = String(query || '').trim();
    if (!q) return;
    var list = $('v-vp-picker-list');
    if (list) list.innerHTML = '<div style="padding:18px;text-align:center;opacity:0.7;font-size:12.5px;">Searching YouTube...</div>';

    ensureServerPort().then(function (port) {
      var track = getCurrentTrack();
      var dur = getSafeDuration() || (track && track.duration) || 0;
      var qs = 'q=' + encodeURIComponent(q) +
        (track && track.title ? '&title=' + encodeURIComponent(track.title) : '') +
        (track && track.artist ? '&artist=' + encodeURIComponent(track.artist) : '') +
        '&duration=' + encodeURIComponent(dur);

      return fetch('http://127.0.0.1:' + port + '/api/video-search?' + qs);
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var res = (data && Array.isArray(data.results)) ? data.results : [];
        if (res.length) currentCandidates = res;
        renderPickerList(res);
      })
      .catch(function () {
        if (list) list.innerHTML = '<div style="padding:18px;text-align:center;opacity:0.7;font-size:12.5px;">Search failed — check connection and retry.</div>';
      });
  }

  function seekAudioBy(deltaSec) {
    var audio = getAudioEl();
    if (!audio) return;
    var dur = getSafeDuration();
    var next = Math.max(0, (Number(audio.currentTime) || 0) + deltaSec);
    if (dur > 0) next = Math.min(dur - 0.1, next);
    audio.currentTime = next;
    if (typeof updateMediaPositionState === 'function') updateMediaPositionState();
    syncVideoToAudio(true);
    updateProgressUI();
    showHudFlash((deltaSec > 0 ? '+' : '') + deltaSec + 's');
  }

  function toggleNativeFullscreen() {
    var overlay = getOverlay();
    if (!overlay) return;
    if (document.fullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen().catch(function () {});
    } else if (overlay.requestFullscreen) {
      overlay.requestFullscreen().catch(function () {});
    }
  }

  function bindUiEvents() {
    var toggleBtn = getToggleBtn();
    if (toggleBtn && !toggleBtn.__vpBound) {
      toggleBtn.__vpBound = true;
      toggleBtn.addEventListener('click', function () {
        if (mode === 'fullscreen') stopVideoMode();
        else openFullscreenVideo();
      });
      toggleBtn.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        if (mode === 'cover') stopVideoMode();
        else openCoverVideo();
      });
    }

    // Both Playbar camera & TV-Karaoke camera open the Fullscreen Video Player on click!
    var tvBtn = getTvToggleBtn();
    if (tvBtn && !tvBtn.__vpBound) {
      tvBtn.__vpBound = true;
      tvBtn.addEventListener('click', function () {
        if (mode === 'fullscreen') stopVideoMode();
        else openFullscreenVideo();
      });
      tvBtn.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        if (mode === 'cover') stopVideoMode();
        else openCoverVideo();
      });
    }

    ['btn-rp-expand-video', 'btn-tv-expand-video'].forEach(function (expId) {
      var btnExp = $(expId);
      if (btnExp && !btnExp.__vpBound) {
        btnExp.__vpBound = true;
        btnExp.addEventListener('click', function (e) {
          e.stopPropagation();
          openFullscreenVideo();
        });
      }
    });

    ['right-panel-cover-video', 'tv-cover-video'].forEach(function (vidId) {
      var elV = $(vidId);
      if (elV && !elV.__vpDblBound) {
        elV.__vpDblBound = true;
        elV.addEventListener('dblclick', function () { openFullscreenVideo(); });
      }
    });

    var overlay = getOverlay();
    if (!overlay || overlay.__vpBound) return;
    overlay.__vpBound = true;

    overlay.addEventListener('mousemove', resetIdleTimer);
    overlay.addEventListener('pointerdown', resetIdleTimer);

    var stage = $('v-vp-stage');
    if (stage) {
      stage.addEventListener('click', function (e) {
        if (e.target.closest('.v-vp-empty-card')) return;
        closePickerDrawer();
        closeSyncPopover();
        if (typeof togglePlayPause === 'function') {
          togglePlayPause();
          var a = getAudioEl();
          showHudFlash(a && !a.paused ? 'Pause' : 'Play');
        }
      });
      stage.addEventListener('dblclick', function (e) {
        if (e.target.closest('.v-vp-empty-card')) return;
        toggleNativeFullscreen();
      });
    }

    var bind = function (id, fn) {
      var node = $(id);
      if (node) node.addEventListener('click', fn);
    };

    bind('btn-vp-close', stopVideoMode);
    bind('btn-vp-minimize', openCoverVideo);
    bind('btn-vp-native-fs', toggleNativeFullscreen);
    bind('btn-vp-fit', function () {
      fillFit = !fillFit;
      savePref(STORAGE_FIT, fillFit ? 'cover' : 'contain');
      syncControlsFromMainUI();
      showHudFlash(fillFit ? 'Fill screen' : 'Fit video');
    });
    bind('btn-vp-lyrics', function () {
      lyricsOverlayEnabled = !lyricsOverlayEnabled;
      savePref(STORAGE_LYRICS, lyricsOverlayEnabled ? '1' : '0');
      syncControlsFromMainUI();
      showHudFlash(lyricsOverlayEnabled ? 'Lyrics On' : 'Lyrics Off');
    });
    bind('btn-vp-picker', function () {
      var d = $('v-vp-picker-drawer');
      if (d && !d.classList.contains('hidden')) closePickerDrawer();
      else openPickerDrawer();
    });
    bind('btn-vp-picker-close', closePickerDrawer);
    bind('btn-vp-empty-search', openPickerDrawer);
    bind('btn-vp-empty-retry', function () { activateForCurrentTrack(true); });

    bind('btn-vp-sync', function () {
      closePickerDrawer();
      var p = $('v-vp-sync-popover');
      if (p) {
        p.classList.toggle('hidden');
        updateOffsetReadouts();
        resetIdleTimer();
      }
    });
    bind('btn-vp-sync-reset', function () {
      if (currentVideo) setVideoOffset(currentVideo.id, 0);
    });
    bind('btn-vp-sync-auto', function () {
      if (!currentVideo) return;
      var est = computeSuggestedIntroOffset();
      if (est > 0) {
        setVideoOffset(currentVideo.id, est);
        showHudFlash('Video Intro +' + est.toFixed(1) + 's');
      }
    });
    document.querySelectorAll('#v-vp-sync-popover [data-vp-offset-delta]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!currentVideo) return;
        var delta = parseFloat(b.getAttribute('data-vp-offset-delta')) || 0;
        setVideoOffset(currentVideo.id, getVideoOffset(currentVideo.id) + delta);
      });
    });

    bind('btn-vp-lyr-reset', function () {
      if (window.VengeanceLyricsOffset) {
        window.VengeanceLyricsOffset.set(0);
        updateOffsetReadouts();
        updateLiveLyricsStrip();
      }
    });
    document.querySelectorAll('#v-vp-sync-popover [data-vp-lyr-delta]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!window.VengeanceLyricsOffset) return;
        var delta = parseFloat(b.getAttribute('data-vp-lyr-delta')) || 0;
        window.VengeanceLyricsOffset.delta(delta);
        updateOffsetReadouts();
        updateLiveLyricsStrip();
      });
    });

    document.querySelectorAll('#v-vp-quality-group [data-vp-height]').forEach(function (b) {
      b.addEventListener('click', function () {
        var nextH = parseInt(b.getAttribute('data-vp-height'), 10);
        if (!nextH || nextH === desiredHeight) return;
        desiredHeight = nextH;
        savePref(STORAGE_HEIGHT, nextH);
        syncControlsFromMainUI();
        if (currentVideo && mode !== 'off') {
          loadToken++;
          streamRetryCount = 0;
          loadStreamForVideo(currentVideo, desiredHeight, false, loadToken);
          showHudFlash(desiredHeight + 'p');
        }
      });
    });

    var searchForm = $('v-vp-search-form');
    if (searchForm) {
      searchForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var input = $('v-vp-search-input');
        performManualSearch(input ? input.value : '');
      });
    }

    bind('btn-vp-play', function () { if (typeof togglePlayPause === 'function') togglePlayPause(); });
    bind('btn-vp-prev', function () { if (typeof playPrev === 'function') playPrev(); });
    bind('btn-vp-next', function () { if (typeof playNext === 'function') playNext(); });
    bind('btn-vp-back10', function () { seekAudioBy(-10); });
    bind('btn-vp-fwd10', function () { seekAudioBy(10); });
    bind('btn-vp-shuffle', function () { var m = $('btn-shuffle'); if (m) m.click(); syncControlsFromMainUI(); });
    bind('btn-vp-repeat', function () { var m = $('btn-repeat'); if (m) m.click(); syncControlsFromMainUI(); });
    bind('btn-vp-fav', function () { var m = $('btn-toggle-fav'); if (m) m.click(); syncControlsFromMainUI(); });
    bind('btn-vp-mute', function () { var m = $('btn-volume-mute'); if (m) m.click(); syncControlsFromMainUI(); });

    var volSlider = $('v-vp-volume-slider');
    if (volSlider) {
      volSlider.addEventListener('input', function () {
        var mainVol = $('volume-slider');
        if (mainVol) {
          mainVol.value = volSlider.value;
          mainVol.dispatchEvent(new Event('input'));
        }
      });
    }

    var seekSlider = $('v-vp-seek-slider');
    if (seekSlider) {
      var applySeek = function () {
        var dur = getSafeDuration();
        var frac = Math.max(0, Math.min(1, Number(seekSlider.value) / 1000));
        var target = frac * dur;
        var curEl = $('v-vp-time-current');
        if (curEl) curEl.textContent = fmtDur(target);
        var audio = getAudioEl();
        if (audio && Number.isFinite(target) && dur > 0) {
          audio.currentTime = target;
          if (typeof updateMediaPositionState === 'function') updateMediaPositionState();
          syncVideoToAudio(true);
        }
      };
      seekSlider.addEventListener('pointerdown', function () { isDraggingSeek = true; });
      seekSlider.addEventListener('input', applySeek);
      var stopDrag = function () { isDraggingSeek = false; };
      seekSlider.addEventListener('pointerup', stopDrag);
      seekSlider.addEventListener('change', stopDrag);
    }

    ['btn-shuffle', 'btn-repeat', 'btn-toggle-fav', 'volume-muted-icon'].forEach(function (id) {
      var target = $(id);
      if (target && typeof MutationObserver === 'function') {
        new MutationObserver(function () { syncControlsFromMainUI(); }).observe(target, {
          attributes: true,
          attributeFilter: ['class']
        });
      }
    });

    // Observe TV Karaoke visibility so cover-mode cleanly swaps surfaces without leaving #tv-cover-video orphaned
    var tvkEl = $('tv-karaoke');
    if (tvkEl && typeof MutationObserver === 'function') {
      var prevTvOpen = isTvOpen();
      new MutationObserver(function () {
        var nowTvOpen = isTvOpen();
        if (nowTvOpen === prevTvOpen) return;
        prevTvOpen = nowTvOpen;
        if (mode === 'cover' && currentVideo) {
          loadToken++;
          streamRetryCount = 0;
          loadStreamForVideo(currentVideo, desiredHeight, false, loadToken);
        }
      }).observe(tvkEl, { attributes: true, attributeFilter: ['class'] });
    }

    window.addEventListener('keydown', function (e) {
      if (mode !== 'fullscreen') return;
      var activeTag = document.activeElement && document.activeElement.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          closePickerDrawer();
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        var picker = $('v-vp-picker-drawer');
        var pop = $('v-vp-sync-popover');
        if (picker && !picker.classList.contains('hidden')) closePickerDrawer();
        else if (pop && !pop.classList.contains('hidden')) closeSyncPopover();
        else if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
        else stopVideoMode();
        return;
      }
      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (typeof togglePlayPause === 'function') togglePlayPause();
        resetIdleTimer();
      } else if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        e.stopImmediatePropagation();
        seekAudioBy(-10);
        resetIdleTimer();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopImmediatePropagation();
        seekAudioBy(10);
        resetIdleTimer();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (typeof playNext === 'function') playNext();
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (typeof playPrev === 'function') playPrev();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleNativeFullscreen();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        e.stopImmediatePropagation();
        lyricsOverlayEnabled = !lyricsOverlayEnabled;
        savePref(STORAGE_LYRICS, lyricsOverlayEnabled ? '1' : '0');
        syncControlsFromMainUI();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        e.stopImmediatePropagation();
        var m = $('btn-volume-mute');
        if (m) m.click();
      }
    }, true);
  }

  function bindAudioEvents() {
    var audio = getAudioEl();
    if (!audio || audio.__vpAudioBound) return;
    audio.__vpAudioBound = true;

    audio.addEventListener('play', function () {
      syncControlsFromMainUI();
      syncVideoToAudio(false);
      resetIdleTimer();
    });
    audio.addEventListener('pause', function () {
      syncControlsFromMainUI();
      syncVideoToAudio(false);
      resetIdleTimer();
    });
    audio.addEventListener('seeked', function () {
      syncVideoToAudio(true);
      updateProgressUI();
      updateLiveLyricsStrip();
    });
    audio.addEventListener('ratechange', function () {
      syncVideoToAudio(false);
    });
    audio.addEventListener('timeupdate', function () {
      if (mode === 'off') return;
      updateProgressUI();
      updateLiveLyricsStrip();
    });
  }

  function watchTrackChanges() {
    var lastKey = '';
    var poll = function () {
      var track = getCurrentTrack();
      var nextKey = makeTrackKey(track);
      if (nextKey !== lastKey) {
        lastKey = nextKey;
        currentTrackKey = nextKey;
        currentVideo = null;
        currentCandidates = [];
        if (window.VengeanceLyricsOffset) window.VengeanceLyricsOffset.syncUI();

        if (!isPlayableOnlineTrack(track)) {
          if (mode !== 'off') stopVideoMode();
          else updateButtonsUI();
          return;
        }

        fetchAvailabilityForTrack(track, false);
        updateButtonsUI();

        if (mode !== 'off') {
          activateForCurrentTrack(false);
        }
      }
    };

    var titleEl = $('playbar-title');
    if (titleEl && typeof MutationObserver === 'function') {
      new MutationObserver(poll).observe(titleEl, { childList: true, characterData: true, subtree: true });
    }
    setInterval(poll, 700);
    poll();
  }

  function init() {
    bindUiEvents();
    bindAudioEvents();
    watchTrackChanges();
    updateButtonsUI();
  }

  window.VengeanceVideoMode = {
    openFullscreen: openFullscreenVideo,
    closeFullscreen: stopVideoMode,
    openCover: openCoverVideo,
    stop: stopVideoMode,
    getMode: function () { return mode; },
    searchVideos: performManualSearch,
    syncNow: function () { syncVideoToAudio(true); }
  };
  window.openVideoPlayer = openFullscreenVideo;
  window.syncVideoNow = function () { syncVideoToAudio(true); };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
