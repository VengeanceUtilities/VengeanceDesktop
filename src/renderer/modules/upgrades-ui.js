'use strict';

(function initUpgradesUI() {
  const U = window.VengeanceUpgrades;
  if (!U) return;

  function hasState() {
    return typeof state !== 'undefined' && state;
  }

  const toolButton = document.getElementById('btn-playback-tools');
  const sheet = document.getElementById('playback-tools-sheet');
  if (!toolButton || !sheet) return;
  const closeButton = document.getElementById('btn-qt-close');
  const dot = document.getElementById('playback-tools-dot');
  const speedValue = document.getElementById('qt-speed-value');
  const speedSlider = document.getElementById('qt-speed-slider');
  const speedChips = Array.from(document.querySelectorAll('[data-qt-speed]'));
  const sleepValue = document.getElementById('qt-sleep-value');
  const sleepChips = Array.from(document.querySelectorAll('[data-qt-sleep]'));
  const sleepOff = document.getElementById('btn-qt-sleep-off');

  function effectiveSpeed() {
    if (!hasState() || !state.audioSettings) return 1;
    const settings = state.audioSettings;
    if (Math.abs((settings.speedPitch ?? 1) - 1) > 0.001) return settings.speedPitch;
    if (Math.abs((settings.speed ?? 1) - 1) > 0.001) return settings.speed;
    return 1;
  }

  function applySpeed(value) {
    if (typeof window.setUnifiedSpeed === 'function') {
      window.setUnifiedSpeed(value);
    } else if (hasState()) {
      state.audioSettings.speedPitch = value;
      state.audioSettings.speed = 1;
      if (typeof window.applyAudioSettings === 'function') window.applyAudioSettings();
    }
    syncQuickTools();
  }

  function setTimer(value) {
    if (typeof window.setSleepTimer === 'function') {
      window.setSleepTimer(value);
    } else {
      const fallback = document.querySelector('.audio-panel [data-sleep-minutes="' + value + '"]');
      if (fallback) fallback.click();
    }
    syncQuickTools();
  }

  function syncQuickTools() {
    const speed = effectiveSpeed();
    const timer = hasState() ? state.sleepTimer : null;
    if (speedValue) speedValue.textContent = U.formatSpeed(speed);
    if (speedSlider) speedSlider.value = String(speed);
    speedChips.forEach((chip) => {
      chip.classList.toggle('active', Math.abs(parseFloat(chip.dataset.qtSpeed) - speed) < 0.015);
    });

    if (sleepValue) sleepValue.textContent = U.formatSleepClock(timer);
    const timerValue = !timer ? null : (timer.mode === 'end' ? 'end' : String(timer.minutes));
    sleepChips.forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.qtSleep === timerValue);
    });
    if (sleepOff) {
      sleepOff.disabled = !timer;
      sleepOff.style.opacity = timer ? '' : '0.42';
    }

    const active = Math.abs(speed - 1) > 0.001 || Boolean(timer);
    toolButton.classList.toggle('active', active);
    toolButton.setAttribute('aria-expanded', sheet.classList.contains('hidden') ? 'false' : 'true');
    if (dot) dot.classList.toggle('hidden', !active);
    const detail = [];
    if (Math.abs(speed - 1) > 0.001) detail.push(U.formatSpeed(speed));
    if (timer) detail.push(U.formatSleepShort(timer));
    toolButton.title = detail.length ? 'Playback tools — ' + detail.join(', ') : 'Playback tools (speed & sleep timer)';
  }

  function openSheet() {
    sheet.classList.remove('hidden');
    toolButton.setAttribute('aria-expanded', 'true');
    syncQuickTools();
  }

  function closeSheet() {
    sheet.classList.add('hidden');
    toolButton.setAttribute('aria-expanded', 'false');
  }

  toolButton.addEventListener('click', (event) => {
    event.stopPropagation();
    if (sheet.classList.contains('hidden')) openSheet();
    else closeSheet();
  });
  if (closeButton) closeButton.addEventListener('click', closeSheet);
  sheet.addEventListener('click', (event) => event.stopPropagation());

  speedChips.forEach((chip) => {
    chip.addEventListener('click', () => applySpeed(parseFloat(chip.dataset.qtSpeed)));
  });
  if (speedSlider) {
    speedSlider.addEventListener('input', () => {
      if (speedValue) speedValue.textContent = U.formatSpeed(speedSlider.value);
    });
    speedSlider.addEventListener('change', () => applySpeed(parseFloat(speedSlider.value)));
  }
  sleepChips.forEach((chip) => {
    chip.addEventListener('click', () => setTimer(chip.dataset.qtSleep));
  });
  if (sleepOff) sleepOff.addEventListener('click', () => setTimer('off'));

  document.addEventListener('click', (event) => {
    if (sheet.classList.contains('hidden')) return;
    if (event.target.closest('#playback-tools-sheet') || event.target.closest('#btn-playback-tools')) return;
    closeSheet();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !sheet.classList.contains('hidden')) {
      closeSheet();
      toolButton.focus();
    }
  });

  syncQuickTools();
  setInterval(() => {
    if (!sheet.classList.contains('hidden') || (hasState() && state.sleepTimer)) syncQuickTools();
  }, 1000);
})();
