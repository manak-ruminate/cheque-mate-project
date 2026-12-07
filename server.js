const express = require('express');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
require('dotenv').config();

const maintenanceMiddleware = require('./middleware/maintenanceMiddleware');
const { decryptRequest, encryptResponse } = require('./middleware/cryptoMiddleware');
const requestLogger = require('./middleware/logger');
const apiRoutes = require('./routes');
const { runSelfHealingMigrations } = require('./services/selfHealMigration');
const { startReminderCron } = require('./crons/reminderCron');
const { startPushNotificationCron } = require('./crons/pushNotificationCron');
const { logServerError, logEmergency } = require('./utils/auditLogger');

const app = express();
const PORT = process.env.PORT || 5000;

// 1. Edge & Security Hardening (Trust Proxy + Helmet CSP & 365-day HSTS + CORS Whitelist)
app.set('trust proxy', 1);
app.use(
  helmet({
    contentSecurityPolicy: false, // Allows SPA inline assets in public/index.html
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    hsts: {
      maxAge: 31536000, // 365 days (Section 2.1)
      includeSubDomains: true,
      preload: true
    }
  })
);

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  : null;

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || !allowedOrigins || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS policy`));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-client-encrypted']
  })
);

// 2. Request Logging & Body Parsers (50MB limit for high-res cheque payloads)
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(requestLogger);
app.use(
  express.json({
    limit: '50mb',
    verify: (req, _res, buf) => {
      if (req.originalUrl && req.originalUrl.includes('/billing/webhook')) {
        req.rawBody = buf.toString('utf8');
      }
    }
  })
);
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Malformed JSON Handler (Section 6.3)
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      message: 'Invalid JSON payload received.'
    });
  }
  return next(err);
});

// 3. Maintenance Guard & AES-128 Cryptographic Payload Layer
app.use(maintenanceMiddleware);
app.use(decryptRequest);
app.use(encryptResponse);

// 4. Enterprise API Endpoints (/api)
app.use('/api', apiRoutes);

// 5. Static Assets & SPA Fallback for Web/Admin Dashboard
app.use(express.static(path.join(__dirname, 'public')));
app.use((req, res) => {
  const indexPath = path.join(__dirname, 'public', 'index.html');
  res.sendFile(indexPath);
});

// 6. Centralized Fault-Tolerant Error Handler (Section 6.3)
app.use((err, req, res, next) => {
  logServerError(`${req.method} ${req.originalUrl}`, err);
  console.error('Server error:', err.message);
  const status = err.status || 500;
  res.status(status).json({
    success: false,
    message: process.env.NODE_ENV === 'production' && status === 500
      ? 'Internal Server Error'
      : err.message || 'Internal Server Error'
  });
});

// 7. Boot Server with Keep-Alive Hardening (120s/125s), Self-Healing Migrations & Background Crons
const server = app.listen(PORT, () => {
  console.log('==========================================================');
  console.log('🚀 ChequeMate Enterprise API Server v34 is Running!');
  console.log(`📡 URL:       http://localhost:${PORT}`);
  console.log(`🌍 Health:    http://localhost:${PORT}/api/health`);
  console.log(`🔐 Auth API:  http://localhost:${PORT}/api/auth/login`);
  console.log(`🧾 Scan API:  http://localhost:${PORT}/api/cheques/scan`);
  console.log(`💳 Billing:   http://localhost:${PORT}/api/billing/plans`);
  console.log('==========================================================');

  // Non-blocking Self-Healing Migration Engine (Section 2.3)
  runSelfHealingMigrations().catch((err) => logEmergency('Boot self-heal failed', { error: err.message }));

  // Background Automation Crons (Flow 7)
  if (process.env.DISABLE_CRONS !== 'true') {
    startReminderCron();
    startPushNotificationCron();
    console.log('⏰ Background Crons Active: Minutely Reminders & 8:00 AM Daily FCM Push');
  }
});

// Production Timeout Hardening for Heavy AI Vision Payloads (Section 6.4)
server.keepAliveTimeout = 120000; // 120s
server.headersTimeout = 125000;   // 125s

process.on('uncaughtException', (err) => {
  logEmergency('UNCAUGHT_EXCEPTION', { message: err.message, stack: err.stack });
  console.error('Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason) => {
  logEmergency('UNHANDLED_REJECTION', { reason: String(reason) });
  console.error('Unhandled Rejection:', reason);
});

module.exports = { app, server };
