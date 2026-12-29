'use strict';

const fs = require('fs');
const path = require('path');
const RPC = require('discord-rpc');

const DEFAULT_CLIENT_ID = '1573181641017397278';
const DEFAULT_WEBSITE_URL = 'https://vengeanceutilities.de';
const DEFAULT_LARGE_IMAGE_KEY = 'vengeance';

function resolveRuntimeAppVersion() {
  try {
    const { app } = require('electron');
    if (app && typeof app.getVersion === 'function') {
      const ver = String(app.getVersion() || '').trim();
      if (ver) return ver;
    }
  } catch (_) {}
  try {
    const pkg = require(path.join(__dirname, '..', '..', 'package.json'));
    if (pkg && pkg.version) return String(pkg.version).trim();
  } catch (_) {}
  return '1.3.0';
}

const RUNTIME_APP_VERSION = resolveRuntimeAppVersion();

/**
 * Source-specific Discord Rich Presence icon/label/button presets.
 * Swap any `smallImageKey` to a Discord Developer Portal asset name or direct `https://` URL.
 */
const SOURCE_RPC_PRESETS = Object.freeze({
  ytmusic: {
    id: 'ytmusic',
    name: 'YouTube Music',
    smallImageKey: 'ytmusic',
    smallImageText: 'Streamed via YouTube Music',
    buttonLabel: 'Auf YouTube Music öffnen',
    homepageUrl: 'https://music.youtube.com'
  },
  spotify: {
    id: 'spotify',
    name: 'Spotify',
    smallImageKey: 'spotify',
    smallImageText: 'Streamed via Spotify',
    buttonLabel: 'Auf Spotify öffnen',
    homepageUrl: 'https://open.spotify.com'
  },
  soundcloud: {
    id: 'soundcloud',
    name: 'SoundCloud',
    smallImageKey: 'soundcloud',
    smallImageText: 'Streamed via SoundCloud',
    buttonLabel: 'Auf SoundCloud öffnen',
    homepageUrl: 'https://soundcloud.com'
  },
  vengeance: {
    id: 'vengeance',
    name: 'Vengeance Player',
    smallImageKey: 'vengeance',
    smallImageText: 'Played via Vengeance Player',
    buttonLabel: 'In Vengeance öffnen',
    homepageUrl: DEFAULT_WEBSITE_URL
  }
});

const RECONNECT_DELAY_MS = 5000;
const MANUAL_RECONNECT_DELAY_MS = 350;
const GATEWAY_READY_TIMEOUT_MS = 10000;
const GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';

let configPath = '';
try {
  const { app } = require('electron');
  if (app) configPath = path.join(app.getPath('userData'), 'discord-rpc-config.json');
} catch (_) {}

let config = {
  enabled: true,
  clientId: DEFAULT_CLIENT_ID,
  appName: 'Vengeance Desktop',
  appVersion: RUNTIME_APP_VERSION,
  activityType: 2,
  platform: 'desktop',
  userToken: '',
  showButtons: true,
  showWebsiteButton: true,
  websiteUrl: DEFAULT_WEBSITE_URL,
  streamUrl: 'https://twitch.tv/vengeance'
};

let rpcClient = null;
let gwSocket = null;
let gwHeartbeatTimer = null;
let gwReadyTimeout = null;
let gwSeq = null;
let isConnected = false;
let isConnecting = false;
let lastConnectedAt = 0;
let isEnabled = true;
let lastTrackInfo = null;
let lastSentKey = '';
let activityRevision = 0;
let reconnectTimer = null;
let isDestroying = false;
let gatewayFailureCount = 0;
let gatewayFallbackActive = false;
let gatewayWarning = '';
const SAVE_DEBOUNCE_MS = 150;
const externalAssetCache = new Map();
const preLoadOverrides = new Set();
let configLoaded = false;
let configWriteTimer = null;
let configWriteChain = Promise.resolve();

async function loadConfig() {
  if (!configPath) {
    configLoaded = true;
    return;
  }
  try {
    const raw = await fs.promises.readFile(configPath, 'utf8');
    const saved = JSON.parse(raw);
    if (saved && typeof saved === 'object') {
      for (const [k, v] of Object.entries(saved)) {
        if (k === 'clientId' || k === 'appVersion' || preLoadOverrides.has(k)) continue;
        config[k] = v;
      }
      config.clientId = DEFAULT_CLIENT_ID;
      config.appVersion = RUNTIME_APP_VERSION;
      if (!preLoadOverrides.has('enabled')) {
        isEnabled = config.enabled !== false;
      }
    }
  } catch (_) {}
  configLoaded = true;
}

function flushConfigWrite() {
  if (!configPath) return Promise.resolve();
  if (configWriteTimer) {
    clearTimeout(configWriteTimer);
    configWriteTimer = null;
  }
  const snapshot = JSON.stringify(config, null, 2);
  configWriteChain = configWriteChain
    .then(() => fs.promises.writeFile(configPath, snapshot, 'utf8'))
    .catch(() => {});
  return configWriteChain;
}

function saveConfig() {
  if (!configPath) return;
  if (configWriteTimer) clearTimeout(configWriteTimer);
  configWriteTimer = setTimeout(() => {
    configWriteTimer = null;
    flushConfigWrite();
  }, SAVE_DEBOUNCE_MS);
}

const configLoadPromise = loadConfig();
isEnabled = config.enabled !== false;

function upgradeCoverUrl(url) {
  if (!url || typeof url !== 'string') return '';
  let u = url.trim();
  if (u.includes('i.scdn.co/image/')) {
    u = u.replace(/ab67616d0000(?:4851|1e02)/g, 'ab67616d0000b273');
  }
  if (u.includes('googleusercontent.com') || u.includes('ggpht.com')) {
    if (/=w\d+-h\d+/i.test(u)) {
      u = u.replace(/=w\d+-h\d+[^&]*/i, '=w1000-h1000-l90-rj');
    } else if (/=s\d+/i.test(u)) {
      u = u.replace(/=s\d+[^&]*/i, '=s1000');
    }
  }
  if (u.includes('mzstatic.com') && /\d+x\d+bb\./i.test(u)) {
    u = u.replace(/\d+x\d+bb\./i, '1000x1000bb.');
  }
  return u;
}

async function resolveGatewayImage(url) {
  if (!url || !url.startsWith('https://')) return '';
  if (externalAssetCache.has(url)) return externalAssetCache.get(url);

  const token = String(config.userToken || '').trim();
  if (!token || typeof fetch !== 'function') return '';

  try {
    const res = await fetch(`https://discord.com/api/v10/applications/${DEFAULT_CLIENT_ID}/external-assets`, {
      method: 'POST',
      headers: {
        Authorization: token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ urls: [url] })
    });
    if (!res.ok) return '';
    const data = await res.json();
    const assetPath = Array.isArray(data) && data[0]?.external_asset_path;
    if (assetPath) {
      const mp = assetPath.startsWith('mp:') ? assetPath : `mp:${assetPath}`;
      externalAssetCache.set(url, mp);
      if (externalAssetCache.size > 100) {
        externalAssetCache.delete(externalAssetCache.keys().next().value);
      }
      return mp;
    }
  } catch (_) {}
  return '';
}

function getWebSocketCtor() {
  try { return require('ws'); } catch (_) {}
  if (typeof globalThis.WebSocket === 'function') return globalThis.WebSocket;
  return null;
}

function shouldUseGateway() {
  return !gatewayFallbackActive && Boolean(config.userToken && String(config.userToken).trim().length > 20);
}

function isValidHttpsUrl(url, maxLen = 512) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://') || trimmed.length > maxLen) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost';
  } catch (_) {
    return false;
  }
}

function resolveSourcePreset(trackInfo = {}) {
  const candidates = [
    trackInfo.source,
    trackInfo.importedFrom,
    trackInfo.platform
  ]
    .map(v => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  const trackUrl = String(trackInfo.url || '').trim().toLowerCase();
  const trackId = String(trackInfo.id || '').trim();
  const spotifyUrl = String(trackInfo.spotifyUrl || '').trim().toLowerCase();
  const spotifyId = String(trackInfo.spotifyId || '').trim();

  if (
    candidates.includes('spotify') ||
    trackId.startsWith('sp_') ||
    Boolean(spotifyId) ||
    spotifyUrl.includes('open.spotify.com') ||
    trackUrl.includes('open.spotify.com')
  ) {
    return SOURCE_RPC_PRESETS.spotify;
  }

  if (candidates.includes('soundcloud') || trackUrl.includes('soundcloud.com')) {
    return SOURCE_RPC_PRESETS.soundcloud;
  }

  if (
    candidates.includes('ytmusic') ||
    candidates.includes('youtube') ||
    candidates.includes('yt') ||
    trackUrl.includes('music.youtube.com') ||
    trackUrl.includes('youtube.com') ||
    trackUrl.includes('youtu.be')
  ) {
    return SOURCE_RPC_PRESETS.ytmusic;
  }

  return SOURCE_RPC_PRESETS.vengeance;
}

function resolveTrackUrl(trackInfo = {}, sourcePreset = SOURCE_RPC_PRESETS.vengeance) {
  if (sourcePreset.id === 'spotify') {
    if (isValidHttpsUrl(trackInfo.spotifyUrl, 512)) return String(trackInfo.spotifyUrl).trim();
    const spIdMatch = String(trackInfo.spotifyId || '').trim() ||
      (String(trackInfo.id || '').startsWith('sp_') ? String(trackInfo.id).slice(3) : '');
    if (/^[A-Za-z0-9]{22}$/.test(spIdMatch)) {
      return `https://open.spotify.com/track/${spIdMatch}`;
    }
  }

  if (isValidHttpsUrl(trackInfo.url, 512)) {
    return String(trackInfo.url).trim();
  }

  const rawId = String(trackInfo.id || '').trim();
  if (sourcePreset.id === 'ytmusic' && /^[A-Za-z0-9_-]{11}$/.test(rawId)) {
    return `https://music.youtube.com/watch?v=${rawId}`;
  }

  return '';
}

function buildActivityPayload(trackInfo, forGateway = false, resolvedGatewayImg = '', options = {}) {
  const {
    includeClickableUrls = true,
    resolvedGatewaySmallImg = ''
  } = options;
  const isPaused = Boolean(trackInfo.isPaused);
  const nowSec = Math.floor(Date.now() / 1000);
  const parsedStart = Number(trackInfo.startTimestamp);
  const startSec = Number.isFinite(parsedStart) && parsedStart > 0
    ? Math.floor(parsedStart)
    : nowSec;
  const parsedDur = Number(trackInfo.duration);
  const endSec = (Number.isFinite(parsedDur) && parsedDur > 0)
    ? startSec + Math.floor(parsedDur)
    : undefined;

  const sourcePreset = resolveSourcePreset(trackInfo);
  const trackUrl = resolveTrackUrl(trackInfo, sourcePreset);
  const siteUrl = String(config.websiteUrl || DEFAULT_WEBSITE_URL).trim();
  const safeSiteUrl = isValidHttpsUrl(siteUrl, 512) ? siteUrl : DEFAULT_WEBSITE_URL;

  const title = String(trackInfo.title || 'Unknown Track').trim().substring(0, 128).padEnd(2, ' ');
  const baseArtist = String(trackInfo.artist || 'Unknown Artist').trim();
  const artist = (isPaused ? `${baseArtist} (Paused)` : baseArtist).substring(0, 128).padEnd(2, ' ');
  const appLabel = String(config.appName || 'Vengeance Desktop').trim().substring(0, 128);
  const versionTag = String(config.appVersion || '1.3.0').trim();
  const playerBrand = `Vengeance Player ${versionTag}`.trim();
  const album = String(trackInfo.album || '').trim();
  const largeTextBase = album
    ? `${album} — ${playerBrand}`
    : (sourcePreset.id === 'vengeance' ? playerBrand : `${sourcePreset.name} — ${playerBrand}`);
  const largeText = largeTextBase.substring(0, 128);
  const coverUrl = upgradeCoverUrl(trackInfo.thumbnail || trackInfo.cover || '');
  let type = Number.isInteger(Number(config.activityType)) ? Number(config.activityType) : 2;

  if (!forGateway && ![0, 2, 3, 5].includes(type)) {
    type = 2;
  }

  const assets = {};
  if (forGateway) {
    assets.large_image = resolvedGatewayImg || DEFAULT_LARGE_IMAGE_KEY;
    assets.large_text = largeText;
  } else {
    assets.large_image = isValidHttpsUrl(coverUrl, 256) ? coverUrl : DEFAULT_LARGE_IMAGE_KEY;
    assets.large_text = largeText;
  }

  const smallKey = String(sourcePreset.smallImageKey || DEFAULT_LARGE_IMAGE_KEY).trim();
  const smallText = String(sourcePreset.smallImageText || '').trim().substring(0, 128);
  if (forGateway) {
    if (smallKey.startsWith('https://')) {
      if (resolvedGatewaySmallImg) assets.small_image = resolvedGatewaySmallImg;
    } else if (smallKey) {
      assets.small_image = smallKey;
    }
  } else if (smallKey && (!smallKey.startsWith('https://') || isValidHttpsUrl(smallKey, 256))) {
    assets.small_image = smallKey;
  }
  if (assets.small_image && smallText) {
    assets.small_text = smallText;
  }

  if (includeClickableUrls) {
    if (trackUrl && assets.large_image) {
      assets.large_url = trackUrl;
    }
    const smallUrl = isValidHttpsUrl(sourcePreset.homepageUrl, 512)
      ? sourcePreset.homepageUrl
      : safeSiteUrl;
    if (assets.small_image && smallUrl) {
      assets.small_url = smallUrl;
    }
  }

  const activity = {
    type,
    details: title,
    state: artist,
    assets,
    instance: false
  };

  if (includeClickableUrls && trackUrl) {
    activity.details_url = trackUrl;
  }

  if (!isPaused) {
    activity.timestamps = forGateway
      ? { start: startSec * 1000, ...(endSec ? { end: endSec * 1000 } : {}) }
      : { start: startSec, ...(endSec ? { end: endSec } : {}) };
  }

  if (forGateway && type === 1 && config.streamUrl) {
    activity.url = config.streamUrl;
  }

  if (forGateway) {
    activity.name = appLabel;
    activity.application_id = DEFAULT_CLIENT_ID;
    if (config.platform && config.platform !== 'desktop') {
      activity.platform = config.platform;
    }
  } else if (config.showButtons !== false) {
    const buttons = [];
    if (trackUrl) {
      buttons.push({ label: String(sourcePreset.buttonLabel || 'Open Track').substring(0, 32), url: trackUrl });
    }
    if (config.showWebsiteButton !== false && safeSiteUrl) {
      buttons.push({ label: 'Vengeance Player', url: safeSiteUrl });
    }
    if (buttons.length > 0) {
      activity.buttons = buttons.slice(0, 2);
    }
  }

  return activity;
}

function initGateway() {
  if (gwSocket || isConnecting || isConnected || isDestroying || !isEnabled) return;
  const WS = getWebSocketCtor();
  if (!WS) {
    initLocalIPC();
    return;
  }

  isConnecting = true;
  let socket;
  try {
    socket = new WS(GATEWAY_URL);
    gwSocket = socket;
  } catch (err) {
    console.warn('[Discord RPC] Gateway error:', err.message || err);
    isConnecting = false;
    gwSocket = null;
    gatewayFailureCount++;
    if (gatewayFailureCount >= 2) {
      gatewayFallbackActive = true;
      gatewayWarning = err?.message || 'Gateway error (using Local IPC)';
      initLocalIPC();
    } else {
      scheduleReconnect();
    }
    return;
  }

  const clearGwTimers = () => {
    if (gwHeartbeatTimer) { clearInterval(gwHeartbeatTimer); gwHeartbeatTimer = null; }
    if (gwReadyTimeout) { clearTimeout(gwReadyTimeout); gwReadyTimeout = null; }
  };

  gwReadyTimeout = setTimeout(() => {
    gwReadyTimeout = null;
    if (gwSocket !== socket || isConnected) return;
    console.warn('[Discord RPC] Gateway handshake timed out — falling back to local IPC');
    try { socket.close(4000, 'Ready timeout'); } catch (_) {}
  }, GATEWAY_READY_TIMEOUT_MS);

  const sendJson = (obj) => {
    try {
      if (gwSocket === socket && socket.readyState === 1) socket.send(JSON.stringify(obj));
    } catch (_) {}
  };

  socket.onmessage = (evt) => {
    if (gwSocket !== socket) return;
    try {
      const msg = JSON.parse(typeof evt.data === 'string' ? evt.data : evt.data.toString());
      if (msg.s !== null && msg.s !== undefined) gwSeq = msg.s;

      if (msg.op === 10 && msg.d?.heartbeat_interval) {
        if (gwHeartbeatTimer) clearInterval(gwHeartbeatTimer);
        gwHeartbeatTimer = setInterval(() => sendJson({ op: 1, d: gwSeq }), msg.d.heartbeat_interval);

        sendJson({
          op: 2,
          d: {
            token: String(config.userToken).trim(),
            capabilities: 0,
            properties: { os: 'Windows', browser: 'Discord Client', device: 'Vengeance Desktop' },
            presence: {
              status: 'online',
              since: 0,
              activities: [],
              afk: false
            }
          }
        });
      } else if (msg.op === 1) {
        sendJson({ op: 1, d: gwSeq });
      } else if (msg.op === 7 || msg.op === 9) {
        console.warn('[Discord RPC] Gateway session reset (op=' + msg.op + ')');
        try { socket.close(); } catch (_) {}
      } else if (msg.t === 'READY') {
        if (gwReadyTimeout) { clearTimeout(gwReadyTimeout); gwReadyTimeout = null; }
        isConnecting = false;
        isConnected = true;
        gatewayFailureCount = 0;
        gatewayFallbackActive = false;
        gatewayWarning = '';
        lastConnectedAt = Date.now();
        lastSentKey = '';
        console.log('[Discord RPC] Gateway connected as', msg.d?.user?.username || 'unknown', '| platform:', config.platform);
        if (lastTrackInfo && isEnabled) _setActivity(lastTrackInfo, true);
      }
    } catch (_) {}
  };

  socket.onclose = (evt) => {
    if (gwSocket !== socket) return;
    clearGwTimers();
    const wasConnected = isConnected;
    const closeCode = Number(evt && evt.code) || 0;
    const closeReason = String((evt && evt.reason) || '').trim();
    isConnecting = false;
    isConnected = false;
    gwSocket = null;
    if (isDestroying || !isEnabled) return;

    const isFatalAuth = [4004, 4010, 4011, 4013, 4014].includes(closeCode);
    if (isFatalAuth) {
      console.warn(`[Discord RPC] Gateway closed (${closeCode}${closeReason ? ': ' + closeReason : ''}) — clearing stale token and switching to local IPC`);
      config.userToken = '';
      gatewayFailureCount = 0;
      gatewayFallbackActive = false;
      gatewayWarning = 'Discord Gateway session expired — Local IPC active';
      saveConfig();
      initLocalIPC();
      return;
    }

    if (!wasConnected) {
      gatewayFailureCount++;
      if (gatewayFailureCount >= 2) {
        console.warn(`[Discord RPC] Gateway unavailable (${closeCode || 'closed'}) — falling back to local IPC`);
        gatewayFallbackActive = true;
        gatewayWarning = closeReason || 'Gateway unreachable — Local IPC active';
        initLocalIPC();
        return;
      }
    } else {
      gatewayFailureCount = 0;
    }

    scheduleReconnect();
  };

  socket.onerror = () => {
    if (gwSocket !== socket) return;
    try { socket.close(); } catch (_) {}
  };
}

function initLocalIPC() {
  if (rpcClient || isConnecting || isConnected || isDestroying || !isEnabled) return;
  isConnecting = true;

  const client = new RPC.Client({ transport: 'ipc' });
  rpcClient = client;

  client.on('ready', () => {
    if (rpcClient !== client) return;
    isConnecting = false;
    isConnected = true;
    lastConnectedAt = Date.now();
    lastSentKey = '';
    console.log('[Discord RPC] Local IPC connected as', client.user?.username || 'unknown');
    if (lastTrackInfo && isEnabled) _setActivity(lastTrackInfo, true);
  });

  client.on('disconnected', () => {
    if (rpcClient !== client) return;
    isConnecting = false;
    isConnected = false;
    rpcClient = null;
    if (!isDestroying && isEnabled) scheduleReconnect();
  });

  client.login({ clientId: DEFAULT_CLIENT_ID }).catch(err => {
    if (rpcClient !== client) return;
    console.warn('[Discord RPC] IPC login failed:', err.message || err);
    isConnecting = false;
    isConnected = false;
    rpcClient = null;
    if (!isDestroying && isEnabled) scheduleReconnect();
  });
}

async function initRPC() {
  await configLoadPromise;
  if (!isEnabled || isDestroying || isConnecting || isConnected) return;
  if (shouldUseGateway()) initGateway();
  else initLocalIPC();
}

function scheduleReconnect(delayMs = RECONNECT_DELAY_MS) {
  if (reconnectTimer || isDestroying || !isEnabled || isConnected || isConnecting) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (isEnabled && !isDestroying && !isConnected && !isConnecting) initRPC();
  }, delayMs);
}

async function _setActivity(trackInfo, force = false, revision = activityRevision) {
  if (!isConnected || !trackInfo || revision !== activityRevision || trackInfo !== lastTrackInfo) return;

  const sourcePreset = resolveSourcePreset(trackInfo);
  const trackUrl = resolveTrackUrl(trackInfo, sourcePreset);
  const coverUrl = upgradeCoverUrl(trackInfo.thumbnail || trackInfo.cover || '');
  const dedupeKey = [
    trackInfo.title,
    trackInfo.artist,
    trackInfo.album || '',
    sourcePreset.id,
    trackUrl,
    trackInfo.isPaused ? 0 : Math.floor(trackInfo.startTimestamp || 0),
    Math.floor(trackInfo.duration || 0),
    Boolean(trackInfo.isPaused),
    coverUrl,
    config.activityType,
    config.platform,
    config.appName,
    config.appVersion,
    config.showButtons,
    config.showWebsiteButton,
    trackInfo.artistInStatus !== false
  ].join('|');

  if (!force && dedupeKey === lastSentKey) return;

  if (shouldUseGateway() && gwSocket && gwSocket.readyState === 1) {
    const socket = gwSocket;
    const smallUrlCandidate = String(sourcePreset.smallImageKey || '');
    const [resolvedImg, resolvedSmallImg] = await Promise.all([
      isValidHttpsUrl(coverUrl, 512) ? resolveGatewayImage(coverUrl) : Promise.resolve(''),
      isValidHttpsUrl(smallUrlCandidate, 512) ? resolveGatewayImage(smallUrlCandidate) : Promise.resolve('')
    ]);
    if (!isConnected || socket !== gwSocket || socket.readyState !== 1 || revision !== activityRevision || lastTrackInfo !== trackInfo) return;

    const activity = buildActivityPayload(trackInfo, true, resolvedImg, {
      includeClickableUrls: true,
      resolvedGatewaySmallImg: resolvedSmallImg
    });
    try {
      socket.send(JSON.stringify({
        op: 3,
        d: { since: 0, activities: [activity], status: 'online', afk: false }
      }));
      if (revision === activityRevision && lastTrackInfo === trackInfo) lastSentKey = dedupeKey;
    } catch (_) {}
    return;
  }

  const client = rpcClient;
  if (!client) return;
  const enhancedBase = buildActivityPayload(trackInfo, false, '', { includeClickableUrls: true });
  const compatBase = buildActivityPayload(trackInfo, false, '', { includeClickableUrls: false });
  const showArtistStatus = trackInfo.artistInStatus !== false && enhancedBase.type === 2;

  const candidates = [];
  if (showArtistStatus) {
    candidates.push({ ...enhancedBase, status_display_type: 1 });
    candidates.push(enhancedBase);
    candidates.push({ ...compatBase, status_display_type: 1 });
  } else {
    candidates.push(enhancedBase);
  }
  candidates.push(compatBase);

  const isCurrent = () => client === rpcClient && isConnected && revision === activityRevision && lastTrackInfo === trackInfo;
  let lastErr = null;
  for (const activityCandidate of candidates) {
    if (!isCurrent()) return;
    try {
      await client.request('SET_ACTIVITY', { pid: process.pid, activity: activityCandidate });
      if (isCurrent()) lastSentKey = dedupeKey;
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) {
    console.warn('[Discord RPC] SET_ACTIVITY error:', lastErr?.message || lastErr);
  }
}

function updatePresence(trackInfo) {
  if (!trackInfo) return;
  lastTrackInfo = trackInfo;
  const revision = ++activityRevision;
  if (!isEnabled) return;

  if (isConnected) _setActivity(trackInfo, false, revision);
  else if (!rpcClient && !gwSocket && !isConnecting && !reconnectTimer) initRPC();
}

function clearPresence() {
  ++activityRevision;
  lastTrackInfo = null;
  lastSentKey = '';
  if (shouldUseGateway() && gwSocket && gwSocket.readyState === 1) {
    try {
      gwSocket.send(JSON.stringify({
        op: 3,
        d: { since: 0, activities: [], status: 'online', afk: false }
      }));
    } catch (_) {}
    return;
  }
  if (rpcClient && isConnected) {
    rpcClient.clearActivity().catch(() => {});
  }
}

function setEnabled(enabled) {
  const next = !!enabled;
  if (next === isEnabled) {
    if (next && !isConnected && !isConnecting && !reconnectTimer) initRPC();
    else if (next && isConnected && lastTrackInfo) _setActivity(lastTrackInfo, true);
    return;
  }

  isEnabled = next;
  config.enabled = isEnabled;
  if (!configLoaded) preLoadOverrides.add('enabled');
  saveConfig();

  if (isEnabled) {
    if (!rpcClient && !gwSocket && !isConnecting) initRPC();
    else if (lastTrackInfo && isConnected) _setActivity(lastTrackInfo, true);
  } else {
    clearPresence();
    destroyRPC();
  }
}

async function ensureLoaded() {
  await configLoadPromise;
  return config;
}

function getConfig() {
  return {
    ...config,
    mode: shouldUseGateway() ? 'gateway' : 'ipc',
    connected: isConnected,
    warning: gatewayWarning || ''
  };
}

function setConfig(partial = {}) {
  const prevToken = config.userToken;
  if (partial && typeof partial === 'object' && !configLoaded) {
    for (const k of Object.keys(partial)) preLoadOverrides.add(k);
  }
  config = { ...config, ...partial, clientId: DEFAULT_CLIENT_ID, appVersion: RUNTIME_APP_VERSION };
  if (typeof partial.enabled === 'boolean') {
    isEnabled = partial.enabled;
    if (!configLoaded) preLoadOverrides.add('enabled');
  }
  if (Object.prototype.hasOwnProperty.call(partial || {}, 'userToken')) {
    gatewayFailureCount = 0;
    gatewayFallbackActive = false;
    gatewayWarning = '';
  }
  saveConfig();

  if (prevToken !== config.userToken) {
    reconnectRPC(true);
  } else if (isEnabled && isConnected && lastTrackInfo) {
    _setActivity(lastTrackInfo, true);
  }
  return getConfig();
}

function getEnabled() { return isEnabled; }
function getConnected() { return isConnected; }

function destroyRPC() {
  isDestroying = true;
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (gwHeartbeatTimer) { clearInterval(gwHeartbeatTimer); gwHeartbeatTimer = null; }
  if (gwReadyTimeout) { clearTimeout(gwReadyTimeout); gwReadyTimeout = null; }
  if (gwSocket) {
    const oldGw = gwSocket;
    gwSocket = null;
    try { oldGw.close(); } catch (_) {}
  }
  if (rpcClient) {
    const oldClient = rpcClient;
    rpcClient = null;
    try { oldClient.destroy().catch(() => {}); } catch (_) {}
  }
  isConnected = false;
  isConnecting = false;
  isDestroying = false;
}

function reconnectRPC(force = false) {
  if (!isEnabled) return;
  if (!force && (isConnecting || (isConnected && Date.now() - lastConnectedAt < 5000))) return;
  if (force) {
    gatewayFailureCount = 0;
    gatewayFallbackActive = false;
    gatewayWarning = '';
  }
  destroyRPC();
  scheduleReconnect(MANUAL_RECONNECT_DELAY_MS);
}

module.exports = {
  DEFAULT_LARGE_IMAGE_KEY,
  SOURCE_RPC_PRESETS,
  resolveSourcePreset,
  resolveTrackUrl,
  buildActivityPayload,
  _setActivity,
  initRPC,
  ensureLoaded,
  flushConfigWrite,
  updatePresence,
  clearPresence,
  setEnabled,
  getEnabled,
  getConnected,
  getConfig,
  setConfig,
  destroyRPC,
  reconnectRPC,
};