const jwt = require('jsonwebtoken');
const { getUserSubscriptionStatus } = require('../services/subscriptionService');
require('dotenv').config();

const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_cheque_key_2026';

/**
 * Authentication & Subscription Guard (Section 2.1 & 2.2)
 * Verifies JWT Bearer token and injects real-time subscription status
 * (isPro, plan, scansLeft, daysLeft, canBulkUpload, timezone, numeric_standard_pref) into req.user.
 */
module.exports = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader) {
    return res.status(401).json({ success: false, message: 'Access denied. No token provided.' });
  }

  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = { ...decoded };

    // Inject live subscription & preference context from DB
    try {
      const subStatus = await getUserSubscriptionStatus(decoded.id);
      if (subStatus) {
        req.user.isPro = subStatus.isPro;
        req.user.plan = subStatus.plan;
        req.user.planSlug = subStatus.planSlug;
        req.user.scansLeft = subStatus.scansLeft;
        req.user.daysLeft = subStatus.daysLeft;
        req.user.canBulkUpload = subStatus.canBulkUpload;
        req.user.timezone = subStatus.timezone;
        req.user.numeric_standard_pref = subStatus.numeric_standard_pref;
        req.user.reminder_days_before = subStatus.reminder_days_before;
        req.user.reminder_time = subStatus.reminder_time;
        req.user.reminders_enabled = subStatus.reminders_enabled;
        req.user.subscription = subStatus;
      }
    } catch (subErr) {
      console.warn('Subscription context injection warning:', subErr.message);
    }

    return next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token.' });
  }
};
