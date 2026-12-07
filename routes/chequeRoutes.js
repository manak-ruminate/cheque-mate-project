const express = require('express');
const router = express.Router();
const chequeController = require('../controllers/chequeController');
const authMiddleware = require('../middleware/authMiddleware');
const { optionalChequeImage } = require('../middleware/uploadMiddleware');

router.use(authMiddleware);

// 1. LIST CHEQUES & DETAILS
router.get('/', chequeController.listCheques);
router.get('/list', chequeController.listCheques);
router.get('/stats', chequeController.getStats);
router.get('/recent', chequeController.getRecent);

// 2. STATUS SPECIFIC ENDPOINTS (GET & UPDATE)
router.get('/:id/status', chequeController.getChequeStatus);
router.patch('/:id/status', optionalChequeImage, chequeController.updateChequeStatus);
router.put('/:id/status', optionalChequeImage, chequeController.updateChequeStatus);
router.post('/:id/status', optionalChequeImage, chequeController.updateChequeStatus);
router.get('/status/:id', chequeController.getChequeStatus);
router.patch('/status/:id', optionalChequeImage, chequeController.updateChequeStatus);
router.put('/status/:id', optionalChequeImage, chequeController.updateChequeStatus);
router.post('/status/:id', optionalChequeImage, chequeController.updateChequeStatus);
router.patch('/status/:id/status', optionalChequeImage, chequeController.updateChequeStatus);
router.put('/status/:id/status', optionalChequeImage, chequeController.updateChequeStatus);
router.post('/status/:id/status', optionalChequeImage, chequeController.updateChequeStatus);

router.get('/:id', chequeController.getChequeById);
// router.get('/get/:id', chequeController.getChequeById);

// 3. SAVE CHEQUE (supports both application/json and multipart/form-data)
router.post('/', optionalChequeImage, chequeController.saveCheque);
router.post('/save', optionalChequeImage, chequeController.saveCheque);

// 4. UPDATE CHEQUE (supports both application/json and multipart/form-data)
router.put('/:id', optionalChequeImage, chequeController.updateCheque);
router.put('/update/:id', optionalChequeImage, chequeController.updateCheque);
router.patch('/:id', optionalChequeImage, chequeController.updateCheque);
router.post('/update/:id', optionalChequeImage, chequeController.updateCheque);
router.put('/', optionalChequeImage, chequeController.updateCheque);
router.patch('/', optionalChequeImage, chequeController.updateCheque);
router.put('/update', optionalChequeImage, chequeController.updateCheque);

// 5. DELETE CHEQUE
router.delete('/:id', chequeController.deleteCheque);
router.delete('/delete/:id', chequeController.deleteCheque);


module.exports = router;
