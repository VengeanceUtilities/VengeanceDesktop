'use strict';

const path = require('path');
const { fileURLToPath } = require('url');

function isTrustedRendererUrl(target, allowedFiles) {
  try {
    const parsed = new URL(target);
    if (parsed.protocol !== 'file:') return false;
    const filePath = path.resolve(fileURLToPath(parsed));
    return allowedFiles.some((allowed) => path.resolve(allowed) === filePath);
  } catch (_) {
    return false;
  }
}

function safeExternalHttpsUrl(target, allowedHosts) {
  try {
    const parsed = new URL(String(target));
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port
      || !allowedHosts.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch (_) {
    return null;
  }
}

module.exports = { isTrustedRendererUrl, safeExternalHttpsUrl };
