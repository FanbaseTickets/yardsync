import { getDocument, listCollection, setDocument, updateDocument } from '@/lib/firestoreRest'
import { sendAdminAlert, ADMIN_DASHBOARD_URL } from '@/lib/adminAlert'
import { hasDefaultPackages } from '@/lib/defaultPackages'

// Risk flags are for review, never an automatic block. They are sticky: once
// raised, a flag stays on the user doc even if the cause is later edited away.

const NAME_NOISE = new Set(['llc', 'inc', 'corp', 'co', 'ltd', 'the', 'and', 'de', 'del', 'la', 'y'])

// "José Peña-Ruiz" → ['jose', 'pena', 'ruiz']. Accents are folded so a bank-form
// "Jose" matches a profile "José".
function nameTokens(...parts) {
  return parts.filter(Boolean).join(' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(t => t.length > 1 && !NAME_NOISE.has(t))
}

export function isNameMismatch(account, user) {
  const person   = account.individual
  const identity = person?.first_name || person?.last_name
    ? nameTokens(person.first_name, person.last_name)
    : nameTokens(account.business_profile?.name || account.company?.name)
  const profile = new Set(nameTokens(user.name, user.businessName))
  // Nothing to compare on either side is not evidence of a mismatch.
  if (identity.length === 0 || profile.size === 0) return false
  return !identity.some(t => profile.has(t))
}

// Records this account's bank fingerprints and returns the other uids that
// already use one of them.
async function findSharedBankUids(stripe, accountId, uid) {
  const banks  = await stripe.accounts.listExternalAccounts(accountId, { object: 'bank_account', limit: 5 })
  const others = new Set()
  for (const fingerprint of new Set(banks.data.map(b => b.fingerprint).filter(Boolean))) {
    // listCollection throws on a failed read. getDocument would return null and
    // the write below would then erase the uids already recorded.
    const [existing] = await listCollection('bankFingerprints', {
      where: [{ field: 'fingerprint', value: fingerprint }], limit: 1,
    })
    const uids = existing?.data.uids || []
    uids.filter(u => u !== uid).forEach(u => others.add(u))
    if (!uids.includes(uid)) {
      await setDocument('bankFingerprints', fingerprint, {
        fingerprint, uids: [...uids, uid], updatedAt: new Date().toISOString(),
      })
    }
  }
  return [...others]
}

// Adds flags to a user and alerts admin, only for flags not already stored.
export async function addRiskFlags(uid, flags, request) {
  if (flags.length === 0) return []
  const user = (await getDocument('users', uid))?.data
  if (!user) return []
  const stored = Array.isArray(user.riskFlags) ? user.riskFlags : []
  const added  = [...new Set(flags)].filter(f => !stored.includes(f))
  if (added.length === 0) return []

  const now = new Date().toISOString()
  await updateDocument('users', uid, { riskFlags: [...stored, ...added], riskFlaggedAt: now, updatedAt: now })
  console.warn(`[risk] ${uid} flagged: ${added.join(', ')}`)

  const who = user.businessName || user.name || uid
  await sendAdminAlert({
    subject: `Risk flag on ${who}: ${added.join(', ')}`,
    message: `New risk flag on ${who} (${user.email || 'no email'}): ${added.join(', ')}. Payouts: ${user.payoutHold?.status || 'no hold'}. Review: ${ADMIN_DASHBOARD_URL}`,
    ctx: 'risk_flag_admin',
    gardenerUid: uid,
    request,
  })
  return added
}

// Called from the account.updated webhook.
export async function checkAccountRisk({ stripe, account, uid, user, request }) {
  const flags  = []
  const reason = account.requirements?.disabled_reason || ''
  if (reason.startsWith('rejected')) flags.push('stripe_rejected')
  if (reason === 'under_review')     flags.push('stripe_review')
  // Wait for a finished form: mid-onboarding the identity may be half filled in.
  // The webhook payload omits individual.first_name/last_name for Express
  // accounts, so read the account from the API instead.
  if (account.details_submitted && !user.riskFlags?.includes('name_mismatch')) {
    try {
      const full = await stripe.accounts.retrieve(account.id)
      if (isNameMismatch(full, user)) flags.push('name_mismatch')
    } catch (err) {
      console.error(`[risk] name check failed for ${uid}:`, err.message)
    }
  }

  let sharedWith = []
  try {
    sharedWith = await findSharedBankUids(stripe, account.id, uid)
    if (sharedWith.length > 0) flags.push('shared_bank')
  } catch (err) {
    console.error(`[risk] shared_bank check failed for ${uid}:`, err.message)
  }

  await addRiskFlags(uid, flags, request)
  for (const other of sharedWith) await addRiskFlags(other, ['shared_bank'], request)
}

// Daily (from /api/cron/health): held accounts that finished Connect but show
// no sign of a real business 24h after signup.
export async function sweepInactiveOnboarded(request) {
  const held   = await listCollection('users', { where: [{ field: 'payoutHold.status', value: 'held' }] })
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  let flagged  = 0
  for (const { id, data: u } of held) {
    if (u.stripeChargesEnabled !== true && u.stripePayoutsEnabled !== true) continue
    const signedUp = Date.parse(u.freeUntilPaidSince || u.payoutHold.since)
    if (!(signedUp < cutoff) || !hasDefaultPackages(u.basePackages)) continue
    if (u.riskFlags?.includes('no_activity_onboarded')) continue
    const clients = await listCollection('clients', { where: [{ field: 'gardenerUid', value: id }], limit: 1 })
    if (clients.length > 0) continue
    flagged += (await addRiskFlags(id, ['no_activity_onboarded'], request)).length
  }
  return { held: held.length, flagged }
}
