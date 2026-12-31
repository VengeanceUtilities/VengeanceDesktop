'use strict';

(function initVengeanceDesktop() {
  if (!localStorage.getItem('vengeance_theme_initialized_v3')) {
    const defaults = {
      vengeance_theme_mode: 'dark',
      vengeance_theme_accent: '#9B7BFF',
      vengeance_theme_intensity: '86',
      vengeance_theme_brightness: '10',
      vengeance_amoled: '0',
      vengeance_active_theme_preset: 'liquid-dark-purple',
      vengeance_ui_alpha: '50',
      vengeance_panel_blur: '22',
      vengeance_wavy_progress: 'true',
      vengeance_adv_classic_sidebar: 'true',
      vengeance_adv_cover_bg: 'true',
      vengeance_cover_bg_brightness: '32',
      vengeance_app_icon: 'icon.png',
      vengeance_bar_wave: '1',
      vengeance_np_viz: '1',
      vengeance_viz_style: 'wave',
      vengeance_font: 'inter',
      vengeance_theme_initialized_v1: '1',
      vengeance_theme_initialized_v2: '1',
      vengeance_theme_initialized_v3: '1'
    };
    Object.entries(defaults).forEach(([k, v]) => localStorage.setItem(k, v));
  }

  document.title = 'Vengeance';

  const vState = {
    analyser: null,
    fallbackAnalyser: null,
    captureCtx: null,
    captureAttached: false,
    ctx: null,
    dspRack: null,
    bassLevel: 0,
    beatPunch: 0,
    bpm: 0,
    key: '',
    exciterPct: Math.max(0, Math.min(100, parseInt(localStorage.getItem('v_dsp_exciter') || '0', 10) || 0)),
    exciterFreq: Math.max(45, Math.min(110, parseInt(localStorage.getItem('v_dsp_exciter_freq') || '70', 10) || 70)),
    stereoWidthPct: Math.max(0, Math.min(200, parseInt(localStorage.getItem('v_dsp_width') || '100', 10) || 100)),
    hudEnabled: false,
    coverGlowEnabled: localStorage.getItem('vengeance_cover_beat_glow') !== '0',
    skyEnabled: localStorage.getItem('v_sky_enabled') !== '0',
    windowVisible: typeof document !== 'undefined' ? !document.hidden : true,
    windowFocused: (typeof document !== 'undefined' && typeof document.hasFocus === 'function') ? document.hasFocus() : true,
    theme: {
      isLight: false,
      accentRgb: [155, 123, 255],
      accentKey: ''
    },
    diag: {
      canvasDrawMs: 0,
      analyzerMs: 0,
      skyPausedReason: '',
      cloudSpritesReady: 0
    }
  };
  window.__vengeanceState = vState;

  function parseCssColorToRgb(str) {
    if (!str || typeof str !== 'string') return null;
    const s = str.trim();
    const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return [
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16)
      ];
    }
    const rgb = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (rgb) {
      return [
        Math.max(0, Math.min(255, Math.round(Number(rgb[1])))),
        Math.max(0, Math.min(255, Math.round(Number(rgb[2])))),
        Math.max(0, Math.min(255, Math.round(Number(rgb[3]))))
      ];
    }
    return null;
  }

  function relativeLuminance(rgb) {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  let onThemePaletteChanged = null;

  function detectAndSyncTheme() {
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);

    const rawAccent = rootStyle.getPropertyValue('--md-sys-color-primary').trim() || '#9b7bff';
    const accentRgb = parseCssColorToRgb(rawAccent) || [155, 123, 255];

    let isLight = document.body.classList.contains('light') ||
      document.body.classList.contains('theme-light') ||
      document.documentElement.classList.contains('light') ||
      document.documentElement.classList.contains('theme-light');

    if (!isLight) {
      const onSurfRgb = parseCssColorToRgb(rootStyle.getPropertyValue('--md-sys-color-on-surface').trim()) ||
        parseCssColorToRgb(bodyStyle.color);
      if (onSurfRgb && relativeLuminance(onSurfRgb) < 0.28) {
        isLight = true;
      }
    }

    const customBg = document.getElementById('custom-bg');
    const hasCustomWallpaper = Boolean(
      (customBg && customBg.style.backgroundImage && customBg.style.backgroundImage !== 'none') ||
      (customBg && customBg.querySelector('video, img'))
    );
    document.body.classList.toggle('v-has-custom-wallpaper', hasCustomWallpaper);
    document.body.classList.toggle('v-is-light', isLight);

    const accentLum = relativeLuminance(accentRgb);
    const onAccent = accentLum > 0.48 ? '#0e0d16' : '#ffffff';
    document.documentElement.style.setProperty('--v-on-accent', onAccent);

    const qKey = `${isLight ? 'L' : 'D'}:${accentRgb[0] >> 4},${accentRgb[1] >> 4},${accentRgb[2] >> 4}`;
    if (qKey !== vState.theme.accentKey) {
      vState.theme.isLight = isLight;
      vState.theme.accentRgb = accentRgb;
      vState.theme.accentKey = qKey;
      if (typeof onThemePaletteChanged === 'function') {
        onThemePaletteChanged();
      }
    }
  }

  function makeHarmonicCurve(samples = 4096) {
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      const shaped = Math.tanh(2.45 * x) + 0.22 * (x * x) - 0.14 * (x * x * x);
      curve[i] = Math.max(-1, Math.min(1, shaped));
    }
    return curve;
  }

  function makeSoftLimiterCurve(samples = 8192) {
    const curve = new Float32Array(samples);
    const thresh = 0.89;
    const ceil = 0.992;
    const head = ceil - thresh;
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      const ax = Math.abs(x);
      if (ax <= thresh) {
        curve[i] = x;
      } else {
        const y = thresh + head * Math.tanh((ax - thresh) / head);
        curve[i] = x < 0 ? -y : y;
      }
    }
    return curve;
  }

  function getOrCreateDspRack(ctx) {
    if (!ctx) return null;
    if (ctx.__vDspRack) return ctx.__vDspRack;

    const origConnect = AudioNode.prototype.__vOrigConnect || AudioNode.prototype.connect;

    const input = ctx.createGain();
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    input.channelInterpretation = 'speakers';

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.45;
    origConnect.call(input, analyser);

    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);

    const midL = ctx.createGain(); midL.gain.value = 0.5;
    const midR = ctx.createGain(); midR.gain.value = 0.5;
    const midSum = ctx.createGain();

    const sideL = ctx.createGain(); sideL.gain.value = 0.5;
    const sideR = ctx.createGain(); sideR.gain.value = -0.5;
    const sideSum = ctx.createGain();

    const sideWidth = ctx.createGain();
    const sideInvert = ctx.createGain(); sideInvert.gain.value = -1.0;

    const outL = ctx.createGain();
    const outR = ctx.createGain();

    origConnect.call(input, splitter);
    origConnect.call(splitter, midL, 0);
    origConnect.call(splitter, midR, 1);
    origConnect.call(midL, midSum);
    origConnect.call(midR, midSum);

    origConnect.call(splitter, sideL, 0);
    origConnect.call(splitter, sideR, 1);
    origConnect.call(sideL, sideSum);
    origConnect.call(sideR, sideSum);

    origConnect.call(sideSum, sideWidth);
    origConnect.call(sideWidth, sideInvert);

    origConnect.call(midSum, outL);
    origConnect.call(sideWidth, outL);
    origConnect.call(midSum, outR);
    origConnect.call(sideInvert, outR);

    const excLp = ctx.createBiquadFilter();
    excLp.type = 'lowpass';
    excLp.frequency.value = vState.exciterFreq;
    excLp.Q.value = 0.85;

    const excPreGain = ctx.createGain();
    excPreGain.gain.value = 2.6;

    const excShaper = ctx.createWaveShaper();
    excShaper.curve = makeHarmonicCurve();
    excShaper.oversample = '2x';

    const excDcBlock = ctx.createBiquadFilter();
    excDcBlock.type = 'highpass';
    excDcBlock.frequency.value = 34;
    excDcBlock.Q.value = 0.707;

    const excToneLp = ctx.createBiquadFilter();
    excToneLp.type = 'lowpass';
    excToneLp.frequency.value = 225;
    excToneLp.Q.value = 0.707;

    const excMix = ctx.createGain();

    origConnect.call(midSum, excLp);
    origConnect.call(excLp, excPreGain);
    origConnect.call(excPreGain, excShaper);
    origConnect.call(excShaper, excDcBlock);
    origConnect.call(excDcBlock, excToneLp);
    origConnect.call(excToneLp, excMix);
    origConnect.call(excMix, outL);
    origConnect.call(excMix, outR);

    const limiter = ctx.createWaveShaper();
    limiter.curve = makeSoftLimiterCurve();
    limiter.oversample = 'none';
    limiter.__vDspBypass = true;

    origConnect.call(outL, merger, 0, 0);
    origConnect.call(outR, merger, 0, 1);
    origConnect.call(merger, limiter);
    origConnect.call(limiter, ctx.destination);

    const rack = {
      ctx,
      input,
      analyser,
      sideWidth,
      excLp,
      excMix,
      limiter,
      applyParams() {
        const now = ctx.currentTime;
        const w = Math.max(0, Math.min(2, vState.stereoWidthPct / 100));
        const exc = Math.max(0, Math.min(1, vState.exciterPct / 100));
        const mixGain = exc > 0.01 ? (0.08 + exc * exc * 0.64) : 0;
        try {
          sideWidth.gain.setTargetAtTime(w, now, 0.02);
          excLp.frequency.setTargetAtTime(vState.exciterFreq, now, 0.025);
          excMix.gain.setTargetAtTime(mixGain, now, 0.02);
        } catch (_) {
          sideWidth.gain.value = w;
          excLp.frequency.value = vState.exciterFreq;
          excMix.gain.value = mixGain;
        }
      }
    };

    rack.applyParams();
    ctx.__vDspRack = rack;
    vState.ctx = ctx;
    vState.analyser = analyser;
    vState.dspRack = rack;
    return rack;
  }

  (function installAudioDestinationHook() {
    if (AudioNode.prototype.__vPatched) return;
    const origConnect = AudioNode.prototype.connect;
    const origDisconnect = AudioNode.prototype.disconnect;
    AudioNode.prototype.__vOrigConnect = origConnect;
    AudioNode.prototype.__vPatched = true;

    AudioNode.prototype.connect = function patchedConnect(dest, ...rest) {
      if (!this.__vDspBypass && dest && this.context && dest === this.context.destination) {
        const rack = getOrCreateDspRack(this.context);
        if (rack) {
          origConnect.call(this, rack.input, ...rest);
          return dest;
        }
      }
      return origConnect.call(this, dest, ...rest);
    };

    AudioNode.prototype.disconnect = function patchedDisconnect(dest, ...rest) {
      if (!this.__vDspBypass && dest && this.context && dest === this.context.destination && this.context.__vDspRack) {
        try {
          return origDisconnect.call(this, this.context.__vDspRack.input, ...rest);
        } catch (_) {
          return;
        }
      }
      return origDisconnect.call(this, dest, ...rest);
    };

    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC && AC.prototype && !AC.prototype.__vAnalyserPatched) {
      const origCreateAnalyser = AC.prototype.createAnalyser;
      AC.prototype.__vAnalyserPatched = true;
      AC.prototype.createAnalyser = function patchedCreateAnalyser(...args) {
        const node = origCreateAnalyser.apply(this, args);
        if (!vState.fallbackAnalyser) vState.fallbackAnalyser = node;
        return node;
      };
    }
  })();

  function ensureCaptureStreamAnalyser(audio) {
    if (vState.fallbackAnalyser) return vState.fallbackAnalyser;
    if (!audio || vState.captureAttached) return null;
    const captureFn = audio.captureStream || audio.mozCaptureStream;
    if (typeof captureFn !== 'function') return null;
    try {
      const stream = captureFn.call(audio);
      if (!stream || !stream.getAudioTracks || !stream.getAudioTracks().length) return null;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      const capCtx = new AC();
      const src = capCtx.createMediaStreamSource(stream);
      const analyser = capCtx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.45;
      src.connect(analyser);
      vState.captureCtx = capCtx;
      vState.fallbackAnalyser = analyser;
      vState.captureAttached = true;
      return analyser;
    } catch (_) {
      return null;
    }
  }

  const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  const analyzerEngine = {
    freqData: null,
    prevFluxBins: null,
    binPitchMap: null,
    mappedSampleRate: 0,
    chroma: new Float64Array(12),
    chromaFrames: 0,
    lastChromaTick: 0,
    lastEstimateTick: 0,
    lastFluxSlotMs: 0,
    fluxBuf: new Float32Array(240),
    fluxPos: 0,
    fluxCount: 0,
    bpmHistory: [],
    bassAvg: 0.15,
    lastTrackSig: '',

    reset() {
      this.chroma.fill(0);
      this.chromaFrames = 0;
      this.fluxBuf.fill(0);
      this.fluxPos = 0;
      this.fluxCount = 0;
      this.bpmHistory.length = 0;
      vState.bpm = 0;
      vState.key = '';
      updateBpmKeyUI();
    },

    ensureMaps(analyser) {
      const n = analyser.frequencyBinCount;
      if (!this.freqData || this.freqData.length !== n) {
        this.freqData = new Uint8Array(n);
        this.prevFluxBins = new Float32Array(96);
      }
      const sr = analyser.context.sampleRate || 48000;
      if (this.mappedSampleRate !== sr || !this.binPitchMap) {
        this.mappedSampleRate = sr;
        const binHz = sr / analyser.fftSize;
        this.binPitchMap = new Int8Array(n).fill(-1);
        for (let b = 3; b < n; b++) {
          const f = b * binHz;
          if (f < 65 || f > 2100) continue;
          const midi = 69 + 12 * Math.log2(f / 440);
          const nearest = Math.round(midi);
          if (Math.abs(midi - nearest) <= 0.34) {
            this.binPitchMap[b] = ((nearest % 12) + 12) % 12;
          }
        }
      }
    },

    estimateKey() {
      if (this.chromaFrames < 14) return '';
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += this.chroma[i];
      if (sum <= 0.001) return '';

      const norm = new Float64Array(12);
      let meanX = 0;
      for (let i = 0; i < 12; i++) {
        norm[i] = this.chroma[i] / sum;
        meanX += norm[i];
      }
      meanX /= 12;

      const corr = (profile, shift) => {
        let meanY = 0;
        for (let i = 0; i < 12; i++) meanY += profile[i];
        meanY /= 12;
        let num = 0, denX = 0, denY = 0;
        for (let i = 0; i < 12; i++) {
          const dx = norm[(i + shift) % 12] - meanX;
          const dy = profile[i] - meanY;
          num += dx * dy;
          denX += dx * dx;
          denY += dy * dy;
        }
        return (denX > 0 && denY > 0) ? (num / Math.sqrt(denX * denY)) : -1;
      };

      let bestScore = -2;
      let bestLabel = '';
      for (let root = 0; root < 12; root++) {
        const maj = corr(MAJOR_PROFILE, root);
        if (maj > bestScore) { bestScore = maj; bestLabel = NOTE_NAMES[root]; }
        const min = corr(MINOR_PROFILE, root);
        if (min > bestScore) { bestScore = min; bestLabel = NOTE_NAMES[root] + 'm'; }
      }
      return bestScore > 0.36 ? bestLabel : '';
    },

    estimateBpm() {
      const count = Math.min(this.fluxCount, this.fluxBuf.length);
      if (count < 90) return 0;

      const seq = new Float32Array(count);
      const start = (this.fluxPos - count + this.fluxBuf.length) % this.fluxBuf.length;
      let mean = 0;
      for (let i = 0; i < count; i++) {
        const v = this.fluxBuf[(start + i) % this.fluxBuf.length];
        seq[i] = v;
        mean += v;
      }
      mean /= count;

      let energy = 0;
      for (let i = 0; i < count; i++) {
        const d = Math.max(0, seq[i] - mean * 1.05);
        seq[i] = d;
        energy += d * d;
      }
      if (energy < 1e-4) return 0;

      const minLag = 12;
      const maxLag = 33;
      const ac = new Float32Array(maxLag + 2);
      let bestLag = -1;
      let bestScore = 0;

      for (let lag = minLag; lag <= maxLag; lag++) {
        let s = 0;
        const n = count - lag;
        for (let i = 0; i < n; i++) s += seq[i] * seq[i + lag];
        const normalized = s / n;
        const candBpm = 2400 / lag;
        const gauss = Math.exp(-Math.pow((candBpm - 134) / 48, 2));
        const score = normalized * (0.78 + 0.22 * gauss);
        ac[lag] = score;
        if (score > bestScore) {
          bestScore = score;
          bestLag = lag;
        }
      }

      if (bestLag < minLag || bestScore <= 0) return 0;

      let refinedLag = bestLag;
      if (bestLag > minLag && bestLag < maxLag) {
        const y0 = ac[bestLag - 1], y1 = ac[bestLag], y2 = ac[bestLag + 1];
        const denom = (y0 - 2 * y1 + y2);
        if (Math.abs(denom) > 1e-9) {
          const delta = 0.5 * (y0 - y2) / denom;
          if (Math.abs(delta) < 0.75) refinedLag = bestLag + delta;
        }
      }

      let bpm = Math.round(2400 / refinedLag);
      while (bpm < 76) bpm *= 2;
      while (bpm > 192) bpm = Math.round(bpm / 2);

      this.bpmHistory.push(bpm);
      if (this.bpmHistory.length > 7) this.bpmHistory.shift();
      const sorted = this.bpmHistory.slice().sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    },

    tick() {
      const t0 = performance.now();
      const audio = document.getElementById('native-audio');
      const isPlaying = Boolean(audio && !audio.paused && audio.readyState >= 2);

      const curTrack = window.state?.currentTrack;
      const sig = curTrack ? `${curTrack.id || ''}::${curTrack.title || ''}::${curTrack.artist || ''}` : '';
      if (sig !== this.lastTrackSig) {
        this.lastTrackSig = sig;
        this.reset();
      }

      let analyser = vState.analyser || window.audioEngine?.analyserNode || window.audioEngine?.analyser || vState.fallbackAnalyser || null;
      if (isPlaying && !analyser) {
        analyser = ensureCaptureStreamAnalyser(audio);
      }
      if (analyser && analyser.context && analyser.context.state === 'suspended') {
        analyser.context.resume().catch(() => {});
      }
      if (!isPlaying || !analyser) {
        vState.bassLevel *= 0.84;
        vState.beatPunch *= 0.80;
        if (vState.bassLevel < 0.004) vState.bassLevel = 0;
        if (vState.beatPunch < 0.004) vState.beatPunch = 0;
        vState.diag.analyzerMs = 0;
        return;
      }

      this.ensureMaps(analyser);
      analyser.getByteFrequencyData(this.freqData);

      const sr = analyser.context.sampleRate || 48000;
      const binHz = sr / analyser.fftSize;

      const subStart = Math.max(1, Math.floor(28 / binHz));
      const subEnd = Math.min(this.freqData.length - 1, Math.ceil(98 / binHz));
      let subSum = 0;
      for (let b = subStart; b <= subEnd; b++) subSum += this.freqData[b];
      const rawBass = Math.min(1, subSum / Math.max(1, (subEnd - subStart + 1) * 235));
      const shapedBass = Math.pow(rawBass, 1.35);

      vState.bassLevel = shapedBass > vState.bassLevel
        ? (vState.bassLevel * 0.45 + shapedBass * 0.55)
        : (vState.bassLevel * 0.86);

      this.bassAvg = this.bassAvg * 0.94 + shapedBass * 0.06;
      const delta = Math.max(0, shapedBass - this.bassAvg * 1.18);
      vState.beatPunch = delta > 0.08
        ? Math.min(1, Math.max(vState.beatPunch, delta * 3.0))
        : (vState.beatPunch * 0.82);

      if (vState.coverGlowEnabled) {
        const dotScale = (0.92 + vState.beatPunch * 0.55).toFixed(2);
        const rpDot = document.getElementById('v-rp-bpm-dot');
        if (rpDot) rpDot.style.transform = `scale(${dotScale})`;
        const tvDot = document.getElementById('v-tv-bpm-dot');
        if (tvDot) tvDot.style.transform = `scale(${dotScale})`;

        const combinedBass = Math.min(1, vState.bassLevel * 0.72 + vState.beatPunch * 0.45);
        if (Math.abs(combinedBass - (this._lastBassCss || 0)) >= 0.015 || (combinedBass === 0 && (this._lastBassCss || 0) !== 0)) {
          this._lastBassCss = combinedBass;
          document.documentElement.style.setProperty('--v-cover-bass', combinedBass.toFixed(3));
        }
      } else if ((this._lastBassCss || 0) !== 0) {
        this._lastBassCss = 0;
        document.documentElement.style.setProperty('--v-cover-bass', '0');
      }

      if (t0 - this.lastFluxSlotMs >= 24) {
        this.lastFluxSlotMs = t0;
        let flux = 0;
        const maxFluxBin = Math.min(90, this.freqData.length);
        for (let b = 1; b < maxFluxBin; b++) {
          const val = this.freqData[b] / 255;
          const diff = val - this.prevFluxBins[b];
          if (diff > 0) flux += diff * (b < 14 ? 1.85 : 0.7);
          this.prevFluxBins[b] = val;
        }
        this.fluxBuf[this.fluxPos] = flux;
        this.fluxPos = (this.fluxPos + 1) % this.fluxBuf.length;
        this.fluxCount++;
      }

      if (t0 - this.lastChromaTick >= 120) {
        this.lastChromaTick = t0;
        for (let i = 0; i < 12; i++) this.chroma[i] *= 0.965;
        let frameEnergy = 0;
        const maxBin = Math.min(this.binPitchMap.length, Math.ceil(2100 / binHz));
        for (let b = 3; b < maxBin; b++) {
          const pc = this.binPitchMap[b];
          if (pc < 0) continue;
          const v = this.freqData[b];
          if (v > 34) {
            const p = Math.pow((v - 34) / 221, 2.1);
            this.chroma[pc] += p;
            frameEnergy += p;
          }
        }
        if (frameEnergy > 0.15) this.chromaFrames++;
      }

      if (t0 - this.lastEstimateTick >= 1500) {
        this.lastEstimateTick = t0;
        const nextBpm = this.estimateBpm();
        const nextKey = this.estimateKey();
        let changed = false;
        if (nextBpm > 0 && nextBpm !== vState.bpm) { vState.bpm = nextBpm; changed = true; }
        if (nextKey && nextKey !== vState.key) { vState.key = nextKey; changed = true; }
        if (changed) {
          updateBpmKeyUI();
          pushGamingHudUpdate();
        }
      }

      vState.diag.analyzerMs = performance.now() - t0;
    }
  };

  function updateBpmKeyUI() {
    const bpmText = vState.bpm > 0 ? `${vState.bpm} BPM` : '-- BPM';
    const keyText = vState.key || '--';
    ['vengeance-rp-analysis', 'vengeance-tv-analysis'].forEach((id) => {
      const pill = document.getElementById(id);
      if (!pill) return;
      const bpmEl = pill.querySelector('.v-bpm-val');
      const keyEl = pill.querySelector('.v-key-val');
      if (bpmEl) bpmEl.textContent = bpmText;
      if (keyEl) keyEl.textContent = keyText;
      pill.classList.toggle('has-data', vState.bpm > 0 || Boolean(vState.key));
    });
  }

  function startMoonlitSky() {
    const oldCanvas = document.getElementById('particles-bg-canvas');
    if (oldCanvas) oldCanvas.classList.add('hidden');

    let skyRoot = document.getElementById('vengeance-sky-layer');
    if (!skyRoot) {
      skyRoot = document.createElement('div');
      skyRoot.id = 'vengeance-sky-layer';
      skyRoot.className = 'vengeance-sky-layer';
      skyRoot.innerHTML = `
        <div class="v-sky-stars layer-a" id="v-sky-stars-a"></div>
        <div class="v-sky-stars layer-b" id="v-sky-stars-b"></div>
        <div class="v-sky-moon" id="v-sky-moon"></div>
        <div class="v-sky-cloud-band band-0" id="v-sky-band-0"><div class="v-sky-cloud-tile"></div><div class="v-sky-cloud-tile"></div></div>
        <div class="v-sky-cloud-band band-1" id="v-sky-band-1"><div class="v-sky-cloud-tile"></div><div class="v-sky-cloud-tile"></div></div>
        <div class="v-sky-cloud-band band-2" id="v-sky-band-2"><div class="v-sky-cloud-tile"></div><div class="v-sky-cloud-tile"></div></div>
      `;
      document.body.insertBefore(skyRoot, document.body.firstChild);
    }

    function hash2(ix, iy, seed) {
      let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
      n = (n ^ (n >>> 13)) >>> 0;
      n = Math.imul(n, 1274126177) >>> 0;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    }

    function valueNoise(x, y, seed) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const a = hash2(ix, iy, seed);
      const b = hash2(ix + 1, iy, seed);
      const c = hash2(ix, iy + 1, seed);
      const d = hash2(ix + 1, iy + 1, seed);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    }

    function fbm(x, y, seed, octaves = 5) {
      let val = 0;
      let amp = 0.5;
      let freq = 1;
      for (let o = 0; o < octaves; o++) {
        val += amp * valueNoise(x * freq, y * freq, seed + o * 37);
        freq *= 2.08;
        amp *= 0.5;
      }
      return val;
    }

    function bakeStarLayerDataUrl(seed) {
      const w = 1280, h = 720;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const c = off.getContext('2d');
      for (let i = 0; i < 85; i++) {
        const x = hash2(i, 1, seed) * w;
        const y = hash2(i, 2, seed) * h * 0.84;
        const r = 0.55 + hash2(i, 3, seed) * 1.15;
        const a = 0.35 + hash2(i, 4, seed) * 0.6;
        const warm = hash2(i, 5, seed) > 0.68;
        c.fillStyle = warm ? `rgba(255, 244, 224, ${a.toFixed(2)})` : `rgba(226, 236, 255, ${a.toFixed(2)})`;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
      return off.toDataURL('image/png');
    }

    const starsA = document.getElementById('v-sky-stars-a');
    const starsB = document.getElementById('v-sky-stars-b');
    if (starsA && !starsA.dataset.baked) {
      starsA.dataset.baked = '1';
      starsA.style.backgroundImage = `url(${bakeStarLayerDataUrl(301)})`;
    }
    if (starsB && !starsB.dataset.baked) {
      starsB.dataset.baked = '1';
      starsB.style.backgroundImage = `url(${bakeStarLayerDataUrl(709)})`;
    }

    function bakeCloudDataUrl(seed, variant, isLight, accentRgb) {
      const w = variant === 'wisp' ? 320 : 384;
      const h = variant === 'wisp' ? 128 : 176;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      const img = octx.createImageData(w, h);
      const data = img.data;

      const lobeCount = variant === 'wisp' ? 5 : 9;
      const lobes = [];
      for (let i = 0; i < lobeCount; i++) {
        const t = lobeCount > 1 ? i / (lobeCount - 1) : 0.5;
        const arch = Math.sin(t * Math.PI);
        const jx = (hash2(i, 1, seed) - 0.5) * 0.10;
        const jy = (hash2(i, 2, seed) - 0.5) * 0.14;
        lobes.push({
          cx: w * (0.14 + t * 0.72 + jx),
          cy: h * (variant === 'wisp' ? (0.54 + jy * 0.6) : (0.64 - arch * 0.24 + jy)),
          rx: w * (variant === 'wisp' ? (0.14 + arch * 0.08) : (0.10 + arch * 0.09 + hash2(i, 3, seed) * 0.04)),
          ry: h * (variant === 'wisp' ? (0.18 + arch * 0.09) : (0.18 + arch * 0.20 + hash2(i, 4, seed) * 0.06))
        });
      }

      const density = new Float32Array(w * h);
      const baseFreqX = variant === 'wisp' ? 0.024 : 0.031;
      const baseFreqY = variant === 'wisp' ? 0.040 : 0.036;

      for (let y = 0; y < h; y++) {
        const ny = y / h;
        const edgeY = Math.min(1, ny * 5.2) * Math.min(1, (1 - ny) * 3.8);
        for (let x = 0; x < w; x++) {
          const nx = x / w;
          const border = Math.min(1, Math.min(nx * 5.5, (1 - nx) * 5.5)) * edgeY;
          if (border <= 0.005) continue;

          let env = 0;
          for (let l = 0; l < lobeCount; l++) {
            const lb = lobes[l];
            const dx = (x - lb.cx) / lb.rx;
            const dy = (y - lb.cy) / lb.ry;
            const d2 = dx * dx + dy * dy;
            if (d2 < 1.0) {
              const s = 1.0 - d2;
              env += s * s * 0.72;
            }
          }
          if (env < 0.03) continue;
          env = Math.min(1.15, env);

          const sx = x * baseFreqX + seed * 4.1;
          const sy = y * baseFreqY + seed * 2.3;
          const wx = (valueNoise(sx * 0.85, sy * 0.85, seed + 101) - 0.5) * 1.45;
          const wy = (valueNoise(sx * 0.85 + 7.1, sy * 0.85 + 3.4, seed + 211) - 0.5) * 1.15;

          const n = fbm(sx + wx, sy + wy, seed, 5);
          const eroded = (env * 0.92 + (n - 0.48) * 1.18) * border;
          if (eroded > 0.18) {
            density[y * w + x] = Math.min(1, (eroded - 0.18) / 0.58);
          }
        }
      }

      const [ar, ag, ab] = accentRgb || [155, 123, 255];
      const marchSteps = 6;
      const stepY = variant === 'wisp' ? 3 : 4;

      for (let y = 0; y < h; y++) {
        const ny = y / h;
        for (let x = 0; x < w; x++) {
          const d = density[y * w + x];
          if (d <= 0.005) continue;

          let opticalDepth = 0;
          for (let s = 1; s <= marchSteps; s++) {
            const sy = y - s * stepY;
            if (sy < 0) break;
            opticalDepth += density[sy * w + x] * (0.48 / s);
          }

          const directLight = Math.exp(-opticalDepth * 2.25);
          const silverLining = (1 - Math.exp(-d * 3.2)) * directLight * (0.72 + (1 - ny) * 0.55);
          const lit = Math.min(1, Math.pow(silverLining, 1.05));

          let r, g, b, alpha;
          if (isLight) {
            const shR = 192 * 0.86 + ar * 0.14;
            const shG = 202 * 0.86 + ag * 0.14;
            const shB = 220 * 0.86 + ab * 0.14;
            r = shR + lit * (255 - shR);
            g = shG + lit * (255 - shG);
            b = shB + lit * (255 - shB);
            alpha = Math.pow(d, 0.86) * (variant === 'wisp' ? 145 : 200);
          } else {
            const darkR = 24 + ar * 0.08;
            const darkG = 22 + ag * 0.08;
            const darkB = 34 + ab * 0.10;
            const rimR = 236 * 0.84 + ar * 0.16;
            const rimG = 222 * 0.84 + ag * 0.16;
            const rimB = 206 * 0.84 + ab * 0.16;
            const mix = Math.min(1, Math.pow(lit, 0.58) * 0.44 + Math.pow(lit, 1.35) * 0.78);
            r = darkR + mix * (rimR - darkR);
            g = darkG + mix * (rimG - darkG);
            b = darkB + mix * (rimB - darkB);
            alpha = Math.pow(d, 0.86) * (variant === 'wisp' ? 160 : 226);
          }

          const idx = (y * w + x) * 4;
          data[idx] = Math.min(255, Math.max(0, Math.round(r)));
          data[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
          data[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
          data[idx + 3] = Math.min(255, Math.max(0, Math.round(alpha)));
        }
      }

      octx.putImageData(img, 0, 0);
      return off.toDataURL('image/png');
    }

    const spriteConfigs = [
      { seed: 17, variant: 'cumulus' },
      { seed: 43, variant: 'cumulus' },
      { seed: 79, variant: 'cumulus' },
      { seed: 113, variant: 'wisp' },
      { seed: 157, variant: 'wisp' }
    ];

    const bandLayouts = [
      [
        { s: 3, x: 6, y: 10, w: 26, o: 0.42 },
        { s: 4, x: 38, y: 18, w: 28, o: 0.36 },
        { s: 3, x: 70, y: 8, w: 25, o: 0.40 }
      ],
      [
        { s: 0, x: 4, y: 34, w: 30, o: 0.58 },
        { s: 1, x: 34, y: 44, w: 32, o: 0.54 },
        { s: 2, x: 66, y: 32, w: 31, o: 0.58 }
      ],
      [
        { s: 1, x: 2, y: 66, w: 38, o: 0.80 },
        { s: 2, x: 28, y: 72, w: 40, o: 0.78 },
        { s: 0, x: 56, y: 64, w: 39, o: 0.82 },
        { s: 1, x: 82, y: 70, w: 36, o: 0.76 }
      ]
    ];

    let bakeGeneration = 0;

    function populateCloudBands(urls) {
      bandLayouts.forEach((items, bandIdx) => {
        const band = document.getElementById(`v-sky-band-${bandIdx}`);
        if (!band) return;
        band.querySelectorAll('.v-sky-cloud-tile').forEach((tile) => {
          tile.innerHTML = '';
          const frag = document.createDocumentFragment();
          const addImg = (item, leftPct) => {
            const img = document.createElement('img');
            img.className = 'v-sky-cloud';
            img.alt = '';
            img.draggable = false;
            img.src = urls[item.s];
            img.style.left = `${leftPct}%`;
            img.style.top = `${item.y}%`;
            img.style.width = `${item.w}%`;
            img.style.opacity = String(item.o);
            frag.appendChild(img);
          };
          items.forEach((item) => {
            addImg(item, item.x);
            if (item.x + item.w > 100) addImg(item, item.x - 100);
          });
          tile.appendChild(frag);
        });
      });
    }

    function rebuildCloudSpritesAsync() {
      const gen = ++bakeGeneration;
      const isLight = vState.theme.isLight;
      const accentRgb = vState.theme.accentRgb.slice();
      const urls = new Array(spriteConfigs.length);
      let idx = 0;

      function step() {
        if (gen !== bakeGeneration) return;
        const cfg = spriteConfigs[idx];
        urls[idx] = bakeCloudDataUrl(cfg.seed, cfg.variant, isLight, accentRgb);
        vState.diag.cloudSpritesReady = idx + 1;
        idx++;
        if (idx < spriteConfigs.length) {
          setTimeout(step, 35);
        } else {
          populateCloudBands(urls);
        }
      }
      setTimeout(step, 40);
    }

    onThemePaletteChanged = rebuildCloudSpritesAsync;

    let analyzerIntervalId = null;

    function resetAnalyzerVisuals() {
      vState.bassLevel = 0;
      vState.beatPunch = 0;
      vState.diag.analyzerMs = 0;
      analyzerEngine._lastBassCss = 0;
      document.documentElement.style.setProperty('--v-cover-bass', '0');
      const rpDot = document.getElementById('v-rp-bpm-dot');
      if (rpDot) rpDot.style.transform = 'scale(1)';
      const tvDot = document.getElementById('v-tv-bpm-dot');
      if (tvDot) tvDot.style.transform = 'scale(1)';
    }

    function syncAnalyzerLoop() {
      const audio = document.getElementById('native-audio');
      const isPlayingAudio = Boolean(audio && !audio.paused && !audio.ended);
      const perfMode = document.body.classList.contains('perf');
      const needsAnalyzer = Boolean(vState.coverGlowEnabled || vState.hudEnabled);
      const shouldRun = Boolean(
        vState.windowVisible &&
        vState.windowFocused &&
        !document.hidden &&
        !perfMode &&
        isPlayingAudio &&
        needsAnalyzer
      );

      if (shouldRun) {
        if (!analyzerIntervalId) {
          analyzerIntervalId = setInterval(() => analyzerEngine.tick(), 28);
        }
      } else {
        if (analyzerIntervalId) {
          clearInterval(analyzerIntervalId);
          analyzerIntervalId = null;
        }
        resetAnalyzerVisuals();
      }
    }
    window.__vSyncAnalyzerLoop = syncAnalyzerLoop;
    window.__vSetCoverGlowEnabled = (enabled) => {
      vState.coverGlowEnabled = Boolean(enabled);
      localStorage.setItem('vengeance_cover_beat_glow', vState.coverGlowEnabled ? '1' : '0');
      document.body.classList.toggle('no-beat-glow', !vState.coverGlowEnabled);
      if (!vState.coverGlowEnabled) resetAnalyzerVisuals();
      syncAnalyzerLoop();
    };
    document.body.classList.toggle('no-beat-glow', !vState.coverGlowEnabled);

    function syncSkyVisibility() {
      const tvk = document.getElementById('tv-karaoke');
      const tvkOpen = Boolean(tvk && !tvk.classList.contains('hidden'));
      const perfMode = document.body.classList.contains('perf');
      const visible = vState.windowVisible && !document.hidden;
      const focused = vState.windowFocused;
      const paused = !vState.skyEnabled || !visible || !focused || perfMode || tvkOpen;

      document.body.classList.toggle('v-window-minimized', !visible);
      document.body.classList.toggle('v-window-unfocused', visible && !focused);
      skyRoot.classList.toggle('hidden', !vState.skyEnabled);
      skyRoot.classList.toggle('v-sky-paused', paused);
      vState.diag.skyPausedReason = !vState.skyEnabled
        ? 'off'
        : !visible
          ? 'minimized'
          : !focused
            ? 'blurred'
            : perfMode
              ? 'perf'
              : tvkOpen
                ? 'karaoke'
                : '';
      vState.diag.canvasDrawMs = 0;
      syncAnalyzerLoop();
    }

    detectAndSyncTheme();
    syncSkyVisibility();
    setInterval(() => {
      if (vState.windowVisible && vState.windowFocused && !document.hidden) {
        detectAndSyncTheme();
      }
      syncSkyVisibility();
    }, 2500);

    document.addEventListener('visibilitychange', () => {
      vState.windowVisible = !document.hidden;
      if (document.hidden) vState.windowFocused = false;
      else if (document.hasFocus) vState.windowFocused = document.hasFocus();
      syncSkyVisibility();
    });
    window.addEventListener('focus', () => {
      vState.windowVisible = !document.hidden;
      vState.windowFocused = true;
      syncSkyVisibility();
    });
    window.addEventListener('blur', () => {
      vState.windowFocused = false;
      syncSkyVisibility();
    });
    if (window.electronAPI?.onWindowVisibility) {
      window.electronAPI.onWindowVisibility((visible) => {
        vState.windowVisible = Boolean(visible);
        if (!vState.windowVisible) vState.windowFocused = false;
        else if (document.hasFocus) vState.windowFocused = document.hasFocus();
        syncSkyVisibility();
      });
    }
    if (window.electronAPI?.onWindowFocus) {
      window.electronAPI.onWindowFocus((focused) => {
        vState.windowFocused = Boolean(focused);
        syncSkyVisibility();
      });
    }
    const audioEl = document.getElementById('native-audio');
    if (audioEl) {
      ['play', 'playing', 'pause', 'ended', 'emptied'].forEach((evt) => {
        audioEl.addEventListener(evt, syncAnalyzerLoop);
      });
    }

    window.__vSetSkyEnabled = (enabled) => {
      vState.skyEnabled = Boolean(enabled);
      localStorage.setItem('v_sky_enabled', vState.skyEnabled ? '1' : '0');
      syncSkyVisibility();
    };
  }
  function initPerfDiagnostics() {
    let open = false;
    let panel = null;
    let rafHandle = null;
    let lastTs = performance.now();
    let frameTimes = [];
    let longTasks = 0;
    let maxLongTaskMs = 0;
    let gpuStatus = 'checking...';

    if (window.electronAPI?.getGpuCompositing) {
      window.electronAPI.getGpuCompositing().then((s) => { gpuStatus = s || 'unknown'; }).catch(() => {});
    }

    if (typeof PerformanceObserver === 'function') {
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.duration >= 50) {
              longTasks++;
              if (entry.duration > maxLongTaskMs) maxLongTaskMs = entry.duration;
            }
          }
        });
        obs.observe({ entryTypes: ['longtask'] });
      } catch (_) {}
    }

    function collectSnapshot() {
      const now = performance.now();
      const recent = frameTimes.filter((f) => now - f.t <= 2000);
      const count = recent.length;
      const avgDt = count ? recent.reduce((a, b) => a + b.dt, 0) / count : 16.6;
      const maxDt = count ? recent.reduce((m, b) => Math.max(m, b.dt), 0) : 0;
      const fps = avgDt > 0 ? Math.round(1000 / avgDt) : 0;

      let blurNodes = 0;
      const candidates = document.querySelectorAll('.sidebar, .main-content, .right-panel, .playbar, .settings-card, .dialog-card, .tv-karaoke, #cover-bg, .tv-bg-layer');
      candidates.forEach((n) => {
        const cs = getComputedStyle(n);
        if (cs.display !== 'none' && cs.visibility !== 'hidden') {
          if ((cs.backdropFilter && cs.backdropFilter !== 'none') || (cs.filter && cs.filter.includes('blur'))) {
            blurNodes++;
          }
        }
      });

      const tvk = document.getElementById('tv-karaoke');
      return {
        fps,
        avgFrameMs: Number(avgDt.toFixed(1)),
        maxSpikeMs: Number(maxDt.toFixed(1)),
        longTasks,
        maxLongTaskMs: Number(maxLongTaskMs.toFixed(0)),
        canvasDrawMs: Number(vState.diag.canvasDrawMs.toFixed(2)),
        analyzerMs: Number(vState.diag.analyzerMs.toFixed(2)),
        skyEnabled: vState.skyEnabled,
        skyPaused: vState.diag.skyPausedReason || 'active',
        themeMode: vState.theme.isLight ? 'light' : 'dark',
        karaokeOpen: Boolean(tvk && !tvk.classList.contains('hidden')),
        domNodes: document.getElementsByTagName('*').length,
        activeBlurLayers: blurNodes,
        gpuCompositing: gpuStatus,
        dpr: window.devicePixelRatio || 1,
        viewport: `${window.innerWidth}x${window.innerHeight}`
      };
    }

    function ensurePanel() {
      if (panel) return panel;
      panel = document.createElement('div');
      panel.id = 'vengeance-perf-diag';
      panel.className = 'vengeance-perf-diag hidden';
      panel.innerHTML = `
        <div class="v-diag-head">
          <span>VENGEANCE // PERF DIAG</span>
          <div class="v-diag-actions">
            <button type="button" id="btn-v-diag-sky">Sky: ON</button>
            <button type="button" id="btn-v-diag-copy">Copy</button>
            <button type="button" id="btn-v-diag-close">✕</button>
          </div>
        </div>
        <pre class="v-diag-body" id="v-diag-body"></pre>
      `;
      document.body.appendChild(panel);

      panel.querySelector('#btn-v-diag-close').addEventListener('click', () => setOpen(false));
      panel.querySelector('#btn-v-diag-sky').addEventListener('click', (e) => {
        const next = !vState.skyEnabled;
        if (window.__vSetSkyEnabled) window.__vSetSkyEnabled(next);
        e.target.textContent = `Sky: ${next ? 'ON' : 'OFF'}`;
      });
      panel.querySelector('#btn-v-diag-copy').addEventListener('click', () => {
        const text = JSON.stringify(collectSnapshot(), null, 2);
        navigator.clipboard?.writeText(text).catch(() => {});
        if (typeof showToast === 'function') showToast('Perf report copied to clipboard', 'info');
      });
      return panel;
    }

    let lastRenderText = 0;
    function tickDiag(now) {
      if (!open) { rafHandle = null; return; }
      const dt = now - lastTs;
      lastTs = now;
      if (dt > 0 && dt < 2000) {
        frameTimes.push({ t: now, dt });
        if (frameTimes.length > 180) frameTimes.shift();
      }
      if (now - lastRenderText >= 250) {
        lastRenderText = now;
        const s = collectSnapshot();
        const body = document.getElementById('v-diag-body');
        if (body) {
          body.textContent =
            `FPS:        ${s.fps}  (avg ${s.avgFrameMs} ms | spike ${s.maxSpikeMs} ms)\n` +
            `LongTasks:  ${s.longTasks}  (max ${s.maxLongTaskMs} ms)\n` +
            `Sky/Audio:  canvas ${s.canvasDrawMs} ms | dsp ${s.analyzerMs} ms [${s.skyPaused}/${s.themeMode}]\n` +
            `DOM/Blur:   ${s.domNodes} nodes | ${s.activeBlurLayers} blur layers\n` +
            `GPU/View:   ${s.gpuCompositing} | ${s.viewport} @${s.dpr}x`;
        }
        const skyBtn = document.getElementById('btn-v-diag-sky');
        if (skyBtn) skyBtn.textContent = `Sky: ${s.skyEnabled ? 'ON' : 'OFF'}`;
      }
      rafHandle = requestAnimationFrame(tickDiag);
    }

    function setOpen(next) {
      open = Boolean(next);
      const p = ensurePanel();
      p.classList.toggle('hidden', !open);
      if (open) {
        frameTimes = [];
        lastTs = performance.now();
        if (!rafHandle) rafHandle = requestAnimationFrame(tickDiag);
      } else if (rafHandle) {
        cancelAnimationFrame(rafHandle);
        rafHandle = null;
      }
    }

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyD') {
        e.preventDefault();
        setOpen(!open);
      }
    });

    window.vDiag = (toggleOverlay = false) => {
      if (toggleOverlay) setOpen(!open);
      const snap = collectSnapshot();
      console.table(snap);
      return snap;
    };
  }

  function initSpecular3DHover() {
    let isScrolling = false;
    let scrollTimer = 0;
    window.addEventListener('scroll', () => {
      isScrolling = true;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => { isScrolling = false; }, 140);
    }, { passive: true, capture: true });
    const SELECTOR = '.sp-card, .mix-card, .sp-quick-card, #cover-container, .v-tv-cover-stage';
    let activeCard = null;
    let pendingEvent = null;
    let hoverRaf = 0;

    function resetCard(card) {
      if (!card) return;
      card.classList.remove('v-spec-hover');
      card.style.removeProperty('--v-rx');
      card.style.removeProperty('--v-ry');
      card.style.removeProperty('--v-mx');
      card.style.removeProperty('--v-my');
    }

    function applyHover() {
      hoverRaf = 0;
      const e = pendingEvent;
      if (!e || isScrolling || !vState.windowVisible || !vState.windowFocused || document.body.classList.contains('perf')) {
        if (activeCard) {
          resetCard(activeCard);
          activeCard = null;
        }
        return;
      }

      const card = e.target.closest ? e.target.closest(SELECTOR) : null;
      if (activeCard && activeCard !== card) {
        resetCard(activeCard);
        activeCard = null;
      }
      if (!card) return;
      activeCard = card;

      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const maxTilt = (card.id === 'cover-container' || card.classList.contains('v-tv-cover-stage')) ? 5.0 : 4.0;
      const ry = (px - 0.5) * 2 * maxTilt;
      const rx = (0.5 - py) * 2 * maxTilt;

      card.classList.add('v-spec-hover');
      card.style.setProperty('--v-mx', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--v-my', `${(py * 100).toFixed(1)}%`);
      card.style.setProperty('--v-rx', `${rx.toFixed(2)}deg`);
      card.style.setProperty('--v-ry', `${ry.toFixed(2)}deg`);
    }

    document.addEventListener('pointermove', (e) => {
      if (!vState.windowVisible || !vState.windowFocused) return;
      pendingEvent = e;
      if (!hoverRaf) hoverRaf = requestAnimationFrame(applyHover);
    }, { passive: true });

    window.addEventListener('blur', () => {
      pendingEvent = null;
      resetCard(activeCard);
      activeCard = null;
    });

    document.addEventListener('pointerleave', () => {
      pendingEvent = null;
      resetCard(activeCard);
      activeCard = null;
    });
  }

  function injectDspFxControls() {
    const fxPanel = document.querySelector('.audio-panel[data-audio-panel="effects"]');
    if (!fxPanel || document.getElementById('v-dsp-rack-card')) return;

    const card = document.createElement('div');
    card.id = 'v-dsp-rack-card';
    card.className = 'setting-item v-dsp-rack-card';
    card.innerHTML = `
      <div class="v-dsp-rack-head">
        <span class="v-dsp-rack-title">Vengeance Sub-Bass & Stage DSP</span>
        <span class="v-dsp-rack-badge">REALTIME</span>
      </div>

      <div class="v-dsp-control">
        <div class="setting-item-top">
          <span class="setting-name">Sub-Bass Harmonic Exciter</span>
          <span class="setting-value" id="v-val-exciter">${vState.exciterPct}%</span>
        </div>
        <input type="range" class="pill-range" id="v-slider-exciter" min="0" max="100" step="1" value="${vState.exciterPct}">
        <div class="v-dsp-freq-pills" id="v-exciter-freq-pills">
          <button type="button" class="v-dsp-pill ${vState.exciterFreq <= 60 ? 'active' : ''}" data-freq="58">58 Hz Deep</button>
          <button type="button" class="v-dsp-pill ${vState.exciterFreq > 60 && vState.exciterFreq <= 76 ? 'active' : ''}" data-freq="70">70 Hz Crusher</button>
          <button type="button" class="v-dsp-pill ${vState.exciterFreq > 76 ? 'active' : ''}" data-freq="88">88 Hz Punch</button>
        </div>
      </div>

      <div class="v-dsp-control">
        <div class="setting-item-top">
          <span class="setting-name">Stereo Widener (Mid/Side)</span>
          <span class="setting-value" id="v-val-width">${vState.stereoWidthPct}%</span>
        </div>
        <input type="range" class="pill-range" id="v-slider-width" min="0" max="200" step="1" value="${vState.stereoWidthPct}">
        <div class="setting-hints"><span>Mono</span><span>100% Natural</span><span>200% Wide</span></div>
      </div>
    `;
    fxPanel.appendChild(card);

    const sliderExc = card.querySelector('#v-slider-exciter');
    const valExc = card.querySelector('#v-val-exciter');
    const sliderW = card.querySelector('#v-slider-width');
    const valW = card.querySelector('#v-val-width');
    const freqPills = card.querySelectorAll('.v-dsp-pill');

    const updateRangeFill = (el) => {
      if (!el) return;
      const min = Number(el.min || 0);
      const max = Number(el.max || 100);
      const val = Number(el.value || 0);
      const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
      el.style.setProperty('--v-range-pct', `${pct.toFixed(1)}%`);
    };

    updateRangeFill(sliderExc);
    updateRangeFill(sliderW);

    const syncDsp = () => {
      localStorage.setItem('v_dsp_exciter', String(vState.exciterPct));
      localStorage.setItem('v_dsp_exciter_freq', String(vState.exciterFreq));
      localStorage.setItem('v_dsp_width', String(vState.stereoWidthPct));
      if (vState.dspRack) vState.dspRack.applyParams();
      const modDot = document.getElementById('settings-modified-dot');
      if (modDot && (vState.exciterPct > 0 || vState.stereoWidthPct !== 100)) {
        modDot.classList.remove('hidden');
      }
    };

    sliderExc.addEventListener('input', (e) => {
      vState.exciterPct = parseInt(e.target.value, 10) || 0;
      valExc.textContent = `${vState.exciterPct}%`;
      updateRangeFill(sliderExc);
      syncDsp();
    });

    sliderW.addEventListener('input', (e) => {
      vState.stereoWidthPct = parseInt(e.target.value, 10);
      valW.textContent = `${vState.stereoWidthPct}%`;
      updateRangeFill(sliderW);
      syncDsp();
    });

    freqPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        vState.exciterFreq = parseInt(pill.dataset.freq, 10) || 70;
        freqPills.forEach((p) => p.classList.toggle('active', p === pill));
        syncDsp();
      });
    });

    const resetBtn = document.getElementById('btn-reset-audio');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        vState.exciterPct = 0;
        vState.exciterFreq = 70;
        vState.stereoWidthPct = 100;
        sliderExc.value = '0';
        valExc.textContent = '0%';
        sliderW.value = '100';
        valW.textContent = '100%';
        updateRangeFill(sliderExc);
        updateRangeFill(sliderW);
        freqPills.forEach((p) => p.classList.toggle('active', p.dataset.freq === '70'));
        syncDsp();
      });
    }
  }

  function initVideoCovers() {
    const STORAGE_KEY = 'vengeance_video_covers_v1';

    function loadMap() {
      try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
        return (parsed && typeof parsed === 'object') ? parsed : {};
      } catch (_) {
        return {};
      }
    }

    function saveMap(map) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(map)); } catch (_) {}
    }

    function getTrackKey(track) {
      if (!track) return '';
      if (track.id) return `id:${track.id}`;
      return `meta:${String(track.artist || '').toLowerCase().trim()}::${String(track.title || '').toLowerCase().trim()}`;
    }

    function getVideoForTrack(track) {
      if (!track) return '';
      const map = loadMap();
      const k1 = getTrackKey(track);
      if (k1 && map[k1]) return map[k1];
      const k2 = `meta:${String(track.artist || '').toLowerCase().trim()}::${String(track.title || '').toLowerCase().trim()}`;
      return map[k2] || '';
    }

    function ensureVideoEl(parent, id) {
      if (!parent) return null;
      let vid = document.getElementById(id);
      if (!vid) {
        vid = document.createElement('video');
        vid.id = id;
        vid.className = 'vengeance-video-cover hidden';
        vid.autoplay = true;
        vid.loop = true;
        vid.muted = true;
        vid.playsInline = true;
        parent.appendChild(vid);
      }
      return vid;
    }

    const coverContainer = document.getElementById('cover-container');
    const tvCover = document.getElementById('tv-cover');
    const tvCoverVideo = document.getElementById('tv-cover-video');
    let tvCoverWrap = null;
    if (tvCover && tvCover.parentElement) {
      tvCoverWrap = document.getElementById('v-tv-cover-stage');
      if (!tvCoverWrap) {
        tvCoverWrap = document.createElement('div');
        tvCoverWrap.id = 'v-tv-cover-stage';
        tvCoverWrap.className = 'v-tv-cover-stage';
        tvCover.parentElement.insertBefore(tvCoverWrap, tvCover);
        tvCoverWrap.appendChild(tvCover);
      }
      if (tvCoverVideo && tvCoverVideo.parentElement !== tvCoverWrap) {
        tvCoverWrap.appendChild(tvCoverVideo);
      }
    }

    const rpVid = ensureVideoEl(coverContainer, 'v-rp-video-cover');
    const tvVid = ensureVideoEl(tvCoverWrap, 'v-tv-video-cover');
    const statusLabelId = 'v-track-art-video-status';

    function applyCurrentVideoCover() {
      const track = window.state?.currentTrack;
      const vidUrl = getVideoForTrack(track);
      const audio = document.getElementById('native-audio');
      const shouldPlay = Boolean(audio && !audio.paused);

      [rpVid, tvVid].forEach((vid) => {
        if (!vid) return;
        if (vidUrl) {
          if (vid.dataset.src !== vidUrl) {
            vid.dataset.src = vidUrl;
            vid.src = vidUrl;
          }
          vid.classList.remove('hidden');
          if (shouldPlay) vid.play().catch(() => {});
          else vid.pause();
        } else {
          vid.classList.add('hidden');
          if (vid.src) {
            vid.pause();
            vid.removeAttribute('src');
            vid.dataset.src = '';
            vid.load();
          }
        }
      });

      const stEl = document.getElementById(statusLabelId);
      if (stEl) stEl.textContent = vidUrl ? 'Animated video active' : 'None (Static cover)';
    }

    const artRows = document.querySelector('#track-art-modal .track-art-rows');
    if (artRows && !document.getElementById('v-track-art-video-row')) {
      const row = document.createElement('div');
      row.id = 'v-track-art-video-row';
      row.className = 'setting-item';
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;';
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;min-width:0;">
          <div style="width:48px;height:48px;border-radius:10px;background:var(--v-dyn-soft);border:1px solid rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--v-dyn);">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
          </div>
          <div style="display:flex;flex-direction:column;min-width:0;">
            <span class="setting-name" style="font-weight:500;">Video Cover (Canvas)</span>
            <span class="setting-hint" id="${statusLabelId}" style="font-size:12px;color:var(--md-sys-color-on-surface-variant);">None (Static cover)</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
          <button type="button" class="btn-pill-primary" id="btn-v-choose-video-cover">Choose MP4/WebM</button>
          <button type="button" class="btn-outline-pill" id="btn-v-reset-video-cover">Reset</button>
        </div>
      `;
      artRows.insertBefore(row, artRows.children[1] || null);

      row.querySelector('#btn-v-choose-video-cover').addEventListener('click', async () => {
        const track = window.state?.currentTrack;
        if (!track || !window.electronAPI?.pickMedia) return;
        const picked = await window.electronAPI.pickMedia();
        if (!picked) return;
        if (!/\.(mp4|webm)(\?|$)/i.test(picked)) {
          if (typeof showToast === 'function') showToast('Please select an .mp4 or .webm clip', 'warn');
          return;
        }
        const map = loadMap();
        map[getTrackKey(track)] = picked;
        saveMap(map);
        applyCurrentVideoCover();
        if (typeof showToast === 'function') showToast('Animated video cover saved', 'success');
      });

      row.querySelector('#btn-v-reset-video-cover').addEventListener('click', () => {
        const track = window.state?.currentTrack;
        if (!track) return;
        const map = loadMap();
        delete map[getTrackKey(track)];
        delete map[`meta:${String(track.artist || '').toLowerCase().trim()}::${String(track.title || '').toLowerCase().trim()}`];
        saveMap(map);
        applyCurrentVideoCover();
        if (typeof showToast === 'function') showToast('Video cover reset', 'info');
      });
    }

    const audio = document.getElementById('native-audio');
    if (audio) {
      audio.addEventListener('play', applyCurrentVideoCover);
      audio.addEventListener('pause', applyCurrentVideoCover);
      audio.addEventListener('loadedmetadata', applyCurrentVideoCover);
    }

    const rpTitle = document.getElementById('right-panel-title');
    if (rpTitle) {
      new MutationObserver(applyCurrentVideoCover).observe(rpTitle, { childList: true, characterData: true, subtree: true });
    }

    const artBtn = document.getElementById('btn-right-panel-art');
    if (artBtn) artBtn.addEventListener('click', () => setTimeout(applyCurrentVideoCover, 40));

    applyCurrentVideoCover();
  }

  let lastHudCover = '';
  let lastHudTrackKey = '';
  let lastHudSig = '';

  function pushGamingHudUpdate(force = false) {
    if (!window.electronAPI?.gamingHudUpdate) return;
    const track = window.state?.currentTrack;
    const audio = document.getElementById('native-audio');
    const cur = (audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0;
    const dur = typeof window.getReliableTrackDuration === 'function'
      ? window.getReliableTrackDuration()
      : (track?.duration || 0);
    const fullCover = (typeof getTrackThumbUrl === 'function' && track ? getTrackThumbUrl(track) : '')
      || track?.thumbnail
      || track?.cover
      || '';
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-primary').trim() || '#9b7bff';
    const title = track?.title || 'No track playing';
    const artist = track?.artist || 'Vengeance Desktop';
    const isPlaying = Boolean(window.state?.isPlaying && audio && !audio.paused);
    const bpm = vState.bpm || 0;
    const key = vState.key || '';
    const progress = dur > 0 ? Math.min(1, cur / dur) : 0;
    const trackKey = `${track?.id || ''}::${title}::${artist}`;
    const coverChanged = force || trackKey !== lastHudTrackKey || fullCover !== lastHudCover;
    const sig = `${trackKey}|${isPlaying ? 1 : 0}|${bpm}|${key}|${progress.toFixed(3)}|${accent}|${coverChanged ? 'C' : ''}`;
    if (!force && sig === lastHudSig) return;
    lastHudSig = sig;
    lastHudTrackKey = trackKey;
    if (coverChanged) lastHudCover = fullCover;

    const payload = {
      title,
      artist,
      isPlaying,
      bpm,
      key,
      progress,
      accent
    };
    if (coverChanged) {
      payload.cover = fullCover;
    } else {
      payload.keepCover = true;
    }

    window.electronAPI.gamingHudUpdate(payload);
  }

  function initGamingHudControls() {
    if (!window.electronAPI?.gamingHudToggle) return;
    const controls = document.querySelector('.titlebar-controls');
    const miniBtn = document.getElementById('btn-mini-player');
    if (!controls || document.getElementById('btn-gaming-hud')) return;

    const hudBtn = document.createElement('button');
    hudBtn.type = 'button';
    hudBtn.id = 'btn-gaming-hud';
    hudBtn.className = 'titlebar-btn win-btn vengeance-hud-btn';
    hudBtn.title = 'Click-Through Gaming HUD (Ctrl+Shift+H)';
    hudBtn.setAttribute('aria-label', 'Toggle Gaming HUD');
    hudBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><line x1="6" y1="9" x2="14" y2="9"/><line x1="6" y1="13" x2="11" y2="13"/><circle cx="17" cy="11" r="2"/></svg>`;

    if (miniBtn) controls.insertBefore(hudBtn, miniBtn);
    else controls.prepend(hudBtn);

    const syncHudBtn = (enabled) => {
      vState.hudEnabled = Boolean(enabled);
      hudBtn.classList.toggle('active', vState.hudEnabled);
      if (typeof syncAnalyzerLoop === 'function') syncAnalyzerLoop();
      if (vState.hudEnabled) pushGamingHudUpdate(true);
    };

    hudBtn.addEventListener('click', async () => {
      const next = await window.electronAPI.gamingHudToggle();
      syncHudBtn(next);
      if (typeof showToast === 'function') {
        showToast(next ? 'Gaming HUD enabled (Ctrl+Shift+H)' : 'Gaming HUD hidden', 'info');
      }
    });

    if (window.electronAPI.onGamingHudState) {
      window.electronAPI.onGamingHudState((enabled) => syncHudBtn(enabled));
    }
    if (window.electronAPI.gamingHudGetEnabled) {
      window.electronAPI.gamingHudGetEnabled().then(syncHudBtn).catch(() => {});
    }

    const audio = document.getElementById('native-audio');
    if (audio) {
      const forcePush = () => { if (vState.hudEnabled) pushGamingHudUpdate(true); };
      audio.addEventListener('play', forcePush);
      audio.addEventListener('pause', forcePush);
      audio.addEventListener('seeked', () => { if (vState.hudEnabled) pushGamingHudUpdate(false); });
      audio.addEventListener('loadedmetadata', forcePush);
    }
    setInterval(() => {
      if (vState.hudEnabled) pushGamingHudUpdate(false);
    }, 1000);
  }

  function injectVengeanceChrome() {
    const topNavLeft = document.getElementById('top-nav-left');
    if (topNavLeft && !document.getElementById('vengeance-brand-pill')) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.id = 'vengeance-brand-pill';
      pill.className = 'vengeance-brand-pill';
      pill.title = 'Vengeance Home';
      pill.innerHTML = `<span class="vengeance-brand-icon"><img src="../../assets/icon.png" alt="Vengeance" draggable="false" /></span><span>Vengeance</span>`;
      pill.addEventListener('click', () => {
        if (typeof switchView === 'function') switchView('discover');
        const homeBtn = document.getElementById('nav-discover');
        if (homeBtn) homeBtn.click();
      });
      topNavLeft.insertBefore(pill, topNavLeft.firstChild);
    }

    const platformContainer = document.getElementById('top-nav-profile-actions');
    if (platformContainer && !document.getElementById('btn-vengeance-spotify-sync')) {
      const spBtn = document.createElement('button');
      spBtn.type = 'button';
      spBtn.id = 'btn-vengeance-spotify-sync';
      spBtn.className = 'vengeance-spotify-quick-btn';
      spBtn.title = 'Import & Sync Spotify Playlists';
      spBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg><span>Spotify Sync</span>`;
      spBtn.addEventListener('click', () => {
        const trigger = document.getElementById('btn-open-spotify-import') || document.getElementById('btn-cpm-spotify');
        if (trigger) trigger.click();
      });
      platformContainer.insertBefore(spBtn, platformContainer.firstChild);
    }


  }

  function injectCodecBadges() {
    const createRow = (codecId, analysisId, dotId) => {
      const wrap = document.createElement('div');
      wrap.className = 'vengeance-badge-row';

      const codec = document.createElement('div');
      codec.id = codecId;
      codec.className = 'vengeance-codec-pill';
      codec.innerHTML = `<span class="v-codec-tier">STANDARD</span><span class="v-codec-sep">&bull;</span><span class="v-codec-tag">OPUS | 161 kbps</span>`;

      const analysis = document.createElement('div');
      analysis.id = analysisId;
      analysis.className = 'vengeance-codec-pill vengeance-analysis-pill';
      analysis.title = 'Live BPM & Musical Key Detection';
      analysis.innerHTML = `<span class="v-bpm-dot" id="${dotId}"></span><span class="v-bpm-val">-- BPM</span><span class="v-codec-sep">&bull;</span><span class="v-key-val">--</span>`;

      wrap.append(codec, analysis);
      return wrap;
    };

    const rpBox = document.getElementById('right-panel-artwork-box');
    if (rpBox && !document.getElementById('vengeance-rp-codec')) {
      rpBox.appendChild(createRow('vengeance-rp-codec', 'vengeance-rp-analysis', 'v-rp-bpm-dot'));
    }

    const tvSide = document.querySelector('.tv-side');
    const tvControls = document.getElementById('tvk-controls');
    if (tvSide && tvControls && !document.getElementById('vengeance-tv-codec')) {
      tvSide.insertBefore(createRow('vengeance-tv-codec', 'vengeance-tv-analysis', 'v-tv-bpm-dot'), tvControls);
    }

    const updateCodecText = () => {
      const q = localStorage.getItem('vengeance_audio_quality') || 'medium';
      const hq = localStorage.getItem('vengeance_hq_enabled') === '1';
      const label = hq ? 'LOSSLESS • OPUS | 256 kbps'
        : (q === 'max' || q === 'high') ? 'HIGH • OPUS | 192 kbps'
        : q === 'low' ? 'SAVER • OPUS | 96 kbps'
        : 'STANDARD • OPUS | 161 kbps';
      const [tier, spec] = label.split(' • ');
      ['vengeance-rp-codec', 'vengeance-tv-codec'].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        const tierEl = el.querySelector('.v-codec-tier');
        const tagEl = el.querySelector('.v-codec-tag');
        if (tierEl) tierEl.textContent = tier;
        if (tagEl) tagEl.textContent = spec;
      });
    };

    updateCodecText();
    setInterval(updateCodecText, 2500);
  }

  function initAudioOutputSwitcher() {
    if (document.getElementById('btn-vengeance-audio-output')) return;

    const playbarRight = document.querySelector('.playbar-right');
    const volGroup = playbarRight ? playbarRight.querySelector('.volume-control-group') : null;
    if (!playbarRight || !volGroup) return;

    const STORAGE_ID_KEY = 'vengeance_audio_output_id';
    const STORAGE_LABEL_KEY = 'vengeance_audio_output_label';

    const ICON_HEADSET = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>';
    const ICON_SPEAKER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="3"/><circle cx="12" cy="14" r="4"/><line x1="12" y1="6" x2="12.01" y2="6"/></svg>';
    const ICON_BRIDGE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/></svg>';
    const ICON_MIXER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><circle cx="4" cy="12" r="2"/><circle cx="12" cy="10" r="2"/><circle cx="20" cy="14" r="2"/></svg>';

    let devicesCache = [];
    let activeDeviceId = localStorage.getItem(STORAGE_ID_KEY) || window.currentAudioOutputDeviceId || 'default';
    let activeDeviceLabel = localStorage.getItem(STORAGE_LABEL_KEY) || 'System default';
    let popoverAnchor = null;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-vengeance-audio-output';
    btn.className = 'btn-icon-pill vengeance-output-btn';
    btn.title = 'Audio output device';
    btn.setAttribute('aria-label', 'Audio output device');
    btn.innerHTML = `<span class="v-out-icon">${ICON_HEADSET}</span><span class="v-out-dot" id="v-out-dot"></span>`;
    playbarRight.insertBefore(btn, volGroup);

    const popover = document.createElement('div');
    popover.id = 'vengeance-output-popover';
    popover.className = 'vengeance-output-popover hidden';
    popover.innerHTML = `
      <div class="v-out-header">
        <div class="v-out-header-text">
          <span class="v-out-title">Audio Output</span>
          <span class="v-out-sub" id="v-out-active-sub">System default</span>
        </div>
        <button type="button" class="btn-icon-pill v-out-refresh-btn" id="btn-v-out-refresh" title="Refresh audio devices" aria-label="Refresh audio devices">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
        </button>
      </div>
      <div class="v-out-list" id="v-out-list"></div>
    `;
    document.body.appendChild(popover);

    const listEl = popover.querySelector('#v-out-list');
    const subEl = popover.querySelector('#v-out-active-sub');
    const refreshBtn = popover.querySelector('#btn-v-out-refresh');

    function cleanDeviceLabel(raw) {
      if (!raw) return '';
      return String(raw)
        .replace(/^Default\s*-\s*/i, '')
        .replace(/^Standard\s*-\s*/i, '')
        .replace(/^Communications\s*-\s*/i, '')
        .trim();
    }

    function classifyDevice(label, isDefault) {
      const low = String(label || '').toLowerCase();
      if (isDefault) return { icon: ICON_SPEAKER, tag: 'DEFAULT' };
      if (/vengeance|vab-?01|bluetooth anchor/.test(low)) return { icon: ICON_BRIDGE, tag: 'VAB BRIDGE' };
      if (/crusher|headset|headphone|kopfh|bluetooth|bt\b|g06|airpod|earbud|buds|anc/.test(low)) return { icon: ICON_HEADSET, tag: 'HEADSET' };
      if (/sonar|steelseries|virtual|vb-audio|cable|voicemeeter/.test(low)) return { icon: ICON_MIXER, tag: 'VIRTUAL' };
      return { icon: ICON_SPEAKER, tag: '' };
    }

    async function enumerateOutputs() {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
        return [{ deviceId: 'default', label: 'System default', defaultTarget: '' }];
      }
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        const outputs = all.filter((d) => d.kind === 'audiooutput');
        const defaultEntry = outputs.find((d) => d.deviceId === 'default');
        const defaultTarget = defaultEntry ? cleanDeviceLabel(defaultEntry.label) : '';

        const items = [{
          deviceId: 'default',
          label: 'System default',
          defaultTarget
        }];

        const seenIds = new Set(['default', 'communications']);
        let fallbackIdx = 1;
        for (const d of outputs) {
          if (!d.deviceId || seenIds.has(d.deviceId)) continue;
          seenIds.add(d.deviceId);
          const label = cleanDeviceLabel(d.label) || `Audio Output ${fallbackIdx++}`;
          items.push({ deviceId: d.deviceId, label, defaultTarget: '' });
        }
        devicesCache = items;
        return items;
      } catch (_) {
        return [{ deviceId: 'default', label: 'System default', defaultTarget: '' }];
      }
    }

    function updateIndicators(deviceId, label) {
      const isCustom = Boolean(deviceId && deviceId !== 'default');
      const displayLabel = label || 'System default';
      const meta = classifyDevice(displayLabel, !isCustom);

      btn.classList.toggle('has-custom-output', isCustom);
      btn.title = `Audio Output: ${displayLabel}`;
      const iconWrap = btn.querySelector('.v-out-icon');
      if (iconWrap) iconWrap.innerHTML = isCustom ? meta.icon : ICON_HEADSET;
      if (subEl) subEl.textContent = displayLabel;

      const settingsLabel = document.getElementById('audio-output-label');
      if (settingsLabel) settingsLabel.textContent = displayLabel;

      const settingsMenu = document.getElementById('audio-output-menu');
      if (settingsMenu) {
        settingsMenu.querySelectorAll('.m3-dropdown-option').forEach((opt) => {
          const val = opt.dataset.value || opt.getAttribute('data-device-id') || '';
          opt.classList.toggle('selected', val === deviceId);
        });
      }

      const tvkName = document.getElementById('tvk-output-name');
      if (tvkName) {
        const defEntry = devicesCache.find((d) => d.deviceId === 'default');
        tvkName.textContent = isCustom ? displayLabel : (defEntry?.defaultTarget || 'Default');
      }
    }

    async function applySinkToAllOutputs(deviceId) {
      const mediaSink = deviceId || 'default';
      const ctxSink = (!deviceId || deviceId === 'default') ? '' : deviceId;

      window.currentAudioOutputDeviceId = mediaSink;

      const targets = [
        document.getElementById('native-audio'),
        window.state?.secondaryAudio
      ].filter(Boolean);

      const tasks = [];
      for (const mediaEl of targets) {
        if (typeof mediaEl.setSinkId === 'function') {
          tasks.push(mediaEl.setSinkId(mediaSink).catch(() => {}));
        }
      }

      const ctx = vState.ctx || window.audioEngine?.ctx;
      if (ctx && typeof ctx.setSinkId === 'function') {
        tasks.push(ctx.setSinkId(ctxSink).catch(() => {}));
      }

      await Promise.all(tasks);
    }

    async function selectOutputDevice(deviceId, label, opts = {}) {
      const { notify = false, save = true } = opts;
      const targetId = deviceId || 'default';
      const matched = devicesCache.find((d) => d.deviceId === targetId);
      const targetLabel = label || matched?.label || (targetId === 'default' ? 'System default' : 'Audio output');

      activeDeviceId = targetId;
      activeDeviceLabel = targetLabel;

      await applySinkToAllOutputs(targetId);

      if (save) {
        try {
          localStorage.setItem(STORAGE_ID_KEY, targetId);
          localStorage.setItem(STORAGE_LABEL_KEY, targetLabel);
          localStorage.setItem('vengeance_audio_output_device', targetId);
        } catch (_) {}
      }

      updateIndicators(targetId, targetLabel);
      renderList();

      if (notify && typeof showToast === 'function') {
        showToast(`Audio output: ${targetLabel}`, 'info');
      }
    }

    function renderList() {
      if (!listEl) return;
      listEl.innerHTML = '';

      if (!devicesCache.length) {
        const empty = document.createElement('div');
        empty.className = 'v-out-empty';
        empty.textContent = 'No audio output devices found';
        listEl.appendChild(empty);
        return;
      }

      devicesCache.forEach((dev) => {
        const isSelected = dev.deviceId === activeDeviceId;
        const isDefault = dev.deviceId === 'default';
        const { icon, tag } = classifyDevice(dev.label, isDefault);

        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'v-out-item' + (isSelected ? ' active' : '');
        row.dataset.deviceId = dev.deviceId;

        const subText = isDefault && dev.defaultTarget ? dev.defaultTarget : '';
        row.innerHTML = `
          <span class="v-out-item-icon">${icon}</span>
          <span class="v-out-item-info">
            <span class="v-out-item-name"></span>
            ${subText ? '<span class="v-out-item-sub"></span>' : ''}
          </span>
          ${tag ? `<span class="v-out-item-tag">${tag}</span>` : ''}
          <span class="v-out-item-check" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          </span>
        `;

        row.querySelector('.v-out-item-name').textContent = dev.label;
        if (subText) row.querySelector('.v-out-item-sub').textContent = subText;

        row.addEventListener('click', async (e) => {
          e.stopPropagation();
          await selectOutputDevice(dev.deviceId, dev.label, { notify: true, save: true });
          closePopover();
        });

        listEl.appendChild(row);
      });
    }

    function positionPopover(anchorEl) {
      const target = anchorEl || btn;
      const rect = target.getBoundingClientRect();
      const popW = Math.min(320, window.innerWidth - 24);
      popover.style.width = `${popW}px`;

      popover.classList.remove('hidden');
      const popH = popover.offsetHeight || 240;

      let left = rect.right - popW;
      if (left < 12) left = 12;
      if (left + popW > window.innerWidth - 12) left = window.innerWidth - popW - 12;

      let top = rect.top - popH - 12;
      if (top < 12) top = Math.min(window.innerHeight - popH - 12, rect.bottom + 10);

      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${Math.round(top)}px`;
    }

    async function openPopover(anchorEl) {
      popoverAnchor = anchorEl || btn;
      await enumerateOutputs();
      renderList();
      positionPopover(popoverAnchor);
      requestAnimationFrame(() => popover.classList.add('open'));
      btn.classList.add('active');
    }

    function closePopover() {
      popover.classList.remove('open');
      btn.classList.remove('active');
      setTimeout(() => {
        if (!popover.classList.contains('open')) popover.classList.add('hidden');
      }, 170);
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (popover.classList.contains('open')) closePopover();
      else openPopover(btn);
    });

    const tvkOutput = document.getElementById('tvk-output');
    if (tvkOutput) {
      tvkOutput.style.cursor = 'pointer';
      tvkOutput.addEventListener('click', (e) => {
        e.stopPropagation();
        if (popover.classList.contains('open') && popoverAnchor === tvkOutput) closePopover();
        else openPopover(tvkOutput);
      });
    }

    refreshBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      refreshBtn.classList.add('spinning');
      await enumerateOutputs();
      renderList();
      if (popover.classList.contains('open')) positionPopover(popoverAnchor);
      setTimeout(() => refreshBtn.classList.remove('spinning'), 380);
    });

    document.addEventListener('click', (e) => {
      if (!popover.classList.contains('open')) return;
      if (!popover.contains(e.target) && !btn.contains(e.target) && !(tvkOutput && tvkOutput.contains(e.target))) {
        closePopover();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && popover.classList.contains('open')) closePopover();
    });

    window.addEventListener('resize', () => {
      if (popover.classList.contains('open')) positionPopover(popoverAnchor);
    }, { passive: true });

    const nativeAudio = document.getElementById('native-audio');
    if (nativeAudio) {
      nativeAudio.addEventListener('play', () => {
        if (activeDeviceId && activeDeviceId !== 'default') {
          applySinkToAllOutputs(activeDeviceId);
        }
      });
    }

    const settingsMenu = document.getElementById('audio-output-menu');
    if (settingsMenu) {
      settingsMenu.addEventListener('click', (e) => {
        const opt = e.target.closest('.m3-dropdown-option');
        if (!opt) return;
        const devId = opt.dataset.value || opt.getAttribute('data-device-id') || 'default';
        const label = (opt.textContent || '').trim();
        setTimeout(() => selectOutputDevice(devId, label, { notify: false, save: true }), 40);
      });
    }

    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
      navigator.mediaDevices.addEventListener('devicechange', async () => {
        const list = await enumerateOutputs();
        const stillExists = list.some((d) => d.deviceId === activeDeviceId);
        if (!stillExists && activeDeviceId !== 'default') {
          const byLabel = list.find((d) => d.label === activeDeviceLabel);
          if (byLabel) {
            await selectOutputDevice(byLabel.deviceId, byLabel.label, { notify: false, save: true });
          } else {
            await selectOutputDevice('default', 'System default', { notify: true, save: true });
          }
        } else {
          updateIndicators(activeDeviceId, activeDeviceLabel);
          if (popover.classList.contains('open')) renderList();
        }
      });
    }

    (async () => {
      const list = await enumerateOutputs();
      let target = list.find((d) => d.deviceId === activeDeviceId);
      if (!target && activeDeviceId !== 'default' && activeDeviceLabel) {
        target = list.find((d) => d.label === activeDeviceLabel);
      }
      if (target) {
        await selectOutputDevice(target.deviceId, target.label, { notify: false, save: false });
      } else {
        await selectOutputDevice('default', 'System default', { notify: false, save: false });
      }
    })();

    window.vengeanceSelectAudioOutput = (deviceId, label) => selectOutputDevice(deviceId, label, { notify: true, save: true });
  }

  function enhanceDiscordRpcBridge() {
    if (window.__vengeanceRpcEnhanced) return;
    window.__vengeanceRpcEnhanced = true;

    window.sendDiscordRpcUpdate = function sendDiscordRpcUpdateEnhanced(track, isPlaying) {
      if (!window.electronAPI || !window.electronAPI.discordRpcUpdate) return;
      if (!track) {
        if (window.electronAPI.discordRpcClear) window.electronAPI.discordRpcClear();
        return;
      }

      if (typeof stripYoutubeTopic === 'function' && track.artist) {
        track.artist = stripYoutubeTopic(track.artist);
      }
      if (typeof applyTrackRenames === 'function') {
        applyTrackRenames(track);
      }

      const customArt = typeof getTrackArt === 'function' ? getTrackArt(track) : null;
      const isHttpUrl = (u) => typeof u === 'string' && (u.startsWith('http://') || u.startsWith('https://')) && !u.includes('127.0.0.1');
      let rpcThumb = '';
      if (customArt && isHttpUrl(customArt.cover)) rpcThumb = customArt.cover;
      else if (isHttpUrl(track.thumbnail)) rpcThumb = track.thumbnail;
      else if (isHttpUrl(track.cover)) rpcThumb = track.cover;

      const platformInfo = typeof getTrackPlatformInfo === 'function' ? getTrackPlatformInfo(track) : null;
      const sourceId = (platformInfo && platformInfo.id) || track.source || track.importedFrom || track.platform || (window.state ? window.state.platform : 'ytmusic');
      let directUrl = '';
      if (sourceId === 'spotify') {
        if (typeof track.spotifyUrl === 'string' && /^https:\/\//i.test(track.spotifyUrl)) directUrl = track.spotifyUrl;
        else if (track.spotifyId && /^[A-Za-z0-9]{22}$/.test(track.spotifyId)) directUrl = `https://open.spotify.com/track/${track.spotifyId}`;
        else if (String(track.id || '').startsWith('sp_') && /^[A-Za-z0-9]{22}$/.test(String(track.id).slice(3))) directUrl = `https://open.spotify.com/track/${String(track.id).slice(3)}`;
      }
      if (!directUrl && typeof track.url === 'string' && /^https:\/\//i.test(track.url) && !track.url.includes('127.0.0.1')) {
        directUrl = track.url;
      } else if (!directUrl && (sourceId === 'ytmusic' || sourceId === 'youtube') && track.id && /^[a-zA-Z0-9_-]{11}$/.test(track.id)) {
        directUrl = `https://music.youtube.com/watch?v=${track.id}`;
      }

      const playing = Boolean(isPlaying);
      const audio = document.getElementById('native-audio');
      const curSec = (audio && Number.isFinite(audio.currentTime)) ? audio.currentTime : 0;
      const reliableDur = typeof window.getReliableTrackDuration === 'function'
        ? window.getReliableTrackDuration()
        : (track.duration || 0);

      window.electronAPI.discordRpcUpdate({
        title: track.title || 'Unknown Track',
        artist: track.artist || 'Unknown Artist',
        album: track.album || '',
        artistInStatus: localStorage.getItem('vengeance_discord_artist_status') !== '0',
        duration: reliableDur || track.duration || 0,
        thumbnail: rpcThumb,
        url: directUrl,
        spotifyUrl: track.spotifyUrl || '',
        spotifyId: track.spotifyId || '',
        id: track.id || '',
        source: sourceId,
        importedFrom: track.importedFrom || '',
        platform: track.platform || (window.state ? window.state.platform : 'ytmusic'),
        isPaused: !playing,
        startTimestamp: playing ? Math.round(Date.now() / 1000 - curSec) : undefined
      });
    };

    const audio = document.getElementById('native-audio');
    if (audio) {
      const syncDurationToRpc = () => {
        if (window.state && window.state.isPlaying && window.state.currentTrack) {
          window.sendDiscordRpcUpdate(window.state.currentTrack, true);
        }
      };
      audio.addEventListener('loadedmetadata', syncDurationToRpc);
      audio.addEventListener('durationchange', syncDurationToRpc);
    }
  }

  function boot() {
    startMoonlitSky();
    injectVengeanceChrome();
    injectCodecBadges();
    injectDspFxControls();
    initAudioOutputSwitcher();
    initVideoCovers();
    initSpecular3DHover();
    initGamingHudControls();
    initVengeanceLinkBridge();
    initPerfDiagnostics();
    enhanceDiscordRpcBridge();
  }

  function renderVengeanceQrCanvas(canvas, qr) {
    if (!canvas || !qr || !Array.isArray(qr.matrix)) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = qr.size || qr.matrix.length;
    const quiet = 3;
    const total = size + quiet * 2;
    const px = canvas.width;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, px, px);
    const cell = px / total;
    ctx.fillStyle = '#0a0a0f';
    for (let r = 0; r < size; r++) {
      const row = qr.matrix[r];
      for (let c = 0; c < size; c++) {
        if (row[c] === 1) {
          const x0 = Math.floor((c + quiet) * cell);
          const y0 = Math.floor((r + quiet) * cell);
          const x1 = Math.ceil((c + quiet + 1) * cell);
          const y1 = Math.ceil((r + quiet + 1) * cell);
          ctx.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        }
      }
    }
  }

  function initVengeanceLinkBridge() {
    if (!window.electronAPI?.vengeanceLinkGetStatus) return;
    const toggleBtn = document.getElementById('btn-vengeance-link-toggle');
    const panel = document.getElementById('vengeance-link-panel');
    const qrCanvas = document.getElementById('vengeance-link-qr');
    const hostPortEl = document.getElementById('vlink-host-port');
    const pinEl = document.getElementById('vlink-pin');
    const tokenEl = document.getElementById('vlink-token');
    const subEl = document.getElementById('vengeance-link-subtitle');
    const copyBtn = document.getElementById('btn-vlink-copy');
    const regenBtn = document.getElementById('btn-vlink-regen');

    let latestStatus = null;
    let pushTimer = null;

    const pushCurrentPlayerState = (forceEvent = false) => {
      if (!latestStatus?.enabled || !window.electronAPI?.vengeanceLinkPushState) return;
      const track = window.state?.currentTrack || null;
      const audio = document.getElementById('native-audio');
      const pos = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const vol = window.state && typeof window.state.volume === 'number' ? Math.round(window.state.volume * 100) : 85;
      window.electronAPI.vengeanceLinkPushState({
        track: track ? {
          id: track.id || '',
          title: track.title || 'Unknown track',
          artist: track.artist || '',
          album: track.album || '',
          duration: Number(track.duration) || 0,
          thumbnail: (typeof getTrackThumbUrl === 'function' ? getTrackThumbUrl(track) : '') || track.thumbnail || track.cover || '',
          platform: track.platform || 'youtube'
        } : null,
        isPlaying: Boolean(window.state?.isPlaying && audio && !audio.paused),
        position: pos,
        volume: vol,
        isMuted: Boolean(window.state?.isMuted),
        forceEvent: Boolean(forceEvent)
      });
    };

    const syncPushLoop = (enabled) => {
      if (pushTimer) { clearInterval(pushTimer); pushTimer = null; }
      if (enabled) {
        pushCurrentPlayerState(true);
        pushTimer = setInterval(() => pushCurrentPlayerState(false), 1250);
      }
    };

    const applyStatusUI = (st) => {
      if (!st) return;
      latestStatus = st;
      if (toggleBtn) toggleBtn.classList.toggle('active', Boolean(st.enabled));
      if (panel) panel.classList.toggle('hidden', !st.enabled);
      if (hostPortEl) hostPortEl.textContent = `${st.host || '127.0.0.1'}:${st.port || 38474}`;
      if (pinEl) pinEl.textContent = st.pin || '------';
      if (tokenEl) tokenEl.textContent = st.token || '--------';
      if (subEl) {
        subEl.textContent = st.enabled
          ? `Listening on ${st.host}:${st.port} — scan QR or enter PIN ${st.pin} in Vengeance Player`
          : 'Pair Vengeance Player on Android over local Wi-Fi without an account';
      }
      if (qrCanvas && st.qr) renderVengeanceQrCanvas(qrCanvas, st.qr);
      syncPushLoop(Boolean(st.enabled));
    };

    if (toggleBtn) {
      toggleBtn.addEventListener('click', async () => {
        const next = !toggleBtn.classList.contains('active');
        const st = await window.electronAPI.vengeanceLinkSetEnabled(next).catch(() => null);
        if (st) {
          applyStatusUI(st);
          if (typeof showToast === 'function') {
            showToast(st.enabled ? `Vengeance Link active (${st.host}:${st.port})` : 'Vengeance Link disabled', 'info');
          }
        }
      });
    }

    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        if (!latestStatus?.pairUrl) return;
        navigator.clipboard?.writeText(latestStatus.pairUrl).then(() => {
          if (typeof showToast === 'function') showToast('Pairing link copied', 'success');
        }).catch(() => {});
      });
    }

    if (regenBtn) {
      regenBtn.addEventListener('click', async () => {
        const st = await window.electronAPI.vengeanceLinkRegenerate().catch(() => null);
        if (st) {
          applyStatusUI(st);
          if (typeof showToast === 'function') showToast(`New PIN: ${st.pin}`, 'info');
        }
      });
    }

    if (window.electronAPI.onVengeanceLinkStatus) {
      window.electronAPI.onVengeanceLinkStatus(applyStatusUI);
    }

    if (window.electronAPI.onVengeanceLinkRequestState) {
      window.electronAPI.onVengeanceLinkRequestState(() => pushCurrentPlayerState(true));
    }

    if (window.electronAPI.onVengeanceLinkControl) {
      window.electronAPI.onVengeanceLinkControl((cmd) => {
        if (!cmd || !cmd.action) return;
        if (cmd.action === 'pause') {
          const audio = document.getElementById('native-audio');
          if (window.state?.isPlaying || (audio && !audio.paused)) {
            if (typeof window.pauseSmooth === 'function') window.pauseSmooth();
            else if (audio) audio.pause();
          }
          pushCurrentPlayerState(true);
        } else if (cmd.action === 'play') {
          const audio = document.getElementById('native-audio');
          if (!window.state?.isPlaying || (audio && audio.paused)) {
            if (typeof window.playSmooth === 'function') window.playSmooth();
            else if (audio) audio.play().catch(() => {});
          }
          pushCurrentPlayerState(true);
        } else if (cmd.action === 'volume') {
          const pct = Math.max(0, Math.min(100, Number(cmd.value) || 0));
          const normalized = Math.round(pct) / 100;
          if (window.state) {
            window.state.volume = normalized;
            window.state.isMuted = normalized <= 0;
          }
          const slider = document.getElementById('volume-slider');
          if (slider) {
            slider.value = String(normalized);
            slider.dispatchEvent(new Event('input'));
          } else if (typeof applyAudioSettings === 'function') {
            applyAudioSettings();
          }
          pushCurrentPlayerState(true);
        } else if (cmd.action === 'seek') {
          const audio = document.getElementById('native-audio');
          if (audio && Number.isFinite(cmd.value)) {
            audio.currentTime = Math.max(0, Number(cmd.value));
          }
          pushCurrentPlayerState(true);
        }
      });
    }

    if (window.electronAPI.onVengeanceLinkHandoff) {
      window.electronAPI.onVengeanceLinkHandoff(async (payload) => {
        if (!payload || (!payload.videoId && !payload.title)) return;
        const vid = String(payload.videoId || '').trim();
        const title = String(payload.title || '').trim();
        const artist = String(payload.artist || '').trim();
        const posSec = Math.max(0, (Number(payload.positionMs) || 0) / 1000);
        const port = window.state?.serverPort;
        let track = null;

        if (port) {
          const q = (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid)) ? vid : `${artist} ${title}`.trim();
          try {
            const res = await fetch(`http://127.0.0.1:${port}/api/search?q=${encodeURIComponent(q)}&platform=ytmusic&limit=5`);
            if (res.ok) {
              const data = await res.json();
              const hits = Array.isArray(data?.tracks) ? data.tracks : [];
              track = (vid && hits.find(t => t.id === vid)) || hits[0] || null;
            }
          } catch (_) {}
        }

        if (!track && vid) {
          track = {
            id: vid,
            title: title || 'Transferred Track',
            artist: artist || 'Unknown Artist',
            album: payload.album || '',
            duration: Number(payload.duration) || 0,
            thumbnail: payload.thumbnail || '',
            platform: 'youtube'
          };
        }

        if (!track || typeof window.playTrack !== 'function') {
          if (typeof showToast === 'function') showToast('Could not resolve track from Android', 'error');
          return;
        }

        const audio = document.getElementById('native-audio');
        if (audio && posSec > 1) {
          const onReady = () => {
            try {
              if (Number.isFinite(audio.duration) && posSec < audio.duration) {
                audio.currentTime = posSec;
              }
            } catch (_) {}
          };
          audio.addEventListener('loadedmetadata', onReady, { once: true });
        }
        await window.playTrack(track, [track], 0, 'handoff');
        if (typeof showToast === 'function') {
          showToast(`Playing from phone: ${track.title}`, 'success');
        }
        pushCurrentPlayerState();
      });
    }

    const audioEl = document.getElementById('native-audio');
    if (audioEl) {
      ['play', 'pause', 'loadedmetadata', 'durationchange', 'seeked', 'ended', 'volumechange'].forEach((ev) => {
        audioEl.addEventListener(ev, () => pushCurrentPlayerState(true));
      });
    }

    if (typeof window.playTrack === 'function' && !window.playTrack.__vLinkWrapped) {
      const origPlayTrack = window.playTrack;
      const wrappedPlayTrack = async function (...args) {
        const res = await origPlayTrack.apply(this, args);
        pushCurrentPlayerState(true);
        return res;
      };
      wrappedPlayTrack.__vLinkWrapped = true;
      window.playTrack = wrappedPlayTrack;
    }

    window.electronAPI.vengeanceLinkGetStatus().then(applyStatusUI).catch(() => {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

(function enforceVengeanceBranding() {
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO']);
  const OLD_BRAND = String.fromCharCode(82, 105, 102, 102);
  const OLD_BRAND_TEST = new RegExp('\\b' + OLD_BRAND + '\\b');
  const OLD_BRAND_GLOBAL = new RegExp('\\b' + OLD_BRAND + '\\b', 'g');
  const replaceTextNodes = (root) => {
    if (!root || SKIP_TAGS.has(root.nodeName)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && OLD_BRAND_TEST.test(node.nodeValue)) {
        node.nodeValue = node.nodeValue.replace(OLD_BRAND_GLOBAL, 'Vengeance');
      }
    }
  };
  const start = () => {
    replaceTextNodes(document.body);
    const obs = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        for (let j = 0; j < added.length; j++) {
          const n = added[j];
          if (n.nodeType === 3) {
            if (n.nodeValue && OLD_BRAND_TEST.test(n.nodeValue)) {
              n.nodeValue = n.nodeValue.replace(OLD_BRAND_GLOBAL, 'Vengeance');
            }
          } else if (n.nodeType === 1 && !SKIP_TAGS.has(n.nodeName) && !n.classList?.contains('track-row')) {
            replaceTextNodes(n);
          }
        }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();