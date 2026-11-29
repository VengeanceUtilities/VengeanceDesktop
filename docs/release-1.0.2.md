## What's new

- **Smart Shuffle.** The shuffle button has three states now: off, shuffle, and Smart Shuffle,
  which picks tracks based on what you actually listen to.
- **New debug overlay** (`Ctrl+Shift+P`) showing frame rate, memory and quality. Handy when
  something feels slow - screenshots from it help a lot when reporting a problem.

## Fixed

- Fixed a crash on startup that hit some 1.0.1 installs.
- Fixed the sliders in Settings not moving (visualizer smoothness, sensitivity, TV karaoke size
  and others).
- Fixed the frame rate in the overlay showing your monitor's refresh rate instead of the real
  one, which made the app look busy while it was idle.

## Better

- Lower GPU load: 30 fps while the window is unfocused, nothing rendered while hidden or
  minimised.
- Cheaper blur and glow effects, so the interface stays smooth on weaker GPUs.
- Quality now adapts on its own: if the frame rate drops it reduces effects, and restores them
  when there is headroom again.

## Renamed

- Riff is now Vengeance. Your library and settings carry over on first start.

## Install

Download `vengeance-1.0.2-win-x64.exe`. Installed copies update themselves.
The build is not signed yet, so Windows shows an unknown publisher warning -
see `docs/install-windows.md`.

SHA-256: `8302D88DF5B69027FD599CFDCB80942C2B3820783C0A9B96E87A22E5ACA2BB08`
