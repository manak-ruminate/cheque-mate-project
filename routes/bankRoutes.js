const express = require('express');
const router = express.Router();
const bankController = require('../controllers/bankController');
const authMiddleware = require('../middleware/authMiddleware');

// Public Master Bank Catalog (Flow 6)
router.get('/global', bankController.getGlobalBanks);

// Authenticated User Clearing Accounts Vault
router.get('/my', authMiddleware, bankController.getMyBanks);
router.post('/add-bank', authMiddleware, bankController.addMyBank);
router.put('/update', authMiddleware, bankController.updateMyBank);
router.delete('/delete/:id', authMiddleware, bankController.deleteMyBank);

module.exports = router;
