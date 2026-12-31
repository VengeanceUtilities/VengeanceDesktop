'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const Module = require('node:module');

function loadDiscordWithMockRpc() {
  const sentRequests = [];
  const origLoad = Module._load;

  class MockClient extends EventEmitter {
    login() {
      return Promise.resolve(this);
    }
    request(cmd, args) {
      sentRequests.push({ cmd, args });
      return Promise.resolve({ ok: true });
    }
    clearActivity() {
      return Promise.resolve();
    }
    destroy() {
      return Promise.resolve();
    }
  }

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return { app: null };
    }
    if (request === 'discord-rpc') {
      return { Client: MockClient };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    delete require.cache[require.resolve('../src/main/discord')];
    const discord = require('../src/main/discord');
    return {
      discord,
      MockClient,
      sentRequests,
      restore() {
        Module._load = origLoad;
      }
    };
  } catch (err) {
    Module._load = origLoad;
    throw err;
  }
}

test('maps dynamic small_image, small_text, cover fallback, large_text, buttons, and clickable URLs across sources', () => {
  const env = loadDiscordWithMockRpc();
  try {
    const { buildActivityPayload } = env.discord;

    const yt = buildActivityPayload({
      id: 'dQw4w9WgXcQ',
      title: 'Never Gonna Give You Up',
      artist: 'Rick Astley',
      album: 'Whenever You Need Somebody',
      duration: 213,
      startTimestamp: 1767000000,
      platform: 'ytmusic',
      thumbnail: 'https://lh3.googleusercontent.com/test=w60-h60-l90-rj'
    });
    assert.equal(yt.type, 2);
    assert.equal(yt.assets.large_image, 'https://lh3.googleusercontent.com/test=w1000-h1000-l90-rj');
    assert.equal(yt.assets.large_text, 'Whenever You Need Somebody — Vengeance Player 1.3.5');
    assert.equal(yt.assets.small_image, 'ytmusic');
    assert.equal(yt.assets.small_text, 'Streamed via YouTube Music');
    assert.equal(yt.assets.large_url, 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(yt.assets.small_url, 'https://music.youtube.com');
    assert.equal(yt.details_url, 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.deepEqual(yt.buttons, [
      { label: 'Auf YouTube Music öffnen', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ' },
      { label: 'Vengeance Player', url: 'https://vengeanceutilities.de' }
    ]);
    assert.deepEqual(yt.timestamps, { start: 1767000000, end: 1767000213 });

    const sp = buildActivityPayload({
      id: 'abc123def45',
      spotifyId: '4uLU6hMCjMI75M1A2tKUQC',
      importedFrom: 'spotify',
      platform: 'ytmusic',
      title: 'Spotify Imported Track',
      artist: 'Artist',
      duration: 180,
      startTimestamp: 1767000100
    });
    assert.equal(sp.assets.large_image, 'vengeance');
    assert.equal(sp.assets.large_text, 'Spotify — Vengeance Player 1.3.5');
    assert.equal(sp.assets.small_image, 'spotify');
    assert.equal(sp.assets.small_text, 'Streamed via Spotify');
    assert.equal(sp.details_url, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC');
    assert.equal(sp.assets.small_url, 'https://open.spotify.com');
    assert.equal(sp.buttons[0].label, 'Auf Spotify öffnen');
    assert.equal(sp.buttons[0].url, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC');
    assert.equal(sp.buttons[1].label, 'Vengeance Player');

    const sc = buildActivityPayload({
      title: 'SoundCloud Cut',
      artist: 'Producer',
      url: 'https://soundcloud.com/example/cut',
      platform: 'soundcloud',
      duration: 150,
      startTimestamp: 1767000200
    });
    assert.equal(sc.assets.small_image, 'soundcloud');
    assert.equal(sc.assets.small_text, 'Streamed via SoundCloud');
    assert.equal(sc.assets.small_url, 'https://soundcloud.com');
    assert.equal(sc.buttons[0].label, 'Auf SoundCloud öffnen');
    assert.equal(sc.buttons[0].url, 'https://soundcloud.com/example/cut');

    const local = buildActivityPayload({
      title: 'Local WAV Master',
      artist: 'Studio',
      url: 'http://127.0.0.1:45123/api/library-file?id=1',
      platform: 'local',
      duration: 240,
      startTimestamp: 1767000300
    });
    assert.equal(local.assets.large_image, 'vengeance');
    assert.equal(local.assets.large_text, 'Vengeance Player 1.3.5');
    assert.equal(local.assets.small_image, 'vengeance');
    assert.equal(local.assets.small_text, 'Played via Vengeance Player');
    assert.equal(local.details_url, undefined);
    assert.equal(local.assets.large_url, undefined);
    assert.equal(local.assets.small_url, 'https://vengeanceutilities.de');
    assert.deepEqual(local.buttons, [
      { label: 'Vengeance Player', url: 'https://vengeanceutilities.de' }
    ]);
  } finally {
    env.restore();
  }
});

test('omits timestamps while paused and accurately updates on resume and 1s seek', () => {
  const env = loadDiscordWithMockRpc();
  try {
    const { buildActivityPayload } = env.discord;

    const paused = buildActivityPayload({
      id: 'dQw4w9WgXcQ',
      title: 'Paused Track',
      artist: 'Artist',
      platform: 'ytmusic',
      duration: 200,
      startTimestamp: 1767000000,
      isPaused: true
    });
    assert.equal(paused.state, 'Artist (Paused)');
    assert.equal(paused.timestamps, undefined);

    const resumed = buildActivityPayload({
      id: 'dQw4w9WgXcQ',
      title: 'Paused Track',
      artist: 'Artist',
      platform: 'ytmusic',
      duration: 200,
      startTimestamp: 1767000050,
      isPaused: false
    });
    assert.equal(resumed.state, 'Artist');
    assert.deepEqual(resumed.timestamps, { start: 1767000050, end: 1767000250 });

    const seeked = buildActivityPayload({
      id: 'dQw4w9WgXcQ',
      title: 'Paused Track',
      artist: 'Artist',
      platform: 'ytmusic',
      duration: 200,
      startTimestamp: 1767000051,
      isPaused: false
    });
    assert.deepEqual(seeked.timestamps, { start: 1767000051, end: 1767000251 });
  } finally {
    env.restore();
  }
});

test('safely falls back when IPC SET_ACTIVITY rejects clickable URL or status fields', async () => {
  const env = loadDiscordWithMockRpc();
  const attempted = [];
  const origRequest = env.MockClient.prototype.request;
  env.MockClient.prototype.request = async function mockStrictIpc(cmd, args) {
    attempted.push(args.activity);
    if (args.activity.details_url || args.activity.assets?.large_url || args.activity.assets?.small_url) {
      const err = new Error('child "activity" fails because [unknown fields]');
      err.code = 4000;
      throw err;
    }
    return origRequest.call(this, cmd, args);
  };

  try {
    let capturedClient = null;
    const origLogin = env.MockClient.prototype.login;
    env.MockClient.prototype.login = function captureLogin(opts) {
      capturedClient = this;
      return origLogin.call(this, opts);
    };

    await env.discord.initRPC();
    assert.ok(capturedClient);
    capturedClient.emit('ready');

    env.discord.updatePresence({
      id: 'dQw4w9WgXcQ',
      title: 'Fallback Song',
      artist: 'Tester',
      platform: 'ytmusic',
      duration: 180,
      startTimestamp: 1767001000
    });

    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(attempted.length >= 2);
    assert.equal(attempted[0].details_url, 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
    const accepted = attempted[attempted.length - 1];
    assert.equal(accepted.details_url, undefined);
    assert.equal(accepted.assets.large_url, undefined);
    assert.equal(accepted.assets.small_image, 'ytmusic');
    assert.equal(accepted.buttons[0].label, 'Auf YouTube Music öffnen');

    // Verify 1s seek triggers a fresh SET_ACTIVITY instead of being swallowed by old /2 bucketing
    const countBeforeSeek = attempted.length;
    env.discord.updatePresence({
      id: 'dQw4w9WgXcQ',
      title: 'Fallback Song',
      artist: 'Tester',
      platform: 'ytmusic',
      duration: 180,
      startTimestamp: 1767001001
    });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.ok(attempted.length > countBeforeSeek);

    env.discord.destroyRPC();
    env.MockClient.prototype.login = origLogin;
  } finally {
    env.MockClient.prototype.request = origRequest;
    env.restore();
  }
});

test('ignores stale appVersion in saved discord-rpc-config.json and uses runtime package version', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const origLoad = Module._load;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-rpc-cfg-'));
  fs.writeFileSync(path.join(tmpDir, 'discord-rpc-config.json'), JSON.stringify({
    enabled: true,
    clientId: '999999',
    appVersion: '0.7.6',
    appName: 'Vengeance Desktop'
  }));

  class StubClient extends EventEmitter {
    login() { return Promise.resolve(this); }
    request() { return Promise.resolve({}); }
    clearActivity() { return Promise.resolve(); }
    destroy() { return Promise.resolve(); }
  }

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: {
          getPath: () => tmpDir,
          getVersion: () => '1.3.5'
        }
      };
    }
    if (request === 'discord-rpc') {
      return { Client: StubClient };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    delete require.cache[require.resolve('../src/main/discord')];
    const discord = require('../src/main/discord');
    const cfg = await discord.ensureLoaded();
    assert.equal(cfg.appVersion, '1.3.5');
    const payload = discord.buildActivityPayload({
      title: 'Tekknophobie',
      artist: 'Sitte',
      album: 'Tekknophobie',
      platform: 'spotify',
      duration: 180
    });
    assert.equal(payload.assets.large_text, 'Tekknophobie — Vengeance Player 1.3.5');
  } finally {
    Module._load = origLoad;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
