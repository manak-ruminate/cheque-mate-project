const express = require('express');
const router = express.Router();
const clientController = require('../controllers/clientController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

router.get('/', clientController.getClients);
router.post('/add', clientController.createClient);
router.get('/:id', clientController.getClientById);
router.put('/update', clientController.updateClient);
router.delete('/delete/:id', clientController.deleteClient);

module.exports = router;
