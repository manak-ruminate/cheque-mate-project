const cron = require('node-cron');
const db = require('../config/db');
const { sendPushNotification } = require('../services/fcmService');
const { logServerError } = require('../utils/auditLogger');

/**
 * Flow 7.2: Daily Morning Push Notification Briefing Cron (0 8 * * *)
 * Aggregates pending cheques due today per user and sends FCM summary push.
 */
async function sendDailyPushBriefings() {
  try {
    const [rows] = await db.query(
      `SELECT p.id as user_id, p.fcm_token, COUNT(c.id) as pending_count, COALESCE(SUM(c.amount), 0) as total_amount
       FROM cheques c
       INNER JOIN profiles p ON c.user_id = p.id
       WHERE c.due_date = CURDATE()
         AND c.status = 'pending'
         AND p.reminders_enabled = 1
         AND p.fcm_token IS NOT NULL
         AND p.fcm_token != ''
       GROUP BY p.id, p.fcm_token`
    );

    for (const row of rows) {
      const count = Number(row.pending_count || 0);
      if (count <= 0) continue;

      try {
        await sendPushNotification(
          row.fcm_token,
          '📍 Daily Cheque Summary',
          `You have ${count} cheque${count > 1 ? 's' : ''} pending for today.`,
          { screen: 'PendingCheques', count }
        );
      } catch (err) {
        logServerError(`pushNotificationCron:${row.user_id}`, err);
      }
    }
  } catch (err) {
    logServerError('pushNotificationCron', err);
  }
}

function startPushNotificationCron() {
  return cron.schedule('0 8 * * *', () => {
    sendDailyPushBriefings();
  });
}

module.exports = { startPushNotificationCron, sendDailyPushBriefings };
