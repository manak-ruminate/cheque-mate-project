const db = require('../config/db');
const { scheduleReminder, cancelReminders } = require('../services/reminderService');
const { decryptField } = require('../utils/cryptoUtils');
const { normalizeToGregorianISO } = require('../utils/dateUtils');

const reminderController = {
  // 1. GET /api/reminders or GET /api/reminders/list
  getMyReminders: async (req, res) => {
    try {
      const userId = req.user.id;
      const [rows] = await db.query(
        `SELECT r.*, c.payee_name, c.amount, c.bank_name, c.cheque_number, c.due_date, c.status as cheque_status
         FROM reminders r
         INNER JOIN cheques c ON r.cheque_id = c.id
         WHERE c.user_id = ?
         ORDER BY r.remind_at ASC`,
        [userId]
      );

      return res.json({
        success: true,
        items: rows.map((r) => ({
          ...r,
          payee_name: decryptField(r.payee_name),
          amount: r.amount !== null && r.amount !== undefined ? Number(r.amount) : 0
        }))
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch reminders', message: err.message });
    }
  },

  // 2. GET /api/reminders/:id
  getReminderById: async (req, res) => {
    try {
      const { id } = req.params;
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';

      const [rows] = await db.query(
        `SELECT r.*, c.payee_name, c.amount, c.bank_name, c.cheque_number, c.due_date, c.status as cheque_status
         FROM reminders r
         INNER JOIN cheques c ON r.cheque_id = c.id
         WHERE r.id = ? ${isAdmin ? '' : 'AND c.user_id = ?'} LIMIT 1`,
        isAdmin ? [id] : [id, userId]
      );

      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'Reminder not found' });
      }

      const reminder = {
        ...rows[0],
        payee_name: decryptField(rows[0].payee_name),
        amount: rows[0].amount !== null && rows[0].amount !== undefined ? Number(rows[0].amount) : 0
      };

      return res.json({ success: true, reminder });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch reminder', message: err.message });
    }
  },

  // 3. PUT /api/reminders/:id (Update single reminder record)
  updateReminder: async (req, res) => {
    try {
      const { id } = req.params;
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      const { remind_at, status, type } = req.body || {};

      // Verify reminder ownership
      const [rows] = await db.query(
        `SELECT r.*, c.user_id FROM reminders r
         INNER JOIN cheques c ON r.cheque_id = c.id
         WHERE r.id = ? ${isAdmin ? '' : 'AND c.user_id = ?'} LIMIT 1`,
        isAdmin ? [id] : [id, userId]
      );

      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'Reminder not found' });
      }

      const updates = [];
      const values = [];

      if (remind_at) {
        updates.push('remind_at = ?');
        values.push(remind_at);
      }

      if (status) {
        const validStatuses = ['scheduled', 'sent', 'failed'];
        const normalizedStatus = String(status).toLowerCase();
        if (!validStatuses.includes(normalizedStatus)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid reminder status. Allowed: scheduled, sent, failed'
          });
        }
        updates.push('status = ?');
        values.push(normalizedStatus);
      }

      if (type) {
        const validTypes = ['whatsapp', 'email'];
        const normalizedType = String(type).toLowerCase();
        if (!validTypes.includes(normalizedType)) {
          return res.status(400).json({
            success: false,
            error: 'Invalid reminder type. Allowed: whatsapp, email'
          });
        }
        updates.push('type = ?');
        values.push(normalizedType);
      }

      if (updates.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'No valid fields provided for update (remind_at, status, type)'
        });
      }

      values.push(id);
      await db.query(`UPDATE reminders SET ${updates.join(', ')} WHERE id = ?`, values);

      const [[updated]] = await db.query('SELECT * FROM reminders WHERE id = ? LIMIT 1', [id]);
      return res.json({
        success: true,
        message: 'Reminder updated successfully',
        reminder: updated
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to update reminder', message: err.message });
    }
  },

  // 4. POST /api/reminders/:chequeId/reschedule or PUT /api/reminders/cheque/:chequeId
  rescheduleReminder: async (req, res) => {
    try {
      const chequeId = req.params.chequeId || req.params.id;
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      const { due_date, reminder_days_before, reminder_time, timezone } = req.body || {};

      const [[cheque]] = await db.query(
        `SELECT id, due_date, reminder_days_before, reminder_time, reminders_enabled, status FROM cheques
         WHERE id = ? ${isAdmin ? '' : 'AND user_id = ?'} LIMIT 1`,
        isAdmin ? [chequeId] : [chequeId, userId]
      );

      if (!cheque) {
        return res.status(404).json({ success: false, error: 'Cheque not found' });
      }

      const effectiveDueDate = due_date ? normalizeToGregorianISO(due_date) : cheque.due_date;
      const effectiveDaysBefore =
        reminder_days_before !== undefined ? Number(reminder_days_before) : (cheque.reminder_days_before ?? 1);
      const effectiveTime = reminder_time || cheque.reminder_time || '10:00:00';

      // Keep cheque record in sync
      await db.query(
        `UPDATE cheques SET
           due_date = ?,
           reminder_days_before = ?,
           reminder_time = ?,
           reminders_enabled = 1
         WHERE id = ?`,
        [effectiveDueDate, effectiveDaysBefore, effectiveTime, chequeId]
      );

      const reminders = await scheduleReminder({
        chequeId,
        dueDate: effectiveDueDate,
        reminderDaysBefore: effectiveDaysBefore,
        reminderTime: effectiveTime,
        timezone: timezone || req.user.timezone || 'UTC'
      });

      return res.json({
        success: true,
        message: 'Reminders updated and rescheduled successfully',
        cheque_id: chequeId,
        due_date: effectiveDueDate,
        reminder_days_before: effectiveDaysBefore,
        reminder_time: effectiveTime,
        reminders
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to reschedule reminders', message: err.message });
    }
  },

  // 5. DELETE /api/reminders/:id
  deleteReminder: async (req, res) => {
    try {
      const [result] = await db.query(
        `DELETE r FROM reminders r
         INNER JOIN cheques c ON r.cheque_id = c.id
         WHERE r.id = ? AND c.user_id = ?`,
        [req.params.id, req.user.id]
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Reminder not found' });
      }
      return res.json({ success: true, message: 'Reminder deleted' });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to delete reminder', message: err.message });
    }
  }
};

module.exports = reminderController;
