const db = require('../config/db');

/**
 * Normalizes numbering standard input to standard string ('indian' or 'international')
 * and preference ID (1 for Indian, 2 for International).
 */
function normalizeNumberingStandard(val) {
  if (val === undefined || val === null) return null;
  const str = String(val).trim().toLowerCase();
  if (str === '1' || str === 'indian' || str === 'indian standard' || str === 'in') {
    return { standard: 'indian', prefId: 1, label: 'Indian Standard (1,00,000.00)' };
  }
  if (str === '2' || str === 'international' || str === 'international standard' || str === 'intl' || str === 'us') {
    return { standard: 'international', prefId: 2, label: 'International Standard (100,000.00)' };
  }
  return null;
}

/**
 * Normalizes reminder time string (HH:mm, HH:mm:ss, or 12-hour with AM/PM) into standard 24-hr 'HH:mm:ss'.
 */
function normalizeReminderTime(val) {
  if (!val) return null;
  const str = String(val).trim();

  // 12-hour AM/PM format (e.g. "10:30 AM", "09:15 PM")
  const ampmMatch = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (ampmMatch) {
    let hour = parseInt(ampmMatch[1], 10);
    const min = parseInt(ampmMatch[2], 10);
    const sec = ampmMatch[3] ? parseInt(ampmMatch[3], 10) : 0;
    const isPM = ampmMatch[4].toUpperCase() === 'PM';

    if (hour < 1 || hour > 12 || min < 0 || min > 59 || sec < 0 || sec > 59) return null;
    if (isPM && hour < 12) hour += 12;
    if (!isPM && hour === 12) hour = 0;

    return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  // 24-hour format (e.g. "10:00", "14:30:00")
  const match24 = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (match24) {
    const hour = parseInt(match24[1], 10);
    const min = parseInt(match24[2], 10);
    const sec = match24[3] ? parseInt(match24[3], 10) : 0;

    if (hour < 0 || hour > 23 || min < 0 || min > 59 || sec < 0 || sec > 59) return null;
    return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  return null;
}

/**
 * Normalizes boolean inputs (true, false, 1, 0, "true", "false", "1", "0").
 */
function normalizeBoolean(val) {
  if (val === true || val === 1 || val === '1') return 1;
  if (val === false || val === 0 || val === '0') return 0;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (s === 'true' || s === 'yes' || s === 'on') return 1;
    if (s === 'false' || s === 'no' || s === 'off') return 0;
  }
  return null;
}

/**
 * Normalizes notification_before_due days.
 */
function normalizeDaysBefore(val) {
  if (val === undefined || val === null) return null;
  const num = parseInt(val, 10);
  if (Number.isNaN(num) || num < 0 || num > 365) return null;
  return num;
}

/**
 * Formats a raw profiles record into clean, unified settings payload.
 */
function formatSettingsResponse(profile) {
  if (!profile) return null;

  const numStd = normalizeNumberingStandard(profile.numbering_standard || profile.numeric_standard_pref) || {
    standard: 'indian',
    prefId: 1,
    label: 'Indian Standard (1,00,000.00)'
  };

  const notificationDays =
    profile.notification_before_due !== null && profile.notification_before_due !== undefined
      ? Number(profile.notification_before_due)
      : Number(profile.reminder_days_before ?? 1);

  const saveCloud = Boolean(
    profile.save_cheques_to_cloud !== null && profile.save_cheques_to_cloud !== undefined
      ? profile.save_cheques_to_cloud
      : profile.save_to_cloud ?? 1
  );

  return {
    user_id: profile.id,
    numbering_standard: numStd.standard,
    numeric_standard_pref: numStd.prefId,
    numbering_standard_label: numStd.label,
    reminder_time: profile.reminder_time || '10:00:00',
    notification_before_due: notificationDays,
    reminder_days_before: notificationDays,
    timezone: profile.timezone || 'UTC',
    whatsapp_notifications: Boolean(profile.whatsapp_notifications ?? 0),
    email_notifications: Boolean(profile.email_notifications ?? 0),
    save_cheques_to_cloud: saveCloud,
    save_to_cloud: saveCloud,
    reminders_enabled: Boolean(profile.reminders_enabled ?? 1),
    updated_at: profile.updated_at
  };
}

const settingsController = {
  /**
   * GET /api/settings or GET /api/settings/update
   * Retrieves current application settings for the authenticated user.
   */
  getSettings: async (req, res) => {
    try {
      const userId = req.user?.id || req.query?.user_id;
      if (!userId) {
        return res.status(401).json({ success: false, error: 'Unauthorized: User ID not found' });
      }

      const [[profile]] = await db.query(
        `SELECT id, email, timezone, numbering_standard, numeric_standard_pref,
                notification_before_due, reminder_days_before, reminder_time,
                whatsapp_notifications, email_notifications, save_cheques_to_cloud,
                save_to_cloud, reminders_enabled, updated_at
         FROM profiles WHERE id = ? LIMIT 1`,
        [userId]
      );

      if (!profile) {
        return res.status(404).json({ success: false, error: 'User profile not found' });
      }

      return res.json({
        success: true,
        data: formatSettingsResponse(profile),
        settings: formatSettingsResponse(profile)
      });
    } catch (err) {
      console.error('getSettings error:', err);
      return res.status(500).json({ success: false, error: 'Failed to retrieve settings', message: err.message });
    }
  },

  /**
   * PUT / POST / PATCH /api/settings/update or /api/settings
   * Updates application preferences:
   * - numbering_standard (or numeric_standard_pref)
   * - reminder_time
   * - notification_before_due (or reminder_days_before)
   * - timezone
   * - whatsapp_notifications
   * - email_notifications
   * - save_cheques_to_cloud (or save_to_cloud)
   * - reminders_enabled
   */
  updateSettings: async (req, res) => {
    try {
      const userId = req.user?.id || req.body?.user_id || req.query?.user_id;
      if (!userId) {
        return res.status(401).json({ success: false, error: 'Unauthorized: User ID not found' });
      }

      const [[existing]] = await db.query('SELECT id FROM profiles WHERE id = ? LIMIT 1', [userId]);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'User profile not found' });
      }

      const body = req.body || {};
      const updates = [];
      const values = [];

      // 1. numbering_standard / numeric_standard_pref
      const rawNumberingStandard = body.numbering_standard !== undefined ? body.numbering_standard : body.numeric_standard_pref;
      if (rawNumberingStandard !== undefined) {
        const normalized = normalizeNumberingStandard(rawNumberingStandard);
        if (!normalized) {
          return res.status(400).json({
            success: false,
            error: 'Invalid numbering_standard',
            message: 'Allowed values: "indian" (1) or "international" (2)'
          });
        }
        updates.push('numbering_standard = ?', 'numeric_standard_pref = ?');
        values.push(normalized.standard, normalized.prefId);
      }

      // 2. reminder_time
      if (body.reminder_time !== undefined) {
        const normalizedTime = normalizeReminderTime(body.reminder_time);
        if (!normalizedTime) {
          return res.status(400).json({
            success: false,
            error: 'Invalid reminder_time',
            message: 'Expected format HH:mm or HH:mm:ss in 24h format (e.g. "10:00:00") or 12h format (e.g. "10:00 AM")'
          });
        }
        updates.push('reminder_time = ?');
        values.push(normalizedTime);
      }

      // 3. notification_before_due / reminder_days_before
      const rawDaysBefore = body.notification_before_due !== undefined ? body.notification_before_due : body.reminder_days_before;
      if (rawDaysBefore !== undefined) {
        const days = normalizeDaysBefore(rawDaysBefore);
        if (days === null) {
          return res.status(400).json({
            success: false,
            error: 'Invalid notification_before_due',
            message: 'notification_before_due must be a non-negative integer (e.g. 0, 1, 2, 3)'
          });
        }
        updates.push('notification_before_due = ?', 'reminder_days_before = ?');
        values.push(days, days);
      }

      // 4. timezone
      if (body.timezone !== undefined) {
        const tz = String(body.timezone).trim();
        if (!tz) {
          return res.status(400).json({
            success: false,
            error: 'Invalid timezone',
            message: 'Timezone must be a non-empty string (e.g. "Asia/Kolkata", "UTC")'
          });
        }
        updates.push('timezone = ?');
        values.push(tz);
      }

      // 5. whatsapp_notifications
      if (body.whatsapp_notifications !== undefined) {
        const val = normalizeBoolean(body.whatsapp_notifications);
        if (val === null) {
          return res.status(400).json({
            success: false,
            error: 'Invalid whatsapp_notifications',
            message: 'Expected boolean or 1/0'
          });
        }
        updates.push('whatsapp_notifications = ?');
        values.push(val);
      }

      // 6. email_notifications
      if (body.email_notifications !== undefined) {
        const val = normalizeBoolean(body.email_notifications);
        if (val === null) {
          return res.status(400).json({
            success: false,
            error: 'Invalid email_notifications',
            message: 'Expected boolean or 1/0'
          });
        }
        updates.push('email_notifications = ?');
        values.push(val);
      }

      // 7. save_cheques_to_cloud / save_to_cloud
      const rawSaveToCloud = body.save_cheques_to_cloud !== undefined ? body.save_cheques_to_cloud : body.save_to_cloud;
      if (rawSaveToCloud !== undefined) {
        const val = normalizeBoolean(rawSaveToCloud);
        if (val === null) {
          return res.status(400).json({
            success: false,
            error: 'Invalid save_cheques_to_cloud',
            message: 'Expected boolean or 1/0'
          });
        }
        updates.push('save_cheques_to_cloud = ?', 'save_to_cloud = ?');
        values.push(val, val);
      }

      // 8. reminders_enabled (optional master toggle)
      if (body.reminders_enabled !== undefined) {
        const val = normalizeBoolean(body.reminders_enabled);
        if (val !== null) {
          updates.push('reminders_enabled = ?');
          values.push(val);
        }
      }

      if (updates.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'No valid settings fields provided',
          message:
            'Provide at least one of: numbering_standard, reminder_time, notification_before_due, timezone, whatsapp_notifications, email_notifications, save_cheques_to_cloud, reminders_enabled'
        });
      }

      await db.query(`UPDATE profiles SET ${updates.join(', ')} WHERE id = ?`, [...values, userId]);

      const [[updatedProfile]] = await db.query(
        `SELECT id, email, timezone, numbering_standard, numeric_standard_pref,
                notification_before_due, reminder_days_before, reminder_time,
                whatsapp_notifications, email_notifications, save_cheques_to_cloud,
                save_to_cloud, reminders_enabled, updated_at
         FROM profiles WHERE id = ? LIMIT 1`,
        [userId]
      );

      const formatted = formatSettingsResponse(updatedProfile);

      return res.json({
        success: true,
        message: 'Settings updated successfully',
        data: formatted,
        settings: formatted
      });
    } catch (err) {
      console.error('updateSettings error:', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to update settings',
        message: err.message
      });
    }
  }
};

module.exports = settingsController;
