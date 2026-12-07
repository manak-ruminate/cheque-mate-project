const sharp = require('sharp');
const db = require('../config/db');
const { getConfig } = require('./configService');
const { extractWithGemini } = require('./geminiService');
const { extractWithLocalOCR } = require('./chequeExtractorService');
const { normalizeToGregorianISO } = require('../utils/dateUtils');

/**
 * Flow 2 Step 2.3: Sharp Image Normalization & Preprocessing
 * Greyscale -> Normalise contrast -> Sharpen ink strokes -> Resize max 1024x1024 JPEG
 */
async function preprocessForGemini(rawBuffer) {
  return sharp(rawBuffer)
    .rotate()
    .greyscale()
    .normalise()
    .sharpen()
    .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
}

/**
 * Flow 2 Orchestrator: Sharp Preprocessing -> Tiered Gemini 2.5 Vision -> Local Tesseract Fallback
 */
async function processImage(rawBuffer, mimetype = 'image/jpeg') {
  const startTime = Date.now();
  const intelligenceMode = ((await getConfig('INTELLIGENCE_MODE', 'AI_FIRST')) || 'AI_FIRST').toUpperCase();
  const geminiKey = await getConfig('GEMINI_API_KEY');
  const hasGemini = Boolean(geminiKey && geminiKey.trim());

  let globalBanks = [];
  try {
    const [banks] = await db.query('SELECT id, name FROM global_banks');
    globalBanks = banks || [];
  } catch (_) {}

  let result = null;
  let fallbackUsed = false;

  if (intelligenceMode === 'AI_FIRST' && hasGemini) {
    try {
      const optimizedJpeg = await preprocessForGemini(rawBuffer);
      result = await extractWithGemini(optimizedJpeg, 'image/jpeg');
    } catch (aiErr) {
      console.warn('Gemini 2.5 extraction failed, falling back to Local Tesseract OCR:', aiErr.message);
      fallbackUsed = true;
      result = await extractWithLocalOCR(rawBuffer, globalBanks);
    }
  } else {
    result = await extractWithLocalOCR(rawBuffer, globalBanks);
    if (intelligenceMode === 'LOCAL_FIRST' && hasGemini && (result.confidence?.overall || 0) < 65) {
      try {
        const optimizedJpeg = await preprocessForGemini(rawBuffer);
        result = await extractWithGemini(optimizedJpeg, 'image/jpeg');
      } catch (aiErr) {
        console.warn('Gemini upgrade in LOCAL_FIRST failed:', aiErr.message);
      }
    }
  }

  // Ensure Gregorian ISO normalization (auto BS -> AD conversion if BS date detected)
  if (result.extracted) {
    result.extracted.issue_date = normalizeToGregorianISO(result.extracted.issue_date);
    result.extracted.due_date =
      normalizeToGregorianISO(result.extracted.due_date) || result.extracted.issue_date;
    if (result.extracted.is_sample_cheque === undefined) {
      result.extracted.is_sample_cheque = /\b(?:specimen|sample|cancelled|void)\b/i.test(result.raw_text || '');
    }
  }

  return {
    ...result,
    intelligence_mode: intelligenceMode,
    fallback_used: fallbackUsed,
    processing_time_ms: Date.now() - startTime
  };
}

module.exports = {
  processImage,
  preprocessForGemini
};
