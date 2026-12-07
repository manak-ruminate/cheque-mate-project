const { DateTime } = require('luxon');
const db = require('../config/db');
const {
  parseReportPeriod,
  queryChequeAggregates,
  getUserCurrency,
  formatChequeRecord
} = require('./reportService');

/**
 * Matches a decrypted cheque record against a free-text search query.
 */
function matchesSearch(cheque, term) {
  if (!term) return true;
  const q = term.toLowerCase();
  return [
    cheque.cheque_number,
    cheque.bank_name,
    cheque.payee_name,
    cheque.client_name,
    cheque.client_company,
    cheque.account_number,
    cheque.status
  ].some((val) => val && String(val).toLowerCase().includes(q));
}

/**
 * Computes the single unified Dashboard payload:
 * - KPI cards (Total Scanned Value, Total Scanned, Today's Insights, Cleared/Bounced/Pending summaries)
 * - Pending Insights (upcoming cheques for the current month + overdue count/amount)
 * - Recent cheques & search results (cheques, banks, payees)
 */
async function getDashboardData({ user, query = {} }) {
  const userId = user.id;
  const isAdmin = user.role === 'admin';
  const userFilter = isAdmin ? '1=1' : 'user_id = ?';
  const userTableFilter = isAdmin ? '1=1' : 'c.user_id = ?';
  const userParams = isAdmin ? [] : [userId];
  const timezone = user.timezone || 'UTC';
  const search = String(query.search || query.q || '').trim();
  const limit = Math.min(50, Math.max(1, parseInt(query.limit, 10) || 10));

  let zone = timezone;
  let now = DateTime.now().setZone(zone);
  if (!now.isValid) {
    zone = 'UTC';
    now = DateTime.now().setZone('UTC');
  }

  const period = parseReportPeriod(query, zone);
  const currentFilter = period.buildFilter(period.dateField);

  const todayPeriod = parseReportPeriod({ filter: 'day', dateField: 'created_at' }, zone);
  const todayFilter = todayPeriod.buildFilter('created_at');

  const todayIso = now.toISODate();
  const monthEndIso = now.endOf('month').toISODate();

  const [
    overallAgg,
    todayAgg,
    currency,
    [[upcomingAgg]],
    [[overdueAgg]],
    [upcomingRows],
    [candidateRows]
  ] = await Promise.all([
    queryChequeAggregates(userFilter, userParams, currentFilter),
    queryChequeAggregates(userFilter, userParams, todayFilter),
    getUserCurrency(userId),
    db.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS amount
       FROM cheques
       WHERE ${userFilter} AND status = 'pending' AND due_date >= ? AND due_date <= ?`,
      [...userParams, todayIso, monthEndIso]
    ),
    db.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS amount
       FROM cheques
       WHERE ${userFilter} AND status = 'pending' AND due_date IS NOT NULL AND due_date < ?`,
      [...userParams, todayIso]
    ),
    db.query(
      `SELECT c.*, cl.name AS client_name, cl.company AS client_company
       FROM cheques c
       LEFT JOIN clients cl ON c.client_id = cl.id
       WHERE ${userTableFilter} AND c.status = 'pending' AND c.due_date >= ? AND c.due_date <= ?
       ORDER BY c.due_date ASC, c.created_at DESC
       LIMIT ?`,
      [...userParams, todayIso, monthEndIso, limit]
    ),
    db.query(
      `SELECT c.*, cl.name AS client_name, cl.company AS client_company
       FROM cheques c
       LEFT JOIN clients cl ON c.client_id = cl.id
       WHERE ${userTableFilter} AND (${currentFilter.clause.replace(/\b(created_at|due_date|issue_date)\b/g, 'c.$1')})
       ORDER BY c.created_at DESC
       LIMIT ?`,
      [...userParams, ...currentFilter.params, search ? 200 : limit]
    )
  ]);

  const decryptedCandidates = candidateRows.map(formatChequeRecord);
  const filteredCheques = search
    ? decryptedCandidates.filter((c) => matchesSearch(c, search)).slice(0, limit)
    : decryptedCandidates.slice(0, limit);

  const upcomingCheques = upcomingRows.map(formatChequeRecord);

  const todayInsights = {
    count: todayAgg.totalCheques,
    amount: todayAgg.totalAmount
  };

  return {
    currency,
    summary: {
      totalScannedValue: overallAgg.totalAmount,
      totalScanned: overallAgg.totalCheques,
      todayInsights,
      clearedSummary: { count: overallAgg.cleared, amount: overallAgg.clearedAmount },
      bouncedSummary: { count: overallAgg.bounced, amount: overallAgg.bouncedAmount },
      pendingSummary: { count: overallAgg.pending, amount: overallAgg.pendingAmount },
      depositedSummary: { count: overallAgg.deposited, amount: overallAgg.depositedAmount },
      cancelledSummary: { count: overallAgg.cancelled, amount: overallAgg.cancelledAmount }
    },
    pendingInsights: {
      month: now.toFormat('LLL yyyy'),
      upcomingCount: Number(upcomingAgg?.count) || 0,
      upcomingAmount: Number(Number(upcomingAgg?.amount || 0).toFixed(2)),
      overdueCount: Number(overdueAgg?.count) || 0,
      overdueAmount: Number(Number(overdueAgg?.amount || 0).toFixed(2)),
      upcomingCheques
    },
    recentCheques: filteredCheques,
    ...(search ? { searchQuery: search, searchResults: filteredCheques } : {}),
    stats: {
      ...overallAgg,
      todayCount: todayAgg.totalCheques,
      todayAmount: todayAgg.totalAmount
    }
  };
}

module.exports = {
  getDashboardData
};
