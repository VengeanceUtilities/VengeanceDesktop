'use strict';

(function exposeVengeanceUpgrades(root) {
  function formatSpeed(raw) {
    const value = Math.max(0.5, Math.min(2, Math.round((Number(raw) || 1) * 100) / 100));
    return (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, '')) + '×';
  }

  function formatSleepClock(timer, now = Date.now()) {
    if (!timer) return 'Off';
    if (timer.mode === 'end') return 'End of track';
    const remaining = Math.max(0, Number(timer.endsAt) - now);
    const totalSeconds = Math.ceil(remaining / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) return hours + ':' + String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
    return minutes + ':' + String(seconds).padStart(2, '0');
  }

  function formatSleepShort(timer, now = Date.now()) {
    if (!timer) return 'Off';
    if (timer.mode === 'end') return 'End of track';
    const remaining = Math.max(0, Number(timer.endsAt) - now);
    const minutes = Math.ceil(remaining / 60000);
    return minutes <= 1 ? '<1 min' : minutes + ' min';
  }

  root.VengeanceUpgrades = { formatSpeed, formatSleepClock, formatSleepShort };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.VengeanceUpgrades;
  }
})(typeof window !== 'undefined' ? window : globalThis);
