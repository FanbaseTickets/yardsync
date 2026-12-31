'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useAuth } from '@/context/AuthContext'
import { formatCents } from '@/lib/fee'
import { collection, getDocs, doc, updateDoc, addDoc, serverTimestamp } from 'firebase/firestore'
import { db } from '@/lib/firebase'
import {
  Shield, LogOut, Users, DollarSign,
  TrendingUp, AlertCircle, RefreshCw,
  ChevronDown, ChevronUp, CheckCircle, Plus, Calendar, Download, Clock,
  CreditCard, AlertOctagon, Zap, Mail, FileSpreadsheet, Send, Settings
} from 'lucide-react'
import toast from 'react-hot-toast'
import { fmt as format } from '@/lib/date'

function splitInvoice(inv) {
  // Direct charges (current model): the platform's take = netToPlatform, which
  // the webhook now writes as the FULL application fee (Stripe's processing fee
  // is borne by the contractor, not us). The contractor's net is the total
  // minus our 5.5% AND minus the Stripe fee they pay. See
  // docs/DIRECT_CHARGES_AND_RECEIPTS.md.
  if (typeof inv.netToPlatform === 'number' && typeof inv.totalCents === 'number') {
    const fees     = inv.netToPlatform
    const gardener = (inv.totalCents || 0) - (inv.applicationFee || 0) - (inv.stripeProcessingFee || 0)
    return { fees, gardener }
  }
  // Modern destination-charge invoices (post 2026-04) write applicationFee
  // and totalCents directly on the invoice doc. Gross fee, not net.
  if (typeof inv.applicationFee === 'number' && typeof inv.totalCents === 'number') {
    const fees     = inv.applicationFee
    const gardener = (inv.totalCents || 0) - fees
    return { fees, gardener }
  }
  // Legacy invoices (manual fee line items from the old quarterly-billing flow)
  // — kept as a fallback so historical dashboard numbers don't move.
  const feeLines  = inv.lineItems?.filter(l => l.category === 'fee')  || []
  const baseLines = inv.lineItems?.filter(l => l.category !== 'fee') || []
  const fees      = feeLines.reduce((s, l)  => s + (l.amountCents || 0), 0)
  const gardener  = baseLines.reduce((s, l) => s + (l.amountCents || 0), 0)
  return { fees, gardener }
}

function getAgeDays(inv) {
  const created = inv.createdAt?.toDate?.() || new Date(inv.createdAt)
  return Math.floor((Date.now() - created.getTime()) / (1000 * 60 * 60 * 24))
}

function AgeBadge({ days }) {
  if (days < 30) return <span className="text-[10px] bg-green-900/50 text-green-400 px-1.5 py-0.5 rounded-full font-medium">{days}d</span>
  if (days < 60) return <span className="text-[10px] bg-yellow-900/50 text-yellow-400 px-1.5 py-0.5 rounded-full font-medium">{days}d</span>
  return <span className="text-[10px] bg-red-900/50 text-red-400 px-1.5 py-0.5 rounded-full font-medium">{days}d overdue</span>
}

export default function AdminDashboard() {
  const { user, loading, signOut } = useAuth()
  const router = useRouter()

  const [gardeners,       setGardeners]       = useState([])
  const [gardenerFilter,  setGardenerFilter]  = useState('all')
  const [allInvoicesRaw,  setAllInvoicesRaw]  = useState([])
  const [dataLoading, setDataLoading] = useState(true)
  const [expanded,    setExpanded]    = useState(null)
  const [refreshing,  setRefreshing]  = useState(false)

  useEffect(() => {
    if (loading) return
    if (!user) { router.replace('/admin'); return }
    if (user.email !== process.env.NEXT_PUBLIC_ADMIN_EMAIL) {
      toast.error('Not authorized')
      router.replace('/login')
      return
    }
    loadData()
  }, [user, loading])

  const [actionModal,    setActionModal]    = useState(null)
  const [actionGardener, setActionGardener] = useState(null)
  const [actionForm,     setActionForm]     = useState({})
  const [actionLoading,  setActionLoading]  = useState(false)
  const [setupTarget,    setSetupTarget]    = useState(null)
  const [setupNotes,     setSetupNotes]     = useState('')
  const [setupSaving,    setSetupSaving]    = useState(false)

  async function loadData() {
    setDataLoading(true)
    try {
      const [usersSnap, invoicesSnap, clientsSnap] = await Promise.all([
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'invoices')),
        getDocs(collection(db, 'clients')),
      ])

      const allInvoices = invoicesSnap.docs.map(d => ({ id: d.id, ...d.data() }))
      const allClients  = clientsSnap.docs.map(d => ({ id: d.id, ...d.data() }))
      const now         = new Date()

      setAllInvoicesRaw(allInvoices)

      const adminEmail = process.env.NEXT_PUBLIC_ADMIN_EMAIL
      const gardenerMap = Object.fromEntries(
        usersSnap.docs
          .filter(d => d.data().email !== adminEmail)
          .map(d => [d.id, { id: d.id, ...d.data() }])
      )

      const gardenerList = usersSnap.docs
        // Exclude the admin's own user doc — they're not a gardener, just an
        // operator who happens to have a Firebase Auth account. Including
        // them inflated the "of N total" count and showed up as a row with
        // "Sub: Inactive" in the gardener list.
        .filter(d => d.data().email !== adminEmail)
        .map(d => {
        const g         = { id: d.id, ...d.data() }
        const gInvoices = allInvoices.filter(inv => inv.gardenerUid === d.id)
        const gClients  = allClients.filter(c => c.gardenerUid === d.id)

        const allTimeTotals = gInvoices.reduce((acc, inv) => {
          const { fees, gardener } = splitInvoice(inv)
          acc.fees     += fees
          acc.gardener += gardener
          acc.total    += (inv.totalCents || 0)
          return acc
        }, { fees: 0, gardener: 0, total: 0 })

        const thisMonthInvoices = gInvoices.filter(inv => {
          const d2 = inv.createdAt?.toDate?.() || new Date(inv.createdAt)
          return d2.getMonth() === now.getMonth() && d2.getFullYear() === now.getFullYear()
        })
        const thisMonthTotals = thisMonthInvoices.reduce((acc, inv) => {
          const { fees, gardener } = splitInvoice(inv)
          acc.fees     += fees
          acc.gardener += gardener
          acc.total    += (inv.totalCents || 0)
          return acc
        }, { fees: 0, gardener: 0, total: 0 })

        const recentInvoices = [...gInvoices]
          .sort((a, b) => {
            const da  = a.createdAt?.toDate?.() || new Date(a.createdAt)
            const db2 = b.createdAt?.toDate?.() || new Date(b.createdAt)
            return db2 - da
          })
          .slice(0, 5)

        const outstandingTotal = gInvoices
          .filter(inv => inv.status !== 'paid')
          .reduce((s, inv) => s + (inv.totalCents || 0), 0)

        return {
          ...g,
          invoiceCount:    gInvoices.length,
          activeClients:   gClients.filter(c => c.status === 'active').length,
          allClients:      gClients,
          allInvoices:     gInvoices,
          allTime:         allTimeTotals,
          thisMonth:       thisMonthTotals,
          recentInvoices,
          outstandingTotal,
        }
      })

      setGardeners(gardenerList)
    } catch (err) {
      console.error(err)
      toast.error('Could not load admin data')
    } finally {
      setDataLoading(false)
    }
  }

  async function handleMarkPaid(invoiceId) {
    try {
      await updateDoc(doc(db, 'invoices', invoiceId), {
        status: 'paid', updatedAt: new Date().toISOString(),
      })
      toast.success('Invoice marked as paid')
      loadData()
    } catch (err) {
      toast.error('Failed to mark paid')
    }
  }

  const [sendingTemplate, setSendingTemplate] = useState(false)

  async function handleSendTemplate() {
    if (!setupTarget?.email) { toast.error('No email on file for this contractor'); return }
    setSendingTemplate(true)
    try {
      const idToken = await user.getIdToken()
      const res = await fetch('/api/admin/send-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
        body: JSON.stringify({ email: setupTarget.email, name: setupTarget.name }),
      })
      if (!res.ok) throw new Error('Send failed')
      toast.success(`Template sent to ${setupTarget.email}`)
      setSetupTarget(null)
      setSetupNotes('')
    } catch {
      toast.error('Failed to send template')
    } finally {
      setSendingTemplate(false)
    }
  }

  async function handleMarkSetupContacted() {
    if (!setupTarget) return
    setSetupSaving(true)
    try {
      await updateDoc(doc(db, 'users', setupTarget.id), {
        setupContacted: true,
        setupContactedAt: new Date().toISOString(),
        setupNotes: setupNotes,
      })
      toast.success(`${setupTarget.name || 'Gardener'} marked as contacted`)
      setSetupTarget(null)
      setSetupNotes('')
      loadData()
    } catch {
      toast.error('Failed to update')
    } finally {
      setSetupSaving(false)
    }
  }

  async function handleAddClient() {
    if (!actionForm.name || !actionForm.phone) { toast.error('Name and phone are required'); return }
    setActionLoading(true)
    try {
      await addDoc(collection(db, 'clients'), {
        ...actionForm,
        gardenerUid: actionGardener.id,
        status: 'active',
        packageType: 'monthly',
        basePriceCents: 0,
        packageLabel: 'Unassigned',
        recurrence: 'monthly',
        billingMode: 'upfront',
        language: 'en',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      toast.success(`Client added for ${actionGardener.name}`)
      setActionModal(null); setActionForm({}); loadData()
    } catch (err) {
      toast.error('Failed to add client')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleAddSchedule() {
    if (!actionForm.clientName || !actionForm.serviceDate) { toast.error('Client name and date are required'); return }
    setActionLoading(true)
    try {
      await addDoc(collection(db, 'schedules'), {
        ...actionForm, gardenerUid: actionGardener.id,
        status: 'scheduled', smsSent: false,
        isWalkIn: !actionForm.clientId, isRecurring: false,
        createdAt: serverTimestamp(),
      })
      toast.success(`Schedule added for ${actionGardener.name}`)
      setActionModal(null); setActionForm({}); loadData()
    } catch (err) {
      toast.error('Failed to add schedule')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleRefresh() {
    setRefreshing(true)
    await loadData()
    setRefreshing(false)
    toast.success('Data refreshed')
  }

  async function handleSignOut() {
    await signOut()
    router.replace('/admin')
  }

  // ── CSV Export ──────────────────────────────────────────────────────────
  function handleExportCSV() {
    const gardenerMap = Object.fromEntries(gardeners.map(g => [g.id, g]))
    const now = new Date()
    const rows = [['Date', 'Gardener Name', 'Client Name', 'Client Paid', 'Gardener Kept', 'YardSync Fee', 'Status']]

    allInvoicesRaw
      .sort((a, b) => {
        const da = a.createdAt?.toDate?.() || new Date(a.createdAt)
        const db2 = b.createdAt?.toDate?.() || new Date(b.createdAt)
        return db2 - da
      })
      .forEach(inv => {
        const invDate = inv.createdAt?.toDate?.() || new Date(inv.createdAt)
        const g = gardenerMap[inv.gardenerUid]
        const { fees, gardener } = splitInvoice(inv)
        rows.push([
          format(invDate, 'yyyy-MM-dd'),
          (g?.name || g?.email || 'Unknown').replace(/,/g, ''),
          (inv.clientName || 'Unknown').replace(/,/g, ''),
          `$${((inv.totalCents || 0) / 100).toFixed(2)}`,
          `$${(gardener / 100).toFixed(2)}`,
          `$${(fees / 100).toFixed(2)}`,
          inv.status || 'sent',
        ])
      })

    const csv = rows.map(r => r.join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `yardsync-fees-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getFullYear()}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success(`Exported ${rows.length - 1} invoices to CSV`)
  }

  // ── Aggregate computed values ──────────────────────────────────────────
  const totalMyRevenue     = gardeners.reduce((s, g) => s + g.allTime.fees, 0)
  const totalGardenerGross = gardeners.reduce((s, g) => s + g.allTime.gardener, 0)

  const now = new Date()
  const isThisMonth = inv => {
    const d = inv.createdAt?.toDate?.() || new Date(inv.createdAt)
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
  }

  // My Cut This Month — realized (paid) vs committed (created this month, unpaid)
  const thisMonthMyCutRealized = allInvoicesRaw
    .filter(inv => inv.status === 'paid' && isThisMonth(inv))
    .reduce((s, inv) => s + splitInvoice(inv).fees, 0)
  const thisMonthMyCutCommitted = allInvoicesRaw
    .filter(inv => inv.status !== 'paid' && isThisMonth(inv))
    .reduce((s, inv) => s + splitInvoice(inv).fees, 0)

  // Collected This Month — realized (paid) vs committed (created, unpaid)
  const thisMonthCollectedRealized = allInvoicesRaw
    .filter(inv => inv.status === 'paid' && isThisMonth(inv))
    .reduce((s, inv) => s + (inv.totalCents || 0), 0)
  const thisMonthCollectedCommitted = allInvoicesRaw
    .filter(inv => inv.status !== 'paid' && isThisMonth(inv))
    .reduce((s, inv) => s + (inv.totalCents || 0), 0)

  // Active Contractors / Active Clients
  const ACTIVE_SUB = new Set(['active', 'trialing', 'past_due'])
  const activeContractorCount = gardeners.filter(g => ACTIVE_SUB.has(g.subscriptionStatus)).length
  const totalActiveClients = gardeners.reduce((s, g) => s + (g.activeClients || 0), 0)

  // Subscription Mix (PR 1: monthly + annual only)
  const subMonthlyCount = gardeners.filter(g =>
    ACTIVE_SUB.has(g.subscriptionStatus) && g.subscriptionPlan === 'monthly'
  ).length
  const subAnnualCount = gardeners.filter(g =>
    ACTIVE_SUB.has(g.subscriptionStatus) && g.subscriptionPlan === 'annual'
  ).length
  // MRR in cents. Annual $390/yr = $32.50/mo amortized = 3250 cents.
  const subMRRCents = (subMonthlyCount * 3900) + (subAnnualCount * 3250)

  // Pro Setup Pending
  const proSetupPendingCount = gardeners.filter(g => g.setupFeePaid && !g.setupContacted).length

  // Attention panel items (priority: connect disabled, past_due, canceled 30d, going dark)
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000
  const attentionItems = []
  gardeners.forEach(g => {
    if (g.connectStatus === 'disabled') {
      attentionItems.push({ gardenerId: g.id, name: g.name || g.email, reason: 'Connect disabled', tone: 'red' })
      return
    }
    if (g.subscriptionStatus === 'past_due') {
      attentionItems.push({ gardenerId: g.id, name: g.name || g.email, reason: 'Payment past due', tone: 'red' })
      return
    }
    if (g.subscriptionCanceledAt) {
      const canceled = new Date(g.subscriptionCanceledAt).getTime()
      if (!isNaN(canceled) && (Date.now() - canceled) <= THIRTY_DAYS_MS) {
        attentionItems.push({ gardenerId: g.id, name: g.name || g.email, reason: 'Canceled <30d ago', tone: 'amber' })
        return
      }
    }
    // Going dark: >0 invoices in days 31-60 prior AND 0 invoices in last 30 days
    const last30Count = g.allInvoices.filter(inv => {
      const d = inv.createdAt?.toDate?.() || new Date(inv.createdAt)
      return (Date.now() - d.getTime()) <= THIRTY_DAYS_MS
    }).length
    const prior30Count = g.allInvoices.filter(inv => {
      const d = inv.createdAt?.toDate?.() || new Date(inv.createdAt)
      const age = Date.now() - d.getTime()
      return age > THIRTY_DAYS_MS && age <= (2 * THIRTY_DAYS_MS)
    }).length
    if (prior30Count > 0 && last30Count === 0) {
      attentionItems.push({ gardenerId: g.id, name: g.name || g.email, reason: 'Going dark', tone: 'amber' })
    }
  })

  if (loading || dataLoading) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
          <p className="text-gray-400 text-sm">Loading platform data...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white">

      {/* Header */}
      <div className="bg-gray-900 border-b border-gray-800 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center">
              <Shield size={16} className="text-white" />
            </div>
            <div>
              <h1 className="text-[16px] font-bold text-white">YardSync Admin</h1>
              <p className="text-[11px] text-gray-400">JNew Technologies · Platform Overview</p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <Link
              href="/admin/settings"
              className="flex items-center gap-1.5 text-[12px] text-gray-400 hover:text-white transition-colors"
            >
              <Settings size={13} />
              Settings
            </Link>
            <button
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 text-[12px] text-gray-400 hover:text-white transition-colors"
            >
              <Download size={13} />
              Export CSV
            </button>
            <button
              onClick={handleRefresh}
              className="flex items-center gap-1.5 text-[12px] text-gray-400 hover:text-white transition-colors"
            >
              <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
              Refresh
            </button>
            <button
              onClick={handleSignOut}
              className="flex items-center gap-1.5 text-[12px] text-gray-400 hover:text-red-400 transition-colors"
            >
              <LogOut size={13} />
              Sign out
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-6 py-8 space-y-8">

        {/* Stripe Requirements — contractors flagged by Stripe for KYC info.
            Surfaces account.updated webhook data so Jay can proactively
            send remediation links instead of contractors discovering
            blocked payouts only when their money stops flowing. */}
        <StripeRequirementsWidget gardeners={gardeners} user={user} />

        {/* New connected accounts whose payouts wait for a review */}
        <PayoutHoldWidget gardeners={gardeners} user={user} onChanged={loadData} />

        {/* Pending Pro Setups — alert widget */}
        {(() => {
          const pending = gardeners.filter(g => g.setupFeePaid && !g.setupContacted)
          if (pending.length === 0) return null
          const mostRecent = [...pending].sort((a, b) => {
            const da = new Date(a.setupPaidAt || 0).getTime()
            const db = new Date(b.setupPaidAt || 0).getTime()
            return db - da
          })[0]
          const recentDate = mostRecent?.setupPaidAt
            ? new Date(mostRecent.setupPaidAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
            : ''
          return (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-5 animate-pulse-once">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-amber-500/20 flex items-center justify-center flex-shrink-0">
                  <Zap size={22} className="text-amber-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-[16px] font-bold text-amber-300">
                      {pending.length} Pro Setup{pending.length === 1 ? '' : 's'} pending onboarding
                    </p>
                    <span className="text-[10px] bg-amber-500/30 text-amber-200 px-2 py-0.5 rounded-full font-bold uppercase tracking-wide">
                      Action needed
                    </span>
                  </div>
                  <p className="text-[12px] text-amber-200/80 mt-1">
                    Most recent: <strong>{mostRecent?.name || 'Unknown'}</strong>{mostRecent?.email ? ` (${mostRecent.email})` : ''} · {recentDate}
                  </p>
                  <div className="mt-3 space-y-1.5">
                    {pending.slice(0, 5).map(g => (
                      <button
                        key={g.id}
                        onClick={() => { setSetupTarget(g); setSetupNotes(g.setupNotes || '') }}
                        className="w-full flex items-center justify-between text-left bg-amber-500/5 hover:bg-amber-500/15 border border-amber-500/20 rounded-lg px-3 py-2 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold text-white truncate">{g.name || 'Unknown'}</p>
                          <p className="text-[11px] text-amber-200/60 truncate">{g.email || g.businessName || g.id}</p>
                        </div>
                        <span className="text-[11px] text-amber-300 font-medium flex-shrink-0 ml-3">Mark contacted →</span>
                      </button>
                    ))}
                    {pending.length > 5 && (
                      <p className="text-[11px] text-amber-200/60 text-center pt-1">
                        +{pending.length - 5} more in the gardener list below
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )
        })()}

        {/* Top-line — 6 cards in 2x3 */}
        <div>
          <p className="text-[11px] font-medium text-gray-500 uppercase tracking-widest mb-4">
            Platform Overview · {format(new Date(), 'MMMM yyyy')}
          </p>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {/* 1. My Cut This Month */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
              <TrendingUp size={16} className="text-brand-400 mb-2" />
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">My Cut This Month</p>
              <p className="text-[20px] font-bold text-brand-400 mt-0.5">{formatCents(thisMonthMyCutRealized)}</p>
              <p className="text-[10px] text-gray-600 mt-0.5">
                {thisMonthMyCutCommitted > 0
                  ? `+${formatCents(thisMonthMyCutCommitted)} committed pending payment`
                  : 'realized (paid invoices)'}
              </p>
            </div>
            {/* 2. Collected This Month */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
              <DollarSign size={16} className="text-green-400 mb-2" />
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">Collected This Month</p>
              <p className="text-[20px] font-bold text-green-400 mt-0.5">{formatCents(thisMonthCollectedRealized)}</p>
              <p className="text-[10px] text-gray-600 mt-0.5">
                {thisMonthCollectedCommitted > 0
                  ? `+${formatCents(thisMonthCollectedCommitted)} committed pending payment`
                  : 'realized (paid invoices)'}
              </p>
            </div>
            {/* 3. Active Contractors */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
              <Users size={16} className="text-blue-400 mb-2" />
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">Active Contractors</p>
              <p className="text-[20px] font-bold text-white mt-0.5">{activeContractorCount}</p>
              <p className="text-[10px] text-gray-600 mt-0.5">of {gardeners.length} total</p>
            </div>
            {/* 4. Active Clients */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
              <Users size={16} className="text-gray-400 mb-2" />
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">Active Clients</p>
              <p className="text-[20px] font-bold text-white mt-0.5">{totalActiveClients}</p>
              <p className="text-[10px] text-gray-600 mt-0.5">across all contractors</p>
            </div>
            {/* 5. Subscription Mix */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
              <CreditCard size={16} className="text-brand-400 mb-2" />
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">Subscription Mix</p>
              <p className="text-[20px] font-bold text-brand-400 mt-0.5">{formatCents(subMRRCents)}/mo</p>
              <div className="mt-2 space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-gray-400">Full Monthly</span>
                  <span className="text-white font-medium">{subMonthlyCount} · {formatCents(subMonthlyCount * 3900)}/mo</span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-gray-400">Full Annual</span>
                  <span className="text-white font-medium">{subAnnualCount} · {formatCents(subAnnualCount * 3250)}/mo</span>
                </div>
              </div>
            </div>
            {/* 6. Pro Setup Pending */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
              <Zap size={16} className="text-amber-400 mb-2" />
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">Pro Setup Pending</p>
              <p className="text-[20px] font-bold text-amber-400 mt-0.5">{proSetupPendingCount}</p>
              <p className="text-[10px] text-gray-600 mt-0.5">
                {proSetupPendingCount > 0 ? 'needs onboarding' : 'all caught up'}
              </p>
            </div>
          </div>
        </div>

        {/* Attention panel — renders only when populated */}
        {attentionItems.length > 0 && (
          <div>
            <p className="text-[11px] font-medium text-gray-500 uppercase tracking-widest mb-3">
              Attention Needed
            </p>
            <div className="bg-gray-900 border border-gray-800 rounded-2xl divide-y divide-gray-800">
              {attentionItems.map((item, i) => (
                <button
                  key={`${item.gardenerId}-${i}`}
                  onClick={() => setExpanded(item.gardenerId)}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-gray-800/50 transition-colors text-left"
                >
                  <div className="flex items-center gap-3">
                    <AlertOctagon size={14} className={item.tone === 'red' ? 'text-red-400' : 'text-amber-400'} />
                    <p className="text-[13px] font-medium text-white">{item.name}</p>
                  </div>
                  <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                    item.tone === 'red'
                      ? 'bg-red-900/40 text-red-400'
                      : 'bg-amber-900/40 text-amber-400'
                  }`}>
                    {item.reason}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Gardeners list */}
        <div>
          <p className="text-[11px] font-medium text-gray-500 uppercase tracking-widest mb-3">
            Gardeners ({gardeners.length})
          </p>

          {/* Filter chips */}
          <div className="flex gap-2 mb-4 overflow-x-auto pb-1">
            {[
              { id: 'all',              label: 'All' },
              { id: 'connect_complete', label: 'Connect-complete' },
              { id: 'needs_connect',    label: 'Needs Connect' },
              { id: 'no_invoices',      label: 'No invoices yet' },
              { id: 'top_earners',      label: 'Top earners' },
            ].map(chip => {
              const active = gardenerFilter === chip.id
              return (
                <button
                  key={chip.id}
                  onClick={() => setGardenerFilter(chip.id)}
                  className={`px-3 h-8 rounded-full text-[12px] font-medium whitespace-nowrap transition-colors border ${
                    active
                      ? 'bg-brand-500 text-white border-brand-500'
                      : 'bg-gray-900 text-gray-300 border-gray-800 hover:border-gray-700'
                  }`}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>

          {gardeners.length === 0 ? (
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-12 text-center">
              <Users size={32} className="text-gray-600 mx-auto mb-3" />
              <p className="text-gray-400">No gardeners on the platform yet</p>
            </div>
          ) : (
            <div className="space-y-3">
              {(() => {
                const filtered = gardeners.filter(g => {
                  if (gardenerFilter === 'connect_complete') return !!g.stripeAccountId
                  if (gardenerFilter === 'needs_connect')    return !g.stripeAccountId
                  if (gardenerFilter === 'no_invoices')      return (g.invoiceCount || 0) === 0
                  if (gardenerFilter === 'top_earners') {
                    const topIds = new Set(
                      [...gardeners]
                        .sort((a, b) => (b.allTime?.total || 0) - (a.allTime?.total || 0))
                        .slice(0, 5)
                        .map(x => x.id)
                    )
                    return topIds.has(g.id)
                  }
                  return true
                })
                const sorted = [...filtered].sort((a, b) => {
                  if (gardenerFilter === 'top_earners') {
                    return (b.allTime?.total || 0) - (a.allTime?.total || 0)
                  }
                  return (b.activeClients || 0) - (a.activeClients || 0)
                })
                return sorted.map(g => {
                  const isExpanded = expanded === g.id
                  const joinDate   = g.createdAt?.toDate?.()
                  return (
                    <div key={g.id} className="bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden">

                      <button
                        onClick={() => setExpanded(isExpanded ? null : g.id)}
                        className="w-full p-5 flex items-center gap-4 hover:bg-gray-800/50 transition-colors"
                      >
                        <div className="w-10 h-10 rounded-full bg-brand-900 flex items-center justify-center text-brand-300 font-bold text-[13px] flex-shrink-0">
                          {g.name?.split(' ').map(n => n[0]).join('').toUpperCase().slice(0,2) || '??'}
                        </div>
                        <div className="flex-1 min-w-0 text-left">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-[14px] font-semibold text-white truncate">{g.name || 'Unknown'}</p>
                            {(() => {
                              const isActive = ACTIVE_SUB.has(g.subscriptionStatus)
                              if (!isActive) {
                                return <span className="inline-flex items-center text-[10px] bg-gray-700 text-gray-300 px-2 py-0.5 rounded-full font-medium">Sub: Inactive</span>
                              }
                              if (g.subscriptionPlan === 'monthly') {
                                return <span className="inline-flex items-center text-[10px] bg-brand-900/50 text-brand-300 px-2 py-0.5 rounded-full font-medium">Sub: Monthly</span>
                              }
                              if (g.subscriptionPlan === 'annual') {
                                return <span className="inline-flex items-center text-[10px] bg-brand-900/50 text-brand-300 px-2 py-0.5 rounded-full font-medium">Sub: Annual</span>
                              }
                              return <span className="inline-flex items-center text-[10px] bg-gray-700 text-gray-300 px-2 py-0.5 rounded-full font-medium">Sub: Other</span>
                            })()}
                            {g.setupFeePaid && !g.setupContacted && (
                              <span
                                onClick={e => { e.stopPropagation(); setSetupTarget(g); setSetupNotes(g.setupNotes || '') }}
                                className="inline-flex items-center gap-1 text-[10px] bg-amber-500/20 text-amber-400 px-2 py-0.5 rounded-full font-semibold animate-pulse cursor-pointer hover:bg-amber-500/30 transition-colors"
                              >
                                <Zap size={10} /> Setup Needed
                              </span>
                            )}
                          </div>
                          <p className="text-[12px] text-gray-400 truncate">{g.businessName || g.email}</p>
                        </div>
                        <div className="hidden md:flex items-center gap-6 flex-shrink-0">
                          <div className="text-right">
                            <p className="text-[10px] text-gray-500">Clients</p>
                            <p className="text-[13px] font-semibold text-white">{g.activeClients}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] text-gray-500">Gardener grossed</p>
                            <p className="text-[13px] font-semibold text-gray-300">{formatCents(g.allTime.gardener)}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] text-gray-500">My cut (month)</p>
                            <p className="text-[13px] font-semibold text-green-400">{formatCents(g.thisMonth.fees)}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] text-gray-500">My cut (total)</p>
                            <p className="text-[13px] font-semibold text-brand-400">{formatCents(g.allTime.fees)}</p>
                          </div>
                        </div>
                        <div className="flex md:hidden items-center gap-3 flex-shrink-0">
                          <div className="text-right">
                            <p className="text-[10px] text-gray-500">Their gross</p>
                            <p className="text-[12px] font-semibold text-gray-300">{formatCents(g.allTime.gardener)}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] text-gray-500">My cut</p>
                            <p className="text-[12px] font-semibold text-brand-400">{formatCents(g.allTime.fees)}</p>
                          </div>
                        </div>
                        {isExpanded
                          ? <ChevronUp size={16} className="text-gray-500 flex-shrink-0 ml-2" />
                          : <ChevronDown size={16} className="text-gray-500 flex-shrink-0 ml-2" />
                        }
                      </button>

                      {isExpanded && (
                        <div className="border-t border-gray-800 px-5 pb-5">
                          <div className="mt-4 mb-4 grid grid-cols-2 gap-3">
                            <div className="bg-gray-800 rounded-xl p-4">
                              <p className="text-[11px] text-gray-500 uppercase tracking-wide mb-1">Gardener earned this month</p>
                              <p className="text-[22px] font-bold text-gray-200">{formatCents(g.thisMonth.gardener)}</p>
                              <p className="text-[11px] text-gray-500 mt-1">from client invoices</p>
                            </div>
                            <div className="bg-amber-950/40 border border-amber-800/40 rounded-xl p-4">
                              <p className="text-[11px] text-amber-500 uppercase tracking-wide mb-1">My cut this month</p>
                              <p className="text-[22px] font-bold text-amber-400">{formatCents(g.thisMonth.fees)}</p>
                              <p className="text-[11px] text-amber-700 mt-1">outstanding to collect</p>
                            </div>
                          </div>

                          {/* Per-contractor P&L — gross → minus Stripe → net invoice cut,
                              plus their subscription, = my net profit this month. Based on
                              PAID invoices this month (where Stripe fees are actually taken). */}
                          {(() => {
                            const now = new Date()
                            const inMonth = inv => {
                              const d = inv.createdAt?.toDate?.() || new Date(inv.createdAt || 0)
                              return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
                            }
                            const paid = g.allInvoices.filter(inv => inv.status === 'paid' && inMonth(inv))
                            const grossFee  = paid.reduce((s, inv) => s + (inv.applicationFee || 0), 0)
                            const stripeFee = paid.reduce((s, inv) => s + (typeof inv.stripeProcessingFee === 'number'
                              ? inv.stripeProcessingFee
                              : Math.max(0, (inv.applicationFee || 0) - (typeof inv.netToPlatform === 'number' ? inv.netToPlatform : (inv.applicationFee || 0)))), 0)
                            const netInvoice = grossFee - stripeFee

                            const isActive = ACTIVE_SUB.has(g.subscriptionStatus)
                            const rewardActive = (g.rewardStreak || 0) >= 2 && g.rewardTier && g.rewardTier !== 'base'
                            let subGross = 0
                            let planLabel = 'No active sub'
                            if (isActive) {
                              if (g.subscriptionPlan === 'annual') { subGross = 3250; planLabel = 'Annual (amortized)' }
                              else { subGross = 3900; planLabel = 'Monthly' }
                              if (rewardActive && g.rewardTier === 'free') { subGross = 0; planLabel += ' · free reward' }
                              else if (rewardActive && g.rewardTier === 'half') { subGross = Math.round(subGross * 0.5); planLabel += ' · 50% reward' }
                            }
                            const subStripe = subGross > 0 ? Math.round(subGross * 0.029) + (g.subscriptionPlan === 'annual' ? 3 : 30) : 0
                            const subNet = subGross - subStripe
                            const netProfit = netInvoice + subNet

                            const Row = ({ label, cents, neg = false, strong = false, muted = false }) => (
                              <div className="flex items-center justify-between py-1">
                                <span className={`text-[12px] ${muted ? 'text-gray-500' : strong ? 'text-gray-300 font-medium' : 'text-gray-400'}`}>{label}</span>
                                <span className={`text-[12px] tabular-nums ${neg ? 'text-red-400' : strong ? 'text-gray-200 font-semibold' : 'text-gray-300'}`}>
                                  {neg ? '−' : ''}{formatCents(Math.abs(cents))}
                                </span>
                              </div>
                            )

                            return (
                              <div className="mb-4 bg-gray-800 rounded-xl p-4">
                                <p className="text-[11px] text-gray-500 uppercase tracking-wide mb-2">Your economics — this month (paid)</p>
                                <Row label="Invoice cut (5.5%)" cents={grossFee} />
                                <Row label="− Stripe processing" cents={stripeFee} neg />
                                <Row label="= Net from invoices" cents={netInvoice} strong />
                                <div className="border-t border-gray-700 my-2" />
                                <Row label={`Subscription · ${planLabel}`} cents={subGross} />
                                <Row label="− Stripe on subscription (est.)" cents={subStripe} neg />
                                <Row label="= Net subscription" cents={subNet} strong />
                                <div className="border-t border-gray-700 my-2.5" />
                                <div className="flex items-center justify-between">
                                  <span className="text-[13px] font-semibold text-white">Net profit this month</span>
                                  <span className="text-[18px] font-bold text-green-400 tabular-nums">{netProfit < 0 ? '−' : ''}{formatCents(Math.abs(netProfit))}</span>
                                </div>
                                <p className="text-[10px] text-gray-600 mt-1.5">Invoice figures are exact from paid invoices; the Stripe-on-subscription line is an estimate (2.9% + $0.30).</p>
                              </div>
                            )
                          })()}

                          <div className="grid grid-cols-3 gap-3 mb-4">
                            <div className="bg-gray-800 rounded-xl p-3 text-center">
                              <p className="text-[16px] font-bold text-gray-200">{formatCents(g.allTime.gardener)}</p>
                              <p className="text-[11px] text-gray-400">Gardener all-time</p>
                            </div>
                            <div className="bg-gray-800 rounded-xl p-3 text-center">
                              <p className="text-[16px] font-bold text-brand-400">{formatCents(g.allTime.fees)}</p>
                              <p className="text-[11px] text-gray-400">My cut all-time</p>
                            </div>
                            <div className="bg-gray-800 rounded-xl p-3 text-center">
                              <p className="text-[16px] font-bold text-white">{g.invoiceCount}</p>
                              <p className="text-[11px] text-gray-400">Total invoices</p>
                            </div>
                          </div>

                          <div className="mb-4">
                            <p className="text-[11px] text-gray-500 uppercase tracking-wide mb-2">Outstanding</p>
                            <div className="bg-gray-800 rounded-xl p-3 flex items-center justify-between">
                              <div>
                                <p className="text-[16px] font-bold text-amber-400">{formatCents(g.outstandingTotal)}</p>
                                <p className="text-[11px] text-gray-500">
                                  {g.allInvoices.filter(inv => inv.status !== 'paid').length} unpaid invoice{g.allInvoices.filter(inv => inv.status !== 'paid').length !== 1 ? 's' : ''}
                                </p>
                              </div>
                              <Clock size={18} className="text-amber-400/60" />
                            </div>
                          </div>

                          <div className="mb-4">
                            <p className="text-[11px] text-gray-500 uppercase tracking-wide mb-2">Contact</p>
                            <p className="text-[13px] text-gray-300">{g.email}</p>
                            {g.phone && <p className="text-[13px] text-gray-300 mt-0.5">{g.phone}</p>}
                            {joinDate && (
                              <p className="text-[12px] text-gray-500 mt-1">
                                Joined {format(joinDate, 'MMMM d, yyyy')}
                              </p>
                            )}
                          </div>

                          <div className="mb-4 grid grid-cols-2 gap-2">
                            <button
                              onClick={() => { setActionGardener(g); setActionForm({}); setActionModal('addClient') }}
                              className="flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 text-white text-[13px] font-medium rounded-xl px-4 py-3 transition-colors"
                            >
                              <Plus size={14} /> Add Client
                            </button>
                            <button
                              onClick={() => { setActionGardener(g); setActionForm({}); setActionModal('addSchedule') }}
                              className="flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 text-white text-[13px] font-medium rounded-xl px-4 py-3 transition-colors"
                            >
                              <Calendar size={14} /> Add Schedule
                            </button>
                          </div>

                          {g.recentInvoices.length > 0 && (
                            <div>
                              <p className="text-[11px] text-gray-500 uppercase tracking-wide mb-2">Recent invoices</p>
                              <div className="space-y-2">
                                {g.recentInvoices.map(inv => {
                                  const invDate   = inv.createdAt?.toDate?.() || new Date(inv.createdAt)
                                  const { fees: feeAmt, gardener: baseAmt } = splitInvoice(inv)
                                  const ageDays   = inv.status !== 'paid' ? getAgeDays(inv) : null
                                  return (
                                    <div key={inv.id} className="bg-gray-800 rounded-xl px-4 py-3">
                                      <div className="flex items-center justify-between mb-1.5">
                                        <div className="flex items-center gap-2">
                                          <p className="text-[13px] text-white font-medium">{inv.clientName}</p>
                                          {ageDays !== null && <AgeBadge days={ageDays} />}
                                        </div>
                                        <div className="flex items-center gap-2">
                                          <p className="text-[12px] text-gray-400">{format(invDate, 'MMM d, yyyy')}</p>
                                          {inv.status !== 'paid' ? (
                                            <button
                                              onClick={() => handleMarkPaid(inv.id)}
                                              className="flex items-center gap-1 bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-medium rounded-lg px-2 py-1 transition-colors"
                                            >
                                              <CheckCircle size={11} /> Mark paid
                                            </button>
                                          ) : (
                                            <span className="text-[11px] text-green-400 font-medium">Paid</span>
                                          )}
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-4">
                                        <div>
                                          <p className="text-[10px] text-gray-500">Client paid</p>
                                          <p className="text-[13px] text-white font-medium">{formatCents(inv.totalCents || 0)}</p>
                                        </div>
                                        <div>
                                          <p className="text-[10px] text-gray-500">Gardener kept</p>
                                          <p className="text-[13px] text-gray-300">{formatCents(baseAmt)}</p>
                                        </div>
                                        <div>
                                          <p className="text-[10px] text-gray-500">My cut</p>
                                          <p className="text-[13px] text-brand-400 font-medium">+{formatCents(feeAmt)}</p>
                                        </div>
                                      </div>
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              })()}
            </div>
          )}
        </div>

      </div>

      {actionModal === 'addClient' && actionGardener && (
        <div className="fixed inset-0 bg-black/70 z-[60] flex items-center justify-center p-4">
          <div className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-md p-6">
            <p className="text-[16px] font-semibold text-white mb-1">Add Client</p>
            <p className="text-[12px] text-gray-400 mb-4">For {actionGardener.name || actionGardener.email}</p>
            <div className="space-y-3">
              <input placeholder="Client name *" value={actionForm.name || ''} onChange={e => setActionForm(f => ({...f, name: e.target.value}))} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white placeholder-gray-500 focus:outline-none focus:border-brand-500" />
              <input placeholder="Phone * — (210) 555-0100" value={actionForm.phone || ''} onChange={e => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 10)
                let formatted = digits
                if (digits.length > 6) formatted = `(${digits.slice(0,3)}) ${digits.slice(3,6)}-${digits.slice(6)}`
                else if (digits.length > 3) formatted = `(${digits.slice(0,3)}) ${digits.slice(3)}`
                else if (digits.length > 0) formatted = `(${digits}`
                setActionForm(f => ({...f, phone: formatted}))
              }} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white placeholder-gray-500 focus:outline-none focus:border-brand-500" />
              <input placeholder="Email" value={actionForm.email || ''} onChange={e => setActionForm(f => ({...f, email: e.target.value}))} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white placeholder-gray-500 focus:outline-none focus:border-brand-500" />
              <input placeholder="Address" value={actionForm.address || ''} onChange={e => setActionForm(f => ({...f, address: e.target.value}))} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white placeholder-gray-500 focus:outline-none focus:border-brand-500" />
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => { setActionModal(null); setActionForm({}) }} className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-[14px] font-medium rounded-xl py-3 transition-colors">Cancel</button>
              <button onClick={handleAddClient} disabled={actionLoading} className="flex-1 bg-brand-600 hover:bg-brand-700 text-white text-[14px] font-medium rounded-xl py-3 transition-colors disabled:opacity-50">{actionLoading ? 'Adding...' : 'Add Client'}</button>
            </div>
          </div>
        </div>
      )}

      {setupTarget && (
        <div className="fixed inset-0 bg-black/70 z-[60] flex items-center justify-center p-4">
          <div className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-md p-6">
            <div className="flex items-center gap-2 mb-1">
              <Zap size={16} className="text-amber-400" />
              <p className="text-[16px] font-semibold text-white">Setup Package — {setupTarget.name || 'Gardener'}</p>
            </div>
            <p className="text-[12px] text-gray-400 mb-4">Purchased the $99 setup package</p>
            <div className="space-y-3 mb-4">
              <div className="bg-gray-800 rounded-xl p-3 space-y-1.5">
                <div className="flex justify-between text-[13px]">
                  <span className="text-gray-400">Email</span>
                  <span className="text-white">{setupTarget.email || '—'}</span>
                </div>
                <div className="flex justify-between text-[13px]">
                  <span className="text-gray-400">Phone</span>
                  <span className="text-white">{setupTarget.phone || '—'}</span>
                </div>
                <div className="flex justify-between text-[13px]">
                  <span className="text-gray-400">Purchased</span>
                  <span className="text-white">{setupTarget.setupPaidAt ? new Date(setupTarget.setupPaidAt).toLocaleDateString() : '—'}</span>
                </div>
              </div>
              <div>
                <p className="text-[12px] text-gray-400 mb-1">Notes</p>
                <textarea
                  value={setupNotes}
                  onChange={e => setSetupNotes(e.target.value)}
                  rows={3}
                  placeholder="Add notes about the setup call..."
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white placeholder-gray-500 focus:outline-none focus:border-brand-500 resize-none"
                />
              </div>
            </div>
            <div className="mb-4">
              <p className="text-[12px] text-gray-400 mb-2">Client Onboarding</p>
              <div className="flex gap-2">
                <button
                  onClick={handleSendTemplate}
                  disabled={sendingTemplate || !setupTarget?.email}
                  className="flex-1 flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 text-white text-[13px] font-medium rounded-xl py-2.5 transition-colors border border-gray-700 disabled:opacity-50"
                >
                  <Mail size={14} />
                  {sendingTemplate ? 'Sending...' : 'Send template to client'}
                </button>
                <a
                  href="/YardSync_Client_Import_Template.xlsx"
                  download
                  className="flex-1 flex items-center justify-center gap-2 bg-gray-800 hover:bg-gray-700 text-white text-[13px] font-medium rounded-xl py-2.5 transition-colors border border-gray-700"
                >
                  <FileSpreadsheet size={14} />
                  Download template
                </a>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => { setSetupTarget(null); setSetupNotes('') }} className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-[14px] font-medium rounded-xl py-3 transition-colors">Cancel</button>
              <button onClick={handleMarkSetupContacted} disabled={setupSaving} className="flex-1 bg-green-600 hover:bg-green-700 text-white text-[14px] font-medium rounded-xl py-3 transition-colors disabled:opacity-50">{setupSaving ? 'Saving...' : 'Mark Contacted'}</button>
            </div>
          </div>
        </div>
      )}

      {actionModal === 'addSchedule' && actionGardener && (
        <div className="fixed inset-0 bg-black/70 z-[60] flex items-center justify-center p-4">
          <div className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-md p-6">
            <p className="text-[16px] font-semibold text-white mb-1">Add Schedule</p>
            <p className="text-[12px] text-gray-400 mb-4">For {actionGardener.name || actionGardener.email}</p>
            <div className="space-y-3">
              <select value={actionForm.clientId || ''} onChange={e => {
                const c = actionGardener.allClients.find(c => c.id === e.target.value)
                setActionForm(f => ({...f, clientId: e.target.value, clientName: c?.name || '', clientPhone: c?.phone || ''}))
              }} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white focus:outline-none focus:border-brand-500">
                <option value="">Select client (or walk-in)</option>
                {actionGardener.allClients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {!actionForm.clientId && (
                <input placeholder="Walk-in name *" value={actionForm.clientName || ''} onChange={e => setActionForm(f => ({...f, clientName: e.target.value}))} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white placeholder-gray-500 focus:outline-none focus:border-brand-500" />
              )}
              <input type="date" value={actionForm.serviceDate || ''} onChange={e => setActionForm(f => ({...f, serviceDate: e.target.value}))} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white focus:outline-none focus:border-brand-500" />
              <select value={actionForm.time || '9:00 AM'} onChange={e => setActionForm(f => ({...f, time: e.target.value}))} className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-[14px] text-white focus:outline-none focus:border-brand-500">
                {['6:00 AM','6:30 AM','7:00 AM','7:30 AM','8:00 AM','8:30 AM','9:00 AM','9:30 AM','10:00 AM','10:30 AM','11:00 AM','11:30 AM','12:00 PM','12:30 PM','1:00 PM','1:30 PM','2:00 PM','2:30 PM','3:00 PM','3:30 PM','4:00 PM','4:30 PM','5:00 PM','5:30 PM','6:00 PM','6:30 PM','7:00 PM'].map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => { setActionModal(null); setActionForm({}) }} className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-[14px] font-medium rounded-xl py-3 transition-colors">Cancel</button>
              <button onClick={handleAddSchedule} disabled={actionLoading} className="flex-1 bg-brand-600 hover:bg-brand-700 text-white text-[14px] font-medium rounded-xl py-3 transition-colors disabled:opacity-50">{actionLoading ? 'Adding...' : 'Add Schedule'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Surfaces contractors flagged by Stripe with outstanding KYC requirements
 * (currently_due or past_due — eventually_due is intentionally excluded
 * since it's non-blocking). Renders nothing when no contractors are flagged.
 *
 * "Send remediation link" calls /api/admin/send-stripe-remediation, which
 * generates a Stripe-hosted AccountLink for the contractor and notifies
 * them via SMS + email. Until this widget shipped, the only way to surface
 * KYC needs was to open the Stripe Dashboard manually and notice the
 * orange badge on the connected account.
 */
function StripeRequirementsWidget({ gardeners, user }) {
  const [sendingUid, setSendingUid] = useState(null)
  const [sentMap,    setSentMap]    = useState({})

  const flagged = gardeners.filter(g => {
    const due  = Array.isArray(g.stripeRequirementsCurrentlyDue) ? g.stripeRequirementsCurrentlyDue : []
    const past = Array.isArray(g.stripeRequirementsPastDue)      ? g.stripeRequirementsPastDue      : []
    return (due.length + past.length) > 0
  })

  if (flagged.length === 0) return null

  async function handleSendLink(gardener) {
    if (!user) return
    setSendingUid(gardener.id)
    try {
      const idToken = await user.getIdToken()
      const res = await fetch('/api/admin/send-stripe-remediation', {
        method:  'POST',
        headers: {
          'Content-Type':  'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        body: JSON.stringify({ contractorUid: gardener.id }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to send')
      const parts = []
      if (data.smsSent)   parts.push('SMS')
      if (data.emailSent) parts.push('email')
      const via = parts.length > 0 ? ` via ${parts.join(' + ')}` : ''
      toast.success(`Sent${via}`)
      setSentMap(m => ({ ...m, [gardener.id]: new Date().toISOString() }))
    } catch (err) {
      toast.error(err.message || 'Failed to send')
    } finally {
      setSendingUid(null)
    }
  }

  // Compact display: collapse the technical Stripe field paths into a
  // human-readable summary string (e.g. "Last 4 of SSN, Date of birth").
  function summarize(paths, lang = 'en') {
    if (!Array.isArray(paths) || paths.length === 0) return ''
    const labels = []
    const seen = new Set()
    for (const p of paths) {
      const groupKey =
        p.startsWith('individual.dob.')      ? 'dob' :
        p.startsWith('individual.address.')  ? 'address' :
        p === 'individual.first_name' || p === 'individual.last_name' ? 'name' :
        p === 'tos_acceptance.date' || p === 'tos_acceptance.ip' ? 'tos' :
        p
      if (seen.has(groupKey)) continue
      seen.add(groupKey)
      const labelMap = {
        'individual.ssn_last_4': 'Last 4 of SSN',
        'individual.id_number':  'SSN/Tax ID',
        'individual.phone':      'Phone',
        'individual.email':      'Email',
        'external_account':      'Bank account',
        dob:     'DOB',
        address: 'Address',
        name:    'Legal name',
        tos:     'ToS',
      }
      labels.push(labelMap[groupKey] || labelMap[p] || p)
    }
    return labels.join(', ')
  }

  return (
    <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-5">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-xl bg-red-500/20 flex items-center justify-center flex-shrink-0">
          <AlertOctagon size={22} className="text-red-400" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-[16px] font-bold text-red-300">
              {flagged.length} contractor{flagged.length === 1 ? '' : 's'} needs Stripe info
            </p>
            <span className="text-[10px] bg-red-500/30 text-red-200 px-2 py-0.5 rounded-full font-bold uppercase tracking-wide">
              Payouts at risk
            </span>
          </div>
          <p className="text-[12px] text-red-200/80 mt-1">
            Send a remediation link to keep their payouts flowing. Link is also delivered via SMS + email.
          </p>
          <div className="mt-3 space-y-1.5">
            {flagged.slice(0, 10).map(g => {
              const allPaths = [
                ...(g.stripeRequirementsCurrentlyDue || []),
                ...(g.stripeRequirementsPastDue || []),
              ]
              const summary = summarize(allPaths)
              const sentAt = sentMap[g.id]
              return (
                <div
                  key={g.id}
                  className="flex items-center justify-between bg-red-500/5 border border-red-500/20 rounded-lg px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-white truncate">{g.name || 'Unknown'}</p>
                    <p className="text-[11px] text-red-200/70 truncate">{summary || g.id}</p>
                    {sentAt && (
                      <p className="text-[10px] text-green-400/80 mt-0.5">
                        Sent {new Date(sentAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => handleSendLink(g)}
                    disabled={sendingUid === g.id}
                    className="ml-3 flex items-center gap-1.5 text-[12px] bg-red-500/30 hover:bg-red-500/50 text-red-100 font-semibold px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50 flex-shrink-0"
                  >
                    <Send size={12} />
                    {sendingUid === g.id ? 'Sending…' : (sentAt ? 'Resend' : 'Send link')}
                  </button>
                </div>
              )
            })}
            {flagged.length > 10 && (
              <p className="text-[11px] text-red-200/60 text-center pt-1">
                +{flagged.length - 10} more — full list in the contractor table below
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// Held = new connected account, payouts on a manual schedule until released.
// Accounts flagged at signup are listed too: they can't start Connect, so they
// never get a hold and would otherwise be invisible here.
function PayoutHoldWidget({ gardeners, user, onChanged }) {
  const [busyUid, setBusyUid] = useState(null)

  const flagsOf = g => [...(g.riskFlags || []), ...(g.signupFlags || [])]
  const rows = gardeners
    .filter(g => g.payoutHold?.status === 'held' || (!g.payoutHold && g.signupFlags?.length > 0))
    .sort((a, b) => flagsOf(b).length - flagsOf(a).length)

  if (rows.length === 0) return null
  const anyFlagged = rows.some(g => flagsOf(g).length > 0)

  async function handleAction(g, action) {
    const flags = flagsOf(g)
    if (action === 'release' && flags.length > 0
      && !window.confirm(`${g.businessName || g.name || g.email} has risk flags: ${flags.join(', ')}. Release payouts anyway?`)) return
    setBusyUid(g.id)
    try {
      const idToken = await user.getIdToken()
      const res = await fetch('/api/admin/payout-hold', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
        body:    JSON.stringify({ uid: g.id, action }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Update failed')
      toast.success(action === 'release' ? 'Payouts released (daily schedule)' : 'Payouts kept on hold')
      await onChanged()
    } catch (err) {
      toast.error(err.message || 'Update failed')
    } finally {
      setBusyUid(null)
    }
  }

  return (
    <div className={`border rounded-2xl p-5 ${anyFlagged ? 'bg-red-500/10 border-red-500/30' : 'bg-amber-500/10 border-amber-500/30'}`}>
      <div className="flex items-start gap-4">
        <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${anyFlagged ? 'bg-red-500/20' : 'bg-amber-500/20'}`}>
          <Shield size={22} className={anyFlagged ? 'text-red-400' : 'text-amber-400'} />
        </div>
        <div className="flex-1 min-w-0">
          <p className={`text-[16px] font-bold ${anyFlagged ? 'text-red-300' : 'text-amber-300'}`}>
            Payouts on hold ({rows.length})
          </p>
          <p className="text-[12px] text-gray-400 mt-1">
            New accounts can take payments, but nothing pays out until you release them.
          </p>
          <div className="mt-3 space-y-1.5">
            {rows.map(g => {
              const flags     = flagsOf(g)
              const paid      = g.allInvoices.filter(inv => inv.status === 'paid')
              const paidTotal = paid.reduce((s, inv) => s + (inv.totalCents || 0), 0)
              const signedUp  = g.freeUntilPaidSince || g.termsAcceptedAt
              return (
                <div
                  key={g.id}
                  className={`flex items-center justify-between gap-3 flex-wrap border rounded-lg px-3 py-2 ${flags.length > 0 ? 'bg-red-500/10 border-red-500/40' : 'bg-amber-500/5 border-amber-500/20'}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-white truncate">{g.businessName || g.name || 'Unknown'}</p>
                    <p className="text-[11px] text-gray-400 truncate">{g.email || g.id}</p>
                    <p className="text-[11px] text-gray-400">
                      Signed up {signedUp ? format(new Date(signedUp), 'MMM d, yyyy') : 'unknown'} · {g.invoiceCount} invoice{g.invoiceCount === 1 ? '' : 's'} · {formatCents(paidTotal)} paid
                    </p>
                    {flags.length > 0 && (
                      <p className="text-[11px] text-red-300 font-semibold mt-0.5">{flags.join(', ')}</p>
                    )}
                  </div>
                  {g.payoutHold ? (
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        onClick={() => handleAction(g, 'release')}
                        disabled={busyUid === g.id}
                        className="text-[12px] bg-brand-600 hover:bg-brand-500 text-white font-semibold px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                      >
                        Release
                      </button>
                      <button
                        onClick={() => handleAction(g, 'keep')}
                        disabled={busyUid === g.id}
                        className="text-[12px] bg-gray-800 hover:bg-gray-700 text-gray-200 font-semibold px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
                      >
                        Keep held
                      </button>
                    </div>
                  ) : (
                    <span className="text-[11px] text-gray-400 flex-shrink-0">No Stripe account</span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
