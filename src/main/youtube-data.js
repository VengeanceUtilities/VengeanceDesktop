'use strict';

const crypto = require('crypto');

const YTM_ORIGIN = 'https://music.youtube.com';
const YTM_CLIENT = {
  clientName: 'WEB_REMIX',
  clientVersion: '1.20260101.01.00',
  hl: 'en',
  gl: 'US'
};

function parseDurationToSeconds(text) {
  const s = String(text || '').trim();
  const m = s.match(/^(\d{1,2}:)?(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  const parts = s.split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

async function getYouTubeCookieContext(ytSession) {
  const [ytCookies, ytmCookies] = await Promise.all([
    ytSession.cookies.get({ url: 'https://www.youtube.com' }).catch(() => []),
    ytSession.cookies.get({ url: 'https://music.youtube.com' }).catch(() => [])
  ]);

  const byName = new Map();
  for (const c of [...ytCookies, ...ytmCookies]) {
    if (c && c.name && c.value) byName.set(c.name, c.value);
  }

  const sapisid = byName.get('SAPISID') || byName.get('__Secure-3PAPISID') || byName.get('__Secure-1PAPISID') || '';
  const cookieHeader = Array.from(byName.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
  return { sapisid, cookieHeader, cookies: [...ytCookies, ...ytmCookies] };
}

async function hasYouTubeSession(ytSession) {
  try {
    const { sapisid } = await getYouTubeCookieContext(ytSession);
    return Boolean(sapisid);
  } catch (_) {
    return false;
  }
}

async function exportNetscapeCookies(ytSession) {
  const cookies = await ytSession.cookies.get({}).catch(() => []);
  const lines = ['# Netscape HTTP Cookie File'];
  for (const c of cookies) {
    if (!c || !c.domain || !/(youtube\.com|google\.com|googleusercontent\.com)$/i.test(c.domain)) continue;
    const domain = c.domain.startsWith('.') ? c.domain : `.${c.domain}`;
    const includeSubdomains = 'TRUE';
    const cookiePath = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry = c.expirationDate ? Math.floor(c.expirationDate) : 0;
    lines.push([domain, includeSubdomains, cookiePath, secure, expiry, c.name, c.value].join('\t'));
  }
  return lines.join('\n') + '\n';
}

function buildSapisidHash(sapisid, origin = YTM_ORIGIN) {
  const ts = Math.floor(Date.now() / 1000);
  const hash = crypto.createHash('sha1').update(`${ts} ${sapisid} ${origin}`).digest('hex');
  return `SAPISIDHASH ${ts}_${hash}`;
}

async function callYoutubei(ytSession, endpoint, body, fetchImpl = fetch) {
  const { sapisid, cookieHeader } = await getYouTubeCookieContext(ytSession);
  if (!sapisid) {
    throw new Error('Sign in to Google before importing your YouTube library');
  }

  const res = await fetchImpl(`${YTM_ORIGIN}/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'Origin': YTM_ORIGIN,
      'Referer': `${YTM_ORIGIN}/`,
      'X-Origin': YTM_ORIGIN,
      'X-Goog-AuthUser': '0',
      'X-Youtube-Client-Name': '67',
      'X-Youtube-Client-Version': YTM_CLIENT.clientVersion,
      'Authorization': buildSapisidHash(sapisid, YTM_ORIGIN),
      'Cookie': cookieHeader,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    },
    body: JSON.stringify({
      context: { client: YTM_CLIENT },
      ...body
    }),
    signal: AbortSignal.timeout(30000)
  });

  let data = {};
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    const msg = data?.error?.message || `YouTube Music request failed (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data;
}

function pickBestThumb(thumbs) {
  if (!Array.isArray(thumbs) || thumbs.length === 0) return '';
  let u = thumbs[thumbs.length - 1]?.url || thumbs[0]?.url || '';
  if (u.includes('googleusercontent.com') || u.includes('ggpht.com')) {
    if (/=w\d+-h\d+/i.test(u)) u = u.replace(/=w\d+-h\d+[^&]*/i, '=w1000-h1000-l90-rj');
    else if (/=s\d+/i.test(u)) u = u.replace(/=s\d+[^&]*/i, '=s1000');
  }
  return u;
}

function runsToText(runs) {
  if (!Array.isArray(runs)) return '';
  return runs.map(r => r?.text || '').join('').trim();
}

function walkObjects(node, visitor) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkObjects(item, visitor);
    return;
  }
  visitor(node);
  for (const val of Object.values(node)) {
    if (val && typeof val === 'object') walkObjects(val, visitor);
  }
}

function extractContinuationToken(root) {
  let token = '';
  walkObjects(root, (obj) => {
    if (token) return;
    if (obj.nextContinuationData?.continuation) {
      token = obj.nextContinuationData.continuation;
    } else if (obj.continuationEndpoint?.continuationCommand?.token) {
      token = obj.continuationEndpoint.continuationCommand.token;
    }
  });
  return token;
}

function extractTracksFromResponse(root, platform) {
  const tracks = [];
  const seen = new Set();

  walkObjects(root, (obj) => {
    if (obj.musicResponsiveListItemRenderer) {
      const item = obj.musicResponsiveListItemRenderer;
      const flex0Runs = item.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
      const flex1Runs = item.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
      const fixedRuns = item.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs || [];

      const videoId =
        item.playlistItemData?.videoId ||
        item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
        flex0Runs.find(r => r?.navigationEndpoint?.watchEndpoint?.videoId)?.navigationEndpoint?.watchEndpoint?.videoId ||
        '';

      const title = runsToText(flex0Runs);
      if (!videoId || !title || seen.has(videoId)) return;
      seen.add(videoId);

      // Artist sauber aus flexColumns[1] ziehen
      const artistRuns = flex1Runs.filter((r) => {
        const pageType = r?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType || '';
        return pageType === 'MUSIC_PAGE_TYPE_ARTIST' || pageType === 'MUSIC_PAGE_TYPE_USER_CHANNEL';
      });
      let artist = artistRuns.map(r => (r.text || '').trim()).filter(Boolean).join(', ');
      if (!artist) {
        const rawSub = runsToText(flex1Runs);
        artist = rawSub.split('•')[0].trim();
      }

      let duration = parseDurationToSeconds(runsToText(fixedRuns));
      if (!duration) {
        for (let i = flex1Runs.length - 1; i >= 0; i--) {
          const d = parseDurationToSeconds(flex1Runs[i]?.text);
          if (d > 0) { duration = d; break; }
        }
      }

      const cover = pickBestThumb(item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) ||
        `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      tracks.push({
        id: videoId,
        title,
        artist: artist || 'Unknown Artist',
        duration,
        url: platform === 'ytmusic'
          ? `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`
          : `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        platform,
        thumbnail: cover,
        cover
      });
    } else if (obj.playlistVideoRenderer) {
      const v = obj.playlistVideoRenderer;
      const videoId = v.videoId || '';
      const title = runsToText(v.title?.runs) || v.title?.simpleText || '';
      if (!videoId || !title || seen.has(videoId)) return;
      seen.add(videoId);

      const artist = runsToText(v.shortBylineText?.runs) || 'Unknown Artist';
      const duration = Number(v.lengthSeconds) || parseDurationToSeconds(v.lengthText?.simpleText || runsToText(v.lengthText?.runs));
      const cover = pickBestThumb(v.thumbnail?.thumbnails) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      tracks.push({
        id: videoId,
        title,
        artist,
        duration,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        platform,
        thumbnail: cover,
        cover
      });
    }
  });

  return tracks;
}

async function fetchBrowseTracks(ytSession, browseId, platform, maxTracks = 3000) {
  const all = [];
  const seen = new Set();
  const usedTokens = new Set();

  let page = await callYoutubei(ytSession, 'browse', { browseId });
  for (let step = 0; step < 60; step++) {
    const batch = extractTracksFromResponse(page, platform);
    for (const t of batch) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        all.push(t);
        if (all.length >= maxTracks) return all;
      }
    }
    const token = extractContinuationToken(page);
    if (!token || usedTokens.has(token)) break;
    usedTokens.add(token);
    page = await callYoutubei(ytSession, 'browse', { continuation: token });
  }
  const baseTs = Date.now();
  all.forEach((t, i) => {
    if (!t.addedAt) t.addedAt = baseTs - i * 1000;
  });
  return all;
}

function extractLibraryPlaylists(root) {
  const playlists = [];
  const seen = new Set();

  walkObjects(root, (obj) => {
    const r = obj.musicTwoRowItemRenderer;
    if (!r) return;
    const browseId = r.navigationEndpoint?.browseEndpoint?.browseId || '';
    if (!browseId || !browseId.startsWith('VL')) return;
    // System-Playlists (Liked Music, Episodes etc.) überspringen
    const rawId = browseId.slice(2);
    if (['LM', 'SE', 'SS', 'LL', 'WL'].includes(rawId) || seen.has(browseId)) return;
    seen.add(browseId);

    const name = runsToText(r.title?.runs) || 'Playlist';
    const cover = pickBestThumb(r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails);
    playlists.push({ id: rawId, browseId, name, cover });
  });

  return playlists;
}

async function fetchYouTubeProfile(ytSession) {
  try {
    const data = await callYoutubei(ytSession, 'account/account_menu', {});
    let name = '';
    let handle = '';
    let avatar = '';
    walkObjects(data, (obj) => {
      if (obj.activeAccountHeaderRenderer) {
        const hdr = obj.activeAccountHeaderRenderer;
        name = runsToText(hdr.accountName?.runs) || hdr.accountName?.simpleText || '';
        handle = runsToText(hdr.channelHandle?.runs) || hdr.channelHandle?.simpleText || '';
        avatar = pickBestThumb(hdr.accountPhoto?.thumbnails);
      }
    });
    if (name || handle) return { name: name || handle, handle, avatar };
  } catch (_) {}
  return null;
}

async function fetchYouTubeLibrary(ytSession, options = {}) {
  const platform = options.platform === 'ytmusic' ? 'ytmusic' : 'youtube';
  const doLikes = options.doLikes !== false;
  const doPlaylists = options.doPlaylists !== false;

  let likes = [];
  if (doLikes) {
    likes = await fetchBrowseTracks(ytSession, 'VLLM', platform, 3000);
    if (likes.length === 0) {
      likes = await fetchBrowseTracks(ytSession, 'FEmusic_liked_videos', platform, 3000);
    }
  }

  const playlists = [];
  if (doPlaylists) {
    const libPage = await callYoutubei(ytSession, 'browse', { browseId: 'FEmusic_liked_playlists' });
    const foundPlaylists = extractLibraryPlaylists(libPage);
    for (const pl of foundPlaylists.slice(0, 50)) {
      try {
        const tracks = await fetchBrowseTracks(ytSession, pl.browseId, platform, 2000);
        if (tracks.length > 0) {
          playlists.push({
            id: pl.id,
            name: pl.name,
            cover: pl.cover,
            tracks
          });
        }
      } catch (_) {}
    }
  }

  return { likes, playlists, warning: '' };
}

module.exports = {
  hasYouTubeSession,
  exportNetscapeCookies,
  fetchYouTubeProfile,
  fetchYouTubeLibrary
};