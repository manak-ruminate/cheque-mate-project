const express = require('express');
const router = express.Router();
const adminController = require('../../controllers/adminController');
const authMiddleware = require('../../middleware/authMiddleware');
const roleMiddleware = require('../../middleware/roleMiddleware');

router.use(authMiddleware);
router.use(roleMiddleware(['admin']));

router.get('/stats', adminController.getStats);
router.get('/dashboard', adminController.getStats);
router.get('/online-stats', adminController.getOnlineStats);
router.get('/revenue-history', adminController.getRevenueHistory);
router.get('/ad-revenue', adminController.getAdStats);
router.get('/activity', adminController.getRecentActivity);

router.get('/users', adminController.getUsers);
router.get('/users/:id', adminController.getUserDetails);
router.patch('/users/:id/toggle-status', adminController.toggleUserStatus);
router.post('/users/:id/reset-password', adminController.resetUserPassword);

router.get('/support-tickets', adminController.getSupportTickets);
router.post('/support-tickets/:id/reply', adminController.replyToTicket);

router.get('/configs', adminController.getConfigs);
router.post('/configs/add', adminController.updateConfig);

router.get('/plans', adminController.getPlans);
router.post('/plans/add', adminController.togglePlan);

router.get('/telemetry/subscriptions', adminController.getTelemetrySubscriptions);
router.get('/telemetry/communication', adminController.getTelemetryCommunication);
router.get('/telemetry/usage', adminController.getTelemetryUsage);
router.get('/telemetry/latest-purchase', adminController.getTelemetryLatestPurchase);

router.get('/cheques/export', adminController.exportCheques);

module.exports = router;
