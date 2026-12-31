import { auth } from '@/lib/firebase'

// POST JSON to one of our own API routes as the signed-in user. Pass timeoutMs
// where a stalled third party (Twilio) must not hang the screen.
export async function postAuthed(url, body, { timeoutMs } = {}) {
  const idToken = await auth.currentUser?.getIdToken()
  const ctrl = timeoutMs ? new AbortController() : null
  const timer = ctrl && setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body:    JSON.stringify(body),
      signal:  ctrl?.signal,
    })
  } finally {
    if (timer) clearTimeout(timer)
  }
}
