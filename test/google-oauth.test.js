'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  GOOGLE_CLIENT_ID,
  GOOGLE_SCOPES,
  createCodeVerifier,
  createCodeChallenge,
  createOAuthState,
  createAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshAccessToken
} = require('../src/main/google-oauth');
const { fetchYouTubeLibrary } = require('../src/main/youtube-data');

test('Google OAuth creates a PKCE authorization request for the configured desktop client', () => {
  const verifier = createCodeVerifier();
  const challenge = createCodeChallenge(verifier);
  const state = createOAuthState();
  const authorizationUrl = new URL(createAuthorizationUrl({
    redirectUri: 'http://127.0.0.1:49152/oauth2callback',
    state,
    codeChallenge: challenge
  }));

  assert.equal(authorizationUrl.searchParams.get('client_id'), GOOGLE_CLIENT_ID);
  assert.equal(authorizationUrl.searchParams.get('redirect_uri'), 'http://127.0.0.1:49152/oauth2callback');
  assert.equal(authorizationUrl.searchParams.get('response_type'), 'code');
  assert.equal(authorizationUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorizationUrl.searchParams.get('code_challenge'), challenge);
  assert.equal(authorizationUrl.searchParams.get('state'), state);
  assert.equal(authorizationUrl.searchParams.get('access_type'), 'offline');
  assert.equal(authorizationUrl.searchParams.get('prompt'), 'select_account consent');
  assert.ok(GOOGLE_SCOPES.includes('https://www.googleapis.com/auth/youtube.readonly'));
  assert.equal(createCodeChallenge(verifier), crypto.createHash('sha256').update(verifier).digest('base64url'));
});

test('Google OAuth exchanges and refreshes tokens without a client secret', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options, body: new URLSearchParams(options.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600 })
    };
  };

  const exchanged = await exchangeAuthorizationCode({
    code: 'authorization-code',
    redirectUri: 'http://127.0.0.1:49152/oauth2callback',
    codeVerifier: 'verifier'
  }, fetchImpl);
  const refreshed = await refreshAccessToken('refresh-token', fetchImpl);

  assert.equal(exchanged.access_token, 'access-token');
  assert.equal(refreshed.refresh_token, 'refresh-token');
  assert.equal(requests[0].body.get('grant_type'), 'authorization_code');
  assert.equal(requests[0].body.get('code'), 'authorization-code');
  assert.equal(requests[0].body.get('code_verifier'), 'verifier');
  assert.equal(requests[0].body.get('client_id'), GOOGLE_CLIENT_ID);
  assert.equal(requests[0].body.has('client_secret'), false);
  assert.equal(requests[1].body.get('grant_type'), 'refresh_token');
  assert.equal(requests[1].body.get('refresh_token'), 'refresh-token');
});

test('YouTube library import paginates likes and playlists and adds video durations', async () => {
  const requests = [];
  const ytSession = {
    accessToken: 'test-oauth-token',
    cookies: {
      get: async ({ url }) => {
        if (url === 'https://www.youtube.com') return [{ name: 'SAPISID', value: 'test-sapisid' }];
        return [];
      }
    }
  };
  const fetchImpl = async (input, options) => {
    const url = new URL(input);
    requests.push({ url, options });

    if (url.hostname === 'music.youtube.com' && url.pathname === '/youtubei/v1/browse') {
      assert.equal(options.method, 'POST');
      assert.match(options.headers.Authorization, /^SAPISIDHASH \d+_[a-f0-9]{40}$/);
      assert.match(options.headers.Cookie, /SAPISID=test-sapisid/);
      const body = JSON.parse(options.body);

      if (body.browseId === 'VLLM') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            contents: {
              musicShelfRenderer: {
                contents: [{
                  musicResponsiveListItemRenderer: {
                    playlistItemData: { videoId: 'video-1' },
                    flexColumns: [
                      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'First' }] } } },
                      {
                        musicResponsiveListItemFlexColumnRenderer: {
                          text: {
                            runs: [{
                              text: 'Artist A',
                              navigationEndpoint: {
                                browseEndpoint: {
                                  browseEndpointContextSupportedConfigs: {
                                    browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' }
                                  }
                                }
                              }
                            }]
                          }
                        }
                      }
                    ],
                    thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://img/1' }] } } }
                  }
                }],
                continuations: [{ nextContinuationData: { continuation: 'likes-page-2' } }]
              }
            }
          })
        };
      }

      if (body.continuation === 'likes-page-2') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            continuationContents: {
              musicShelfContinuation: {
                contents: [{
                  musicResponsiveListItemRenderer: {
                    playlistItemData: { videoId: 'video-2' },
                    flexColumns: [
                      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Second' }] } } },
                      {
                        musicResponsiveListItemFlexColumnRenderer: {
                          text: {
                            runs: [{
                              text: 'Artist B',
                              navigationEndpoint: {
                                browseEndpoint: {
                                  browseEndpointContextSupportedConfigs: {
                                    browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' }
                                  }
                                }
                              }
                            }]
                          }
                        }
                      }
                    ],
                    thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://img/2' }] } } }
                  }
                }]
              }
            }
          })
        };
      }

      if (body.browseId === 'FEmusic_liked_playlists') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            contents: {
              gridRenderer: {
                items: [{
                  musicTwoRowItemRenderer: {
                    title: { runs: [{ text: 'My playlist' }] },
                    navigationEndpoint: { browseEndpoint: { browseId: 'VLPL_ONE' } },
                    thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://img/playlist' }] } } }
                  }
                }]
              }
            }
          })
        };
      }

      if (body.browseId === 'VLPL_ONE') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            contents: {
              musicPlaylistShelfRenderer: {
                contents: [{
                  musicResponsiveListItemRenderer: {
                    playlistItemData: { videoId: 'video-3' },
                    flexColumns: [
                      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Playlist track' }] } } },
                      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Artist C' }] } } }
                    ],
                    fixedColumns: [
                      { musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: '0:45' }] } } }
                    ]
                  }
                }]
              }
            }
          })
        };
      }
    }

    if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/videos')) {
      assert.equal(options.headers.Authorization, 'Bearer test-oauth-token');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            { id: 'video-1', contentDetails: { duration: 'PT3M14S' } },
            { id: 'video-2', contentDetails: { duration: 'PT1H2M3S' } }
          ]
        })
      };
    }

    throw new Error(`Unexpected request: ${url}`);
  };

  const result = await fetchYouTubeLibrary(ytSession, { platform: 'youtube', fetchImpl });

  assert.deepEqual(result.likes.map(track => [track.title, track.artist, track.duration]), [
    ['First', 'Artist A', 194],
    ['Second', 'Artist B', 3723]
  ]);
  assert.equal(result.likes[0].cover, 'https://img/1');
  assert.equal(result.likes[0].url, 'https://www.youtube.com/watch?v=video-1');
  assert.equal(result.playlists.length, 1);
  assert.equal(result.playlists[0].name, 'My playlist');
  assert.equal(result.playlists[0].cover, 'https://img/playlist');
  assert.equal(result.playlists[0].tracks[0].duration, 45);
  assert.ok(requests.some(({ url, options }) =>
    url.pathname === '/youtubei/v1/browse' && JSON.parse(options.body).continuation === 'likes-page-2'
  ));

  let calledWithoutCookie = false;
  await assert.rejects(
    () => fetchYouTubeLibrary({ accessToken: 'oauth-only' }, {
      platform: 'youtube',
      fetchImpl: async () => { calledWithoutCookie = true; throw new Error('should not fetch'); }
    }),
    /Sign in to Google/
  );
  assert.equal(calledWithoutCookie, false);
});
