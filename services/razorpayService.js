const crypto = require('crypto');
const Razorpay = require('razorpay');
const { getConfig } = require('./configService');

function sanitizeCredential(val) {
  if (!val) return '';
  const s = String(val).trim();
  if (!s || s.startsWith('U2FsdGVkX1') || s.startsWith('enc::')) {
    return '';
  }
  return s;
}

async function getRazorpayCredentials() {
  const key_id = sanitizeCredential((await getConfig('RAZORPAY_KEY_ID')) || process.env.RAZORPAY_KEY_ID || '');
  const key_secret = sanitizeCredential((await getConfig('RAZORPAY_KEY_SECRET')) || process.env.RAZORPAY_KEY_SECRET || '');
  const webhook_secret = sanitizeCredential(
    (await getConfig('RAZORPAY_WEBHOOK_SECRET')) || process.env.RAZORPAY_WEBHOOK_SECRET || ''
  );
  return { key_id, key_secret, webhook_secret };
}

async function getRazorpayInstance() {
  const { key_id, key_secret } = await getRazorpayCredentials();
  if (!key_id || !key_secret) {
    const err = new Error(
      'Razorpay credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured. Set them in .env or Admin Config.'
    );
    err.status = 503;
    throw err;
  }
  return { instance: new Razorpay({ key_id, key_secret }), key_id, key_secret };
}

/**
 * Create a Razorpay checkout order for a subscription plan
 */
async function createOrder({ amountInMajorUnit, currency = 'INR', receipt, notes = {} }) {
  const { instance, key_id } = await getRazorpayInstance();
  try {
    const order = await instance.orders.create({
      amount: Math.round(Number(amountInMajorUnit) * 100), // paise / cents
      currency,
      receipt: receipt || `rcpt_${Date.now()}`,
      notes
    });
    return { order, key_id };
  } catch (rzpErr) {
    const msg = rzpErr?.error?.description || rzpErr?.message || 'Razorpay order creation failed';
    const err = new Error(msg);
    err.status = rzpErr?.statusCode && rzpErr.statusCode >= 400 && rzpErr.statusCode < 500 ? rzpErr.statusCode : 502;
    throw err;
  }
}

/**
 * Fetch an existing order from Razorpay by order ID
 */
async function fetchOrder(orderId) {
  const { instance } = await getRazorpayInstance();
  return instance.orders.fetch(orderId);
}

/**
 * Fetch an existing payment from Razorpay by payment ID
 */
async function fetchPayment(paymentId) {
  const { instance } = await getRazorpayInstance();
  return instance.payments.fetch(paymentId);
}

/**
 * Flow 8 Step 8.2: Razorpay Cryptographic HMAC SHA-256 Signature Verification
 */
async function verifyPaymentSignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return { valid: false, reason: 'Missing razorpay_order_id, razorpay_payment_id, or razorpay_signature' };
  }

  const { key_secret } = await getRazorpayCredentials();
  if (!key_secret) {
    return { valid: false, reason: 'RAZORPAY_KEY_SECRET is not configured on the server' };
  }

  const expectedSignature = crypto
    .createHmac('sha256', key_secret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  const sigBuf = Buffer.from(String(razorpay_signature).trim(), 'utf8');
  const expBuf = Buffer.from(expectedSignature, 'utf8');

  const isMatch = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  return { valid: isMatch, reason: isMatch ? null : 'Invalid payment signature' };
}

/**
 * Verify Razorpay Webhook X-Razorpay-Signature header
 */
async function verifyWebhookSignature(rawPayload, signature) {
  if (!signature) {
    return { valid: false, reason: 'Missing X-Razorpay-Signature header' };
  }
  const { webhook_secret, key_secret } = await getRazorpayCredentials();
  const secret = webhook_secret || key_secret;
  if (!secret) {
    return { valid: false, reason: 'Razorpay webhook secret is not configured' };
  }

  const payloadStr = typeof rawPayload === 'string' ? rawPayload : JSON.stringify(rawPayload || {});
  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(payloadStr)
    .digest('hex');

  const sigBuf = Buffer.from(String(signature).trim(), 'utf8');
  const expBuf = Buffer.from(expectedSignature, 'utf8');
  const isMatch = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  return { valid: isMatch, reason: isMatch ? null : 'Invalid webhook signature' };
}

module.exports = {
  getRazorpayCredentials,
  createOrder,
  fetchOrder,
  fetchPayment,
  verifyPaymentSignature,
  verifyWebhookSignature
};
