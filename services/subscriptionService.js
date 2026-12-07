const crypto = require('crypto');
const db = require('../config/db');

const BULK_ALLOWED_PLANS = new Set([
  'business',
  'enterprise',
  'bulk_2k',
  'bulk_4k',
  'unlimited_lite',
  'pro'
]);

function parseFeatures(rawFeatures, slug, scans) {
  if (Array.isArray(rawFeatures)) {
    return rawFeatures;
  }
  if (typeof rawFeatures === 'string' && rawFeatures.trim()) {
    try {
      const parsed = JSON.parse(rawFeatures);
      if (Array.isArray(parsed)) return parsed;
    } catch (_) {}
  }
  const key = String(slug || '').toLowerCase();
  const list = [`${Number(scans || 0).toLocaleString()} AI Cheque Scans`];
  if (BULK_ALLOWED_PLANS.has(key)) {
    list.push('Bulk Cheque Upload & Batch Processing');
  }
  list.push('Due Date Reminders & Encrypted Vault');
  return list;
}

function formatPlanTier(tier) {
  if (!tier) return null;
  const slug = String(tier.slug || '').toLowerCase();
  return {
    id: tier.id,
    name: tier.name,
    slug: tier.slug,
    scans: Number(tier.scans || 0),
    price_inr: Number(tier.price_inr || 0),
    price_usd: Number(tier.price_usd || 0),
    duration_days: 30,
    can_bulk_upload: BULK_ALLOWED_PLANS.has(slug),
    features: parseFeatures(tier.features, slug, tier.scans),
    is_active: Boolean(tier.is_active)
  };
}

/**
 * Resolve an active subscription tier by numeric ID, slug, or name
 */
async function findActiveTier(planIdentifier) {
  if (planIdentifier === undefined || planIdentifier === null || String(planIdentifier).trim() === '') {
    return null;
  }
  const raw = String(planIdentifier).trim();
  const isNumericId = /^\d+$/.test(raw);

  const [rows] = isNumericId
    ? await db.query(
        'SELECT * FROM subscription_tiers WHERE (id = ? OR LOWER(slug) = LOWER(?) OR LOWER(name) = LOWER(?)) AND is_active = 1 LIMIT 1',
        [Number(raw), raw, raw]
      )
    : await db.query(
        'SELECT * FROM subscription_tiers WHERE (LOWER(slug) = LOWER(?) OR LOWER(name) = LOWER(?)) AND is_active = 1 LIMIT 1',
        [raw, raw]
      );

  return rows[0] || null;
}

/**
 * List all active subscription tiers
 */
async function getAllActivePlans() {
  const [rows] = await db.query(
    'SELECT id, name, slug, scans, price_inr, price_usd, features, is_active FROM subscription_tiers WHERE is_active = 1 ORDER BY price_inr ASC'
  );
  return rows.map(formatPlanTier);
}

/**
 * Fetch a single active subscription tier by ID or slug
 */
async function getPlanByIdOrSlug(planIdentifier) {
  const tier = await findActiveTier(planIdentifier);
  return formatPlanTier(tier);
}

/**
 * Compute real-time subscription & scan quota status for a user
 */
async function getUserSubscriptionStatus(userId) {
  const [[profile]] = await db.query(
    `SELECT id, role, plan, subscription_plan, subscription_tier_id, scans_remaining, scans_left,
            subscription_expires_at, timezone, numeric_standard_pref,
            reminder_days_before, reminder_time, reminders_enabled, country, country_id
     FROM profiles WHERE id = ? LIMIT 1`,
    [userId]
  );

  if (!profile) {
    return null;
  }

  const rawPlan = (profile.plan || profile.subscription_plan || 'free').toLowerCase();
  const scansLeft = Number(
    profile.scans_remaining !== null && profile.scans_remaining !== undefined
      ? profile.scans_remaining
      : profile.scans_left ?? 0
  );

  let daysLeft = null;
  let isExpired = false;
  if (profile.subscription_expires_at) {
    const expiryMs = new Date(profile.subscription_expires_at).getTime();
    const diffMs = expiryMs - Date.now();
    daysLeft = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
    isExpired = diffMs <= 0;
  }

  const isAdmin = profile.role === 'admin';
  const isPro = isAdmin || (rawPlan !== 'free' && !isExpired && scansLeft > 0);
  const canBulkUpload = isAdmin || (BULK_ALLOWED_PLANS.has(rawPlan) && !isExpired);

  return {
    userId: profile.id,
    role: profile.role || 'user',
    plan: profile.plan || profile.subscription_plan || 'Free',
    planSlug: rawPlan,
    tierId: profile.subscription_tier_id || null,
    isPro,
    isExpired,
    scansLeft,
    daysLeft,
    expiresAt: profile.subscription_expires_at || null,
    canBulkUpload,
    timezone: profile.timezone || 'UTC',
    numeric_standard_pref:
      String(profile.numeric_standard_pref || '').toLowerCase() === 'indian'
        ? 1
        : String(profile.numeric_standard_pref || '').toLowerCase() === 'international'
          ? 2
          : Number(profile.numeric_standard_pref) || 2,
    reminder_days_before: Number(profile.reminder_days_before ?? 1),
    reminder_time: profile.reminder_time || '10:00:00',
    reminders_enabled: Boolean(profile.reminders_enabled ?? 1),
    country: profile.country || 'India',
    country_id: profile.country_id || null
  };
}

/**
 * Proactive Subscription & Quota Pre-Check (Flow 2, Step 2.2)
 * Throws structured 403 error if quota <= 0 or subscription expired.
 */
async function validateScanLimit(userId) {
  const status = await getUserSubscriptionStatus(userId);
  if (!status) {
    const err = new Error('User profile not found.');
    err.status = 404;
    throw err;
  }

  // Admins bypass quota restrictions unless explicitly testing; ensure smooth enterprise admin use
  if (status.role === 'admin') {
    return { allowed: true, status };
  }

  if (status.isExpired) {
    const err = new Error('Your subscription has expired. Please renew or upgrade your plan.');
    err.status = 403;
    err.code = 'QUOTA_EXCEEDED';
    throw err;
  }

  if (status.scansLeft <= 0) {
    const err = new Error('Scan quota exhausted. Please upgrade your plan to continue scanning cheques.');
    err.status = 403;
    err.code = 'QUOTA_EXCEEDED';
    throw err;
  }

  return { allowed: true, status };
}

/**
 * Deduct 1 scan credit from user's profile atomically
 */
async function deductScan(userId) {
  await db.query(
    `UPDATE profiles
     SET scans_remaining = GREATEST(0, COALESCE(scans_remaining, 0) - 1),
         scans_left = GREATEST(0, COALESCE(scans_left, 0) - 1)
     WHERE id = ?`,
    [userId]
  );
}

/**
 * Process a SaaS subscription tier purchase (Flow 8, Step 8.1)
 */
async function processPlanPurchase(userId, planIdentifier, transactionId = null, amountOverride = null, currency = 'INR') {
  const tier = await findActiveTier(planIdentifier);

  if (!tier) {
    const err = new Error(`Subscription plan "${planIdentifier}" not found or inactive.`);
    err.status = 404;
    throw err;
  }

  // Idempotency guard if an external gateway transaction_id is passed more than once
  if (transactionId && !String(transactionId).startsWith('tx_')) {
    const [[existingSub]] = await db.query(
      'SELECT * FROM subscriptions WHERE user_id = ? AND transaction_id = ? LIMIT 1',
      [userId, String(transactionId)]
    );
    if (existingSub) {
      return {
        id: existingSub.id,
        plan_type: existingSub.plan_type,
        plan_name: tier.name,
        tier_id: tier.id,
        scansLeft: Number(tier.scans),
        amount: Number(existingSub.amount || 0),
        currency: String(currency || 'INR').toUpperCase(),
        transaction_id: existingSub.transaction_id,
        status: existingSub.status,
        canBulkUpload: BULK_ALLOWED_PLANS.has(String(tier.slug).toLowerCase()),
        startDate: existingSub.start_date ? new Date(existingSub.start_date).toISOString() : null,
        expiresAt: existingSub.end_date ? new Date(existingSub.end_date).toISOString() : null,
        alreadyProcessed: true
      };
    }
  }

  const now = new Date();
  const isFree = String(tier.slug).toLowerCase() === 'free';
  const newExpiry = isFree ? null : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 days
  const subscriptionId = crypto.randomUUID();
  const normalizedCurrency = String(currency || 'INR').toUpperCase();
  const defaultPrice = normalizedCurrency === 'USD' ? Number(tier.price_usd) : Number(tier.price_inr);
  const paidAmount =
    amountOverride !== null && amountOverride !== undefined && amountOverride !== '' && !Number.isNaN(Number(amountOverride))
      ? Number(amountOverride)
      : defaultPrice;

  // Map slug to legacy enum if subscription_plan column is still enum('starter','pro','enterprise')
  const legacyEnumPlan =
    tier.slug === 'enterprise' || tier.slug.startsWith('bulk') || tier.slug === 'unlimited_lite'
      ? 'enterprise'
      : tier.slug === 'business' || tier.slug === 'pro'
        ? 'pro'
        : 'starter';

  const finalTransactionId = transactionId || `tx_${Date.now()}`;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // Expire any previously active subscriptions for this user before activating the new one
    await conn.query(
      `UPDATE subscriptions
       SET status = 'expired',
           end_date = LEAST(COALESCE(end_date, ?), ?)
       WHERE user_id = ? AND status = 'active'`,
      [now, now, userId]
    );

    await conn.query(
      `UPDATE profiles
       SET plan = ?,
           subscription_plan = ?,
           subscription_tier_id = ?,
           scans_remaining = ?,
           scans_left = ?,
           subscription_expires_at = ?
       WHERE id = ?`,
      [tier.slug, legacyEnumPlan, tier.id, tier.scans, tier.scans, newExpiry, userId]
    );

    // Insert immutable transaction audit row in subscriptions table
    await conn.query(
      `INSERT INTO subscriptions (id, user_id, plan_type, status, start_date, end_date, transaction_id, amount)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?)`,
      [subscriptionId, userId, tier.slug, now, newExpiry, finalTransactionId, paidAmount]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return {
    id: subscriptionId,
    plan_type: tier.slug,
    plan_name: tier.name,
    tier_id: tier.id,
    scansLeft: Number(tier.scans),
    amount: paidAmount,
    currency: normalizedCurrency,
    transaction_id: finalTransactionId,
    status: 'active',
    canBulkUpload: BULK_ALLOWED_PLANS.has(String(tier.slug).toLowerCase()),
    startDate: now.toISOString(),
    expiresAt: newExpiry ? newExpiry.toISOString() : null
  };
}

/**
 * Get paginated subscription history for a user
 */
async function getSubscriptionHistory(userId, { page = 1, limit = 20 } = {}) {
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const offset = (safePage - 1) * safeLimit;

  const [[{ total }]] = await db.query(
    'SELECT COUNT(*) AS total FROM subscriptions WHERE user_id = ?',
    [userId]
  );

  const [rows] = await db.query(
    `SELECT s.id, s.user_id, s.plan_type, s.status, s.start_date, s.end_date,
            s.transaction_id, s.amount, s.created_at,
            st.id AS tier_id, st.name AS plan_name, st.scans AS tier_scans
     FROM subscriptions s
     LEFT JOIN subscription_tiers st ON LOWER(s.plan_type) = LOWER(st.slug)
     WHERE s.user_id = ?
     ORDER BY s.created_at DESC
     LIMIT ? OFFSET ?`,
    [userId, safeLimit, offset]
  );

  return {
    items: rows.map((r) => ({
      id: r.id,
      plan_type: r.plan_type,
      plan_name: r.plan_name || r.plan_type,
      tier_id: r.tier_id || null,
      scans: r.tier_scans !== null && r.tier_scans !== undefined ? Number(r.tier_scans) : null,
      status: r.status,
      amount: r.amount !== null && r.amount !== undefined ? Number(r.amount) : 0,
      transaction_id: r.transaction_id,
      start_date: r.start_date,
      end_date: r.end_date,
      created_at: r.created_at
    })),
    total: Number(total || 0),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil((total || 0) / safeLimit) || 1
  };
}

/**
 * Cancel a user's active subscription and revert profile to Free tier
 */
async function cancelSubscription(userId) {
  const status = await getUserSubscriptionStatus(userId);
  if (!status) {
    const err = new Error('User profile not found.');
    err.status = 404;
    throw err;
  }

  const [activeRows] = await db.query(
    "SELECT id, plan_type FROM subscriptions WHERE user_id = ? AND status = 'active'",
    [userId]
  );

  if (activeRows.length === 0 && status.planSlug === 'free') {
    const err = new Error('No active paid subscription found to cancel.');
    err.status = 400;
    throw err;
  }

  const [[freeTier]] = await db.query(
    "SELECT id, scans FROM subscription_tiers WHERE slug = 'free' LIMIT 1"
  );
  const freeTierId = freeTier ? freeTier.id : null;
  const freeScans = freeTier ? Number(freeTier.scans) : 2;
  const now = new Date();

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [cancelResult] = await conn.query(
      `UPDATE subscriptions
       SET status = 'cancelled', end_date = ?
       WHERE user_id = ? AND status = 'active'`,
      [now, userId]
    );

    await conn.query(
      `UPDATE profiles
       SET plan = 'free',
           subscription_plan = 'starter',
           subscription_tier_id = ?,
           scans_remaining = GREATEST(0, LEAST(COALESCE(scans_remaining, 0), ?)),
           scans_left = GREATEST(0, LEAST(COALESCE(scans_left, 0), ?)),
           subscription_expires_at = NULL
       WHERE id = ?`,
      [freeTierId, freeScans, freeScans, userId]
    );

    await conn.commit();

    const updatedStatus = await getUserSubscriptionStatus(userId);
    return {
      cancelledCount: cancelResult.affectedRows || 0,
      cancelled_at: now.toISOString(),
      subscription: updatedStatus
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  getAllActivePlans,
  getPlanByIdOrSlug,
  findActiveTier,
  formatPlanTier,
  getUserSubscriptionStatus,
  validateScanLimit,
  deductScan,
  processPlanPurchase,
  getSubscriptionHistory,
  cancelSubscription,
  BULK_ALLOWED_PLANS
};
