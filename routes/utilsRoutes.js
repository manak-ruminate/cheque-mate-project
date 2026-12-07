const express = require('express');
const router = express.Router();
const utilsController = require('../controllers/utilsController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

router.post('/date-convert', utilsController.convertDate);
router.post('/format-amount', utilsController.formatCurrencyAmount);

module.exports = router;
