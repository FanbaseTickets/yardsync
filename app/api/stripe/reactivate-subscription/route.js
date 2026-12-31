import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { authorizeBillingCaller, ownsCustomer, ownsSubscription } from '@/lib/billingAuth'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover' })

export async function POST(req) {
  try {
    const auth = await authorizeBillingCaller(req)
    if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status })
    const { plan } = await req.json()
    const { stripeSubscriptionId, stripeCustomerId } = auth.user
    const gardenerUid = auth.caller.uid

    // Case 1: Subscription still exists (cancel_at_period_end)
    // Just remove the cancellation
    if (stripeSubscriptionId) {
      const existing = await stripe.subscriptions.retrieve(stripeSubscriptionId).catch(() => null)
      if (existing && !(await ownsSubscription(stripe, existing, auth.caller))) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      try {
        const subscription = await stripe.subscriptions.update(
          stripeSubscriptionId,
          { cancel_at_period_end: false }
        )
        return NextResponse.json({
          reactivated: true,
          subscriptionId: subscription.id,
        })
      } catch {
        // Subscription may be fully deleted — fall through to new sub
      }
    }

    // Case 2: Subscription fully ended — create new one
    if (!stripeCustomerId) {
      return NextResponse.json(
        { error: 'Missing stripeCustomerId' },
        { status: 400 }
      )
    }
    // Only start a NEW subscription for callers that picked a plan. The
    // dashboard banner sends none: it only undoes a pending cancellation.
    if (!plan) {
      return NextResponse.json({ error: 'Subscription has ended' }, { status: 400 })
    }
    if (!ownsCustomer(await stripe.customers.retrieve(stripeCustomerId), auth.caller)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const priceId = plan === 'annual'
      ? process.env.STRIPE_PRICE_ANNUAL
      : process.env.STRIPE_PRICE_MONTHLY

    const subscription = await stripe.subscriptions.create({
      customer: stripeCustomerId,
      items: [{ price: priceId }],
      payment_behavior: 'default_incomplete',
      // Consistency w/ checkout + first-paid activation subs: tag the owner so
      // metadata-first webhook lookups resolve (the current lookups use
      // stripeCustomerId, so this is defense-in-depth).
      metadata: { gardenerUid },
      expand: ['latest_invoice.payment_intent'],
    })

    return NextResponse.json({
      reactivated: false,
      subscriptionId: subscription.id,
      clientSecret: subscription.latest_invoice
        ?.payment_intent?.client_secret || null,
    })
  } catch (err) {
    console.error('Reactivate subscription error:', err)
    return NextResponse.json(
      { error: err.message || 'Internal server error' },
      { status: 500 }
    )
  }
}
