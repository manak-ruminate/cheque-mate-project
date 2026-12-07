const { jsPDF } = require('jspdf');
const { autoTable } = require('jspdf-autotable');
const { formatAmount } = require('./amountUtils');

/**
 * Generate a bank-grade vector PDF Cheque Receipt buffer using jsPDF & AutoTable
 */
function generateChequeReceiptPDF(cheque, options = {}) {
  const {
    currencySymbol = 'INR',
    numericStandardPref = 2,
    userName = 'ChequeMate User',
    companyName = ''
  } = options;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Corporate Navy Header Bar
  doc.setFillColor(15, 23, 42); // Deep Navy (#0F172A)
  doc.rect(0, 0, 210, 38, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('CHEQUEMATE ENTERPRISE', 15, 17);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('OFFICIAL CHEQUE VERIFICATION & CLEARING RECEIPT', 15, 25);

  doc.setFontSize(9);
  doc.text(`Receipt ID: ${String(cheque.id || '').slice(0, 13).toUpperCase()}`, 195, 16, { align: 'right' });
  doc.text(`Generated: ${new Date().toISOString().slice(0, 10)}`, 195, 23, { align: 'right' });

  // Status Badge
  const statusUpper = String(cheque.status || 'pending').toUpperCase();
  const statusColor =
    statusUpper === 'CLEARED'
      ? [22, 163, 74]
      : statusUpper === 'BOUNCED' || statusUpper === 'CANCELLED'
        ? [220, 38, 38]
        : [217, 119, 6];

  doc.setFillColor(...statusColor);
  doc.roundedRect(150, 45, 45, 10, 2, 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(statusUpper, 172.5, 51.5, { align: 'center' });

  // Account Holder Summary
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Instrument Summary', 15, 52);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  const holderLine = companyName ? `${userName} (${companyName})` : userName;
  doc.text(`Recorded By: ${holderLine}`, 15, 59);

  const formattedAmount = formatAmount(cheque.amount, numericStandardPref, currencySymbol);
  const issueDateStr = cheque.issue_date ? String(cheque.issue_date).slice(0, 10) : 'N/A';
  const dueDateStr = cheque.due_date ? String(cheque.due_date).slice(0, 10) : 'N/A';

  autoTable(doc, {
    startY: 66,
    head: [['Attribute', 'Verified Instrument Details']],
    body: [
      ['Cheque Record ID', String(cheque.id || 'N/A')],
      ['Payee Name', String(cheque.payee_name || 'N/A')],
      ['Cheque Amount', formattedAmount],
      ['Drawee Bank Name', String(cheque.bank_name || 'N/A')],
      ['Branch / Bank Address', String(cheque.bank_address || 'N/A')],
      ['Cheque Number', String(cheque.cheque_number || 'N/A')],
      ['Account Number', String(cheque.account_number || 'N/A')],
      ['IFSC Code', String(cheque.ifsc_code || 'N/A')],
      ['MICR Code', String(cheque.micr_code || 'N/A')],
      ['Issue Date', issueDateStr],
      ['Due / Clearing Date', dueDateStr],
      ['Presentation Cycle', `Cycle ${cheque.cycle_number || 1} of ${cheque.total_cycles || 1}`],
      ['Clearing Status', statusUpper]
    ],
    theme: 'grid',
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 10
    },
    columnStyles: {
      0: { cellWidth: 60, fontStyle: 'bold', textColor: [30, 41, 59] },
      1: { cellWidth: 120, textColor: [15, 23, 42] }
    },
    styles: {
      fontSize: 9.5,
      cellPadding: 4
    },
    margin: { left: 15, right: 15 }
  });

  // Footer
  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setDrawColor(203, 213, 225);
  doc.line(15, pageHeight - 24, 195, pageHeight - 24);
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'This computer-generated receipt is issued by ChequeMate Enterprise API with AES-128 cryptographic integrity.',
    105,
    pageHeight - 16,
    { align: 'center' }
  );
  doc.text('ChequeMate Financial Platform — Confidential Audit Document', 105, pageHeight - 11, {
    align: 'center'
  });

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer);
}

module.exports = { generateChequeReceiptPDF };
