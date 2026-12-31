import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { authorizeConnectCaller, isConnectBlocked, ownsConnectAccount } from '@/lib/connectAuth'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover' })

export async function POST(req) {
  try {
    const { uid: bodyUid } = await req.json().catch(() => ({}))
    const auth = await authorizeConnectCaller(req, bodyUid)
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status })

    if (isConnectBlocked(auth.user)) {
      return NextResponse.json({ error: 'Unable to start payment setup' }, { status: 400 })
    }

    // Always the caller's own account from their user doc, never an id from the body.
    const accountId = auth.user.stripeAccountId
    if (!accountId) {
      return NextResponse.json({ error: 'No Stripe account' }, { status: 400 })
    }
    const account = await stripe.accounts.retrieve(accountId)
    if (!ownsConnectAccount(account, auth.uid)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // Create fresh account session
    const accountSession = await stripe.accountSessions.create({
      account: accountId,
      components: {
        account_onboarding: { enabled: true },
      },
    })

    return NextResponse.json({
      clientSecret: accountSession.client_secret,
    })
  } catch (err) {
    console.error('Connect account-session error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
