const nodemailer = require('nodemailer');
const { getConfig } = require('./configService');
const { formatAmount } = require('../utils/amountUtils');

let cachedTransporter = null;

async function getTransporter() {
  if (cachedTransporter) return cachedTransporter;

  const host = (await getConfig('SMTP_HOST')) || process.env.SMTP_HOST;
  const port = Number((await getConfig('SMTP_PORT')) || process.env.SMTP_PORT || 587);
  const user = (await getConfig('SMTP_USER')) || process.env.SMTP_USER;
  const pass = (await getConfig('SMTP_PASS')) || process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    return null; // Dev mode fallback (logs email cleanly without crashing)
  }

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass }
  });
  return cachedTransporter;
}

async function sendMail({ to, subject, html, text }) {
  if (!to) return { sent: false, reason: 'No recipient email' };

  const from = process.env.SMTP_FROM || 'ChequeMate Enterprise <noreply@chequemate.com>';
  const transporter = await getTransporter();

  if (!transporter) {
    console.log(`📧 [DEV EMAIL] To: ${to} | Subject: ${subject}\n   ${text || '(HTML email)'}`);
    return { sent: true, simulated: true, messageId: `dev_${Date.now()}` };
  }

  const info = await transporter.sendMail({ from, to, subject, html, text });
  return { sent: true, simulated: false, messageId: info.messageId };
}

/**
 * Flow 1 Step 1.1: Send 6-digit OTP verification email
 */
async function sendOtpEmail(email, code) {
  return sendMail({
    to: email,
    subject: 'Your ChequeMate Verification Code (OTP)',
    text: `Your ChequeMate 6-digit verification code is ${code}. It expires in 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 520px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #0f172a; margin-top: 0;">ChequeMate Enterprise Verification</h2>
        <p style="color: #334155;">Use the following One-Time Password to verify your email address:</p>
        <div style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #1d4ed8; padding: 16px; background: #f1f5f9; text-align: center; border-radius: 8px; margin: 20px 0;">
          ${code}
        </div>
        <p style="color: #64748b; font-size: 13px;">This code is valid for 10 minutes. If you did not request this, please ignore this email.</p>
      </div>
    `
  });
}

/**
 * Flow 2 Step 2.6 & Flow 5: Automated Client Cheque Notification Email
 */
async function sendClientChequeNotification(client, cheque, options = {}) {
  if (!client || !client.email) return { sent: false, reason: 'Client email not set' };
  const formattedAmt = formatAmount(cheque.amount, options.numericStandardPref || 2, options.currencySymbol || 'INR');
  return sendMail({
    to: client.email,
    subject: `Cheque Recorded: ${formattedAmt} (${cheque.bank_name || 'Bank Cheque'})`,
    text: `Hello ${client.name}, a cheque (#${cheque.cheque_number || 'N/A'}) for ${formattedAmt} due on ${cheque.due_date || 'N/A'} has been recorded in ChequeMate.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #0f172a; margin-top: 0;">Cheque Transaction Notification</h2>
        <p style="color: #334155;">Hello <strong>${client.name}</strong>,</p>
        <p style="color: #334155;">A cheque associated with your account has been recorded in ChequeMate:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
          <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Payee</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">${cheque.payee_name || 'N/A'}</td></tr>
          <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Amount</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">${formattedAmt}</td></tr>
          <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Bank</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${cheque.bank_name || 'N/A'}</td></tr>
          <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Cheque No.</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${cheque.cheque_number || 'N/A'}</td></tr>
          <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; color: #64748b;">Due Date</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${cheque.due_date || 'N/A'}</td></tr>
        </table>
        <p style="color: #64748b; font-size: 12px;">Sent automatically by ChequeMate Enterprise.</p>
      </div>
    `
  });
}

/**
 * Flow 9: Consolidated HTML Batch Summary Email
 */
async function sendUserBatchSummary(userEmail, batchId, cheques = [], options = {}) {
  if (!userEmail) return { sent: false, reason: 'User email not set' };
  const currency = options.currencySymbol || 'INR';
  const std = options.numericStandardPref || 2;
  const totalAmt = cheques.reduce((acc, c) => acc + Number(c.amount || 0), 0);

  const rowsHtml = cheques
    .map(
      (c, i) => `
      <tr>
        <td style="padding: 8px; border: 1px solid #e2e8f0;">${i + 1}</td>
        <td style="padding: 8px; border: 1px solid #e2e8f0;">${c.payee_name || 'N/A'}</td>
        <td style="padding: 8px; border: 1px solid #e2e8f0;">${c.bank_name || 'N/A'}</td>
        <td style="padding: 8px; border: 1px solid #e2e8f0;">${c.cheque_number || 'N/A'}</td>
        <td style="padding: 8px; border: 1px solid #e2e8f0; text-align: right;">${formatAmount(c.amount, std, currency)}</td>
        <td style="padding: 8px; border: 1px solid #e2e8f0;">${c.due_date ? String(c.due_date).slice(0, 10) : 'N/A'}</td>
      </tr>`
    )
    .join('');

  return sendMail({
    to: userEmail,
    subject: `ChequeMate Batch Finalized (${cheques.length} Cheques — ${formatAmount(totalAmt, std, currency)})`,
    text: `Your batch ${batchId} has been finalized with ${cheques.length} cheque(s) totaling ${formatAmount(totalAmt, std, currency)}.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 700px; margin: auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #0f172a; margin-top: 0;">Batch Summary Report</h2>
        <p style="color: #334155;">Batch ID: <strong>${batchId}</strong> | Total Cheques: <strong>${cheques.length}</strong> | Total Value: <strong>${formatAmount(totalAmt, std, currency)}</strong></p>
        <table style="width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px;">
          <thead>
            <tr style="background: #0f172a; color: #ffffff;">
              <th style="padding: 8px; border: 1px solid #0f172a;">#</th>
              <th style="padding: 8px; border: 1px solid #0f172a;">Payee</th>
              <th style="padding: 8px; border: 1px solid #0f172a;">Bank</th>
              <th style="padding: 8px; border: 1px solid #0f172a;">Cheque No.</th>
              <th style="padding: 8px; border: 1px solid #0f172a;">Amount</th>
              <th style="padding: 8px; border: 1px solid #0f172a;">Due Date</th>
            </tr>
          </thead>
          <tbody>${rowsHtml || '<tr><td colspan="6" style="padding: 12px; text-align: center;">No cheques linked to this batch yet.</td></tr>'}</tbody>
        </table>
      </div>
    `
  });
}

/**
 * Flow 7: Scheduled Cheque Due Reminder Email
 */
async function sendChequeReminderEmail(userEmail, cheque) {
  return sendMail({
    to: userEmail,
    subject: `🔔 Cheque Reminder: ${cheque.payee_name} (₹${cheque.amount}) due soon`,
    text: `Reminder: Your cheque for ${cheque.payee_name} (Amount: ${cheque.amount}, Bank: ${cheque.bank_name || 'N/A'}, Cheque #: ${cheque.cheque_number || 'N/A'}) is due on ${cheque.due_date}.`,
    html: `<p>🔔 <strong>Cheque Reminder:</strong> Your cheque for <strong>${cheque.payee_name}</strong> (Amount: <strong>${cheque.amount}</strong>) is due on <strong>${cheque.due_date}</strong>.</p>`
  });
}

module.exports = {
  sendMail,
  sendOtpEmail,
  sendClientChequeNotification,
  sendUserBatchSummary,
  sendChequeReminderEmail
};
