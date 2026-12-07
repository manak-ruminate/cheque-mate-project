const express = require('express');
const router = express.Router();
const billingController = require('../controllers/billingController');
const authMiddleware = require('../middleware/authMiddleware');

// Public Billing, Plans & Razorpay Webhook Routes
router.get('/plans', billingController.getPlans);
router.get('/plans/:idOrSlug', billingController.getPlanById);
router.get('/config', billingController.getConfig);
router.post('/webhook', billingController.handleWebhook);

// Authenticated Subscription & Razorpay Checkout Routes
router.post('/create-order', authMiddleware, billingController.createRazorpayOrder);
// router.post('/subscribe', authMiddleware, billingController.subscribe);
router.post('/subscribe/add', authMiddleware, billingController.subscribe);
router.post('/verify-payment', authMiddleware, billingController.verifyPayment);
router.post('/verify-payment/add', authMiddleware, billingController.verifyPayment);
router.get('/orders', authMiddleware, billingController.getOrders);
router.get('/subscription', authMiddleware, billingController.getSubscription);
router.get('/history', authMiddleware, billingController.getHistory);
router.post('/cancel', authMiddleware, billingController.cancel);

module.exports = router;
