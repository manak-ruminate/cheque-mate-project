const express = require('express');
const router = express.Router();
const dashboardController = require('../controllers/dashboardController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

// Single Dashboard API
router.get('/', dashboardController.getDashboard);

module.exports = router;
