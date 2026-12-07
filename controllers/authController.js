const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { sendOtpEmail } = require('../services/emailService');
const { getUserSubscriptionStatus } = require('../services/subscriptionService');
require('dotenv').config();

const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_cheque_key_2026';
const JWT_EXPIRES_IN = '7d';

async function attachCountryMetadata(user) {
  let currencySymbol = 'INR';
  let numericStandard = user.numeric_standard_pref || 2;

  if (user.country_id || user.country) {
    const [rows] = await db.query(
      'SELECT id, name, currency_symbol, iso_code, phone_code, numeric_standard_id FROM countries WHERE id = ? OR LOWER(name) = LOWER(?) LIMIT 1',
      [user.country_id || 0, user.country || '']
    );
    if (rows.length > 0) {
      currencySymbol = rows[0].currency_symbol || currencySymbol;
      if (!user.numeric_standard_pref) {
        numericStandard = rows[0].numeric_standard_id || 2;
      }
    }
  }

  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name || 'User',
    role: user.role || 'user',
    plan: user.plan || user.subscription_plan || 'free',
    scans_remaining: Number(user.scans_remaining ?? user.scans_left ?? 0),
    subscription_expires_at: user.subscription_expires_at || null,
    country: user.country,
    country_id: user.country_id,
    currency_symbol: currencySymbol,
    numeric_standard_pref: numericStandard,
    phone_code: user.phone_code,
    phone_number: user.phone_number,
    company_name: user.company_name || null,
    timezone: user.timezone || 'UTC',
    reminder_days_before: Number(user.reminder_days_before ?? 1),
    notification_before_due: Number(user.notification_before_due ?? user.reminder_days_before ?? 1),
    reminder_time: user.reminder_time || '10:00:00',
    reminders_enabled: Boolean(user.reminders_enabled ?? 1),
    save_to_cloud: Boolean(user.save_to_cloud ?? 1),
    save_cheques_to_cloud: Boolean(user.save_cheques_to_cloud ?? user.save_to_cloud ?? 1),
    whatsapp_notifications: Boolean(user.whatsapp_notifications ?? 0),
    email_notifications: Boolean(user.email_notifications ?? 0),
    numbering_standard: user.numbering_standard || (numericStandard === 1 ? 'indian' : 'international')
  };
}

const authController = {
  // POST /api/auth/send-otp (Flow 1 Step 1.1)
  sendOtp: async (req, res) => {
    try {
      const { email } = req.body || {};
      if (!email || !String(email).includes('@')) {
        return res.status(400).json({ success: false, error: 'A valid email address is required' });
      }

      const cleanEmail = String(email).trim().toLowerCase();
      const code = String(crypto.randomInt(100000, 1000000)); // Cryptographically secure 6-digit OTP
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes TTL

      await db.query(
        'INSERT INTO otp_verifications (email, code, expires_at, attempts) VALUES (?, ?, ?, 0)',
        [cleanEmail, code, expiresAt]
      );

      await sendOtpEmail(cleanEmail, code);

      const response = {
        success: true,
        message: 'OTP sent to your email successfully'
      };
      if (process.env.NODE_ENV !== 'production') {
        response.dev_otp = code; // Helpful for QA/dev testing without SMTP
      }

      return res.json(response);
    } catch (err) {
      console.error('sendOtp error:', err);
      return res.status(500).json({ success: false, error: 'Failed to send OTP', message: err.message });
    }
  },

  // POST /api/auth/verify-otp (Flow 1 Step 1.2)
  verifyOtp: async (req, res) => {
    try {
      const { email, code } = req.body || {};
      if (!email || !code) {
        return res.status(400).json({ success: false, error: 'Email and 6-digit OTP code are required' });
      }

      const cleanEmail = String(email).trim().toLowerCase();
      const cleanCode = String(code).trim();

      const [otpRows] = await db.query(
        `SELECT * FROM otp_verifications
         WHERE email = ? AND code = ? AND expires_at > NOW()
         ORDER BY created_at DESC LIMIT 1`,
        [cleanEmail, cleanCode]
      );

      if (otpRows.length === 0) {
        await db
          .query(
            'UPDATE otp_verifications SET attempts = COALESCE(attempts, 0) + 1 WHERE email = ? ORDER BY created_at DESC LIMIT 1',
            [cleanEmail]
          )
          .catch(() => { });
        return res.status(401).json({ success: false, error: 'Invalid or expired OTP code' });
      }

      // Consume matching OTP record
      await db.query('DELETE FROM otp_verifications WHERE email = ?', [cleanEmail]);

      const [userRows] = await db.query('SELECT * FROM profiles WHERE email = ? LIMIT 1', [cleanEmail]);
      if (userRows.length > 0) {
        const user = userRows[0];
        if (user.is_active === 0) {
          return res.status(403).json({ success: false, error: 'Account is deactivated. Contact support.' });
        }

        await db.query('UPDATE profiles SET is_verified = 1 WHERE id = ?', [user.id]);

        const token = jwt.sign(
          { id: user.id, email: user.email, role: user.role || 'user' },
          JWT_SECRET,
          { expiresIn: JWT_EXPIRES_IN }
        );
        const userResponse = await attachCountryMetadata(user);
        return res.json({
          success: true,
          isNewUser: false,
          token,
          user: userResponse
        });
      }

      return res.json({
        success: true,
        message: 'OTP verified. Please complete signup.',
        isNewUser: true
      });
    } catch (err) {
      console.error('verifyOtp error:', err);
      return res.status(500).json({ success: false, error: 'OTP verification failed', message: err.message });
    }
  },

  // POST /api/auth/complete-setup (Flow 1 Step 1.3)
  completeSetup: async (req, res) => {
    try {
      const {
        email,
        password,
        full_name,
        role = 'user',
        country = 'India',
        phone_code = '',
        phone_number = '',
        phone = '',
        timezone = 'Asia/Kolkata',
        company_name = null
      } = req.body || {};

      if (!email || !password || !full_name) {
        return res.status(400).json({
          success: false,
          error: 'Email, password, and full_name are required'
        });
      }

      const cleanEmail = String(email).trim().toLowerCase();
      const [existing] = await db.query('SELECT id FROM profiles WHERE email = ? LIMIT 1', [cleanEmail]);
      if (existing.length > 0) {
        return res.status(409).json({
          success: false,
          error: 'Account with this email already exists'
        });
      }

      // Resolve country_id, currency_symbol, and numeric_standard_pref
      let countryId = null;
      let currencySymbol = 'INR';
      let numericStandardPref = 2;
      let resolvedPhoneCode = phone_code;

      const [countryRows] = await db.query(
        'SELECT id, name, currency_symbol, phone_code, numeric_standard_id FROM countries WHERE LOWER(name) = LOWER(?) OR id = ? LIMIT 1',
        [String(country), Number(country) || 0]
      );
      if (countryRows.length > 0) {
        countryId = countryRows[0].id;
        currencySymbol = countryRows[0].currency_symbol || 'INR';
        numericStandardPref =
          countryRows[0].name.toLowerCase() === 'india' ? 1 : countryRows[0].numeric_standard_id || 2;
        if (!resolvedPhoneCode) resolvedPhoneCode = countryRows[0].phone_code || '';
      } else if (String(country).toLowerCase() === 'india') {
        numericStandardPref = 1;
      }

      // Resolve Free tier quota (default 2 scans)
      const [[freeTier]] = await db.query(
        "SELECT id, scans FROM subscription_tiers WHERE slug = 'free' LIMIT 1"
      );
      const initialScans = freeTier ? Number(freeTier.scans) : 2;
      const freeTierId = freeTier ? freeTier.id : null;

      const userId = crypto.randomUUID();
      const hashedPassword = await bcrypt.hash(String(password), 10);
      const allowedRole = ['user', 'business_owner'].includes(role) ? role : 'user';
      const finalPhone = phone_number || phone || '';

      await db.query(
        `INSERT INTO profiles (
           id, email, password_hash, full_name, country_id, country,
           phone_code, phone_number, role, is_active, is_verified,
           subscription_plan, plan, subscription_tier_id, scans_remaining, scans_left,
           company_name, timezone, numeric_standard_pref, reminders_enabled
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'starter', 'free', ?, ?, ?, ?, ?, ?, 1)`,
        [
          userId,
          cleanEmail,
          hashedPassword,
          full_name.trim(),
          countryId,
          countryRows[0]?.name || String(country),
          resolvedPhoneCode,
          finalPhone,
          allowedRole,
          freeTierId,
          initialScans,
          initialScans,
          company_name,
          timezone || 'UTC',
          numericStandardPref
        ]
      );

      const token = jwt.sign(
        { id: userId, email: cleanEmail, role: allowedRole },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN }
      );

      return res.status(201).json({
        success: true,
        token,
        user: {
          id: userId,
          email: cleanEmail,
          full_name: full_name.trim(),
          role: allowedRole,
          plan: 'free',
          scans_remaining: initialScans,
          country: countryRows[0]?.name || String(country),
          country_id: countryId,
          currency_symbol: currencySymbol,
          numeric_standard_pref: numericStandardPref,
          phone_code: resolvedPhoneCode,
          phone_number: finalPhone,
          timezone: timezone || 'UTC'
        }
      });
    } catch (err) {
      console.error('completeSetup error:', err);
      return res.status(500).json({ success: false, error: 'Setup failed', message: err.message });
    }
  },

  // POST /api/auth/login (Flow 1 Step 1.4)
  login: async (req, res) => {
    try {
      const { email, password } = req.body || {};
      if (!email || !password) {
        return res.status(400).json({ success: false, error: 'Email and password are required' });
      }

      const [rows] = await db.query('SELECT * FROM profiles WHERE email = ? LIMIT 1', [
        String(email).trim().toLowerCase()
      ]);
      if (rows.length === 0) {
        return res.status(401).json({ success: false, error: 'Invalid email or password' });
      }

      const user = rows[0];
      if (user.is_active === 0) {
        return res.status(403).json({ success: false, error: 'Account is deactivated. Please contact admin.' });
      }

      let isMatch = false;
      if (user.password_hash) {
        if (user.password_hash.startsWith('$2')) {
          isMatch = await bcrypt.compare(String(password), user.password_hash);
        } else {
          isMatch = user.password_hash === String(password);
        }
      }

      if (!isMatch) {
        return res.status(401).json({ success: false, error: 'Invalid email or password' });
      }

      const token = jwt.sign(
        { id: user.id, email: user.email, role: user.role || 'user' },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN }
      );

      const userResponse = await attachCountryMetadata(user);
      return res.json({
        success: true,
        token,
        user: userResponse
      });
    } catch (err) {
      console.error('Login error:', err);
      return res.status(500).json({ success: false, error: 'Internal server error', message: err.message });
    }
  },

  // GET /api/auth/me
  getProfile: async (req, res) => {
    try {
      const userId = req.user.id;
      const [rows] = await db.query('SELECT * FROM profiles WHERE id = ? LIMIT 1', [userId]);
      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'User profile not found' });
      }

      const userResponse = await attachCountryMetadata(rows[0]);
      const subscription = await getUserSubscriptionStatus(userId);
      return res.json({
        ...userResponse,
        subscription,
        user: userResponse
      });
    } catch (err) {
      console.error('Profile error:', err);
      return res.status(500).json({ success: false, error: 'Failed to fetch profile', message: err.message });
    }
  },

  // PUT /api/auth/update-profile
  updateProfile: async (req, res) => {
    try {
      const userId = req.user.id;
      const allowed = [
        'full_name',
        'phone_number',
        'phone_code',
        'company_name',
        'country',
        'timezone',
        'numeric_standard_pref',
        'numbering_standard',
        'reminder_days_before',
        'notification_before_due',
        'reminder_time',
        'reminders_enabled',
        'save_to_cloud',
        'save_cheques_to_cloud',
        'whatsapp_notifications',
        'email_notifications'
      ];

      const updates = [];
      const values = [];

      for (const field of allowed) {
        if (req.body[field] !== undefined) {
          if (field === 'numbering_standard' || field === 'numeric_standard_pref') {
            const str = String(req.body[field]).toLowerCase();
            const numId = (str === '1' || str === 'indian') ? 1 : 2;
            updates.push('numbering_standard = ?', 'numeric_standard_pref = ?');
            values.push(numId === 1 ? 'indian' : 'international', numId);
            continue;
          }
          if (field === 'notification_before_due' || field === 'reminder_days_before') {
            const days = parseInt(req.body[field], 10);
            if (!Number.isNaN(days)) {
              updates.push('notification_before_due = ?', 'reminder_days_before = ?');
              values.push(days, days);
            }
            continue;
          }
          if (field === 'save_cheques_to_cloud' || field === 'save_to_cloud') {
            const val = req.body[field] === true || req.body[field] === 1 || req.body[field] === '1' ? 1 : 0;
            updates.push('save_cheques_to_cloud = ?', 'save_to_cloud = ?');
            values.push(val, val);
            continue;
          }
          updates.push(`${field} = ?`);
          values.push(req.body[field]);
        }
      }

      if (updates.length === 0) {
        return res.status(400).json({ success: false, error: 'No valid profile fields provided' });
      }

      await db.query(`UPDATE profiles SET ${updates.join(', ')} WHERE id = ?`, [...values, userId]);
      const [[updated]] = await db.query('SELECT * FROM profiles WHERE id = ? LIMIT 1', [userId]);
      const userResponse = await attachCountryMetadata(updated);

      return res.json({
        success: true,
        message: 'Profile updated successfully',
        user: userResponse
      });
    } catch (err) {
      console.error('updateProfile error:', err);
      return res.status(500).json({ success: false, error: 'Failed to update profile', message: err.message });
    }
  },

  // POST /api/auth/change-password
  changePassword: async (req, res) => {
    try {
      const userId = req.user.id;
      const { old_password, new_password } = req.body || {};

      if (!old_password || !new_password) {
        return res.status(400).json({ success: false, error: 'old_password and new_password are required' });
      }
      if (String(new_password).length < 6) {
        return res.status(400).json({ success: false, error: 'New password must be at least 6 characters' });
      }

      const [[user]] = await db.query('SELECT password_hash FROM profiles WHERE id = ? LIMIT 1', [userId]);
      if (!user) {
        return res.status(404).json({ success: false, error: 'User not found' });
      }

      const validOld = user.password_hash?.startsWith('$2')
        ? await bcrypt.compare(String(old_password), user.password_hash)
        : user.password_hash === String(old_password);

      if (!validOld) {
        return res.status(401).json({ success: false, error: 'Current password is incorrect' });
      }

      const hashed = await bcrypt.hash(String(new_password), 10);
      await db.query('UPDATE profiles SET password_hash = ? WHERE id = ?', [hashed, userId]);

      return res.json({ success: true, message: 'Password updated' });
    } catch (err) {
      console.error('changePassword error:', err);
      return res.status(500).json({ success: false, error: 'Failed to change password', message: err.message });
    }
  },

  // PUT /api/auth/fcm-token (Flow 1 Step 1.5)
  updateFcmToken: async (req, res) => {
    try {
      const userId = req.user.id;
      const { fcm_token } = req.body || {};
      if (!fcm_token || typeof fcm_token !== 'string') {
        return res.status(400).json({ success: false, error: 'fcm_token is required' });
      }

      await db.query('UPDATE profiles SET fcm_token = ? WHERE id = ?', [fcm_token.trim(), userId]);
      return res.json({ success: true, message: 'FCM Token updated successfully' });
    } catch (err) {
      console.error('updateFcmToken error:', err);
      return res.status(500).json({ success: false, error: 'Failed to update FCM token', message: err.message });
    }
  }
};

module.exports = authController;
