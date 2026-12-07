const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const authMiddleware = require('../../middleware/authMiddleware');
const roleMiddleware = require('../../middleware/roleMiddleware');

router.use(authMiddleware);
router.use(roleMiddleware(['admin']));

// Admin Routes (mounted under /api/admin)

router.get('/dashboard', adminController.dashboard);
router.get('/live-sessions', adminController.getLiveSessions);
router.get('/revenue-trends', adminController.getRevenueTrends);
router.get('/activity-feed', adminController.getActivityFeed);

router.get('/tickets', adminController.listTickets);
router.post('/tickets/:id/respond', adminController.respondToTicket);

router.get('/settings', adminController.listSettings);
router.post('/settings', adminController.saveSetting);

router.post('/tiers', adminController.addTier);
router.put('/tiers/:id', adminController.editTier);
router.post('/tiers/:id/status', adminController.switchTierStatus);

router.get('/metrics/subscriptions', adminController.getSubscriptionMetrics);
router.get('/telemetry/communication', adminController.getTelemetryCommunication);
router.get('/telemetry/usage', adminController.getTelemetryUsage);
router.get('/metrics/latest-order', adminController.getLatestOrderMetric);

module.exports = router;
