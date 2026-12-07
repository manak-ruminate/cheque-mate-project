const fs = require('fs');
const path = require('path');
const multer = require('multer');

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB (Spec Flow 2 Step 2.1)
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
  'image/tiff'
]);

const BULK_UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'bulk');

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
    cb(null, true);
  } else {
    const err = new Error(
      `Unsupported image type "${file.mimetype}". Allowed types: JPEG, PNG, WEBP, BMP, TIFF.`
    );
    err.status = 400;
    cb(err, false);
  }
};

// Single cheque memory upload (accepts "cheque_image", "cheque", "image", or "file")
const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter
}).any();

// Optional single cheque memory upload (for POST /api/cheques manual creation with optional image)
const optionalMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter
}).any();

// Bulk multi-file diskStorage upload streaming directly to uploads/bulk/ (Flow 9)
const bulkDiskStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(BULK_UPLOAD_DIR, { recursive: true });
    cb(null, BULK_UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const safeName = (file.originalname || 'cheque.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}_${Math.round(Math.random() * 1e6)}_${safeName}`);
  }
});

const bulkMulter = multer({
  storage: bulkDiskStorage,
  limits: { fileSize: MAX_FILE_SIZE, files: 50 },
  fileFilter
}).any();

function parseBase64Image(input) {
  if (!input || typeof input !== 'string') return null;

  let mimetype = 'image/jpeg';
  let base64Data = input.trim();

  const dataUriMatch = base64Data.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (dataUriMatch) {
    mimetype = dataUriMatch[1].toLowerCase();
    base64Data = dataUriMatch[2];
  }

  if (!ALLOWED_MIME_TYPES.has(mimetype)) {
    const err = new Error(`Unsupported base64 image type "${mimetype}".`);
    err.status = 400;
    throw err;
  }

  const buffer = Buffer.from(base64Data, 'base64');
  if (!buffer.length) {
    const err = new Error('Invalid or empty base64 image data.');
    err.status = 400;
    throw err;
  }
  if (buffer.length > MAX_FILE_SIZE) {
    const err = new Error('Uploaded image exceeds the 50MB size limit.');
    err.status = 400;
    throw err;
  }

  const ext = mimetype.split('/')[1] === 'jpeg' ? 'jpg' : mimetype.split('/')[1];
  return { buffer, mimetype, originalname: `cheque.${ext}`, size: buffer.length };
}

/**
 * Required single cheque image upload middleware (supports multipart & JSON base64)
 */
const uploadChequeImage = (req, res, next) => {
  const contentType = req.headers['content-type'] || '';

  if (contentType.includes('multipart/form-data')) {
    return memoryUpload(req, res, (err) => {
      if (err) {
        return res.status(err.status || 400).json({
          success: false,
          error: 'File upload error',
          message: err.message
        });
      }
      const file = (req.files && req.files[0]) || req.file;
      if (!file) {
        return res.status(400).json({
          success: false,
          error: 'No cheque image provided',
          message: 'Upload an image file using form-data field "cheque_image" (or "cheque" / "image").'
        });
      }
      req.file = file;
      req.uploadedCheque = {
        buffer: file.buffer,
        mimetype: file.mimetype,
        originalname: file.originalname,
        size: file.size
      };
      return next();
    });
  }

  try {
    const base64Input = req.body && (req.body.image_base64 || req.body.cheque_image || req.body.image);
    if (!base64Input) {
      return res.status(400).json({
        success: false,
        error: 'No cheque image provided',
        message: 'Send multipart/form-data with field "cheque_image", or JSON with "image_base64".'
      });
    }
    req.uploadedCheque = parseBase64Image(base64Input);
    return next();
  } catch (err) {
    return res.status(err.status || 400).json({
      success: false,
      error: 'Invalid image payload',
      message: err.message
    });
  }
};

/**
 * Optional single cheque image upload middleware (for POST /api/cheques manual form + optional image)
 */
const optionalChequeImage = (req, res, next) => {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('multipart/form-data')) {
    return optionalMemoryUpload(req, res, (err) => {
      if (err) {
        return res.status(err.status || 400).json({
          success: false,
          error: 'File upload error',
          message: err.message
        });
      }
      const file = (req.files && req.files[0]) || req.file;
      if (file) {
        req.file = file;
        req.uploadedCheque = {
          buffer: file.buffer,
          mimetype: file.mimetype,
          originalname: file.originalname,
          size: file.size
        };
      }
      return next();
    });
  }

  try {
    const base64Input = req.body && (req.body.image_base64 || req.body.cheque_image);
    if (base64Input && typeof base64Input === 'string' && base64Input.length > 50) {
      req.uploadedCheque = parseBase64Image(base64Input);
    }
    return next();
  } catch (err) {
    return res.status(err.status || 400).json({
      success: false,
      error: 'Invalid image payload',
      message: err.message
    });
  }
};

/**
 * Bulk multi-file diskStorage middleware (Flow 9: uploads/bulk/)
 */
const uploadBulkCheques = (req, res, next) => {
  return bulkMulter(req, res, (err) => {
    if (err) {
      return res.status(err.status || 400).json({
        success: false,
        error: 'Bulk upload error',
        message: err.message
      });
    }
    return next();
  });
};

module.exports = {
  uploadChequeImage,
  optionalChequeImage,
  uploadBulkCheques
};
