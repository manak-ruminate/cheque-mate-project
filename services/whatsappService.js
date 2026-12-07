const { getConfig } = require('./configService');

/**
 * Flow 7.1: WhatsApp Gateway Dispatch Service
 * Dispatches reminder messages via configured WhatsApp API (Meta Cloud API / generic webhook),
 * or safely simulates delivery in development when gateway credentials are not yet configured.
 */
async function sendWhatsApp(phone, message) {
  const cleanPhone = String(phone || '').replace(/[^\d+]/g, '');
  if (!cleanPhone) {
    throw new Error('Recipient phone number is empty');
  }

  const apiUrl = (await getConfig('WHATSAPP_API_URL')) || process.env.WHATSAPP_API_URL;
  const apiToken = (await getConfig('WHATSAPP_API_TOKEN')) || process.env.WHATSAPP_API_TOKEN;

  if (!apiUrl || !apiToken) {
    const simulatedId = `wa_sim_${Date.now()}`;
    console.log(`💬 [DEV WHATSAPP] To: ${cleanPhone} | Msg: ${message}`);
    return { success: true, simulated: true, wa_message_id: simulatedId };
  }

  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiToken}`
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: cleanPhone.replace(/^\+/, ''),
      type: 'text',
      text: { body: message }
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`WhatsApp Gateway HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  const data = await response.json().catch(() => ({}));
  const waMessageId = data?.messages?.[0]?.id || data?.id || `wa_${Date.now()}`;
  return { success: true, simulated: false, wa_message_id: waMessageId };
}

module.exports = { sendWhatsApp };
