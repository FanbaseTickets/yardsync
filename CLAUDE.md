# YardSync — Project Brief for Claude

> This file is auto-loaded at the start of every Claude Code session.
> Keep it current. Last updated: 2026-12-31 (fraud hardening; see Roadmap). Previous: 2026-06-20 (LIVE in production. Massive QA + Settings day — PRs #21–#28 merged: full QA hardening series (payments `on_behalf_of` fix, invoice auth/validation/double-send guard, strict NANP phone, trust-state webhook increment, recurring/double-booking guards, intake validation + contractor email/SMS lead notification, Accept-lead-requires-package, schedule start-date field, dashboard fix, honest SMS toasts, walk-in price polish); INFRA-1 permanent `dev` webhook alias; Settings tab refactor (Profile·Card·SMS·Billing + ?tab=) + Card/SMS/Billing polish; Profile overhaul (headshot upload, images-at-top, unified edit/lock + greying all tabs, logo/headshot casing fix); Firebase config trim (storageBucket stray-tab defense); free-estimate badge. PR #29 (landing "free digital business card" pitch + Terms/Privacy audit) merging at EOD. **Workflow changed: all work now on the permanent `dev` branch → PR `dev`→`main` → merge. Test Stripe webhook points at the stable `dev` Vercel alias (INFRA-1). Read the `session-pickup-latest` memory first each session.** Next: Tier 2 in docs/BACKLOG.md.).
>
> **Session startup:** When the user says "get up to speed", read `YARDSYNC_KNOWLEDGE_BASE.md`
> in the project root. That single file contains the full project history, architecture,
> every deployment breaker, business logic, and roadmap. One read = fully briefed.
> Do NOT re-explore the codebase — the knowledge base IS the exploration.
> At the end of significant sessions, update the knowledge base with what changed.
>
> **Day-to-day workflow:** See `docs/WORKING_GUIDE.md` for the build loop (feat branch → Preview → PR → merge), shutdown checklist, and operational conventions. Branch protection on `main` now enforces this — direct push to main is blocked.

## What is YardSync?

Bilingual (EN/ES) PWA for multi-vertical field service contractors — primary audience is lawn-care operators, but the live landing page lists 12 verticals (lawn care, landscaping, pressure washing, pool service, cleaning, pest control, handyman, tree service, irrigation, window washing, HVAC maintenance, recurring electrical). Built by Jay Johnson / JNew Technologies, LLC.
Contractors manage clients, schedule jobs, send Stripe invoices, track materials, and get SMS reminders — all from their phone.

**Revenue model (Stripe-only — Square fully removed 2026-06-16; npm dep + `SQUARE_*` Vercel env vars retired in the cleanup-tail PR):**
- $39/mo or $390/yr SaaS subscription
- 5.5% application fee on every invoice (Stripe Connect destination charges)
- $99 one-time Pro Setup add-on (we import the contractor's client list)
- Volume rewards: $1,500+/mo invoices for 2 months → 50% off sub; $3,000+/mo → free sub. The 5.5% per-invoice fee always applies.
- Early Adopter Pricing Lock: accounts created before April 15, 2028 lock in 5.5% for life (see terms page Section 5)

**Target market:** multi-vertical field service operators, with lawn-care contractors as the primary audience (especially Hispanic / Spanish-speaking, which is YardSync's bilingual differentiator). Geographic rollout: San Antonio first, then Houston, Dallas, Miami, LA.
**First customer:** none yet. Pre-launch. Marco is a TEST account used for dogfooding the contractor experience, NOT a paying customer.

## Tech Stack

- **Framework:** Next.js (App Router), JavaScript only (no TypeScript)
- **UI:** Tailwind CSS, DM Sans / DM Serif Display, dark mode admin dashboard
- **Auth + DB:** Firebase Auth + Firestore (client SDK only — see constraint below)
- **Payments:** Stripe Connect (Express accounts), Stripe Checkout for subscriptions
- **SMS:** Twilio (A2P registered)
- **Email:** SendGrid (@sendgrid/mail) for admin alerts + contractor onboarding emails
- **Hosting:** Vercel (yardsyncapp.com + yardsync.vercel.app, same deployment)
- **Icons:** lucide-react

## Critical Constraints (read before writing any server-side code)

### 1. No Firebase Admin SDK
The fanbasetickets.net Google Cloud org policy blocks service account key creation.
**All server-side Firestore writes use `lib/firestoreRest.js`** — it authenticates via Firebase Auth REST API (admin email + password → ID token → Firestore REST).
Required env vars: `FIREBASE_ADMIN_PASSWORD`, `FIREBASE_API_KEY` (or `NEXT_PUBLIC_FIREBASE_API_KEY`).
Never try to `import admin from 'firebase-admin'`. It will not work.

### 2. No Firebase imports in SSR/prerendered routes
Any page that imports from `@/lib/firebase` or `@/context/AuthContext` will crash the Vercel build if it's statically rendered. Solutions:
- Use `dynamic(() => import(...), { ssr: false })` for Firebase-dependent components
- Or ensure the route is fully client-side (`'use client'` + no server components importing Firebase)
- The landing page (`app/(landing)/page.js`) and signup page must NOT import Firebase

### 3. useSearchParams requires Suspense
If a page uses `useSearchParams()`, wrap it in a Suspense boundary or use `window.location.search` inside useEffect instead. Vercel build will crash otherwise.

### 4. Admin auth pattern
- Admin account: admin@fanbasetickets.net (Firebase Auth email)
- Admin check in client code: `user.email === process.env.NEXT_PUBLIC_ADMIN_EMAIL`
- Admin check in API routes: verify Firebase ID token via REST `accounts:lookup` against `ADMIN_EMAIL` env var
- Firestore security rules also hardcode this email in `isAdmin()` function
- The admin dashboard lives at `/admin/dashboard` — navigated via `yardsync.vercel.app`

## Key Files

| File | Purpose |
|------|---------|
| `lib/firestoreRest.js` | Authenticated Firestore REST helper (shared by webhook + invoice + any server route) |
| `lib/email.js` | SendGrid wrapper — exports `sendAdminEmail({ subject, html, text })` |
| `lib/fee.js` | Fee calculation (5.5% application fee) |
| `app/api/stripe/webhook/route.js` | All Stripe webhook handlers (checkout, invoice, subscription, payment_intent) |
| `app/api/stripe/invoice/route.js` | Creates PaymentIntent + writes invoice doc server-side |
| `app/api/stripe/checkout/route.js` | Creates Stripe Checkout session (subscription + optional $99 setup) |
| `app/api/admin/send-template/route.js` | Emails client import template to contractor (Firebase auth required) |
| `components/layout/AppShell.js` | Subscription + Stripe Connect status gating |
| `app/admin/dashboard/page.js` | Admin dashboard with Pro Setup pending widget |
| `app/(landing)/page.js` | Marketing landing page (no Firebase imports!) |
| `app/pay/[paymentIntentId]/PayContent.js` | Public client-facing payment page |
| `context/AuthContext.js` | Firebase Auth provider |
| `context/LangContext.js` | EN/ES language toggle |

## Env Vars (Vercel)

### Server-side only
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_ANNUAL`, `STRIPE_PRICE_SETUP`,
`FIREBASE_ADMIN_PASSWORD`, `FIREBASE_API_KEY`,
`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MESSAGING_SERVICE_SID`, `TWILIO_PHONE_NUMBER` (legacy, unused by app code — Messaging Service SID is what routes A2P-compliant sends),
`SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`,
`ADMIN_EMAIL`, `ADMIN_PHONE_NUMBER`,
`CRON_SECRET`

### Client-side (NEXT_PUBLIC_)
`NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`,
`NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`,
`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_STRIPE_PRICE_MONTHLY`, `NEXT_PUBLIC_STRIPE_PRICE_ANNUAL`,
`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_ADMIN_EMAIL`

## Deployment Notes

- Vercel auto-deploys from `main` branch on push
- Both `yardsyncapp.com` and `yardsync.vercel.app` serve the same deployment
- Use `yardsyncapp.com` for client/contractor-facing URLs (payment links, template downloads, landing page)
- Use `yardsync.vercel.app` for admin-facing URLs (dashboard links in SMS/email alerts)
- Stripe webhook endpoint must point to the live deployment URL

### Dev/Prod Firebase project split (2026-06-14)

Two Firebase projects, scoped through Vercel env vars:
- **`yardsync-41886`** — production. Real contractor data. Vercel Production scope.
- **`yardsync-dev`** — dev/test. Ephemeral test data. Vercel Preview + Development scope, and `.env.local` on local machines.

All 6 `NEXT_PUBLIC_FIREBASE_*` env vars plus `FIREBASE_ADMIN_PASSWORD` are split per environment in Vercel. The `firestoreRest.js` pattern works against both projects unchanged because the same admin email (`admin@fanbasetickets.net`) exists in both projects' Auth, with distinct passwords. See `.firebaserc` for CLI aliases (`firebase use dev` / `firebase use prod`) and `docs/DEVELOPMENT.md` for the full workflow.

## Known Bugs Fixed (don't reintroduce)

1. **`new Date(undefined * 1000).toISOString()` crash** — `subscription.current_period_end` can be null on certain Stripe events. Always null-guard: `value ? new Date(value * 1000).toISOString() : null`
2. **Pro Setup flag written on every checkout** — The `setupFeePaid: true` write must be inside `if (hasSetup)` block, gated by `listLineItems` check against `STRIPE_PRICE_SETUP`
3. **Firebase imports in landing/signup crash Vercel build** — These routes are prerendered; Firebase client SDK can't run at build time
4. **`useSearchParams` without Suspense crashes build** — Use `window.location.search` in useEffect instead

## Don't Do This

- Don't import `firebase-admin` — org policy blocks it
- Don't import Firebase in `app/(landing)/` or `app/signup/` routes
- Don't hardcode Stripe price IDs — always use env vars
- Don't add TypeScript — this is a JS-only project
- Don't create README.md files unless asked
- Don't add unnecessary abstractions — Jay prefers direct, working code
- Don't mock databases in tests — if tests exist, they hit real Firestore
- Don't change Firestore security rules without explicit permission

## Roadmap / Next Session

### Fraud hardening (2026-12-31)
- [x] Connect routes authenticated + idempotent, payout hold on new accounts, risk flags, signup honeypot, Terms clause, rejected-account screen
- [ ] Deploy the matching Firestore rules to prod, with Jay's go-ahead, after the PR is live, then commit `firestore.rules` (local memory note `project-fraud-hardening-rules`). Already on `yardsync-dev`. `shared_bank` is inactive in prod until then.
- [x] Preview checks: `shared_bank` on two accounts, real alerts, admin Release + Keep held (done 2026-12-31)

- [x] ~~Landing page: add Early Adopter deadline + clarify "FREE" → "$0"~~ (done 2026-04-13)
- [x] ~~Fix AppShell Connect gate + clean poisoned stripeAccountStatus~~ (done 2026-04-14)
- [x] ~~Admin dashboard overhaul PR 1 (layout) + PR 2 (Q11 net-out)~~ (done 2026-04-14)
- [x] ~~Backfill user subscription fields + webhook hardening~~ (done 2026-04-21)
- [x] ~~Volume Rewards end-to-end verification (all 5 scenarios)~~ (done 2026-04-21)
- [x] ~~A2P privacy policy language for SMS compliance~~ (done 2026-04-20)
- [x] ~~Volume Rewards UX: onboarding modal + milestone/activation/drop notifications~~ (done 2026-04-21)
- [x] ~~AI-powered SMS message drafting (Claude Sonnet 4.6) + eval suite + client-detail UI~~ (done 2026-05-23)
- [x] ~~Public `/sms-opt-in` consent form (server component, A2P-reviewer accessible)~~ (done 2026-05-23)
- [x] ~~A2P STOP language: EN + ES default templates, AI draft system prompt, landing demo bubbles~~ (done 2026-05-23)
- [x] ~~Twilio A2P 10DLC campaign APPROVED (campaign Verified, SMS now unrestricted to all US numbers)~~ (done 2026-05-24)
- [x] ~~Twilio Messaging Service SID migration — every outbound SMS path (7 files) now routes through `MessagingServiceSid` instead of `From: TWILIO_PHONE_NUMBER` for A2P-compliant routing~~ (done 2026-05-24)
- [x] ~~First end-to-end SMS sent and DELIVERED on the new pipeline (AI drafter EN → real US number via Twilio Messaging Service)~~ (done 2026-05-24)
- [x] ~~Subagent roster created in `.claude/agents/` — 6 SMEs (stripe-payments, sms-a2p, firebase-firestore, bilingual-reviewer, regression-tester, ai-features), 3 personas (marco / established-skeptic / newbie-eager), 1 market-research~~ (done 2026-05-24)
- [x] ~~`ROADMAP.md` skeleton with Phase 1 status + Phase 2 hypothesis backlog (awaiting market-research population) + Phase 3 scale plans~~ (done 2026-05-24)
- [x] ~~Set `TWILIO_MESSAGING_SERVICE_SID=MG21e23c10d5d507045b0a1e263c0eb25b` on Vercel (Production + Preview + Development) + trigger fresh deploy~~ (done 2026-05-24, all SMS paths now live on the A2P-approved Messaging Service)
- [x] ~~Scenario A + A2 (Pro Setup E2E test via Chrome Claude) — redirect regression fix verified, admin SMS root cause identified as AT&T spam filter (Twilio delivered, phone whitelisted by reporting as not-spam)~~ (done 2026-06-03, commits e23c65d + 2a7d877 + 27b075c)
- [x] ~~Twilio status-callback webhook + Firestore `smsStatus` collection — records real delivery status (queued/sent/delivered/undelivered/failed) instead of toast lying based on Twilio API 2xx~~ (done 2026-06-03, commits d86508a + adf97ca + f6646fe + 4d017d2 soft-mode signature)
- [x] ~~Server-side STOP enforcement on every Twilio send site — 12 of 14 active contractors had legacy non-STOP templates; this guarantees A2P compliance regardless of which template generated the message~~ (done 2026-06-03, commit 0195180)
- [x] ~~Comprehensive SMS sweep — Phases A through H via Chrome Claude (create client, schedule, AI EN, AI ES, manual Send, manual Resend, invoice payment link, UX punch list) + Phase G payment verified end-to-end with real test card → webhook → invoice-paid~~ (done 2026-06-03)
- [x] ~~**🔴 LAUNCH BLOCKER:** cron SMS routes use Firebase client SDK without auth context → daily reminders silently fail. Refactor to `firestoreRest.js`~~ done 2026-06-03 (commit `ae1407e`). Also fixed `cron/health` (commit `21d1a20`) + full health-check audit (`529eb3d`).
- [x] ~~**🔴 LAUNCH BLOCKER:** `PhoneInput.js` formatter mangles `+1...` country-code phones with false green validation~~ done 2026-06-03 (commit `ae1407e`)
- [x] ~~**🔴 LAUNCH BLOCKER:** Webhook NOT writing `stripeProcessingFee` + `netToPlatform`~~ done 2026-06-03 (commit `ae1407e`)
- [x] ~~**🔴 LAUNCH BLOCKER:** Rotate `CRON_SECRET`~~ done 2026-06-03 (manual Vercel rotation)
- [x] ~~Signup: confirm-password field + business logo upload (Settings) + Storage rules deployed~~ done 2026-06-03 (commits `bcc87ed` + CLI deploy)
- [x] ~~Firebase CLI now wired (`firebase.json` + `.firebaserc`) — `firebase deploy --only firestore:rules` and `--only storage` work with `NODE_OPTIONS=--use-system-ca`~~ done 2026-06-03 (commit `f1367f5`)
- [x] ~~Post-signup hang regression — cold-lambda race fix (eager AuthContext population)~~ done 2026-06-03 (commit `11cc3d1`)
- [x] ~~Firebase project upgraded Spark → Blaze (needed to enable Storage)~~ done 2026-06-03
- [x] ~~Phase 3 added to `ROADMAP.md` — YardSync Community & Visibility Platform (FB page, verified reviews, contractor discovery, AI visibility engine, monetization tiers)~~ done 2026-06-07 (commit `02d0336`)
- [x] ~~Settings Volume Reward Tracker `getInvoices` ReferenceError fix + `paymentPath === 'stripe'` filter~~ done 2026-06-07 (commit `e32dcda`)
- [x] ~~Privacy Policy + Terms rewrite — 11 + 18 sections, removed Square, added Cookies / Your Rights / TX TDPSA / Children's Privacy / Image Storage / Stripe Connected Account Agreement / IP / User Content / Prohibited Uses / Account Termination / Indemnification / Force Majeure / Dispute Resolution (Bexar Cty AAA arbitration + class action waiver) / General~~ done 2026-06-07 (commit `33d7a5d`)
- [x] ~~Signup cold-start race round 2 — `signingUpRef` in AuthContext suppresses AppShell login-redirect during auth hydration window (defense-in-depth on top of `11cc3d1`)~~ done 2026-06-07 (commit `cea72fb`)
- [x] ~~`/api/stripe/connect/save-account-metadata` — was making unauthenticated Firestore REST call → 403 → 500 on every Connect onboarding. Refactored to `firestoreRest.getDocument` + 5-attempt exponential-backoff retry + 202 'skipped' on missing-but-non-fatal fields~~ done 2026-06-07 (commit `8366b18`)
- [x] ~~Stripe price env var naming standardized — `reactivate-subscription/route.js` was the lone holdout using `STRIPE_ANNUAL_PRICE_ID` / `STRIPE_MONTHLY_PRICE_ID`. All routes now use `STRIPE_PRICE_MONTHLY` / `STRIPE_PRICE_ANNUAL`~~ done 2026-06-07 (commit `73d3727`)
- [x] ~~Live Stripe products + coupons created (manual in Stripe dashboard, Jay 2026-06-07)~~ — Monthly `price_1Tfjx51qcLHs32s2RuiooKwH`, Annual `price_1TfjyH1qcLHs32s2VEIY2KP0`, Pro Setup `price_1TfjzC1qcLHs32s2eSsZqOAu`; coupons `YARDSYNC_FREE` (100% forever) + `YARDSYNC_50OFF` (50% forever)

### Live-keys flip — COMPLETE (2026-06-07 late session)
- [x] ~~Live Stripe webhook endpoint created at `https://yardsyncapp.com/api/stripe/webhook`, live `whsec_…` captured~~ done 2026-06-07 (Jay, manual in Stripe dashboard)
- [x] ~~6 Vercel env vars split Production-only live vs Preview+Dev test~~ done 2026-06-07 (Jay, manual in Vercel)
- [x] ~~Production redeployed~~ done 2026-06-07 (Jay, manual via Vercel ⋯ menu)
- [x] ~~Live-mode verified via temporary `/api/debug-stripe` diagnostic route — returned `keyMode: "live"`. Route deleted after verification~~ done 2026-06-07 (commits `3058acc` → `b9bfad4`)
- [x] ~~Dev/prod environment separation scaffolded — `.env.test` (committed, safe), `.env.example` (committed, no secrets), `docs/DEVELOPMENT.md`, `docs/BRANCH_PROTECTION.md`, `.gitignore` allowlist for `.env.test` + `.env.example`~~ done 2026-06-07 (commit `fd216af`)

### Preview URL aliases — always test the rolling alias, not the immutable hash

Vercel exposes two URLs for every Preview deployment:

- **Immutable hash URL** — `yardsync-{8-char-hash}-fanbasetickets-projects.vercel.app` — pinned to one specific commit. Useful for forensic comparison ("what did commit X look like?"), but a stale trap when verifying the latest fix.
- **Rolling branch alias** — `yardsync-git-{branch-name-hyphenated}-fanbasetickets-projects.vercel.app` — always serves the latest commit on that branch. **This is the testing URL.**

For `chore/preview-env` the alias is `yardsync-git-chore-preview-env-fanbasetickets-projects.vercel.app`. If CC (or any test agent) reports a feature missing on Preview, first check whether they hit the immutable hash URL instead of the alias — the fix may already be live on the rolling alias.

### Workflow going forward — DEV/TEST first, sync to PROD seamlessly
Jay's preferred development model from this point on:
1. **All work happens on feature branches** — never push directly to `main`
2. **Feature branch → Vercel Preview deploy** (auto, uses TEST Stripe keys + sandbox values)
3. **Test the change on the Preview URL** with test Stripe cards
4. **When ready → open PR → review → merge to `main`** — Production auto-deploys with LIVE keys
5. **Branch protection on `main` enforces this** — steps in `docs/BRANCH_PROTECTION.md`

### Live E2E test + 5-PR cleanup — DONE (2026-06-18)
- [x] ~~Branch protection on `main` confirmed enforcing PRs~~ (all 5 PRs merged via the feat/* → PR → main cycle)
- [x] ~~feat/* branch workflow muscle memory~~ — 5 PRs merged this session
- [x] ~~Final live E2E test against yardsyncapp.com~~ (Jay walked the full 10-step script: signup → Connect → AI Draft SMS + STOP enforcement → $1 invoice → real card payment → webhook → cancel → reactivate)
- [x] ~~PR #6 — receipt branding (`on_behalf_of`) + copy/label fixes + Preview URL helper~~ merged 2026-06-18
- [x] ~~PR #7 — SMS UX (template save + accurate counters + Schedule CTA)~~ merged 2026-06-18
- [x] ~~PR #8 — subscription cancellation persistence + Reactivate UI~~ merged 2026-06-18
- [x] ~~PR #9 — Stripe API drift (`currentPeriodEnd` fallback on Acacia) + invoiceType compute~~ merged 2026-06-18
- [x] ~~PR #10 — Stripe Connect requirements remediation (account.updated webhook + admin widget + contractor banner + multi-secret signing)~~ merged 2026-06-18
- [x] ~~Diagnose + fix orphan `FIREBASE_API_KEY` env var that was silently failing every Preview firestoreRest write since the 2026-06-14 dev/prod split~~ — Jay deleted orphan from Vercel
- [x] ~~Create live-mode `yardsync-production-connect` Stripe webhook destination + add `STRIPE_WEBHOOK_SECRET_CONNECT` to Vercel Production scope~~ — Jay manual config
- [ ] **Begin outreach** — first San Antonio contractor cold-DM batch (the only remaining pre-launch action)

### Smart Business Card rev 3 — DONE on `chore/preview-env`, awaiting merge (2026-06-19)
24 commits, 15 CC test scenarios all PASS. See PR description for full breakdown. Highlights:
- [x] `/join/[slug]` digital card (server-rendered, QR SVG, EN/ES, contact gating, vCard download)
- [x] `/join/[slug]/request` intake form route + no-JS native form fallback
- [x] Settings: live CardPreview tile, bio (300-char), contact-visibility toggles, "Now booking" badge, Direct intake link, per-client deadline override
- [x] New Leads UI in `/clients` (Accept/Dismiss) + trust-state writes on Accept
- [x] Webhook idempotent `completedJobsCount` increment + first-time-upfront banner + one-time "switch to post-visit?" prompt
- [x] `lib/invoiceSms.js` — first-time SMS template w/ `{paymentDeadline}` resolution (client override → contractor default → 24h fallback)
- [x] Slug system: `slugs/{slug}` resolver, reserved blocklist, 30-day old-slug redirect, server-side validation
- [x] `useRef`-guarded one-shot form init in Settings (fixes the AuthContext re-render → form reset race)
- [x] Vercel Preview deployment-protection toggled off for Hobby tier (so QR scans work from real phones)
- [x] CLAUDE.md note about Vercel Preview URL aliases (rolling vs immutable)

**Follow-up PRs queued (not in this PR):**
- [ ] **C10 Phase B** — headshot upload (LogoUpload pattern), QR PNG download, printable PDF card (front + back), social square 1080×1080, social story 1080×1920. Will share `lib/cardTemplate.js` composition spec with the digital card.
- [ ] **C11 i18n consolidation** — fold inline EN/ES STRINGS tables into `lib/i18n.js`
- [ ] **Settings tab refactor** — Profile · Card · SMS · Billing tabs with `?tab=` URL param so existing deep links survive

### Architecture-separation workstream (next major work)
Several silent-failure paths surfaced during the 2026-06-18 E2E test. Tackle as a cohesive workstream before scaling:
- [ ] Stable Preview URL alias (e.g. `dev.yardsyncapp.com`) so test-mode Stripe webhooks have a deterministic target
- [ ] Recreate test-mode Stripe webhook destinations (replace disabled `dynamic-bliss` + new `yardsync-test-connect` for account.updated)
- [ ] Add `STRIPE_WEBHOOK_SECRET_CONNECT` to Vercel Preview/Dev scope
- [ ] Generalize `lib/baseUrl.js` `getBaseUrl()` to all ~10 sites still using `NEXT_PUBLIC_APP_URL` (Twilio callbacks, cron routes)
- [ ] `/api/admin/health-check` cron route that fails-loud on firestoreRest auth misconfiguration (catches Bug #14 class within minutes)
- [ ] Document the dev/prod environment matrix in `docs/DEVELOPMENT.md`

### Backlog (pre-launch, not gating)
- [ ] **Test account teardown before outreach** — delete Jarius Johnson + JTest1 + JTest2 + other test accounts from yardsync-41886 + yardsync-dev Firestore + Firebase Auth + Stripe customers. Refund the $39 sub + $1 invoice charges on Jay's real card. Do BEFORE real signups start landing.
- [ ] Wire payment page (`/pay/[paymentIntentId]`) to display contractor's `logoUrl` (trust signal — client sees they're paying the right person) with YardSync as primary brand
- [ ] Tighten Twilio status-callback signature verification from soft-mode to hard-reject (once a successful verification appears in Vercel logs)
- [ ] Verify logo upload UX on Settings live (next signup test)
- [ ] Post-Twilio approval: re-run AI draft 5-sample eval with the new STOP rule (expect 170–200 char outputs)
- [ ] Post-Twilio approval: add `Reply STOP to opt out. – YardSync` presence assertion to AI draft eval suite
- [ ] LangContext → Firestore sync for `preferredLanguage` (ES notifications)
- [ ] Admin dashboard overhaul PR 3: CSV rebuild + email digest queue + mobile handling
- [ ] Sweep remaining dead Square/quarterly inline walkers from admin dashboard
- [ ] `firestoreRest.js` line 22: remove `admin@fanbasetickets.net` fallback, fail loudly instead
- [ ] Email invoice delivery smoke test (Connect-complete account + email-only client)
- [ ] **Bulk test-user cleanup (deferred)** — Firestore docs matching `@yardsyncdemo.com`, `scenarioa`, `protest`, `testflash`, `yardsynctest`, `@test.com` (except `rub@test.com` + `scals@test.com`). Blocked on either (a) refreshing `FIREBASE_ADMIN_PASSWORD` in `.env.local` from Vercel, OR (b) running `gcloud auth print-access-token` interactively.
- [ ] Delete `jay+scenarioa3@fanbasetickets.net` from Firestore + Firebase Auth (same blocker as bulk cleanup — do via Firebase Console or unblock per above)
- [ ] Lawyer review of ToS Section 6 (Early Adopter Pricing Lock) before any volume marketing
- [ ] Fix AI drafter Spanish prompt to use Spanish STOP line (cosmetic, A2P compliant either way)
- [ ] **Settings tab refactor** — page now has ~7 sections (Profile / Language / Card / SMS / Payment / Subscription / Stripe Connect / Volume Rewards) and is too long to scroll. Convert to top tabs (recommend 4 tabs: Profile · Card · SMS · Billing) with `?tab=` URL param so existing deep links (post-signup, Connect onboarding, "manage subscription" toasts) can target the right tab. Don't bundle with feature work — this is its own PR. Considered alternative was collapsible sections (faster ship) but tabs scale better.
