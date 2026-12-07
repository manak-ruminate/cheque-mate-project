const db = require('../config/db');
const { setConfig } = require('./configService');
const { logServerError } = require('../utils/auditLogger');

/**
 * Self-Healing Dynamic Migration Engine (Spec Section 2.3)
 * Runs non-blocking on server boot to guarantee schema readiness,
 * AES-128 VARCHAR(255) column capacity, all 7 SaaS tiers, and seeded configs.
 */
async function runSelfHealingMigrations() {
  console.log('🔧 Running Self-Healing Dynamic Migration Engine...');

  try {
    // 1. Inspect profiles columns & dynamically add any missing enterprise columns
    const [profileCols] = await db.query('SHOW COLUMNS FROM profiles');
    const profileColSet = new Set(profileCols.map((c) => c.Field));

    const profileAdditions = [
      ['scans_remaining', 'INT DEFAULT 2'],
      ['scans_left', 'INT DEFAULT 2'],
      ['subscription_expires_at', 'DATETIME NULL'],
      ['fcm_token', 'TEXT NULL'],
      ['reminders_enabled', 'TINYINT(1) DEFAULT 1'],
      ['reminder_days_before', 'INT DEFAULT 1'],
      ['reminder_time', "TIME DEFAULT '10:00:00'"],
      ['numeric_standard_pref', 'INT DEFAULT 2'],
      ['timezone', "VARCHAR(100) DEFAULT 'UTC'"],
      ['company_name', 'VARCHAR(255) NULL'],
      ['save_to_cloud', 'TINYINT(1) DEFAULT 1'],
      ['numbering_standard', "VARCHAR(50) DEFAULT 'indian'"],
      ['notification_before_due', 'INT DEFAULT 1'],
      ['save_cheques_to_cloud', 'TINYINT(1) DEFAULT 1']
    ];

    for (const [col, def] of profileAdditions) {
      if (!profileColSet.has(col)) {
        await db.query(`ALTER TABLE profiles ADD COLUMN \`${col}\` ${def}`);
        console.log(`  ➕ Added missing profiles.${col}`);
      }
    }

    // 2. Schema hardening for encrypted AES-128 strings (VARCHAR(255)) on cheques & user_banks
    const [chequeCols] = await db.query('SHOW COLUMNS FROM cheques');
    const chequeColSet = new Set(chequeCols.map((c) => c.Field));
    if (!chequeColSet.has('branch_address')) {
      await db.query('ALTER TABLE cheques ADD COLUMN branch_address TEXT NULL AFTER bank_address').catch(() => {});
      console.log('  ➕ Added missing cheques.branch_address');
    }
    if (!chequeColSet.has('deposit_account_number')) {
      await db.query('ALTER TABLE cheques ADD COLUMN deposit_account_number VARCHAR(255) NULL AFTER account_number').catch(() => {});
      console.log('  ➕ Added missing cheques.deposit_account_number');
    }

    await db
      .query(
        `ALTER TABLE cheques
         MODIFY COLUMN payee_name VARCHAR(255) NOT NULL,
         MODIFY COLUMN account_number VARCHAR(255) NULL,
         MODIFY COLUMN ifsc_code VARCHAR(255) NULL,
         MODIFY COLUMN micr_code VARCHAR(255) NULL,
         MODIFY COLUMN status ENUM('pending','deposited','cleared','bounced','cancelled') DEFAULT 'pending'`
      )
      .catch((e) => console.warn('  ⚠️ cheques schema harden skipped:', e.message));

    const [ubCols] = await db.query('SHOW COLUMNS FROM user_banks');
    const ubColSet = new Set(ubCols.map((c) => c.Field));
    if (!ubColSet.has('bank_id')) {
      await db.query('ALTER TABLE user_banks ADD COLUMN bank_id INT NULL AFTER user_id').catch(() => {});
    }
    if (!ubColSet.has('ifsc_code')) {
      await db.query('ALTER TABLE user_banks ADD COLUMN ifsc_code VARCHAR(255) NULL AFTER account_number').catch(() => {});
    }
    if (!ubColSet.has('branch_name')) {
      await db.query('ALTER TABLE user_banks ADD COLUMN branch_name VARCHAR(255) NULL AFTER ifsc_code').catch(() => {});
    }
    await db
      .query(
        `ALTER TABLE user_banks
         MODIFY COLUMN bank_name VARCHAR(255) NULL,
         MODIFY COLUMN account_name VARCHAR(255) NULL,
         MODIFY COLUMN account_number VARCHAR(255) NULL`
      )
      .catch(() => {});

    // 3. Widen subscriptions.plan_type to VARCHAR(50) so all 7 slugs work cleanly
    await db
      .query('ALTER TABLE subscriptions MODIFY COLUMN plan_type VARCHAR(50) NOT NULL')
      .catch(() => {});

    // 3b. Ensure payment_orders table exists for Razorpay order tracking & reconciliation
    await db
      .query(
        `CREATE TABLE IF NOT EXISTS payment_orders (
          id CHAR(36) PRIMARY KEY,
          user_id CHAR(36) NOT NULL,
          plan_type VARCHAR(50) NOT NULL,
          tier_id INT NULL,
          razorpay_order_id VARCHAR(100) UNIQUE NOT NULL,
          razorpay_payment_id VARCHAR(100) NULL,
          razorpay_signature VARCHAR(255) NULL,
          amount DECIMAL(15,2) NOT NULL,
          currency VARCHAR(10) DEFAULT 'INR',
          status ENUM('created','paid','failed') DEFAULT 'created',
          receipt VARCHAR(100) NULL,
          subscription_id CHAR(36) NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          KEY idx_payment_orders_user (user_id),
          CONSTRAINT fk_payment_orders_user FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`
      )
      .catch(() => {});

    // 4. Stabilize all 7 SaaS Subscription Tiers (Flow 8 table)
    const tiers = [
      [
        'Free',
        'free',
        2,
        0.0,
        0.0,
        ['2 AI Cheque Scans', 'Smart OCR Data Extraction', 'Due Date Reminders', 'Local Currency Formatting']
      ],
      [
        'Starter',
        'starter',
        100,
        99.0,
        4.99,
        ['100 AI Cheque Scans / 30 Days', 'Smart OCR & Vision AI Extraction', 'Email & WhatsApp Reminders', 'Encrypted Cloud Cheque Vault']
      ],
      [
        'Business',
        'business',
        500,
        299.0,
        9.99,
        ['500 AI Cheque Scans / 30 Days', 'Bulk Cheque Upload & Batch Processing', 'Client CRM & Multi-Bank Vault', 'Priority Email & WhatsApp Reminders']
      ],
      [
        'Enterprise',
        'enterprise',
        1000,
        499.0,
        14.99,
        ['1,000 AI Cheque Scans / 30 Days', 'Bulk Cheque Upload & Batch Processing', 'Client CRM & Multi-Bank Vault', 'Dedicated Priority Support']
      ],
      [
        'Bulk-2k',
        'bulk_2k',
        2000,
        899.0,
        24.99,
        ['2,000 AI Cheque Scans / 30 Days', 'High-Volume Bulk Upload & Batching', 'Client CRM & Multi-Bank Vault', 'Full Export & Reminder Automation']
      ],
      [
        'Bulk-4k',
        'bulk_4k',
        4000,
        1599.0,
        44.99,
        ['4,000 AI Cheque Scans / 30 Days', 'High-Volume Bulk Upload & Batching', 'Client CRM & Multi-Bank Vault', 'Full Export & Reminder Automation']
      ],
      [
        'Unlimited-Lite',
        'unlimited_lite',
        5000,
        1899.0,
        54.99,
        ['5,000 AI Cheque Scans / 30 Days', 'Enterprise Bulk Upload & Batching', 'Client CRM & Multi-Bank Vault', 'Full Export, Reminders & VIP Support']
      ]
    ];

    for (const [name, slug, scans, priceInr, priceUsd, features] of tiers) {
      await db.query(
        `INSERT INTO subscription_tiers (name, slug, scans, price_inr, price_usd, features, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           scans = VALUES(scans),
           price_inr = VALUES(price_inr),
           price_usd = VALUES(price_usd),
           features = COALESCE(features, VALUES(features))`,
        [name, slug, scans, priceInr, priceUsd, JSON.stringify(features)]
      );
    }

    // 5. Ensure default system_configs exist & seed encrypted API keys from .env if missing in DB
    const defaultConfigs = [
      ['maintenance_mode', '0', 'Set to 1 to block all non-essential API requests'],
      ['app_version_min', '1.0.0', 'Minimum supported mobile app version'],
      ['INTELLIGENCE_MODE', 'AI_FIRST', 'Pipeline mode: AI_FIRST or LOCAL_FIRST'],
      ['GEMINI_API_KEY', process.env.GEMINI_API_KEY || '', 'Encrypted Google Gemini Vision API Key'],
      ['RAZORPAY_KEY_ID', process.env.RAZORPAY_KEY_ID || '', 'Encrypted Razorpay Key ID'],
      ['RAZORPAY_KEY_SECRET', process.env.RAZORPAY_KEY_SECRET || '', 'Encrypted Razorpay Key Secret']
    ];

    for (const [key, val, desc] of defaultConfigs) {
      const [[existing]] = await db.query(
        'SELECT config_key, config_value FROM system_configs WHERE config_key = ? LIMIT 1',
        [key]
      );
      if (!existing || (!existing.config_value && val)) {
        await setConfig(key, val, desc);
      }
    }

    // 6. Ensure default admin has ample scan quota
    await db
      .query(
        `UPDATE profiles
         SET scans_remaining = IF(COALESCE(scans_remaining, 0) < 100, 1000, scans_remaining),
             scans_left = IF(COALESCE(scans_left, 0) < 100, 1000, scans_left)
         WHERE role = 'admin'`
      )
      .catch(() => {});

    console.log('✅ Self-Healing Dynamic Migration Engine completed.');
  } catch (err) {
    console.error('⚠️ Self-Healing Migration warning:', err.message);
    logServerError('selfHealMigration', err);
  }
}

module.exports = { runSelfHealingMigrations };
