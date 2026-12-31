import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { getBaseUrl } from '@/lib/baseUrl'
import { verifyCallerUid } from '@/lib/crew'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover' })

const PLAN_PRICES = [
  process.env.STRIPE_PRICE_MONTHLY, process.env.STRIPE_PRICE_ANNUAL,
  process.env.NEXT_PUBLIC_STRIPE_PRICE_MONTHLY, process.env.NEXT_PUBLIC_STRIPE_PRICE_ANNUAL,
].filter(Boolean)

export async function POST(request) {
  try {
    const caller = await verifyCallerUid(request)
    if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { priceId, setupFee } = await request.json()
    if (!PLAN_PRICES.includes(priceId)) {
      return NextResponse.json({ error: 'Unknown plan' }, { status: 400 })
    }
    const gardenerUid = caller.uid
    const baseUrl = getBaseUrl(request)

    const lineItems = [
      {
        price:    priceId,
        quantity: 1,
      }
    ]

    // Add setup fee as a one-time line item if selected
    if (setupFee) {
      lineItems.push({
        price:    process.env.STRIPE_PRICE_SETUP,
        quantity: 1,
      })
    }

    const session = await stripe.checkout.sessions.create({
      mode:                 'subscription',
      payment_method_types: ['card'],
      line_items:           lineItems,
      success_url:          `${baseUrl}/subscribe?session_id={CHECKOUT_SESSION_ID}&plan=${priceId === process.env.STRIPE_PRICE_ANNUAL ? 'annual' : 'monthly'}`,
      cancel_url:           `${baseUrl}/subscribe?cancelled=true`,
      customer_email:       caller.email || undefined,
      metadata: {
        gardenerUid,
      },
      subscription_data: {
        metadata: {
          gardenerUid,
        },
      },
    })

    return NextResponse.json({ url: session.url })
  } catch (err) {
    console.error('Stripe checkout error:', err)
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}