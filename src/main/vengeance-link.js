'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const { app, ipcMain } = require('electron');
const { encodeQrMatrix } = require('./vengeance-qr');

const DEFAULT_LINK_PORT = 38474;
const DISCOVERY_PORT = 38475;
const DISCOVERY_MAGIC = 'VENGEANCE_LINK_DISCOVER';
const MAX_BODY_BYTES = 64 * 1024;
const PIN_MAX_ATTEMPTS = 5;
const PIN_WINDOW_MS = 120 * 1000;
const PIN_LOCKOUT_MS = 60 * 1000;

let httpServer = null;
let udpSocket = null;
let activePort = DEFAULT_LINK_PORT;
let getMainWindowRef = null;
let getGamingHudRef = null;
const sseClients = new Set();
const pairAttemptMap = new Map();
let sseKeepaliveTimer = null;

let linkState = {
  enabled: false,
  token: '',
  pin: ''
};

let latestPlayerState = {
  track: null,
  isPlaying: false,
  position: 0,
  volume: 80,
  isMuted: false,
  updatedAt: 0
};

function generateShortToken() {
  return crypto.randomBytes(6).toString('base64url'); // 8 chars URL-safe
}

function generatePin() {
  return String(crypto.randomInt(100000, 999999));
}

function getConfigPath() {
  return path.join(app.getPath('userData'), 'vengeance-link.json');
}

function loadConfigSync() {
  try {
    const parsed = JSON.parse(fs.readFileSync(getConfigPath(), 'utf8'));
    if (parsed && typeof parsed === 'object') {
      linkState.enabled = Boolean(parsed.enabled);
      if (typeof parsed.token === 'string' && parsed.token.length >= 6) {
        linkState.token = parsed.token;
      }
      if (typeof parsed.pin === 'string' && /^\d{6}$/.test(parsed.pin)) {
        linkState.pin = parsed.pin;
      }
    }
  } catch (_) {}
  if (!linkState.token) linkState.token = generateShortToken();
  if (!linkState.pin) linkState.pin = generatePin();
}

let saveChain = Promise.resolve();
function saveConfigAsync() {
  const payload = JSON.stringify({
    enabled: Boolean(linkState.enabled),
    token: linkState.token,
    pin: linkState.pin
  }, null, 2);
  saveChain = saveChain
    .then(() => fs.promises.writeFile(getConfigPath(), payload, 'utf8'))
    .catch(() => {});
  return saveChain;
}

function isVirtualInterfaceName(name) {
  const low = String(name || '').toLowerCase();
  return /vethernet|hyper-v|wsl|virtualbox|vmware|docker|loopback|tailscale|zerotier|hamachi|bluetooth/.test(low);
}

function getLanIPv4Addresses() {
  const ifaces = os.networkInterfaces();
  const preferred = [];
  const secondary = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!Array.isArray(addrs)) continue;
    for (const info of addrs) {
      if (!info || info.internal || info.family !== 'IPv4') continue;
      if (info.address.startsWith('169.254.')) continue; // link-local fallback
      const isVirt = isVirtualInterfaceName(name);
      const isPrivate =
        info.address.startsWith('192.168.') ||
        info.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(info.address);
      if (!isVirt && isPrivate) preferred.push({ name, address: info.address });
      else secondary.push({ name, address: info.address });
    }
  }
  return [...preferred, ...secondary];
}

function getPrimaryLanHost() {
  const list = getLanIPv4Addresses();
  return list.length ? list[0].address : '127.0.0.1';
}

function buildPairUrl(host = getPrimaryLanHost(), port = activePort) {
  const name = encodeURIComponent(os.hostname() || 'Vengeance Desktop');
  return `vengeance-link://pair?host=${encodeURIComponent(host)}&port=${port}&token=${encodeURIComponent(linkState.token)}&name=${name}`;
}

function getStatusSnapshot() {
  const host = getPrimaryLanHost();
  const port = activePort;
  const pairUrl = buildPairUrl(host, port);
  const qr = encodeQrMatrix(pairUrl);
  return {
    enabled: Boolean(linkState.enabled),
    listening: Boolean(httpServer && httpServer.listening),
    host,
    allHosts: getLanIPv4Addresses().map(x => x.address),
    port,
    token: linkState.token,
    pin: linkState.pin,
    deviceName: os.hostname() || 'Vengeance Desktop',
    pairUrl,
    qr
  };
}

function notifyRendererStatus() {
  try {
    const win = typeof getMainWindowRef === 'function' ? getMainWindowRef() : null;
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send('vengeance-link-status', getStatusSnapshot());
    }
  } catch (_) {}
}

function requestRendererStatePush() {
  try {
    const win = typeof getMainWindowRef === 'function' ? getMainWindowRef() : null;
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send('vengeance-link-request-state');
    }
  } catch (_) {}
}

function buildStatePayload() {
  const hud = typeof getGamingHudRef === 'function' ? getGamingHudRef().getHudStatus() : { enabled: false };
  const basePos = Number(latestPlayerState.position) || 0;
  const elapsedSec =
    latestPlayerState.isPlaying && latestPlayerState.updatedAt > 0
      ? Math.max(0, (Date.now() - latestPlayerState.updatedAt) / 1000)
      : 0;
  const durationSec = Number(latestPlayerState.track?.duration) || 0;
  const livePos = durationSec > 0 ? Math.min(durationSec, basePos + elapsedSec) : basePos + elapsedSec;
  return {
    ok: true,
    deviceName: os.hostname() || 'Vengeance Desktop',
    track: latestPlayerState.track,
    isPlaying: Boolean(latestPlayerState.isPlaying),
    position: Number(livePos.toFixed(2)),
    volume: Number(latestPlayerState.volume) || 0,
    isMuted: Boolean(latestPlayerState.isMuted),
    hud,
    updatedAt: latestPlayerState.updatedAt || Date.now()
  };
}

function broadcastHandoffEvent() {
  if (!sseClients.size) return;
  const frame = `event: handoff\ndata: ${JSON.stringify(buildStatePayload())}\n\n`;
  for (const client of sseClients) {
    try {
      if (!client.writableEnded && !client.destroyed) {
        client.write(frame);
      } else {
        sseClients.delete(client);
      }
    } catch (_) {
      sseClients.delete(client);
    }
  }
}

function getClientKey(req) {
  return String(req?.socket?.remoteAddress || 'unknown').trim() || 'unknown';
}

function checkPairLockout(clientKey, now = Date.now()) {
  const rec = pairAttemptMap.get(clientKey);
  if (!rec) return 0;
  if (rec.lockedUntil > now) {
    return Math.max(1, Math.ceil((rec.lockedUntil - now) / 1000));
  }
  if (now - rec.firstFailAt > PIN_WINDOW_MS) {
    pairAttemptMap.delete(clientKey);
  }
  return 0;
}

function recordPairFailure(clientKey, now = Date.now()) {
  if (pairAttemptMap.size > 256) {
    for (const [k, v] of pairAttemptMap) {
      if (v.lockedUntil <= now && now - v.firstFailAt > PIN_WINDOW_MS) {
        pairAttemptMap.delete(k);
      }
    }
  }
  let rec = pairAttemptMap.get(clientKey);
  if (!rec || now - rec.firstFailAt > PIN_WINDOW_MS) {
    rec = { failures: 0, firstFailAt: now, lockedUntil: 0 };
  }
  rec.failures += 1;
  if (rec.failures >= PIN_MAX_ATTEMPTS) {
    rec.lockedUntil = now + PIN_LOCKOUT_MS;
    pairAttemptMap.set(clientKey, rec);
    return { locked: true, retryAfterSec: Math.ceil(PIN_LOCKOUT_MS / 1000), remainingAttempts: 0 };
  }
  pairAttemptMap.set(clientKey, rec);
  return { locked: false, retryAfterSec: 0, remainingAttempts: Math.max(0, PIN_MAX_ATTEMPTS - rec.failures) };
}

function clearPairFailures(clientKey) {
  pairAttemptMap.delete(clientKey);
}

function safeTimingEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isAuthorized(req) {
  const headerToken = req.headers['x-vengeance-link-token'];
  const auth = String(req.headers['authorization'] || '');
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const candidate = headerToken || bearer;
  return safeTimingEqual(candidate, linkState.token);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) { resolve({}); return; }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) || {});
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function writeJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

function handleHttpRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Vengeance-Link-Token',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    });
    res.end();
    return;
  }

  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
  } catch (_) {}

  if (req.method === 'GET' && pathname === '/api/link/ping') {
    const hud = typeof getGamingHudRef === 'function' ? getGamingHudRef().getHudStatus() : { enabled: false };
    writeJson(res, 200, {
      ok: true,
      app: 'Vengeance Desktop',
      version: app.getVersion(),
      deviceName: os.hostname() || 'Vengeance Desktop',
      port: activePort,
      hudEnabled: Boolean(hud.enabled)
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/link/pair') {
    const clientKey = getClientKey(req);
    const lockoutSec = checkPairLockout(clientKey);
    if (lockoutSec > 0) {
      res.writeHead(429, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': String(lockoutSec),
        'Access-Control-Allow-Origin': '*'
      });
      res.end(JSON.stringify({
        ok: false,
        error: `Too many invalid PIN attempts — try again in ${lockoutSec}s`,
        retryAfterSec: lockoutSec
      }));
      return;
    }
    readJsonBody(req)
      .then((body) => {
        const candidatePin = String(body.pin || '').trim();
        const candidateToken = String(body.token || '').trim();
        if (safeTimingEqual(candidatePin, linkState.pin) || safeTimingEqual(candidateToken, linkState.token)) {
          clearPairFailures(clientKey);
          writeJson(res, 200, {
            ok: true,
            token: linkState.token,
            host: getPrimaryLanHost(),
            port: activePort,
            deviceName: os.hostname() || 'Vengeance Desktop'
          });
        } else {
          const outcome = recordPairFailure(clientKey);
          if (outcome.locked) {
            res.writeHead(429, {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
              'Retry-After': String(outcome.retryAfterSec),
              'Access-Control-Allow-Origin': '*'
            });
            res.end(JSON.stringify({
              ok: false,
              error: `Too many invalid PIN attempts — locked for ${outcome.retryAfterSec}s`,
              retryAfterSec: outcome.retryAfterSec
            }));
          } else {
            writeJson(res, 403, {
              ok: false,
              error: 'Invalid pairing PIN or token',
              remainingAttempts: outcome.remainingAttempts
            });
          }
        }
      })
      .catch((err) => writeJson(res, 400, { ok: false, error: err.message || 'Bad request' }));
    return;
  }

  if (!isAuthorized(req)) {
    writeJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing Vengeance Link token' });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/link/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    res.on('close', () => sseClients.delete(res));
    res.on('error', () => sseClients.delete(res));
    res.write(`event: handoff\ndata: ${JSON.stringify(buildStatePayload())}\n\n`);
    requestRendererStatePush();
    return;
  }

  if (req.method === 'GET' && pathname === '/api/link/state') {
    requestRendererStatePush();
    writeJson(res, 200, buildStatePayload());
    return;
  }

  if (req.method === 'POST' && pathname === '/api/link/control') {
    readJsonBody(req)
      .then(async (body) => {
        const action = String(body.action || '').trim();
        const win = typeof getMainWindowRef === 'function' ? getMainWindowRef() : null;
        if (action === 'pause' || action === 'play') {
          latestPlayerState.isPlaying = action === 'play';
          latestPlayerState.updatedAt = Date.now();
          if (win && !win.isDestroyed()) {
            win.webContents.send('vengeance-link-control', { action });
          }
          broadcastHandoffEvent();
          writeJson(res, 200, { ok: true, action, isPlaying: latestPlayerState.isPlaying });
          return;
        }
        if (action === 'play-pause' || action === 'next' || action === 'prev' || action === 'seek-forward' || action === 'seek-back') {
          if (action === 'play-pause') {
            latestPlayerState.isPlaying = !latestPlayerState.isPlaying;
            latestPlayerState.updatedAt = Date.now();
          }
          if (win && !win.isDestroyed()) win.webContents.send('media-control', action);
          broadcastHandoffEvent();
          writeJson(res, 200, { ok: true, action });
          return;
        }
        if (action === 'volume') {
          const val = Math.max(0, Math.min(100, Number(body.value) || 0));
          latestPlayerState.volume = val;
          if (win && !win.isDestroyed()) win.webContents.send('vengeance-link-control', { action: 'volume', value: val });
          broadcastHandoffEvent();
          writeJson(res, 200, { ok: true, action, value: val });
          return;
        }
        if (action === 'seek') {
          const pos = Math.max(0, Number(body.value) || 0);
          latestPlayerState.position = pos;
          latestPlayerState.updatedAt = Date.now();
          if (win && !win.isDestroyed()) win.webContents.send('vengeance-link-control', { action: 'seek', value: pos });
          broadcastHandoffEvent();
          writeJson(res, 200, { ok: true, action, value: pos });
          return;
        }
        if (action === 'hud-toggle') {
          const hudMod = typeof getGamingHudRef === 'function' ? getGamingHudRef() : null;
          if (!hudMod) { writeJson(res, 500, { ok: false, error: 'Gaming HUD unavailable' }); return; }
          const cur = hudMod.getHudStatus().enabled;
          const next = await hudMod.setHudEnabled(!cur, getMainWindowRef);
          broadcastHandoffEvent();
          writeJson(res, 200, { ok: true, hud: hudMod.getHudStatus(), enabled: next });
          return;
        }
        if (action === 'hud-config' && body.config && typeof body.config === 'object') {
          const hudMod = typeof getGamingHudRef === 'function' ? getGamingHudRef() : null;
          if (!hudMod) { writeJson(res, 500, { ok: false, error: 'Gaming HUD unavailable' }); return; }
          const nextCfg = hudMod.applyHudConfigUpdate(body.config);
          broadcastHandoffEvent();
          writeJson(res, 200, { ok: true, hud: nextCfg });
          return;
        }
        writeJson(res, 400, { ok: false, error: 'Unsupported control action' });
      })
      .catch((err) => writeJson(res, 400, { ok: false, error: err.message || 'Bad request' }));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/link/handoff') {
    readJsonBody(req)
      .then((body) => {
        const videoId = String(body.videoId || '').trim().slice(0, 64);
        const title = String(body.title || '').trim().slice(0, 200);
        const artist = String(body.artist || '').trim().slice(0, 200);
        const album = String(body.album || '').trim().slice(0, 200);
        const thumbnail = String(body.thumbnail || '').trim().slice(0, 1024);
        const positionMs = Math.max(0, Number(body.positionMs) || 0);
        const duration = Math.max(0, Number(body.duration) || 0);
        if (!videoId && !title) {
          writeJson(res, 400, { ok: false, error: 'Track videoId or title required' });
          return;
        }
        const win = typeof getMainWindowRef === 'function' ? getMainWindowRef() : null;
        if (!win || win.isDestroyed()) {
          writeJson(res, 503, { ok: false, error: 'Desktop player window unavailable' });
          return;
        }
        win.webContents.send('vengeance-link-handoff', {
          videoId,
          title,
          artist,
          album,
          thumbnail,
          duration,
          positionMs
        });
        writeJson(res, 200, { ok: true, received: { videoId, title, positionMs } });
      })
      .catch((err) => writeJson(res, 400, { ok: false, error: err.message || 'Bad request' }));
    return;
  }

  writeJson(res, 404, { ok: false, error: 'Not found' });
}

function startLanServers() {
  if (httpServer) return Promise.resolve(getStatusSnapshot());
  if (!sseKeepaliveTimer) {
    sseKeepaliveTimer = setInterval(() => {
      for (const client of sseClients) {
        try {
          if (!client.writableEnded && !client.destroyed) {
            client.write(': keepalive\n\n');
          } else {
            sseClients.delete(client);
          }
        } catch (_) {
          sseClients.delete(client);
        }
      }
    }, 15000);
    if (typeof sseKeepaliveTimer.unref === 'function') sseKeepaliveTimer.unref();
  }
  return new Promise((resolve) => {
    const server = http.createServer(handleHttpRequest);
    const tryListen = (port) => {
      server.once('error', (err) => {
        if (err && err.code === 'EADDRINUSE' && port !== 0) {
          tryListen(0);
        } else {
          httpServer = null;
          resolve(getStatusSnapshot());
        }
      });
      server.listen(port, '0.0.0.0', () => {
        httpServer = server;
        activePort = server.address().port || DEFAULT_LINK_PORT;
        startUdpDiscovery();
        notifyRendererStatus();
        resolve(getStatusSnapshot());
      });
    };
    tryListen(DEFAULT_LINK_PORT);
  });
}

function startUdpDiscovery() {
  if (udpSocket) return;
  try {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => {});
    sock.on('message', (msg, rinfo) => {
      if (!linkState.enabled || !httpServer || !httpServer.listening) return;
      const text = msg.toString('utf8').trim();
      if (!text.startsWith(DISCOVERY_MAGIC)) return;
      const reply = JSON.stringify({
        service: 'vengeance-link',
        version: 1,
        deviceName: os.hostname() || 'Vengeance Desktop',
        host: getPrimaryLanHost(),
        allHosts: getLanIPv4Addresses().map(x => x.address),
        port: activePort
      });
      const buf = Buffer.from(reply, 'utf8');
      sock.send(buf, 0, buf.length, rinfo.port, rinfo.address, () => {});
    });
    sock.bind(DISCOVERY_PORT, '0.0.0.0');
    udpSocket = sock;
  } catch (_) {}
}

function stopLanServers() {
  if (sseKeepaliveTimer) {
    clearInterval(sseKeepaliveTimer);
    sseKeepaliveTimer = null;
  }
  for (const client of sseClients) {
    try { client.end(); } catch (_) {}
  }
  sseClients.clear();
  pairAttemptMap.clear();
  if (udpSocket) {
    try { udpSocket.close(); } catch (_) {}
    udpSocket = null;
  }
  if (!httpServer) return Promise.resolve();
  return new Promise((resolve) => {
    const srv = httpServer;
    httpServer = null;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      notifyRendererStatus();
      resolve();
    };
    const safety = setTimeout(finish, 400);
    if (typeof safety.unref === 'function') safety.unref();
    try {
      srv.close(() => {
        clearTimeout(safety);
        finish();
      });
      if (typeof srv.closeIdleConnections === 'function') srv.closeIdleConnections();
      if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
    } catch (_) {
      clearTimeout(safety);
      finish();
    }
  });
}

async function setEnabled(enabled) {
  linkState.enabled = Boolean(enabled);
  await saveConfigAsync();
  if (linkState.enabled) {
    await startLanServers();
  } else {
    await stopLanServers();
  }
  notifyRendererStatus();
  return getStatusSnapshot();
}

async function regenerateCredentials() {
  linkState.token = generateShortToken();
  linkState.pin = generatePin();
  pairAttemptMap.clear();
  await saveConfigAsync();
  notifyRendererStatus();
  return getStatusSnapshot();
}

function register(getMainWindow, getGamingHud) {
  getMainWindowRef = getMainWindow;
  getGamingHudRef = getGamingHud;
  loadConfigSync();

  ipcMain.removeHandler('vengeance-link-get-status');
  ipcMain.removeHandler('vengeance-link-set-enabled');
  ipcMain.removeHandler('vengeance-link-regenerate');
  ipcMain.removeAllListeners('vengeance-link-push-state');

  ipcMain.handle('vengeance-link-get-status', () => getStatusSnapshot());
  ipcMain.handle('vengeance-link-set-enabled', (_e, enabled) => setEnabled(enabled));
  ipcMain.handle('vengeance-link-regenerate', () => regenerateCredentials());
  ipcMain.on('vengeance-link-push-state', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return;
    const prev = latestPlayerState;
    const nextTrack = payload.track || null;
    const nextIsPlaying = Boolean(payload.isPlaying);
    const nextPos = Number(payload.position) || 0;
    const nextVol = Number(payload.volume) || 0;
    const nextMuted = Boolean(payload.isMuted);
    const prevTrackKey = prev.track ? `${prev.track.id || ''}::${prev.track.title || ''}` : '';
    const nextTrackKey = nextTrack ? `${nextTrack.id || ''}::${nextTrack.title || ''}` : '';
    const significantChange =
      Boolean(payload.forceEvent) ||
      prevTrackKey !== nextTrackKey ||
      prev.isPlaying !== nextIsPlaying ||
      prev.volume !== nextVol ||
      prev.isMuted !== nextMuted ||
      Math.abs(nextPos - (Number(prev.position) || 0)) >= 1.8;

    latestPlayerState = {
      track: nextTrack,
      isPlaying: nextIsPlaying,
      position: nextPos,
      volume: nextVol,
      isMuted: nextMuted,
      updatedAt: Date.now()
    };
    if (significantChange) {
      broadcastHandoffEvent();
    }
  });

  if (linkState.enabled) {
    app.whenReady().then(() => startLanServers()).catch(() => {});
  }

  app.on('before-quit', () => {
    stopLanServers().catch(() => {});
  });
}

module.exports = {
  register,
  getStatusSnapshot,
  setEnabled,
  regenerateCredentials,
  startLanServers,
  stopLanServers
};
