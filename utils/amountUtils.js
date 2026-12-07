/**
 * Dual Numeric Standards Engine
 * Standard 1: Indian Standard (Lakhs/Crores -> 1,00,000.00)
 * Standard 2: International Standard (Thousands/Millions -> 100,000.00)
 */

function formatAmount(amount, numericStandardPref = 2, currencySymbol = '') {
  const num = Number(amount);
  if (Number.isNaN(num)) return currencySymbol ? `${currencySymbol} 0.00` : '0.00';

  const locale = Number(numericStandardPref) === 1 ? 'en-IN' : 'en-US';
  const formatted = num.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  return currencySymbol ? `${currencySymbol} ${formatted}` : formatted;
}

module.exports = { formatAmount };
