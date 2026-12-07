const { GoogleGenerativeAI } = require('@google/generative-ai');
const { getConfig } = require('./configService');
const { normalizeToGregorianISO } = require('../utils/dateUtils');

const CHEQUE_EXTRACTION_PROMPT = `You are ChequeMate's bank-grade financial OCR & neural vision extraction engine.
Analyze the provided cheque image carefully and extract ALL visible fields into a single strict JSON object.
Rules:
1. MICR Line Rule: The first 6-digit number group at the bottom-left of the MICR band is the "cheque_number". The second 9-digit number group is the "micr_code".
2. Dates: Return dates in YYYY-MM-DD format. If the cheque uses Nepali Bikram Sambat (B.S., e.g. 2081/2082/2083), still return it as YYYY-MM-DD (our backend automatically converts BS to AD).
3. Amount: Return numeric float value only (no commas or currency symbols).
4. Set "is_sample_cheque" to true if the cheque says SPECIMEN / SAMPLE / CANCELLED / VOID across it.
5. Provide "confidence_score" as a decimal between 0.0 and 1.0 representing overall extraction certainty.
6. Use null for any field not visible on the cheque.

Return ONLY raw JSON (no markdown fences, no commentary) with this exact schema:
{
  "bank_name": "string or null",
  "bank_address": "string or null",
  "payee_name": "string or null",
  "amount": number or null,
  "amount_in_words": "string or null",
  "currency": "INR | NPR | USD | AED | GBP | EUR",
  "cheque_number": "string or null",
  "issue_date": "YYYY-MM-DD or null",
  "due_date": "YYYY-MM-DD or null",
  "account_number": "string or null",
  "ifsc_code": "string or null",
  "micr_code": "string or null",
  "is_sample_cheque": false,
  "confidence_score": 0.95,
  "raw_text": "transcribed visible cheque text"
}`;

function parseGeminiJson(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGeminiModel(apiKey, modelName, optimizedBuffer, mimetype = 'image/jpeg') {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json'
    }
  });

  const imagePart = {
    inlineData: {
      data: optimizedBuffer.toString('base64'),
      mimeType: mimetype
    }
  };

  const result = await model.generateContent([CHEQUE_EXTRACTION_PROMPT, imagePart]);
  const text = result.response.text();
  return parseGeminiJson(text);
}

/**
 * Flow 2 Step 2.4: Tiered Gemini 2.5 Multimodal Extraction
 * Tier 1 Primary: gemini-2.5-flash-lite
 * Tier 2 Failover: gemini-2.5-flash (if confidence_score < 0.90 or Tier 1 fails)
 */
async function extractWithGemini(optimizedBuffer, mimetype = 'image/jpeg') {
  const apiKey = await getConfig('GEMINI_API_KEY');
  if (!apiKey || !apiKey.trim()) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const tier1Model = process.env.GEMINI_PRIMARY_MODEL || 'gemini-2.5-flash-lite';
  const tier2Model = process.env.GEMINI_FALLBACK_MODEL || 'gemini-2.5-flash';

  let parsed = null;
  let modelUsed = tier1Model;
  let tierUsed = 1;

  try {
    parsed = await callGeminiModel(apiKey, tier1Model, optimizedBuffer, mimetype);
    const conf = Number(parsed?.confidence_score ?? 0);
    if (conf < 0.9) {
      try {
        const tier2Parsed = await callGeminiModel(apiKey, tier2Model, optimizedBuffer, mimetype);
        if (Number(tier2Parsed?.confidence_score ?? 0) >= conf) {
          parsed = tier2Parsed;
          modelUsed = tier2Model;
          tierUsed = 2;
        }
      } catch (tier2Err) {
        console.warn(`Gemini Tier 2 (${tier2Model}) failover warning:`, tier2Err.message);
      }
    }
  } catch (tier1Err) {
    console.warn(`Gemini Tier 1 (${tier1Model}) failed, failing over to ${tier2Model}:`, tier1Err.message);
    parsed = await callGeminiModel(apiKey, tier2Model, optimizedBuffer, mimetype);
    modelUsed = tier2Model;
    tierUsed = 2;
  }

  const issueDate = normalizeToGregorianISO(parsed.issue_date);
  const dueDate = normalizeToGregorianISO(parsed.due_date) || issueDate;
  const amountVal =
    parsed.amount !== null && parsed.amount !== undefined && !Number.isNaN(Number(parsed.amount))
      ? Number(Number(parsed.amount).toFixed(2))
      : null;

  const confidenceDecimal = Number(parsed.confidence_score ?? 0.9);
  const confidencePercent = Number((confidenceDecimal <= 1 ? confidenceDecimal * 100 : confidenceDecimal).toFixed(2));

  return {
    engine: 'gemini-2.5-vision',
    model_used: modelUsed,
    tier_used: tierUsed,
    extracted: {
      bank_name: parsed.bank_name ? String(parsed.bank_name).trim() : null,
      bank_address: parsed.bank_address ? String(parsed.bank_address).trim() : null,
      payee_name: parsed.payee_name ? String(parsed.payee_name).trim() : null,
      amount: amountVal,
      amount_in_words: parsed.amount_in_words ? String(parsed.amount_in_words).trim() : null,
      currency: parsed.currency || 'INR',
      cheque_number: parsed.cheque_number ? String(parsed.cheque_number).replace(/\D/g, '') || String(parsed.cheque_number) : null,
      issue_date: issueDate,
      due_date: dueDate,
      account_number: parsed.account_number ? String(parsed.account_number).replace(/\s+/g, '') : null,
      ifsc_code: parsed.ifsc_code ? String(parsed.ifsc_code).toUpperCase().trim() : null,
      micr_code: parsed.micr_code ? String(parsed.micr_code).replace(/\D/g, '') : null,
      is_sample_cheque: Boolean(parsed.is_sample_cheque)
    },
    confidence: {
      overall: confidencePercent,
      confidence_score: Number((confidencePercent / 100).toFixed(4)),
      fields: {
        bank_name: parsed.bank_name ? confidencePercent : 0,
        bank_address: parsed.bank_address ? confidencePercent : 0,
        cheque_number: parsed.cheque_number ? confidencePercent : 0,
        payee_name: parsed.payee_name ? confidencePercent : 0,
        amount: amountVal !== null ? confidencePercent : 0,
        issue_date: issueDate ? confidencePercent : 0,
        due_date: dueDate ? confidencePercent : 0,
        account_number: parsed.account_number ? confidencePercent : 0,
        ifsc_code: parsed.ifsc_code ? confidencePercent : 0,
        micr_code: parsed.micr_code ? confidencePercent : 0
      }
    },
    raw_text: parsed.raw_text || '',
    ai_raw_json: parsed
  };
}

module.exports = { extractWithGemini };
