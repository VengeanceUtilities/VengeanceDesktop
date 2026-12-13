'use strict';

const path = require('path');
const crypto = require('crypto');

const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;

function validateInstallerMetadata(assetUrl, assetName, assetDigest, expectedSize) {
  const safeName = path.basename(String(assetName || ''));
  if (!/^https:\/\/github\.com\/VengeanceUtilities\/VengeanceDesktop\/releases\/download\//i.test(String(assetUrl || ''))
    || String(assetName || '') !== safeName
    || !/^[A-Za-z0-9._-]{1,180}$/.test(safeName)
    || !/^sha256:[a-f0-9]{64}$/i.test(String(assetDigest || ''))
    || !Number.isSafeInteger(Number(expectedSize)) || Number(expectedSize) < 1 || Number(expectedSize) > MAX_INSTALLER_BYTES) return null;

  try {
    const parsed = new URL(assetUrl);
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com'
      || parsed.username || parsed.password || parsed.port
      || parsed.pathname.split('/').length !== 7
      || parsed.pathname.split('/')[1] !== 'VengeanceUtilities'
      || parsed.pathname.split('/')[2] !== 'VengeanceDesktop'
      || parsed.pathname.split('/')[3] !== 'releases'
      || parsed.pathname.split('/')[4] !== 'download'
      || decodeURIComponent(parsed.pathname.split('/')[6]) !== safeName) return null;
    return { url: parsed.toString(), name: safeName, digest: String(assetDigest).toLowerCase(), size: Number(expectedSize) };
  } catch (_) {
    return null;
  }
}

function isTrustedAssetRedirect(target) {
  try {
    const parsed = new URL(target);
    return parsed.protocol === 'https:' && ['github.com', 'release-assets.githubusercontent.com'].includes(parsed.hostname.toLowerCase());
  } catch (_) {
    return false;
  }
}

function digestMatches(dataDigest, expectedDigest) {
  if (typeof dataDigest !== 'string' || typeof expectedDigest !== 'string') return false;
  const actual = Buffer.from(dataDigest.toLowerCase());
  const expected = Buffer.from(expectedDigest.toLowerCase());
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

module.exports = { MAX_INSTALLER_BYTES, validateInstallerMetadata, isTrustedAssetRedirect, digestMatches };
