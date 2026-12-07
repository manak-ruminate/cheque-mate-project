const fs = require('fs');
const path = require('path');
const db = require('../config/db');

const LOGS_DIR = path.join(__dirname, '..', 'logs');
const SERVER_LOG = path.join(LOGS_DIR, 'server.log');
const EMERGENCY_LOG = path.join(LOGS_DIR, 'emergency_debug.log');

function ensureLogsDir() {
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }
}

function logServerError(context, err) {
  try {
    ensureLogsDir();
    const entry = `[${new Date().toISOString()}] [${context}] ${err?.stack || err?.message || String(err)}\n`;
    fs.appendFileSync(SERVER_LOG, entry, 'utf8');
  } catch (_) {}
}

function logEmergency(message, meta = null) {
  try {
    ensureLogsDir();
    const line = `[${new Date().toISOString()}] ${message}${meta ? ' ' + JSON.stringify(meta) : ''}\n`;
    fs.appendFileSync(EMERGENCY_LOG, line, 'utf8');
  } catch (_) {}
}

/**
 * Record immutable administrative action into admin_audit_logs
 */
async function recordAdminAudit(adminId, actionType, targetId = null, details = {}, ipAddress = null) {
  try {
    await db.query(
      `INSERT INTO admin_audit_logs (admin_id, action_type, target_id, details, ip_address)
       VALUES (?, ?, ?, ?, ?)`,
      [adminId, actionType, targetId ? String(targetId) : null, JSON.stringify(details || {}), ipAddress || null]
    );
  } catch (err) {
    logServerError('recordAdminAudit', err);
  }
}

module.exports = {
  logServerError,
  logEmergency,
  recordAdminAudit
};
