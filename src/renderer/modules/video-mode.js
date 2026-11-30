(function () {
  'use strict';

  var videoModeOn = false;
  var syncTimer = null;
  var currentTrackKey = '';
  var currentTrackObj = null;
  var checkSeq = 0;
  var retryTimer = null;
  var delayTimer = null;
  var busyTimer = null;

  var SURFACES = [
    { video: 'right-panel-cover-video', isTv: false },
    { video: 'tv-cover-video', isTv: true }
  ];

  function $(id) { return document.getElementById(id); }
  function getToggleBtn() { return $('btn-toggle-video-mode'); }
  function getTvToggleBtn() { return $('btn-tvk-video-mode'); }
  function getAudioEl() { return $('native-audio'); }

  function setBusy(on) {
    if (busyTimer) { clearTimeout(busyTimer); busyTimer = null; }
    if (on) busyTimer = setTimeout(function () { setBusy(false); }, 20000);
    var btn = getToggleBtn();
    var tvBtn = getTvToggleBtn();
    if (btn) {
      if (on) { btn.dataset.busy = '1'; btn.classList.add('loading'); }
      else { btn.dataset.busy = '0'; btn.classList.remove('loading'); }
    }
    if (tvBtn) {
      if (on) { tvBtn.dataset.busy = '1'; tvBtn.classList.add('loading'); }
      else { tvBtn.dataset.busy = '0'; tvBtn.classList.remove('loading'); }
    }
  }

  function surfaceReady(v) {
    return !!(v && v.__ready && !v.classList.contains('hidden'));
  }

  function tvOpen() {
    var k = $('tv-karaoke');
    return !!(k && !k.classList.contains('hidden'));
  }

  function videoEls() {
    var out = [];
    for (var i = 0; i < SURFACES.length; i++) {
      var v = $(SURFACES[i].video);
      if (v) out.push({ el: v, isTv: SURFACES[i].isTv });
    }
    return out;
  }

  function setTvCoverHidden(hidden) {
    var stage = $('v-tv-cover-stage') || $('tv-cover');
    if (!stage) return;
    if (hidden) {
      if (stage.dataset.videoHidCover !== '1') {
        stage.dataset.prevDisplay = stage.style.display || '';
        stage.dataset.videoHidCover = '1';
      }
      stage.style.setProperty('display', 'none', 'important');
    } else if (stage.dataset.videoHidCover === '1') {
      if (stage.dataset.prevDisplay) stage.style.display = stage.dataset.prevDisplay;
      else stage.style.removeProperty('display');
      delete stage.dataset.videoHidCover;
      delete stage.dataset.prevDisplay;
    }
  }

  function keyOf(track) {
    if (!track) return '';
    return [track.id || '', track.title || '', track.artist || ''].join('|');
  }

  function setButtonVisible(visible) {
    var btn = getToggleBtn();
    if (btn) {
      btn.classList.toggle('hidden', !visible);
      if (!visible) {
        btn.classList.remove('active');
        btn.title = 'Switch to video';
      }
    }
    var tvBtn = getTvToggleBtn();
    if (tvBtn) {
      tvBtn.classList.toggle('hidden', !visible);
      if (!visible) tvBtn.classList.remove('active');
    }
  }

  function stopSync() {
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  }

  function clearStream() {
    var list = videoEls();
    for (var i = 0; i < list.length; i++) {
      var v = list[i].el;
      try { v.pause(); } catch (_) {}
      v.__ready = false;
      v.onloadedmetadata = null;
      v.onplaying = null;
      v.classList.add('hidden');
      v.removeAttribute('src');
      try { v.load(); } catch (_) {}
    }
    setTvCoverHidden(false);
  }

  function markInactive() {
    var btn = getToggleBtn();
    if (btn) { btn.classList.remove('active'); btn.title = 'Switch to video'; }
    var tvBtn = getTvToggleBtn();
    if (tvBtn) tvBtn.classList.remove('active');
  }

  function disableVideoMode(silent) {
    var wasOn = videoModeOn;
    videoModeOn = false;
    stopSync();
    clearStream();
    markInactive();
    setBusy(false);
    if (wasOn && !silent && typeof showToast === 'function') {
      showToast('Back to song mode', 'info', 2200);
    }
  }

  function ensureRightPanelOpen() {
    var panel = $('right-panel');
    if (panel && panel.classList.contains('is-collapsed')) panel.classList.remove('is-collapsed');
  }

  function syncNow(force) {
    if (!videoModeOn) return;
    var a = getAudioEl();
    if (!a) return;
    var onTv = tvOpen();
    var tvEl = $('tv-cover-video');
    setTvCoverHidden(onTv && surfaceReady(tvEl));
    var list = videoEls();
    for (var i = 0; i < list.length; i++) {
      var v = list[i].el;
      if (!v.getAttribute('src') || !v.__ready) {
        if (!v.paused) { try { v.pause(); } catch (_) {} }
        continue;
      }
      if (list[i].isTv !== onTv) {
        if (!v.paused) { try { v.pause(); } catch (_) {} }
        continue;
      }
      if (a.paused) {
        if (!v.paused) { try { v.pause(); } catch (_) {} }
        continue;
      }
      if (v.paused) {
        var p = v.play();
        if (p && p.catch) p.catch(function () {});
      }
      if (v.seeking) continue;
      var drift = (v.currentTime || 0) - (a.currentTime || 0);
      var now = Date.now();
      if (force || Math.abs(drift) > 0.35) {
        if (force || !v.__lastSeek || now - v.__lastSeek > 1200) {
          v.__lastSeek = now;
          try { v.currentTime = a.currentTime || 0; } catch (_) {}
        }
      }
    }
  }

  function hookAudio() {
    var a = getAudioEl();
    if (!a || a.__videoModeHooked) return;
    a.__videoModeHooked = true;
    a.addEventListener('play', function () { syncNow(false); });
    a.addEventListener('pause', function () {
      if (!videoModeOn) return;
      var list = videoEls();
      for (var i = 0; i < list.length; i++) {
        if (!list[i].el.paused) { try { list[i].el.pause(); } catch (_) {} }
      }
    });
    a.addEventListener('seeked', function () { syncNow(true); });
    a.addEventListener('ratechange', function () {
      if (!videoModeOn) return;
      var list = videoEls();
      for (var i = 0; i < list.length; i++) {
        try { list[i].el.playbackRate = a.playbackRate || 1; } catch (_) {}
      }
    });
  }

  function startSync() {
    stopSync();
    hookAudio();
    syncTimer = setInterval(function () { syncNow(false); }, 800);
    syncNow(true);
  }

  function watchTvOverlay() {
    var k = $('tv-karaoke');
    if (!k || k.__videoModeWatched || typeof MutationObserver !== 'function') return;
    k.__videoModeWatched = true;
    var obs = new MutationObserver(function () {
      if (!videoModeOn) return;
      syncNow(true);
    });
    obs.observe(k, { attributes: true, attributeFilter: ['class'] });
  }

  function applyStream(url) {
    var list = videoEls();
    for (var i = 0; i < list.length; i++) {
      (function (entry) {
        var v = entry.el;
        v.muted = true;
        v.__ready = false;
        v.__lastSeek = 0;
        v.preload = 'auto';
        v.classList.add('hidden');
        v.onloadedmetadata = function () {
          v.__ready = true;
          var a = getAudioEl();
          if (a) { try { v.currentTime = a.currentTime || 0; } catch (_) {} }
        };
        v.onplaying = function () {
          var a = getAudioEl();
          if (entry.isTv === tvOpen() && a) {
            if (Math.abs((v.currentTime || 0) - (a.currentTime || 0)) > 0.25) {
              try { v.currentTime = a.currentTime || 0; } catch (_) {}
            }
            v.classList.remove('hidden');
            setBusy(false);
            syncNow(true);
          }
        };
        v.src = url;
        try { v.load(); } catch (_) {}
        var p = v.play();
        if (p && p.catch) p.catch(function () {});
      })(list[i]);
    }
  }

  function startVideoMode() {
    var track = state.currentTrack;
    var video = track && track._videoInfo;
    if (!video) return;
    var btn = getToggleBtn();
    var tvBtn = getTvToggleBtn();
    if ((btn && btn.dataset.busy === '1') || (tvBtn && tvBtn.dataset.busy === '1')) return;
    setBusy(true);
    fetch('http://127.0.0.1:' + state.serverPort + '/api/video-stream?id=' + encodeURIComponent(video.id))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.success || !data.streamUrl) throw new Error((data && data.error) || 'Video unavailable');
        if (track !== state.currentTrack) return;
        applyStream(data.streamUrl);
        ensureRightPanelOpen();
        videoModeOn = true;
        if (btn) { btn.classList.add('active'); btn.title = 'Back to song'; }
        if (tvBtn) tvBtn.classList.add('active');
        watchTvOverlay();
        hookAudio();
        startSync();
      })
      .catch(function () {
        videoModeOn = false;
        clearStream();
        markInactive();
        setBusy(false);
        if (typeof showToast === 'function') showToast('Video is not available right now', 'error', 3500);
      });
  }

  function toggleVideoMode() {
    if (videoModeOn) disableVideoMode(false);
    else startVideoMode();
  }

  function loadAvailability(track) {
    if (!track || !track.title || track.platform === 'local' || track.isLocal) {
      setButtonVisible(false);
      return;
    }
    var seq = ++checkSeq;
    if (track._videoInfo !== undefined) {
      setButtonVisible(Boolean(track._videoInfo));
      return;
    }
    if (!state.serverPort) {
      setTimeout(function () {
        if (state.currentTrack === track) loadAvailability(track);
      }, 1200);
      return;
    }
    var url = 'http://127.0.0.1:' + state.serverPort + '/api/video-available?title=' + encodeURIComponent(track.title) +
      '&artist=' + encodeURIComponent(track.artist || '') + '&duration=' + encodeURIComponent(track.duration || 0);
    fetch(url).then(function (r) { return r.json(); }).then(function (data) {
      track._videoInfo = (data && data.available && data.video) ? data.video : null;
      if (seq !== checkSeq || track !== state.currentTrack) return;
      setButtonVisible(Boolean(track._videoInfo));
    }).catch(function () {
      track._videoInfo = null;
      if (seq !== checkSeq || track !== state.currentTrack) return;
      setButtonVisible(false);
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(function () {
        if (state.currentTrack === track && track._videoInfo === null) {
          track._videoInfo = undefined;
          loadAvailability(track);
        }
      }, 8000);
    });
  }

  function watchTrack() {
    var track = state.currentTrack;
    var key = keyOf(track);
    if (key === currentTrackKey && track === currentTrackObj) return;
    currentTrackKey = key;
    currentTrackObj = track;
    checkSeq++;
    disableVideoMode(true);
    setButtonVisible(false);
    if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
    if (!track) return;
    delayTimer = setTimeout(function () {
      if (state.currentTrack === track) loadAvailability(track);
    }, 1200);
  }

  function hookSurfaceErrors() {
    var list = videoEls();
    for (var i = 0; i < list.length; i++) {
      var v = list[i].el;
      if (v.__videoModeErr) continue;
      v.__videoModeErr = true;
      v.addEventListener('error', function () {
        if (!videoModeOn) return;
        disableVideoMode(true);
        if (typeof showToast === 'function') showToast('Video stopped, playing the song', 'info', 3000);
      });
    }
  }

  function init() {
    var btn = getToggleBtn();
    if (btn) btn.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); toggleVideoMode(); });
    var tvBtn = getTvToggleBtn();
    if (tvBtn) tvBtn.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); toggleVideoMode(); });
    hookSurfaceErrors();
    watchTvOverlay();
    setInterval(watchTrack, 700);
    setTimeout(watchTrack, 300);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})()
