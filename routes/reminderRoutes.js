const express = require('express');
const router = express.Router();
const reminderController = require('../controllers/reminderController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

// 1. LIST & GET REMINDERS
router.get('/', reminderController.getMyReminders);
router.get('/list', reminderController.getMyReminders);
router.get('/:id', reminderController.getReminderById);
router.get('/get/:id', reminderController.getReminderById);

// 2. UPDATE SINGLE REMINDER (PUT /api/reminders/:id)
router.put('/:id', reminderController.updateReminder);
router.patch('/:id', reminderController.updateReminder);
router.put('/update/:id', reminderController.updateReminder);

// 3. RESCHEDULE / UPDATE CHEQUE REMINDERS
router.post('/:chequeId/reschedule', reminderController.rescheduleReminder);
router.post('/reschedule/:chequeId', reminderController.rescheduleReminder);
router.post('/add/:chequeId/reschedule', reminderController.rescheduleReminder);
router.put('/cheque/:chequeId', reminderController.rescheduleReminder);

// 4. DELETE REMINDER
router.delete('/:id', reminderController.deleteReminder);
router.delete('/delete/:id', reminderController.deleteReminder);

module.exports = router;
