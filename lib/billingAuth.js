import { verifyCallerUid } from '@/lib/crew'
import { getDocument } from '@/lib/firestoreRest'

// Shared gate for the subscription routes: who is calling, and their own user
// doc. Returns { caller, user } or { status, error } to send back as-is.
export async function authorizeBillingCaller(req) {
  const caller = await verifyCallerUid(req)
  if (!caller) return { status: 401, error: 'Unauthorized' }
  const userDoc = await getDocument('users', caller.uid)
  if (!userDoc?.data) return { status: 503, error: 'Account is not ready yet, please try again' }
  return { caller, user: userDoc.data }
}

// The Stripe ids on the user doc can be edited by the contractor, so confirm
// with Stripe. Our subscriptions carry metadata.gardenerUid; customers made by
// Checkout don't, so those fall back to the email on the Stripe customer.
export function ownsCustomer(customer, caller) {
  if (!customer || customer.deleted) return false
  if (customer.metadata?.gardenerUid) return customer.metadata.gardenerUid === caller.uid
  return !!caller.email && customer.email?.toLowerCase() === caller.email.toLowerCase()
}

export async function ownsSubscription(stripe, subscription, caller) {
  const owner = subscription.metadata?.gardenerUid
  if (owner) return owner === caller.uid
  return ownsCustomer(await stripe.customers.retrieve(subscription.customer), caller)
}
