'use strict';

const crypto = require('crypto');
const zlib = require('zlib');

const LEGACY_BRAND = String.fromCharCode(114, 105, 102, 102);
const LEGACY_KEY = crypto.createHash('sha256').update(LEGACY_BRAND + '-account-key-v1').digest();
const MAGIC = Buffer.from('VACC');
const LEGACY_MAGIC = Buffer.from('RFAC');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 4 + SALT_BYTES + IV_BYTES + TAG_BYTES;
const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 1024;

function encryptAccount(dataObj, password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(password.length < MIN_PASSWORD_LENGTH
      ? `Backup password must be at least ${MIN_PASSWORD_LENGTH} characters`
      : `Backup password must be no more than ${MAX_PASSWORD_LENGTH} characters`);
  }
  const json = Buffer.from(typeof dataObj === 'string' ? dataObj : JSON.stringify(dataObj), 'utf8');
  if (json.length > MAX_BACKUP_BYTES) throw new Error('Account backup is too large');
  const compressed = zlib.deflateRawSync(json);
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const key = crypto.scryptSync(password, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), encrypted]);
}

function decryptAccount(buffer, password = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 32 || buffer.length > MAX_BACKUP_BYTES) {
    throw new Error('Invalid account file size');
  }
  const magic = buffer.subarray(0, 4);
  let key;
  let iv;
  let tag;
  let encrypted;
  if (magic.equals(MAGIC)) {
    if (buffer.length < HEADER_BYTES) throw new Error('Invalid account file');
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      throw new Error(password.length < MIN_PASSWORD_LENGTH
        ? `Enter the backup password (at least ${MIN_PASSWORD_LENGTH} characters)`
        : `Backup password must be no more than ${MAX_PASSWORD_LENGTH} characters`);
    }
    const salt = buffer.subarray(4, 4 + SALT_BYTES);
    iv = buffer.subarray(4 + SALT_BYTES, 4 + SALT_BYTES + IV_BYTES);
    tag = buffer.subarray(4 + SALT_BYTES + IV_BYTES, HEADER_BYTES);
    encrypted = buffer.subarray(HEADER_BYTES);
    key = crypto.scryptSync(password, salt, 32);
  } else if (magic.equals(LEGACY_MAGIC)) {
    // Older backups used a fixed, source-visible key. Continue to import them,
    // but new exports always use a password-derived key.
    iv = buffer.subarray(4, 16);
    tag = buffer.subarray(16, 32);
    encrypted = buffer.subarray(32);
    key = LEGACY_KEY;
  } else {
    throw new Error('Invalid account file header');
  }

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const compressed = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    const json = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_BACKUP_BYTES });
    const data = JSON.parse(json.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid account backup contents');
    return data;
  } catch (error) {
    if ((magic.equals(MAGIC) && /authenticate|auth tag/i.test(String(error && error.message)))
      || (error && error.code === 'ERR_CRYPTO_INVALID_AUTH_TAG')) {
      throw new Error('Incorrect backup password or damaged file');
    }
    if (error && error.code === 'ERR_BUFFER_TOO_LARGE') throw new Error('Account backup expands beyond the allowed size');
    throw error;
  }
}

module.exports = { encryptAccount, decryptAccount, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, MAX_BACKUP_BYTES };
