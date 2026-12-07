const express = require('express');
const router = express.Router();
const legalController = require('../controllers/legalController');
const authMiddleware = require('../middleware/authMiddleware');

router.get('/:type', legalController.getDocument);
router.post('/accept', authMiddleware, legalController.acceptDocument);

module.exports = router;
