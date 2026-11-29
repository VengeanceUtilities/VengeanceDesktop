> **Do not download `latest.yml`.** That is auto-updater metadata.
> The installer is `vengeance-1.0.2-win-x64.exe` (~104 MB).

## Fixed

**Startup crash from 1.0.1.** The 1.0.1 build could die with `SyntaxError: Unexpected token ';'`
in the main process: the `app.asar` payload was shifted while packing, so `src/shared/platform.js`
ended up containing foreign code. The build now verifies all 4,769 file hashes inside the archive
and fails instead of shipping a broken bundle.

**Dead settings sliders.** A recursive `canvasDpr()` call threw `RangeError: Maximum call stack
size exceeded` during load. That aborted settings initialisation, which left visualizer smoothness,
sensitivity, TVK size and friends stuck on their previous values. Fixed at both call sites.

**Wrong frame rate in the HUD.** The counter measured the compositor refresh rate (165 Hz) instead
of the frame rate the app actually gets, so the 30 fps background cap was invisible and adaptive
quality never saw a slow frame. It is now measured through the frame wrapper.

**State reconciliation.** Electron does not always deliver a clean `visibilitychange`/`focus` on
startup. A renderer wrongly flagged as hidden could stall the entire animation/UI loop. The state
is now re-checked against reality once per second.

## Performance

- Renderer idles while the window is hidden or minimised instead of rendering.
- Unfocused: capped at 30 fps, mesh and ambient animations paused.
- Blur budget: hidden dialogs and closed dropdowns no longer allocate composite layers.
- `will-change` only on elements that actually animate (356 → 77 layers).
- Canvas DPR capped at 1.5 (halves pixel cost on HiDPI/4K).
- Adaptive quality instead of a manual performance mode: below 45 fps for 2 s it downshifts,
  above 57 fps for 10 s it goes back up.
- Debug HUD with **Ctrl+Shift+P**: fps, frame time, quality tier, heap, DOM nodes, blur layers
  and per-process CPU/RAM.

## Shuffle & branding

- Three-state shuffle button: off → shuffle → Smart Shuffle → off, including the sparkle
  animation in Smart mode.
- Riff is now Vengeance. Stored settings are migrated automatically on first start
  (`riff_*` → `vengeance_*`), nothing is lost.

## License

Vengeance Desktop is licensed under the **GNU GPL v3** as of this version (see `LICENSE`).
Forks and custom builds are welcome as long as they stay open and do not use the Vengeance
name for a closed product.

## Installation

The installer is not code-signed, so Windows shows an unknown publisher warning. Details and
the hash check are in `docs/install-windows.md` in this repository.

SHA-256 of the installer:

```
8302D88DF5B69027FD599CFDCB80942C2B3820783C0A9B96E87A22E5ACA2BB08  vengeance-1.0.2-win-x64.exe
```

Verify with `Get-FileHash .\vengeance-1.0.2-win-x64.exe -Algorithm SHA256`.
