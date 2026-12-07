const express = require('express');
const router = express.Router();
const reportController = require('../controllers/reportController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

// Single Financial Report API (day, week, month, year, custom/date filters + json/pdf/csv format)
router.get('/', reportController.getReport);

module.exports = router;
