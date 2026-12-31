'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { encodeQrMatrix } = require('../src/main/vengeance-qr');
const { encryptAccount, decryptAccount } = require('../src/main/account-backup');

function httpRequest(port, method, path, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers)
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, body: text, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

test('QR encoder produces valid square finder matrix for Vengeance Link pair URIs', () => {
  const qr = encodeQrMatrix('vengeance-link://pair?host=192.168.1.50&port=38474&token=AbCd1234&name=PC');
  assert.ok(qr);
  assert.ok(qr.size >= 29);
  assert.equal(qr.matrix.length, qr.size);
  assert.equal(qr.matrix[0].length, qr.size);
  // Top-left finder center dark 3x3 pattern checks
  for (let r = 2; r <= 4; r++) {
    for (let c = 2; c <= 4; c++) {
      assert.equal(qr.matrix[r][c], 1);
    }
  }
});

test('account-backup encrypts and decrypts cleanly with VACC v1 layout', async () => {
  const payload = {
    app: 'Vengeance',
    version: '1.0',
    localStorage: {
      devsize_favorites: JSON.stringify([{ id: 'dQw4w9WgXcQ', title: 'Track', artist: 'Artist' }]),
      vengeance_active_theme_preset: 'obsidian-emerald',
      vengeance_surface_style: 'liquid-glass'
    }
  };
  const sealed = await encryptAccount(payload, 'VengeanceSync123');
  assert.equal(sealed.subarray(0, 4).toString('ascii'), 'VACC');
  assert.equal(sealed[4], 1);
  const restored = await decryptAccount(sealed, 'VengeanceSync123');
  assert.equal(restored.localStorage.vengeance_active_theme_preset, 'obsidian-emerald');
  await assert.rejects(() => decryptAccount(sealed, 'WrongPassword'), /Incorrect backup password/);
});

test('vengeance-link IPC and HTTP pairing/auth flow works under stubbed electron', async (t) => {
  const Module = require('module');
  const origLoad = Module._load;
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlink-test-'));
  const sentToRenderer = [];
  const handlers = {};
  const listeners = {};
  const fakeWin = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (ch, data) => sentToRenderer.push({ ch, data })
    }
  };

  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: {
          getPath: () => tmpDir,
          getVersion: () => '1.3.5',
          whenReady: () => Promise.resolve(),
          on: () => {}
        },
        ipcMain: {
          removeHandler: (ch) => { delete handlers[ch]; },
          removeAllListeners: (ch) => { delete listeners[ch]; },
          handle: (ch, fn) => { handlers[ch] = fn; },
          on: (ch, fn) => { listeners[ch] = fn; }
        }
      };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    delete require.cache[require.resolve('../src/main/vengeance-link')];
    const vlink = require('../src/main/vengeance-link');
    const fakeHud = {
      getHudStatus: () => ({ enabled: true, layout: 'pill', autoHideOnPause: false }),
      setHudEnabled: async () => false,
      applyHudConfigUpdate: (cfg) => Object.assign({ enabled: true, layout: 'pill' }, cfg)
    };
    vlink.register(() => fakeWin, () => fakeHud);
    t.after(async () => {
      await vlink.stopLanServers();
      Module._load = origLoad;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const st = await vlink.setEnabled(true);
    assert.equal(st.enabled, true);
    assert.equal(st.listening, true);

    const ping = await httpRequest(st.port, 'GET', '/api/link/ping');
    assert.equal(ping.status, 200);
    assert.equal(ping.json.app, 'Vengeance Desktop');

    const unauth = await httpRequest(st.port, 'GET', '/api/link/state');
    assert.equal(unauth.status, 401);

    const badPair = await httpRequest(st.port, 'POST', '/api/link/pair', {}, { pin: '000000' });
    assert.equal(badPair.status, 403);

    const okPair = await httpRequest(st.port, 'POST', '/api/link/pair', {}, { pin: st.pin });
    assert.equal(okPair.status, 200);
    assert.equal(okPair.json.token, st.token);

    listeners['vengeance-link-push-state']({}, {
      track: { id: 'abc123def45', title: 'Midnight Synth', artist: 'UpperEchelon', duration: 210 },
      isPlaying: true,
      position: 42.5,
      volume: 75
    });

    const stateRes = await httpRequest(st.port, 'GET', '/api/link/state', { 'X-Vengeance-Link-Token': st.token });
    assert.equal(stateRes.status, 200);
    assert.equal(stateRes.json.track.title, 'Midnight Synth');
    assert.equal(stateRes.json.hud.layout, 'pill');

    const ctrlRes = await httpRequest(st.port, 'POST', '/api/link/control', { 'X-Vengeance-Link-Token': st.token }, { action: 'volume', value: 55 });
    assert.equal(ctrlRes.status, 200);
    assert.ok(sentToRenderer.some(m => m.ch === 'vengeance-link-control' && m.data.action === 'volume' && m.data.value === 55));

    const pauseRes = await httpRequest(st.port, 'POST', '/api/link/control', { 'X-Vengeance-Link-Token': st.token }, { action: 'pause' });
    assert.equal(pauseRes.status, 200);
    assert.equal(pauseRes.json.isPlaying, false);
    assert.ok(sentToRenderer.some(m => m.ch === 'vengeance-link-control' && m.data.action === 'pause'));

    // Verify lightweight live SSE handoff stream receives initial snapshot immediately
    const sseFirstChunk = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1',
        port: st.port,
        method: 'GET',
        path: '/api/link/events',
        headers: { 'X-Vengeance-Link-Token': st.token }
      }, (res) => {
        res.once('data', (chunk) => {
          const text = chunk.toString('utf8');
          req.destroy();
          resolve({ status: res.statusCode, text });
        });
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(sseFirstChunk.status, 200);
    assert.ok(sseFirstChunk.text.includes('event: handoff'));
    assert.ok(sseFirstChunk.text.includes('Midnight Synth'));

    const handoffRes = await httpRequest(st.port, 'POST', '/api/link/handoff', { 'X-Vengeance-Link-Token': st.token }, { videoId: 'dQw4w9WgXcQ', title: 'Handoff Song', positionMs: 31000 });
    assert.equal(handoffRes.status, 200);
    assert.ok(sentToRenderer.some(m => m.ch === 'vengeance-link-handoff' && m.data.videoId === 'dQw4w9WgXcQ'));

    // Verify PIN brute-force rate-limit / 429 lockout and credential reset
    for (let i = 0; i < 4; i++) {
      const failAttempt = await httpRequest(st.port, 'POST', '/api/link/pair', {}, { pin: '000000' });
      assert.equal(failAttempt.status, 403);
    }
    const lockedAttempt = await httpRequest(st.port, 'POST', '/api/link/pair', {}, { pin: '000000' });
    assert.equal(lockedAttempt.status, 429);
    assert.ok(lockedAttempt.json.retryAfterSec >= 1);

    const regen = await vlink.regenerateCredentials();
    const okAfterReset = await httpRequest(st.port, 'POST', '/api/link/pair', {}, { pin: regen.pin });
    assert.equal(okAfterReset.status, 200);
  } finally {
    Module._load = origLoad;
  }
});
