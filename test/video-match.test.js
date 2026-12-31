'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const videoMatch = require('../src/server/video-match');

test('stripTrackNoiseForVideo removes streaming tags while preserving song title words', () => {
  assert.equal(
    videoMatch.stripTrackNoiseForVideo('FE!N (feat. Playboi Carti) [Official Audio]', 'Travis Scott'),
    'FE!N'
  );
  assert.equal(
    videoMatch.stripTrackNoiseForVideo('Blinding Lights - Radio Edit', 'The Weeknd'),
    'Blinding Lights'
  );
  assert.equal(
    videoMatch.stripTrackNoiseForVideo('Travis Scott - 90210 (Bonus Track)', 'Travis Scott'),
    '90210'
  );
  assert.equal(
    videoMatch.stripTrackNoiseForVideo('Live And Let Die', 'Paul McCartney'),
    'Live And Let Die'
  );
});

test('isTopicChannelName strictly rejects - Topic auto uploads without rejecting real artist "Topic"', () => {
  assert.equal(videoMatch.isTopicChannelName('Drake - Topic'), true);
  assert.equal(videoMatch.isTopicChannelName('Various Artists - Topic'), true);
  assert.equal(videoMatch.isTopicChannelName('Topic'), false);
  assert.equal(videoMatch.isTopicChannelName('TopicVEVO'), false);
});

test('pickBestVideo rejects - Topic static audio and prefers Official Music Video even with intro skit length diff', () => {
  const candidates = [
    {
      id: 'topic123456',
      title: 'God\'s Plan',
      channel: 'Drake - Topic',
      duration: 199
    },
    {
      id: 'mv123456789',
      title: 'Drake - God\'s Plan (Official Video)',
      channel: 'DrakeVEVO',
      duration: 356 // +157s longer than 199s track due to intro/outro skit
    }
  ];

  const pick = videoMatch.pickBestVideo(candidates, 'God\'s Plan', 'Drake', 199);
  assert.ok(pick, 'Should find official music video despite >45s skit difference');
  assert.equal(pick.id, 'mv123456789');
});

test('pickBestVideo matches curator/director channels such as Lyrical Lemonade + Directed by', () => {
  const candidates = [
    {
      id: 'lyric111111',
      title: 'Lil Tecca - Ransom (Lyrics)',
      channel: 'Chill Tracks',
      duration: 132
    },
    {
      id: 'll222222222',
      title: 'Lil Tecca - Ransom (Directed by Cole Bennett)',
      channel: 'Lyrical Lemonade',
      duration: 145
    }
  ];

  const pick = videoMatch.pickBestVideo(candidates, 'Ransom (Bonus Track)', 'Lil Tecca', 131);
  assert.ok(pick);
  assert.equal(pick.id, 'll222222222');
});

test('conditional variants (Slowed, Nightcore, Remix, Acoustic) reject mismatched videos but match when track is that variant', () => {
  const slowed = {
    id: 'slow1111111',
    title: 'After Hours (Slowed + Reverb)',
    channel: 'Aesthetic Vibes',
    duration: 420
  };
  const liveTrack = {
    id: 'ac111111111',
    title: 'Creep (Acoustic) Official Video',
    channel: 'Radiohead',
    duration: 245
  };

  const rej = videoMatch.evaluateVideoCandidate(slowed.title, slowed.channel, slowed.duration, 'After Hours', 'The Weeknd', 361);
  assert.equal(rej.reject, true);

  const ok = videoMatch.evaluateVideoCandidate(liveTrack.title, liveTrack.channel, liveTrack.duration, 'Creep (Acoustic)', 'Radiohead', 240);
  assert.equal(ok.reject, false);
  assert.ok(ok.score >= 22);
});

test('extractYtMusicVideoCounterpartId returns OMV counterpart only for current sourceVideoId', () => {
  const mockNext = {
    contents: {
      singleColumnMusicWatchNextResultsRenderer: {
        tabbedRenderer: {
          watchNextTabbedResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  musicQueueRenderer: {
                    content: {
                      playlistPanelRenderer: {
                        contents: [
                          {
                            playlistPanelVideoWrapperRenderer: {
                              primaryRenderer: {
                                playlistPanelVideoRenderer: { videoId: 'OTHER_SONG1' }
                              },
                              counterpart: [{
                                counterpartRenderer: {
                                  playlistPanelVideoRenderer: {
                                    navigationEndpoint: {
                                      watchEndpoint: {
                                        videoId: 'WRONG_OMV01',
                                        watchEndpointMusicSupportedConfigs: {
                                          watchEndpointMusicConfig: { musicVideoType: 'MUSIC_VIDEO_TYPE_OMV' }
                                        }
                                      }
                                    }
                                  }
                                }
                              }]
                            }
                          },
                          {
                            playlistPanelVideoWrapperRenderer: {
                              primaryRenderer: {
                                playlistPanelVideoRenderer: { videoId: 'ATV_CURR_01' }
                              },
                              counterpart: [{
                                counterpartRenderer: {
                                  playlistPanelVideoRenderer: {
                                    navigationEndpoint: {
                                      watchEndpoint: {
                                        videoId: 'OMV_TARGET1',
                                        watchEndpointMusicSupportedConfigs: {
                                          watchEndpointMusicConfig: { musicVideoType: 'MUSIC_VIDEO_TYPE_OMV' }
                                        }
                                      }
                                    }
                                  }
                                }
                              }]
                            }
                          }
                        ]
                      }
                    }
                  }
                }
              }
            }]
          }
        }
      }
    }
  };

  assert.equal(videoMatch.extractYtMusicVideoCounterpartId(mockNext, 'ATV_CURR_01'), 'OMV_TARGET1');
  assert.equal(videoMatch.extractYtMusicVideoCounterpartId(mockNext, 'NON_MATCH01'), null);
});

test('filterManualSearchResults removes - Topic uploads while preserving ranked manual options', () => {
  const res = videoMatch.filterManualSearchResults([
    { id: 't1111111111', title: 'Song', channel: 'Artist - Topic', duration: 200 },
    { id: 'm2222222222', title: 'Artist - Song (Official Music Video)', channel: 'Artist', duration: 215 },
    { id: 'v3333333333', title: 'Artist - Song (Visualizer)', channel: 'Artist', duration: 202 }
  ], 'Song', 'Artist', 200);

  assert.equal(res.length, 2);
  assert.equal(res[0].id, 'm2222222222');
  assert.equal(res[0].isRecommended, true);
});
