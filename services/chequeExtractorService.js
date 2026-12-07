const sharp = require('sharp');
const { createWorker } = require('tesseract.js');
const db = require('../config/db');
const { parseChequeText } = require('../utils/chequeParser');

let tesseractWorkerPromise = null;

/**
 * Lazily initialize and reuse a single Tesseract.js worker for fast subsequent scans
 */
async function getTesseractWorker() {
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = createWorker('eng').catch((err) => {
      tesseractWorkerPromise = null;
      throw err;
    });
  }
  return tesseractWorkerPromise;
}

/**
 * Fetch active intelligence mode and global banks from database
 */
async function getExtractionContext() {
  let intelligenceMode = 'AI_FIRST';
  let globalBanks = [];

  try {
    const [[configRow]] = await db.query(
      "SELECT config_value FROM system_configs WHERE config_key = 'INTELLIGENCE_MODE' LIMIT 1"
    );
    if (configRow && configRow.config_value) {
      intelligenceMode = configRow.config_value.toUpperCase();
    }
  } catch (err) {
    console.warn('Could not read INTELLIGENCE_MODE config, defaulting to AI_FIRST:', err.message);
  }

  try {
    const [banks] = await db.query('SELECT id, name FROM global_banks');
    globalBanks = banks || [];
  } catch (err) {
    console.warn('Could not load global_banks:', err.message);
  }

  return { intelligenceMode, globalBanks };
}

/**
 * Match extracted bank_name against global_banks table to find bank_id
 */
function resolveBankId(bankName, globalBanks = []) {
  if (!bankName || !globalBanks.length) return null;
  const target = bankName.trim().toLowerCase();

  // Exact match
  const exact = globalBanks.find((b) => b.name.toLowerCase() === target);
  if (exact) return exact.id;

  // Partial / contains match
  const partial = globalBanks.find(
    (b) => target.includes(b.name.toLowerCase()) || b.name.toLowerCase().includes(target)
  );
  return partial ? partial.id : null;
}

/**
 * Preprocess cheque image for maximum OCR accuracy (full image + bottom MICR band)
 */
async function preprocessChequeImage(imageBuffer) {
  const image = sharp(imageBuffer).rotate(); // auto-orient from EXIF
  const metadata = await image.metadata();

  if (!metadata.width || !metadata.height) {
    throw new Error('Invalid or corrupted image file.');
  }

  const targetWidth = metadata.width < 1600 ? 1800 : Math.min(metadata.width, 2400);

  // Full image: grayscale, normalized contrast, lightly sharpened
  const fullProcessedBuffer = await sharp(imageBuffer)
    .rotate()
    .resize({ width: targetWidth, withoutEnlargement: false })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer();

  // Bottom 25% MICR band crop for high-accuracy cheque number & MICR extraction
  const processedMeta = await sharp(fullProcessedBuffer).metadata();
  const micrTop = Math.max(0, Math.floor(processedMeta.height * 0.74));
  const micrHeight = Math.max(1, processedMeta.height - micrTop);

  const micrBandBuffer = await sharp(fullProcessedBuffer)
    .extract({
      left: 0,
      top: micrTop,
      width: processedMeta.width,
      height: micrHeight
    })
    .normalize()
    .sharpen({ sigma: 1.5 })
    .png()
    .toBuffer();

  return {
    fullProcessedBuffer,
    micrBandBuffer,
    dimensions: { width: metadata.width, height: metadata.height }
  };
}

/**
 * Engine 1: Local Offline OCR using Sharp + Tesseract.js + ChequeParser
 */
async function extractWithLocalOCR(imageBuffer, globalBanks = []) {
  const { fullProcessedBuffer, micrBandBuffer, dimensions } = await preprocessChequeImage(imageBuffer);
  const worker = await getTesseractWorker();

  const fullResult = await worker.recognize(fullProcessedBuffer);
  const rawText = (fullResult.data && fullResult.data.text) || '';
  const ocrConfidence = (fullResult.data && fullResult.data.confidence) || 0;

  let micrText = '';
  try {
    const micrResult = await worker.recognize(micrBandBuffer);
    micrText = (micrResult.data && micrResult.data.text) || '';
  } catch (err) {
    console.warn('MICR strip OCR skipped:', err.message);
  }

  const parsed = parseChequeText(rawText, {
    micrText,
    globalBanks,
    ocrConfidence
  });

  const bankId = resolveBankId(parsed.extracted.bank_name, globalBanks);

  return {
    engine: 'tesseract-local',
    model_used: 'tesseract.js-eng',
    extracted: {
      ...parsed.extracted,
      bank_id: bankId
    },
    confidence: parsed.confidence,
    raw_text: rawText.trim(),
    micr_raw_text: micrText.trim(),
    dimensions
  };
}

/**
 * Engine 2: Gemini Vision AI Extractor (automatically used when GEMINI_API_KEY is set in .env)
 */
async function extractWithGeminiAI(imageBuffer, mimetype = 'image/jpeg', globalBanks = []) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY not configured');
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = `You are a banking document extraction engine. Analyze this bank cheque image and extract all visible information accurately.
Return ONLY a valid JSON object matching this exact structure (use null for any field not clearly visible on the cheque):
{
  "bank_name": "string or null (full official bank name, e.g. State Bank of India, HDFC Bank)",
  "bank_address": "string or null (branch name and address)",
  "cheque_number": "string or null (usually 6 digits at the bottom-left MICR band)",
  "payee_name": "string or null (name written after Pay / Pay to)",
  "amount": number or null (numeric value only, e.g. 25500.50),
  "amount_in_words": "string or null (e.g. Twenty Five Thousand Five Hundred Only)",
  "currency": "string (3-letter code like INR, NPR, USD, AED, GBP, EUR)",
  "issue_date": "YYYY-MM-DD string or null",
  "account_number": "string or null (digits only)",
  "ifsc_code": "string or null (11-character alphanumeric IFSC code if present)",
  "micr_code": "string or null (9-digit MICR code at bottom band)",
  "raw_text": "string (all visible text transcribed from the cheque)",
  "field_confidence": {
    "bank_name": 0-100,
    "bank_address": 0-100,
    "cheque_number": 0-100,
    "payee_name": 0-100,
    "amount": 0-100,
    "issue_date": 0-100,
    "account_number": 0-100,
    "ifsc_code": 0-100,
    "micr_code": 0-100
  }
}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType: mimetype || 'image/jpeg',
                data: imageBuffer.toString('base64')
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API HTTP ${response.status}: ${errText.slice(0, 300)}`);
  }

  const payload = await response.json();
  const textContent = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!textContent) {
    throw new Error('Gemini API returned an empty response');
  }

  const cleanedJson = textContent.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const aiData = JSON.parse(cleanedJson);

  const amountNum =
    aiData.amount !== null && aiData.amount !== undefined && !Number.isNaN(Number(aiData.amount))
      ? Number(Number(aiData.amount).toFixed(2))
      : null;

  const fieldsConf = aiData.field_confidence || {};
  const confValues = Object.values(fieldsConf).filter((v) => typeof v === 'number' && v > 0);
  const overallConf = confValues.length
    ? Number((confValues.reduce((a, b) => a + b, 0) / confValues.length).toFixed(2))
    : 85;

  const bankName = aiData.bank_name || null;
  const bankId = resolveBankId(bankName, globalBanks);

  return {
    engine: 'gemini-vision',
    model_used: model,
    extracted: {
      bank_name: bankName,
      bank_id: bankId,
      bank_address: aiData.bank_address || null,
      cheque_number: aiData.cheque_number ? String(aiData.cheque_number).replace(/\D/g, '') || aiData.cheque_number : null,
      payee_name: aiData.payee_name || null,
      amount: amountNum,
      amount_in_words: aiData.amount_in_words || null,
      currency: aiData.currency || 'INR',
      issue_date: aiData.issue_date || null,
      due_date: aiData.issue_date || null,
      account_number: aiData.account_number ? String(aiData.account_number).replace(/\s+/g, '') : null,
      ifsc_code: aiData.ifsc_code ? String(aiData.ifsc_code).toUpperCase().trim() : null,
      micr_code: aiData.micr_code ? String(aiData.micr_code).replace(/\D/g, '') : null
    },
    confidence: {
      overall: overallConf,
      ocr_raw: overallConf,
      fields: fieldsConf
    },
    raw_text: aiData.raw_text || '',
    ai_raw_json: aiData
  };
}

/**
 * Main Entry Point: Automatically extract cheque details using Hybrid AI + Local OCR pipeline
 */
async function extractChequeDetails(imageBuffer, mimetype = 'image/jpeg') {
  const startTime = Date.now();
  const { intelligenceMode, globalBanks } = await getExtractionContext();
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());

  let result = null;
  let fallbackUsed = false;

  if (intelligenceMode === 'AI_FIRST' && hasGeminiKey) {
    try {
      result = await extractWithGeminiAI(imageBuffer, mimetype, globalBanks);
    } catch (aiErr) {
      console.warn('Gemini AI extraction failed, falling back to Local OCR:', aiErr.message);
      fallbackUsed = true;
      result = await extractWithLocalOCR(imageBuffer, globalBanks);
    }
  } else {
    result = await extractWithLocalOCR(imageBuffer, globalBanks);
    // In LOCAL_FIRST mode, if confidence is low and Gemini key exists, upgrade with AI
    if (intelligenceMode === 'LOCAL_FIRST' && hasGeminiKey && result.confidence.overall < 65) {
      try {
        result = await extractWithGeminiAI(imageBuffer, mimetype, globalBanks);
      } catch (aiErr) {
        console.warn('Gemini AI fallback in LOCAL_FIRST mode failed:', aiErr.message);
      }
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
  extractChequeDetails,
  extractWithLocalOCR,
  extractWithGeminiAI,
  resolveBankId
};
