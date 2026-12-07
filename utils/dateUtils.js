const ND = require('nepali-date-converter');
const NepaliDate = ND.default || ND;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Convert Gregorian AD date (YYYY-MM-DD) to Nepali Bikram Sambat BS (YYYY-MM-DD)
 */
function adToBs(adDateStr) {
  if (!adDateStr) return null;
  const parts = String(adDateStr).trim().split(/[-/]/).map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    throw new Error('Invalid AD date format. Expected YYYY-MM-DD.');
  }
  const [year, month, day] = parts;
  // Use local noon to avoid UTC/timezone date shifting
  const jsDate = new Date(year, month - 1, day, 12, 0, 0);
  if (Number.isNaN(jsDate.getTime())) {
    throw new Error('Invalid AD date.');
  }
  const bsDate = new NepaliDate(jsDate);
  return bsDate.format('YYYY-MM-DD');
}

/**
 * Convert Nepali Bikram Sambat BS date (YYYY-MM-DD) to Gregorian AD (YYYY-MM-DD)
 */
function bsToAd(bsDateStr) {
  if (!bsDateStr) return null;
  const parts = String(bsDateStr).trim().split(/[-/]/).map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    throw new Error('Invalid BS date format. Expected YYYY-MM-DD.');
  }
  const [year, month, day] = parts;
  const bsDate = new NepaliDate(year, month - 1, day);
  const jsDate = bsDate.toJsDate();
  return `${jsDate.getFullYear()}-${pad2(jsDate.getMonth() + 1)}-${pad2(jsDate.getDate())}`;
}

/**
 * Normalize an incoming date (YYYY-MM-DD) to Gregorian AD ISO format.
 * Automatically detects Bikram Sambat years (2070..2150) and converts BS -> AD!
 */
function normalizeToGregorianISO(dateStr) {
  if (!dateStr) return null;
  if (dateStr instanceof Date && !Number.isNaN(dateStr.getTime())) {
    return dateStr.toISOString().slice(0, 10);
  }
  const str = String(dateStr).trim();
  const match = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!match) return null;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);

  // Detect Nepali Bikram Sambat year range (e.g. 2075-2150 BS)
  if (year >= 2070 && year <= 2150) {
    try {
      return bsToAd(`${year}-${pad2(month)}-${pad2(day)}`);
    } catch (_) {
      return null;
    }
  }

  if (year < 1970 || year > 2069 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  return `${year}-${pad2(month)}-${pad2(day)}`;
}

module.exports = {
  adToBs,
  bsToAd,
  normalizeToGregorianISO
};
