'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, screen, globalShortcut, powerMonitor, Menu } = require('electron');

const HUD_LAYOUTS = {
  standard: { width: 340, height: 124 },
  pill:     { width: 300, height: 96 },
  strip:    { width: 472, height: 88 }
};
const HEARTBEAT_STALE_MS = 12000;
const WATCHDOG_INTERVAL_MS = 4000;
const TOPMOST_REFRESH_MS = 8000;
const AUTO_HIDE_DELAY_MS = 2400;

let hudWindow = null;
let hudEnabled = false;
let hudReadyToReceive = false;
let lastPayload = null;
let savedPosition = null;
let hudConfig = { layout: 'standard', autoHideOnPause: false };
let autoHideTimer = null;
let autoHiddenByPause = false;
let getMainWindowRef = null;
let userMovedPosition = false;
let positionLoadPromise = null;
let createHudPromise = null;
let lifecycleRegistered = false;

let savePosTimer = null;
let savePosChain = Promise.resolve();

let watchdogTimer = null;
let topMostTimer = null;
let lastHeartbeatAt = 0;
let isRecoveringHud = false;

let dragState = null;

function normalizeLayout(raw) {
  const s = String(raw || '').toLowerCase();
  if (s === 'pill' || s === 'strip' || s === 'standard') return s;
  return 'standard';
}

function getActiveDims() {
  return HUD_LAYOUTS[normalizeLayout(hudConfig.layout)] || HUD_LAYOUTS.standard;
}

function getHudStatePath() {
  return path.join(app.getPath('userData'), 'gaming-hud-state.json');
}

function loadSavedPosition() {
  if (positionLoadPromise) return positionLoadPromise;
  positionLoadPromise = fs.promises.readFile(getHudStatePath(), 'utf8')
    .then((raw) => {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (!userMovedPosition && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
          savedPosition = { x: Math.round(parsed.x), y: Math.round(parsed.y) };
        }
        if (parsed.layout) {
          hudConfig.layout = normalizeLayout(parsed.layout);
        }
        if (typeof parsed.autoHideOnPause === 'boolean') {
          hudConfig.autoHideOnPause = parsed.autoHideOnPause;
        }
      }
      return savedPosition;
    })
    .catch(() => savedPosition);
  return positionLoadPromise;
}

function flushSavedPosition() {
  if (savePosTimer) {
    clearTimeout(savePosTimer);
    savePosTimer = null;
  }
  const stateObj = {
    layout: normalizeLayout(hudConfig.layout),
    autoHideOnPause: Boolean(hudConfig.autoHideOnPause)
  };
  if (savedPosition && Number.isFinite(savedPosition.x) && Number.isFinite(savedPosition.y)) {
    stateObj.x = savedPosition.x;
    stateObj.y = savedPosition.y;
  }
  const snapshot = JSON.stringify(stateObj);
  savePosChain = savePosChain
    .then(() => fs.promises.writeFile(getHudStatePath(), snapshot, 'utf8'))
    .catch(() => {});
  return savePosChain;
}

function scheduleSavePosition() {
  if (savePosTimer) clearTimeout(savePosTimer);
  savePosTimer = setTimeout(() => {
    savePosTimer = null;
    flushSavedPosition();
  }, 250);
}

function stopHudTimers() {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
  if (topMostTimer) {
    clearInterval(topMostTimer);
    topMostTimer = null;
  }
}

function stopHudDrag(persist = true) {
  const wasDragging = Boolean(dragState);
  dragState = null;
  if (wasDragging && persist) {
    scheduleSavePosition();
  }
}

function buildHudHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent !important;
    font-family: 'Inter', 'Segoe UI', system-ui, sans-serif;
  }
  .hud-shell {
    width: 332px;
    margin: 4px auto 0 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  /* NOTE: Intentionally avoid backdrop-filter inside a transparent frameless Win32
     BrowserWindow — OS desktop pixels aren't visible to DOM backdrop-filter anyway,
     and DWM/ANGLE blur surfaces over WS_EX_LAYERED frequently stall after Alt+Tab. */
  .hud {
    position: relative;
    width: 332px;
    height: 76px;
    padding: 10px 14px 12px 10px;
    border-radius: 20px;
    display: flex;
    align-items: center;
    gap: 12px;
    background:
      radial-gradient(120% 90% at 15% 0%, color-mix(in srgb, var(--accent, #9b7bff) 20%, rgba(255,255,255,0.08)) 0%, transparent 62%),
      linear-gradient(160deg, rgba(24, 21, 44, 0.92) 0%, rgba(11, 10, 22, 0.94) 100%);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.22);
    color: #f4f3ff;
    opacity: 0.84;
    transition: opacity 0.25s ease, border-color 0.25s ease;
    overflow: hidden;
    cursor: grab;
  }
  .hud.dragging {
    cursor: grabbing;
  }
  .hud-shell.hovered .hud {
    opacity: 0.98;
    border-color: var(--accent, rgba(155,123,255,0.68));
  }
  .hud.flash {
    opacity: 0.98;
    border-color: var(--accent, #9b7bff);
  }
  .hud.paused {
    opacity: 0.62;
  }
  .hud-shell.hovered .hud.paused {
    opacity: 0.96;
  }
  .cover-wrap {
    width: 50px;
    height: 50px;
    border-radius: 13px;
    overflow: hidden;
    flex-shrink: 0;
    background: rgba(255,255,255,0.08);
    border: 1px solid rgba(255,255,255,0.16);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }
  .cover-wrap img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: none;
  }
  .cover-wrap img.visible { display: block; }
  .cover-dot {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--accent, #9b7bff);
    opacity: 0.7;
  }
  .meta {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    pointer-events: none;
  }
  .top-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .title {
    font-size: 13px;
    font-weight: 700;
    color: #ffffff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .badge {
    font-size: 9.5px;
    font-weight: 800;
    letter-spacing: 0.05em;
    color: var(--accent, #b79eff);
    background: rgba(255,255,255,0.08);
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 999px;
    padding: 2px 6px;
    flex-shrink: 0;
    display: none;
  }
  .badge.visible { display: inline-block; }
  .artist {
    font-size: 11.5px;
    color: rgba(226, 222, 248, 0.74);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .prog-track {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 5px;
    height: 2.5px;
    border-radius: 999px;
    background: rgba(255,255,255,0.14);
    overflow: hidden;
    pointer-events: none;
  }
  .prog-fill {
    height: 100%;
    width: 0%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent, #9b7bff), #ffffff);
    transition: width 0.35s linear;
  }

  .hud-popout-wrap {
    padding-top: 6px;
    display: flex;
    justify-content: center;
    opacity: 0;
    transform: translateY(-6px) scale(0.96);
    pointer-events: none;
    transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.2, 0, 0, 1);
  }
  .hud-shell.hovered .hud-popout-wrap {
    opacity: 1;
    transform: translateY(0) scale(1);
    pointer-events: auto;
  }
  .hud-popout {
    height: 30px;
    padding: 0 8px;
    border-radius: 999px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    background: rgba(15, 13, 28, 0.94);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.18);
  }
  .hud-sep {
    width: 1px;
    height: 14px;
    background: rgba(255,255,255,0.16);
    margin: 0 2px;
  }
  .hud-mode-btn {
    height: 20px;
    padding: 0 7px;
    border-radius: 999px;
    border: 1px solid transparent;
    background: transparent;
    color: rgba(226, 222, 248, 0.72);
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.03em;
    cursor: pointer;
    transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
  }
  .hud-mode-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    color: #ffffff;
  }
  .hud-mode-btn.active {
    background: color-mix(in srgb, var(--accent, #9b7bff) 28%, rgba(255,255,255,0.06));
    border-color: color-mix(in srgb, var(--accent, #9b7bff) 75%, rgba(255,255,255,0.2));
    color: #ffffff;
  }

  /* Layout 2: Compact Minimalist Pill */
  body[data-layout="pill"] .hud-shell {
    width: 292px;
  }
  body[data-layout="pill"] .hud {
    width: 292px;
    height: 48px;
    padding: 6px 14px 8px 8px;
    border-radius: 999px;
    gap: 10px;
  }
  body[data-layout="pill"] .cover-wrap {
    width: 32px;
    height: 32px;
    border-radius: 50%;
  }
  body[data-layout="pill"] .meta {
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }
  body[data-layout="pill"] .top-row {
    flex: 1;
    min-width: 0;
  }
  body[data-layout="pill"] .artist {
    display: none;
  }
  body[data-layout="pill"] .prog-track {
    left: 20px;
    right: 20px;
    bottom: 3px;
    height: 2px;
  }
  body[data-layout="pill"] .hud-popout-wrap {
    padding-top: 5px;
  }

  /* Layout 3: Streamer Strip (OBS Overlay) */
  body[data-layout="strip"] .hud-shell {
    width: 464px;
  }
  body[data-layout="strip"] .hud {
    width: 464px;
    height: 42px;
    padding: 5px 14px 7px 8px;
    border-radius: 12px;
    gap: 10px;
  }
  body[data-layout="strip"] .cover-wrap {
    width: 26px;
    height: 26px;
    border-radius: 7px;
  }
  body[data-layout="strip"] .meta {
    flex-direction: row;
    align-items: center;
    gap: 8px;
  }
  body[data-layout="strip"] .top-row {
    flex: 1 1 auto;
    min-width: 0;
  }
  body[data-layout="strip"] .artist {
    max-width: 145px;
    flex-shrink: 0;
    font-size: 11px;
    opacity: 0.78;
  }
  body[data-layout="strip"] .prog-track {
    left: 10px;
    right: 10px;
    bottom: 3px;
    height: 2px;
  }
  body[data-layout="strip"] .hud-popout-wrap {
    padding-top: 4px;
  }
  .hud-btn {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: none;
    background: transparent;
    color: rgba(244, 243, 255, 0.88);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.14s ease, color 0.14s ease, transform 0.12s ease;
  }
  .hud-btn:hover {
    background: rgba(255, 255, 255, 0.14);
    color: #ffffff;
    transform: scale(1.08);
  }
  .hud-btn:active {
    transform: scale(0.94);
  }
  .hud-btn.play-btn {
    width: 26px;
    height: 26px;
    background: var(--accent, #9b7bff);
    color: #0e0d16;
  }
  .hud-btn.play-btn:hover {
    filter: brightness(1.12);
    background: var(--accent, #9b7bff);
    color: #0e0d16;
  }
</style>
</head>
<body>
  <div class="hud-shell" id="hud-shell">
    <div class="hud" id="hud">
      <div class="cover-wrap">
        <img id="cover" alt="" />
        <div class="cover-dot" id="dot"></div>
      </div>
      <div class="meta">
        <div class="top-row">
          <div class="title" id="title">Vengeance HUD</div>
          <span class="badge" id="badge"></span>
        </div>
        <div class="artist" id="artist">Ready • Ctrl+Shift+H</div>
      </div>
      <div class="prog-track"><div class="prog-fill" id="prog"></div></div>
    </div>

    <div class="hud-popout-wrap" id="hud-popout-wrap">
      <div class="hud-popout" id="hud-popout">
        <button type="button" class="hud-btn" id="btn-prev" title="Previous">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>
        </button>
        <button type="button" class="hud-btn play-btn" id="btn-play" title="Play / Pause">
          <svg id="icon-play" width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style="display:none;"><path d="M8 5v14l11-7z"/></svg>
          <svg id="icon-pause" width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
        </button>
        <button type="button" class="hud-btn" id="btn-next" title="Next">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>
        </button>
        <span class="hud-sep" aria-hidden="true"></span>
        <button type="button" class="hud-mode-btn" data-hud-layout="pill" title="Pill layout">Pill</button>
        <button type="button" class="hud-mode-btn" data-hud-layout="standard" title="Standard layout">Std</button>
        <button type="button" class="hud-mode-btn" data-hud-layout="strip" title="Streamer Strip (OBS)">Strip</button>
        <button type="button" class="hud-mode-btn" id="btn-auto-hide" title="Auto-hide when paused">AH</button>
      </div>
    </div>
  </div>
  <script>
    const { ipcRenderer } = require('electron');
    let flashTimer = null;
    let lastTrackKey = '';
    let lastRenderedCover = '';

    const shellEl = document.getElementById('hud-shell');
    const hudEl = document.getElementById('hud');
    const popoutEl = document.getElementById('hud-popout');
    let hoverLeaveTimer = null;
    let dragging = false;
    let activePointerId = null;

    const enterHover = () => {
      if (hoverLeaveTimer) { clearTimeout(hoverLeaveTimer); hoverLeaveTimer = null; }
      shellEl.classList.add('hovered');
    };
    const leaveHover = () => {
      if (hoverLeaveTimer) clearTimeout(hoverLeaveTimer);
      hoverLeaveTimer = setTimeout(() => {
        if (!dragging) shellEl.classList.remove('hovered');
      }, 260);
    };

    shellEl.addEventListener('pointerenter', enterHover);
    shellEl.addEventListener('mouseenter', enterHover);
    if (popoutEl) {
      popoutEl.addEventListener('pointerenter', enterHover);
      popoutEl.addEventListener('mouseenter', enterHover);
    }
    shellEl.addEventListener('pointerleave', leaveHover);
    shellEl.addEventListener('mouseleave', leaveHover);
    document.addEventListener('pointerout', (e) => {
      if (!e.relatedTarget) leaveHover();
    });

    const stopDrag = () => {
      if (!dragging) return;
      const pid = activePointerId;
      dragging = false;
      activePointerId = null;
      hudEl.classList.remove('dragging');
      if (pid !== null) {
        try { hudEl.releasePointerCapture(pid); } catch (_) {}
      }
      ipcRenderer.send('gaming-hud-drag-end');
    };

    hudEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('.hud-btn, .hud-popout')) return;
      dragging = true;
      activePointerId = e.pointerId;
      hudEl.classList.add('dragging');
      try { hudEl.setPointerCapture(e.pointerId); } catch (_) {}
      ipcRenderer.send('gaming-hud-drag-start');
    });

    hudEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      if ((e.buttons & 1) === 0) {
        stopDrag();
        return;
      }
      ipcRenderer.send('gaming-hud-drag-step');
    });

    hudEl.addEventListener('pointerup', stopDrag);
    hudEl.addEventListener('pointercancel', stopDrag);
    hudEl.addEventListener('lostpointercapture', stopDrag);
    document.addEventListener('pointerup', stopDrag, true);
    document.addEventListener('pointercancel', stopDrag, true);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
    window.addEventListener('blur', () => {
      stopDrag();
      leaveHover();
    });

    let lastActionAt = 0;
    const triggerAction = (action) => {
      const now = Date.now();
      if (now - lastActionAt < 180) return;
      lastActionAt = now;
      ipcRenderer.send('gaming-hud-action', action);
    };

    const bindAction = (id, action) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        triggerAction(action);
      });
    };

    bindAction('btn-prev', 'prev');
    bindAction('btn-play', 'play-pause');
    bindAction('btn-next', 'next');

    function applyHudUiConfig(cfg) {
      if (!cfg) return;
      const layout = cfg.layout || 'standard';
      document.body.dataset.layout = layout;
      document.querySelectorAll('.hud-mode-btn[data-hud-layout]').forEach((b) => {
        b.classList.toggle('active', b.dataset.hudLayout === layout);
      });
      const ahBtn = document.getElementById('btn-auto-hide');
      if (ahBtn) ahBtn.classList.toggle('active', Boolean(cfg.autoHideOnPause));
    }

    document.querySelectorAll('.hud-mode-btn[data-hud-layout]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
      });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ipcRenderer.send('gaming-hud-set-config', { layout: btn.dataset.hudLayout });
      });
    });

    const ahBtn = document.getElementById('btn-auto-hide');
    if (ahBtn) {
      ahBtn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
      });
      ahBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const nextAh = !ahBtn.classList.contains('active');
        ipcRenderer.send('gaming-hud-set-config', { autoHideOnPause: nextAh });
      });
    }

    window.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ipcRenderer.send('gaming-hud-context-menu');
    });

    ipcRenderer.on('gaming-hud-config', (_e, cfg) => {
      applyHudUiConfig(cfg);
    });

    window.__vHudUpdate = (d) => {
      if (!d) return;
      const title = document.getElementById('title');
      const artist = document.getElementById('artist');
      const cover = document.getElementById('cover');
      const dot = document.getElementById('dot');
      const badge = document.getElementById('badge');
      const prog = document.getElementById('prog');
      const iconPlay = document.getElementById('icon-play');
      const iconPause = document.getElementById('icon-pause');

      if (d.accent) {
        shellEl.style.setProperty('--accent', d.accent);
        shellEl.style.setProperty('--accent-glow', d.accent + '73');
      }
      title.textContent = d.title || 'No track playing';
      artist.textContent = d.artist || 'Vengeance Desktop';

      const coverSrc = d.keepCover ? lastRenderedCover : (d.cover || '');
      if (coverSrc) {
        if (cover.src !== coverSrc) cover.src = coverSrc;
        lastRenderedCover = coverSrc;
        cover.classList.add('visible');
        dot.style.display = 'none';
      } else {
        lastRenderedCover = '';
        cover.classList.remove('visible');
        dot.style.display = 'block';
      }

      const tags = [];
      if (d.bpm) tags.push(d.bpm + ' BPM');
      if (d.key) tags.push(d.key);
      if (tags.length) {
        badge.textContent = tags.join(' • ');
        badge.classList.add('visible');
      } else {
        badge.classList.remove('visible');
      }

      const pct = Math.max(0, Math.min(100, (d.progress || 0) * 100));
      prog.style.width = pct.toFixed(1) + '%';

      const isPaused = d.isPlaying === false;
      hudEl.classList.toggle('paused', isPaused);
      if (iconPlay && iconPause) {
        iconPlay.style.display = isPaused ? 'block' : 'none';
        iconPause.style.display = isPaused ? 'none' : 'block';
      }

      const trackKey = (d.title || '') + '::' + (d.artist || '');
      if (trackKey !== lastTrackKey) {
        lastTrackKey = trackKey;
        hudEl.classList.add('flash');
        if (flashTimer) clearTimeout(flashTimer);
        flashTimer = setTimeout(() => hudEl.classList.remove('flash'), 4200);
      }
    };

    ipcRenderer.on('gaming-hud-data', (_e, payload) => {
      window.__vHudUpdate(payload);
    });

    let heartbeatTimer = null;
    function setHeartbeatActive(active) {
      if (active) {
        if (heartbeatTimer) return;
        ipcRenderer.send('gaming-hud-heartbeat');
        heartbeatTimer = setInterval(() => {
          ipcRenderer.send('gaming-hud-heartbeat');
        }, 2500);
      } else if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    }

    ipcRenderer.on('gaming-hud-heartbeat-active', (_e, active) => {
      setHeartbeatActive(Boolean(active));
    });
    document.addEventListener('visibilitychange', () => {
      setHeartbeatActive(!document.hidden);
    });
    setHeartbeatActive(!document.hidden);
  </script>
</body>
</html>`;
}

async function writeHudHtmlFile() {
  const filePath = path.join(app.getPath('temp'), 'vengeance-gaming-hud.html');
  await fs.promises.writeFile(filePath, buildHudHtml(), 'utf8');
  return filePath;
}

function clearAutoHideTimer() {
  if (autoHideTimer) {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
  }
}

function positionHudWindow(win) {
  if (!win || win.isDestroyed()) return;
  const dims = getActiveDims();
  const pos = savedPosition;
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
    const display = screen.getDisplayNearestPoint(pos);
    const wa = display.workArea;
    const clampedX = Math.max(wa.x, Math.min(pos.x, wa.x + wa.width - dims.width));
    const clampedY = Math.max(wa.y, Math.min(pos.y, wa.y + wa.height - dims.height));
    win.setBounds({ x: clampedX, y: clampedY, width: dims.width, height: dims.height });
    return;
  }
  const { workArea } = screen.getPrimaryDisplay();
  win.setBounds({
    x: workArea.x + workArea.width - dims.width - 16,
    y: workArea.y + 16,
    width: dims.width,
    height: dims.height
  });
}

function pushConfigToHud() {
  if (!hudWindow || hudWindow.isDestroyed() || !hudReadyToReceive) return;
  try {
    hudWindow.webContents.send('gaming-hud-config', {
      layout: normalizeLayout(hudConfig.layout),
      autoHideOnPause: Boolean(hudConfig.autoHideOnPause)
    });
  } catch (_) {}
}

function evaluateAutoHideOnPause() {
  clearAutoHideTimer();
  if (!hudEnabled || !hudWindow || hudWindow.isDestroyed()) return;
  if (!hudConfig.autoHideOnPause) {
    if (autoHiddenByPause) {
      autoHiddenByPause = false;
      positionHudWindow(hudWindow);
      hudWindow.setAlwaysOnTop(true, 'screen-saver');
      hudWindow.showInactive();
      lastHeartbeatAt = Date.now();
      startHudTimers();
      try { hudWindow.webContents.send('gaming-hud-heartbeat-active', true); } catch (_) {}
    }
    return;
  }
  const isPlaying = lastPayload?.isPlaying;
  if (isPlaying === true) {
    if (autoHiddenByPause) {
      autoHiddenByPause = false;
      positionHudWindow(hudWindow);
      hudWindow.setAlwaysOnTop(true, 'screen-saver');
      hudWindow.showInactive();
      lastHeartbeatAt = Date.now();
      startHudTimers();
      try { hudWindow.webContents.send('gaming-hud-heartbeat-active', true); } catch (_) {}
      pushPayload();
    }
  } else if (isPlaying === false && !autoHiddenByPause && hudWindow.isVisible()) {
    autoHideTimer = setTimeout(() => {
      autoHideTimer = null;
      if (hudEnabled && hudConfig.autoHideOnPause && lastPayload?.isPlaying === false && hudWindow && !hudWindow.isDestroyed()) {
        autoHiddenByPause = true;
        stopHudTimers();
        try { hudWindow.webContents.send('gaming-hud-heartbeat-active', false); } catch (_) {}
        try { hudWindow.hide(); } catch (_) {}
      }
    }, AUTO_HIDE_DELAY_MS);
  }
}

function pushPayload(payload) {
  if (payload && typeof payload === 'object') {
    const merged = (payload.keepCover && lastPayload && lastPayload.cover && !payload.cover)
      ? { ...payload, cover: lastPayload.cover, keepCover: false }
      : { ...payload, keepCover: false };
    lastPayload = merged;
    evaluateAutoHideOnPause();
  }
  if (!hudWindow || hudWindow.isDestroyed() || !lastPayload || !hudReadyToReceive || autoHiddenByPause) return;
  try {
    const outgoing = lastPayload;
    hudWindow.webContents.send('gaming-hud-data', outgoing);
  } catch (_) {}
}

async function recoverHudWindow(reason) {
  if (isRecoveringHud || !hudEnabled) return;
  isRecoveringHud = true;
  try {
    console.warn(`[Gaming HUD] Recovering window (${reason})`);
    stopHudDrag(true);
    stopHudTimers();
    const oldWin = hudWindow;
    hudWindow = null;
    hudReadyToReceive = false;
    if (oldWin && !oldWin.isDestroyed()) {
      try { oldWin.destroy(); } catch (_) {}
    }
    if (!hudEnabled) return;
    const win = await createHudWindow();
    if (hudEnabled && win && !win.isDestroyed()) {
      positionHudWindow(win);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.showInactive();
      lastHeartbeatAt = Date.now();
      startHudTimers();
      if (lastPayload) pushPayload(lastPayload);
    }
  } catch (_) {
  } finally {
    isRecoveringHud = false;
  }
}

function startHudTimers() {
  stopHudTimers();
  if (!hudEnabled) return;
  lastHeartbeatAt = Date.now();

  topMostTimer = setInterval(() => {
    if (!hudEnabled || !hudWindow || hudWindow.isDestroyed()) {
      stopHudTimers();
      return;
    }
    if (!dragState && hudWindow.isVisible()) {
      try {
        hudWindow.setAlwaysOnTop(true, 'screen-saver');
      } catch (_) {}
    }
  }, TOPMOST_REFRESH_MS);

  watchdogTimer = setInterval(() => {
    if (!hudEnabled || !hudWindow || hudWindow.isDestroyed()) {
      stopHudTimers();
      return;
    }
    if (hudReadyToReceive && hudWindow.isVisible() && lastHeartbeatAt > 0) {
      if (Date.now() - lastHeartbeatAt > HEARTBEAT_STALE_MS) {
        recoverHudWindow('heartbeat-timeout');
      }
    }
  }, WATCHDOG_INTERVAL_MS);
}

async function createHudWindow() {
  if (hudWindow && !hudWindow.isDestroyed()) return hudWindow;
  if (createHudPromise) return createHudPromise;

  createHudPromise = (async () => {
    await loadSavedPosition();
    const htmlFile = await writeHudHtmlFile();
    if (hudWindow && !hudWindow.isDestroyed()) return hudWindow;

    hudReadyToReceive = false;
    lastHeartbeatAt = Date.now();

    const dims = getActiveDims();
    const win = new BrowserWindow({
      width: dims.width,
      height: dims.height,
      frame: false,
      transparent: true,
      thickFrame: false,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      closable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
        backgroundThrottling: false
      }
    });

    hudWindow = win;
    positionHudWindow(win);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

    win.webContents.once('did-finish-load', () => {
      if (hudWindow !== win || win.isDestroyed()) return;
      hudReadyToReceive = true;
      lastHeartbeatAt = Date.now();
      pushConfigToHud();
      if (lastPayload) pushPayload(lastPayload);
      if (hudEnabled && !autoHiddenByPause) {
        win.setAlwaysOnTop(true, 'screen-saver');
        win.showInactive();
        startHudTimers();
        try { win.webContents.send('gaming-hud-heartbeat-active', true); } catch (_) {}
      } else {
        try { win.webContents.send('gaming-hud-heartbeat-active', false); } catch (_) {}
      }
    });

    win.webContents.on('render-process-gone', (_e, details) => {
      if (hudWindow !== win) return;
      hudReadyToReceive = false;
      if (hudEnabled) {
        recoverHudWindow(`render-process-gone:${details && details.reason ? details.reason : 'unknown'}`);
      }
    });

    win.on('unresponsive', () => {
      if (hudWindow !== win) return;
      if (hudEnabled) {
        recoverHudWindow('unresponsive');
      }
    });

    win.on('closed', () => {
      if (hudWindow === win) {
        hudWindow = null;
        hudReadyToReceive = false;
        stopHudDrag(true);
        stopHudTimers();
      }
    });

    win.loadFile(htmlFile);
    return win;
  })();

  try {
    return await createHudPromise;
  } finally {
    createHudPromise = null;
  }
}

function applyHudConfigUpdate(patch = {}) {
  let layoutChanged = false;
  if (patch.layout !== undefined) {
    const nextLayout = normalizeLayout(patch.layout);
    if (nextLayout !== hudConfig.layout) {
      hudConfig.layout = nextLayout;
      layoutChanged = true;
    }
  }
  if (typeof patch.autoHideOnPause === 'boolean') {
    hudConfig.autoHideOnPause = patch.autoHideOnPause;
  }
  scheduleSavePosition();
  if (hudWindow && !hudWindow.isDestroyed()) {
    if (layoutChanged) positionHudWindow(hudWindow);
    pushConfigToHud();
    evaluateAutoHideOnPause();
  }
  const mainWin = typeof getMainWindowRef === 'function' ? getMainWindowRef() : null;
  try {
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents && !mainWin.webContents.isDestroyed()) {
      mainWin.webContents.send('gaming-hud-config', { enabled: hudEnabled, ...hudConfig });
    }
  } catch (_) {}
  return { enabled: hudEnabled, ...hudConfig };
}

async function setHudEnabled(enabled, getMainWindow) {
  if (typeof getMainWindow === 'function') getMainWindowRef = getMainWindow;
  hudEnabled = Boolean(enabled);
  autoHiddenByPause = false;
  clearAutoHideTimer();
  if (hudEnabled) {
    const win = await createHudWindow();
    if (hudEnabled && win && !win.isDestroyed()) {
      positionHudWindow(win);
      pushConfigToHud();
      win.setAlwaysOnTop(true, 'screen-saver');
      win.showInactive();
      startHudTimers();
      try { win.webContents.send('gaming-hud-heartbeat-active', true); } catch (_) {}
      if (lastPayload) pushPayload(lastPayload);
    }
  } else {
    stopHudDrag(true);
    stopHudTimers();
    lastHeartbeatAt = 0;
    if (hudWindow && !hudWindow.isDestroyed()) {
      try { hudWindow.webContents.send('gaming-hud-heartbeat-active', false); } catch (_) {}
      hudWindow.hide();
    }
  }

  try {
    const targetGetter = getMainWindow || getMainWindowRef;
    const mainWin = typeof targetGetter === 'function' ? targetGetter() : null;
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents && !mainWin.webContents.isDestroyed()) {
      mainWin.webContents.send('gaming-hud-state', hudEnabled);
    }
  } catch (_) {}

  return hudEnabled;
}

function getHudStatus() {
  return {
    enabled: hudEnabled,
    layout: normalizeLayout(hudConfig.layout),
    autoHideOnPause: Boolean(hudConfig.autoHideOnPause)
  };
}

function register(getMainWindow) {
  getMainWindowRef = getMainWindow;
  ipcMain.removeHandler('gaming-hud-toggle');
  ipcMain.removeHandler('gaming-hud-get-enabled');
  ipcMain.removeHandler('gaming-hud-get-config');
  ipcMain.removeAllListeners('gaming-hud-set-config');
  ipcMain.removeAllListeners('gaming-hud-context-menu');
  ipcMain.removeAllListeners('gaming-hud-update');
  ipcMain.removeAllListeners('gaming-hud-action');
  ipcMain.removeAllListeners('gaming-hud-move');
  ipcMain.removeAllListeners('gaming-hud-drag-start');
  ipcMain.removeAllListeners('gaming-hud-drag-step');
  ipcMain.removeAllListeners('gaming-hud-drag-end');
  ipcMain.removeAllListeners('gaming-hud-heartbeat');

  ipcMain.handle('gaming-hud-toggle', () => setHudEnabled(!hudEnabled, getMainWindow));
  ipcMain.handle('gaming-hud-get-enabled', () => hudEnabled);
  ipcMain.handle('gaming-hud-get-config', () => getHudStatus());
  ipcMain.on('gaming-hud-set-config', (_event, patch) => {
    applyHudConfigUpdate(patch || {});
  });
  ipcMain.on('gaming-hud-context-menu', () => {
    if (!hudWindow || hudWindow.isDestroyed()) return;
    const menu = Menu.buildFromTemplate([
      {
        label: 'Layout: Pill (Minimalist)',
        type: 'radio',
        checked: hudConfig.layout === 'pill',
        click: () => applyHudConfigUpdate({ layout: 'pill' })
      },
      {
        label: 'Layout: Standard (Cover + BPM/Key)',
        type: 'radio',
        checked: hudConfig.layout === 'standard',
        click: () => applyHudConfigUpdate({ layout: 'standard' })
      },
      {
        label: 'Layout: Streamer Strip (OBS)',
        type: 'radio',
        checked: hudConfig.layout === 'strip',
        click: () => applyHudConfigUpdate({ layout: 'strip' })
      },
      { type: 'separator' },
      {
        label: 'Auto-Hide on Pause',
        type: 'checkbox',
        checked: Boolean(hudConfig.autoHideOnPause),
        click: (item) => applyHudConfigUpdate({ autoHideOnPause: Boolean(item.checked) })
      },
      {
        label: 'Reset HUD Position',
        click: () => {
          savedPosition = null;
          userMovedPosition = false;
          scheduleSavePosition();
          if (hudWindow && !hudWindow.isDestroyed()) positionHudWindow(hudWindow);
        }
      },
      { type: 'separator' },
      {
        label: 'Hide Gaming HUD (Ctrl+Shift+H)',
        click: () => setHudEnabled(false, getMainWindow).catch(() => {})
      }
    ]);
    menu.popup({ window: hudWindow });
  });
  ipcMain.on('gaming-hud-update', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return;
    pushPayload(payload);
  });

  ipcMain.on('gaming-hud-drag-start', () => {
    if (!hudWindow || hudWindow.isDestroyed()) return;
    const b = hudWindow.getBounds();
    const cursor = screen.getCursorScreenPoint();
    dragState = {
      startWinX: b.x,
      startWinY: b.y,
      startCursorX: cursor.x,
      startCursorY: cursor.y
    };
  });

  ipcMain.on('gaming-hud-drag-step', () => {
    if (!hudWindow || hudWindow.isDestroyed()) return;
    if (!dragState) {
      const b = hudWindow.getBounds();
      const cursor = screen.getCursorScreenPoint();
      dragState = {
        startWinX: b.x,
        startWinY: b.y,
        startCursorX: cursor.x,
        startCursorY: cursor.y
      };
    }
    const cursor = screen.getCursorScreenPoint();
    const dims = getActiveDims();
    const nx = Math.round(dragState.startWinX + (cursor.x - dragState.startCursorX));
    const ny = Math.round(dragState.startWinY + (cursor.y - dragState.startCursorY));
    userMovedPosition = true;
    savedPosition = { x: nx, y: ny };
    hudWindow.setBounds({ x: nx, y: ny, width: dims.width, height: dims.height });
  });

  ipcMain.on('gaming-hud-drag-end', () => {
    stopHudDrag(true);
  });

  ipcMain.on('gaming-hud-move', (_event, dx, dy) => {
    if (!hudWindow || hudWindow.isDestroyed()) return;
    const b = hudWindow.getBounds();
    const dims = getActiveDims();
    const nx = Math.round(b.x + (Number(dx) || 0));
    const ny = Math.round(b.y + (Number(dy) || 0));
    userMovedPosition = true;
    savedPosition = { x: nx, y: ny };
    hudWindow.setBounds({ x: nx, y: ny, width: dims.width, height: dims.height });
    scheduleSavePosition();
  });

  ipcMain.on('gaming-hud-heartbeat', () => {
    lastHeartbeatAt = Date.now();
  });

  ipcMain.on('gaming-hud-action', (_event, action) => {
    const mainWin = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents && !mainWin.webContents.isDestroyed()) {
      mainWin.webContents.send('media-control', action);
    }
  });

  if (lifecycleRegistered) return;
  lifecycleRegistered = true;

  app.whenReady().then(() => {
    loadSavedPosition().catch(() => {});
    try {
      globalShortcut.register('CommandOrControl+Shift+H', () => {
        setHudEnabled(!hudEnabled, getMainWindow).catch(() => {});
      });
    } catch (_) {}

    screen.on('display-metrics-changed', () => {
      if (!dragState) positionHudWindow(hudWindow);
    });

    const onSystemResume = () => {
      lastHeartbeatAt = Date.now();
      if (hudEnabled && hudWindow && !hudWindow.isDestroyed()) {
        try {
          hudWindow.setAlwaysOnTop(true, 'screen-saver');
        } catch (_) {}
      }
    };
    try {
      powerMonitor.on('resume', onSystemResume);
      powerMonitor.on('unlock-screen', onSystemResume);
    } catch (_) {}
  });

  app.on('before-quit', () => {
    hudEnabled = false;
    stopHudDrag(false);
    stopHudTimers();
    if (savePosTimer) {
      flushSavedPosition();
    }
    if (hudWindow && !hudWindow.isDestroyed()) {
      try { hudWindow.destroy(); } catch (_) {}
      hudWindow = null;
    }
  });
}

module.exports = {
  register,
  getHudStatus,
  setHudEnabled,
  applyHudConfigUpdate
};
