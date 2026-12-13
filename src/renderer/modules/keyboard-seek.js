'use strict';

(function exposeKeyboardSeekHelper(root) {
  const ARROW_SEEK_SECONDS = 5;
  const NON_SEEK_TARGETS = 'input, textarea, select, button, a, [role="button"], [role="slider"], [contenteditable="true"], .track-row';

  function getArrowSeekDirection(event, windowFocused, modalOpen, discoverCarouselActive = false) {
    if (!windowFocused || modalOpen || discoverCarouselActive || !event) return 0;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;

    const key = event.key || event.code;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight') return 0;

    const target = event.target;
    if (target && typeof target.closest === 'function' && target.closest(NON_SEEK_TARGETS)) {
      return 0;
    }
    const tag = String(target?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || tag === 'A' || target?.isContentEditable) return 0;

    return key === 'ArrowRight' ? 1 : -1;
  }

  function isDiscoverCarouselActive(doc) {
    if (!doc || typeof doc.getElementById !== 'function') return false;
    const view = doc.getElementById('view-discover');
    if (!view || !view.classList || !view.classList.contains('active')) return false;
    const body = doc.body;
    if (body && body.classList && body.classList.contains('home-spotify')) return false;
    const grid = doc.getElementById('home-vibe-grid');
    if (!grid || typeof grid.querySelector !== 'function') return false;
    if (grid.offsetParent === null) return false;
    return Boolean(grid.querySelector('.my-wave-track-card'));
  }

  function computeSeekTime(currentTime, duration, direction, stepSeconds = ARROW_SEEK_SECONDS) {
    if (!Number.isFinite(currentTime) || !Number.isFinite(direction) || !Number.isFinite(stepSeconds)) {
      return null;
    }
    const upper = Number.isFinite(duration) ? Math.max(0, duration) : Infinity;
    return Math.max(0, Math.min(upper, currentTime + direction * stepSeconds));
  }

  root.getArrowSeekDirection = getArrowSeekDirection;
  root.isDiscoverCarouselActive = isDiscoverCarouselActive;
  root.computeSeekTime = computeSeekTime;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { getArrowSeekDirection, isDiscoverCarouselActive, computeSeekTime, ARROW_SEEK_SECONDS };
  }
})(typeof window !== 'undefined' ? window : globalThis);
