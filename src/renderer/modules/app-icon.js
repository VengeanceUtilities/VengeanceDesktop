'use strict';

(function exposeAppIconHelper(root) {
  const DEFAULT_APP_ICON = 'icon.png';
  const LEGACY_APP_ICONS = new Set([
    '01-default.svg',
    '02-editor.svg',
    'Vengeance.gif',
    'vengeance.svg'
  ]);

  function migrateLegacyAppIcon(savedIcon) {
    if (savedIcon && !LEGACY_APP_ICONS.has(savedIcon)) return savedIcon;
    return DEFAULT_APP_ICON;
  }

  root.migrateLegacyAppIcon = migrateLegacyAppIcon;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { migrateLegacyAppIcon, DEFAULT_APP_ICON, LEGACY_APP_ICONS };
  }
})(typeof window !== 'undefined' ? window : globalThis);
