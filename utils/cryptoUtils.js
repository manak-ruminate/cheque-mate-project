const CryptoJS = require('crypto-js');
const fs = require('fs/promises');
const path = require('path');
require('dotenv').config();

const RAW_KEY = process.env.ENCRYPTION_KEY || 'f5e012120a3c9a149a06a8d439c46aa3';
// Derive exact 16-byte (128-bit) key for AES-128-ECB as specified in ChequeMate Enterprise Spec
const AES_128_KEY = CryptoJS.enc.Utf8.parse(RAW_KEY.slice(0, 16).padEnd(16, '0'));
const ENC_PREFIX = 'enc::';

/**
 * Encrypt string or JSON payload using AES-128-ECB (matches ChequeMate Enterprise API spec)
 */
const encryptECB = (plainText) => {
  if (plainText === null || plainText === undefined || plainText === '') return plainText;
  const text = typeof plainText === 'string' ? plainText : JSON.stringify(plainText);
  return CryptoJS.AES.encrypt(text, AES_128_KEY, {
    mode: CryptoJS.mode.ECB,
    padding: CryptoJS.pad.Pkcs7
  }).toString();
};

/**
 * Decrypt AES-128-ECB ciphertext; automatically falls back to standard passphrase AES
 * (for compatibility with CryptoJS.AES.encrypt(data, secretKey) frontend builds)
 */
const decryptAuto = (cipherText) => {
  if (cipherText === null || cipherText === undefined || typeof cipherText !== 'string') {
    return cipherText;
  }

  const trimmed = cipherText.trim();
  if (!trimmed) return trimmed;

  // 1. Try AES-128-ECB first
  try {
    const bytes = CryptoJS.AES.decrypt(trimmed, AES_128_KEY, {
      mode: CryptoJS.mode.ECB,
      padding: CryptoJS.pad.Pkcs7
    });
    const text = bytes.toString(CryptoJS.enc.Utf8);
    if (text && text.length > 0) {
      return text;
    }
  } catch (_) {}

  // 2. Fallback: CryptoJS passphrase-based OpenSSL AES (U2FsdGVkX1...)
  try {
    const bytes = CryptoJS.AES.decrypt(trimmed, RAW_KEY);
    const text = bytes.toString(CryptoJS.enc.Utf8);
    if (text && text.length > 0) {
      return text;
    }
  } catch (_) {}

  return null;
};

/**
 * Payload encryption (keeps compatibility with frontend build expecting standard CryptoJS AES)
 */
const encrypt = (plainText) => {
  const text = typeof plainText === 'string' ? plainText : JSON.stringify(plainText);
  return CryptoJS.AES.encrypt(text, RAW_KEY).toString();
};

/**
 * Payload decryption (supports both AES-128-ECB and OpenSSL-salted CryptoJS AES)
 */
const decrypt = (cipherText) => {
  const decrypted = decryptAuto(cipherText);
  if (!decrypted) return null;
  try {
    return JSON.parse(decrypted);
  } catch {
    return decrypted;
  }
};

/**
 * Field-level PII storage encryption (AES-128-ECB with marker prefix for deterministic decryption)
 */
const encryptField = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const str = String(value);
  if (str.startsWith(ENC_PREFIX)) return str;
  return `${ENC_PREFIX}${encryptECB(str)}`;
};

/**
 * Field-level PII storage decryption (transparently returns plain text if legacy unencrypted row)
 */
const decryptField = (value) => {
  if (value === null || value === undefined || value === '') return value;
  const str = String(value);
  if (str.startsWith(ENC_PREFIX)) {
    const raw = decryptAuto(str.slice(ENC_PREFIX.length));
    return raw !== null ? raw : str;
  }
  // Handle previously encrypted raw AES-128-ECB strings without prefix
  if (/^[A-Za-z0-9+/=]{24,}$/.test(str) && str.length % 4 === 0) {
    const attempt = decryptAuto(str);
    if (attempt && /^[\x20-\x7E\u00A0-\uFFFF]+$/.test(attempt)) {
      return attempt;
    }
  }
  return str;
};

/**
 * Encrypt raw binary image buffer to .jpg.enc on disk using AES-128-ECB
 */
const encryptBufferToFile = async (buffer, filePath) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const base64 = buffer.toString('base64');
  const encrypted = encryptECB(base64);
  await fs.writeFile(filePath, encrypted, 'utf8');
  return filePath;
};

/**
 * Decrypt .jpg.enc file from disk back to raw binary image Buffer
 */
const decryptFileToBuffer = async (filePath) => {
  const content = await fs.readFile(filePath, 'utf8');
  const base64 = decryptAuto(content);
  if (!base64) {
    throw new Error('Failed to decrypt encrypted cheque image file');
  }
  return Buffer.from(base64, 'base64');
};

module.exports = {
  encrypt,
  decrypt,
  encryptECB,
  decryptAuto,
  encryptField,
  decryptField,
  encryptBufferToFile,
  decryptFileToBuffer,
  ENCRYPTION_KEY: RAW_KEY
};
