const { DateTime } = require('luxon');
const { jsPDF } = require('jspdf');
const autoTableModule = require('jspdf-autotable');
const db = require('../config/db');
const { decryptField } = require('../utils/cryptoUtils');
const { normalizeToGregorianISO } = require('../utils/dateUtils');

const autoTable = autoTableModule.default || autoTableModule;

const VALID_DATE_FIELDS = new Set(['created_at', 'due_date', 'issue_date']);
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Normalizes multi-value query params (arrays, comma-separated strings, or single scalars) into integer arrays.
 */
function parseIntList(raw) {
  if (raw === undefined || raw === null || raw === '') return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(',');
  const result = [];
  for (const item of items) {
    const num = parseInt(String(item).trim(), 10);
    if (!Number.isNaN(num)) {
      result.push(num);
    }
  }
  return [...new Set(result)];
}

/**
 * Formats a Luxon DateTime boundary for MySQL datetime/date comparisons.
 */
function toSqlBoundary(dt, isDateOnly) {
  return isDateOnly ? dt.toISODate() : dt.toUTC().toFormat('yyyy-MM-dd HH:mm:ss');
}

/**
 * Computes percentage change between current and previous values.
 */
function calcTrendPercent(current, previous) {
  const curr = Number(current) || 0;
  const prev = Number(previous) || 0;
  if (prev === 0) {
    return curr > 0 ? 100 : 0;
  }
  return Number((((curr - prev) / prev) * 100).toFixed(1));
}

/**
 * Resolves the user's preferred currency code & symbol from profiles + countries.
 */
async function getUserCurrency(userId) {
  try {
    const [[row]] = await db.query(
      `SELECT c.iso_code, c.currency_symbol
       FROM profiles p
       LEFT JOIN countries c ON (p.country_id = c.id OR LOWER(p.country) = LOWER(c.name))
       WHERE p.id = ?
       LIMIT 1`,
      [userId]
    );
    if (row && (row.iso_code || row.currency_symbol)) {
      return {
        code: row.iso_code || 'INR',
        symbol: row.currency_symbol || '₹'
      };
    }
  } catch (_) { }
  return { code: 'INR', symbol: '₹' };
}

/**
 * Parses filter/range & date filter parameters into SQL WHERE clauses for current & previous periods.
 * Supports: day, week, month, year, custom/date (single date, startDate/endDate, month/year).
 */
function parseReportPeriod(query = {}, timezone = 'UTC', nowOverride = null) {
  let zone = timezone || 'UTC';
  let now = nowOverride
    ? DateTime.fromJSDate(nowOverride, { zone })
    : DateTime.now().setZone(zone);
  if (!now.isValid) {
    zone = 'UTC';
    now = nowOverride ? DateTime.fromJSDate(nowOverride, { zone: 'UTC' }) : DateTime.now().setZone('UTC');
  }

  const rawDateField = String(query.dateField || query.date_field || 'created_at').trim().toLowerCase();
  const dateField = VALID_DATE_FIELDS.has(rawDateField) ? rawDateField : 'created_at';
  const isDateOnly = dateField === 'due_date' || dateField === 'issue_date';

  const months = parseIntList(query.months ?? query.month ?? query['month[]']).filter((m) => m >= 1 && m <= 12);
  const years = parseIntList(query.years ?? query.year ?? query['year[]']).filter((y) => y >= 1970 && y <= 2150);
  const singleDate = normalizeToGregorianISO(query.date);
  const rawStart = normalizeToGregorianISO(query.startDate || query.start_date || query.from) || singleDate;
  const rawEnd = normalizeToGregorianISO(query.endDate || query.end_date || query.to) || singleDate;

  const hasDateInputs = months.length > 0 || years.length > 0 || Boolean(rawStart) || Boolean(rawEnd);
  const rawFilter = String(query.filter || query.range || query.period || '').trim().toLowerCase();
  const filter = rawFilter === 'date' ? 'custom' : (rawFilter || (hasDateInputs ? 'custom' : 'all'));

  const makeWindowClause = (col, startDt, endDt, dateOnly) => ({
    clause: `${col} >= ? AND ${col} < ?`,
    params: [toSqlBoundary(startDt, dateOnly), toSqlBoundary(endDt, dateOnly)]
  });

  if (filter === 'day' || filter === 'today') {
    const baseDay = singleDate ? DateTime.fromISO(singleDate, { zone }).startOf('day') : now.startOf('day');
    const start = baseDay.isValid ? baseDay : now.startOf('day');
    const end = start.plus({ days: 1 });
    const prevStart = start.minus({ days: 1 });
    return {
      filter: 'day',
      range: 'Day',
      label: start.toFormat('dd LLL yyyy'),
      startDate: start.toISODate(),
      endDate: start.toISODate(),
      months: [start.month],
      years: [start.year],
      dateField,
      buildFilter: (col) => makeWindowClause(col, start, end, col !== 'created_at' && isDateOnly),
      buildPrevFilter: (col) => makeWindowClause(col, prevStart, start, col !== 'created_at' && isDateOnly)
    };
  }

  if (filter === 'week') {
    const anchorDay = singleDate ? DateTime.fromISO(singleDate, { zone }).startOf('day') : now.startOf('day');
    const end = (anchorDay.isValid ? anchorDay : now.startOf('day')).plus({ days: 1 });
    const start = end.minus({ days: 7 });
    const prevStart = start.minus({ days: 7 });
    return {
      filter: 'week',
      range: 'Week',
      label: `${start.toFormat('dd LLL')} - ${end.minus({ days: 1 }).toFormat('dd LLL yyyy')}`,
      startDate: start.toISODate(),
      endDate: end.minus({ days: 1 }).toISODate(),
      months: [...new Set([start.month, end.minus({ days: 1 }).month])],
      years: [...new Set([start.year, end.minus({ days: 1 }).year])],
      dateField,
      buildFilter: (col) => makeWindowClause(col, start, end, col !== 'created_at' && isDateOnly),
      buildPrevFilter: (col) => makeWindowClause(col, prevStart, start, col !== 'created_at' && isDateOnly)
    };
  }

  if (filter === 'month') {
    const targetYear = years[0] || now.year;
    const targetMonth = months[0] || now.month;
    const start = DateTime.fromObject({ year: targetYear, month: targetMonth, day: 1 }, { zone });
    const end = start.plus({ months: 1 });
    const prevStart = start.minus({ months: 1 });
    return {
      filter: 'month',
      range: 'Month',
      label: `${MONTH_NAMES[targetMonth - 1]} ${targetYear}`,
      startDate: start.toISODate(),
      endDate: end.minus({ days: 1 }).toISODate(),
      months: [targetMonth],
      years: [targetYear],
      dateField,
      buildFilter: (col) => makeWindowClause(col, start, end, col !== 'created_at' && isDateOnly),
      buildPrevFilter: (col) => makeWindowClause(col, prevStart, start, col !== 'created_at' && isDateOnly)
    };
  }

  if (filter === 'year') {
    const targetYear = years[0] || now.year;
    const start = DateTime.fromObject({ year: targetYear, month: 1, day: 1 }, { zone });
    const end = start.plus({ years: 1 });
    const prevStart = start.minus({ years: 1 });
    return {
      filter: 'year',
      range: 'Year',
      label: String(targetYear),
      startDate: start.toISODate(),
      endDate: end.minus({ days: 1 }).toISODate(),
      months: [],
      years: [targetYear],
      dateField,
      buildFilter: (col) => makeWindowClause(col, start, end, col !== 'created_at' && isDateOnly),
      buildPrevFilter: (col) => makeWindowClause(col, prevStart, start, col !== 'created_at' && isDateOnly)
    };
  }

  if (filter === 'custom') {
    if (rawStart || rawEnd) {
      const startIso = rawStart || rawEnd;
      const endIso = rawEnd || rawStart;
      let start = DateTime.fromISO(startIso, { zone }).startOf('day');
      let endInclusive = DateTime.fromISO(endIso, { zone }).startOf('day');
      if (endInclusive < start) {
        [start, endInclusive] = [endInclusive, start];
      }
      const end = endInclusive.plus({ days: 1 });
      const spanDays = Math.max(1, Math.round(end.diff(start, 'days').days));
      const prevStart = start.minus({ days: spanDays });
      return {
        filter: 'custom',
        range: 'Custom',
        label: startIso === endIso ? start.toFormat('dd LLL yyyy') : `${start.toFormat('dd LLL yyyy')} - ${endInclusive.toFormat('dd LLL yyyy')}`,
        startDate: start.toISODate(),
        endDate: endInclusive.toISODate(),
        months: [],
        years: [],
        dateField,
        buildFilter: (col) => makeWindowClause(col, start, end, col !== 'created_at' && isDateOnly),
        buildPrevFilter: (col) => makeWindowClause(col, prevStart, start, col !== 'created_at' && isDateOnly)
      };
    }

    const activeYears = years.length > 0 ? years : [now.year];
    const activeMonths = months;

    if (activeYears.length === 1 && activeMonths.length === 1) {
      const y = activeYears[0];
      const m = activeMonths[0];
      const start = DateTime.fromObject({ year: y, month: m, day: 1 }, { zone });
      const end = start.plus({ months: 1 });
      const prevStart = start.minus({ months: 1 });
      return {
        filter: 'custom',
        range: 'Custom',
        label: `${MONTH_NAMES[m - 1]} ${y}`,
        startDate: start.toISODate(),
        endDate: end.minus({ days: 1 }).toISODate(),
        months: [m],
        years: [y],
        dateField,
        buildFilter: (col) => makeWindowClause(col, start, end, col !== 'created_at' && isDateOnly),
        buildPrevFilter: (col) => makeWindowClause(col, prevStart, start, col !== 'created_at' && isDateOnly)
      };
    }

    if (activeMonths.length > 0) {
      const sortedMonths = [...activeMonths].sort((a, b) => a - b);
      const sortedYears = [...activeYears].sort((a, b) => a - b);
      const monthLabel = sortedMonths.map((m) => MONTH_NAMES[m - 1]).join(', ');
      const yearLabel = sortedYears.join(', ');
      const startBound = DateTime.fromObject({ year: sortedYears[0], month: sortedMonths[0], day: 1 }, { zone });
      const endBound = DateTime.fromObject({
        year: sortedYears[sortedYears.length - 1],
        month: sortedMonths[sortedMonths.length - 1],
        day: 1
      }, { zone }).endOf('month');

      const buildInClause = (col, yrList, moList) => ({
        clause: `YEAR(${col}) IN (${yrList.map(() => '?').join(', ')}) AND MONTH(${col}) IN (${moList.map(() => '?').join(', ')})`,
        params: [...yrList, ...moList]
      });

      const prevYears = sortedYears.map((y) => y - 1);
      return {
        filter: 'custom',
        range: 'Custom',
        label: `${monthLabel} ${yearLabel}`,
        startDate: startBound.toISODate(),
        endDate: endBound.toISODate(),
        months: sortedMonths,
        years: sortedYears,
        dateField,
        buildFilter: (col) => buildInClause(col, sortedYears, sortedMonths),
        buildPrevFilter: (col) => buildInClause(col, prevYears, sortedMonths)
      };
    }

    const sortedYears = [...activeYears].sort((a, b) => a - b);
    const prevYears = sortedYears.map((y) => y - 1);
    const startBound = DateTime.fromObject({ year: sortedYears[0], month: 1, day: 1 }, { zone });
    const endBound = DateTime.fromObject({ year: sortedYears[sortedYears.length - 1], month: 12, day: 31 }, { zone });
    return {
      filter: 'custom',
      range: 'Custom',
      label: sortedYears.join(', '),
      startDate: startBound.toISODate(),
      endDate: endBound.toISODate(),
      months: [],
      years: sortedYears,
      dateField,
      buildFilter: (col) => ({
        clause: `YEAR(${col}) IN (${sortedYears.map(() => '?').join(', ')})`,
        params: [...sortedYears]
      }),
      buildPrevFilter: (col) => ({
        clause: `YEAR(${col}) IN (${prevYears.map(() => '?').join(', ')})`,
        params: [...prevYears]
      })
    };
  }

  return {
    filter: 'all',
    range: 'All',
    label: 'All Time',
    startDate: null,
    endDate: null,
    months: [],
    years: [],
    dateField,
    buildFilter: () => ({ clause: '1=1', params: [] }),
    buildPrevFilter: null
  };
}

/**
 * Aggregates cheque metrics for a given WHERE clause.
 */
async function queryChequeAggregates(userFilter, userParams, dateFilter) {
  const where = `${userFilter} AND (${dateFilter.clause})`;
  const params = [...userParams, ...dateFilter.params];

  const [[row]] = await db.query(
    `SELECT
       COUNT(*) AS totalCheques,
       COALESCE(SUM(amount), 0) AS totalAmount,
       COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
       COALESCE(SUM(CASE WHEN status = 'deposited' THEN 1 ELSE 0 END), 0) AS deposited,
       COALESCE(SUM(CASE WHEN status = 'cleared' THEN 1 ELSE 0 END), 0) AS cleared,
       COALESCE(SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END), 0) AS bounced,
       COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
       COALESCE(SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END), 0) AS pendingAmount,
       COALESCE(SUM(CASE WHEN status = 'deposited' THEN amount ELSE 0 END), 0) AS depositedAmount,
       COALESCE(SUM(CASE WHEN status = 'cleared' THEN amount ELSE 0 END), 0) AS clearedAmount,
       COALESCE(SUM(CASE WHEN status = 'bounced' THEN amount ELSE 0 END), 0) AS bouncedAmount,
       COALESCE(SUM(CASE WHEN status = 'cancelled' THEN amount ELSE 0 END), 0) AS cancelledAmount
     FROM cheques
     WHERE ${where}`,
    params
  );

  return {
    totalCheques: Number(row.totalCheques) || 0,
    totalAmount: Number(Number(row.totalAmount || 0).toFixed(2)),
    pending: Number(row.pending) || 0,
    deposited: Number(row.deposited) || 0,
    cleared: Number(row.cleared) || 0,
    bounced: Number(row.bounced) || 0,
    cancelled: Number(row.cancelled) || 0,
    pendingAmount: Number(Number(row.pendingAmount || 0).toFixed(2)),
    depositedAmount: Number(Number(row.depositedAmount || 0).toFixed(2)),
    clearedAmount: Number(Number(row.clearedAmount || 0).toFixed(2)),
    bouncedAmount: Number(Number(row.bouncedAmount || 0).toFixed(2)),
    cancelledAmount: Number(Number(row.cancelledAmount || 0).toFixed(2))
  };
}

/**
 * Counts clients created within a given date filter.
 */
async function queryClientCount(userFilter, userParams, dateFilter) {
  const where = `${userFilter} AND (${dateFilter.clause})`;
  const params = [...userParams, ...dateFilter.params];
  const [[row]] = await db.query(
    `SELECT COUNT(*) AS total FROM clients WHERE ${where}`,
    params
  );
  return Number(row?.total) || 0;
}

/**
 * Computes the complete Financial Report data for a user and period.
 */
async function getFinancialReport({ user, query = {}, includeCheques = true }) {
  const userId = user.id;
  const isAdmin = user.role === 'admin';
  const userFilter = isAdmin ? '1=1' : 'user_id = ?';
  const userParams = isAdmin ? [] : [userId];
  const timezone = user.timezone || 'UTC';

  const period = parseReportPeriod(query, timezone);
  const currentFilter = period.buildFilter(period.dateField);
  const clientFilter = period.buildFilter('created_at');

  const todayPeriod = parseReportPeriod({ filter: 'day', dateField: 'created_at' }, timezone);
  const todayFilter = todayPeriod.buildFilter('created_at');
  const yesterdayFilter = todayPeriod.buildPrevFilter('created_at');

  const queries = [
    queryChequeAggregates(userFilter, userParams, currentFilter),
    queryClientCount(userFilter, userParams, clientFilter),
    queryChequeAggregates(userFilter, userParams, todayFilter),
    queryChequeAggregates(userFilter, userParams, yesterdayFilter),
    getUserCurrency(userId)
  ];

  if (period.buildPrevFilter) {
    queries.push(queryChequeAggregates(userFilter, userParams, period.buildPrevFilter(period.dateField)));
    queries.push(queryClientCount(userFilter, userParams, period.buildPrevFilter('created_at')));
  }

  const [currentAgg, newClients, todayAgg, yesterdayAgg, currency, prevAgg, prevClients] = await Promise.all(queries);

  const trends = {
    totalScanned: prevAgg ? calcTrendPercent(currentAgg.totalCheques, prevAgg.totalCheques) : 0,
    totalScannedValue: prevAgg ? calcTrendPercent(currentAgg.totalAmount, prevAgg.totalAmount) : 0,
    todayInsights: calcTrendPercent(todayAgg.totalAmount, yesterdayAgg.totalAmount),
    cleared: prevAgg ? calcTrendPercent(currentAgg.clearedAmount, prevAgg.clearedAmount) : 0,
    bounced: prevAgg ? calcTrendPercent(currentAgg.bouncedAmount, prevAgg.bouncedAmount) : 0,
    pending: prevAgg ? calcTrendPercent(currentAgg.pendingAmount, prevAgg.pendingAmount) : 0,
    deposited: prevAgg ? calcTrendPercent(currentAgg.depositedAmount, prevAgg.depositedAmount) : 0,
    newClients: prevClients !== undefined ? calcTrendPercent(newClients, prevClients) : 0
  };

  let cheques;
  if (includeCheques) {
    const where = `${userFilter} AND (${currentFilter.clause})`;
    const params = [...userParams, ...currentFilter.params];
    const [rows] = await db.query(
      `SELECT * FROM cheques WHERE ${where} ORDER BY ${period.dateField} DESC, created_at DESC`,
      params
    );
    cheques = rows.map(formatChequeRecord);
  }

  const todayInsights = {
    count: todayAgg.totalCheques,
    amount: todayAgg.totalAmount,
    trend: trends.todayInsights
  };

  return {
    period: {
      filter: period.filter,
      range: period.range,
      label: period.label,
      startDate: period.startDate,
      endDate: period.endDate,
      months: period.months,
      years: period.years,
      dateField: period.dateField
    },
    currency,
    summary: {
      totalScanned: currentAgg.totalCheques,
      totalScannedValue: currentAgg.totalAmount,
      todayInsights,
      cleared: { count: currentAgg.cleared, amount: currentAgg.clearedAmount, trend: trends.cleared },
      bounced: { count: currentAgg.bounced, amount: currentAgg.bouncedAmount, trend: trends.bounced },
      pending: { count: currentAgg.pending, amount: currentAgg.pendingAmount, trend: trends.pending },
      deposited: { count: currentAgg.deposited, amount: currentAgg.depositedAmount, trend: trends.deposited },
      cancelled: { count: currentAgg.cancelled, amount: currentAgg.cancelledAmount },
      newClients
    },
    distribution: {
      counts: {
        total: currentAgg.totalCheques,
        pending: currentAgg.pending,
        cleared: currentAgg.cleared,
        bounced: currentAgg.bounced,
        deposited: currentAgg.deposited,
        cancelled: currentAgg.cancelled
      },
      values: {
        total: currentAgg.totalAmount,
        pending: currentAgg.pendingAmount,
        cleared: currentAgg.clearedAmount,
        bounced: currentAgg.bouncedAmount,
        deposited: currentAgg.depositedAmount,
        cancelled: currentAgg.cancelledAmount
      }
    },
    todayInsights,
    newClients,
    trends,
    stats: {
      ...currentAgg,
      todayCount: todayAgg.totalCheques,
      todayAmount: todayAgg.totalAmount,
      newClients,
      trends
    },
    ...(cheques !== undefined ? { cheques } : {})
  };
}

function formatAmount(amount) {
  return Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

/**
 * Builds CSV report string from financial report data.
 */
function generateCsvReport(report) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const currencyCode = report.currency?.code || 'INR';
  const header = [
    'ID',
    'Cheque Number',
    'Payee Name',
    'Bank Name',
    'Amount',
    'Currency',
    'Status',
    'Issue Date',
    'Due Date',
    'Account Number',
    'IFSC Code',
    'MICR Code',
    'Created At'
  ].join(',');

  const rows = (report.cheques || []).map((c) =>
    [
      c.id,
      c.cheque_number || '',
      c.payee_name || '',
      c.bank_name || '',
      Number(c.amount || 0).toFixed(2),
      currencyCode,
      c.status || '',
      c.issue_date || '',
      c.due_date || '',
      c.account_number || '',
      c.ifsc_code || '',
      c.micr_code || '',
      c.created_at ? new Date(c.created_at).toISOString() : ''
    ]
      .map(esc)
      .join(',')
  );

  return [header, ...rows].join('\n');
}

/**
 * Builds PDF financial report Buffer using jsPDF + jspdf-autotable.
 */
function generatePdfReport(report, user = {}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const currencyCode = report.currency?.code || 'INR';
  const generatedAt = DateTime.now().setZone(user.timezone || 'UTC').toFormat('dd LLL yyyy, HH:mm');

  doc.setFillColor(79, 70, 229);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 78, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.text('ChequeMate Financial Report', 40, 34);
  doc.setFontSize(10);
  doc.text(`Period: ${report.period.range} (${report.period.label})`, 40, 54);
  doc.text(`Generated: ${generatedAt}`, 40, 68);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(12);
  doc.text('Executive Summary', 40, 106);

  const s = report.summary;
  autoTable(doc, {
    startY: 114,
    head: [['Metric', 'Count', `Value (${currencyCode})`]],
    body: [
      ['Total Scanned', String(s.totalScanned), `${currencyCode} ${formatAmount(s.totalScannedValue)}`],
      ["Today's Insights", String(s.todayInsights.count), `${currencyCode} ${formatAmount(s.todayInsights.amount)}`],
      ['Cleared Summary', String(s.cleared.count), `${currencyCode} ${formatAmount(s.cleared.amount)}`],
      ['Pending Summary', String(s.pending.count), `${currencyCode} ${formatAmount(s.pending.amount)}`],
      ['Bounced Summary', String(s.bounced.count), `${currencyCode} ${formatAmount(s.bounced.amount)}`],
      ['Deposited Summary', String(s.deposited.count), `${currencyCode} ${formatAmount(s.deposited.amount)}`],
      ['New Clients Added', String(s.newClients), '-']
    ],
    theme: 'grid',
    headStyles: { fillColor: [79, 70, 229] },
    styles: { fontSize: 9, cellPadding: 5 }
  });

  const afterSummaryY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : 280) + 22;
  doc.setFontSize(12);
  doc.text(`Cheque Ledger (${(report.cheques || []).length})`, 40, afterSummaryY);

  const ledgerRows = (report.cheques || []).map((c) => [
    c.cheque_number || '-',
    c.payee_name || '-',
    c.bank_name || '-',
    `${currencyCode} ${formatAmount(c.amount)}`,
    String(c.status || 'pending').toUpperCase(),
    c.due_date || '-',
    c.created_at ? String(new Date(c.created_at).toISOString()).slice(0, 10) : '-'
  ]);

  autoTable(doc, {
    startY: afterSummaryY + 8,
    head: [['Cheque #', 'Payee', 'Bank', 'Amount', 'Status', 'Due Date', 'Scanned']],
    body: ledgerRows.length > 0 ? ledgerRows : [['-', 'No cheques found for this period', '-', '-', '-', '-', '-']],
    theme: 'striped',
    headStyles: { fillColor: [51, 65, 85] },
    styles: { fontSize: 8, cellPadding: 4 }
  });

  return Buffer.from(doc.output('arraybuffer'));
}

function formatChequeRecord(row) {
  return {
    id: row.id,
    cheque_number: row.cheque_number || '',
    payee_name: decryptField(row.payee_name) || '',
    bank_name: row.bank_name || '',
    amount: Number(row.amount || 0),
    status: row.status || 'pending',
    issue_date: row.issue_date ? String(row.issue_date).slice(0, 10) : null,
    due_date: row.due_date ? String(row.due_date).slice(0, 10) : null,
    account_number: decryptField(row.account_number) || '',
    deposit_account_number: decryptField(row.deposit_account_number) || '',
    ifsc_code: decryptField(row.ifsc_code) || '',
    micr_code: decryptField(row.micr_code) || '',
    created_at: row.created_at,
    ...(row.client_id !== undefined ? { client_id: row.client_id } : {}),
    ...(row.client_name !== undefined ? { client_name: row.client_name } : {}),
    ...(row.client_company !== undefined ? { client_company: row.client_company } : {})
  };
}

module.exports = {
  parseReportPeriod,
  queryChequeAggregates,
  getUserCurrency,
  formatChequeRecord,
  getFinancialReport,
  generateCsvReport,
  generatePdfReport
};

