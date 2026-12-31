/**
 * POST /api/admin/payout-hold
 *
 * Admin-only. Reviews the payout hold placed on every new connected account.
 *   release → Stripe payout schedule back to daily, payoutHold.status 'released'
 *   keep    → schedule stays (or goes back to) manual, payoutHold.status 'held'
 *
 * Auth: Bearer <Firebase ID token> of the admin user.
 * Body: { uid, action: 'release' | 'keep' }
 */

import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { getDocument, updateDocument } from '@/lib/firestoreRest'
import { verifyCallerUid } from '@/lib/crew'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover' })

export async function POST(request) {
  const caller = await verifyCallerUid(request)
  if (!process.env.ADMIN_EMAIL || !caller?.email || caller.email !== process.env.ADMIN_EMAIL) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { uid, action } = await request.json().catch(() => ({}))
    if (!uid || !['release', 'keep'].includes(action)) {
      return NextResponse.json({ error: 'uid and action (release | keep) are required' }, { status: 400 })
    }

    const user = (await getDocument('users', uid))?.data
    if (!user) return NextResponse.json({ error: 'Contractor not found' }, { status: 404 })
    if (!user.stripeAccountId || !user.payoutHold) {
      return NextResponse.json({ error: 'This contractor has no payout hold' }, { status: 400 })
    }

    // Stripe first: if this throws, Firestore must keep showing the old state.
    const account = await stripe.accounts.update(user.stripeAccountId, {
      settings: { payouts: { schedule: { interval: action === 'release' ? 'daily' : 'manual' } } },
    })

    const now = new Date().toISOString()
    const payoutHold = action === 'release'
      ? { ...user.payoutHold, status: 'released', releasedAt: now }
      : { ...user.payoutHold, status: 'held', reviewedAt: now }
    await updateDocument('users', uid, { payoutHold, updatedAt: now })

    console.log(`[payout-hold] ${action} ${uid} (${user.stripeAccountId})`)
    return NextResponse.json({ ok: true, payoutHold, interval: account.settings?.payouts?.schedule?.interval })
  } catch (err) {
    console.error('[payout-hold] error:', err.message)
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
  }
}
