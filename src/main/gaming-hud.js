'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, screen, globalShortcut } = require('electron');

let hudWindow = null;
let hudEnabled = false;
let lastPayload = null;
let savedPosition = null;
let userMovedPosition = false;
let positionLoadPromise = null;
let createHudPromise = null;

let savePosTimer = null;
let savePosChain = Promise.resolve();

function getHudStatePath() {
  return path.join(app.getPath('userData'), 'gaming-hud-state.json');
}

function loadSavedPosition() {
  if (savedPosition) return Promise.resolve(savedPosition);
  if (positionLoadPromise) return positionLoadPromise;
  positionLoadPromise = fs.promises.readFile(getHudStatePath(), 'utf8')
    .then((raw) => {
      const parsed = JSON.parse(raw);
      if (!userMovedPosition && parsed && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
        savedPosition = { x: Math.round(parsed.x), y: Math.round(parsed.y) };
      }
      return savedPosition;
    })
    .catch(() => savedPosition);
  return positionLoadPromise;
}

function flushSavedPosition() {
  if (!savedPosition) return Promise.resolve();
  if (savePosTimer) {
    clearTimeout(savePosTimer);
    savePosTimer = null;
  }
  const snapshot = JSON.stringify(savedPosition);
  savePosChain = savePosChain
    .then(() => fs.promises.writeFile(getHudStatePath(), snapshot, 'utf8'))
    .catch(() => {});
  return savePosChain;
}

function scheduleSavePosition() {
  if (!savedPosition) return;
  if (savePosTimer) clearTimeout(savePosTimer);
  savePosTimer = setTimeout(() => {
    savePosTimer = null;
    flushSavedPosition();
  }, 250);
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
      linear-gradient(155deg, rgba(255,255,255,0.12) 0%, rgba(155,123,255,0.08) 48%, rgba(8,7,20,0.84) 100%),
      rgba(12, 10, 26, 0.76);
    backdrop-filter: blur(26px) saturate(180%);
    -webkit-backdrop-filter: blur(26px) saturate(180%);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.24);
    color: #f4f3ff;
    opacity: 0.78;
    transition: opacity 0.3s ease, border-color 0.3s ease;
    overflow: hidden;
    cursor: grab;
  }
  .hud.dragging {
    cursor: grabbing;
  }
  .hud-shell.hovered .hud {
    opacity: 0.98;
    border-color: var(--accent, rgba(155,123,255,0.65));
  }
  .hud.flash {
    opacity: 0.98;
    border-color: var(--accent, #9b7bff);
  }
  .hud.paused {
    opacity: 0.52;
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
    color: rgba(226, 222, 248, 0.72);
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
    height: 32px;
    padding: 0 10px;
    border-radius: 999px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    background: rgba(12, 10, 26, 0.86);
    backdrop-filter: blur(22px) saturate(170%);
    -webkit-backdrop-filter: blur(22px) saturate(170%);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.18);
  }
  .hud-btn {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    border: none;
    background: transparent;
    color: rgba(244, 243, 255, 0.86);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.14s ease, color 0.14s ease, transform 0.12s ease;
  }
  .hud-btn:hover {
    background: rgba(255, 255, 255, 0.12);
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
      </div>
    </div>
  </div>
  <script>
    const { ipcRenderer } = require('electron');
    let flashTimer = null;
    let lastTrackKey = '';

    const shellEl = document.getElementById('hud-shell');
    const hudEl = document.getElementById('hud');
    let hoverLeaveTimer = null;

    const enterHover = () => {
      if (hoverLeaveTimer) { clearTimeout(hoverLeaveTimer); hoverLeaveTimer = null; }
      shellEl.classList.add('hovered');
    };
    const leaveHover = () => {
      if (hoverLeaveTimer) clearTimeout(hoverLeaveTimer);
      hoverLeaveTimer = setTimeout(() => {
        if (!dragging) shellEl.classList.remove('hovered');
      }, 240);
    };

    shellEl.addEventListener('pointerenter', enterHover);
    shellEl.addEventListener('pointerleave', leaveHover);
    window.addEventListener('blur', leaveHover);

    let dragging = false;
    let lastScreenX = 0;
    let lastScreenY = 0;

    hudEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      lastScreenX = e.screenX;
      lastScreenY = e.screenY;
      hudEl.classList.add('dragging');
      try { hudEl.setPointerCapture(e.pointerId); } catch (_) {}
    });

    hudEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.screenX - lastScreenX;
      const dy = e.screenY - lastScreenY;
      if (dx !== 0 || dy !== 0) {
        lastScreenX = e.screenX;
        lastScreenY = e.screenY;
        ipcRenderer.send('gaming-hud-move', dx, dy);
      }
    });

    const stopDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      hudEl.classList.remove('dragging');
      try { hudEl.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    hudEl.addEventListener('pointerup', stopDrag);
    hudEl.addEventListener('pointercancel', stopDrag);
    window.addEventListener('pointerup', stopDrag);

    let lastActionAt = 0;
    const bindAction = (id, action) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const now = Date.now();
        if (now - lastActionAt < 120) return;
        lastActionAt = now;
        ipcRenderer.send('gaming-hud-action', action);
      });
    };

    bindAction('btn-prev', 'prev');
    bindAction('btn-play', 'play-pause');
    bindAction('btn-next', 'next');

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

      if (d.cover) {
        if (cover.src !== d.cover) cover.src = d.cover;
        cover.classList.add('visible');
        dot.style.display = 'none';
      } else {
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
  </script>
</body>
</html>`;
}

async function writeHudHtmlFile() {
  const filePath = path.join(app.getPath('temp'), 'vengeance-gaming-hud.html');
  await fs.promises.writeFile(filePath, buildHudHtml(), 'utf8');
  return filePath;
}

function positionHudWindow(win) {
  if (!win || win.isDestroyed()) return;
  const w = 340;
  const h = 124;
  const pos = savedPosition;
  if (pos) {
    const display = screen.getDisplayNearestPoint(pos);
    const wa = display.workArea;
    const clampedX = Math.max(wa.x, Math.min(pos.x, wa.x + wa.width - w));
    const clampedY = Math.max(wa.y, Math.min(pos.y, wa.y + wa.height - h));
    win.setBounds({ x: clampedX, y: clampedY, width: w, height: h });
    return;
  }
  const { workArea } = screen.getPrimaryDisplay();
  win.setBounds({
    x: workArea.x + workArea.width - w - 16,
    y: workArea.y + 16,
    width: w,
    height: h
  });
}

function pushPayload(payload) {
  if (payload) lastPayload = payload;
  if (!hudWindow || hudWindow.isDestroyed() || !lastPayload) return;
  try {
    hudWindow.webContents.executeJavaScript(
      `window.__vHudUpdate && window.__vHudUpdate(${JSON.stringify(lastPayload)});`,
      true
    ).catch(() => {});
  } catch (_) {}
}

async function createHudWindow() {
  if (hudWindow && !hudWindow.isDestroyed()) return hudWindow;
  if (createHudPromise) return createHudPromise;

  createHudPromise = (async () => {
    await loadSavedPosition();
    const htmlFile = await writeHudHtmlFile();
    if (hudWindow && !hudWindow.isDestroyed()) return hudWindow;

    const win = new BrowserWindow({
      width: 340,
      height: 124,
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

    const keepTopTimer = setInterval(() => {
      if (!hudWindow || hudWindow.isDestroyed()) {
        clearInterval(keepTopTimer);
        return;
      }
      if (hudEnabled && hudWindow.isVisible()) {
        hudWindow.setAlwaysOnTop(true, 'screen-saver', 1);
      }
    }, 2000);

    win.loadFile(htmlFile);
    win.webContents.once('did-finish-load', () => {
      if (!hudWindow || hudWindow.isDestroyed()) return;
      if (lastPayload) pushPayload(lastPayload);
      if (hudEnabled) hudWindow.showInactive();
    });

    win.on('closed', () => {
      clearInterval(keepTopTimer);
      if (hudWindow === win) hudWindow = null;
    });

    return win;
  })();

  try {
    return await createHudPromise;
  } finally {
    createHudPromise = null;
  }
}

async function setHudEnabled(enabled, getMainWindow) {
  hudEnabled = Boolean(enabled);
  if (hudEnabled) {
    const win = await createHudWindow();
    if (hudEnabled && win && !win.isDestroyed()) {
      positionHudWindow(win);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.showInactive();
      if (lastPayload) pushPayload(lastPayload);
    }
  } else if (hudWindow && !hudWindow.isDestroyed()) {
    hudWindow.hide();
  }

  try {
    const mainWin = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents && !mainWin.webContents.isDestroyed()) {
      mainWin.webContents.send('gaming-hud-state', hudEnabled);
    }
  } catch (_) {}

  return hudEnabled;
}

function register(getMainWindow) {
  ipcMain.removeHandler('gaming-hud-toggle');
  ipcMain.removeHandler('gaming-hud-get-enabled');
  ipcMain.removeAllListeners('gaming-hud-action');
  ipcMain.removeAllListeners('gaming-hud-move');

  ipcMain.handle('gaming-hud-toggle', () => setHudEnabled(!hudEnabled, getMainWindow));
  ipcMain.handle('gaming-hud-get-enabled', () => hudEnabled);
  ipcMain.on('gaming-hud-update', (event, payload) => {
    if (!payload || typeof payload !== 'object') return;
    pushPayload(payload);
  });
  ipcMain.on('gaming-hud-move', (event, dx, dy) => {
    if (!hudWindow || hudWindow.isDestroyed()) return;
    const b = hudWindow.getBounds();
    const nx = Math.round(b.x + (Number(dx) || 0));
    const ny = Math.round(b.y + (Number(dy) || 0));
    userMovedPosition = true;
    savedPosition = { x: nx, y: ny };
    hudWindow.setPosition(nx, ny);
    scheduleSavePosition();
  });
  ipcMain.on('gaming-hud-action', (event, action) => {
    const mainWin = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents && !mainWin.webContents.isDestroyed()) {
      mainWin.webContents.send('media-control', action);
    }
  });

  app.whenReady().then(() => {
    loadSavedPosition().catch(() => {});
    try {
      globalShortcut.register('CommandOrControl+Shift+H', () => {
        setHudEnabled(!hudEnabled, getMainWindow).catch(() => {});
      });
    } catch (_) {}

    screen.on('display-metrics-changed', () => positionHudWindow(hudWindow));
  });

  app.on('before-quit', () => {
    hudEnabled = false;
    if (savePosTimer) {
      flushSavedPosition();
    }
    if (hudWindow && !hudWindow.isDestroyed()) {
      try { hudWindow.destroy(); } catch (_) {}
      hudWindow = null;
    }
  });
}

module.exports = { register };