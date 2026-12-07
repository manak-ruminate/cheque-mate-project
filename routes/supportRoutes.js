const express = require('express');
const router = express.Router();
const supportController = require('../controllers/supportController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

router.get('/tickets', supportController.getMyTickets);
router.post('/tickets', supportController.createTicket);

module.exports = router;
