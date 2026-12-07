const cron = require('node-cron');
const db = require('../config/db');
const { decryptField } = require('../utils/cryptoUtils');
const { sendWhatsApp } = require('../services/whatsappService');
const { sendChequeReminderEmail } = require('../services/emailService');
const { logServerError } = require('../utils/auditLogger');

/**
 * Flow 7.1: Minutely Multi-Channel Reminder Cron (* * * * *)
 * Fetches due scheduled reminders (remind_at <= NOW()) and dispatches WhatsApp or Email alerts.
 */
async function processDueReminders() {
  try {
    const [dueReminders] = await db.query(
      `SELECT r.id, r.cheque_id, r.type, r.remind_at,
              c.payee_name, c.amount, c.bank_name, c.cheque_number, c.due_date, c.status as cheque_status,
              p.email, p.phone_code, p.phone_number, p.reminders_enabled,
              p.whatsapp_notifications, p.email_notifications
       FROM reminders r
       INNER JOIN cheques c ON r.cheque_id = c.id
       INNER JOIN profiles p ON c.user_id = p.id
       WHERE r.status = 'scheduled'
         AND r.remind_at <= NOW()
         AND c.status = 'pending'
       LIMIT 50`
    );

    for (const row of dueReminders) {
      if (row.reminders_enabled === 0) {
        await db.query("UPDATE reminders SET status = 'failed' WHERE id = ?", [row.id]);
        continue;
      }

      const payeeName = decryptField(row.payee_name) || 'Payee';
      const dueStr = row.due_date ? String(row.due_date).slice(0, 10) : 'soon';
      const formattedAmount = Number(row.amount || 0).toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      });

      try {
        if (row.type === 'whatsapp') {
          const fullPhone = `${row.phone_code || ''}${row.phone_number || ''}`.trim();
          const msg = `🔔 Cheque Reminder: Your cheque for ${payeeName} (₹${formattedAmount}) is due on ${dueStr}.`;
          const waResult = await sendWhatsApp(fullPhone, msg);
          await db.query(
            "UPDATE reminders SET status = 'sent', sent_at = NOW(), wa_message_id = ? WHERE id = ?",
            [waResult.wa_message_id || null, row.id]
          );
        } else {
          await sendChequeReminderEmail(row.email, {
            payee_name: payeeName,
            amount: formattedAmount,
            bank_name: row.bank_name,
            cheque_number: row.cheque_number,
            due_date: dueStr
          });
          await db.query("UPDATE reminders SET status = 'sent', sent_at = NOW() WHERE id = ?", [row.id]);
        }
      } catch (dispatchErr) {
        logServerError(`reminderCron:${row.id}`, dispatchErr);
        await db.query("UPDATE reminders SET status = 'failed' WHERE id = ?", [row.id]);
      }
    }
  } catch (err) {
    logServerError('reminderCron', err);
  }
}

function startReminderCron() {
  return cron.schedule('* * * * *', () => {
    processDueReminders();
  });
}

module.exports = { startReminderCron, processDueReminders };
