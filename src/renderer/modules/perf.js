/* ==========================================================================
   Vengeance Performance Guard
   - haelt den Renderer im Leerlauf an (Fenster minimiert/verdeckt)
   - drosselt Animationen, wenn das Fenster den Fokus verliert
   - misst FPS und schaltet bei anhaltend niedriger Bildrate Effekte runter
   - Debug-HUD (Strg+Shift+P) mit FPS, Heap, DOM-Groesse und Prozess-Metriken
   Muss moeglichst frueh laden, damit der rAF-Wrapper vor allen Loops sitzt.
   ========================================================================== */
'use strict';

(function initVengeancePerf() {
  if (window.VengeancePerf) return;

  var STORE_HUD = 'vengeance_perf_hud';
  var UNFOCUSED_FPS = 30;
  var LOW_FPS = 45;
  var HIGH_FPS = 57;

  var realRaf = window.requestAnimationFrame.bind(window);
  var realCancel = window.cancelAnimationFrame.bind(window);

  var visible = !document.hidden;
  var focused = document.hasFocus ? document.hasFocus() : true;
  var nextId = 1;
  var pending = new Map();
  var tickerOn = false;
  var lastFrameTs = 0;
  var lastTickWall = 0;

  var perf = {
    quality: 'high',
    fps: 0,
    frameMs: 0,
    windowVisible: visible,
    windowFocused: focused,
    pausedFrames: 0
  };

  function bodyClass(name, on) {
    if (!document.body) return;
    document.body.classList.toggle(name, !!on);
  }

  function frameCap() {
    if (!visible) return 0;
    return focused ? 0 : UNFOCUSED_FPS;
  }

  function runPending(ts) {
    if (!pending.size) return;
    var batch = [];
    pending.forEach(function (cb, id) { batch.push([id, cb]); });
    pending.clear();
    for (var i = 0; i < batch.length; i++) {
      try {
        batch[i][1](ts);
      } catch (err) {
        console.error('[perf] animation frame callback failed', err);
      }
    }
  }

  function tick(ts) {
    tickerOn = false;
    lastTickWall = Date.now();
    if (!visible) return;
    var cap = frameCap();
    if (cap > 0) {
      var minGap = 1000 / cap;
      if (lastFrameTs && (ts - lastFrameTs) < (minGap - 0.5)) {
        perf.pausedFrames++;
        start();
        return;
      }
      lastFrameTs = ts;
    }
    runPending(ts);
    if (pending.size) start();
  }

  function start() {
    if (tickerOn || !visible) return;
    tickerOn = true;
    realRaf(tick);
  }

  // Alle Module laufen ueber diesen Wrapper: bei verstecktem Fenster passiert
  // gar nichts mehr, ohne Fokus hoechstens UNFOCUSED_FPS Bilder pro Sekunde.
  window.requestAnimationFrame = function (cb) {
    if (typeof cb !== 'function') return 0;
    var id = nextId++;
    pending.set(id, cb);
    start();
    return id;
  };

  window.cancelAnimationFrame = function (id) {
    if (pending.delete(id)) return;
  };

  function applyWindowState() {
    perf.windowVisible = visible;
    perf.windowFocused = focused;
    bodyClass('app-idle', !visible);
    bodyClass('app-unfocused', visible && !focused);
    if (visible) {
      lastFrameTs = 0;
      start();
    }
  }

  function setVisible(next) {
    var v = !!next;
    if (v === visible) { applyWindowState(); return; }
    visible = v;
    applyWindowState();
  }

  function setFocused(next) {
    if (next === focused) return;
    focused = next;
    applyWindowState();
  }

  // Watchdog: falls das Fenster wieder sichtbar wird, der Compositor aber keinen
  // Frame liefert (z. B. minimiert wiederhergestellt), wuerde der Ticker sonst
  // fuer immer haengen und der ganze rAF-Verkehr mit ihm.
  setInterval(function () {
    // Zustand gegen die Realitaet abgleichen: Electron meldet beim Start nicht
    // immer ein sauberes visibilitychange/focus, und ein falsches "unsichtbar"
    // wuerde den kompletten rAF-Verkehr (Slider, Visualizer, UI-Updates) lahmlegen.
    if (document.hidden !== !visible) setVisible(!document.hidden);
    if (document.hasFocus && document.hasFocus() !== focused && visible) setFocused(document.hasFocus());
    if (visible && tickerOn && (Date.now() - lastTickWall) > 1500) {
      tickerOn = false;
      start();
    }
  }, 1000);

  document.addEventListener('visibilitychange', function () { setVisible(!document.hidden); });
  window.addEventListener('focus', function () { setFocused(true); setVisible(true); });
  window.addEventListener('blur', function () { setFocused(false); });
  if (window.electronAPI && window.electronAPI.onWindowVisibility) {
    window.electronAPI.onWindowVisibility(function (isVisible) {
      setVisible(isVisible);
      if (isVisible) setFocused(document.hasFocus());
    });
  }
  document.addEventListener('DOMContentLoaded', applyWindowState);

  // ---------- FPS-Messung + automatische Qualitaetsstufe -------------------
  var frames = 0;
  var windowStart = 0;
  var lowStreak = 0;
  var highStreak = 0;

  function setQuality(level) {
    if (perf.quality === level) return;
    perf.quality = level;
    bodyClass('low-fps', level === 'low');
  }

  function meter(ts) {
    if (!windowStart) windowStart = ts;
    frames++;
    var span = ts - windowStart;
    if (span >= 1000) {
      perf.fps = Math.round((frames * 1000) / span);
      perf.frameMs = Math.round((span / frames) * 10) / 10;
      frames = 0;
      windowStart = ts;
      // Nur bewerten, wenn ungedrosselt gerendert wird (sichtbar und fokussiert),
      // sonst zaehlt der Frame-Cap als "langsam" und die Optik wuerde grundlos fallen.
      if (visible && focused) {
        if (perf.fps < LOW_FPS) { lowStreak++; highStreak = 0; }
        else if (perf.fps > HIGH_FPS) { highStreak++; lowStreak = 0; }
        else { lowStreak = 0; highStreak = 0; }
        if (lowStreak >= 2) setQuality('low');
        else if (highStreak >= 10) setQuality('high');
      } else {
        lowStreak = 0; highStreak = 0;
      }
    }
    // Ueber den Wrapper messen, nicht ueber das native rAF: sonst zeigt das
    // HUD die Compositor-Frequenz (z. B. 165 Hz) statt der Bildrate, die die
    // App tatsaechlich bekommt, und der 30-fps-Cap bliebe unsichtbar.
    window.requestAnimationFrame(meter);
  }
  window.requestAnimationFrame(meter);

  // ---------- Debug-HUD ----------------------------------------------------
  var hudRoot = null;
  var hudTimer = null;
  var hudMetrics = null;
  var hudMetricsTs = 0;

  function ensureHud() {
    if (hudRoot) return hudRoot;
    hudRoot = document.createElement('div');
    hudRoot.className = 'perf-hud';
    hudRoot.setAttribute('aria-hidden', 'true');
    hudRoot.innerHTML = [
      '<div class="perf-hud-row perf-hud-head"><span>Performance</span><button type="button" class="perf-hud-close" title="Hide">x</button></div>',
      '<div class="perf-hud-row"><span>FPS</span><b data-k="fps">-</b></div>',
      '<div class="perf-hud-row"><span>Frame</span><b data-k="frame">-</b></div>',
      '<div class="perf-hud-row"><span>Quality</span><b data-k="quality">-</b></div>',
      '<div class="perf-hud-row"><span>Heap</span><b data-k="heap">-</b></div>',
      '<div class="perf-hud-row"><span>DOM</span><b data-k="nodes">-</b></div>',
      '<div class="perf-hud-row"><span>Blur</span><b data-k="blur">-</b></div>',
      '<div class="perf-hud-sep"></div>',
      '<div class="perf-hud-row"><span>Renderer</span><b data-k="renderer">-</b></div>',
      '<div class="perf-hud-row"><span>GPU</span><b data-k="gpu">-</b></div>',
      '<div class="perf-hud-row"><span>Main</span><b data-k="main">-</b></div>'
    ].join('');
    hudRoot.querySelector('.perf-hud-close').addEventListener('click', function () { setHud(false); });
    document.body.appendChild(hudRoot);
    return hudRoot;
  }

  function set(el, key, value) {
    var node = el.querySelector('[data-k="' + key + '"]');
    if (node) node.textContent = value;
  }

  var blurCount = 0;
  var blurCountTs = 0;

  function countBlurLayers() {
    // getComputedStyle ueber alle Knoten ist teuer: hoechstens alle 3 s messen.
    var now = Date.now();
    if (now - blurCountTs < 3000) return blurCount;
    blurCountTs = now;
    var nodes = document.querySelectorAll('*');
    var count = 0;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var cs = getComputedStyle(el);
      var bf = cs.backdropFilter || cs.webkitBackdropFilter;
      if (!bf || bf === 'none') continue;
      // Nur tatsaechlich gemalte Layer zaehlen, sonst zaehlt das HUD die
      // unsichtbaren Dialog-Backdrops mit und luegt sich selbst an.
      if (cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.02) continue;
      if (!el.getBoundingClientRect || el.getBoundingClientRect().width < 1) continue;
      count++;
    }
    blurCount = count;
    return count;
  }

  function refreshProcessMetrics() {
    if (!window.electronAPI || typeof window.electronAPI.perfMetrics !== 'function') return;
    var now = Date.now();
    if (now - hudMetricsTs < 1500) return;
    hudMetricsTs = now;
    window.electronAPI.perfMetrics().then(function (data) { hudMetrics = data; }).catch(function () {});
  }

  function renderHud() {
    if (!hudRoot) return;
    var el = hudRoot;
    var fpsText = String(perf.fps);
    if (!perf.windowVisible) fpsText += ' idle';
    else if (!perf.windowFocused) fpsText += ' bg';
    set(el, 'fps', fpsText);
    set(el, 'frame', perf.frameMs + ' ms');
    set(el, 'quality', perf.quality);
    var mem = performance.memory;
    set(el, 'heap', mem && mem.usedJSHeapSize ? Math.round(mem.usedJSHeapSize / 1048576) + ' MB' : '-');
    set(el, 'nodes', String(document.querySelectorAll('*').length));
    set(el, 'blur', String(countBlurLayers()));
    refreshProcessMetrics();
    var rows = (hudMetrics && hudMetrics.metrics) || [];
    var byType = {};
    rows.forEach(function (r) { byType[r.type] = r; });
    var fmt = function (r) { return r ? Math.round(r.memMB) + ' MB  ' + r.cpu + '%' : '-'; };
    set(el, 'renderer', fmt(byType.Tab || byType.Renderer));
    set(el, 'gpu', fmt(byType.GPU));
    set(el, 'main', fmt(byType.Browser));
  }

  function setHud(on) {
    var show = !!on;
    if (show) {
      ensureHud();
      hudRoot.classList.add('visible');
      if (!hudTimer) hudTimer = setInterval(renderHud, 500);
      renderHud();
    } else {
      if (hudRoot) hudRoot.classList.remove('visible');
      if (hudTimer) { clearInterval(hudTimer); hudTimer = null; }
    }
    try { localStorage.setItem(STORE_HUD, show ? '1' : '0'); } catch (_) {}
  }

  document.addEventListener('keydown', function (e) {
    if (!e.ctrlKey || !e.shiftKey) return;
    if (String(e.key).toLowerCase() !== 'p') return;
    e.preventDefault();
    setHud(!(hudRoot && hudRoot.classList.contains('visible')));
  });

  perf.hud = setHud;
  // Nur fuer Tests/Debug: Fensterzustand von Hand setzen (document.hidden ist
  // in versteckten Tabs dauerhaft true, damit laesst sich sonst nichts messen).
  perf._setWindowState = function (vis, foc) {
    visible = !!vis;
    if (typeof foc === 'boolean') focused = foc;
    applyWindowState();
  };
  perf.setQuality = setQuality;
  perf.refresh = applyWindowState;
  perf.getState = function () {
    return {
      quality: perf.quality,
      fps: perf.fps,
      frameMs: perf.frameMs,
      windowVisible: perf.windowVisible,
      windowFocused: perf.windowFocused,
      pausedFrames: perf.pausedFrames
    };
  };
  window.VengeancePerf = perf;

  applyWindowState();
  try {
    if (localStorage.getItem(STORE_HUD) === '1') {
      if (document.body) setHud(true);
      else document.addEventListener('DOMContentLoaded', function () { setHud(true); }, { once: true });
    }
  } catch (_) {}
})();