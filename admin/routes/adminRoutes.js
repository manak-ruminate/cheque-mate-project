const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const authMiddleware = require('../../middleware/authMiddleware');
const roleMiddleware = require('../../middleware/roleMiddleware');

router.use(authMiddleware);
router.use(roleMiddleware(['admin']));

// Admin Routes (mounted under /api/admin)
router.get('/stats', adminController.getStats);
router.get('/online-stats', adminController.getOnlineStats);
router.get('/revenue-history', adminController.getRevenueHistory);
router.get('/activity', adminController.getRecentActivity);

router.get('/support-tickets', adminController.getSupportTickets);
router.post('/support-tickets/:id/reply', adminController.replyToTicket);

router.get('/configs', adminController.getConfigs);
router.post('/configs', adminController.updateConfig);

router.post('/plans', adminController.createPlan);
router.put('/plans/:id', adminController.updatePlan);
router.post('/plans/:id/toggle', adminController.togglePlan);

router.get('/telemetry/subscriptions', adminController.getTelemetrySubscriptions);
router.get('/telemetry/communication', adminController.getTelemetryCommunication);
router.get('/telemetry/usage', adminController.getTelemetryUsage);
router.get('/telemetry/latest-purchase', adminController.getTelemetryLatestPurchase);

module.exports = router;
