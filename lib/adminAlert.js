import { sendAdminEmail } from '@/lib/email'
import { getBaseUrl } from '@/lib/baseUrl'

export const ADMIN_DASHBOARD_URL = 'https://yardsync.vercel.app/admin/dashboard'

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
))

// One admin SMS + email, over the same channels as the Pro Setup alert.
// Never throws: an alert failure must not fail the webhook or cron behind it.
export async function sendAdminAlert({ subject, message, ctx, gardenerUid, request }) {
  const [sms] = await Promise.all([
    sendAdminSms({ message, ctx, gardenerUid, request }),
    sendAdminEmail({ subject, text: message, html: `<p>${escapeHtml(message)}</p>` }),
  ])
  return { sms }
}

async function sendAdminSms({ message, ctx, gardenerUid, request }) {
  const adminPhone = process.env.ADMIN_PHONE_NUMBER
  const sid        = process.env.TWILIO_ACCOUNT_SID
  const token      = process.env.TWILIO_AUTH_TOKEN
  const msgSvc     = process.env.TWILIO_MESSAGING_SERVICE_SID
  if (!adminPhone || !sid || !token || !msgSvc) {
    console.warn(`[admin-alert] ${ctx}: SMS skipped, missing Twilio config or ADMIN_PHONE_NUMBER`)
    return false
  }
  try {
    const digits = adminPhone.replace(/\D/g, '')
    const to     = digits.startsWith('1') ? `+${digits}` : `+1${digits}`
    const params = new URLSearchParams({
      To:                  to,
      MessagingServiceSid: msgSvc,
      Body:                message,
      StatusCallback:      `${getBaseUrl(request)}/api/twilio/status-callback?ctx=${ctx}&gardenerUid=${gardenerUid || ''}`,
    })
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/x-www-form-urlencoded',
        'Authorization': 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
      },
      body: params.toString(),
    })
    if (!res.ok) {
      console.error(`[admin-alert] ${ctx}: Twilio returned ${res.status}`, await res.text())
      return false
    }
    console.log(`[admin-alert] ${ctx}: SMS sent`)
    return true
  } catch (err) {
    console.error(`[admin-alert] ${ctx}: SMS failed (non-fatal):`, err.message)
    return false
  }
}
