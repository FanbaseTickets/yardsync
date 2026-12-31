import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { verifyCallerUid } from '@/lib/crew'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover' })

export async function GET(request) {
  try {
    const caller = await verifyCallerUid(request)
    if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const sessionId = searchParams.get('sessionId')

    if (!sessionId) {
      return NextResponse.json({ error: 'Missing sessionId' }, { status: 400 })
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId)
    if (session.metadata?.gardenerUid !== caller.uid) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    return NextResponse.json({
      customerId:     session.customer,
      subscriptionId: session.subscription,
    })
  } catch (err) {
    console.error('Stripe session retrieve error:', err.message)
    return NextResponse.json({ error: 'Failed to retrieve session' }, { status: 500 })
  }
}
