const express = require('express');
const router = express.Router();
const bulkController = require('../controllers/bulkController');
const authMiddleware = require('../middleware/authMiddleware');
const { uploadBulkCheques } = require('../middleware/uploadMiddleware');

router.use(authMiddleware);

router.post('/upload', uploadBulkCheques, bulkController.uploadBulk);

module.exports = router;
