import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { updateDocument } from '@/lib/firestoreRest'
import { authorizeConnectCaller, isConnectBlocked, ownsConnectAccount } from '@/lib/connectAuth'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover' })

export async function POST(req) {
  try {
    const { uid: bodyUid } = await req.json().catch(() => ({}))
    const auth = await authorizeConnectCaller(req, bodyUid)
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status })
    const { uid, user } = auth

    if (isConnectBlocked(user)) {
      console.warn(`[create-account] refused for ${uid}`)
      return NextResponse.json({ error: 'Unable to start payment setup' }, { status: 400 })
    }

    let accountId = user.stripeAccountId || null

    if (accountId) {
      // Idempotent: resume the existing account instead of minting another.
      const existing = await stripe.accounts.retrieve(accountId)
      if (!ownsConnectAccount(existing, uid)) {
        console.error(`[create-account] ${uid} points at an account owned by another uid (${accountId})`)
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    } else {
      // Create new Express account.
      //
      // card_payments is requested in addition to transfers so the contractor can
      // be the MERCHANT OF RECORD on client payments (direct charges): receipts +
      // statements are contractor-branded and refund/dispute liability falls on
      // the connected account, not the platform. Stripe's hosted onboarding then
      // collects the extra KYC card_payments requires. Invoicing is gated on
      // capabilities.card_payments === 'active'. See
      // docs/DIRECT_CHARGES_AND_RECEIPTS.md.
      //
      // The idempotency key covers two simultaneous calls (double tap, two tabs),
      // where both read the user doc before either wrote it. It rolls every 10
      // minutes so a cached Stripe failure can't lock a contractor out for 24h.
      const account = await stripe.accounts.create({
        type: 'express',
        capabilities: {
          transfers:     { requested: true },
          card_payments: { requested: true },
        },
        // New accounts can take payments, but nothing pays out until the hold is
        // released from the admin dashboard (/api/admin/payout-hold).
        settings: { payouts: { schedule: { interval: 'manual' } } },
        metadata: { firebaseUid: uid },
      }, { idempotencyKey: `connect_account_${uid}_${Math.floor(Date.now() / 600000)}` })
      accountId = account.id

      // Written here, not by the client, so the account is never orphaned if the
      // browser closes between the two calls.
      const now = new Date().toISOString()
      await updateDocument('users', uid, {
        stripeAccountId:     accountId,
        stripeAccountStatus: 'pending',
        payoutHold:          { status: 'held', since: now, reason: 'new_account' },
        updatedAt:           now,
      })
    }

    // Create account session for embedded onboarding
    const accountSession = await stripe.accountSessions.create({
      account: accountId,
      components: {
        account_onboarding: { enabled: true },
      },
    })

    return NextResponse.json({
      accountId,
      clientSecret: accountSession.client_secret,
    })
  } catch (err) {
    console.error('Connect create-account error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
