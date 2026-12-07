const { decrypt, encrypt } = require('../utils/cryptoUtils');

const BYPASS_ENCRYPTION_PATHS = new Set(['/api/health', '/api/ping', '/health']);

/**
 * Request Decryption Middleware (Section 6.1)
 * Inspects POST/PUT/PATCH requests for encData / enc_data, decrypts AES-128-ECB or CryptoJS AES,
 * merges fields into req.body, and removes encData / enc_data.
 */
const decryptRequest = (req, res, next) => {
  if (req.body && (req.body.encData || req.body.enc_data)) {
    const cipher = req.body.encData || req.body.enc_data;
    const decrypted = decrypt(cipher);
    if (decrypted && typeof decrypted === 'object') {
      const rest = { ...req.body };
      delete rest.encData;
      delete rest.enc_data;
      req.body = { ...rest, ...decrypted };
    }
  }
  next();
};

/**
 * Response Encryption Middleware (Section 6.1)
 * Encrypts outbound JSON into { success: true, encData: "<ciphertext>" } when requested via
 * x-client-encrypted header, bypassing diagnostic routes and OPTIONS preflights.
 */
const encryptResponse = (req, res, next) => {
  if (req.method === 'OPTIONS' || BYPASS_ENCRYPTION_PATHS.has(req.path)) {
    return next();
  }

  const originalJson = res.json;
  res.json = function (data) {
    if (req.headers['x-client-encrypted'] === 'true' && data && !data.encData) {
      try {
        const encData = encrypt(JSON.stringify(data));
        return originalJson.call(this, { success: true, encData });
      } catch (err) {
        console.error('Response encryption failed:', err);
      }
    }
    return originalJson.call(this, data);
  };
  next();
};

module.exports = { decryptRequest, encryptResponse };
