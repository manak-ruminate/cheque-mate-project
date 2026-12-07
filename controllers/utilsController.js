const { adToBs, bsToAd } = require('../utils/dateUtils');
const { formatAmount } = require('../utils/amountUtils');

const utilsController = {
  // POST /api/utils/date-convert (Flow 10: Bidirectional AD <-> BS Date Conversion)
  convertDate: (req, res) => {
    try {
      const { date, ad, bs, from } = req.body || {};

      // BS -> AD
      if (bs || (date && String(from).toLowerCase() === 'bs')) {
        const bsInput = String(bs || date).trim();
        const adResult = bsToAd(bsInput);
        return res.json({
          success: true,
          ad: adResult,
          bs: bsInput
        });
      }

      // AD -> BS (default per spec: accepts AD date string YYYY-MM-DD)
      const adInput = String(ad || date || '').trim();
      if (!adInput) {
        return res.status(400).json({
          success: false,
          error: 'Provide "date" (or "ad" / "bs") in YYYY-MM-DD format.'
        });
      }

      const bsResult = adToBs(adInput);
      return res.json({
        success: true,
        ad: adInput,
        bs: bsResult
      });
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: 'Date conversion failed',
        message: err.message
      });
    }
  },

  // POST /api/utils/format-amount (Flow 10: Dual Numeric Standard Formatting)
  formatCurrencyAmount: (req, res) => {
    try {
      const { amount, numeric_standard_pref = req.user?.numeric_standard_pref || 2, currency_symbol = '' } = req.body || {};
      if (amount === undefined || amount === null || Number.isNaN(Number(amount))) {
        return res.status(400).json({ success: false, error: 'A valid numeric amount is required.' });
      }
      return res.json({
        success: true,
        amount: Number(amount),
        standard: Number(numeric_standard_pref) === 1 ? 'Indian Standard' : 'International Standard',
        formatted: formatAmount(amount, numeric_standard_pref, currency_symbol)
      });
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
};

module.exports = utilsController;
