const {
  getFinancialReport,
  generateCsvReport,
  generatePdfReport
} = require('../services/reportService');

const reportController = {
  /**
   * GET /api/reports
   * Single unified Financial Report endpoint supporting:
   * - Filters: ?filter=day|week|month|year|custom|all (also ?range= / ?period=)
   * - Date filters: ?date=YYYY-MM-DD, ?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD, ?month=11&year=2026
   * - Format: ?format=json (default) | pdf | csv (also ?download=pdf|csv)
   */
  getReport: async (req, res) => {
    try {
      const rawFormat = req.query.format || req.query.download || 'json';
      const format = String(rawFormat).trim().toLowerCase();

      if (!['json', 'pdf', 'csv'].includes(format)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid format',
          message: 'Supported formats are: json, pdf, csv'
        });
      }

      const includeCheques =
        format !== 'json' ||
        (req.query.includeCheques !== 'false' && req.query.include_cheques !== 'false');

      const report = await getFinancialReport({
        user: req.user,
        query: req.query,
        includeCheques
      });

      const rangeSlug = String(report.period.filter || 'all').toLowerCase();
      const dateSlug = new Date().toISOString().slice(0, 10);

      if (format === 'csv') {
        const csv = generateCsvReport(report);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="chequemate-report-${rangeSlug}-${dateSlug}.csv"`);
        return res.send(csv);
      }

      if (format === 'pdf') {
        const pdfBuffer = generatePdfReport(report, req.user);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="chequemate-report-${rangeSlug}-${dateSlug}.pdf"`);
        return res.send(pdfBuffer);
      }

      const { period: _period, ...reportData } = report;

      return res.json({
        success: true,
        ...reportData
      });
    } catch (err) {
      console.error('Financial report error:', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to generate financial report',
        message: err.message
      });
    }
  }
};

module.exports = reportController;

