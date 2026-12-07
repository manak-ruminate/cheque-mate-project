const db = require('../config/db');
const { encryptField, decryptField } = require('../utils/cryptoUtils');

function decryptUserBank(row) {
  if (!row) return null;
  return {
    ...row,
    bank_name: decryptField(row.bank_name),
    account_name: decryptField(row.account_name),
    account_number: decryptField(row.account_number),
    ifsc_code: decryptField(row.ifsc_code)
  };
}

const bankController = {
  // GET /api/banks/global (Public — Flow 6 Master Bank Catalog)
  getGlobalBanks: async (req, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const search = (req.query.search || '').trim();
      const offset = (page - 1) * limit;

      let where = '1=1';
      const params = [];
      if (search) {
        where += ' AND name LIKE ?';
        params.push(`%${search}%`);
      }

      const [[{ total }]] = await db.query(`SELECT COUNT(*) as total FROM global_banks WHERE ${where}`, params);
      const [rows] = await db.query(
        `SELECT id, name, created_at FROM global_banks WHERE ${where} ORDER BY name ASC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );

      return res.json({
        success: true,
        items: rows,
        total,
        page,
        totalPages: Math.ceil(total / limit) || 1
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch global banks', message: err.message });
    }
  },

  // GET /api/banks/my (Bearer Token — Flow 6 User Bank Vault)
  getMyBanks: async (req, res) => {
    try {
      const userId = req.user.id;
      const [rows] = await db.query(
        `SELECT ub.*, gb.name as global_bank_name
         FROM user_banks ub
         LEFT JOIN global_banks gb ON ub.bank_id = gb.id
         WHERE ub.user_id = ?
         ORDER BY ub.is_default DESC, ub.created_at DESC`,
        [userId]
      );

      return res.json({
        success: true,
        items: rows.map(decryptUserBank)
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch user banks', message: err.message });
    }
  },

  // POST /api/banks/my (Flow 6: AES-128 Encryption + Single Default Enforcement)
  addMyBank: async (req, res) => {
    try {
      const userId = req.user.id;
      const {
        bank_id = null,
        bank_name = null,
        account_name = null,
        account_number,
        ifsc_code = null,
        branch_name = null,
        address = null,
        is_default = false
      } = req.body || {};

      if (!account_number) {
        return res.status(400).json({ success: false, error: 'account_number is required' });
      }

      let resolvedBankName = bank_name;
      if (!resolvedBankName && bank_id) {
        const [[gb]] = await db.query('SELECT name FROM global_banks WHERE id = ? LIMIT 1', [bank_id]);
        if (gb) resolvedBankName = gb.name;
      }

      // Enforce single default clearing account per user
      if (is_default) {
        await db.query('UPDATE user_banks SET is_default = 0 WHERE user_id = ?', [userId]);
      }

      const [result] = await db.query(
        `INSERT INTO user_banks (user_id, bank_id, bank_name, account_name, account_number, ifsc_code, branch_name, address, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          bank_id ? Number(bank_id) : null,
          encryptField(resolvedBankName),
          encryptField(account_name),
          encryptField(String(account_number).trim()),
          encryptField(ifsc_code ? String(ifsc_code).toUpperCase().trim() : null),
          branch_name,
          address,
          is_default ? 1 : 0
        ]
      );

      const [[created]] = await db.query('SELECT * FROM user_banks WHERE id = ? LIMIT 1', [result.insertId]);
      return res.status(201).json({
        success: true,
        id: result.insertId,
        bank: decryptUserBank(created)
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to save bank account', message: err.message });
    }
  },

  // PUT /api/banks/my/:id
  updateMyBank: async (req, res) => {
    try {
      const userId = req.user.id;
      const { id } = req.params;
      const { bank_id, bank_name, account_name, account_number, ifsc_code, branch_name, address, is_default } = req.body || {};

      if (is_default) {
        await db.query('UPDATE user_banks SET is_default = 0 WHERE user_id = ?', [userId]);
      }

      const updates = [];
      const values = [];

      if (bank_id !== undefined) { updates.push('bank_id = ?'); values.push(bank_id ? Number(bank_id) : null); }
      if (bank_name !== undefined) { updates.push('bank_name = ?'); values.push(encryptField(bank_name)); }
      if (account_name !== undefined) { updates.push('account_name = ?'); values.push(encryptField(account_name)); }
      if (account_number !== undefined) { updates.push('account_number = ?'); values.push(encryptField(account_number)); }
      if (ifsc_code !== undefined) { updates.push('ifsc_code = ?'); values.push(encryptField(ifsc_code ? String(ifsc_code).toUpperCase().trim() : null)); }
      if (branch_name !== undefined) { updates.push('branch_name = ?'); values.push(branch_name); }
      if (address !== undefined) { updates.push('address = ?'); values.push(address); }
      if (is_default !== undefined) { updates.push('is_default = ?'); values.push(is_default ? 1 : 0); }

      if (updates.length === 0) {
        return res.status(400).json({ success: false, error: 'No valid fields provided' });
      }

      const [result] = await db.query(
        `UPDATE user_banks SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`,
        [...values, id, userId]
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Bank account not found' });
      }

      const [[updated]] = await db.query('SELECT * FROM user_banks WHERE id = ? LIMIT 1', [id]);
      return res.json({ success: true, bank: decryptUserBank(updated) });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to update bank account', message: err.message });
    }
  },

  // DELETE /api/banks/my/:id
  deleteMyBank: async (req, res) => {
    try {
      const [result] = await db.query('DELETE FROM user_banks WHERE id = ? AND user_id = ?', [
        req.params.id,
        req.user.id
      ]);
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Bank account not found' });
      }
      return res.json({ success: true, message: 'Bank account removed', id: Number(req.params.id) });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to delete bank account', message: err.message });
    }
  }
};

module.exports = bankController;
