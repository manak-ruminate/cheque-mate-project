const db = require('../config/db');

const countryController = {
  // GET /api/countries
  getCountries: async (req, res) => {
    try {
      const [rows] = await db.query(
        'SELECT id, name, currency_symbol, iso_code, phone_code, flag_emoji FROM countries WHERE is_active = 1 ORDER BY name ASC'
      );
      // Return array directly to match frontend H.map(...)
      res.json(rows);
    } catch (err) {
      console.error('Countries error:', err);
      res.status(500).json({ error: 'Failed to fetch countries', details: err.message });
    }
  }
};

module.exports = countryController;
