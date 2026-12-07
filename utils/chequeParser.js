/**
 * Specialized Cheque OCR Text Parser
 * Extracts bank name, cheque number, payee, amount, date, IFSC, MICR,
 * account number, bank address, currency, and field-level confidence scores.
 */

const IFSC_BANK_MAP = {
  SBIN: 'State Bank of India',
  HDFC: 'HDFC Bank',
  ICIC: 'ICICI Bank',
  UTIB: 'Axis Bank',
  PUNB: 'Punjab National Bank',
  BARB: 'Bank of Baroda',
  CNRB: 'Canara Bank',
  UBIN: 'Union Bank of India',
  KKBK: 'Kotak Mahindra Bank',
  INDB: 'IndusInd Bank',
  YESB: 'Yes Bank',
  IDFB: 'IDFC First Bank',
  FDRL: 'Federal Bank',
  SCBL: 'Standard Chartered',
  IDIB: 'Indian Bank',
  BKID: 'Bank of India',
  CBIN: 'Central Bank of India',
  UCBA: 'UCO Bank',
  IOBA: 'Indian Overseas Bank',
  MAHB: 'Bank of Maharashtra',
  PSIB: 'Punjab & Sind Bank',
  BDBL: 'Bandhan Bank',
  RATN: 'RBL Bank',
  SIBL: 'South Indian Bank',
  KVBL: 'Karur Vysya Bank',
  CIUB: 'City Union Bank',
  KARB: 'Karnataka Bank',
  TMBL: 'Tamilnad Mercantile Bank',
  CITI: 'Citibank',
  HSBC: 'HSBC Bank',
  DBSS: 'DBS Bank',
  DEUT: 'Deutsche Bank',
  AUBL: 'AU Small Finance Bank',
  ESFB: 'Equitas Small Finance Bank',
  UJVN: 'Ujjivan Small Finance Bank'
};

const BANK_ALIASES = [
  { name: 'State Bank of India', patterns: [/state\s+bank\s+of\s+india/i, /\bsbi\b/i] },
  { name: 'HDFC Bank', patterns: [/hdfc\s*bank/i, /\bhdfc\b/i] },
  { name: 'ICICI Bank', patterns: [/icici\s*bank/i, /\bicici\b/i] },
  { name: 'Axis Bank', patterns: [/axis\s*bank/i] },
  { name: 'Punjab National Bank', patterns: [/punjab\s+national\s+bank/i, /\bpnb\b/i] },
  { name: 'Bank of Baroda', patterns: [/bank\s+of\s+baroda/i] },
  { name: 'Canara Bank', patterns: [/canara\s*bank/i] },
  { name: 'Union Bank of India', patterns: [/union\s+bank\s+of\s+india/i, /union\s+bank/i] },
  { name: 'Kotak Mahindra Bank', patterns: [/kotak\s+mahindra\s*bank/i, /\bkotak\b/i] },
  { name: 'IndusInd Bank', patterns: [/indusind\s*bank/i, /\bindusind\b/i] },
  { name: 'Yes Bank', patterns: [/yes\s*bank/i] },
  { name: 'IDFC First Bank', patterns: [/idfc\s+first\s*bank/i, /\bidfc\b/i] },
  { name: 'Federal Bank', patterns: [/federal\s*bank/i] },
  { name: 'Standard Chartered', patterns: [/standard\s+chartered/i] },
  { name: 'Indian Bank', patterns: [/indian\s+bank/i] },
  { name: 'Bank of India', patterns: [/bank\s+of\s+india/i] },
  { name: 'Central Bank of India', patterns: [/central\s+bank\s+of\s+india/i] },
  { name: 'UCO Bank', patterns: [/uco\s*bank/i] },
  { name: 'Indian Overseas Bank', patterns: [/indian\s+overseas\s+bank/i] },
  { name: 'Bank of Maharashtra', patterns: [/bank\s+of\s+maharashtra/i] },
  { name: 'Bandhan Bank', patterns: [/bandhan\s*bank/i] },
  { name: 'RBL Bank', patterns: [/rbl\s*bank/i] },
  { name: 'HSBC Bank', patterns: [/\bhsbc\b/i] },
  { name: 'Citibank', patterns: [/citi\s*bank/i] },
  // Nepal banks
  { name: 'Nabil Bank', patterns: [/nabil\s*bank/i] },
  { name: 'NIC Asia Bank', patterns: [/nic\s*asia\s*bank/i] },
  { name: 'Global IME Bank', patterns: [/global\s*ime\s*bank/i] },
  { name: 'Himalayan Bank', patterns: [/himalayan\s*bank/i] },
  { name: 'Everest Bank', patterns: [/everest\s*bank/i] },
  { name: 'Nepal Investment Mega Bank', patterns: [/nepal\s+investment/i] },
  { name: 'Sanima Bank', patterns: [/sanima\s*bank/i] },
  { name: 'Siddhartha Bank', patterns: [/siddhartha\s*bank/i] },
  { name: 'Prabhu Bank', patterns: [/prabhu\s*bank/i] },
  { name: 'Rastriya Banijya Bank', patterns: [/rastriya\s+banijya\s+bank/i] },
  // UAE / International banks
  { name: 'Emirates NBD', patterns: [/emirates\s*nbd/i] },
  { name: 'First Abu Dhabi Bank', patterns: [/first\s+abu\s+dhabi\s+bank/i] },
  { name: 'Abu Dhabi Commercial Bank', patterns: [/abu\s+dhabi\s+commercial\s+bank/i, /\badcb\b/i] },
  { name: 'JPMorgan Chase', patterns: [/jpmorgan\s+chase/i, /\bchase\s+bank\b/i] },
  { name: 'Bank of America', patterns: [/bank\s+of\s+america/i] },
  { name: 'Wells Fargo', patterns: [/wells\s+fargo/i] },
  { name: 'Barclays Bank', patterns: [/barclays/i] }
];

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

function cleanLine(str) {
  return (str || '').replace(/\s+/g, ' ').trim();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function isValidDate(year, month, day) {
  if (year < 2000 || year > 2099) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Extract 11-character Indian IFSC code with OCR typo healing (5th char must be '0')
 */
function extractIFSC(text) {
  // Explicit labeled IFSC first
  const labeled = text.match(/(?:IFS\s*C|IFSC|IFS\s*CODE|RTGS\s*\/?\s*NEFT\s*IFSC)\s*[:\-.\s]*([A-Z]{4}[0ODQ][A-Z0-9]{6})/i);
  if (labeled) {
    const raw = labeled[1].toUpperCase();
    return {
      value: raw.slice(0, 4) + '0' + raw.slice(5),
      confidence: 95
    };
  }

  // Standalone strict IFSC match
  const standalone = text.match(/\b([A-Z]{4}0[A-Z0-9]{6})\b/);
  if (standalone) {
    return {
      value: standalone[1].toUpperCase(),
      confidence: 88
    };
  }

  // Known bank prefix with OCR 'O' instead of '0'
  for (const prefix of Object.keys(IFSC_BANK_MAP)) {
    const re = new RegExp(`\\b(${prefix}[0ODQ][A-Z0-9]{6})\\b`, 'i');
    const m = text.match(re);
    if (m) {
      const raw = m[1].toUpperCase();
      return {
        value: raw.slice(0, 4) + '0' + raw.slice(5),
        confidence: 85
      };
    }
  }

  return { value: null, confidence: 0 };
}

/**
 * Extract Bank Name using IFSC prefix, known global_banks list, aliases, or header fallback
 */
function extractBankName(text, ifscCode, globalBanks = []) {
  // 1. Check explicit alias dictionary against full text
  for (const entry of BANK_ALIASES) {
    for (const pattern of entry.patterns) {
      if (pattern.test(text)) {
        return { value: entry.name, confidence: 95 };
      }
    }
  }

  // 2. Check dynamic global_banks list from DB
  const lowerText = text.toLowerCase();
  for (const bank of globalBanks) {
    if (bank.name && lowerText.includes(bank.name.toLowerCase())) {
      return { value: bank.name, confidence: 94 };
    }
  }

  // 3. Infer from IFSC 4-letter bank prefix
  if (ifscCode && ifscCode.length >= 4) {
    const prefix = ifscCode.slice(0, 4).toUpperCase();
    if (IFSC_BANK_MAP[prefix]) {
      return { value: IFSC_BANK_MAP[prefix], confidence: 92 };
    }
  }

  // 4. Fallback: Look at top lines containing the word "Bank"
  const lines = text.split(/\r?\n/).map(cleanLine).filter(Boolean);
  for (const line of lines.slice(0, 6)) {
    if (/\bbank\b/i.test(line) && line.length >= 5 && line.length <= 80) {
      // Remove noise like IFSC or date labels on same line
      const cleaned = line
        .replace(/(?:IFSC|IFS\s*Code|DATE|VALID).*$/i, '')
        .replace(/[^a-zA-Z0-9&.,'()\- ]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length >= 4) {
        return { value: cleaned, confidence: 72 };
      }
    }
  }

  return { value: null, confidence: 0 };
}

/**
 * Extract Bank Address / Branch name
 */
function extractBankAddress(text, bankName) {
  const lines = text.split(/\r?\n/).map(cleanLine).filter(Boolean);

  // Explicit "Branch:" label
  const branchMatch = text.match(/(?:Branch|Br\.?)\s*[:\-]\s*([^\n]{3,100})/i);
  if (branchMatch) {
    return {
      value: cleanLine(branchMatch[1].replace(/(?:IFSC|DATE).*$/i, '')),
      confidence: 85
    };
  }

  // Look in top 6 lines for address keywords or 6-digit PIN code
  for (const line of lines.slice(0, 7)) {
    if (bankName && line.toLowerCase() === bankName.toLowerCase()) continue;
    if (/(?:branch|road|rd\.|street|marg|nagar|sector|phase|plaza|tower|chowk|colony|avenue|\b\d{6}\b)/i.test(line)) {
      if (!/^(?:pay|rupees|a\/c|account|cheque|date)/i.test(line)) {
        const cleaned = line.replace(/(?:IFSC\s*[:\-]?\s*[A-Z0-9]{11}|DATE.*$)/i, '').trim();
        if (cleaned.length >= 6) {
          return { value: cleaned.slice(0, 180), confidence: 75 };
        }
      }
    }
  }

  return { value: null, confidence: 0 };
}

/**
 * Extract Cheque Number (6 digits) & MICR Code (9 digits) from MICR band and labels
 */
function extractChequeAndMicr(fullText, micrBandText = '') {
  let chequeNumber = null;
  let chequeConf = 0;
  let micrCode = null;
  let micrConf = 0;

  const combinedMicr = `${micrBandText}\n${fullText}`;

  // 1. Standard Indian/CTS MICR band pattern:
  //    [symbol]6-digit-cheque[symbol] [9-digit-MICR][symbol] [6-digit-account-short][symbol] [2-digit-txn-code]
  //    OCR often reads MICR E-13B symbols as ", ', :, ;, |, I, !, ⑈, ⑆, u, n
  const micrLineRegex = /["'⑈⑆|:;!*\s]*(\d{6})["'⑈⑆|:;!*\s]+(\d{9})(?:["'⑈⑆|:;!*\s]+(\d{6}))?(?:["'⑈⑆|:;!*\s]+(\d{2}))?/;
  const micrMatch = combinedMicr.match(micrLineRegex);
  if (micrMatch) {
    chequeNumber = micrMatch[1];
    chequeConf = 94;
    micrCode = micrMatch[2];
    micrConf = 94;
  }

  // 2. Explicit labeled Cheque Number (overrides or fills if missing)
  const labeledCheque = fullText.match(/(?:Cheque|Chq|Check)\s*(?:No\.?|Number|#)\s*[:\-.\s]*([0-9]{5,10})/i);
  if (labeledCheque) {
    chequeNumber = labeledCheque[1];
    chequeConf = 96;
  }

  // 3. Explicit labeled MICR Code
  const labeledMicr = fullText.match(/(?:MICR\s*(?:Code|No\.?)?)\s*[:\-.\s]*([0-9]{9})\b/i);
  if (labeledMicr) {
    micrCode = labeledMicr[1];
    micrConf = 95;
  }

  // 4. Fallback MICR band scan on bottom lines
  if (!chequeNumber || !micrCode) {
    const bottomLines = (micrBandText || fullText).split(/\r?\n/).slice(-5).join(' ');
    if (!micrCode) {
      const m9 = bottomLines.match(/\b(\d{9})\b/);
      if (m9) {
        micrCode = m9[1];
        micrConf = 78;
      }
    }
    if (!chequeNumber) {
      // Find 6-digit number in bottom MICR region (avoiding PIN codes if possible)
      const m6 = bottomLines.match(/(?:^|[\s"'|:;⑈⑆])(\d{6})(?:[\s"'|:;⑈⑆]|$)/);
      if (m6) {
        chequeNumber = m6[1];
        chequeConf = 78;
      }
    }
  }

  return {
    cheque_number: { value: chequeNumber, confidence: chequeConf },
    micr_code: { value: micrCode, confidence: micrConf }
  };
}

/**
 * Extract Bank Account Number (9 to 18 digits)
 */
function extractAccountNumber(text, micrCode, chequeNumber) {
  // Explicit account label
  const labeledPatterns = [
    /(?:A\s*\/\s*C|A\/c|Ac|Account|Acct)\s*(?:No\.?|Number|#)?\s*[:\-.\s]*([0-9][0-9\s\-]{7,20}[0-9])/i,
    /(?:SAN|S\.A\.N\.?)\s*[:\-.\s]*([0-9]{8,18})/i
  ];

  for (const regex of labeledPatterns) {
    const m = text.match(regex);
    if (m) {
      const digits = m[1].replace(/[\s\-]/g, '');
      if (digits.length >= 9 && digits.length <= 18 && digits !== micrCode && digits !== chequeNumber) {
        return { value: digits, confidence: 92 };
      }
    }
  }

  // Fallback: standalone 10-16 digit number (excluding MICR and dates)
  const candidates = text.match(/\b\d{10,16}\b/g) || [];
  for (const digits of candidates) {
    if (digits !== micrCode && digits !== chequeNumber) {
      return { value: digits, confidence: 72 };
    }
  }

  return { value: null, confidence: 0 };
}

/**
 * Extract Date and normalize to YYYY-MM-DD
 */
function extractDate(text) {
  // 1. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmy = text.match(/(?:DATE\s*[:\-]?\s*)?\b(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{4})\b/i);
  if (dmy) {
    const d = parseInt(dmy[1], 10);
    const m = parseInt(dmy[2], 10);
    const y = parseInt(dmy[3], 10);
    if (isValidDate(y, m, d)) {
      return { value: `${y}-${pad2(m)}-${pad2(d)}`, confidence: 92 };
    }
    // Handle MM/DD/YYYY (US cheques)
    if (isValidDate(y, d, m)) {
      return { value: `${y}-${pad2(d)}-${pad2(m)}`, confidence: 85 };
    }
  }

  // 2. YYYY-MM-DD or YYYY/MM/DD
  const ymd = text.match(/\b(20\d{2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\b/);
  if (ymd) {
    const y = parseInt(ymd[1], 10);
    const m = parseInt(ymd[2], 10);
    const d = parseInt(ymd[3], 10);
    if (isValidDate(y, m, d)) {
      return { value: `${y}-${pad2(m)}-${pad2(d)}`, confidence: 90 };
    }
  }

  // 3. Spaced Indian cheque date boxes: "D D M M Y Y Y Y" (e.g., "1 8 1 1 2 0 2 6" or "18 11 2026")
  const boxed = text.match(/(?:DATE\s*[:\-]?\s*)?(\d)\s*(\d)\s+(\d)\s*(\d)\s+(2)\s*(0)\s*(\d)\s*(\d)/i);
  if (boxed) {
    const d = parseInt(boxed[1] + boxed[2], 10);
    const m = parseInt(boxed[3] + boxed[4], 10);
    const y = parseInt(boxed[5] + boxed[6] + boxed[7] + boxed[8], 10);
    if (isValidDate(y, m, d)) {
      return { value: `${y}-${pad2(m)}-${pad2(d)}`, confidence: 84 };
    }
  }

  // 4. Text month: "18 Nov 2026" or "Nov 18, 2026"
  const textDate1 = text.match(/\b(\d{1,2})\s+([A-Za-z]{3,9})[,\s]+(20\d{2})\b/);
  if (textDate1) {
    const m = MONTHS[textDate1[2].toLowerCase()];
    const d = parseInt(textDate1[1], 10);
    const y = parseInt(textDate1[3], 10);
    if (m && isValidDate(y, m, d)) {
      return { value: `${y}-${pad2(m)}-${pad2(d)}`, confidence: 88 };
    }
  }

  const textDate2 = text.match(/\b([A-Za-z]{3,9})\s+(\d{1,2})[,\s]+(20\d{2})\b/);
  if (textDate2) {
    const m = MONTHS[textDate2[1].toLowerCase()];
    const d = parseInt(textDate2[2], 10);
    const y = parseInt(textDate2[3], 10);
    if (m && isValidDate(y, m, d)) {
      return { value: `${y}-${pad2(m)}-${pad2(d)}`, confidence: 88 };
    }
  }

  return { value: null, confidence: 0 };
}

/**
 * Convert English amount-in-words (Indian & International) to number
 */
function wordsToNumber(wordsStr) {
  if (!wordsStr) return null;

  const small = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
    sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90
  };
  const scales = {
    hundred: 100,
    thousand: 1000,
    lakh: 100000,
    lakhs: 100000,
    lac: 100000,
    lacs: 100000,
    million: 1000000,
    crore: 10000000,
    crores: 10000000,
    billion: 1000000000
  };

  const tokens = wordsStr
    .toLowerCase()
    .replace(/[^a-z\s-]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let total = 0;
  let current = 0;
  let matchedAny = false;

  for (const token of tokens) {
    if (token === 'and' || token === 'rupees' || token === 'only' || token === 'dollars' || token === 'dirhams') {
      continue;
    }
    if (token === 'paise' || token === 'paisa' || token === 'cents') {
      break;
    }
    if (small[token] !== undefined) {
      current += small[token];
      matchedAny = true;
    } else if (token === 'hundred') {
      current = (current || 1) * 100;
      matchedAny = true;
    } else if (scales[token]) {
      total += (current || 1) * scales[token];
      current = 0;
      matchedAny = true;
    }
  }

  const result = total + current;
  return matchedAny && result > 0 ? result : null;
}

/**
 * Extract Currency, Numeric Amount, and Amount in Words
 */
function extractAmountAndCurrency(text) {
  let currency = 'INR';
  if (/\b(?:USD|\$)\b|US\s*Dollars?/i.test(text)) currency = 'USD';
  else if (/\b(?:NPR|NRs)\b|Nepal/i.test(text)) currency = 'NPR';
  else if (/\b(?:AED|DHS)\b|Dirhams?/i.test(text)) currency = 'AED';
  else if (/\b(?:GBP|£)\b|Pounds?/i.test(text)) currency = 'GBP';
  else if (/\b(?:EUR|€)\b|Euros?/i.test(text)) currency = 'EUR';
  else if (/\b(?:INR|Rs\.?|Rupees?)\b|₹/i.test(text)) currency = 'INR';

  // Extract amount in words
  let amountInWords = null;
  const wordsMatch = text.match(/(?:Rupees|Sum\s+of|Amount\s+in\s+words|Dollars|Dirhams)\s*[:\-]?\s*([A-Za-z][A-Za-z\s,\-]{3,160}?)(?:\bOnly\b|\n|$)/i);
  if (wordsMatch) {
    amountInWords = cleanLine(wordsMatch[1]).replace(/\s+only$/i, '') + ' Only';
  }

  // Extract numeric amount
  let numericAmount = null;
  let amountConf = 0;

  const amountPatterns = [
    // Currency symbol + number (e.g., ₹ 1,25,000.00/- or Rs. 50,000/- or $1,250.50)
    /(?:₹|Rs\.?|INR|NPR|NRs\.?|USD|\$|AED|£|€)\s*\*?\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]{2,12}(?:\.[0-9]{1,2})?)\s*(?:\/[-–=]?|\*+)?/i,
    // Number explicitly followed by /- or /– (classic Indian/Nepali cheque box)
    /\*?\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]{2,10}(?:\.[0-9]{1,2})?)\s*\/[-–=]/,
    // Labeled Amount: 25000.00
    /(?:Amount|Amt\.?)\s*[:\-]?\s*(?:₹|Rs\.?|INR|NPR|\$)?\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]{2,10}(?:\.[0-9]{1,2})?)/i,
    // Formatted decimal number with comma (e.g. 25,000.00 or 1,50,000)
    /\b([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{2})?)\b/
  ];

  for (let i = 0; i < amountPatterns.length; i++) {
    const m = text.match(amountPatterns[i]);
    if (m) {
      const parsed = parseFloat(m[1].replace(/,/g, ''));
      if (!Number.isNaN(parsed) && parsed > 0 && parsed < 1e12) {
        numericAmount = Number(parsed.toFixed(2));
        amountConf = i === 0 || i === 1 ? 92 : i === 2 ? 88 : 76;
        break;
      }
    }
  }

  // Cross-check or fallback with amount in words
  const wordsValue = wordsToNumber(amountInWords);
  if (numericAmount === null && wordsValue !== null) {
    numericAmount = Number(wordsValue.toFixed(2));
    amountConf = 82;
  } else if (numericAmount !== null && wordsValue !== null) {
    if (Math.abs(numericAmount - wordsValue) < 1) {
      amountConf = Math.min(99, amountConf + 6);
    }
  }

  return {
    amount: { value: numericAmount, confidence: amountConf },
    amount_in_words: { value: amountInWords, confidence: amountInWords ? 84 : 0 },
    currency
  };
}

/**
 * Extract Payee Name (after "Pay" / "Pay to" and before "or Bearer" / "or Order")
 */
function extractPayeeName(text) {
  const lines = text.split(/\r?\n/).map(cleanLine).filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^(?:Pay(?:ee)?(?:\s+to(?:\s+the\s+order\s+of)?)?)\s*[:\-]?\s*(.+)$/i);
    if (m) {
      let candidate = m[1]
        .replace(/\b(?:or\s+bearer|or\s+order|\/bearer|\/order)\b.*$/i, '')
        .replace(/[*_=\-]{2,}/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      // If text after "Pay" is empty on this line, peek at next line
      if (!candidate && lines[i + 1]) {
        const nextLine = lines[i + 1];
        if (!/^(?:rupees|a\/c|account|date|amount|ifsc)/i.test(nextLine)) {
          candidate = nextLine
            .replace(/\b(?:or\s+bearer|or\s+order)\b.*$/i, '')
            .replace(/[*_=\-]{2,}/g, ' ')
            .trim();
        }
      }

      if (candidate && candidate.length >= 2 && !/^(?:able\s+at|ee\s*only|ment)/i.test(candidate)) {
        return { value: candidate.slice(0, 150), confidence: 86 };
      }
    }
  }

  // Inline regex fallback
  const inline = text.match(/\bPay(?:\s+to(?:\s+the\s+order\s+of)?)?\s+([A-Za-z][A-Za-z0-9.&,'()\-\s]{2,80}?)(?:\s+or\s+(?:Bearer|Order)|\n|$)/i);
  if (inline) {
    const cleaned = cleanLine(inline[1]);
    if (cleaned.length >= 2 && !/^able\s+at/i.test(cleaned)) {
      return { value: cleaned, confidence: 80 };
    }
  }

  return { value: null, confidence: 0 };
}

/**
 * Master Cheque Text Parser
 */
function parseChequeText(rawText, options = {}) {
  const { micrText = '', globalBanks = [], ocrConfidence = 0 } = options;
  const text = (rawText || '').trim();

  const ifsc = extractIFSC(text);
  const bankName = extractBankName(text, ifsc.value, globalBanks);
  const bankAddress = extractBankAddress(text, bankName.value);
  const { cheque_number: chequeNum, micr_code: micr } = extractChequeAndMicr(text, micrText);
  const accountNumber = extractAccountNumber(text, micr.value, chequeNum.value);
  const dateInfo = extractDate(text);
  const { amount, amount_in_words: amountInWords, currency } = extractAmountAndCurrency(text);
  const payee = extractPayeeName(text);

  const fieldConfidence = {
    bank_name: bankName.confidence,
    bank_address: bankAddress.confidence,
    cheque_number: chequeNum.confidence,
    payee_name: payee.confidence,
    amount: amount.confidence,
    issue_date: dateInfo.confidence,
    account_number: accountNumber.confidence,
    ifsc_code: ifsc.confidence,
    micr_code: micr.confidence
  };

  // Weighted overall confidence across core cheque fields
  const coreScores = [
    bankName.confidence,
    chequeNum.confidence,
    payee.confidence,
    amount.confidence,
    dateInfo.confidence
  ].filter((v) => v > 0);

  const fieldAvg = coreScores.length
    ? coreScores.reduce((sum, v) => sum + v, 0) / coreScores.length
    : 0;

  const overallConfidence = Number(
    (ocrConfidence > 0 ? fieldAvg * 0.65 + ocrConfidence * 0.35 : fieldAvg).toFixed(2)
  );

  return {
    extracted: {
      bank_name: bankName.value,
      bank_address: bankAddress.value,
      cheque_number: chequeNum.value,
      payee_name: payee.value,
      amount: amount.value,
      amount_in_words: amountInWords.value,
      currency,
      issue_date: dateInfo.value,
      due_date: dateInfo.value,
      account_number: accountNumber.value,
      ifsc_code: ifsc.value,
      micr_code: micr.value
    },
    confidence: {
      overall: overallConfidence,
      ocr_raw: Number((ocrConfidence || 0).toFixed(2)),
      fields: fieldConfidence
    }
  };
}

module.exports = {
  parseChequeText,
  wordsToNumber,
  IFSC_BANK_MAP
};
