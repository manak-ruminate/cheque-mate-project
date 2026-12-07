const crypto = require('crypto');
const db = require('../config/db');
const { decryptField } = require('../utils/cryptoUtils');
const { sendUserBatchSummary } = require('../services/emailService');

const batchController = {
  // GET /api/batches
  getBatches: async (req, res) => {
    try {
      const userId = req.user.id;
      const [rows] = await db.query(
        `SELECT b.*, cl.name as client_name,
                (SELECT COUNT(*) FROM cheques c WHERE c.batch_id = b.id) as cheque_count,
                (SELECT COALESCE(SUM(c.amount), 0) FROM cheques c WHERE c.batch_id = b.id) as total_amount
         FROM cheque_batches b
         LEFT JOIN clients cl ON b.client_id = cl.id
         WHERE b.user_id = ?
         ORDER BY b.created_at DESC`,
        [userId]
      );
      return res.json({ success: true, items: rows });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch batches', message: err.message });
    }
  },

  // POST /api/batches (Flow 9: Initialize Batch Session)
  createBatch: async (req, res) => {
    try {
      const userId = req.user.id;
      const { client_id = null, note = null } = req.body || {};
      const batchId = crypto.randomUUID();

      await db.query(
        `INSERT INTO cheque_batches (id, user_id, client_id, status, note)
         VALUES (?, ?, ?, 'Processing', ?)`,
        [batchId, userId, client_id, note]
      );

      return res.status(201).json({
        success: true,
        batchId,
        status: 'Processing'
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to create batch', message: err.message });
    }
  },

  // GET /api/batches/:id
  getBatchById: async (req, res) => {
    try {
      const { id } = req.params;
      const [[batch]] = await db.query(
        'SELECT * FROM cheque_batches WHERE id = ? AND user_id = ? LIMIT 1',
        [id, req.user.id]
      );
      if (!batch) {
        return res.status(404).json({ success: false, error: 'Batch not found' });
      }

      const [cheques] = await db.query('SELECT * FROM cheques WHERE batch_id = ? ORDER BY created_at DESC', [id]);
      const decryptedCheques = cheques.map((c) => ({
        ...c,
        payee_name: decryptField(c.payee_name),
        account_number: decryptField(c.account_number),
        ifsc_code: decryptField(c.ifsc_code),
        micr_code: decryptField(c.micr_code)
      }));

      return res.json({
        success: true,
        batch,
        cheques: decryptedCheques
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch batch', message: err.message });
    }
  },

  // POST /api/batches/:id/finalize (Flow 9: Complete Batch & Dispatch Consolidated Summary Email)
  finalizeBatch: async (req, res) => {
    try {
      const { id } = req.params;
      const userId = req.user.id;

      const [[batch]] = await db.query(
        'SELECT * FROM cheque_batches WHERE id = ? AND user_id = ? LIMIT 1',
        [id, userId]
      );
      if (!batch) {
        return res.status(404).json({ success: false, error: 'Batch not found' });
      }

      await db.query("UPDATE cheque_batches SET status = 'Completed' WHERE id = ?", [id]);

      const [cheques] = await db.query('SELECT * FROM cheques WHERE batch_id = ?', [id]);
      const decryptedCheques = cheques.map((c) => ({
        ...c,
        payee_name: decryptField(c.payee_name),
        account_number: decryptField(c.account_number)
      }));

      const [[profile]] = await db.query(
        `SELECT p.email, p.numeric_standard_pref, COALESCE(c.currency_symbol, 'INR') as currency_symbol
         FROM profiles p LEFT JOIN countries c ON p.country_id = c.id
         WHERE p.id = ? LIMIT 1`,
        [userId]
      );

      if (profile && profile.email) {
        sendUserBatchSummary(profile.email, id, decryptedCheques, {
          currencySymbol: profile.currency_symbol,
          numericStandardPref: profile.numeric_standard_pref || 2
        }).catch((e) => console.warn('Batch summary email warning:', e.message));
      }

      return res.json({
        success: true,
        message: 'Batch finalized',
        batchId: id,
        status: 'Completed',
        chequeCount: decryptedCheques.length
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to finalize batch', message: err.message });
    }
  }
};

module.exports = batchController;
