# Privacy

Vengeance Desktop is a local application. There is no Vengeance account, no server operated by the
project, and no analytics or crash reporting.

## What stays on your computer

Settings, the music library, playlists, cover art, lyrics and login tokens are stored in the
application data folder (`%APPDATA%\Vengeance`). Nothing in there is uploaded anywhere.

The app also runs a small web server on `127.0.0.1` so the interface can talk to the audio engine.
It is bound to localhost and is not reachable from the network.

## What leaves your computer

Only what is needed for the features you actually use:

- **Playback** - requests go to the streaming services you use (YouTube Music, SoundCloud) through
  their public endpoints.
- **Lyrics** - requests go to the lyrics providers enabled in the settings.
- **Last.fm** - only if you connect your account: scrobbles and your session token, which is stored
  locally.
- **Google sign-in** - only if you sign in, to fetch your playlists from YouTube Music.
- **Discord Rich Presence** - only if enabled: the track you are playing is shown on your own
  Discord profile.
- **Updates** - the app asks GitHub whether a newer release exists.

Third-party services apply their own privacy policies to the data they receive.

## What is never collected

No usage statistics, no device identifiers, no advertising IDs, no crash reports, no remote logging.
Diagnostics (`Ctrl+Shift+P`, log files) stay on your machine unless you send them yourself.

## Deleting your data

Delete `%APPDATA%\Vengeance`. That removes everything the app has stored.

## Contact

Questions or concerns: open an issue at
https://github.com/VengeanceUtilities/VengeanceDesktop/issues
