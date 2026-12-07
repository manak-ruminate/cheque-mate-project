const express = require('express');
const router = express.Router();

const authRoutes = require('./authRoutes');
const chequeRoutes = require('./chequeRoutes');
const billingRoutes = require('./billingRoutes');
const clientRoutes = require('./clientRoutes');
const bankRoutes = require('./bankRoutes');
const batchRoutes = require('./batchRoutes');
const bulkRoutes = require('./bulkRoutes');
const utilsRoutes = require('./utilsRoutes');
const countryRoutes = require('./countryRoutes');
const reminderRoutes = require('./reminderRoutes');
const supportRoutes = require('./supportRoutes');
const legalRoutes = require('./legalRoutes');
const adminRoutes = require('./admin/adminRoutes');
const adminFolderRoutes = require('../admin/routes/adminRoutes');
const settingsRoutes = require('./settingsRoutes');
const reportRoutes = require('./reportRoutes');
const dashboardRoutes = require('./dashboardRoutes');

// Diagnostics Endpoints (Bypass encryption & maintenance)
router.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    version: '1.0.0-v34',
    timestamp: new Date().toISOString(),
    uptime: `${Math.floor(process.uptime())}s`
  });
});

router.get('/ping', (req, res) => {
  res.json({ pong: true, timestamp: Date.now() });
});

// 14 Enterprise API Suites
router.use('/auth', authRoutes);
router.use('/cheques', chequeRoutes);
router.use('/billing', billingRoutes);
router.use('/clients', clientRoutes);
router.use('/banks', bankRoutes);
router.use('/batches', batchRoutes);
router.use('/bulk', bulkRoutes);
router.use('/utils', utilsRoutes);
router.use('/countries', countryRoutes);
router.use('/reminders', reminderRoutes);
router.use('/support', supportRoutes);
router.use('/legal', legalRoutes);
router.use('/admin', adminFolderRoutes);
router.use('/admin', adminRoutes);
router.use('/settings', settingsRoutes);
router.use('/reports', reportRoutes);
router.use('/dashboard', dashboardRoutes);

// 404 Route Not Found Handler for unknown /api/* endpoints (Section 6.3)
router.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Route Not Found',
    path: req.originalUrl
  });
});

module.exports = router;
