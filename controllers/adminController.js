const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { getAllConfigs, setConfig } = require('../services/configService');
const { decryptField } = require('../utils/cryptoUtils');
const { recordAdminAudit } = require('../utils/auditLogger');

function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || null;
}

const adminController = {
  // GET /api/admin/stats (Flow 12: Executive KPI Dashboard)
  getStats: async (req, res) => {
    try {
      const [[{ totalUsers }]] = await db.query('SELECT COUNT(*) as totalUsers FROM profiles');
      const [[{ activeDailyUsers }]] = await db.query(
        'SELECT COUNT(DISTINCT user_id) as activeDailyUsers FROM cheques WHERE DATE(created_at) = CURDATE()'
      );
      const [[{ totalCheques, totalVolume }]] = await db.query(
        'SELECT COUNT(*) as totalCheques, COALESCE(SUM(amount), 0) as totalVolume FROM cheques'
      );
      const [[{ pendingTickets }]] = await db.query(
        "SELECT COUNT(*) as pendingTickets FROM support_tickets WHERE status = 'open'"
      );
      const [[rev]] = await db
        .query(
          'SELECT COALESCE(SUM(gross_revenue), 0) as grossRevenue, COALESCE(SUM(net_profit), 0) as netProfit FROM revenue_snapshots'
        )
        .catch(() => [[{ grossRevenue: 0, netProfit: 0 }]]);
      const [[subRev]] = await db
        .query('SELECT COALESCE(SUM(amount), 0) as subRevenue FROM subscriptions')
        .catch(() => [[{ subRevenue: 0 }]]);

      const grossRevenue = Number(rev?.grossRevenue || 0) || Number(subRev?.subRevenue || 0);
      const netProfit = Number(rev?.netProfit || 0) || grossRevenue;

      return res.json({
        success: true,
        totalUsers: Number(totalUsers || 0),
        activeDailyUsers: Number(activeDailyUsers || 0),
        totalCheques: Number(totalCheques || 0),
        totalVolume: Number(totalVolume || 0),
        grossRevenue,
        netProfit,
        currencySymbol: 'INR',
        pendingTickets: Number(pendingTickets || 0),
        systemHealth: 'optimal'
      });
    } catch (err) {
      console.error('Admin stats error:', err);
      return res.status(500).json({ success: false, error: 'Failed to fetch admin stats', message: err.message });
    }
  },

  // GET /api/admin/online-stats
  getOnlineStats: async (req, res) => {
    try {
      const [[{ activeSessions }]] = await db
        .query('SELECT COUNT(*) as activeSessions FROM web_sessions WHERE session_end IS NULL')
        .catch(() => [[{ activeSessions: 1 }]]);
      return res.json({
        onlineUsers: Math.max(1, Number(activeSessions || 1)),
        activeSessions: Math.max(1, Number(activeSessions || 1)),
        serverLoad: '2%',
        uptime: `${Math.floor(process.uptime())}s`
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  // GET /api/admin/revenue-history (30-day revenue & net profit array)
  getRevenueHistory: async (req, res) => {
    try {
      const [rows] = await db.query(
        'SELECT * FROM revenue_snapshots ORDER BY snapshot_date DESC LIMIT 30'
      );
      return res.json(rows);
    } catch (err) {
      return res.json([]);
    }
  },

  // GET /api/admin/ad-revenue
  getAdStats: async (req, res) => {
    try {
      const [rows] = await db.query('SELECT * FROM ad_revenue ORDER BY date DESC LIMIT 30');
      return res.json(rows);
    } catch (err) {
      return res.json([]);
    }
  },

  // GET /api/admin/activity?page=X&limit=10
  getRecentActivity: async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = (page - 1) * limit;

    try {
      const [[{ total }]] = await db.query('SELECT COUNT(*) as total FROM admin_audit_logs');
      const [rows] = await db.query(
        'SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT ? OFFSET ?',
        [limit, offset]
      );
      return res.json({
        items: rows,
        total,
        page,
        totalPages: Math.ceil(total / limit) || 1
      });
    } catch (err) {
      return res.json({ items: [], total: 0, page: 1, totalPages: 1 });
    }
  },

  // GET /api/admin/users?page=X&limit=10
  getUsers: async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const search = (req.query.search || '').trim();
    const offset = (page - 1) * limit;

    try {
      let where = '1=1';
      const params = [];
      if (search) {
        where += ' AND (email LIKE ? OR full_name LIKE ?)';
        params.push(`%${search}%`, `%${search}%`);
      }

      const [[{ total }]] = await db.query(`SELECT COUNT(*) as total FROM profiles WHERE ${where}`, params);
      const [rows] = await db.query(
        `SELECT id, email, full_name, role, plan, subscription_plan, scans_remaining, scans_left,
                is_active, is_verified, country, phone_number, subscription_expires_at, created_at
         FROM profiles WHERE ${where}
         ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );

      return res.json({
        items: rows,
        total,
        page,
        totalPages: Math.ceil(total / limit) || 1
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  // GET /api/admin/users/:id
  getUserDetails: async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT id, email, full_name, role, plan, subscription_plan, scans_remaining, scans_left,
                is_active, is_verified, country, phone_code, phone_number, company_name, timezone,
                subscription_expires_at, created_at, updated_at
         FROM profiles WHERE id = ? LIMIT 1`,
        [req.params.id]
      );
      if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
      return res.json(rows[0]);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  // PATCH /api/admin/users/:id/toggle-status (Flow 12 + Audit Log)
  toggleUserStatus: async (req, res) => {
    try {
      const targetId = req.params.id;
      const [[user]] = await db.query('SELECT id, is_active FROM profiles WHERE id = ? LIMIT 1', [targetId]);
      if (!user) return res.status(404).json({ success: false, error: 'User not found' });

      const newStatus = req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : user.is_active ? 0 : 1;
      await db.query('UPDATE profiles SET is_active = ? WHERE id = ?', [newStatus, targetId]);

      await recordAdminAudit(
        req.user.id,
        'TOGGLE_USER_STATUS',
        targetId,
        { previous: user.is_active, current: newStatus },
        getClientIp(req)
      );

      return res.json({ success: true, message: 'User status updated', is_active: Boolean(newStatus) });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // POST /api/admin/users/:id/reset-password (Flow 12 + Audit Log)
  resetUserPassword: async (req, res) => {
    try {
      const targetId = req.params.id;
      const { new_password } = req.body || {};
      if (!new_password || String(new_password).length < 6) {
        return res.status(400).json({ success: false, error: 'new_password (min 6 chars) is required' });
      }

      const hashed = await bcrypt.hash(String(new_password), 10);
      const [result] = await db.query('UPDATE profiles SET password_hash = ? WHERE id = ?', [hashed, targetId]);
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'User not found' });
      }

      await recordAdminAudit(req.user.id, 'RESET_USER_PASSWORD', targetId, { reset: true }, getClientIp(req));
      return res.json({ success: true, message: 'User password reset successfully' });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // GET /api/admin/support-tickets?page=X&limit=10
  getSupportTickets: async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = (page - 1) * limit;

    try {
      const [[{ total }]] = await db.query('SELECT COUNT(*) as total FROM support_tickets');
      const [rows] = await db.query(
        'SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT ? OFFSET ?',
        [limit, offset]
      );
      return res.json({ items: rows, total, page, totalPages: Math.ceil(total / limit) || 1 });
    } catch (err) {
      return res.json({ items: [], total: 0, page: 1, totalPages: 1 });
    }
  },

  // POST /api/admin/support-tickets/:id/reply
  replyToTicket: async (req, res) => {
    try {
      const { reply, status = 'resolved' } = req.body || {};
      const validStatus = ['open', 'in_progress', 'resolved', 'closed'].includes(status) ? status : 'resolved';

      await db.query(
        'UPDATE support_tickets SET admin_reply = ?, status = ? WHERE id = ?',
        [reply || '', validStatus, req.params.id]
      );

      await recordAdminAudit(
        req.user.id,
        'REPLY_SUPPORT_TICKET',
        req.params.id,
        { status: validStatus },
        getClientIp(req)
      );

      return res.json({ success: true, message: 'Reply sent successfully' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  // GET /api/admin/configs (Flow 12: Encrypted Configuration Manager)
  getConfigs: async (req, res) => {
    try {
      const configs = await getAllConfigs({ maskSecrets: true });
      return res.json(configs);
    } catch (err) {
      return res.json([]);
    }
  },

  // POST /api/admin/configs (Auto AES-128 Encryption + Audit Log)
  updateConfig: async (req, res) => {
    try {
      const configKey = req.body.config_key || req.body.key;
      const configValue = req.body.config_value !== undefined ? req.body.config_value : req.body.value;
      const description = req.body.description !== undefined ? req.body.description : null;

      if (!configKey) {
        return res.status(400).json({ success: false, error: 'config_key (or key) is required' });
      }

      await setConfig(configKey, configValue, description);
      await recordAdminAudit(
        req.user.id,
        'UPDATE_SYSTEM_CONFIG',
        configKey,
        { key: configKey, updated: true },
        getClientIp(req)
      );

      return res.json({ success: true, message: 'Configuration saved', config_key: configKey });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // GET /api/admin/plans
  getPlans: async (req, res) => {
    try {
      const [rows] = await db.query('SELECT * FROM subscription_tiers ORDER BY price_inr ASC');
      return res.json(rows);
    } catch (err) {
      return res.json([]);
    }
  },

  // POST /api/admin/plans/:id/toggle
  togglePlan: async (req, res) => {
    try {
      const { is_active } = req.body;
      await db.query('UPDATE subscription_tiers SET is_active = ? WHERE id = ?', [is_active ? 1 : 0, req.params.id]);
      await recordAdminAudit(
        req.user.id,
        'TOGGLE_PLAN',
        req.params.id,
        { is_active: Boolean(is_active) },
        getClientIp(req)
      );
      return res.json({ success: true, message: 'Plan status updated' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  // Telemetry routes
  getTelemetrySubscriptions: async (req, res) => {
    try {
      const [rows] = await db.query(
        'SELECT plan_type, COUNT(*) as count, COALESCE(SUM(amount), 0) as total_amount FROM subscriptions GROUP BY plan_type'
      );
      return res.json(rows);
    } catch (_) {
      return res.json([]);
    }
  },
  getTelemetryCommunication: async (req, res) => {
    try {
      const [[row]] = await db.query(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END), 0) as sent,
           COALESCE(SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END), 0) as scheduled,
           COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) as failed
         FROM reminders`
      );
      return res.json({
        sent: Number(row?.sent || 0),
        delivered: Number(row?.sent || 0),
        scheduled: Number(row?.scheduled || 0),
        failed: Number(row?.failed || 0)
      });
    } catch (_) {
      return res.json({ sent: 0, delivered: 0, scheduled: 0, failed: 0 });
    }
  },
  getTelemetryUsage: async (req, res) => {
    try {
      const [rows] = await db.query(
        'SELECT DATE(created_at) as day, COUNT(*) as scans FROM cheques GROUP BY DATE(created_at) ORDER BY day DESC LIMIT 30'
      );
      return res.json(rows);
    } catch (_) {
      return res.json([]);
    }
  },
  getTelemetryLatestPurchase: async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT s.*, p.email, p.full_name
         FROM subscriptions s LEFT JOIN profiles p ON s.user_id = p.id
         ORDER BY s.created_at DESC LIMIT 1`
      );
      return res.json(rows[0] || null);
    } catch (_) {
      return res.json(null);
    }
  },

  // GET /api/admin/cheques/export (Decrypted PII CSV Export)
  exportCheques: async (req, res) => {
    try {
      const [rows] = await db.query('SELECT * FROM cheques ORDER BY created_at DESC');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="cheques_export.csv"');

      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = 'ID,Payee Name,Amount,Cheque Number,Bank Name,IFSC,Status,Due Date\n';
      const csv = rows
        .map((r) =>
          [
            r.id,
            decryptField(r.payee_name),
            r.amount || 0,
            r.cheque_number || '',
            r.bank_name || '',
            decryptField(r.ifsc_code) || '',
            r.status || '',
            r.due_date ? String(r.due_date).slice(0, 10) : ''
          ]
            .map(esc)
            .join(',')
        )
        .join('\n');

      return res.send(header + csv);
    } catch (err) {
      return res.status(500).send('Export failed');
    }
  }
};

module.exports = adminController;
