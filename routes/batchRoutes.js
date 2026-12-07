const express = require('express');
const router = express.Router();
const batchController = require('../controllers/batchController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

router.get('/', batchController.getBatches);
router.post('/add', batchController.createBatch);
router.get('/get/:id', batchController.getBatchById);
router.post('/finalize/:id', batchController.finalizeBatch);

module.exports = router;
