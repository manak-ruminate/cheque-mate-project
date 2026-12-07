const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const db = require('../config/db');
const { encryptField, decryptField, decryptAuto } = require('../utils/cryptoUtils');

const ENV_PATH = path.resolve(__dirname, '..', '.env');

const SENSITIVE_KEYS = new Set([
  'GEMINI_API_KEY',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'WHATSAPP_API_TOKEN',
  'SMTP_PASS',
  'FIREBASE_SERVICE_ACCOUNT'
]);

function decryptSensitiveValue(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null;
  const str = String(rawValue).trim();
  if (!str) return null;

  if (str.startsWith('enc::')) {
    return decryptAuto(str.slice(5));
  }
  if (str.startsWith('U2FsdGVkX1')) {
    return decryptAuto(str);
  }
  return decryptField(str);
}

/**
 * Retrieve a configuration value from system_configs (decrypting if encrypted),
 * falling back to process.env[key] or defaultValue.
 */
async function getConfig(key, defaultValue = null) {
  try {

    const [[row]] = await db.query(
      'SELECT config_value FROM system_configs WHERE config_key = ? LIMIT 1',
      [key]
    );

    if (row && row.config_value !== null && row.config_value !== '') {
      const val = SENSITIVE_KEYS.has(key) ? decryptSensitiveValue(row.config_value) : row.config_value;
      if (val !== null && val !== '') return val;
    }
  } catch (_) { }

  if (process.env[key] !== undefined && process.env[key] !== '') {
    return process.env[key];
  }

  // Re-read .env dynamically so newly saved keys take effect without manual restart
  try {
    if (fs.existsSync(ENV_PATH)) {
      const parsedEnv = dotenv.parse(fs.readFileSync(ENV_PATH, 'utf8'));
      if (parsedEnv[key] !== undefined && parsedEnv[key] !== '') {
        process.env[key] = parsedEnv[key];
        return parsedEnv[key];
      }
    }
  } catch (_) { }

  return defaultValue;
}

/**
 * Set a configuration value in system_configs (auto-encrypts sensitive keys with AES-128)
 */
async function setConfig(key, value, description = null) {
  const storedValue =
    SENSITIVE_KEYS.has(key) && value !== null && value !== ''
      ? encryptField(String(value))
      : value !== null && value !== undefined
        ? String(value)
        : '';

  if (description !== null) {
    await db.query(
      `INSERT INTO system_configs (config_key, config_value, description)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value), description = COALESCE(VALUES(description), description)`,
      [key, storedValue, description]
    );
  } else {
    await db.query(
      `INSERT INTO system_configs (config_key, config_value)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)`,
      [key, storedValue]
    );
  }
}

/**
 * Fetch all configs (masking sensitive secret values for safe admin UI display unless raw=true)
 */
async function getAllConfigs({ maskSecrets = true } = {}) {
  const [rows] = await db.query('SELECT config_key, config_value, description, updated_at FROM system_configs ORDER BY config_key ASC');
  return rows.map((row) => {
    const isSensitive = SENSITIVE_KEYS.has(row.config_key);
    let value = row.config_value;
    if (isSensitive && value) {
      const decrypted = decryptSensitiveValue(value);
      if (maskSecrets && decrypted && decrypted.length > 6) {
        value = `${decrypted.slice(0, 4)}****${decrypted.slice(-2)}`;
      } else {
        value = decrypted || '';
      }
    }
    return {
      ...row,
      config_value: value,
      is_encrypted: isSensitive
    };
  });
}

module.exports = {
  getConfig,
  setConfig,
  getAllConfigs,
  SENSITIVE_KEYS
};
