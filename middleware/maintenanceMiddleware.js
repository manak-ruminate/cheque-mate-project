const jwt = require('jsonwebtoken');
const { getConfig } = require('../services/configService');

const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_cheque_key_2026';

const BYPASS_PATHS = ['/api/health', '/api/ping', '/api/auth/login', '/health'];

/**
 * Global Maintenance Mode Guard (Section 2.2 & Flow 12)
 * Reads system_configs.maintenance_mode; blocks non-admins with 503 if active ('1').
 */
const maintenanceMiddleware = async (req, res, next) => {
  try {
    if (
      req.method === 'OPTIONS' ||
      BYPASS_PATHS.includes(req.path) ||
      req.path.startsWith('/api/admin') ||
      !req.path.startsWith('/api/')
    ) {
      return next();
    }

    const mode = await getConfig('maintenance_mode', '0');
    if (String(mode).trim() !== '1') {
      return next();
    }

    // Allow authenticated admin users through even during maintenance
    const authHeader = req.headers['authorization'];
    if (authHeader) {
      try {
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded && decoded.role === 'admin') {
          return next();
        }
      } catch (_) {}
    }

    return res.status(503).json({
      success: false,
      error: 'Service Unavailable',
      maintenance: true,
      message: 'ChequeMate is currently undergoing scheduled maintenance. Please try again shortly.'
    });
  } catch (err) {
    // Fail-open if config lookup errors so DB hiccups don't lock out the API
    return next();
  }
};

module.exports = maintenanceMiddleware;
