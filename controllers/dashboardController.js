const { getDashboardData } = require('../services/dashboardService');

const dashboardController = {
  /**
   * GET /api/dashboard
   * Single unified Dashboard API returning KPI summaries, Today's Insights,
   * Pending Insights (upcoming cheques for the month), and recent/searched cheques.
   */
  getDashboard: async (req, res) => {
    try {
      const data = await getDashboardData({
        user: req.user,
        query: req.query
      });

      return res.json({
        success: true,
        ...data
      });
    } catch (err) {
      console.error('Dashboard error:', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to load dashboard data',
        message: err.message
      });
    }
  }
};

module.exports = dashboardController;
