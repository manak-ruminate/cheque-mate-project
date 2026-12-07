const crypto = require('crypto');
const fs = require('fs/promises');
const db = require('../config/db');
const { getUserSubscriptionStatus } = require('../services/subscriptionService');

const bulkController = {
  // POST /api/bulk/upload (Flow 9: Tier-Gated Bulk Cheque Upload to uploads/bulk/)
  uploadBulk: async (req, res) => {
    try {
      const userId = req.user.id;
      const subStatus = req.user.subscription || (await getUserSubscriptionStatus(userId));

      // Tier Authorization Gatekeeper: Business tier & above required
      if (!subStatus || !subStatus.canBulkUpload) {
        // Clean up any uploaded temp files if rejected
        for (const f of req.files || []) {
          await fs.unlink(f.path).catch(() => {});
        }
        return res.status(403).json({
          success: false,
          error: 'Plan Upgrade Required',
          message:
            'Bulk cheque upload requires a Business, Enterprise, Bulk-2k, Bulk-4k, or Unlimited-Lite subscription plan.'
        });
      }

      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'No cheque files uploaded',
          message: 'Upload one or more cheque images in multipart/form-data.'
        });
      }

      const { client_id = null, note = null } = req.body || {};
      const batchId = crypto.randomUUID();

      await db.query(
        `INSERT INTO cheque_batches (id, user_id, client_id, status, note)
         VALUES (?, ?, ?, 'Processing', ?)`,
        [batchId, userId, client_id, note || `Bulk upload of ${files.length} cheque(s)`]
      );

      return res.status(200).json({
        success: true,
        batchId,
        status: 'Processing',
        uploadedCount: files.length,
        files: files.map((f) => ({
          originalname: f.originalname,
          filename: f.filename,
          size: f.size,
          path: `uploads/bulk/${f.filename}`
        }))
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Bulk upload failed', message: err.message });
    }
  }
};

module.exports = bulkController;
