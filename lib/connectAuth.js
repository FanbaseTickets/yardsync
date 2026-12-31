import { verifyCallerUid } from '@/lib/crew'
import { getDocument } from '@/lib/firestoreRest'

// Shared gate for the Stripe Connect routes. Returns { uid, user } when the
// caller may act on `bodyUid`, or { status, error } to send back as-is.
export async function authorizeConnectCaller(req, bodyUid) {
  const caller = await verifyCallerUid(req)
  if (!caller) return { status: 401, error: 'Unauthorized' }
  if (!bodyUid) return { status: 400, error: 'Missing uid' }
  if (caller.uid !== bodyUid) return { status: 403, error: 'Forbidden' }

  // getDocument returns null for "missing" AND for a failed read. Fail closed
  // either way: treating an outage as "no account yet" would mint a duplicate.
  const userDoc = await getDocument('users', caller.uid)
  if (!userDoc?.data) return { status: 503, error: 'Account is not ready yet, please try again' }

  return { uid: caller.uid, user: userDoc.data }
}

// Accounts that may not start (or resume) Connect onboarding. Callers answer
// with a generic error so the reason is never revealed.
export function isConnectBlocked(user) {
  return (Array.isArray(user?.signupFlags) && user.signupFlags.includes('honeypot'))
    || String(user?.stripeRequirementsDisabledReason || '').startsWith('rejected')
}

// New accounts carry metadata.firebaseUid. Accounts created before that have
// none and are let through.
export function ownsConnectAccount(account, uid) {
  return !account?.metadata?.firebaseUid || account.metadata.firebaseUid === uid
}
