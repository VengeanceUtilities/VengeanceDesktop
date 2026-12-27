<div align="center">

  <img src="assets/icon-512x512.png" alt="Vengeance Desktop Logo" width="120" style="border-radius: 26px;">

  # Vengeance Desktop

  **Liquid Glass Music Player for Windows — by [Vengeance Utilities](https://vengeanceutilities.de)**

  [![Version](https://img.shields.io/badge/VERSION-v1.3.0-9B7BFF?style=for-the-badge)](https://github.com/VengeanceUtilities/VengeanceDesktop/releases/latest)
  [![Platform](https://img.shields.io/badge/PLATFORM-WINDOWS%20x64-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/VengeanceUtilities/VengeanceDesktop/releases)
  [![Website](https://img.shields.io/badge/WEBSITE-vengeanceutilities.de-1EE89A?style=for-the-badge)](https://vengeanceutilities.de)
  [![Instagram](https://img.shields.io/badge/INSTAGRAM-@upperechelon.dev-E4405F?style=for-the-badge&logo=instagram&logoColor=white)](https://instagram.com/upperechelon.dev)
  [![Discord](https://img.shields.io/badge/DISCORD-JOIN%20SERVER-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/JKddehtTKT)
  [![License](https://img.shields.io/badge/License-GPL--3.0-blue?style=for-the-badge)](LICENSE)

  <br>

  <a href="https://github.com/VengeanceUtilities/VengeanceDesktop/releases/latest">
    <img src="https://img.shields.io/badge/Download-Latest%20Release-9B7BFF?style=for-the-badge&logo=windows&logoColor=white" height="42" alt="Download Vengeance Desktop" />
  </a>

</div>

---

## Highlights

- **Zero Telemetry & Zero Ads:** Everything runs locally with encrypted `.rfacc` portability and strict loopback security for core playback routes.
- **Liquid Glass & 3-Way Surface System:** Switch live between **Matte**, **Glossy**, and **Liquid Glass** surfaces across cards, overlays, and navigation.
- **Unified Vengeance Utilities Theme Presets:** Instant 1-tap theme parity with **Vengeance Player (Android)**:
  `Liquid Dark Purple` · `Crimson Night` · `AMOLED Pure` · `Dynamic Album Accent` · `Obsidian Emerald` · `Solar Amber`
- **Custom Audio DSP & Limiter:** Web Audio API pipeline with multi-band EQ, Bass Boost Exciter, Sub-Harmonic FX, Wide Stereo Matrix, Soft Limiter, BPM/Key detection, and smooth focus/idle throttling.
- **Gaming HUD 2.0 (`Ctrl+Shift+H`):** Focus-free, click-safe borderless game overlay with **3 live layouts** (`Pill`, `Standard`, `Streamer Strip` for OBS), right-click layout menu, hover controls, persistent coordinates, and **Auto-Hide on Pause**.
- **Compact Mini-Pill Mode:** Floating translucent mini player with artwork glow, track metadata, thin progress rail, playback controls, optional synced lyrics, and 1-tap restore to full player.
- **Vengeance Link (Opt-In LAN Remote & Handoff):** Built-in QR code & 6-digit PIN pairing over local Wi-Fi — control Desktop playback/volume/Gaming HUD and hand off tracks at their exact timestamp to/from **Vengeance Player** on Android without an account.

---

## Ecosystem Matrix (Vengeance Utilities)

| Feature | Vengeance Desktop (`v1.3.0`) | Vengeance Player Android (`5.4`) | Cross-Device |
| :--- | :---: | :---: | :---: |
| **Zero Telemetry & Ad-Free** | Yes | Yes | Yes |
| **Unified Vengeance Star Brand & Theme Presets (6 Presets)** | Yes | Yes | Yes |
| **Matte / Glossy / Liquid Glass Surface Switcher** | Yes | Yes | Yes |
| **Live Synced Lyrics & Ambient Beat Glow** | Yes | Yes | — |
| **Audio DSP / Quick-FX (Slowed+Reverb / Nightcore / EQ)** | Web Audio DSP | Media3 + PresetReverb Quick-FX | — |
| **Gaming HUD 2.0 (Pill / Standard / Streamer Strip)** | Yes | — | Remote Toggle |
| **Compact Mini-Pill Player** | Yes | Floating Pill Mini-Player | — |
| **Vengeance Link (QR + LAN Remote + 1-Tap Handoff)** | Host Server | Controller + Handoff Client | LAN (`38474`) |
| **Encrypted `.rfacc` Account & Theme Sync (`VACC v1`)** | Export / Import | Export / Import | File Sync |

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <img src="https://github.com/user-attachments/assets/33a1c3b1-25d5-4291-b93c-3107a101667f" width="100%" alt="Vengeance Desktop - Liked Songs & Liquid Glass UI" />
    </td>
    <td width="50%">
      <img src="https://github.com/user-attachments/assets/0be42c8a-1d0c-4237-8c12-0b6dabeb7119" width="100%" alt="Vengeance Desktop - Lyrics & Cover Stage" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="https://github.com/user-attachments/assets/024652cc-ec97-46e9-879b-4b05887b2514" width="100%" alt="Vengeance Desktop - Synced Lyrics View" />
    </td>
    <td width="50%">
      <img src="https://github.com/user-attachments/assets/e957dab8-c9f4-4205-a5a3-52238e3f09b9" width="100%" alt="Vengeance Desktop - Click-Through Gaming HUD" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="https://github.com/user-attachments/assets/148c1b9e-8d80-4201-9d4d-61cad0d7f9d0" width="100%" alt="Vengeance Desktop - Multi-Platform Playlist Import" />
    </td>
    <td width="50%">
      <img src="https://github.com/user-attachments/assets/ca221eb7-4bea-4ac4-b2d9-9cf26b6a259b" width="100%" alt="Vengeance Desktop - Settings & Integrations" />
    </td>
  </tr>
</table>

> *Tip: Updated screenshots for v1.3.0 (Compact Mini-Pill, Surface Switcher, Obsidian Emerald / Solar Amber & Vengeance Link QR) can be placed under `docs/screenshots/`.*

---

## Installation & SHA-256 Verification

1. Open the [Latest Release](https://github.com/VengeanceUtilities/VengeanceDesktop/releases/latest) page or [vengeanceutilities.de](https://vengeanceutilities.de).
2. Download `vengeance-1.3.0-win-x64.exe` (ignore `latest.yml` and `.blockmap` — those are auto-updater metadata files).
3. Verify the installer's SHA-256 checksum against the release notes before running:
   ```powershell
   Get-FileHash .\vengeance-1.3.0-win-x64.exe -Algorithm SHA256
   ```
   ```bash
   # Published SHA-256 checksums are attached per release in SHA256SUMS.txt
   ```
4. *(Optional)* On first launch, let the built-in setup fetch `yt-dlp` and `FFmpeg` for streaming extraction and audio conversion.

Installed copies update automatically through the built-in GitHub releases updater.

## Code signing

This project uses the [SignPath Foundation](https://signpath.org)'s free code signing programme for
open source projects. Unsigned test or pre-approval builds may show a Windows SmartScreen notice — see
[docs/install-windows.md](docs/install-windows.md) for verification steps.

## Privacy

Everything stays local on your machine with zero analytics or telemetry — see [PRIVACY.md](PRIVACY.md).

## Build from source

Requirements: **Node.js 22+**, **npm**, **Windows 10/11**.

```bash
git clone https://github.com/VengeanceUtilities/VengeanceDesktop.git
cd VengeanceDesktop
npm install
npm test             # run unit & security test suite
npm start            # run app in development
npm run dist         # build NSIS installer into dist/ + verify ASAR hashes
npm run verify:asar  # re-verify packed archive integrity
```

## Tech Stack

- **Core:** Electron, Node.js, HTML5 / CSS3 / Vanilla JS
- **Audio & DSP:** Web Audio API (Sub-Bass Exciter, Mid/Side Matrix, Soft Limiter, Beat/BPM/Key Analyzer)
- **Media Pipeline:** `yt-dlp`, `FFmpeg`, Loopback Streaming Proxy, Opt-In LAN Vengeance Link
- **Integrations:** Discord RPC (`Gateway` + `IPC`), Last.fm, Spotify / YouTube Music Import, `.rfacc` Encrypted Sync

---

## License

Vengeance Desktop is licensed under the **GNU General Public License v3.0** ([LICENSE](LICENSE)).

> Built by **UpperEchelon** · **Vengeance Utilities** ([vengeanceutilities.de](https://vengeanceutilities.de) · [@upperechelon.dev](https://instagram.com/upperechelon.dev))
>
> [![Discord](https://img.shields.io/badge/Discord-Join%20Server-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/JKddehtTKT)
