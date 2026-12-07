const db = require('../config/db');

const legalController = {
  // GET /api/legal/:type (Public: tos, privacy, refund, referral_terms)
  getDocument: async (req, res) => {
    try {
      const { type } = req.params;
      const [rows] = await db.query(
        'SELECT * FROM legal_docs WHERE type = ? AND is_active = 1 ORDER BY published_at DESC LIMIT 1',
        [type]
      );
      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: `Active legal document "${type}" not found` });
      }
      return res.json({ success: true, document: rows[0] });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch legal document', message: err.message });
    }
  },

  // POST /api/legal/accept (Bearer Token — records compliance acceptance with IP)
  acceptDocument: async (req, res) => {
    try {
      const { doc_id } = req.body || {};
      if (!doc_id) {
        return res.status(400).json({ success: false, error: 'doc_id is required' });
      }

      const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || null;
      await db.query(
        'INSERT INTO user_acceptances (user_id, doc_id, ip_address) VALUES (?, ?, ?)',
        [req.user.id, doc_id, ip]
      );

      return res.status(201).json({ success: true, message: 'Legal document acceptance recorded' });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to record acceptance', message: err.message });
    }
  }
};

module.exports = legalController;
