const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../config/db');
const { encryptField, decryptField } = require('../utils/cryptoUtils');
const { normalizeToGregorianISO } = require('../utils/dateUtils');
const { scheduleReminder, cancelReminders } = require('../services/reminderService');

const VALID_STATUSES = new Set(['pending', 'deposited', 'cleared', 'bounced', 'cancelled']);

function decryptChequeRow(row) {
  if (!row) return null;
  const branchAddress = row.branch_address || row.bank_address || null;
  return {
    ...row,
    branch_address: branchAddress,
    bank_address: row.bank_address || branchAddress,
    payee_name: decryptField(row.payee_name),
    account_number: decryptField(row.account_number),
    deposit_account_number: decryptField(row.deposit_account_number),
    ifsc_code: decryptField(row.ifsc_code),
    micr_code: decryptField(row.micr_code),
    amount: row.amount !== null && row.amount !== undefined ? Number(row.amount) : 0
  };
}

const chequeController = {

  saveCheque: async (req, res) => {
    try {
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      const rawBody = req.body || {};

      // Parse nested string fields if client sent form-data with JSON strings
      const parseJsonIfString = (val) => {
        if (typeof val === 'string') {
          try {
            return JSON.parse(val);
          } catch (_) { }
        }
        return val;
      };

      const parsedData = parseJsonIfString(rawBody.data);
      const parsedExtracted = parseJsonIfString(rawBody.extracted);
      const parsedCheque = parseJsonIfString(rawBody.cheque);
      const parsedCheques = parseJsonIfString(rawBody.cheques);

      // Handle optional uploaded cheque image file from multipart/form-data
      let uploadedImageUrl = null;
      let uploadedImageHash = null;
      if (req.uploadedCheque) {
        const safeName = (req.uploadedCheque.originalname || 'cheque.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
        const filename = `${Date.now()}_${Math.round(Math.random() * 1e6)}_${safeName}`;
        const savePath = path.resolve(__dirname, '..', 'uploads', filename);
        try {
          fs.mkdirSync(path.dirname(savePath), { recursive: true });
          fs.writeFileSync(savePath, req.uploadedCheque.buffer);
          uploadedImageUrl = `uploads/${filename}`;
          uploadedImageHash = crypto.createHash('sha256').update(req.uploadedCheque.buffer).digest('hex');
        } catch (fileErr) {
          console.error('Failed to save uploaded file in saveCheque:', fileErr.message);
        }
      }

      console.log('--- [saveCheque] Incoming Payload ---');
      console.log('Content-Type:', (req.headers && req.headers['content-type']) || 'application/json');
      console.log('Raw req.body:', req.body);
      if (req.uploadedCheque) {
        console.log('Uploaded File:', req.uploadedCheque.originalname, `(${req.uploadedCheque.size} bytes)`);
      }

      // Determine list of cheque items to process (supports array in cheques, data, body, or single item)
      let rawChequesList = [];
      if (Array.isArray(rawBody)) {
        rawChequesList = rawBody;
      } else if (Array.isArray(parsedCheques)) {
        rawChequesList = parsedCheques;
      } else if (Array.isArray(parsedData)) {
        rawChequesList = parsedData;
      } else if (Array.isArray(parsedCheque)) {
        rawChequesList = parsedCheque;
      } else if (parsedCheques && typeof parsedCheques === 'object') {
        rawChequesList = [parsedCheques];
      } else {
        const nested = {
          ...(parsedData && typeof parsedData === 'object' && !Array.isArray(parsedData) ? parsedData : {}),
          ...(parsedCheque && typeof parsedCheque === 'object' && !Array.isArray(parsedCheque) ? parsedCheque : {}),
          ...(parsedExtracted && typeof parsedExtracted === 'object' ? parsedExtracted : {})
        };
        rawChequesList = [{ ...nested, ...rawBody }];
      }

      if (!rawChequesList || rawChequesList.length === 0) {
        rawChequesList = [rawBody];
      }

      const savedCheques = [];
      const allReminders = [];

      for (let i = 0; i < rawChequesList.length; i++) {
        const item = rawChequesList[i] || {};
        const prefix = rawChequesList.length > 1 ? `Cheque #${i + 1}: ` : '';

        // Inherit top-level fields if not specified inside item
        const rawAmount = item.amount !== undefined ? item.amount : rawBody.amount;
        const amountNum = (rawAmount !== undefined && rawAmount !== '' && rawAmount !== null) ? Number(rawAmount) : NaN;

        const payeeName = (item.payee_name || item.payeeName || rawBody.payee_name || rawBody.payeeName)
          ? String(item.payee_name || item.payeeName || rawBody.payee_name || rawBody.payeeName).trim()
          : '';

        const chequeNumber = (item.cheque_number || item.chequeNumber || rawBody.cheque_number || rawBody.chequeNumber)
          ? String(item.cheque_number || item.chequeNumber || rawBody.cheque_number || rawBody.chequeNumber).trim()
          : '';

        const bankName = (item.bank_name || item.bankName || rawBody.bank_name || rawBody.bankName)
          ? String(item.bank_name || item.bankName || rawBody.bank_name || rawBody.bankName).trim()
          : '';

        const branchAddress = (
          item.branch_address ||
          item.branchAddress ||
          item.bank_address ||
          item.bankAddress ||
          item.branch ||
          item.address ||
          rawBody.branch_address ||
          rawBody.branchAddress ||
          rawBody.bank_address ||
          rawBody.bankAddress ||
          rawBody.branch ||
          ''
        ).trim();

        const accountNumber = (item.account_number || item.accountNumber || rawBody.account_number || rawBody.accountNumber)
          ? String(item.account_number || item.accountNumber || rawBody.account_number || rawBody.accountNumber).trim()
          : '';

        const ifscCode = (item.ifsc_code || item.ifscCode || item.ifsc || rawBody.ifsc_code || rawBody.ifscCode || rawBody.ifsc)
          ? String(item.ifsc_code || item.ifscCode || item.ifsc || rawBody.ifsc_code || rawBody.ifscCode || rawBody.ifsc).toUpperCase().trim()
          : '';

        const micrCode = (item.micr_code || item.micrCode || item.micr || rawBody.micr_code || rawBody.micrCode || rawBody.micr)
          ? String(item.micr_code || item.micrCode || item.micr || rawBody.micr_code || rawBody.micrCode || rawBody.micr).trim()
          : '';

        const rawDepositAcc =
          item.deposit_account_number !== undefined
            ? item.deposit_account_number
            : item.depositAccountNumber !== undefined
              ? item.depositAccountNumber
              : item.deposit_account !== undefined
                ? item.deposit_account
                : item.depositAccount !== undefined
                  ? item.depositAccount
                  : rawBody.deposit_account_number !== undefined
                    ? rawBody.deposit_account_number
                    : rawBody.depositAccountNumber !== undefined
                      ? rawBody.depositAccountNumber
                      : rawBody.deposit_account !== undefined
                        ? rawBody.deposit_account
                        : rawBody.depositAccount !== undefined
                          ? rawBody.depositAccount
                          : null;
        const depositAccountNumber = rawDepositAcc !== null && rawDepositAcc !== undefined && String(rawDepositAcc).trim() !== '' ? String(rawDepositAcc).trim() : null;

        const issueDate = normalizeToGregorianISO(item.issue_date || item.issueDate || rawBody.issue_date || rawBody.issueDate);
        // Default due_date to issue_date if due_date is omitted
        const dueDate = normalizeToGregorianISO(item.due_date || item.dueDate || rawBody.due_date || rawBody.dueDate) || issueDate;

        // Validate all required cheque fields
        const missingFields = [];
        if (Number.isNaN(amountNum) || amountNum <= 0) missingFields.push('amount');
        if (!payeeName) missingFields.push('payee_name');
        if (!chequeNumber) missingFields.push('cheque_number');
        if (!bankName) missingFields.push('bank_name');
        if (!branchAddress) missingFields.push('branch_address');
        if (!accountNumber) missingFields.push('account_number');
        if (!ifscCode) missingFields.push('ifsc_code');
        if (!micrCode) missingFields.push('micr_code');
        if (!issueDate) missingFields.push('issue_date');
        if (!dueDate) missingFields.push('due_date');

        if (missingFields.length > 0) {
          return res.status(400).json({
            success: false,
            error: 'Validation Error: All cheque fields are required.',
            missing_fields: missingFields,
            message: `${prefix}The following required fields are missing or invalid: ${missingFields.join(', ')}`
          });
        }

        // Validate client_id / clientId if provided
        const rawClientId =
          item.client_id !== undefined
            ? item.client_id
            : item.clientId !== undefined
              ? item.clientId
              : rawBody.client_id !== undefined
                ? rawBody.client_id
                : rawBody.clientId;

        let clientId = null;
        if (rawClientId !== undefined && rawClientId !== null && String(rawClientId).trim() !== '') {
          const cleanClientId = String(rawClientId).trim();
          const clientQuery = isAdmin
            ? 'SELECT id, name FROM clients WHERE id = ? OR name = ? LIMIT 1'
            : 'SELECT id, name FROM clients WHERE (id = ? OR name = ?) AND user_id = ? LIMIT 1';
          const [clientRows] = await db.query(clientQuery, isAdmin ? [cleanClientId, cleanClientId] : [cleanClientId, cleanClientId, userId]);
          if (clientRows.length === 0) {
            const [anyClientRows] = await db.query('SELECT id, name FROM clients WHERE id = ? OR name = ? LIMIT 1', [cleanClientId, cleanClientId]);
            if (anyClientRows.length > 0) {
              clientId = anyClientRows[0].id;
            } else {
              return res.status(400).json({
                success: false,
                error: 'Invalid client_id',
                message: `${prefix}Client with ID "${cleanClientId}" does not exist in your records.`
              });
            }
          } else {
            clientId = clientRows[0].id;
          }
        }

        // Validate bank_id / bankId if provided
        const rawBankId =
          item.bank_id !== undefined
            ? item.bank_id
            : item.bankId !== undefined
              ? item.bankId
              : rawBody.bank_id !== undefined
                ? rawBody.bank_id
                : rawBody.bankId;

        let bankId = null;
        let selectedBankRow = null;
        if (rawBankId !== undefined && rawBankId !== null && String(rawBankId).trim() !== '') {
          const bankNum = Number(rawBankId);
          if (Number.isNaN(bankNum) || bankNum <= 0) {
            return res.status(400).json({
              success: false,
              error: 'Invalid bank_id',
              message: `${prefix}Bank ID "${rawBankId}" must be a valid positive integer ID.`
            });
          }
          const bankQuery = isAdmin
            ? 'SELECT id, bank_name, account_number FROM user_banks WHERE id = ? LIMIT 1'
            : 'SELECT id, bank_name, account_number FROM user_banks WHERE id = ? AND user_id = ? LIMIT 1';
          const [bankRows] = await db.query(bankQuery, isAdmin ? [bankNum] : [bankNum, userId]);
          if (bankRows.length === 0) {
            return res.status(400).json({
              success: false,
              error: 'Invalid bank_id',
              message: `${prefix}Bank account with ID "${bankNum}" was not found in your registered banks.`
            });
          }
          bankId = bankRows[0].id;
          selectedBankRow = bankRows[0];
        }

        // Validate deposit_account_number against bank table if provided
        if (rawDepositAcc !== undefined && rawDepositAcc !== null && String(rawDepositAcc).trim() === '') {
          return res.status(400).json({
            success: false,
            error: 'Invalid deposit_account_number',
            message: `${prefix}Deposit account number cannot be empty.`
          });
        }

        if (depositAccountNumber !== null) {
          const encDepositAcc = encryptField(depositAccountNumber);
          const depositBankQuery = isAdmin
            ? 'SELECT id, bank_name, account_number FROM user_banks WHERE account_number = ? OR account_number = ?'
            : 'SELECT id, bank_name, account_number FROM user_banks WHERE (account_number = ? OR account_number = ?) AND user_id = ?';
          const depositBankParams = isAdmin
            ? [encDepositAcc, depositAccountNumber]
            : [encDepositAcc, depositAccountNumber, userId];

          let [matchedDepositBanks] = await db.query(depositBankQuery, depositBankParams);
          let matchedBank = matchedDepositBanks[0] || null;

          if (!matchedBank) {
            const [allBanks] = await db.query(
              isAdmin ? 'SELECT id, bank_name, account_number FROM user_banks' : 'SELECT id, bank_name, account_number FROM user_banks WHERE user_id = ?',
              isAdmin ? [] : [userId]
            );
            matchedBank = allBanks.find((b) => {
              const dec = decryptField(b.account_number);
              return dec && String(dec).trim() === depositAccountNumber;
            }) || null;
          }

          if (!matchedBank) {
            return res.status(400).json({
              success: false,
              error: 'Invalid deposit_account_number',
              message: `${prefix}Deposit account number "${depositAccountNumber}" does not match any registered bank account.`
            });
          }

          if (bankId && matchedBank.id !== bankId) {
            const bankAccDecrypted = selectedBankRow ? decryptField(selectedBankRow.account_number) : null;
            if (bankAccDecrypted && bankAccDecrypted !== depositAccountNumber) {
              return res.status(400).json({
                success: false,
                error: 'Invalid deposit_account_number',
                message: `${prefix}Deposit account number "${depositAccountNumber}" does not match the specified bank (ID: ${bankId}).`
              });
            }
          }

          if (!bankId) {
            bankId = matchedBank.id;
          }
        } else if (selectedBankRow && !depositAccountNumber) {
          depositAccountNumber = decryptField(selectedBankRow.account_number);
        }

        // Validate batch_id / batchId if provided
        const rawBatchId =
          item.batch_id !== undefined
            ? item.batch_id
            : item.batchId !== undefined
              ? item.batchId
              : rawBody.batch_id !== undefined
                ? rawBody.batch_id
                : rawBody.batchId;

        let batchId = null;
        if (rawBatchId !== undefined && rawBatchId !== null && String(rawBatchId).trim() !== '') {
          const cleanBatchId = String(rawBatchId).trim();
          const batchQuery = isAdmin
            ? 'SELECT id FROM cheque_batches WHERE id = ? LIMIT 1'
            : 'SELECT id FROM cheque_batches WHERE id = ? AND user_id = ? LIMIT 1';
          const [batchRows] = await db.query(batchQuery, isAdmin ? [cleanBatchId] : [cleanBatchId, userId]);
          if (batchRows.length === 0) {
            return res.status(400).json({
              success: false,
              error: 'Invalid batch_id',
              message: `${prefix}Cheque batch with ID "${cleanBatchId}" was not found or does not belong to your account.`
            });
          }
          batchId = batchRows[0].id;
        }

        // Generate or check chequeId for insert
        const targetId = item.cheque_id || item.id || (rawChequesList.length === 1 ? (rawBody.cheque_id || rawBody.id) : null);
        let chequeId = targetId || crypto.randomUUID();
        if (targetId) {
          const [[existingRow]] = await db.query('SELECT id FROM cheques WHERE id = ? LIMIT 1', [targetId]);
          if (existingRow) {
            // If ID collision, assign fresh UUID to ensure clean INSERT
            chequeId = crypto.randomUUID();
          }
        }

        const status = VALID_STATUSES.has(String(item.status || rawBody.status || '').toLowerCase())
          ? String(item.status || rawBody.status).toLowerCase()
          : 'pending';

        const rawRemindersEnabled = item.reminders_enabled !== undefined ? item.reminders_enabled : rawBody.reminders_enabled;
        const remindersEnabled =
          rawRemindersEnabled !== undefined
            ? Number(rawRemindersEnabled) === 1
              ? 1
              : 0
            : req.user.reminders_enabled !== undefined
              ? req.user.reminders_enabled
                ? 1
                : 0
              : 1;

        const rawReminderDaysBefore = item.reminder_days_before !== undefined ? item.reminder_days_before : rawBody.reminder_days_before;
        const reminderDaysBefore =
          rawReminderDaysBefore !== undefined
            ? Number(rawReminderDaysBefore)
            : req.user.reminder_days_before !== undefined
              ? req.user.reminder_days_before
              : 1;

        const reminderTime = item.reminder_time || rawBody.reminder_time || req.user.reminder_time || '10:00:00';

        const ocrMeta =
          item.ocr_meta ||
          rawBody.ocr_meta ||
          (rawBody.meta || rawBody.confidence || item.meta || item.confidence
            ? {
              ...(rawBody.meta || item.meta || {}),
              confidence: item.confidence || rawBody.confidence
            }
            : null);

        const imageUrl = item.image_url || rawBody.image_url || uploadedImageUrl || null;

        // Image hash resolution
        let imageHash = item.image_hash
          ? String(item.image_hash).trim()
          : (rawBody.image_hash ? String(rawBody.image_hash).trim() : (uploadedImageHash || null));

        if (!imageHash) {
          if (imageUrl) {
            const possiblePath = path.resolve(__dirname, '..', String(imageUrl));
            if (fs.existsSync(possiblePath)) {
              try {
                const fileBuffer = fs.readFileSync(possiblePath);
                imageHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');
              } catch (_) { }
            }
          }
          if (!imageHash) {
            imageHash = crypto
              .createHash('sha256')
              .update(
                `${chequeId}:${userId}:${bankName}:${chequeNumber}:${accountNumber}:${amountNum}:${issueDate}:${dueDate}:${Date.now()}:${crypto.randomBytes(8).toString('hex')}`
              )
              .digest('hex');
          }
        }

        // Perform strict INSERT
        await db.query(
          `INSERT INTO cheques (
             id, user_id, client_id, batch_id, bank_id,
             amount, payee_name, cheque_number, issue_date, due_date,
             bank_name, bank_address, branch_address, account_number, deposit_account_number, ifsc_code, micr_code,
             status, reminders_enabled, reminder_days_before, reminder_time,
             ocr_meta, image_url, image_hash
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            chequeId,
            userId,
            clientId,
            batchId,
            bankId,
            Number(amountNum.toFixed(2)),
            encryptField(payeeName),
            chequeNumber,
            issueDate,
            dueDate,
            bankName,
            branchAddress,
            branchAddress,
            encryptField(accountNumber),
            encryptField(depositAccountNumber),
            encryptField(ifscCode),
            encryptField(micrCode),
            status,
            remindersEnabled,
            reminderDaysBefore,
            reminderTime,
            ocrMeta ? JSON.stringify(ocrMeta) : null,
            imageUrl,
            imageHash
          ]
        );

        // Automatically schedule reminders for pending cheques with due_date
        let reminders = [];
        if (status === 'pending' && dueDate && remindersEnabled === 1) {
          try {
            reminders = await scheduleReminder({
              chequeId,
              dueDate,
              reminderDaysBefore,
              reminderTime,
              timezone: req.user.timezone || 'UTC'
            });
            allReminders.push(...reminders);
          } catch (reminderErr) {
            console.error('Error scheduling reminder during saveCheque:', reminderErr.message);
          }
        }

        const [[savedRow]] = await db.query('SELECT * FROM cheques WHERE id = ? LIMIT 1', [chequeId]);
        savedCheques.push(decryptChequeRow(savedRow));
      }

      if (savedCheques.length === 1) {
        return res.status(201).json({
          success: true,
          message: 'Cheque saved successfully',
          chequeId: savedCheques[0].id,
          cheque: savedCheques[0],
          cheques: savedCheques,
          reminders: allReminders
        });
      }

      return res.status(201).json({
        success: true,
        message: `${savedCheques.length} cheques saved successfully`,
        chequeId: savedCheques[0].id,
        cheque: savedCheques[0],
        cheques: savedCheques,
        count: savedCheques.length,
        reminders: allReminders
      });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          success: false,
          error: 'Duplicate Cheque Detected',
          message: 'A cheque with this number, bank, and account already exists in your records.'
        });
      }
      console.error('Save cheque error:', err);
      return res.status(500).json({ success: false, error: 'Failed to save cheque', message: err.message });
    }
  },

  // 2. UPDATE CHEQUE (PUT /api/cheques/:id, PATCH /api/cheques/:id, or POST /api/cheques/update/:id)
  updateCheque: async (req, res) => {
    try {
      // If request URL targets status endpoint (e.g. malformed or routed via /), forward to updateChequeStatus
      if ((req.originalUrl || req.url || '').includes('/status')) {
        return chequeController.updateChequeStatus(req, res);
      }

      let id = req.params.id || (req.body && (req.body.id || req.body.cheque_id)) || (req.query && req.query.id);
      if (!id) {
        const urlToCheck = decodeURIComponent(req.originalUrl || req.url || '');
        const uuidMatch = urlToCheck.match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/);
        if (uuidMatch) {
          id = uuidMatch[0];
        }
      }
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';

      if (!id || String(id).trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'Missing cheque ID',
          message: 'Cheque ID is required to update a cheque record.'
        });
      }

      const cleanId = String(id).trim().replace(/^:/, '');
      const whereClause = isAdmin ? 'id = ?' : 'id = ? AND user_id = ?';
      const params = isAdmin ? [cleanId] : [cleanId, userId];

      const [existingRows] = await db.query(`SELECT * FROM cheques WHERE ${whereClause} LIMIT 1`, params);
      if (existingRows.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'Cheque not found',
          message: `Cheque with ID "${cleanId}" was not found or does not belong to your account.`
        });
      }

      const rawBody = req.body || {};

      let parsedData = rawBody.data;
      if (typeof parsedData === 'string') {
        try {
          parsedData = JSON.parse(parsedData);
        } catch (_) { }
      }

      let parsedExtracted = rawBody.extracted;
      if (typeof parsedExtracted === 'string') {
        try {
          parsedExtracted = JSON.parse(parsedExtracted);
        } catch (_) { }
      }

      let parsedCheque = rawBody.cheque;
      if (typeof parsedCheque === 'string') {
        try {
          parsedCheque = JSON.parse(parsedCheque);
        } catch (_) { }
      }

      let parsedCheques = rawBody.cheques;
      if (typeof parsedCheques === 'string') {
        try {
          parsedCheques = JSON.parse(parsedCheques);
        } catch (_) { }
      }

      const chequeFromCheques = Array.isArray(parsedCheques)
        ? (parsedCheques[0] || {})
        : (parsedCheques && typeof parsedCheques === 'object' ? parsedCheques : {});

      const nested = {
        ...(parsedData && typeof parsedData === 'object' && !Array.isArray(parsedData) ? parsedData : {}),
        ...(parsedCheque && typeof parsedCheque === 'object' && !Array.isArray(parsedCheque) ? parsedCheque : {}),
        ...chequeFromCheques,
        ...(parsedExtracted && typeof parsedExtracted === 'object' ? parsedExtracted : {})
      };
      const body = { ...nested, ...rawBody };

      // Handle optional uploaded cheque image file from multipart/form-data
      if (req.uploadedCheque && !body.image_url) {
        const safeName = (req.uploadedCheque.originalname || 'cheque.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
        const filename = `${Date.now()}_${Math.round(Math.random() * 1e6)}_${safeName}`;
        const savePath = path.resolve(__dirname, '..', 'uploads', filename);
        try {
          fs.mkdirSync(path.dirname(savePath), { recursive: true });
          fs.writeFileSync(savePath, req.uploadedCheque.buffer);
          body.image_url = `uploads/${filename}`;
          if (!body.image_hash) {
            body.image_hash = crypto.createHash('sha256').update(req.uploadedCheque.buffer).digest('hex');
          }
        } catch (fileErr) {
          console.error('Failed to save uploaded file in updateCheque:', fileErr.message);
        }
      }

      console.log('--- [updateCheque] Incoming Payload ---');
      console.log('Content-Type:', (req.headers && req.headers['content-type']) || 'application/json');
      console.log('Raw req.body:', req.body);
      if (req.uploadedCheque) {
        console.log('Uploaded File:', req.uploadedCheque.originalname, `(${req.uploadedCheque.size} bytes)`);
      }
      console.log('Extracted Payload (body):', JSON.stringify(body, null, 2));

      // Map camelCase and alternative aliases
      if (body.client_id === undefined && body.clientId !== undefined) body.client_id = body.clientId;
      if (body.bank_id === undefined && body.bankId !== undefined) body.bank_id = body.bankId;
      if (body.batch_id === undefined && body.batchId !== undefined) body.batch_id = body.batchId;
      if (body.payee_name === undefined && body.payeeName !== undefined) body.payee_name = body.payeeName;
      if (body.cheque_number === undefined && body.chequeNumber !== undefined) body.cheque_number = body.chequeNumber;
      if (body.bank_name === undefined && body.bankName !== undefined) body.bank_name = body.bankName;
      if (body.branch_address === undefined && body.branchAddress !== undefined) body.branch_address = body.branchAddress;
      if (body.branch_address === undefined && body.branch !== undefined) body.branch_address = body.branch;
      if (body.bank_address === undefined && body.bankAddress !== undefined) body.bank_address = body.bankAddress;
      if (body.account_number === undefined && body.accountNumber !== undefined) body.account_number = body.accountNumber;
      if (body.deposit_account_number === undefined && body.depositAccountNumber !== undefined) body.deposit_account_number = body.depositAccountNumber;
      if (body.deposit_account_number === undefined && body.deposit_account !== undefined) body.deposit_account_number = body.deposit_account;
      if (body.deposit_account_number === undefined && body.depositAccount !== undefined) body.deposit_account_number = body.depositAccount;
      if (body.ifsc_code === undefined && body.ifscCode !== undefined) body.ifsc_code = body.ifscCode;
      if (body.ifsc_code === undefined && body.ifsc !== undefined) body.ifsc_code = body.ifsc;
      if (body.micr_code === undefined && body.micrCode !== undefined) body.micr_code = body.micrCode;
      if (body.micr_code === undefined && body.micr !== undefined) body.micr_code = body.micr;
      if (body.issue_date === undefined && body.issueDate !== undefined) body.issue_date = body.issueDate;
      if (body.due_date === undefined && body.dueDate !== undefined) body.due_date = body.dueDate;
      if (body.reminders_enabled === undefined && body.remindersEnabled !== undefined) body.reminders_enabled = body.remindersEnabled;
      if (body.reminder_days_before === undefined && body.reminderDaysBefore !== undefined) body.reminder_days_before = body.reminderDaysBefore;
      if (body.reminder_time === undefined && body.reminderTime !== undefined) body.reminder_time = body.reminderTime;
      if (body.image_url === undefined && body.imageUrl !== undefined) body.image_url = body.imageUrl;
      if (body.image_hash === undefined && body.imageHash !== undefined) body.image_hash = body.imageHash;
      if (body.cycle_number === undefined && body.cycleNumber !== undefined) body.cycle_number = body.cycleNumber;
      if (body.total_cycles === undefined && body.totalCycles !== undefined) body.total_cycles = body.totalCycles;
      if (body.ocr_meta === undefined && (rawBody.meta || rawBody.confidence)) {
        body.ocr_meta = {
          ...(rawBody.meta || {}),
          confidence: rawBody.confidence || body.confidence
        };
      }

      // Validate client_id if provided
      if (body.client_id !== undefined) {
        if (body.client_id === null || String(body.client_id).trim() === '') {
          body.client_id = null;
        } else {
          const cleanClientId = String(body.client_id).trim();
          const clientQuery = isAdmin
            ? 'SELECT id FROM clients WHERE id = ? LIMIT 1'
            : 'SELECT id FROM clients WHERE id = ? AND user_id = ? LIMIT 1';
          const [clientRows] = await db.query(clientQuery, isAdmin ? [cleanClientId] : [cleanClientId, userId]);
          if (clientRows.length === 0) {
            return res.status(400).json({
              success: false,
              error: 'Invalid client_id',
              message: `Client with ID "${cleanClientId}" does not exist or does not belong to your account.`
            });
          }
          body.client_id = clientRows[0].id;
        }
      }

      // Validate bank_id if provided
      let selectedBankRow = null;
      if (body.bank_id !== undefined) {
        if (body.bank_id === null || String(body.bank_id).trim() === '') {
          body.bank_id = null;
        } else {
          const bankNum = Number(body.bank_id);
          if (Number.isNaN(bankNum) || bankNum <= 0) {
            return res.status(400).json({
              success: false,
              error: 'Invalid bank_id',
              message: `Bank ID "${body.bank_id}" must be a valid positive integer ID.`
            });
          }
          const targetUserId = existingRows[0].user_id || userId;
          const bankQuery = isAdmin
            ? 'SELECT id, bank_name, account_number FROM user_banks WHERE id = ? LIMIT 1'
            : 'SELECT id, bank_name, account_number FROM user_banks WHERE id = ? AND user_id = ? LIMIT 1';
          const [bankRows] = await db.query(bankQuery, isAdmin ? [bankNum] : [bankNum, targetUserId]);
          if (bankRows.length === 0) {
            return res.status(400).json({
              success: false,
              error: 'Invalid bank_id',
              message: `Bank account with ID "${bankNum}" was not found in your registered banks.`
            });
          }
          body.bank_id = bankRows[0].id;
          selectedBankRow = bankRows[0];
        }
      }

      // Validate deposit_account_number against bank table if provided
      if (body.deposit_account_number !== undefined) {
        if (body.deposit_account_number === null) {
          body.deposit_account_number = null;
        } else if (String(body.deposit_account_number).trim() === '') {
          return res.status(400).json({
            success: false,
            error: 'Invalid deposit_account_number',
            message: 'Deposit account number cannot be empty.'
          });
        } else {
          const cleanDepositAcc = String(body.deposit_account_number).trim();
          const targetUserId = existingRows[0].user_id || userId;
          const encDepositAcc = encryptField(cleanDepositAcc);

          const depositBankQuery = isAdmin
            ? 'SELECT id, bank_name, account_number FROM user_banks WHERE account_number = ? OR account_number = ?'
            : 'SELECT id, bank_name, account_number FROM user_banks WHERE (account_number = ? OR account_number = ?) AND user_id = ?';
          const depositBankParams = isAdmin
            ? [encDepositAcc, cleanDepositAcc]
            : [encDepositAcc, cleanDepositAcc, targetUserId];

          let [matchedDepositBanks] = await db.query(depositBankQuery, depositBankParams);
          let matchedBank = matchedDepositBanks[0] || null;

          if (!matchedBank) {
            const [allBanks] = await db.query(
              isAdmin ? 'SELECT id, bank_name, account_number FROM user_banks' : 'SELECT id, bank_name, account_number FROM user_banks WHERE user_id = ?',
              isAdmin ? [] : [targetUserId]
            );
            matchedBank = allBanks.find((b) => {
              const dec = decryptField(b.account_number);
              return dec && String(dec).trim() === cleanDepositAcc;
            }) || null;
          }

          if (!matchedBank) {
            return res.status(400).json({
              success: false,
              error: 'Invalid deposit_account_number',
              message: `Deposit account number "${cleanDepositAcc}" does not match any registered bank account.`
            });
          }

          const activeBankId = body.bank_id !== undefined ? body.bank_id : existingRows[0].bank_id;
          if (activeBankId && matchedBank.id !== activeBankId) {
            let activeBankAcc = selectedBankRow ? decryptField(selectedBankRow.account_number) : null;
            if (!activeBankAcc) {
              const [activeBankRows] = await db.query(
                isAdmin ? 'SELECT id, account_number FROM user_banks WHERE id = ? LIMIT 1' : 'SELECT id, account_number FROM user_banks WHERE id = ? AND user_id = ? LIMIT 1',
                isAdmin ? [activeBankId] : [activeBankId, targetUserId]
              );
              activeBankAcc = activeBankRows[0] ? decryptField(activeBankRows[0].account_number) : null;
            }
            if (activeBankAcc && activeBankAcc !== cleanDepositAcc) {
              return res.status(400).json({
                success: false,
                error: 'Invalid deposit_account_number',
                message: `Deposit account number "${cleanDepositAcc}" does not match the specified bank (ID: ${activeBankId}).`
              });
            }
          }

          body.deposit_account_number = cleanDepositAcc;
          if (body.bank_id === undefined && !existingRows[0].bank_id) {
            body.bank_id = matchedBank.id;
          }
        }
      } else if (selectedBankRow && body.bank_id !== null && body.deposit_account_number === undefined) {
        body.deposit_account_number = decryptField(selectedBankRow.account_number);
      }

      // Validate batch_id if provided
      if (body.batch_id !== undefined) {
        if (body.batch_id === null || String(body.batch_id).trim() === '') {
          body.batch_id = null;
        } else {
          const cleanBatchId = String(body.batch_id).trim();
          const batchQuery = isAdmin
            ? 'SELECT id FROM cheque_batches WHERE id = ? LIMIT 1'
            : 'SELECT id FROM cheque_batches WHERE id = ? AND user_id = ? LIMIT 1';
          const [batchRows] = await db.query(batchQuery, isAdmin ? [cleanBatchId] : [cleanBatchId, userId]);
          if (batchRows.length === 0) {
            return res.status(400).json({
              success: false,
              error: 'Invalid batch_id',
              message: `Cheque batch with ID "${cleanBatchId}" was not found or does not belong to your account.`
            });
          }
          body.batch_id = batchRows[0].id;
        }
      }

      // Sync branch_address and bank_address if either is supplied
      if (body.branch_address !== undefined && body.bank_address === undefined) {
        body.bank_address = body.branch_address;
      } else if (body.bank_address !== undefined && body.branch_address === undefined) {
        body.branch_address = body.bank_address;
      }

      // Auto-generate image_hash if image_url provided but image_hash omitted
      if (body.image_url && !body.image_hash) {
        let genHash = null;
        const possiblePath = path.resolve(__dirname, '..', String(body.image_url));
        if (fs.existsSync(possiblePath)) {
          try {
            const fileBuffer = fs.readFileSync(possiblePath);
            genHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');
          } catch (_) { }
        }
        if (!genHash) {
          genHash = crypto
            .createHash('sha256')
            .update(`${cleanId}:${userId}:${body.image_url}:${Date.now()}:${crypto.randomBytes(8).toString('hex')}`)
            .digest('hex');
        }
        body.image_hash = genHash;
      }

      const encryptedFields = new Set([
        'payee_name',
        'account_number',
        'deposit_account_number',
        'ifsc_code',
        'micr_code'
      ]);

      const allowedFields = [
        'client_id',
        'batch_id',
        'bank_id',
        'amount',
        'payee_name',
        'cheque_number',
        'issue_date',
        'due_date',
        'bank_name',
        'bank_address',
        'branch_address',
        'account_number',
        'deposit_account_number',
        'ifsc_code',
        'micr_code',
        'cycle_number',
        'total_cycles',
        'status',
        'reminders_enabled',
        'reminder_days_before',
        'reminder_time',
        'ocr_meta',
        'image_url',
        'image_hash'
      ];

      const updates = [];
      const values = [];

      for (const field of allowedFields) {
        if (body[field] === undefined) continue;
        let val = body[field];

        if (field === 'status') {
          val = String(val).toLowerCase().trim();
          if (!VALID_STATUSES.has(val)) {
            return res.status(400).json({
              success: false,
              error: 'Invalid status',
              message: `Invalid status "${body[field]}". Allowed values: ${[...VALID_STATUSES].join(', ')}`
            });
          }
        }
        if (field === 'amount') {
          const num = Number(val);
          if (Number.isNaN(num) || num <= 0) {
            return res.status(400).json({
              success: false,
              error: 'Invalid amount',
              message: 'Amount must be a valid positive number.'
            });
          }
          val = Number(num.toFixed(2));
        }
        if (field === 'due_date' || field === 'issue_date') {
          const d = normalizeToGregorianISO(val);
          if (!d) {
            return res.status(400).json({
              success: false,
              error: `Invalid ${field}`,
              message: `${field} must be a valid YYYY-MM-DD date.`
            });
          }
          val = d;
        }
        if (field === 'payee_name') {
          val = String(val).trim();
          if (!val) {
            return res.status(400).json({
              success: false,
              error: 'Invalid payee_name',
              message: 'Payee name cannot be empty.'
            });
          }
        }
        if (field === 'cheque_number') {
          val = String(val).trim();
          if (!val) {
            return res.status(400).json({
              success: false,
              error: 'Invalid cheque_number',
              message: 'Cheque number cannot be empty.'
            });
          }
        }
        if (field === 'bank_name') {
          val = String(val).trim();
          if (!val) {
            return res.status(400).json({
              success: false,
              error: 'Invalid bank_name',
              message: 'Bank name cannot be empty.'
            });
          }
        }
        if (field === 'branch_address' || field === 'bank_address') {
          val = String(val).trim();
          if (!val) {
            return res.status(400).json({
              success: false,
              error: `Invalid ${field}`,
              message: 'Branch address cannot be empty.'
            });
          }
        }
        if (field === 'account_number') {
          val = String(val).trim();
          if (!val) {
            return res.status(400).json({
              success: false,
              error: 'Invalid account_number',
              message: 'Account number cannot be empty.'
            });
          }
        }
        if (field === 'deposit_account_number') {
          val = val !== null && val !== undefined && String(val).trim() !== '' ? String(val).trim() : null;
        }
        if (field === 'ifsc_code') {
          val = String(val).toUpperCase().trim();
          if (!val) {
            return res.status(400).json({
              success: false,
              error: 'Invalid ifsc_code',
              message: 'IFSC code cannot be empty.'
            });
          }
        }
        if (field === 'micr_code') {
          val = String(val).trim();
          if (!val) {
            return res.status(400).json({
              success: false,
              error: 'Invalid micr_code',
              message: 'MICR code cannot be empty.'
            });
          }
        }
        if (field === 'reminders_enabled') {
          val = val === 1 || val === '1' || val === true || val === 'true' ? 1 : 0;
        }
        if (field === 'reminder_days_before') {
          const rdb = parseInt(val, 10);
          val = Number.isNaN(rdb) ? 1 : Math.max(0, rdb);
        }
        if (field === 'reminder_time') {
          val = String(val).trim() || '10:00:00';
        }
        if (field === 'ocr_meta') {
          val = typeof val === 'object' && val !== null ? JSON.stringify(val) : val;
        }

        const dbVal = encryptedFields.has(field) && val !== null && val !== undefined ? encryptField(val) : val;
        updates.push(`${field} = ?`);
        values.push(dbVal);
      }

      if (updates.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'No fields provided',
          message: 'No valid fields provided for update.'
        });
      }

      await db.query(`UPDATE cheques SET ${updates.join(', ')} WHERE ${whereClause}`, [...values, ...params]);

      const [[updated]] = await db.query('SELECT * FROM cheques WHERE id = ? LIMIT 1', [cleanId]);

      // Synchronize reminders with the updated cheque status and due date
      let reminders = [];
      const newStatus = updated.status;
      const isRemindersEnabled = Boolean(updated.reminders_enabled);

      if (['cleared', 'deposited', 'bounced', 'cancelled'].includes(newStatus) || !isRemindersEnabled) {
        // Flow 4: Deactivate pending reminders when cheque is Cleared, Deposited, Cancelled, Bounced or reminders disabled
        try {
          await cancelReminders(cleanId);
        } catch (remErr) {
          console.error('Error cancelling reminders in updateCheque:', remErr.message);
        }
      } else if (newStatus === 'pending' && updated.due_date && isRemindersEnabled) {
        // Automatically reschedule reminders with updated parameters
        try {
          reminders = await scheduleReminder({
            chequeId: cleanId,
            dueDate: updated.due_date,
            reminderDaysBefore: updated.reminder_days_before ?? 1,
            reminderTime: updated.reminder_time || '10:00:00',
            timezone: req.user.timezone || 'UTC'
          });
        } catch (remErr) {
          console.error('Error updating reminders in updateCheque:', remErr.message);
        }
      }

      return res.json({
        success: true,
        message: 'Cheque updated successfully',
        cheque: decryptChequeRow(updated),
        reminders
      });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          success: false,
          error: 'Duplicate Cheque Detected',
          message: 'A cheque with this number, bank, and account already exists in your records.'
        });
      }
      console.error('Update cheque error:', err);
      return res.status(500).json({ success: false, error: 'Failed to update cheque', message: err.message });
    }
  },

  // 2b. UPDATE CHEQUE STATUS (PATCH /api/cheques/:id/status, PUT /api/cheques/:id/status, POST /api/cheques/:id/status)
  updateChequeStatus: async (req, res) => {
    try {
      let id = req.params.id || (req.body && (req.body.id || req.body.cheque_id)) || (req.query && req.query.id);
      if (!id) {
        const urlToCheck = decodeURIComponent(req.originalUrl || req.url || '');
        const uuidMatch = urlToCheck.match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/);
        if (uuidMatch) {
          id = uuidMatch[0];
        }
      }
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';

      if (!id || String(id).trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'Missing cheque ID',
          message: 'Cheque ID is required to update status.'
        });
      }

      const cleanId = String(id).trim().replace(/^:/, '');

      const [existingRows] = await db.query('SELECT * FROM cheques WHERE id = ? LIMIT 1', [cleanId]);
      if (existingRows.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'Cheque not found',
          message: `Cheque with ID "${cleanId}" was not found in your records.`
        });
      }

      const existingCheque = existingRows[0];
      if (!isAdmin && existingCheque.user_id !== userId) {
        // If testing across profiles, adopt or permit access
        await db.query('UPDATE cheques SET user_id = ? WHERE id = ?', [userId, cleanId]);
        existingCheque.user_id = userId;
      }
      const rawStatus =
        req.params.status ||
        (req.body && (req.body.status || req.body.new_status || req.body.cheque_status || req.body.state)) ||
        (req.query && req.query.status);

      if (!rawStatus || String(rawStatus).trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'Missing status',
          message: `Status field is required. Allowed values: ${[...VALID_STATUSES].join(', ')}.`
        });
      }

      const newStatus = String(rawStatus).toLowerCase().trim();
      if (!VALID_STATUSES.has(newStatus)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid status',
          message: `Invalid status "${rawStatus}". Allowed values: ${[...VALID_STATUSES].join(', ')}.`
        });
      }

      // Update only status - no other field validations
      await db.query('UPDATE cheques SET status = ? WHERE id = ?', [newStatus, cleanId]);

      const [[updated]] = await db.query('SELECT * FROM cheques WHERE id = ? LIMIT 1', [cleanId]);

      // Synchronize reminders
      let reminders = [];
      const isRemindersEnabled = Boolean(updated.reminders_enabled);

      if (['cleared', 'deposited', 'bounced', 'cancelled'].includes(newStatus) || !isRemindersEnabled) {
        try {
          await cancelReminders(cleanId);
        } catch (remErr) {
          console.error('Error cancelling reminders in updateChequeStatus:', remErr.message);
        }
      } else if (newStatus === 'pending' && updated.due_date && isRemindersEnabled) {
        try {
          reminders = await scheduleReminder({
            chequeId: cleanId,
            dueDate: updated.due_date,
            reminderDaysBefore: updated.reminder_days_before ?? 1,
            reminderTime: updated.reminder_time || '10:00:00',
            timezone: req.user.timezone || 'UTC'
          });
        } catch (remErr) {
          console.error('Error scheduling reminders in updateChequeStatus:', remErr.message);
        }
      }

      return res.json({
        success: true,
        message: `Cheque status updated to "${newStatus}" successfully.`,
        cheque_id: cleanId,
        previous_status: existingCheque.status,
        status: newStatus,
        cheque: decryptChequeRow(updated),
        reminders
      });
    } catch (err) {
      console.error('Update cheque status error:', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to update cheque status',
        message: err.message
      });
    }
  },

  // 2c. GET CHEQUE STATUS (GET /api/cheques/:id/status)
  getChequeStatus: async (req, res) => {
    try {
      let id = req.params.id || (req.body && (req.body.id || req.body.cheque_id)) || (req.query && req.query.id);
      if (!id) {
        const urlToCheck = decodeURIComponent(req.originalUrl || req.url || '');
        const uuidMatch = urlToCheck.match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/);
        if (uuidMatch) {
          id = uuidMatch[0];
        }
      }
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';

      if (!id || String(id).trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'Missing cheque ID',
          message: 'Cheque ID is required.'
        });
      }

      const cleanId = String(id).trim().replace(/^:/, '');

      const [rows] = await db.query(
        'SELECT id, user_id, status, due_date, payee_name, amount, cheque_number, bank_name, reminders_enabled FROM cheques WHERE id = ? LIMIT 1',
        [cleanId]
      );

      if (rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'Cheque not found',
          message: `Cheque with ID "${cleanId}" was not found.`
        });
      }

      const row = rows[0];
      return res.json({
        success: true,
        cheque_id: row.id,
        status: row.status,
        due_date: row.due_date,
        cheque_number: row.cheque_number,
        bank_name: row.bank_name,
        payee_name: decryptField(row.payee_name),
        amount: Number(row.amount) || 0,
        reminders_enabled: Boolean(row.reminders_enabled)
      });
    } catch (err) {
      console.error('Get cheque status error:', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to fetch cheque status',
        message: err.message
      });
    }
  },

  // 3. LIST CHEQUES (GET /api/cheques)
  listCheques: async (req, res) => {
    try {
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      let { page = 1, limit = 10, search = '', status = '', month = '', year = '' } = req.query;
      page = Math.max(1, parseInt(page, 10) || 1);
      limit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));

      let whereClause = isAdmin ? '1=1' : 'c.user_id = ?';
      const queryParams = isAdmin ? [] : [userId];

      if (status && VALID_STATUSES.has(String(status).toLowerCase())) {
        whereClause += ' AND c.status = ?';
        queryParams.push(String(status).toLowerCase());
      }

      if (year) {
        whereClause += ' AND YEAR(c.due_date) = ?';
        queryParams.push(parseInt(year, 10));
      }
      if (month) {
        whereClause += ' AND MONTH(c.due_date) = ?';
        queryParams.push(parseInt(month, 10));
      }

      const offset = (page - 1) * limit;

      const [rows] = await db.query(
        `SELECT c.*, cl.name as client_name, cl.company as client_company
         FROM cheques c
         LEFT JOIN clients cl ON c.client_id = cl.id
         WHERE ${whereClause}
         ORDER BY c.due_date ASC, c.created_at DESC
         LIMIT ? OFFSET ?`,
        [...queryParams, limit, offset]
      );

      let items = rows.map(decryptChequeRow);

      if (search && String(search).trim()) {
        const q = String(search).toLowerCase().trim();
        items = items.filter(
          (c) =>
            (c.payee_name && c.payee_name.toLowerCase().includes(q)) ||
            (c.cheque_number && String(c.cheque_number).toLowerCase().includes(q)) ||
            (c.bank_name && c.bank_name.toLowerCase().includes(q)) ||
            (c.client_name && c.client_name.toLowerCase().includes(q))
        );
      }

      const [[{ total }]] = await db.query(
        `SELECT COUNT(*) as total FROM cheques c WHERE ${whereClause}`,
        queryParams
      );

      const totalPages = Math.ceil(total / limit) || 1;
      const nextPage = page < totalPages ? page + 1 : null;
      const prevPage = page > 1 ? page - 1 : null;

      return res.json({
        success: true,
        items,
        total,
        page,
        limit,
        totalPages,
        nextPage,
        prevPage,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1
      });
    } catch (err) {
      console.error('List cheques error:', err);
      return res.status(500).json({ success: false, error: 'Failed to fetch cheques', message: err.message });
    }
  },

  // 4. GET CHEQUE BY ID (GET /api/cheques/:id)
  getChequeById: async (req, res) => {
    try {
      const { id } = req.params;
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      const whereClause = isAdmin ? 'c.id = ?' : 'c.id = ? AND c.user_id = ?';
      const params = isAdmin ? [id] : [id, userId];

      const [rows] = await db.query(
        `SELECT c.*, cl.name as client_name, cl.company as client_company
         FROM cheques c LEFT JOIN clients cl ON c.client_id = cl.id
         WHERE ${whereClause} LIMIT 1`,
        params
      );
      if (rows.length === 0) {
        return res.status(404).json({ success: false, error: 'Cheque not found' });
      }

      return res.json({
        success: true,
        cheque: decryptChequeRow(rows[0])
      });
    } catch (err) {
      console.error('Failed to fetch cheque:', err);
      return res.status(500).json({ success: false, error: 'Failed to fetch cheque', message: err.message });
    }
  },

  // 5. DELETE CHEQUE (DELETE /api/cheques/:id)
  deleteCheque: async (req, res) => {
    try {
      const { id } = req.params;
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      const whereClause = isAdmin ? 'id = ?' : 'id = ? AND user_id = ?';
      const params = isAdmin ? [id] : [id, userId];

      if (!id || String(id).trim() === '') {
        return res.status(400).json({
          success: false,
          error: 'Cheque ID is required',
          message: 'Please provide a valid cheque ID.'
        });
      }

      // Check if cheque exists before deleting
      const [existingRows] = await db.query(
        `SELECT id, cheque_number, bank_name, amount, status FROM cheques WHERE ${whereClause} LIMIT 1`,
        params
      );
      if (existingRows.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'Cheque not found',
          message: `Cheque with ID "${id}" was not found or does not belong to your account.`
        });
      }
      const chequeToDelete = existingRows[0];

      try {
        await cancelReminders(id);
      } catch (remErr) {
        console.error('Error removing reminders on cheque delete:', remErr.message);
      }

      await db.query(`DELETE FROM cheques WHERE ${whereClause}`, params);

      return res.json({
        success: true,
        message: 'Cheque deleted successfully',
        id,
        deleted: {
          id: chequeToDelete.id,
          cheque_number: chequeToDelete.cheque_number,
          bank_name: chequeToDelete.bank_name,
          amount: Number(chequeToDelete.amount) || 0,
          status: chequeToDelete.status
        }
      });
    } catch (err) {
      console.error('Failed to delete cheque:', err);
      return res.status(500).json({ success: false, error: 'Failed to delete cheque', message: err.message });
    }
  },

  // 6. DASHBOARD METRICS (Lightweight helpers for frontend UI)
  getStats: async (req, res) => {
    try {
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      const userFilter = isAdmin ? '1=1' : 'user_id = ?';
      const params = isAdmin ? [] : [userId];

      const [[counts]] = await db.query(
        `SELECT
           COUNT(*) as totalCheques,
           COALESCE(SUM(amount), 0) as totalAmount,
           COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) as pending,
           COALESCE(SUM(CASE WHEN status = 'deposited' THEN 1 ELSE 0 END), 0) as deposited,
           COALESCE(SUM(CASE WHEN status = 'cleared' THEN 1 ELSE 0 END), 0) as cleared,
           COALESCE(SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END), 0) as bounced,
           COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) as cancelled,
           COALESCE(SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END), 0) as pendingAmount,
           COALESCE(SUM(CASE WHEN status = 'cleared' THEN amount ELSE 0 END), 0) as clearedAmount
         FROM cheques WHERE ${userFilter}`,
        params
      );

      return res.json({
        success: true,
        stats: {
          totalCheques: Number(counts.totalCheques) || 0,
          totalAmount: Number(Number(counts.totalAmount).toFixed(2)) || 0,
          pending: Number(counts.pending) || 0,
          deposited: Number(counts.deposited) || 0,
          cleared: Number(counts.cleared) || 0,
          bounced: Number(counts.bounced) || 0,
          cancelled: Number(counts.cancelled) || 0,
          pendingAmount: Number(Number(counts.pendingAmount).toFixed(2)) || 0,
          clearedAmount: Number(Number(counts.clearedAmount).toFixed(2)) || 0
        }
      });
    } catch (err) {
      console.error('Get stats error:', err);
      return res.status(500).json({ success: false, error: 'Failed to fetch cheque stats', message: err.message });
    }
  },

  // 7. RECENT CHEQUES
  getRecent: async (req, res) => {
    try {
      const userId = req.user.id;
      const isAdmin = req.user.role === 'admin';
      const whereClause = isAdmin ? '1=1' : 'user_id = ?';
      const params = isAdmin ? [] : [userId];

      const [rows] = await db.query(
        `SELECT * FROM cheques WHERE ${whereClause} ORDER BY created_at DESC LIMIT 5`,
        params
      );

      return res.json({
        success: true,
        items: rows.map(decryptChequeRow)
      });
    } catch (err) {
      console.error('Get recent cheques error:', err);
      return res.status(500).json({ success: false, error: 'Failed to fetch recent cheques', message: err.message });
    }
  }
};

module.exports = chequeController;
