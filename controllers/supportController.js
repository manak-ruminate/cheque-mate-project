const crypto = require('crypto');
const db = require('../config/db');

const supportController = {
  // GET /api/support/tickets
  getMyTickets: async (req, res) => {
    try {
      const [rows] = await db.query(
        'SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC',
        [req.user.id]
      );
      return res.json({ success: true, items: rows });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch support tickets', message: err.message });
    }
  },

  // POST /api/support/tickets
  createTicket: async (req, res) => {
    try {
      const { subject, message, priority = 'medium' } = req.body || {};
      if (!subject || !message) {
        return res.status(400).json({ success: false, error: 'subject and message are required' });
      }

      const id = crypto.randomUUID();
      const validPriority = ['low', 'medium', 'high'].includes(priority) ? priority : 'medium';

      await db.query(
        `INSERT INTO support_tickets (id, user_id, subject, message, status, priority)
         VALUES (?, ?, ?, ?, 'open', ?)`,
        [id, req.user.id, String(subject).trim(), String(message).trim(), validPriority]
      );

      const [[created]] = await db.query('SELECT * FROM support_tickets WHERE id = ? LIMIT 1', [id]);
      return res.status(201).json({ success: true, ticket: created });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to create support ticket', message: err.message });
    }
  }
};

module.exports = supportController;
