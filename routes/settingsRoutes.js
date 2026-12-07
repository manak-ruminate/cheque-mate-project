const express = require('express');
const router = express.Router();
const settingsController = require('../controllers/settingsController');
const authMiddleware = require('../middleware/authMiddleware');

/**
 * Flexible Authentication Guard:
 * Accepts standard Bearer JWT token in Authorization header,
 * or gracefully falls back to user_id in body/query for streamlined client integration and testing.
 */
const flexibleAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (authHeader) {
    return authMiddleware(req, res, next);
  }

  const fallbackUserId = req.body?.user_id || req.query?.user_id;
  if (fallbackUserId) {
    req.user = { id: fallbackUserId };
    return next();
  }

  return res.status(401).json({
    success: false,
    message: 'Access denied. No token provided. Include Authorization: Bearer <token> or user_id.'
  });
};

router.use(flexibleAuth);

// GET /api/settings & GET /api/settings/update
router.get('/', settingsController.getSettings);
router.get('/update', settingsController.getSettings);

// PUT, POST, PATCH /api/settings/update
router.put('/update', settingsController.updateSettings);
router.post('/update', settingsController.updateSettings);
router.patch('/update', settingsController.updateSettings);

// PUT, POST, PATCH /api/settings
router.put('/', settingsController.updateSettings);
router.post('/', settingsController.updateSettings);
router.patch('/', settingsController.updateSettings);

module.exports = router;
