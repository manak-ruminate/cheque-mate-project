const crypto = require('crypto');
const db = require('../config/db');

const clientController = {
  // GET /api/clients (Flow 5: Paginated + Search + Cheque Count)
  getClients: async (req, res) => {
    try {
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 12));
      const search = (req.query.search || '').trim();
      const offset = (page - 1) * limit;

      let where = isAdmin ? '1=1' : 'c.user_id = ?';
      const params = isAdmin ? [] : [userId];

      if (search) {
        where += ' AND (c.name LIKE ? OR c.company LIKE ? OR c.email LIKE ? OR c.phone LIKE ?)';
        params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
      }

      const [[{ total }]] = await db.query(`SELECT COUNT(*) as total FROM clients c WHERE ${where}`, params);
      const [rows] = await db.query(
        `SELECT c.*, (SELECT COUNT(*) FROM cheques ch WHERE ch.client_id = c.id) as cheque_count,
                (SELECT COUNT(*) FROM cheques ch WHERE ch.client_id = c.id) as count
         FROM clients c
         WHERE ${where}
         ORDER BY c.name ASC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );

      const totalPages = Math.ceil(total / limit) || 1;
      const nextPage = page < totalPages ? page + 1 : null;
      const prevPage = page > 1 ? page - 1 : null;

      return res.json({
        success: true,
        items: rows,
        total,
        page,
        limit,
        totalPages,
        nextPage,
        prevPage,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch clients', message: err.message });
    }
  },

  // POST /api/clients
  createClient: async (req, res) => {
    try {
      const userId = req.user.id;
      const {
        name,
        company = null,
        email = null,
        phone = null,
        account_number = null,
        address = null,
        vat_no = null,
        pan_no = null,
        phone_code = null
      } = req.body || {};

      if (!name || !String(name).trim()) {
        return res.status(400).json({ success: false, error: 'Client name is required' });
      }

      const id = crypto.randomUUID();
      await db.query(
        `INSERT INTO clients (id, user_id, name, company, email, phone, account_number, address, vat_no, pan_no, phone_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, userId, name.trim(), company, email, phone, account_number, address, vat_no, pan_no, phone_code]
      );

      const [[created]] = await db.query('SELECT * FROM clients WHERE id = ? LIMIT 1', [id]);
      return res.status(201).json({
        success: true,
        id,
        client: created
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to create client', message: err.message });
    }
  },

  // GET /api/clients/:id
  getClientById: async (req, res) => {
    try {
      const { id } = req.params;
      const isAdmin = req.user.role === 'admin';
      const where = isAdmin ? 'id = ?' : 'id = ? AND user_id = ?';
      const params = isAdmin ? [id] : [id, req.user.id];

      const [rows] = await db.query(`SELECT * FROM clients WHERE ${where} LIMIT 1`, params);
      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'Client not found' });
      }

      const [[{ cheque_count }]] = await db.query(
        'SELECT COUNT(*) as cheque_count FROM cheques WHERE client_id = ?',
        [id]
      );

      return res.json({
        success: true,
        client: { ...rows[0], cheque_count: Number(cheque_count || 0) }
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to fetch client', message: err.message });
    }
  },

  // PUT /api/clients/:id
  updateClient: async (req, res) => {
    try {
      const { id } = req.params;
      const isAdmin = req.user.role === 'admin';
      const where = isAdmin ? 'id = ?' : 'id = ? AND user_id = ?';
      const params = isAdmin ? [id] : [id, req.user.id];

      const allowed = ['name', 'company', 'email', 'phone', 'account_number', 'address', 'vat_no', 'pan_no'];
      const updates = [];
      const values = [];

      for (const field of allowed) {
        if (req.body[field] !== undefined) {
          updates.push(`${field} = ?`);
          values.push(req.body[field]);
        }
      }

      if (updates.length === 0) {
        return res.status(400).json({ success: false, error: 'No valid fields provided for update' });
      }

      const [result] = await db.query(`UPDATE clients SET ${updates.join(', ')} WHERE ${where}`, [...values, ...params]);
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Client not found' });
      }

      const [[updated]] = await db.query('SELECT * FROM clients WHERE id = ? LIMIT 1', [id]);
      return res.json({ success: true, client: updated });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to update client', message: err.message });
    }
  },

  // DELETE /api/clients/:id
  deleteClient: async (req, res) => {
    try {
      const { id } = req.params;
      const isAdmin = req.user.role === 'admin';
      const where = isAdmin ? 'id = ?' : 'id = ? AND user_id = ?';
      const params = isAdmin ? [id] : [id, req.user.id];

      const [result] = await db.query(`DELETE FROM clients WHERE ${where}`, params);
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Client not found' });
      }

      return res.json({ success: true, message: 'Client deleted successfully', id });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to delete client', message: err.message });
    }
  }
};

module.exports = clientController;
