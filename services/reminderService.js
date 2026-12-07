const crypto = require('crypto');
const { DateTime } = require('luxon');
const db = require('../config/db');

/**
 * Flow 3 Step 3.4: Automated Reminder Timezone Calculation using Luxon
 * Parses dueDate in user's local timezone, subtracts reminder_days_before,
 * applies reminder_time, converts to UTC, clears previous reminders,
 * and inserts both 'whatsapp' and 'email' entries with status='scheduled'.
 */
async function scheduleReminder({
  chequeId,
  dueDate,
  reminderDaysBefore = 1,
  reminderTime = '10:00:00',
  timezone = 'UTC'
}) {
  if (!chequeId || !dueDate) return [];

  let cleanDate = '';
  if (dueDate instanceof Date) {
    cleanDate = DateTime.fromJSDate(dueDate).toISODate() || dueDate.toISOString().slice(0, 10);
  } else {
    cleanDate = String(dueDate).trim().slice(0, 10);
  }

  const [hour = 10, minute = 0, second = 0] = String(reminderTime || '10:00:00')
    .split(':')
    .map((n) => parseInt(n, 10) || 0);

  let localDt = DateTime.fromISO(cleanDate, { zone: timezone || 'UTC' });
  if (!localDt.isValid) {
    localDt = DateTime.fromISO(cleanDate, { zone: 'UTC' });
  }
  if (!localDt.isValid) return [];

  const remindUtc = localDt
    .minus({ days: Math.max(0, Number(reminderDaysBefore) || 0) })
    .set({ hour, minute, second, millisecond: 0 })
    .toUTC();

  const remindAtSql = remindUtc.toFormat('yyyy-MM-dd HH:mm:ss');

  // Clear previously scheduled reminders for this cheque
  await db.query("DELETE FROM reminders WHERE cheque_id = ? AND status = 'scheduled'", [chequeId]);

  const created = [];
  for (const type of ['whatsapp', 'email']) {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO reminders (id, cheque_id, remind_at, type, status)
       VALUES (?, ?, ?, ?, 'scheduled')`,
      [id, chequeId, remindAtSql, type]
    );
    created.push({ id, cheque_id: chequeId, remind_at: remindAtSql, type, status: 'scheduled' });
  }

  return created;
}

/**
 * Deactivate upcoming scheduled reminders when a cheque is Cleared, Deposited, Bounced, or Cancelled
 */
async function cancelReminders(chequeId) {
  if (!chequeId) return;
  await db.query("DELETE FROM reminders WHERE cheque_id = ? AND status = 'scheduled'", [chequeId]);
}

module.exports = {
  scheduleReminder,
  cancelReminders
};
