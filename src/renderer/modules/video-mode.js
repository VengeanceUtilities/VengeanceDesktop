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

  // The video element must live inside the cover stage and fill it. As a plain flex item of
  // .tv-side it was painted as a second cover underneath the artwork and only slid up into
  // the real position once the cover got hidden.
  function ensureTvStage() {
    var img = $('tv-cover');
    var vid = $('tv-cover-video');
    if (!img || !vid) return null;
    var stage = $('v-tv-cover-stage');
    if (!stage) {
      var parent = img.parentElement;
      if (!parent) return null;
      stage = document.createElement('div');
      stage.id = 'v-tv-cover-stage';
      stage.className = 'v-tv-cover-stage';
      parent.insertBefore(stage, img);
      stage.appendChild(img);
    }
    if (vid.parentElement !== stage) stage.appendChild(vid);
    return stage;
  }

  function setTvCoverHidden(hidden) {
    var stage = ensureTvStage();
    var img = $('tv-cover');
    if (!stage) return;
    // Only the artwork goes invisible, the stage keeps its box, so the video fades in
    // exactly on top of the cover instead of triggering a reflow.
    if (hidden) {
      if (img && stage.dataset.videoHidCover !== '1') {
        img.style.setProperty('visibility', 'hidden', 'important');
        stage.dataset.videoHidCover = '1';
      }
    } else if (stage.dataset.videoHidCover === '1') {
      if (img) img.style.removeProperty('visibility');
      delete stage.dataset.videoHidCover;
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
    // A stalled stream (googlevideo 403, throttling) must not stay on screen as a black
    // rectangle: after 1.8 s without data fall back to the artwork, and come back once
    // frames flow again.
    var watch = videoEls();
    var nowTick = Date.now();
    for (var w = 0; w < watch.length; w++) {
      var hv = watch[w].el;
      if (!hv.getAttribute('src')) { hv.__hungAt = 0; hv.__hung = false; continue; }
      if (hv.readyState < 3) {
        if (!hv.__hungAt) hv.__hungAt = nowTick;
        else if (nowTick - hv.__hungAt > 1800 && !hv.__hung) {
          hv.__hung = true;
          hv.classList.add('hidden');
        }
      } else if (hv.__hung) {
        hv.__hung = false;
        hv.__hungAt = 0;
        if (hv.__revealed && hv.__ready && watch[w].isTv === onTv) hv.classList.remove('hidden');
      } else {
        hv.__hungAt = 0;
      }
    }
    // The artwork stays visible underneath the video at all times. The video paints over
    // it when it really has frames, so a stalled or audio-only stream can never leave a
    // black box where the cover should be.
    setTvCoverHidden(false);
    var list = videoEls();
    for (var i = 0; i < list.length; i++) {
      var v = list[i].el;
      // A surface that was not visible when the stream started never buffered anything.
      // Arm it only now, otherwise two decoders fight over the same connection.
      if (!v.__armed && list[i].isTv === onTv && v.getAttribute('src')) {
        v.__armed = true;
        v.__ready = false;
        v.__revealed = false;
        v.__alignedOnce = false;
        v.__startedAt = Date.now();
        v.preload = 'auto';
        try { v.load(); } catch (_) {}
        var armPlay = v.play();
        if (armPlay && armPlay.catch) armPlay.catch(function () {});
        continue;
      }
      if (!v.getAttribute('src')) continue;
      // Still loading its metadata: pausing here would cancel the buffering that is just
      // about to start, which is what made the first seconds stall.
      if (!v.__ready) continue;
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
      // Never seek a video that is still starving or just started: every seek there means
      // another stall and makes the freeze longer.
      if (v.readyState < 3) continue;
      if (Date.now() - (v.__startedAt || 0) < 2500) continue;
      if (v.seeking) continue;
      var base = a.playbackRate || 1;
      var drift = (v.currentTime || 0) - (a.currentTime || 0);
      var now = Date.now();
      // A video that fell behind used to be tolerated up to 3 s, which is exactly the
      // offset that made the lyrics look wrong. Seek early, then nudge the rate.
      var limit = force ? 0.35 : 0.8;
      if (Math.abs(drift) > limit) {
        if (!v.__lastSeek || now - v.__lastSeek > 1500) {
          v.__lastSeek = now;
          try { v.currentTime = a.currentTime || 0; } catch (_) {}
          try { v.playbackRate = base; } catch (_) {}
        }
        continue;
      }
      var rate = base;
      if (drift < -0.12) rate = Math.min(base * 1.2, 4);
      else if (drift > 0.12) rate = Math.max(base * 0.8, 0.25);
      if (Math.abs((v.playbackRate || 1) - rate) > 0.005) {
        try { v.playbackRate = rate; } catch (_) {}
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
    ensureTvStage();
    var list = videoEls();
    for (var i = 0; i < list.length; i++) {
      (function (entry) {
        var v = entry.el;
        var active = entry.isTv === tvOpen();
        v.muted = true;
        v.__ready = false;
        v.__alignedOnce = false;
        v.__revealed = false;
        v.__hung = false;
        v.__hungAt = 0;
        v.__lastSeek = 0;
        v.__startedAt = Date.now();
        // Buffering both surfaces at once only steals bandwidth and decoder time from the one
        // that is actually visible.
        v.__armed = active;
        v.preload = active ? 'auto' : 'none';
        v.classList.add('hidden');
        v.onloadedmetadata = function () {
          v.__ready = true;
          var a = getAudioEl();
          if (!a) return;
          try { v.currentTime = a.currentTime || 0; } catch (_) {}
          // Safety net against a bad match: a clip that runs a minute longer or shorter than
          // the song is a montage or a different song, so show the cover instead of a video
          // that can never be in sync.
          var vd = v.duration;
          var ad = a.duration;
          if (isFinite(vd) && isFinite(ad) && vd > 30 && ad > 30 && Math.abs(vd - ad) > 75) {
            disableVideoMode(true);
            if (typeof showToast === 'function') showToast('That video does not match the track, back to the cover', 'info', 4000);
            return;
          }
          // Start playback only after the seek to the current song position, otherwise the
          // browser plays from 0:00 first and then stalls again on the jump.
          if (entry.isTv === tvOpen()) {
            var startPlay = v.play();
            if (startPlay && startPlay.catch) startPlay.catch(function () {});
          }
        };
        // Do not paint the video as soon as it emits "playing": right after the initial seek
        // it often has no data yet and the first frames sit frozen for seconds. Reveal it only
        // when enough is buffered, and keep the cover on screen until then.
        var reveal = function () {
          var a = getAudioEl();
          if (!v.__ready || !a) return;
          if (entry.isTv !== tvOpen() || v.readyState < 3 || v.seeking) return;
          v.classList.remove('hidden');
          setBusy(false);
          if (v.__revealed) return;
          v.__revealed = true;
          if (!v.__alignedOnce) {
            v.__alignedOnce = true;
            if (Math.abs((v.currentTime || 0) - (a.currentTime || 0)) > 0.4) {
              v.__lastSeek = Date.now();
              try { v.currentTime = a.currentTime || 0; } catch (_) {}
            }
          }
        };
        v.onplaying = reveal;
        v.oncanplay = reveal;
        v.oncanplaythrough = reveal;
        v.onseeked = reveal;
        v.src = url;
        if (active) {
          try { v.load(); } catch (_) {}
        }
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
    fetch('http://127.0.0.1:' + state.serverPort + '/api/video-stream?id=' + encodeURIComponent(video.id) + '&height=720')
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
    ensureTvStage();
    watchTvOverlay();
    setInterval(watchTrack, 700);
    setTimeout(watchTrack, 300);
    // Belt and braces for the artwork: whatever path ran, without video mode there must
    // never be a video surface covering the cover. Self-heals within a second.
    setInterval(function () {
      if (videoModeOn) return;
      var rp = $('right-panel-cover-video');
      if (rp && !rp.classList.contains('hidden')) rp.classList.add('hidden');
      var tv = $('tv-cover-video');
      if (tv && !tv.classList.contains('hidden')) tv.classList.add('hidden');
      setTvCoverHidden(false);
      // Same for a cover that got stuck faded out by a thumbnail that never loaded.
      var art = $('tv-cover');
      if (art && art.getAttribute('src') && window.getComputedStyle(art).opacity === '0') {
        art.style.opacity = '1';
        art.style.transform = 'none';
      }
    }, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})()
