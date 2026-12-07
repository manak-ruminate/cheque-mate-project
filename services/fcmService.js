const admin = require('firebase-admin');
const fs = require('fs');

let firebaseInitialized = false;

function initFirebaseIfConfigured() {
  if (firebaseInitialized) return true;
  if (admin.apps && admin.apps.length > 0) {
    firebaseInitialized = true;
    return true;
  }

  try {
    const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

    if (serviceAccountPath && fs.existsSync(serviceAccountPath)) {
      const creds = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
      admin.initializeApp({ credential: admin.credential.cert(creds) });
      firebaseInitialized = true;
      return true;
    }

    if (serviceAccountJson) {
      const creds = JSON.parse(serviceAccountJson);
      admin.initializeApp({ credential: admin.credential.cert(creds) });
      firebaseInitialized = true;
      return true;
    }
  } catch (err) {
    console.warn('⚠️ Firebase Admin initialization skipped:', err.message);
  }

  return false;
}

/**
 * Flow 7.2: Send Firebase Cloud Messaging (FCM) push notification to a registered user device
 */
async function sendPushNotification(fcmToken, title, body, data = {}) {
  if (!fcmToken) {
    return { sent: false, reason: 'Missing FCM token' };
  }

  const message = {
    token: fcmToken,
    notification: { title, body },
    data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]))
  };

  if (!initFirebaseIfConfigured()) {
    console.log(`📲 [DEV FCM PUSH] Token: ${fcmToken.slice(0, 16)}... | ${title} — ${body}`);
    return { sent: true, simulated: true, messageId: `fcm_sim_${Date.now()}` };
  }

  const messageId = await admin.messaging().send(message);
  return { sent: true, simulated: false, messageId };
}

module.exports = { sendPushNotification, initFirebaseIfConfigured };
