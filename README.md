<div align="center">

<p align="center">
  <img src="https://github.com/VengeanceUtilities.png" alt="Vengeance Desktop Logo" width="120" style="border-radius: 50%;">
</p>

# ⚡ Vengeance Desktop

**Hybrid Music Streaming, Realtime DSP Engine & Liquid Glass UI for Windows**

[![Version](https://img.shields.io/github/v/release/VengeanceUtilities/VengeanceDesktop?style=for-the-badge&label=VERSION&color=purple)](https://github.com/VengeanceUtilities/VengeanceDesktop/releases/latest)
[![Platform](https://img.shields.io/badge/PLATFORM-WINDOWS%20x64-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/VengeanceUtilities/VengeanceDesktop/releases)
[![Website](https://img.shields.io/badge/WEBSITE-vengeanceutilities.de-blue?style=for-the-badge)](https://vengeanceutilities.de)
[![Instagram](https://img.shields.io/badge/INSTAGRAM-@upperechelon.dev-E4405F?style=for-the-badge&logo=instagram)](https://instagram.com/UpperEchelon.dev)
[![License](https://img.shields.io/badge/License-GPL--3.0-blue?style=for-the-badge)](LICENSE)

<br/>

<a href="https://github.com/VengeanceUtilities/VengeanceDesktop/releases/latest">
  <img src="https://img.shields.io/badge/Download-Latest%20Release-blue?style=for-the-badge&logo=windows&logoColor=white" height="42" alt="Download Vengeance Desktop" />
</a>

</div>

---

## Overview

**Vengeance Desktop** brings **YouTube Music**, **SoundCloud**, **Spotify playlists**, and your **local audio library** together in a single, ad-free desktop client. Built with Electron and a custom Web-Audio DSP pipeline, version **1.2.2** features a GPU-composited Liquid Glass UI with an animated moonlit sky backdrop, live BPM & musical key detection, a click-through Gaming HUD overlay, and built-in offline downloads with waveform trimming.

No account or subscription required. No tracking or telemetry. Never.

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://github.com/user-attachments/assets/33a1c3b1-25d5-4291-b93c-3107a101667f" width="100%" alt="Vengeance Desktop - Liked Songs & Liquid Glass UI" />
      <br />
      <sub><b>Liked Songs & Liquid Glass UI</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://github.com/user-attachments/assets/0be42c8a-1d0c-4237-8c12-0b6dabeb7119" width="100%" alt="Vengeance Desktop - Lyrics & Cover Stage" />
      <br />
      <sub><b>Lyrics & Cover Stage</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="https://github.com/user-attachments/assets/024652cc-ec97-46e9-879b-4b05887b2514" width="100%" alt="Vengeance Desktop - Synced Lyrics View" />
      <br />
      <sub><b>Synced Lyrics & TV Karaoke</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://github.com/user-attachments/assets/e957dab8-c9f4-4205-a5a3-52238e3f09b9" width="100%" alt="Vengeance Desktop - Click-Through Gaming HUD" />
      <br />
      <sub><b>Click-Through Gaming HUD</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="https://github.com/user-attachments/assets/148c1b9e-8d80-4201-9d4d-61cad0d7f9d0" width="100%" alt="Vengeance Desktop - Multi-Platform Playlist Import" />
      <br />
      <sub><b>Multi-Platform Playlist Import</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://github.com/user-attachments/assets/ca221eb7-4bea-4ac4-b2d9-9cf26b6a259b" width="100%" alt="Vengeance Desktop - Settings & Integrations" />
      <br />
      <sub><b>Settings & Integrations</b></sub>
    </td>
  </tr>
</table>

---

## What's inside

### Hybrid Streaming & Library Sync
- **Multi-Platform Playback:** Stream seamlessly from YouTube Music, YouTube, SoundCloud, and local audio files (`MP3`, `FLAC`, `WAV`, `OPUS`, `M4A`, `OGG`) in one unified app.
- **Playlist Import & Sync:** Import playlists from Spotify, YouTube / YouTube Music, SoundCloud, Apple Music, Deezer, Yandex Music, VK, and TikTok with background sync support.
- **Offline Cache & Downloads:** Built-in `yt-dlp` and `FFmpeg` export pipeline (`MP3`, `FLAC`, `M4A`, `OPUS`, `WAV`) with automatic cover art embedding, visual waveform trimmer, and optional audio FX bake-in.

### Realtime DSP & Audio Tools
- **Sub-Bass Harmonic Exciter:** Dedicated low-end harmonic generator with tunable frequency targets (`58 Hz Deep`, `70 Hz Crusher`, `88 Hz Punch`) and built-in soft limiter.
- **Mid/Side Stereo Widener & 10-Band EQ:** Real-time stereo stage control (`0%` Mono to `200%` Wide) alongside a 10-band equalizer and custom presets.
- **Live BPM & Key Analyzer:** Real-time FFT spectral flux and chroma analysis displaying live BPM and musical key directly in the player and HUD.
- **In-App Audio Output Switcher:** Switch output devices (speakers, headsets, virtual mixers, or Vengeance Audio Bridge) directly from the playbar without touching Windows settings.

### Liquid Glass UI & Gaming HUD
- **Click-Through Gaming HUD (`Ctrl+Shift+H`):** Focus-free floating overlay for borderless games with persistent saved position across restarts, hover playback controls, live progress bar, and BPM/Key badges.
- **Moonlit Sky & Specular Glass:** GPU-composited volumetric clouds, twinkling stars, 3D specular hover cards, animated MP4/WebM video covers, and full Light/Dark + dynamic accent theming.
- **Synced Lyrics & TV Karaoke:** Word-by-word and line-synced lyrics (LRCLIB, Genius, Musixmatch, KuGou, NetEase) with fullscreen karaoke mode.
- **Smart Shuffle:** three-state shuffle (off → shuffle → smart) that weights picks by what you actually listen to.
- **Background friendly:** 30 fps when the window is unfocused, nothing rendered when it is hidden, so leaving it open while gaming does not eat your GPU.
- **Discord Rich Presence & Customization:** Native Discord RPC with album art and timestamps, built-in Monaco CSS editor, plugin support, and live performance diagnostics (`Ctrl+Shift+D`).

---

## Installation

1. Open the [Latest Release](https://github.com/VengeanceUtilities/VengeanceDesktop/releases/latest) page.
2. Download `vengeance-<version>-win-x64.exe` (about 113 MB for version 1.2.2).
   Ignore `latest.yml` and the `.blockmap` — those are auto-updater metadata, not installers.
3. Run it. Windows SmartScreen warns about an unknown publisher because the build is not
   code-signed yet; [docs/install-windows.md](docs/install-windows.md) explains the
   "More info → Run anyway" path and how to verify the SHA-256.
4. *(Optional)* On first launch, let the built-in setup fetch `yt-dlp` and `FFmpeg` for
   downloads and audio conversion.

Installed copies update themselves through the built-in updater (GitHub releases channel).
Every release note lists the SHA-256 of the installer it ships.

## Code signing

This project uses the [SignPath Foundation](https://signpath.org)'s free code signing programme for
open source projects. Releases signed through it show **SignPath Foundation** as the publisher.
Builds published before the application was approved are unsigned, so Windows shows an unknown
publisher warning - see [docs/install-windows.md](docs/install-windows.md).

## Privacy

The app stores everything locally and sends no telemetry. What goes where is described in
[PRIVACY.md](PRIVACY.md).
## Build from source

Requirements: Node.js 22.12.0+, npm, Windows 10/11.

```bash
git clone https://github.com/VengeanceUtilities/VengeanceDesktop.git
cd VengeanceDesktop
npm install
npm start            # run in development
npm run dist         # build the NSIS installer into dist/
npm run verify:asar  # re-hash every file inside the packed archive
```

`npm run dist` verifies the generated `app.asar` and fails the build if a single file hash
does not match — a corrupted archive otherwise only surfaces as a crash on the user's machine.
## Tech Stack

- **Core:** Electron, Node.js, HTML5 / CSS3 / Vanilla JavaScript
- **Audio & DSP:** Web Audio API (Custom Sub-Bass Exciter, Mid/Side Matrix, Soft Limiter, FFT Analyzer)
- **Media Pipeline:** `yt-dlp`, `FFmpeg`, Local HTTP Streaming & Audio Proxy Server
- **Integrations:** Discord RPC, Spotify Web Session Sync, Monaco Editor

---

## License

Vengeance Desktop is free software under the **GNU General Public License v3.0** — see
[LICENSE](LICENSE). You can fork it, change it and redistribute it, as long as derivative
works stay under the same license and their source stays available.

The name **Vengeance** and the app icon are not covered by the license. If you ship a modified
build, please give it a different name so users do not confuse it with this project.

> Actively maintained and updated regularly. Found a bug or have a feature idea? Reach out on Discord or Instagram:
>
> [![Discord](https://img.shields.io/badge/Discord-Join%20Server-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/GCU3SU5fKH)