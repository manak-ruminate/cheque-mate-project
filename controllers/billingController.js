const crypto = require('crypto');
const db = require('../config/db');
const {
  getAllActivePlans,
  getPlanByIdOrSlug,
  findActiveTier,
  formatPlanTier,
  getUserSubscriptionStatus,
  processPlanPurchase,
  getSubscriptionHistory,
  cancelSubscription
} = require('../services/subscriptionService');
const {
  getRazorpayCredentials,
  createOrder,
  fetchOrder,
  verifyPaymentSignature,
  verifyWebhookSignature
} = require('../services/razorpayService');

function resolvePlanIdentifier(body = {}) {
  return body.plan_type ?? body.plan_id ?? body.tier_id ?? body.slug ?? body.plan;
}

const billingController = {
  // GET /api/billing/plans (Public)
  getPlans: async (req, res) => {
    try {
      const plans = await getAllActivePlans();
      return res.json({ success: true, plans });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch plans', message: err.message });
    }
  },

  // GET /api/billing/plans/:idOrSlug (Public)
  getPlanById: async (req, res) => {
    try {
      const plan = await getPlanByIdOrSlug(req.params.idOrSlug);
      if (!plan) {
        return res.status(404).json({ success: false, error: 'Subscription plan not found' });
      }
      return res.json({ success: true, plan });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch plan', message: err.message });
    }
  },

  // GET /api/billing/config (Public)
  getConfig: async (req, res) => {
    try {
      console.log("api are calling");
      const { key_id, key_secret } = await getRazorpayCredentials();
      console.log(key_id);
      return res.json({
        success: true,
        razorpay_key: key_id || null,
        configured: Boolean(key_id && key_secret)
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch billing config', message: err.message });
    }
  },

  // POST /api/billing/create-order (Bearer Token)
  createRazorpayOrder: async (req, res) => {
    try {
      const body = req.body || {};
      const planIdentifier = resolvePlanIdentifier(body);
      const currency = String(body.currency || 'INR').trim().toUpperCase();

      if (!planIdentifier) {
        return res.status(400).json({ success: false, error: 'plan_type is required' });
      }

      if (!['INR', 'USD'].includes(currency)) {
        return res.status(400).json({ success: false, error: 'Unsupported currency. Allowed values: INR, USD' });
      }

      const tier = await findActiveTier(planIdentifier);
      if (!tier) {
        return res.status(404).json({ success: false, error: 'Subscription plan not found' });
      }

      const amount = currency === 'USD' ? Number(tier.price_usd) : Number(tier.price_inr);
      if (amount <= 0) {
        return res.status(400).json({
          success: false,
          error: 'Free plan does not require a payment order',
          message: 'Activate the free plan directly via POST /api/billing/subscribe.'
        });
      }

      const receipt = `cm_${req.user.id.slice(0, 8)}_${Date.now()}`;
      const { order, key_id } = await createOrder({
        amountInMajorUnit: amount,
        currency,
        receipt,
        notes: {
          user_id: req.user.id,
          plan_slug: tier.slug,
          tier_id: String(tier.id)
        }
      });

      await db.query(
        `INSERT INTO payment_orders (id, user_id, plan_type, tier_id, razorpay_order_id, amount, currency, status, receipt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'created', ?)`,
        [crypto.randomUUID(), req.user.id, tier.slug, tier.id, order.id, amount, currency, receipt]
      );

      return res.json({
        success: true,
        razorpay_key: key_id,
        order,
        tier: formatPlanTier(tier)
      });
    } catch (err) {
      return res.status(err.status || 500).json({
        success: false,
        error: 'Order creation failed',
        message: err.message
      });
    }
  },

  // POST /api/billing/subscribe (also /api/billing/subscribe/add)
  subscribe: async (req, res) => {
    try {
      const userId = req.user.id;
      const body = req.body || {};
      const orderId = body.razorpay_order_id || body.order_id || null;
      const paymentId = body.razorpay_payment_id || body.payment_id || body.transaction_id || null;
      const sig = body.razorpay_signature || body.signature || null;

      // If Razorpay signature fields are included, verify cryptographically first
      if (sig || (orderId && paymentId)) {
        const verification = await verifyPaymentSignature({
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: sig
        });
        if (!verification.valid) {
          return res.status(400).json({
            success: false,
            error: 'Invalid signature',
            message: verification.reason || 'Razorpay payment signature verification failed'
          });
        }
      }

      let orderRow = null;
      if (orderId) {
        const [[foundOrder]] = await db.query(
          'SELECT * FROM payment_orders WHERE razorpay_order_id = ? LIMIT 1',
          [orderId]
        );
        if (foundOrder) {
          if (foundOrder.user_id !== userId) {
            return res.status(403).json({ success: false, error: 'Order does not belong to this user' });
          }
          orderRow = foundOrder;
        }
      }

      const planIdentifier = resolvePlanIdentifier(body) || orderRow?.plan_type;
      if (!planIdentifier) {
        return res.status(400).json({ success: false, error: 'plan_type is required' });
      }

      const currency = String(body.currency || orderRow?.currency || 'INR').trim().toUpperCase();
      const amount = body.amount !== undefined ? body.amount : orderRow?.amount ?? null;

      const subscription = await processPlanPurchase(userId, planIdentifier, paymentId, amount, currency);

      if (orderRow) {
        await db.query(
          `UPDATE payment_orders
           SET status = 'paid',
               razorpay_payment_id = COALESCE(?, razorpay_payment_id),
               razorpay_signature = COALESCE(?, razorpay_signature),
               subscription_id = ?
           WHERE id = ?`,
          [paymentId, sig, subscription.id, orderRow.id]
        );
      }

      return res.json({
        success: true,
        message: 'Subscription activated successfully',
        subscription
      });
    } catch (err) {
      return res.status(err.status || 500).json({
        success: false,
        error: 'Subscription failed',
        message: err.message
      });
    }
  },

  // POST /api/billing/verify-payment (also /api/billing/verify-payment/add)
  verifyPayment: async (req, res) => {
    try {
      const body = req.body || {};
      const orderId = body.razorpay_order_id || body.order_id;
      const paymentId = body.razorpay_payment_id || body.payment_id;
      const sig = body.razorpay_signature || body.signature;

      const verification = await verifyPaymentSignature({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sig
      });

      if (!verification.valid) {
        if (orderId) {
          await db.query(
            "UPDATE payment_orders SET status = 'failed' WHERE razorpay_order_id = ? AND user_id = ? AND status = 'created'",
            [orderId, req.user.id]
          ).catch(() => { });
        }
        return res.status(400).json({
          success: false,
          error: 'Invalid signature',
          message: verification.reason || 'Payment signature verification failed'
        });
      }

      // Resolve order record from local payment_orders table
      const [[orderRow]] = await db.query(
        'SELECT * FROM payment_orders WHERE razorpay_order_id = ? LIMIT 1',
        [orderId]
      );

      if (orderRow && orderRow.user_id !== req.user.id) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden',
          message: 'This Razorpay order belongs to a different user.'
        });
      }

      let planIdentifier = resolvePlanIdentifier(body) || orderRow?.plan_type || null;
      let resolvedAmount = body.amount !== undefined ? body.amount : orderRow?.amount ?? null;
      let resolvedCurrency = String(body.currency || orderRow?.currency || 'INR').trim().toUpperCase();

      // Fallback: if plan_type wasn't passed and order wasn't in local table, query Razorpay order notes
      if (!planIdentifier) {
        try {
          const rzpOrder = await fetchOrder(orderId);
          if (rzpOrder?.notes?.user_id && rzpOrder.notes.user_id !== req.user.id) {
            return res.status(403).json({
              success: false,
              error: 'Forbidden',
              message: 'This Razorpay order belongs to a different user.'
            });
          }
          planIdentifier = rzpOrder?.notes?.plan_slug || rzpOrder?.notes?.tier_id || null;
          if (resolvedAmount === null && rzpOrder?.amount) {
            resolvedAmount = Number(rzpOrder.amount) / 100;
          }
          if (rzpOrder?.currency) {
            resolvedCurrency = String(rzpOrder.currency).toUpperCase();
          }
        } catch (_) { }
      }

      let subscription = null;
      if (planIdentifier) {
        subscription = await processPlanPurchase(
          req.user.id,
          planIdentifier,
          paymentId,
          resolvedAmount,
          resolvedCurrency
        );
      }

      if (orderRow) {
        await db.query(
          `UPDATE payment_orders
           SET status = 'paid',
               razorpay_payment_id = ?,
               razorpay_signature = ?,
               subscription_id = COALESCE(?, subscription_id)
           WHERE id = ?`,
          [paymentId, sig, subscription?.id || null, orderRow.id]
        );
      }

      return res.json({
        success: true,
        verified: true,
        message: subscription
          ? 'Payment verified and subscription activated successfully'
          : 'Payment verified',
        order_id: orderId,
        payment_id: paymentId,
        subscription
      });
    } catch (err) {
      return res.status(err.status || 500).json({
        success: false,
        error: 'Payment verification error',
        message: err.message
      });
    }
  },

  // POST /api/billing/webhook (Public — verified via X-Razorpay-Signature)
  handleWebhook: async (req, res) => {
    try {
      const signature = req.headers['x-razorpay-signature'];
      const verification = await verifyWebhookSignature(req.rawBody || req.body, signature);

      if (!verification.valid) {
        return res.status(400).json({
          success: false,
          error: 'Invalid webhook signature',
          message: verification.reason
        });
      }

      const event = req.body?.event;
      const paymentEntity = req.body?.payload?.payment?.entity || null;
      const orderEntity = req.body?.payload?.order?.entity || null;
      const orderId = paymentEntity?.order_id || orderEntity?.id || null;
      const paymentId = paymentEntity?.id || null;

      if (event === 'payment.failed' && orderId) {
        await db.query(
          "UPDATE payment_orders SET status = 'failed', razorpay_payment_id = COALESCE(?, razorpay_payment_id) WHERE razorpay_order_id = ? AND status = 'created'",
          [paymentId, orderId]
        );
        return res.json({ success: true, received: true, event, status: 'marked_failed' });
      }

      if ((event === 'payment.captured' || event === 'order.paid') && orderId && paymentId) {
        const [[orderRow]] = await db.query(
          'SELECT * FROM payment_orders WHERE razorpay_order_id = ? LIMIT 1',
          [orderId]
        );

        const notes = paymentEntity?.notes || orderEntity?.notes || {};
        const userId = orderRow?.user_id || notes.user_id || null;
        const planIdentifier = orderRow?.plan_type || notes.plan_slug || notes.tier_id || null;
        const currency = String(paymentEntity?.currency || orderEntity?.currency || orderRow?.currency || 'INR').toUpperCase();
        const amount =
          paymentEntity?.amount !== undefined
            ? Number(paymentEntity.amount) / 100
            : orderRow?.amount ?? null;

        if (userId && planIdentifier) {
          const subscription = await processPlanPurchase(userId, planIdentifier, paymentId, amount, currency);
          if (orderRow) {
            await db.query(
              `UPDATE payment_orders
               SET status = 'paid',
                   razorpay_payment_id = ?,
                   subscription_id = COALESCE(?, subscription_id)
               WHERE id = ?`,
              [paymentId, subscription.id, orderRow.id]
            );
          }
          return res.json({ success: true, received: true, event, activated: true, subscription_id: subscription.id });
        }
      }

      return res.json({ success: true, received: true, event: event || 'ignored' });
    } catch (err) {
      console.error('Razorpay webhook error:', err);
      return res.status(500).json({ success: false, error: 'Webhook processing error', message: err.message });
    }
  },

  // GET /api/billing/orders (Bearer Token)
  getOrders: async (req, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
      const offset = (page - 1) * limit;

      const [[{ total }]] = await db.query(
        'SELECT COUNT(*) AS total FROM payment_orders WHERE user_id = ?',
        [req.user.id]
      );

      const [rows] = await db.query(
        `SELECT po.*, st.name AS plan_name, st.scans AS tier_scans
         FROM payment_orders po
         LEFT JOIN subscription_tiers st ON LOWER(po.plan_type) = LOWER(st.slug)
         WHERE po.user_id = ?
         ORDER BY po.created_at DESC
         LIMIT ? OFFSET ?`,
        [req.user.id, limit, offset]
      );

      return res.json({
        success: true,
        orders: rows.map((r) => ({
          ...r,
          amount: Number(r.amount || 0),
          tier_scans: r.tier_scans !== null && r.tier_scans !== undefined ? Number(r.tier_scans) : null
        })),
        total: Number(total || 0),
        page,
        limit,
        totalPages: Math.ceil((total || 0) / limit) || 1
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch payment orders', message: err.message });
    }
  },

  // GET /api/billing/subscription
  getSubscription: async (req, res) => {
    try {
      const status = await getUserSubscriptionStatus(req.user.id);
      if (!status) {
        return res.status(404).json({ success: false, error: 'User profile not found' });
      }

      const [[latestSub]] = await db.query(
        `SELECT s.id, s.plan_type, s.status, s.start_date, s.end_date, s.transaction_id, s.amount, s.created_at,
                st.name AS plan_name, st.scans AS tier_scans, st.price_inr, st.price_usd, st.features
         FROM subscriptions s
         LEFT JOIN subscription_tiers st ON LOWER(s.plan_type) = LOWER(st.slug)
         WHERE s.user_id = ? AND s.status = 'active'
         ORDER BY s.created_at DESC
         LIMIT 1`,
        [req.user.id]
      );

      const tier = await getPlanByIdOrSlug(status.planSlug);

      return res.json({
        success: true,
        isPro: status.isPro,
        isExpired: status.isExpired,
        plan: status.plan,
        planSlug: status.planSlug,
        tierId: status.tierId,
        scansLeft: status.scansLeft,
        daysLeft: status.daysLeft,
        expiresAt: status.expiresAt,
        canBulkUpload: status.canBulkUpload,
        tierDetails: tier,
        activeSubscription: latestSub
          ? {
            id: latestSub.id,
            plan_type: latestSub.plan_type,
            plan_name: latestSub.plan_name || latestSub.plan_type,
            status: latestSub.status,
            amount: latestSub.amount !== null && latestSub.amount !== undefined ? Number(latestSub.amount) : 0,
            transaction_id: latestSub.transaction_id,
            start_date: latestSub.start_date,
            end_date: latestSub.end_date,
            created_at: latestSub.created_at
          }
          : null
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch subscription', message: err.message });
    }
  },

  // GET /api/billing/history
  getHistory: async (req, res) => {
    try {
      const page = req.query.page || 1;
      const limit = req.query.limit || 20;
      const history = await getSubscriptionHistory(req.user.id, { page, limit });
      return res.json({
        success: true,
        subscriptions: history.items,
        items: history.items,
        total: history.total,
        page: history.page,
        limit: history.limit,
        totalPages: history.totalPages
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch subscription history', message: err.message });
    }
  },

  // POST /api/billing/cancel
  cancel: async (req, res) => {
    try {
      const result = await cancelSubscription(req.user.id);
      return res.json({
        success: true,
        message: 'Subscription cancelled successfully. Account reverted to Free plan.',
        cancelled_at: result.cancelled_at,
        subscription: result.subscription
      });
    } catch (err) {
      return res.status(err.status || 500).json({
        success: false,
        error: 'Failed to cancel subscription',
        message: err.message
      });
    }
  }
};

module.exports = billingController;
