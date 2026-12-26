'use strict';

const crypto = require('crypto');
const util = require('util');
const zlib = require('zlib');

const deflateRawAsync = util.promisify(zlib.deflateRaw);
const inflateRawAsync = util.promisify(zlib.inflateRaw);
const scryptAsync = util.promisify(crypto.scrypt);

const MAGIC = Buffer.from('VACC');
const LEGACY_MAGIC = Buffer.from('RFAC');
const VERSION = 1;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 256;
const MAX_BACKUP_BYTES = 16 * 1024 * 1024;

function assertValidPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Backup password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Backup password exceeds ${MAX_PASSWORD_LENGTH} characters`);
  }
}

async function encryptAccount(dataObj, password) {
  assertValidPassword(password);
  const json = JSON.stringify(dataObj);
  const compressed = await deflateRawAsync(Buffer.from(json, 'utf8'));
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await scryptAsync(password, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(MAGIC);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  const verBuf = Buffer.from([VERSION]);
  return Buffer.concat([MAGIC, verBuf, salt, iv, tag, encrypted]);
}

async function decryptAccount(buffer, password = '') {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < 49) throw new Error('Invalid or corrupted file');
  if (buffer.length > MAX_BACKUP_BYTES) throw new Error('Backup file exceeds the allowed size');
  const magic = buffer.subarray(0, 4);
  if (!magic.equals(MAGIC) && !magic.equals(LEGACY_MAGIC)) throw new Error('Invalid file format');
  const version = buffer[4];
  if (version !== 1) throw new Error('Unsupported format version: ' + version);

  const pwd = typeof password === 'string' ? password : '';
  if (!pwd) {
    throw new Error('Backup password is required');
  }

  const salt = buffer.subarray(5, 21);
  const iv = buffer.subarray(21, 33);
  const tag = buffer.subarray(33, 49);
  const encrypted = buffer.subarray(49);

  let compressed;
  try {
    const key = await scryptAsync(pwd, salt, 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    if (magic.equals(MAGIC)) decipher.setAAD(MAGIC);
    decipher.setAuthTag(tag);
    compressed = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  } catch (e) {
    throw new Error('Incorrect backup password or damaged file');
  }

  let inflated;
  try {
    inflated = await inflateRawAsync(compressed, { maxOutputLength: MAX_BACKUP_BYTES });
  } catch (e) {
    if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || /output length/i.test(e.message || ''))) {
      throw new Error('Account backup expands beyond the allowed size');
    }
    throw e;
  }

  if (inflated.length > MAX_BACKUP_BYTES) {
    throw new Error('Account backup expands beyond the allowed size');
  }
  return JSON.parse(inflated.toString('utf8'));
}

module.exports = { encryptAccount, decryptAccount, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, MAX_BACKUP_BYTES };
