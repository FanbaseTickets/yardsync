import Stripe from 'stripe'
import { getDocument, incrementField } from '@/lib/firestoreRest'
import { ownsSubscription } from '@/lib/billingAuth'
import { sendSms } from '@/lib/sms'
import { sendAdminAlert, ADMIN_DASHBOARD_URL } from '@/lib/adminAlert'

export const FREE_DAILY_SMS = 20
export const PAID_DAILY_SMS = 100

// YYYYMMDD in Central time, so the limit resets at midnight for Texas.
function dayKey() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date()).replace(/-/g, '')
}

// Contractors can edit subscriptionStatus on their own user doc, so ask Stripe.
async function hasPaidPlan(caller) {
  const user = (await getDocument('users', caller.uid))?.data
  if (!user?.stripeSubscriptionId) return false
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover' })
  try {
    const sub = await stripe.subscriptions.retrieve(user.stripeSubscriptionId)
    return ['active', 'past_due'].includes(sub.status) && await ownsSubscription(stripe, sub, caller)
  } catch (err) {
    // A Stripe outage shouldn't cut off a paying contractor mid-day.
    if (err.code === 'resource_missing') return false
    console.error('[sms-limit] plan check failed:', err.message)
    return user.subscriptionStatus === 'active'
  }
}

// Count one contractor-triggered text against today's limit. Call right before
// sending. `caller` is { uid, email? }. Returns null when the text may go out,
// or { limit, paid } when it may not. Throws if the counter is unavailable.
//
// Counts live on settings/smsUsage_{uid} (admin-only in firestore.rules), one
// field per day, because contractors can write to their own user doc.
export async function reserveSms(caller, request) {
  const docId = `smsUsage_${caller.uid}`
  const day   = dayKey()
  const count = await incrementField('settings', docId, `d${day}`, 1)
  if (count <= FREE_DAILY_SMS) return null

  const paid  = await hasPaidPlan(caller)
  const limit = paid ? PAID_DAILY_SMS : FREE_DAILY_SMS
  if (count <= limit) return null

  // Refused: give the slot back, and alert once per contractor, day and limit.
  await incrementField('settings', docId, `d${day}`, -1)
  if (await incrementField('settings', docId, `refused${limit}_${day}`, 1) === 1) {
    const user = (await getDocument('users', caller.uid))?.data
    const name = user?.businessName || user?.name || caller.uid
    await sendAdminAlert({
      subject: `Daily text limit reached: ${name}`,
      message: `${name} reached today's limit of ${limit} texts (${paid ? 'paid plan' : 'no paid plan'}). Review: ${ADMIN_DASHBOARD_URL}`,
      ctx: 'sms_limit_admin',
      gardenerUid: caller.uid,
      request,
    })
  }
  return { limit, paid }
}

// sendSms() with the limit applied. Never throws. `limited` is set when the
// text was refused by the limit; if the counter is down the text is not sent.
export async function sendLimitedSms(caller, request, sms) {
  try {
    const limited = await reserveSms(caller, request)
    if (limited) return { ok: false, limited }
  } catch (err) {
    console.error('[sms-limit] check failed, text not sent:', err.message)
    return { ok: false, limited: null }
  }
  return { ...(await sendSms(sms)), limited: null }
}
