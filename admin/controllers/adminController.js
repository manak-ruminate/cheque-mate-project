const db = require('../../config/db');
const { getAllConfigs, setConfig } = require('../../services/configService');
const { decryptField } = require('../../utils/cryptoUtils');
const { recordAdminAudit } = require('../../utils/auditLogger');

function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || null;
}

const adminController = {
  // GET /api/admin/stats
  getStats: async (req, res) => {
    try {
      const [[{ totalUsers }]] = await db.query('SELECT COUNT(*) AS totalUsers FROM profiles');
      const [[{ activeDailyUsers }]] = await db.query(
        'SELECT COUNT(DISTINCT user_id) AS activeDailyUsers FROM cheques WHERE DATE(created_at) = CURDATE()'
      );
      const [[{ totalCheques, totalVolume }]] = await db.query(
        'SELECT COUNT(*) AS totalCheques, COALESCE(SUM(amount), 0) AS totalVolume FROM cheques'
      );
      const [[{ pendingTickets }]] = await db.query(
        "SELECT COUNT(*) AS pendingTickets FROM support_tickets WHERE status = 'open'"
      );
      const [[rev]] = await db
        .query(
          'SELECT COALESCE(SUM(gross_revenue), 0) AS grossRevenue, COALESCE(SUM(net_profit), 0) AS netProfit FROM revenue_snapshots'
        )
        .catch(() => [[{ grossRevenue: 0, netProfit: 0 }]]);
      const [[subRev]] = await db
        .query('SELECT COALESCE(SUM(amount), 0) AS subRevenue FROM subscriptions')
        .catch(() => [[{ subRevenue: 0 }]]);

      const grossRevenue = Number(rev?.grossRevenue || 0) || Number(subRev?.subRevenue || 0);
      const netProfit = Number(rev?.netProfit || 0) || grossRevenue;
      const usersCount = Number(totalUsers || 0);
      const chequesCount = Number(totalCheques || 0);

      return res.json({
        success: true,
        total_revenue: grossRevenue,
        total_profit: netProfit,
        total_users: usersCount,
        total_cheques: chequesCount,
        currency_symbol: '₹',
        totalUsers: usersCount,
        activeDailyUsers: Number(activeDailyUsers || 0),
        totalCheques: chequesCount,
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
        .query('SELECT COUNT(*) AS activeSessions FROM web_sessions WHERE session_end IS NULL')
        .catch(() => [[{ activeSessions: 0 }]]);
      const [[{ activeUsers }]] = await db
        .query('SELECT COUNT(*) AS activeUsers FROM profiles WHERE is_active = 1')
        .catch(() => [[{ activeUsers: 0 }]]);

      const loggedIn = Number(activeUsers || 0);
      const guests = Number(activeSessions || 0);
      const total = Math.max(1, loggedIn + guests);

      return res.json({
        total,
        loggedIn,
        guests,
        onlineUsers: total,
        activeSessions: guests,
        serverLoad: '2%',
        uptime: `${Math.floor(process.uptime())}s`
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // GET /api/admin/revenue-history
  getRevenueHistory: async (req, res) => {
    try {
      const [rows] = await db.query(
        'SELECT * FROM revenue_snapshots ORDER BY snapshot_date ASC LIMIT 30'
      );
      if (rows.length > 0) {
        return res.json(
          rows.map((r) => ({
            ...r,
            revenue: Number(r.gross_revenue || 0),
            profit: Number(r.net_profit || 0)
          }))
        );
      }

      const [subRows] = await db.query(
        `SELECT DATE(created_at) AS snapshot_date, COALESCE(SUM(amount), 0) AS revenue
         FROM subscriptions
         GROUP BY DATE(created_at)
         ORDER BY snapshot_date ASC
         LIMIT 30`
      );
      return res.json(
        subRows.map((r) => ({
          snapshot_date: r.snapshot_date,
          gross_revenue: Number(r.revenue || 0),
          net_profit: Number(r.revenue || 0),
          revenue: Number(r.revenue || 0)
        }))
      );
    } catch (_) {
      return res.json([]);
    }
  },

  // GET /api/admin/activity?page=1&limit=10
  getRecentActivity: async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = (page - 1) * limit;

    try {
      const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM cheques');
      const [rows] = await db.query(
        `SELECT c.id, c.payee_name, c.bank_name, c.amount, c.status, c.created_at,
                p.full_name AS user_name, p.email AS user_email
         FROM cheques c
         LEFT JOIN profiles p ON c.user_id = p.id
         ORDER BY c.created_at DESC
         LIMIT ? OFFSET ?`,
        [limit, offset]
      );

      const items = rows.map((r) => ({
        id: String(r.id),
        payee_name: decryptField(r.payee_name) || r.user_name || 'Unknown Payee',
        user_name: r.user_name || r.user_email || 'System User',
        bank_name: r.bank_name || 'CENTRAL_NODE',
        amount: Number(r.amount || 0),
        status: r.status || 'pending',
        created_at: r.created_at
      }));

      return res.json({
        items,
        total: Number(total || 0),
        page,
        totalPages: Math.ceil((total || 0) / limit) || 1
      });
    } catch (_) {
      return res.json({ items: [], total: 0, page: 1, totalPages: 1 });
    }
  },

  // GET /api/admin/support-tickets?page=1&limit=10
  getSupportTickets: async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = (page - 1) * limit;

    try {
      const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM support_tickets');
      const [rows] = await db.query(
        `SELECT t.*, p.full_name AS user_name, p.email AS user_email
         FROM support_tickets t
         LEFT JOIN profiles p ON t.user_id = p.id
         ORDER BY t.created_at DESC
         LIMIT ? OFFSET ?`,
        [limit, offset]
      );

      const items = rows.map((r) => ({
        ...r,
        id: String(r.id),
        user_name: r.user_name || r.user_email || 'Client User',
        reply: r.admin_reply || null,
        status: r.admin_reply && r.status === 'resolved' ? 'responded' : r.status
      }));

      return res.json({
        items,
        total: Number(total || 0),
        page,
        totalPages: Math.ceil((total || 0) / limit) || 1
      });
    } catch (_) {
      return res.json({ items: [], total: 0, page: 1, totalPages: 1 });
    }
  },

  // POST /api/admin/support-tickets/:id/reply
  replyToTicket: async (req, res) => {
    try {
      const replyText = req.body.message !== undefined ? req.body.message : req.body.reply;
      const requestedStatus = String(req.body.status || 'resolved').toLowerCase();
      const validStatus = ['open', 'in_progress', 'resolved', 'closed'].includes(requestedStatus)
        ? requestedStatus
        : 'resolved';

      const [result] = await db.query(
        'UPDATE support_tickets SET admin_reply = ?, status = ? WHERE id = ?',
        [replyText || '', validStatus, req.params.id]
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Support ticket not found' });
      }

      await recordAdminAudit(
        req.user.id,
        'REPLY_SUPPORT_TICKET',
        String(req.params.id),
        { status: validStatus },
        getClientIp(req)
      );

      return res.json({ success: true, message: 'Reply sent successfully' });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // GET /api/admin/configs
  getConfigs: async (req, res) => {
    try {
      const configs = await getAllConfigs({ maskSecrets: true });
      return res.json(
        configs.map((c) => ({
          ...c,
          key: c.config_key,
          value: c.config_value
        }))
      );
    } catch (_) {
      return res.json([]);
    }
  },

  // POST /api/admin/configs
  updateConfig: async (req, res) => {
    try {
      const configKey = req.body.config_key || req.body.key;
      const configValue = req.body.config_value !== undefined ? req.body.config_value : req.body.value;
      const description = req.body.description !== undefined ? req.body.description : null;

      if (!configKey) {
        return res.status(400).json({ success: false, error: 'key (or config_key) is required' });
      }

      await setConfig(configKey, configValue, description);
      await recordAdminAudit(
        req.user.id,
        'UPDATE_SYSTEM_CONFIG',
        configKey,
        { key: configKey, updated: true },
        getClientIp(req)
      );

      return res.json({ success: true, message: 'Configuration saved', key: configKey, config_key: configKey });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // POST /api/admin/plans
  createPlan: async (req, res) => {
    try {
      const { name, slug, scans = 0, price_inr = 0, price_usd = 0, features = [], is_active = true } = req.body || {};
      if (!name || !slug) {
        return res.status(400).json({ success: false, error: 'name and slug are required' });
      }

      const cleanSlug = String(slug).trim().toLowerCase().replace(/\s+/g, '_');
      const featuresJson = JSON.stringify(Array.isArray(features) ? features : []);

      const [result] = await db.query(
        `INSERT INTO subscription_tiers (name, slug, scans, price_inr, price_usd, features, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          String(name).trim(),
          cleanSlug,
          Number(scans) || 0,
          Number(price_inr) || 0,
          Number(price_usd) || 0,
          featuresJson,
          is_active ? 1 : 0
        ]
      );

      await recordAdminAudit(req.user.id, 'CREATE_PLAN', String(result.insertId), { slug: cleanSlug }, getClientIp(req));
      const [[created]] = await db.query('SELECT * FROM subscription_tiers WHERE id = ? LIMIT 1', [result.insertId]);

      return res.status(201).json({ success: true, plan: created });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ success: false, error: 'Plan slug already exists' });
      }
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // PUT /api/admin/plans/:id
  updatePlan: async (req, res) => {
    try {
      const { id } = req.params;
      const { name, scans, price_inr, price_usd, features, is_active } = req.body || {};
      const updates = [];
      const params = [];

      if (name !== undefined) {
        updates.push('name = ?');
        params.push(String(name).trim());
      }
      if (scans !== undefined) {
        updates.push('scans = ?');
        params.push(Number(scans) || 0);
      }
      if (price_inr !== undefined) {
        updates.push('price_inr = ?');
        params.push(Number(price_inr) || 0);
      }
      if (price_usd !== undefined) {
        updates.push('price_usd = ?');
        params.push(Number(price_usd) || 0);
      }
      if (features !== undefined) {
        updates.push('features = ?');
        params.push(JSON.stringify(Array.isArray(features) ? features : []));
      }
      if (is_active !== undefined) {
        updates.push('is_active = ?');
        params.push(is_active ? 1 : 0);
      }

      if (updates.length === 0) {
        return res.status(400).json({ success: false, error: 'No fields provided for plan update' });
      }

      const [result] = await db.query(`UPDATE subscription_tiers SET ${updates.join(', ')} WHERE id = ?`, [...params, id]);
      if (result.affectedRows === 0) {
        return res.status(404).json({ success: false, error: 'Plan not found' });
      }

      await recordAdminAudit(req.user.id, 'UPDATE_PLAN', String(id), { updated: true }, getClientIp(req));
      const [[updated]] = await db.query('SELECT * FROM subscription_tiers WHERE id = ? LIMIT 1', [id]);

      return res.json({ success: true, plan: updated });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // POST /api/admin/plans/:id/toggle
  togglePlan: async (req, res) => {
    try {
      const { id } = req.params;
      const [[plan]] = await db.query('SELECT id, is_active FROM subscription_tiers WHERE id = ? LIMIT 1', [id]);
      if (!plan) {
        return res.status(404).json({ success: false, error: 'Plan not found' });
      }

      const nextActive = req.body && req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : plan.is_active ? 0 : 1;
      await db.query('UPDATE subscription_tiers SET is_active = ? WHERE id = ?', [nextActive, id]);

      await recordAdminAudit(req.user.id, 'TOGGLE_PLAN', String(id), { is_active: Boolean(nextActive) }, getClientIp(req));
      return res.json({ success: true, message: 'Plan status updated', is_active: Boolean(nextActive) });
    } catch (err) {
      return res.status(500).json({ success: false, error: err.message });
    }
  },

  // GET /api/admin/telemetry/subscriptions
  getTelemetrySubscriptions: async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT s.id, s.user_id, s.plan_type, s.status, s.start_date, s.end_date,
                s.transaction_id, s.amount, s.created_at,
                p.full_name AS user_name, p.email AS user_email,
                COALESCE(p.scans_remaining, p.scans_left, 0) AS scans_left,
                COALESCE(st.scans, 100) AS scans_total
         FROM subscriptions s
         LEFT JOIN profiles p ON s.user_id = p.id
         LEFT JOIN subscription_tiers st ON LOWER(s.plan_type) = LOWER(st.slug)
         ORDER BY s.created_at DESC
         LIMIT 50`
      );

      return res.json(
        rows.map((r) => ({
          id: r.id,
          user_id: r.user_id,
          user_name: r.user_name || r.user_email || 'Subscriber',
          user_email: r.user_email || '',
          plan: r.plan_type || 'standard',
          plan_type: r.plan_type || 'standard',
          scans_left: Number(r.scans_left || 0),
          scans_total: Number(r.scans_total || 100),
          expiry_date: r.end_date || r.created_at,
          razorpay_payment_id: r.transaction_id || null,
          amount: Number(r.amount || 0),
          status: r.status
        }))
      );
    } catch (_) {
      return res.json([]);
    }
  },

  // GET /api/admin/telemetry/communication
  getTelemetryCommunication: async (req, res) => {
    try {
      const [rows] = await db.query(
        'SELECT type, status, COUNT(*) AS count FROM reminders GROUP BY type, status'
      );

      const stats = [];
      let sent = 0;
      let scheduled = 0;
      let failed = 0;

      for (const r of rows) {
        const cnt = Number(r.count || 0);
        if (r.status === 'sent') {
          sent += cnt;
          stats.push({ type: r.type, status: 'delivered', count: cnt });
        } else if (r.status === 'failed') {
          failed += cnt;
          stats.push({ type: r.type, status: 'failed', count: cnt });
        } else {
          scheduled += cnt;
          stats.push({ type: r.type, status: r.status, count: cnt });
        }
      }

      return res.json({
        stats,
        queue_count: scheduled,
        sent,
        delivered: sent,
        scheduled,
        failed
      });
    } catch (_) {
      return res.json({ stats: [], queue_count: 0, sent: 0, delivered: 0, scheduled: 0, failed: 0 });
    }
  },

  // GET /api/admin/telemetry/usage
  getTelemetryUsage: async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT p.id, COALESCE(NULLIF(p.full_name, ''), p.email, 'User') AS full_name,
                COUNT(c.id) AS scan_count
         FROM profiles p
         INNER JOIN cheques c ON c.user_id = p.id
         GROUP BY p.id, p.full_name, p.email
         ORDER BY scan_count DESC
         LIMIT 10`
      );
      return res.json(
        rows.map((r) => ({
          id: r.id,
          full_name: r.full_name || 'User',
          scan_count: Number(r.scan_count || 0)
        }))
      );
    } catch (_) {
      return res.json([]);
    }
  },

  // GET /api/admin/telemetry/latest-purchase
  getTelemetryLatestPurchase: async (req, res) => {
    try {
      const [rows] = await db.query(
        `SELECT s.*, p.email, p.full_name
         FROM subscriptions s
         LEFT JOIN profiles p ON s.user_id = p.id
         ORDER BY s.created_at DESC
         LIMIT 1`
      );
      if (rows.length === 0) return res.json(null);
      const r = rows[0];
      return res.json({
        ...r,
        user_name: r.full_name || r.email || 'Subscriber',
        amount: Number(r.amount || 0)
      });
    } catch (_) {
      return res.json(null);
    }
  }
};

module.exports = adminController;
