const { app, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { validateInstallerMetadata, isTrustedAssetRedirect, digestMatches } = require('./updater-integrity');
const { spawn } = require('child_process');
const util = require('util');

const CHECK_DELAY_MS = 1500;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const GITHUB_REPO = 'VengeanceUtilities/VengeanceDesktop';
const USER_AGENT = 'Vengeance-Desktop';

const UPDATER_LOG = path.join(app.getPath('userData'), 'updater.log');

// Update problems were invisible before: whatever happened, the settings button
// just did nothing. Every step now lands in updater.log next to the app data.
function logUpdater(message) {
  const line = new Date().toISOString() + ' ' + String(message || '');
  try {
    fs.appendFileSync(UPDATER_LOG, line + '\n');
    if (fs.existsSync(UPDATER_LOG) && fs.statSync(UPDATER_LOG).size > 512 * 1024) {
      const keep = fs.readFileSync(UPDATER_LOG, 'utf8').split('\n').slice(-500).join('\n');
      fs.writeFileSync(UPDATER_LOG, keep);
    }
  } catch (_) {}
}
function readIgnored(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).version || ''; } catch (e) { return ''; }
}

function writeIgnored(file, version) {
  try { fs.writeFileSync(file, JSON.stringify({ version })); } catch (e) {}
}

// The app must never hand over to the installer with unsaved likes on screen:
// app.exit()/quitAndInstall() skip the before-quit flush in main.js.
function flushStorageBeforeExit() {
  try {
    if (typeof global.__vengeanceFlushStorage === 'function') global.__vengeanceFlushStorage();
  } catch (_) {}
}


function isNewer(latest, current) {
  const p1 = String(latest || '').split('.').map(n => parseInt(n, 10) || 0);
  const p2 = String(current || '').split('.').map(n => parseInt(n, 10) || 0);
  if (p2[0] >= 40 && p1[0] < 40) return true;
  for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
    const a = p1[i] || 0;
    const b = p2[i] || 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return false;
}

function initUpdater(getWindow) {
  const ignoreFile = path.join(app.getPath('userData'), 'ignored-update.json');
  const pkg = require('../../package.json');
  if (pkg.version) {
    app.setVersion(pkg.version);
  }
  const releasesUrl = `${pkg.homepage || `https://github.com/${GITHUB_REPO}`}/releases`;
  let manualCheck = false;
// A manual check reports back even when the version is ignored or nothing is new.
let forceCheck = false;
  let installNow = false;
  let isDownloaded = false;
  let current = null;
  let downloadPromise = null;
  let isInstalling = false;
  let lastProgressLogged = -1;
  // A check that never answers must not silence every later check.
  let checkSettled = false;

  try { ipcMain.removeHandler('get-app-version'); } catch (_) {}
  ipcMain.handle('get-app-version', () => app.getVersion());

  const isDev = !app.isPackaged;
  const devConfigFile = path.join(__dirname, '../../dev-app-update.yml');
  const canInstall = !isDev && (process.platform === 'win32' || (process.platform === 'linux' && !!process.env.APPIMAGE));
  logUpdater(`init version=${pkg.version} electron=${process.versions.electron} platform=${process.platform} packaged=${app.isPackaged} canInstall=${canInstall} exe=${process.execPath}`);

  // Every GitHub API call needs a deadline: a request that never answers used to leave the
  // whole update flow - including the event the window is waiting for - hanging silently.
  const ghFetch = (url, ms = 8000) => fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(ms)
  });

  let pendingSends = [];
  let flushTimer = null;
  let lastKnown = null;

  const flushPending = () => {
    const win = getWindow();
    if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
    const queue = pendingSends;
    pendingSends = [];
    if (queue.length) logUpdater('flushing ' + queue.length + ' queued update event(s)');
    for (const item of queue) {
      try { win.webContents.send(item.channel, item.payload); } catch (_) {}
    }
  };

  const armFlush = () => {
    if (flushTimer) return;
    let tries = 0;
    flushTimer = setInterval(() => {
      tries += 1;
      flushPending();
      if (!pendingSends.length || tries > 120) {
        clearInterval(flushTimer);
        flushTimer = null;
      }
    }, 700);
    if (flushTimer.unref) flushTimer.unref();
  };

  // Events must never be dropped just because the renderer is still loading:
  // they are queued and delivered once the page is ready.
  const send = (channel, payload, force = false) => {
    // The updater and the GitHub fallback must never announce the same version twice.
    // A manual check is the exception: the window may have lost its ready state after
    // the first announcement, so it must always get a fresh answer.
    if (!force && channel === 'update-available' && lastKnown && lastKnown.channel === 'update-available'
      && lastKnown.payload && payload && lastKnown.payload.version === payload.version) {
      return;
    }
    const tracked = channel === 'update-available' || channel === 'update-ready' || channel === 'update-downloaded';
    if (tracked) lastKnown = { channel, payload };
    const win = getWindow();
    if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
      try { win.webContents.send(channel, payload); } catch (_) {}
      return;
    }
    if (!tracked) return;
    logUpdater('event ' + channel + ' queued (window not ready)');
    pendingSends = pendingSends.filter(item => item.channel !== channel);
    pendingSends.push({ channel, payload });
    armFlush();
  };

  let isDownloadingAsset = false;
  async function downloadAndInstallAsset(assetUrl, assetName, assetDigest, expectedSize, sendProgress) {
    if (isDownloadingAsset) return;
    const validated = validateInstallerMetadata(assetUrl, assetName, assetDigest, expectedSize);
    if (!validated) {
      if (typeof sendProgress === 'function') sendProgress('update-error', { message: 'Installer integrity metadata is missing or invalid; open the official release page to update manually.' });
      shell.openExternal(releasesUrl);
      return;
    }
    isDownloadingAsset = true;

    const tmpFile = path.join(os.tmpdir(), `vengeance-update-${process.pid}-${Date.now()}-${validated.name}`);
    let downloaded = false;
    const url = validated.url;
    let timer = null;
    let fileStream = null;
    const controller = new AbortController();
    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error('Download timeout/stall')), 10000);
    };

    try {
      resetTimer();
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (res.url) {
        if (!isTrustedAssetRedirect(res.url)) throw new Error('Installer download redirected to an untrusted host');
      }
      const total = parseInt(res.headers.get('content-length') || '0', 10);
      if (total && total !== Number(expectedSize)) throw new Error('Installer size does not match release metadata');
      let done = 0;
      const hash = crypto.createHash('sha256');
      fileStream = fs.createWriteStream(tmpFile);

      for await (const chunk of res.body) {
        resetTimer();
        done += chunk.length;
        if (done > Number(expectedSize)) throw new Error('Installer exceeded expected size');
        hash.update(chunk);
        if (!fileStream.write(chunk)) await new Promise((resolve, reject) => {
          fileStream.once('drain', resolve);
          fileStream.once('error', reject);
        });
        if (total > 0 && typeof sendProgress === 'function') {
          sendProgress('update-progress', { percent: Math.round((done / total) * 100) });
        }
      }

      await new Promise((resolve, reject) => {
        fileStream.once('error', reject);
        fileStream.end(resolve);
      });
      if (timer) clearTimeout(timer);

      if (done !== validated.size) throw new Error('Installer size does not match release metadata');
      const actualDigest = 'sha256:' + hash.digest('hex');
      if (!digestMatches(actualDigest, validated.digest)) {
        throw new Error('Installer SHA-256 digest does not match release metadata');
      }

      downloaded = true;
      logUpdater('verified installer downloaded: ' + validated.name + ' size=' + validated.size);
      if (typeof sendProgress === 'function') sendProgress('update-progress', { percent: 100 });
    } catch (err) {
      if (timer) clearTimeout(timer);
      if (fileStream) {
        try { fileStream.destroy(); } catch (_) {}
      }
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch (_) {}
      logUpdater('verified installer download failed: ' + (err && err.message));
    }

    if (!downloaded) {
      isDownloadingAsset = false;
      if (typeof sendProgress === 'function') {
        sendProgress('update-error', { message: 'Download failed from all mirrors' });
      }
      return;
    }

    if (process.platform === 'linux' && process.env.APPIMAGE) {
      try {
        fs.chmodSync(tmpFile, 0o755);
        fs.copyFileSync(tmpFile, process.env.APPIMAGE);
        app.relaunch();
        flushStorageBeforeExit();
        app.exit(0);
      } catch (e) {
        if (typeof sendProgress === 'function') sendProgress('update-error', { message: e.message });
        isDownloadingAsset = false;
      }
      return;
    }

    if (process.platform === 'win32') {
      try {
        if (process.env.PORTABLE_EXECUTABLE_FILE) {
          const batFile = path.join(os.tmpdir(), `vengeance-update-${Date.now()}.bat`);
          const targetExe = process.env.PORTABLE_EXECUTABLE_FILE;
          const batContent = `@echo off\r\ntimeout /t 2 /nobreak >nul\r\ncopy /y "${tmpFile}" "${targetExe}"\r\nstart "" "${targetExe}"\r\ndel "%~f0"\r\n`;
          fs.writeFileSync(batFile, batContent);
          const child = spawn('cmd.exe', ['/c', batFile], {
            detached: true,
            stdio: 'ignore'
          });
          child.unref();
          flushStorageBeforeExit();
          app.exit(0);
        } else {
          logUpdater('launching verified NSIS installer silently: ' + validated.name);
          const child = spawn(tmpFile, ['/S', '--force-run'], {
            detached: true,
            stdio: 'ignore'
          });
          child.unref();
          flushStorageBeforeExit();
          app.exit(0);
        }
      } catch (e) {
        if (typeof sendProgress === 'function') sendProgress('update-error', { message: e.message });
        isDownloadingAsset = false;
      }
      return;
    }
  }

  const checkViaGithubApi = async () => {
    const currentVersion = pkg.version || app.getVersion();
    try {
      const res = await ghFetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, 8000);
      if (res.status === 404) {
        if (manualCheck) send('update-not-available', { version: currentVersion });
        manualCheck = false; forceCheck = false;
        return;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      const latestVer = (json.tag_name || '').replace(/^v/i, '');
    logUpdater('latest release ' + latestVer + ', running ' + currentVersion + ', manual=' + manualCheck);
      if (isNewer(latestVer, currentVersion)) {
        const assets = Array.isArray(json.assets) ? json.assets : [];
        let matchedAsset = null;
        if (process.platform === 'win32') {
          const isPortable = !!process.env.PORTABLE_EXECUTABLE_FILE;
          if (isPortable) {
            matchedAsset = assets.find(a => a.name && a.name.toLowerCase().endsWith('.exe') && /portable/i.test(a.name));
          }
          if (!matchedAsset) {
            matchedAsset = assets.find(a => a.name && a.name.toLowerCase().endsWith('.exe') && !/blockmap/i.test(a.name) && (isPortable ? true : !/portable/i.test(a.name)))
              || assets.find(a => a.name && a.name.toLowerCase().endsWith('.exe') && !/blockmap/i.test(a.name));
          }
        } else if (process.platform === 'linux' && process.env.APPIMAGE) {
          matchedAsset = assets.find(a => a.name && a.name.endsWith('.AppImage'));
        }

        const canInstallFromAsset = (process.platform === 'win32' || (process.platform === 'linux' && !!process.env.APPIMAGE))
          && !!matchedAsset
          && /^sha256:[a-f0-9]{64}$/i.test(String(matchedAsset.digest || ''))
          && Number.isSafeInteger(Number(matchedAsset.size)) && Number(matchedAsset.size) > 0;

        current = {
          version: latestVer,
          releaseNotes: json.body || '',
          publishedAt: json.published_at || '',
          htmlUrl: json.html_url || '',
          assetUrl: matchedAsset ? matchedAsset.browser_download_url : null,
          assetName: matchedAsset ? matchedAsset.name : null,
          assetDigest: matchedAsset ? matchedAsset.digest : null,
          assetSize: matchedAsset ? matchedAsset.size : null
        };
        retries = 0;
        const ignored = readIgnored(ignoreFile) === latestVer;
    logUpdater('new version found, sending update-available (ignored=' + ignored + ')');
        if (ignored && !manualCheck && !forceCheck) return;
        manualCheck = false; forceCheck = false;
        send('update-available', {
          version: latestVer,
          releaseNotes: json.body || '',
          publishedAt: json.published_at || '',
          htmlUrl: json.html_url || '',
          canInstall: canInstallFromAsset,
          url: json.html_url || `${releasesUrl}/tag/v${latestVer}`
        });
      } else {
        if (manualCheck) {
          send('update-not-available', { version: currentVersion });
    logUpdater('no newer version on GitHub');
        }
        manualCheck = false; forceCheck = false;
      }
    } catch (err) {
      if (manualCheck) {
        send('update-error', { message: err && err.message ? err.message : 'Update failed' });
  logUpdater('check failed: ' + (err && err.message));
      }
      manualCheck = false; forceCheck = false;
      scheduleRetry();
    }
  };
  const fallbackFetchGitHub = checkViaGithubApi;

  // Release notes, publish date and the direct asset URL come from the REST API. This
  // runs after the window was already told about the update, so it can fail or be slow
  // without the update prompt ever going missing.
  const enrichFromGitHub = async (version) => {
    const res = await ghFetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, 8000);
    if (!res.ok) return;
    const json = await res.json();
    if (!current || String(current.version) !== String(version)) return;

    const notes = json.body || current.releaseNotes || '';
    const publishedAt = json.published_at || current.publishedAt || '';
    const htmlUrl = json.html_url || current.htmlUrl || `${releasesUrl}/tag/v${version}`;

    const assets = Array.isArray(json.assets) ? json.assets : [];
    let matchedAsset = null;
    if (process.platform === 'win32') {
      const isPortable = !!process.env.PORTABLE_EXECUTABLE_FILE;
      if (isPortable) {
        matchedAsset = assets.find(a => a.name && a.name.toLowerCase().endsWith('.exe') && /portable/i.test(a.name));
      }
      if (!matchedAsset) {
        matchedAsset = assets.find(a => a.name && a.name.toLowerCase().endsWith('.exe') && !/blockmap/i.test(a.name) && (isPortable ? true : !/portable/i.test(a.name)));
      }
    } else if (process.platform === 'linux' && process.env.APPIMAGE) {
      matchedAsset = assets.find(a => a.name && a.name.endsWith('.AppImage'));
    }

    current.releaseNotes = notes;
    current.publishedAt = publishedAt;
    current.htmlUrl = htmlUrl;
    if (matchedAsset) {
      current.assetUrl = matchedAsset.browser_download_url;
      current.assetName = matchedAsset.name;
      current.assetDigest = matchedAsset.digest || null;
      current.assetSize = matchedAsset.size || null;
    }

    if (lastKnown && lastKnown.channel === 'update-available' && lastKnown.payload) {
      lastKnown.payload = { ...lastKnown.payload, releaseNotes: notes, publishedAt, htmlUrl };
    }
    send('update-notes', { version, releaseNotes: notes, publishedAt, htmlUrl });
  };

  let autoUpdater = null;

  // electron-updater emits update-downloaded after the file is fully verified.
  // Keep the in-flight promise so a click on Update can wait for it instead of
  // asking the installer to run before an installer exists.
  const startDownload = () => {
    if (isDownloaded) return Promise.resolve(true);
    if (downloadPromise) return downloadPromise;
    if (!autoUpdater || !canInstall) return Promise.reject(new Error('Updater is not available on this build'));
    logUpdater('downloadUpdate started');
    downloadPromise = Promise.resolve()
      .then(() => autoUpdater.downloadUpdate())
      .then(() => {
        logUpdater('downloadUpdate finished');
        return true;
      })
      .catch((err) => {
        downloadPromise = null;
        logUpdater('downloadUpdate failed: ' + (err && err.stack ? err.stack : err));
        throw err;
      });
    return downloadPromise;
  };

  // The NSIS installer is an assisted (oneClick:false) installer. Calling
  // quitAndInstall() without arguments opens its GUI and waits for clicks;
  // that is why the app could close without updating. Silent + force-run makes
  // the same installer path work unattended and starts the new version again.
  const installDownloadedUpdate = () => {
    if (!autoUpdater || !canInstall || !isDownloaded) {
      logUpdater('install requested before a verified download was ready');
      return false;
    }
    if (isInstalling) return true;
    isInstalling = true;
    const silent = process.platform === 'win32';
    logUpdater('launching update installer version=' + (current && current.version) + ' silent=' + silent + ' forceRun=true');
    try {
      flushStorageBeforeExit();
      autoUpdater.quitAndInstall(silent, true);
      logUpdater('update installer handoff returned');
      return true;
    } catch (err) {
      isInstalling = false;
      logUpdater('quitAndInstall failed: ' + (err && err.stack ? err.stack : err));
      send('update-error', { message: 'Could not start the update installer.' });
      return false;
    }
  };

  const hasUpdaterSupport = !isDev || fs.existsSync(devConfigFile);
  if (hasUpdaterSupport && canInstall) {
    try {
      const eu = require('electron-updater');
      autoUpdater = eu.autoUpdater;
      autoUpdater.logger = {
        info: (...args) => logUpdater('[electron-updater] ' + util.format(...args)),
        warn: (...args) => logUpdater('[electron-updater:warn] ' + util.format(...args)),
        error: (...args) => logUpdater('[electron-updater:error] ' + util.format(...args)),
        debug: () => {}
      };
      autoUpdater.allowDowngrade = false;
      if (isDev) autoUpdater.forceDevUpdateConfig = true;
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;

      autoUpdater.on('update-available', (info) => {
        checkSettled = true;
        logUpdater('updater found ' + (info && info.version));
        const isNewOffer = !current || current.version !== info.version;
        const alreadyDownloaded = isDownloaded && !isNewOffer;
        const wasManual = manualCheck || forceCheck;
        if (isNewOffer) {
          isDownloaded = false;
          downloadPromise = null;
          lastProgressLogged = -1;
        }
        current = info;
        const ignored = readIgnored(ignoreFile) === info.version;
        if (ignored && !wasManual) return;
        manualCheck = false; forceCheck = false;

        // Tell the window first, then fetch the pretty release notes. Awaiting the
        // GitHub API before this event is what made "updater found 1.1.5" do nothing:
        // one hanging request and the sheet never opened.
        current.releaseNotes = info.releaseNotes || info.releaseName || '';
        current.publishedAt = info.releaseDate || '';
        current.htmlUrl = `${releasesUrl}/tag/v${info.version}`;

        send('update-available', {
          version: info.version,
          canInstall,
          downloaded: alreadyDownloaded,
          url: `${releasesUrl}/tag/v${info.version}`,
          releaseNotes: current.releaseNotes,
          publishedAt: current.publishedAt,
          htmlUrl: current.htmlUrl
        }, wasManual);
        logUpdater('update-available sent for ' + info.version + ' (queued events: ' + pendingSends.length + ')');

        // Re-checking after a completed download must not downgrade the UI to
        // "available" and start a spinner that will never get another event.
        if (alreadyDownloaded) {
          logUpdater('update already downloaded; re-sending the ready state');
          const ready = {
            version: current.version,
            releaseNotes: current.releaseNotes,
            publishedAt: current.publishedAt,
            htmlUrl: current.htmlUrl,
            canInstall: true
          };
          send('update-ready', ready, wasManual);
          send('update-downloaded', ready, wasManual);
          return;
        }

        startDownload().catch((err) => logUpdater('download start failed: ' + (err && err.stack ? err.stack : err)));

        enrichFromGitHub(info.version).catch(() => {});
      });

      autoUpdater.on('update-not-available', () => {
        checkSettled = true;
        logUpdater('updater says no newer version');
        if (manualCheck) send('update-not-available', { version: app.getVersion() });
        manualCheck = false; forceCheck = false;
      });

      autoUpdater.on('download-progress', (p) => {
        const percent = Math.max(0, Math.min(100, Math.round(p.percent || 0)));
        if (percent === 100 || lastProgressLogged < 0 || percent - lastProgressLogged >= 10) {
          logUpdater('download progress ' + percent + '% (' + (p.transferred || 0) + '/' + (p.total || 0) + ')');
          lastProgressLogged = percent;
        }
        send('update-progress', { percent });
      });

      autoUpdater.on('update-downloaded', () => {
        isDownloaded = true;
        downloadPromise = Promise.resolve(true);
        manualCheck = false;
        forceCheck = false;
        logUpdater('update-downloaded verified version=' + (current && current.version) + ' installNow=' + installNow);
        if (installNow) {
          installDownloadedUpdate();
        } else {
          send('update-ready', { version: current && current.version });
          send('update-downloaded', {
            version: current && current.version,
            releaseNotes: current && (current.releaseNotes || current.body || ''),
            publishedAt: current && (current.publishedAt || current.published_at || ''),
            htmlUrl: current && (current.htmlUrl || current.html_url || ''),
            canInstall: true
          });
        }
      });

      autoUpdater.on('error', (err) => {
        checkSettled = true;
        downloadPromise = null;
        logUpdater('updater error: ' + (err && err.stack ? err.stack : err));
        fallbackFetchGitHub();
        scheduleRetry();
      });
    } catch (_) {
      autoUpdater = null;
    }
  }

  let retryTimer = null;
  let retries = 0;
  const scheduleRetry = () => {
    if (retryTimer || retries >= 3) return;
    retries += 1;
    retryTimer = setTimeout(() => { retryTimer = null; check(); }, 5 * 60 * 1000);
    if (retryTimer.unref) retryTimer.unref();
  };

  const check = () => {
    if (!autoUpdater || !canInstall || isDev) {
      return fallbackFetchGitHub();
    }
    // electron-updater keeps its first check promise forever. When that one stalls
    // - which is what happened on this machine, the log held nothing but
    // "manual check requested" - every later check quietly did nothing.
    if (autoUpdater.checkForUpdatesPromise) {
      logUpdater('dropping a stalled updater check');
      try { autoUpdater.checkForUpdatesPromise = null; } catch (_) {}
    }
    checkSettled = false;
    const guard = new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (checkSettled) { resolve(null); return; }
        logUpdater('no answer from electron-updater after 12s, asking the GitHub API');
        resolve(fallbackFetchGitHub());
      }, 12000);
      if (timer.unref) timer.unref();
    });
    return Promise.race([
      autoUpdater.checkForUpdates().catch(() => fallbackFetchGitHub()),
      guard
    ]);
  };

  try { ipcMain.removeHandler('update-status'); } catch (_) {}
  ipcMain.handle('update-status', () => (lastKnown
    ? { state: lastKnown.channel, info: lastKnown.payload }
    : { state: null, info: null }));

  try { ipcMain.removeHandler('open-updater-log'); } catch (_) {}
  ipcMain.handle('open-updater-log', () => {
    logUpdater('updater log opened from settings');
    try {
      if (fs.existsSync(UPDATER_LOG)) shell.showItemInFolder(UPDATER_LOG);
      else shell.openPath(path.dirname(UPDATER_LOG));
    } catch (_) {}
    return { path: UPDATER_LOG };
  });

  try { ipcMain.removeHandler('update-check'); } catch (_) {}
  ipcMain.handle('update-check', () => {
  forceCheck = true;
  logUpdater('manual check requested');
    manualCheck = true;
    // Never keep the flag stuck if the provider stays silent.
    setTimeout(() => { manualCheck = false; forceCheck = false; }, 25000);
    check();
    return { ok: true };
  });

  const doInstallNow = async () => {
    installNow = true;
    if (isDownloaded && autoUpdater && canInstall) {
      installDownloadedUpdate();
      return;
    }

    if (autoUpdater && canInstall) {
      logUpdater('install requested; waiting for a verified download');
      try {
        await (downloadPromise || startDownload());
        if (isDownloaded) {
          installDownloadedUpdate();
          return;
        }
        logUpdater('download promise resolved without update-downloaded; not installing yet');
      } catch (err) {
        logUpdater('install wait failed: ' + (err && err.stack ? err.stack : err));
      }
    }

    // electron-updater could not produce a verified NSIS package. Only then use
    // the independently verified EXE from the release metadata.
    if (current && current.assetUrl && current.assetDigest && current.assetSize) {
      logUpdater('falling back to the verified release EXE');
      downloadAndInstallAsset(current.assetUrl, current.assetName, current.assetDigest, current.assetSize, send);
      return;
    }

    installNow = false;
    send('update-error', { message: 'Could not download a verified update installer.' });
    logUpdater('install failed: no verified installer; opening the release page');
    shell.openExternal((current && current.htmlUrl) || releasesUrl);
  };

  try { ipcMain.removeHandler('install-update-now'); } catch (_) {}
  ipcMain.on('install-update-now', doInstallNow);

  try { ipcMain.removeAllListeners('update-action'); } catch (_) {}
  ipcMain.on('update-action', (event, action) => {
    if (action === 'ignore') {
      if (current) writeIgnored(ignoreFile, current.version);
      return;
    }
    if (action === 'now') {
      doInstallNow().catch((err) => logUpdater('install action failed: ' + (err && err.stack ? err.stack : err)));
    } else if (action === 'later') {
      installNow = false;
      // Never let electron-updater's legacy auto-install path open the assisted
      // NSIS wizard when the user quits normally.
      if (autoUpdater && canInstall) autoUpdater.autoInstallOnAppQuit = false;
    }
  });

  setTimeout(check, CHECK_DELAY_MS);
  setInterval(check, CHECK_EVERY_MS).unref();
}

module.exports = { initUpdater };