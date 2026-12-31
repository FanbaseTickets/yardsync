'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@/context/AuthContext'
import { useLang } from '@/context/LangContext'
import AppShell from '@/components/layout/AppShell'
import PageHeader from '@/components/layout/PageHeader'
import { Card, Button, Badge, Modal, Select, EmptyState, Skeleton, Input } from '@/components/ui'
import { getClients, getSchedules, addSchedule, updateSchedule, deleteSchedule, getServices, updateScheduleMaterials, saveInvoice, getClientInvoices, getMyCrews, getWorkerSchedules, getTeamMemberships } from '@/lib/db'
import { deleteAllClientSchedules } from '@/lib/db'
import { formatCents, grossUpForFees, calcApplicationFee, isFeeCapped } from '@/lib/fee'
import { badgePackageType } from '@/lib/clientBadge'
import { buildInvoiceSms } from '@/lib/invoiceSms'
import { postAuthed } from '@/lib/postAuthed'
import { smsLimitMessage } from '@/lib/smsLimitMessage'
import { validatePhone, formatPhone } from '@/lib/phone'
import PhoneInput from '@/components/ui/PhoneInput'
import {
  ChevronLeft, ChevronRight, ChevronDown, Plus, CalendarDays,
  Trash2, CheckCircle2, RefreshCw, AlertTriangle, Zap, DollarSign, Package, X, GripVertical, Route, CalendarClock, Navigation, Users
} from 'lucide-react'
import toast from 'react-hot-toast'

import { fmt } from '@/lib/date'
import { formatDateLocalized } from '@/lib/i18n'
function startOfMonth(date)  { return new Date(date.getFullYear(), date.getMonth(), 1) }
function endOfMonth(date)    { return new Date(date.getFullYear(), date.getMonth() + 1, 0) }
function eachDayOfInterval({ start, end }) {
  const days = []; const cur = new Date(start)
  while (cur <= end) { days.push(new Date(cur)); cur.setDate(cur.getDate() + 1) }
  return days
}
function isToday(date) {
  const t = new Date()
  return date.getFullYear() === t.getFullYear() && date.getMonth() === t.getMonth() && date.getDate() === t.getDate()
}
function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}
function addWeeks(date, n)  { const d = new Date(date); d.setDate(d.getDate() + n * 7); return d }
function addMonths(date, n) { const d = new Date(date); d.setMonth(d.getMonth() + n); return d }
function addDays(date, n)   { const d = new Date(date); d.setDate(d.getDate() + n); return d }

// Shared color palette for crew jobs (crews I work in) + team-member coloring
// (my jobs assigned to a member). A member's saved memberColor overrides the default.
const CREW_PALETTE = ['#6366f1', '#ec4899', '#f59e0b', '#0ea5e9', '#8b5cf6', '#ef4444', '#10b981', '#f97316']

const TIMES = [
  '6:00 AM','6:30 AM','7:00 AM','7:30 AM','8:00 AM','8:30 AM','9:00 AM','9:30 AM',
  '10:00 AM','10:30 AM','11:00 AM','11:30 AM','12:00 PM','12:30 PM',
  '1:00 PM','1:30 PM','2:00 PM','2:30 PM','3:00 PM','3:30 PM',
  '4:00 PM','4:30 PM','5:00 PM','5:30 PM','6:00 PM','6:30 PM','7:00 PM',
]

const OCCURRENCE_OPTIONS = [
  { value: '4',  label: '4' },
  { value: '6',  label: '6' },
  { value: '8',  label: '8' },
  { value: '12', label: '12' },
  { value: '24', label: '24' },
  { value: '52', label: '52' },
]


function generateOccurrences(startDate, recurrence, count) {
  const dates = [startDate]
  let current = startDate
  for (let i = 1; i < parseInt(count); i++) {
    switch (recurrence) {
      case 'weekly':    current = addWeeks(current, 1);   break
      case 'biweekly':  current = addWeeks(current, 2);   break
      case '3x_month':  current = addDays(current, 10);   break
      case 'monthly':   current = addMonths(current, 1);  break
      case 'quarterly': current = addMonths(current, 3);  break
      case 'annual':    current = addMonths(current, 12); break
      default:          current = addWeeks(current, 2)
    }
    dates.push(current)
  }
  return dates
}

function toDateStr(date) {
  const d = new Date(date)
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

// Parse a 'YYYY-MM-DD' schedule date into a local Date (no UTC shift).
function dateFromStr(str) {
  const [y, m, d] = String(str).split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

// Build the client-facing reschedule SMS. STOP opt-out is appended server-side
// by /api/twilio/send, so it's intentionally omitted here.
function buildRescheduleSms({ name, business, oldDate, newDate, time, reason, clientLang }) {
  const biz = business || 'YardSync'
  if (clientLang === 'es') {
    const why = reason === 'weather' ? 'por el clima, ' : reason === 'emergency' ? 'por una emergencia, ' : ''
    return `Hola ${name}, ${why}tuvimos que reprogramar su servicio de ${biz} del ${oldDate} al ${newDate} a las ${time}. Disculpe las molestias.`
  }
  const why = reason === 'weather' ? 'due to weather, ' : reason === 'emergency' ? 'due to an emergency, ' : ''
  return `Hi ${name}, ${why}we've rescheduled your ${biz} service from ${oldDate} to ${newDate} at ${time}. Sorry for any inconvenience.`
}

function AddonSelector({ addonServices, lang, fixedAddons, setFixedAddons, variables, setVariables }) {
  if (addonServices.length === 0) return null
  const total = addonServices.filter(s => s.pricingType === 'variable').reduce((s, svc) => {
    const val = variables[svc.id]
    return s + (val && parseFloat(val) > 0 ? Math.round(parseFloat(val) * 100) : 0)
  }, 0) + fixedAddons.reduce((s, a) => s + (a.amountCents || 0), 0)
  return (
    <div>
      <p className="text-[13px] font-medium text-gray-700 mb-2">
        {lang === 'es' ? 'Servicios adicionales' : 'Add-on services'}
      </p>
      <div className="space-y-2">
        {addonServices.map(service => {
          const isFixed   = service.pricingType === 'fixed'
          const isChecked = fixedAddons.find(a => a.id === service.id)
          return (
            <div key={service.id} className="bg-gray-50 rounded-xl p-3">
              {isFixed ? (
                <label className="flex items-center gap-3 cursor-pointer">
                  <input type="checkbox" checked={!!isChecked}
                    onChange={() => setFixedAddons(prev => {
                      const exists = prev.find(a => a.id === service.id)
                      if (exists) return prev.filter(a => a.id !== service.id)
                      return [...prev, { id: service.id, label: service.label, amountCents: service.priceCents }]
                    })}
                    className="w-4 h-4 rounded accent-brand-600" />
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium text-gray-800">{service.label}</p>
                    {service.description && <p className="text-[11px] text-gray-400">{service.description}</p>}
                  </div>
                  <p className="text-[13px] font-semibold text-brand-600 flex-shrink-0">{formatCents(service.priceCents)}</p>
                </label>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div>
                      <p className="text-[13px] font-medium text-gray-800">{service.label}</p>
                      {service.description && <p className="text-[11px] text-gray-400">{service.description}</p>}
                    </div>
                    <span className="text-[11px] text-gray-400 ml-2">{lang === 'es' ? 'Cotizado' : 'Variable'}</span>
                  </div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                    <input type="number" min="0" step="0.01" placeholder="0.00" value={variables[service.id] || ''}
                      onChange={e => setVariables(prev => ({ ...prev, [service.id]: e.target.value }))}
                      onWheel={e => e.target.blur()}
                      className="w-full pl-7 pr-3 py-2 rounded-lg border border-gray-200 text-[13px] focus:outline-none focus:ring-2 focus:ring-brand-500" />
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {total > 0 && (
        <div className="mt-2 flex justify-between text-[12px]">
          <span className="text-gray-500">{lang === 'es' ? 'Total adicionales:' : 'Add-on total:'}</span>
          <span className="font-semibold text-brand-600">{formatCents(total)}</span>
        </div>
      )}
    </div>
  )
}

export default function CalendarPage() {
  const router              = useRouter()
  const searchParams        = useSearchParams()
  const { user, profile }   = useAuth()
  const { translate, lang } = useLang()
  const [mounted, setMounted] = useState(false)

  useEffect(() => { setMounted(true) }, [])

  const REPEAT_OPTIONS = [
    { value: 'none',      label: lang === 'es' ? 'Solo esta vez'        : 'Just this once'      },
    { value: 'weekly',    label: lang === 'es' ? 'Cada semana'          : 'Every week'          },
    { value: 'biweekly',  label: lang === 'es' ? 'Cada 2 semanas'       : 'Every 2 weeks'       },
    { value: '3x_month',  label: lang === 'es' ? '3 veces al mes'       : '3 times per month'   },
    { value: 'monthly',   label: lang === 'es' ? 'Una vez al mes'       : 'Once a month'        },
    { value: 'quarterly', label: lang === 'es' ? 'Una vez cada 3 meses' : 'Once every 3 months' },
    { value: 'annual',    label: lang === 'es' ? 'Una vez al año'       : 'Once a year'         },
  ]

  const [currentDate,     setCurrentDate]     = useState(new Date())
  const [clients,         setClients]         = useState([])
  const [addonServices,   setAddonServices]   = useState([])
  const [schedules,       setSchedules]       = useState([])
  const [crewColorMap,    setCrewColorMap]    = useState({})   // gardenerUid → {color,name} for crew jobs
  const [teamMembers,     setTeamMembers]     = useState([])   // my active crew (Workers) for job assignment
  const [loading,         setLoading]         = useState(true)
  const [selectedDay,     setSelectedDay]     = useState(new Date())

  const [showAddModal,    setShowAddModal]    = useState(false)
  const [selectedClient,  setSelectedClient]  = useState('')
  const [selectedTime,    setSelectedTime]    = useState('9:00 AM')
  const [repeatMode,      setRepeatMode]      = useState('none')
  const [occurrences,     setOccurrences]     = useState('8')
  const [saving,          setSaving]          = useState(false)
  const [showPreview,     setShowPreview]     = useState(false)
  const [selectedAddons,  setSelectedAddons]  = useState([])
  const [assignJobTeam,   setAssignJobTeam]   = useState([])   // crew members to assign at creation ([] = me/unassigned)
  const [crewNote,        setCrewNote]        = useState('')   // note for the crew on a new job (pets/gate/callback)
  const [noteDrafts,      setNoteDrafts]      = useState({})   // per-schedule crew-note edits on the expanded card
  const [variableInputs,  setVariableInputs]  = useState({})

  const [showWalkIn,       setShowWalkIn]       = useState(false)
  const [walkInName,       setWalkInName]       = useState('')
  const [walkInPhone,      setWalkInPhone]      = useState('')
  const [walkInEmail,      setWalkInEmail]      = useState('')
  const [walkInPhoneError, setWalkInPhoneError] = useState('')
  const [walkInPrice,      setWalkInPrice]      = useState('')
  const [walkInAddons,     setWalkInAddons]     = useState([])
  const [walkInVariables,  setWalkInVariables]  = useState({})
  const [walkInTime,       setWalkInTime]       = useState('9:00 AM')
  const [savingWalkIn,     setSavingWalkIn]     = useState(false)

  const [showWalkInInvoice,   setShowWalkInInvoice]   = useState(false)
  const [walkInInvoiceTarget, setWalkInInvoiceTarget] = useState(null)
  const [walkInInvAddons,     setWalkInInvAddons]     = useState([])
  const [walkInInvVariables,  setWalkInInvVariables]  = useState({})
  const [invoicingWalkIn,     setInvoicingWalkIn]     = useState(false)

  const [deleteTarget,    setDeleteTarget]    = useState(null)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deleting,        setDeleting]        = useState(false)

  // Reschedule — mode 'single' (one job) or 'day' (all pending jobs that day).
  const [rescheduleMode,   setRescheduleMode]   = useState(null)
  const [rescheduleJob,    setRescheduleJob]    = useState(null)
  const [rescheduleDate,   setRescheduleDate]   = useState('')
  const [rescheduleTime,   setRescheduleTime]   = useState('9:00 AM')
  const [rescheduleReason, setRescheduleReason] = useState('generic')
  const [rescheduleNotify, setRescheduleNotify] = useState(true)
  const [rescheduleSaving, setRescheduleSaving] = useState(false)
  const [materialsTarget, setMaterialsTarget] = useState(null)
  const [materialsRows,   setMaterialsRows]   = useState([])
  const [materialsSaving, setMaterialsSaving] = useState(false)

  const [expandedId, setExpandedId] = useState(null)

  const [extraTarget,      setExtraTarget]      = useState(null)
  const [extraCustomLabel, setExtraCustomLabel] = useState('')
  const [extraCustomPrice, setExtraCustomPrice] = useState('')
  const [extraSaving,      setExtraSaving]      = useState(false)

  const [sendingInvoiceId, setSendingInvoiceId] = useState(null)
  const invoiceInFlight = useRef(false)   // synchronous double-send guard (both invoice paths)
  const [invoicePreview,   setInvoicePreview]   = useState(null)
  // Fee pass-through — seeded from the contractor's global default (Settings →
  // Billing); when on, the client is billed a grossed-up total so the
  // contractor nets their listed price. Shared by both invoice paths here.
  const [coverFees,        setCoverFees]        = useState(false)
  const [dayFilter,        setDayFilter]        = useState('all') // 'all' | 'pending' | 'completed' | 'route'
  const [draggingId,       setDraggingId]       = useState(null)
  const [dragOrder,        setDragOrder]        = useState(null) // array of schedule ids during active drag
  const [completePrompt, setCompletePrompt] = useState(null)
  const [matDisplay,      setMatDisplay]      = useState({})

  const monthStart = startOfMonth(currentDate)
  const monthEnd   = endOfMonth(currentDate)
  const monthDays  = eachDayOfInterval({ start: monthStart, end: monthEnd })
  const startPad   = monthStart.getDay()

  useEffect(() => {
    if (!user) return
    loadData()
  }, [user, currentDate])

  // Deep-link from a push "Mark complete" action: /calendar?complete=<scheduleId>
  // marks that assigned job done here (the authenticated app performs the write;
  // the service worker can't hold the user's auth). One-shot.
  const completeHandledRef = useRef(false)
  useEffect(() => {
    if (completeHandledRef.current || loading || !user) return
    const cid = searchParams?.get('complete')
    if (!cid) return
    const sched = schedules.find(s => s.id === cid)
    if (!sched) return
    completeHandledRef.current = true
    ;(async () => {
      try {
        await updateSchedule(cid, { status: 'completed', completedAt: new Date().toISOString(), completedBy: user.uid })
        toast.success(lang === 'es' ? 'Trabajo completado ✓' : 'Job completed ✓')
        loadData()
      } catch { toast.error(translate('common', 'error')) }
      try { window.history.replaceState({}, '', '/calendar') } catch {}
    })()
  }, [loading, schedules, user, searchParams])

  // Deep-link: /calendar?client=<id> opens the Add Job modal pre-filled with
  // that client and today's date. Used by the "Schedule visits" CTA on the
  // client detail page so contractors can schedule a visit without manually
  // navigating to Calendar → tapping today → reselecting the client.
  useEffect(() => {
    const clientParam = searchParams?.get('client')
    if (!clientParam || clients.length === 0) return
    if (!clients.find(c => c.id === clientParam)) return
    handleClientSelect(clientParam)
    // Default a deep-linked "Schedule visits" to tomorrow, not today — a
    // freshly-accepted client's first visit is rarely same-day, and the old
    // `new Date()` default silently booked the current day.
    setSelectedDay(addDays(new Date(), 1))
    setShowAddModal(true)
    // Strip the query param so a refresh doesn't reopen the modal
    router.replace('/calendar', { scroll: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients, searchParams])

  // Auto-resume (free-access): after the card-on-file is saved at billing-setup,
  // the contractor returns here with ?card=saved — finish sending the invoice
  // they were trying to send, no second tap. Re-POSTs the stashed body (safe:
  // the card_required gate returns before creating any invoice) with a short
  // retry to ride out the pmOnFile webhook, then notifies the client.
  // Seed the fee-pass-through toggle from the contractor's global default.
  useEffect(() => {
    setCoverFees(profile?.coverFees === true)
  }, [profile?.coverFees])

  const calResumeTriedRef = useRef(false)
  useEffect(() => {
    if (calResumeTriedRef.current || !user || !profile) return
    if (new URLSearchParams(window.location.search).get('card') !== 'saved') return
    let stash = null
    try { stash = JSON.parse(sessionStorage.getItem('ys_resume_invoice') || 'null') } catch {}
    if (!stash || stash.kind !== 'calendar' || !stash.body) return
    calResumeTriedRef.current = true
    sessionStorage.removeItem('ys_resume_invoice')
    window.history.replaceState({}, '', '/calendar')
    ;(async () => {
      toast.loading(lang === 'es' ? 'Tarjeta guardada — enviando factura…' : 'Card saved — sending invoice…', { id: 'resume' })
      let data = null
      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt > 0) await new Promise(r => setTimeout(r, 1500))
        try {
          const idToken = await user.getIdToken()
          const res = await fetch('/api/stripe/invoice', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
            body: JSON.stringify(stash.body),
          })
          const d = await res.json()
          if (res.ok) { data = d; break }
          if (d.code === 'card_required') continue   // webhook still settling — retry
          throw new Error(d.error || 'Invoice failed')
        } catch (e) {
          toast.dismiss('resume')
          toast.error(e.message || (lang === 'es' ? 'Error al enviar' : 'Failed to send'))
          return
        }
      }
      toast.dismiss('resume')
      if (!data) {
        toast(lang === 'es' ? 'Tarjeta guardada. Toca "Enviar" para terminar.' : 'Card saved. Tap "Send" to finish.')
        return
      }
      if (data.smsRequested && stash.clientPhone && data.paymentUrl) {
        try {
          const smsBody = buildInvoiceSms({ client: { name: stash.clientName }, contractor: profile, totalCents: data.amount ?? stash.totalCents, paymentUrl: data.paymentUrl, lang })
          const smsRes = await postAuthed('/api/twilio/send', { clientPhone: stash.clientPhone, message: smsBody, gardenerUid: user.uid }, { timeoutMs: 15000 })
          if (smsRes.status === 429) toast.error(smsLimitMessage(await smsRes.json(), lang), { duration: 7000 })
        } catch (e) { console.error('Resume SMS failed (non-fatal):', e) }
      }
      toast.success(lang === 'es' ? 'Factura enviada ✓' : 'Invoice sent ✓')
      loadData()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, profile])

  async function loadData() {
    setLoading(true)
    try {
      const [c, s, svc] = await Promise.all([
        getClients(user.uid),
        getSchedules(user.uid, toDateStr(monthStart), toDateStr(monthEnd)),
        getServices(user.uid),
      ])
      setClients(c)
      setAddonServices(svc.filter(sv => sv.serviceType === 'addon'))

      // Unified color-coded calendar (Crew Tier): merge in jobs assigned to me
      // in crews I work in, colored per business. Own jobs = brand green (no map
      // entry). Non-fatal if the crew rules aren't deployed yet — just shows own.
      let merged = s
      const colorMap = {}
      try {
        const others = (await getMyCrews(user.uid)).filter(m => m.businessUid !== user.uid)
        if (others.length) {
          others.forEach((m, i) => { colorMap[m.businessUid] = { color: CREW_PALETTE[i % CREW_PALETTE.length], name: m.businessName || 'Crew' } })
          const crewScheds = (await Promise.all(
            others.map(m => getWorkerSchedules(m.businessUid, user.uid, toDateStr(monthStart), toDateStr(monthEnd)))
          )).flat()
          merged = [...s, ...crewScheds]
          console.log(`[calendar] crew merge: ${others.length} crew(s), +${crewScheds.length} assigned job(s)`)
        }
      } catch (e) { console.error('[calendar] crew schedule merge failed:', e?.message || e) }
      setCrewColorMap(colorMap)
      setSchedules(merged)

      // My active crew (Workers) — for assigning jobs to them.
      try {
        setTeamMembers((await getTeamMemberships(user.uid)).filter(m => m.status === 'active' && m.role === 'worker'))
      } catch {}
    } catch {
      toast.error(translate('common', 'error'))
    } finally {
      setLoading(false)
    }
  }

  function getSchedulesForDay(date) {
    return schedules.filter(s => s.serviceDate === toDateStr(date))
  }

  // Owner assigns one of their own jobs to a crew member (or unassigns → back to
  // the owner). Sets schedules.assignedTo; the member then sees it on their
  // unified calendar. Optimistic reload.
  // The owner can co-assign themselves ("Me" chip); stored as their uid in
  // assignedTeam. Everywhere we compute crew MEMBERS, filter the owner out.
  const ownerUid = user?.uid
  const crewMembersOf = (team) => (team || []).filter(uid => uid && uid !== ownerUid)
  // Scoped crew member (no own business): hide owner-only actions (Add job / Walk-in).
  const scopedWorker = profile?.crewMode === true && !profile?.stripeAccountId
  // Display name for an assignee uid (owner = the owner's name; else the member's).
  // Denormalized onto the schedule so a scoped worker (who can't read the members)
  // can show "who else is on this job".
  const assigneeName = (uid) => uid === ownerUid
    ? (profile?.name || (lang === 'es' ? 'Dueño' : 'Owner'))
    : (teamMembers.find(m => m.memberUid === uid)?.inviteName || teamMembers.find(m => m.memberUid === uid)?.memberEmail || (lang === 'es' ? 'Miembro' : 'Member'))

  // Assign a job to the owner ("Me") and/or crew members (multi-assign). Writes
  // the canonical `assignedTeam` array (may include the owner) + keeps `assignedTo`
  // (single-assign back-compat: the lone crew MEMBER, or null). Notifies only
  // NEWLY-added crew members (never the owner).
  async function writeAssignment(schedule, memberUids) {
    try {
      const team = Array.from(new Set((memberUids || []).filter(Boolean)))
      const prev = schedule.assignedTeam || (schedule.assignedTo ? [schedule.assignedTo] : [])
      const mem = crewMembersOf(team)
      const c = clientMap[schedule.clientId]
      const patch = {
        assignedTeam: team,
        assignedTo: mem.length === 1 ? mem[0] : null,
        assignedTeamNames: Object.fromEntries(team.map(uid => [uid, assigneeName(uid)])),   // for the worker's co-assignee card
      }
      // Backfill denormalized fields (older schedules predate on-create denorm; a
      // Worker can't read the clients collection).
      if (c) {
        if (!schedule.clientName && c.name) patch.clientName = c.name
        if (!schedule.serviceAddress && c.address) patch.serviceAddress = c.address
        if (!schedule.serviceLabel && c.packageLabel) patch.serviceLabel = c.packageLabel
      }
      await updateSchedule(schedule.id, patch)
      mem.filter(uid => !prev.includes(uid)).forEach(uid => notifyAssigned(uid, {
        scheduleId:     schedule.id,
        serviceDate:    schedule.serviceDate,
        serviceLabel:   patch.serviceLabel   || schedule.serviceLabel   || '',
        serviceAddress: patch.serviceAddress || schedule.serviceAddress || '',
      }))
      toast.success(team.length ? (lang === 'es' ? 'Asignado' : 'Assigned') : (lang === 'es' ? 'Sin asignar' : 'Unassigned'))
      loadData()
    } catch { toast.error(translate('common', 'error')) }
  }

  // Save the owner's crew note on an existing job (expanded-card editor).
  async function saveCrewNote(schedule) {
    const val = (noteDrafts[schedule.id] ?? '').trim()
    try { await updateSchedule(schedule.id, { crewNote: val }); toast.success(lang === 'es' ? 'Nota guardada' : 'Note saved'); loadData() }
    catch { toast.error(translate('common', 'error')) }
  }

  // Toggle one member in a schedule's current assignment (expanded-card chips).
  function toggleAssignee(schedule, memberUid) {
    const cur = schedule.assignedTeam || (schedule.assignedTo ? [schedule.assignedTo] : [])
    writeAssignment(schedule, cur.includes(memberUid) ? cur.filter(u => u !== memberUid) : [...cur, memberUid])
  }

  // Fire the new-job push to a crew member (best-effort; the assignment already
  // succeeded, so a push failure is silent).
  async function notifyAssigned(memberUid, payload) {
    try {
      const idToken = await user.getIdToken()
      fetch('/api/crew/notify-assigned', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ memberUid, ...payload }),
      }).catch(() => {})
    } catch {}
  }

  function handleClientSelect(clientId) {
    setSelectedClient(clientId)
    const client = clients.find(c => c.id === clientId)
    if (client?.recurrence && client.recurrence !== 'onetime') {
      setRepeatMode(client.recurrence)
      const countMap = { weekly: '12', biweekly: '8', '3x_month': '6', monthly: '6', quarterly: '4', annual: '2' }
      setOccurrences(countMap[client.recurrence] || '8')
    } else {
      setRepeatMode('none')
    }
    // Phase 1d: pre-select the client's default crew member (if that member is
    // still active), so jobs for "their" clients auto-assign to them.
    const da = client?.defaultAssignee
    setAssignJobTeam(da && teamMembers.some(m => m.memberUid === da) ? [da] : [])
  }

  function openAddModal() {
    if (!selectedDay) return
    if (clients.length === 0) {
      toast.error(lang === 'es' ? 'Agrega un cliente antes de programar un trabajo' : 'Add a client first before scheduling a job')
      return
    }
    const firstClient = clients[0]
    setSelectedClient(firstClient?.id || '')
    setSelectedTime('9:00 AM')
    setShowPreview(false)
    setSelectedAddons([])
    setVariableInputs({})
    if (firstClient?.recurrence && firstClient.recurrence !== 'onetime') {
      setRepeatMode(firstClient.recurrence)
      const countMap = { weekly: '12', biweekly: '8', '3x_month': '6', monthly: '6', quarterly: '4', annual: '2' }
      setOccurrences(countMap[firstClient.recurrence] || '8')
    } else {
      setRepeatMode('none')
      setOccurrences('8')
    }
    setShowAddModal(true)
  }

  function openExtraModal(schedule) {
    setExtraTarget(schedule)
    setExtraCustomLabel('')
    setExtraCustomPrice('')
    setExpandedId(null)
  }

  async function appendExtraToSchedule(schedule, newExtra) {
    setExtraSaving(true)
    try {
      const currentAddons = schedule.addons || []
      const updatedAddons = [...currentAddons, newExtra]
      await updateSchedule(schedule.id, { addons: updatedAddons })
      toast.success(lang === 'es' ? 'Servicio agregado ✓' : 'Service added ✓')
      setExtraTarget(null)
      loadData()
    } catch (e) {
      toast.error(lang === 'es' ? 'Error al guardar' : 'Failed to save')
    } finally {
      setExtraSaving(false)
    }
  }

  function addSavedExtra(service) {
    if (!extraTarget) return
    const amountCents = service.priceCents || 0
    if (service.pricingType === 'variable') {
      const val = prompt(lang === 'es' ? `Ingresa el precio para ${service.label}:` : `Enter price for ${service.label}:`)
      if (!val || parseFloat(val) <= 0) return
      appendExtraToSchedule(extraTarget, {
        id: `${service.id}-${Date.now()}`,
        label: service.label,
        amountCents: Math.round(parseFloat(val) * 100),
      })
    } else {
      appendExtraToSchedule(extraTarget, {
        id: `${service.id}-${Date.now()}`,
        label: service.label,
        amountCents,
      })
    }
  }

  function addCustomExtra() {
    if (!extraTarget) return
    const label = extraCustomLabel.trim()
    const price = parseFloat(extraCustomPrice)
    if (!label || !price || price <= 0) {
      toast.error(lang === 'es' ? 'Ingresa nombre y precio' : 'Enter label and price')
      return
    }
    appendExtraToSchedule(extraTarget, {
      id: `custom-${Date.now()}`,
      label,
      amountCents: Math.round(price * 100),
    })
  }

  function handleSendInvoice(schedule) {
    const isWalkIn  = !!schedule.isWalkIn
    const c         = isWalkIn ? null : clientMap[schedule.clientId]
    const clientName  = isWalkIn ? (schedule.clientName || 'Walk-in') : (c?.name || schedule.clientName || '')
    const clientEmail = (isWalkIn ? schedule.clientEmail : c?.email) || ''
    const clientPhone = (isWalkIn ? schedule.clientPhone : c?.phone) || ''

    if (!profile?.stripeAccountId) {
      toast.error(lang === 'es' ? 'Conecta Stripe primero' : 'Connect Stripe first')
      return
    }

    // Recurring clients have base already covered by their monthly/annual plan —
    // the calendar invoice only bills per-visit extras + materials. Walk-ins bill the base too.
    const baseCents = isWalkIn ? (schedule.basePrice || 0) : 0
    const baseLabel = isWalkIn ? (clientName || 'Walk-in service') : ''
    const extras    = schedule.addons || []
    const materials = schedule.materials || []
    const extrasSum = extras.reduce((s, a) => s + (a.amountCents || 0), 0)
    const matsSum   = materials.reduce((s, m) => s + (m.totalCents || 0), 0)
    const totalCents = baseCents + extrasSum + matsSum

    if (totalCents <= 0) {
      toast.error(
        isWalkIn
          ? (lang === 'es' ? 'El total debe ser mayor a $0' : 'Total must be greater than $0')
          : (lang === 'es' ? 'Sin extras ni materiales — la base ya está cubierta por el plan' : 'No extras or materials to bill — base is already covered by the plan')
      )
      return
    }

    if (!clientPhone && !clientEmail) {
      toast.error(lang === 'es' ? 'Falta teléfono o correo del cliente' : 'Client needs a phone or email')
      return
    }

    const lineItems = [
      ...(baseCents > 0 ? [{ label: baseLabel, amountCents: baseCents, category: 'base' }] : []),
      ...extras.map(a => ({ label: a.label, amountCents: a.amountCents, category: 'addon' })),
      ...materials.map(m => ({ label: m.name, amountCents: m.totalCents || 0, category: 'material' })),
    ]

    setInvoicePreview({
      schedule, isWalkIn, clientName, clientEmail, clientPhone,
      baseLabel, baseCents, extras, materials, totalCents, lineItems,
    })
  }

  async function confirmSendInvoice(channels = 'both') {
    const p = invoicePreview
    if (!p) return
    const { schedule, isWalkIn, clientName, clientEmail, clientPhone, totalCents, lineItems } = p
    if (invoiceInFlight.current) return   // synchronous double-send guard
    invoiceInFlight.current = true
    setSendingInvoiceId(schedule.id)
    try {
      const idToken = await user.getIdToken()
      const body = {
        stripeAccountId: profile.stripeAccountId,
        totalCents,
        lineItems,
        clientName,
        clientEmail,
        clientPhone,
        description: `${profile?.businessName || 'YardSync'} — invoice for ${clientName}`,
        gardenerUid: user.uid,
        clientId: schedule.clientId || null,
        // invoiceType is computed server-side from lineItem categories
        contractorName:  profile?.businessName || profile?.displayName || user?.displayName || '',
        contractorEmail: user?.email || '',
        lang,
        channels,
        coverFees,
      }
      const res = await fetch('/api/stripe/invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        if (data.code === 'card_required') {
          // Free-access: stash the send intent, go to billing-setup; on return
          // the resume effect finishes the send automatically (no second tap).
          try { sessionStorage.setItem('ys_resume_invoice', JSON.stringify({ kind: 'calendar', body, clientPhone, clientName, totalCents: data.amount ?? totalCents })) } catch {}
          router.push(`/billing-setup?return=${encodeURIComponent(window.location.pathname)}`)
          return
        }
        if (data.code === 'no_connect') {
          toast.error(lang === 'es'
            ? 'Completa la configuración de pagos en Ajustes antes de enviar facturas'
            : 'Finish payment setup in Settings before sending invoices')
          return
        }
        throw new Error(data.error || 'Invoice failed')
      }

      const smsTried = !!(data.smsRequested && clientPhone && data.paymentUrl)
      let smsSent = false
      if (smsTried) {
        const scheduledClient = clients.find(c => c.id === schedule.clientId)
        const smsBody = buildInvoiceSms({
          client:     scheduledClient || { name: clientName },
          contractor: profile,
          // grossed-up total when fees are covered, so the text matches the charge
          totalCents: data.amount ?? totalCents,
          paymentUrl: data.paymentUrl,
          lang,
        })
        try {
          const smsRes = await postAuthed('/api/twilio/send', { clientPhone, message: smsBody, gardenerUid: user?.uid }, { timeoutMs: 15000 })
          smsSent = smsRes.ok
          if (smsRes.status === 429) toast.error(smsLimitMessage(await smsRes.json(), lang), { duration: 7000 })
        } catch (err) { console.error('Invoice SMS failed (non-fatal):', err) }
      }
      const parts = []
      if (data.emailNotified) parts.push('email')
      if (smsSent) parts.push(lang === 'es' ? 'SMS' : 'text')
      const via = parts.length === 2 ? parts.join(' + ') : parts[0]
      toast.success(via
        ? (lang === 'es' ? `Factura enviada por ${via} ✓` : `Invoice sent via ${via} ✓`)
        : (smsTried
            ? (lang === 'es' ? 'Factura creada — no se pudo enviar el texto' : "Invoice created — couldn't text the link")
            : (lang === 'es' ? 'Factura creada — sin notificación' : 'Invoice created — no notification sent'))
      )
      setExpandedId(null)
      setInvoicePreview(null)
      loadData()
    } catch (e) {
      toast.error(e.message || (lang === 'es' ? 'Error al enviar' : 'Failed to send'))
    } finally {
      setSendingInvoiceId(null)
      invoiceInFlight.current = false
    }
  }

  function openWalkInForClient(schedule) {
    const c = clientMap[schedule.clientId]
    setWalkInName(c?.name || schedule.clientName || '')
    setWalkInPhone(c?.phone || schedule.clientPhone || '')
    setWalkInEmail(c?.email || schedule.clientEmail || '')
    setWalkInPhoneError('')
    setWalkInPrice(''); setWalkInAddons([]); setWalkInVariables({})
    setWalkInTime('9:00 AM')
    setExpandedId(null)
    setShowWalkIn(true)
  }

  function openWalkInModal() {
    if (!selectedDay) return
    setWalkInName(''); setWalkInPhone(''); setWalkInEmail(''); setWalkInPhoneError('')
    setWalkInPrice(''); setWalkInAddons([]); setWalkInVariables({})
    setWalkInTime('9:00 AM')
    setShowWalkIn(true)
  }

  function openWalkInInvoice(schedule) {
    setWalkInInvoiceTarget(schedule)
    setWalkInInvAddons([]); setWalkInInvVariables({})
    setShowWalkInInvoice(true)
  }

  function buildFinalAddons(fixedAddons, variableVals) {
    const result = [...fixedAddons]
    addonServices.filter(s => s.pricingType === 'variable').forEach(s => {
      const val = variableVals[s.id]
      if (val && parseFloat(val) > 0) result.push({ id: s.id, label: s.label, amountCents: Math.round(parseFloat(val) * 100) })
    })
    return result
  }

  function getAddonTotal(fixedAddons, variableVals) {
    const fixed    = fixedAddons.reduce((s, a) => s + (a.amountCents || 0), 0)
    const variable = addonServices.filter(s => s.pricingType === 'variable').reduce((s, svc) => {
      const val = variableVals[svc.id]
      return s + (val && parseFloat(val) > 0 ? Math.round(parseFloat(val) * 100) : 0)
    }, 0)
    return fixed + variable
  }

  const previewDates = selectedDay && repeatMode !== 'none'
    ? generateOccurrences(selectedDay, repeatMode, occurrences)
    : selectedDay ? [selectedDay] : []

  async function handleAddSchedule() {
    if (!selectedClient || !selectedDay) return

    // Past-date guard — the date field's `min` blocks it in the picker, but a
    // contractor can open this modal off a previously-tapped past calendar day.
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0)
    if (selectedDay < todayStart) {
      toast.error(lang === 'es' ? 'No se puede programar en el pasado' : "Can't schedule a visit in the past")
      return
    }

    const client      = clients.find(c => c.id === selectedClient)
    const datesToAdd  = repeatMode === 'none' ? [selectedDay] : generateOccurrences(selectedDay, repeatMode, occurrences)

    // Double-booking guard — warn (but allow) if any target date already has a
    // job at the same time. A recurring series spans months beyond the loaded
    // calendar, so query Firestore across the FULL date range of the series
    // rather than only the in-memory (current-month) schedules — otherwise
    // future-month collisions slip through silently.
    const sortedDates = [...datesToAdd].sort((a, b) => a - b)
    let existingInRange = schedules
    try {
      existingInRange = await getSchedules(
        user.uid,
        toDateStr(sortedDates[0]),
        toDateStr(sortedDates[sortedDates.length - 1])
      )
    } catch {
      existingInRange = schedules   // fall back to the loaded month on query failure
    }
    const existingKeys = new Set(existingInRange.map(s => `${s.serviceDate}|${s.time}`))
    const conflictDates = datesToAdd.filter(date => existingKeys.has(`${toDateStr(date)}|${selectedTime}`))
    if (conflictDates.length > 0) {
      const list = conflictDates.map(d => fmt(d, 'MMM d')).join(', ')
      const msg = lang === 'es'
        ? `Ya tienes un trabajo a las ${selectedTime} en ${list}. ¿Reservar de todos modos?`
        : `You already have a job at ${selectedTime} on ${list}. Book anyway?`
      if (!window.confirm(msg)) return
    }

    setSaving(true)
    try {
      const finalAddons = buildFinalAddons(selectedAddons, variableInputs)
      const createdRefs = await Promise.all(datesToAdd.map(date => addSchedule(user.uid, {
        clientId: selectedClient, clientName: client?.name || '',
        // Crew denormalization: a Worker sees the job from the schedule alone —
        // name/address/service, never price — so they never read the clients
        // collection (which holds basePriceCents = money).
        serviceAddress: client?.address || '', serviceLabel: client?.packageLabel || '',
        assignedTeam: assignJobTeam,   // owner ("Me") and/or crew member(s)
        assignedTo: crewMembersOf(assignJobTeam).length === 1 ? crewMembersOf(assignJobTeam)[0] : null,   // single crew member back-compat
        assignedTeamNames: Object.fromEntries(assignJobTeam.map(uid => [uid, assigneeName(uid)])),   // for the worker's co-assignee card
        crewNote: crewNote.trim(),   // worker-visible note (pets/gate code/callback)
        serviceDate: toDateStr(date), time: selectedTime,
        status: 'scheduled', recurrence: repeatMode, isRecurring: repeatMode !== 'none', addons: finalAddons,
      })))
      // Notify each assigned crew member (not the owner). scheduleId only for a
      // SINGLE job so the push carries Mark-complete too (a batch omits it).
      crewMembersOf(assignJobTeam).forEach(uid => notifyAssigned(uid, {
        serviceDate:    toDateStr(datesToAdd[0]),
        serviceLabel:   client?.packageLabel || '',
        serviceAddress: client?.address || '',
        count:          datesToAdd.length,
        scheduleId:     datesToAdd.length === 1 ? createdRefs[0]?.id : undefined,
      }))
      toast.success(datesToAdd.length === 1
        ? `${translate('calendar', 'add_job')} ✓`
        : `${datesToAdd.length} ${translate('calendar', 'visits')} ${lang === 'es' ? 'programadas para' : 'scheduled for'} ${client?.name || ''}!`)
      setShowAddModal(false); setAssignJobTeam([]); setCrewNote(''); loadData()
    } catch { toast.error(translate('common', 'error')) }
    finally { setSaving(false) }
  }

  async function handleAddWalkIn() {
    if (!walkInName.trim()) {
      toast.error(lang === 'es' ? 'El nombre es requerido' : 'Name is required')
      return
    }
    if (!walkInPhone.trim() && !walkInEmail.trim()) {
      toast.error(lang === 'es' ? 'Agrega un teléfono o email para poder enviar la factura' : 'Add a phone or email so we can deliver the invoice')
      return
    }
    if (!selectedDay) return
    if (walkInPhone.trim() && !validatePhone(walkInPhone)) {
      setWalkInPhoneError(lang === 'es' ? 'Ingresa un número válido (10 dígitos)' : 'Enter a valid phone number (10 digits)')
      return
    }

    // Double-booking guard — warn (but allow) if this day already has a job
    // at the same time.
    if (getSchedulesForDay(selectedDay).some(s => s.time === walkInTime)) {
      const msg = lang === 'es'
        ? `Ya tienes un trabajo a las ${walkInTime} el ${fmt(selectedDay, 'MMM d')}. ¿Reservar de todos modos?`
        : `You already have a job at ${walkInTime} on ${fmt(selectedDay, 'MMM d')}. Book anyway?`
      if (!window.confirm(msg)) return
    }

    setWalkInPhoneError('')
    setSavingWalkIn(true)
    try {
      const finalAddons    = buildFinalAddons(walkInAddons, walkInVariables)
      const basePrice      = walkInPrice && parseFloat(walkInPrice) > 0 ? Math.round(parseFloat(walkInPrice) * 100) : 0
      const formattedPhone = walkInPhone.trim() ? formatPhone(walkInPhone) : ''
      await addSchedule(user.uid, {
        clientId: null, clientName: walkInName.trim(), clientPhone: formattedPhone,
        clientEmail: walkInEmail.trim(),
        serviceDate: toDateStr(selectedDay), time: walkInTime,
        status: 'scheduled', isWalkIn: true, isRecurring: false, basePrice, addons: finalAddons,
      })
      if (!formattedPhone) {
        toast.success(lang === 'es' ? 'Trabajo agregado — agrega teléfono para enviar factura' : 'Job added but no payment link sent — add a phone number to send the invoice')
      } else {
        toast.success(lang === 'es' ? 'Cliente ocasional agregado ✓' : 'Walk-in added ✓')
      }
      setShowWalkIn(false); loadData()
    } catch { toast.error(translate('common', 'error')) }
    finally { setSavingWalkIn(false) }
  }

  async function handleWalkInInvoice(channels = 'both') {
    if (!walkInInvoiceTarget) return
    if (invoiceInFlight.current) return   // synchronous double-send guard
    invoiceInFlight.current = true
    setInvoicingWalkIn(true)
    try {
      const basePrice   = walkInInvoiceTarget.basePrice || 0
      const finalAddons = buildFinalAddons(walkInInvAddons, walkInInvVariables)
      const materials   = walkInInvoiceTarget.materials || []
      const materialsTotalCents = materials.reduce((s, m) => s + (m.totalCents || 0), 0)
      const lineItems = [
        // Only include a base line item when there's an actual base price — a $0
        // "Walk-in service" line otherwise shows up on the client's invoice.
        ...(basePrice > 0 ? [{ label: walkInInvoiceTarget.clientName || 'Walk-in service', amountCents: basePrice, category: 'base' }] : []),
        ...finalAddons.map(a => ({ label: a.label, amountCents: a.amountCents, category: 'addon' })),
        ...materials.map(m => ({ label: m.name, amountCents: m.totalCents || 0, category: 'material' })),
      ]
      const totalCents = basePrice + finalAddons.reduce((s, a) => s + a.amountCents, 0) + materialsTotalCents
      const idToken = await user.getIdToken()
      const body = {
        stripeAccountId: profile?.stripeAccountId,
        totalCents,
        lineItems,
        clientName:  walkInInvoiceTarget.clientName,
        clientEmail: walkInInvoiceTarget.clientEmail || '',
        clientPhone: walkInInvoiceTarget.clientPhone || '',
        description: `${profile?.businessName || 'YardSync'} — service`,
        gardenerUid: user.uid,
        clientId:    null,
        // invoiceType is computed server-side from lineItem categories
        contractorName:  profile?.businessName || profile?.displayName || user?.displayName || '',
        contractorEmail: user?.email || '',
        lang,
        channels,
        coverFees,
      }
      const res = await fetch('/api/stripe/invoice', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) {
        if (data.code === 'card_required') {
          // Free-access: stash the send intent, go to billing-setup; on return
          // the resume effect finishes the send automatically (no second tap).
          try { sessionStorage.setItem('ys_resume_invoice', JSON.stringify({ kind: 'calendar', body, clientPhone: walkInInvoiceTarget.clientPhone || '', clientName: walkInInvoiceTarget.clientName, totalCents: data.amount ?? totalCents })) } catch {}
          router.push(`/billing-setup?return=${encodeURIComponent(window.location.pathname)}`)
          return
        }
        if (data.code === 'no_connect') {
          toast.error(lang === 'es'
            ? 'Completa la configuración de pagos en Ajustes antes de enviar facturas'
            : 'Finish payment setup in Settings before sending invoices')
          return
        }
        throw new Error(data.error || 'Invoice failed')
      }

      const smsTried = !!(data.smsRequested && walkInInvoiceTarget.clientPhone && data.paymentUrl)
      let smsSent = false
      if (smsTried) {
        // Walk-ins have no client doc (one-time customers), so they always
        // get the standard template — the trust-state mechanic only
        // applies to tracked clients.
        const smsBody = buildInvoiceSms({
          client:     { name: walkInInvoiceTarget.clientName },
          contractor: profile,
          totalCents: data.amount ?? totalCents,
          paymentUrl: data.paymentUrl,
          lang,
        })
        try {
          const smsRes = await postAuthed('/api/twilio/send', { clientPhone: walkInInvoiceTarget.clientPhone, message: smsBody, gardenerUid: user?.uid }, { timeoutMs: 15000 })
          smsSent = smsRes.ok
          if (smsRes.status === 429) toast.error(smsLimitMessage(await smsRes.json(), lang), { duration: 7000 })
        } catch (err) { console.error('Walk-in SMS failed (non-fatal):', err) }
      }
      const parts = []
      if (data.emailNotified) parts.push('email')
      if (smsSent) parts.push(lang === 'es' ? 'SMS' : 'text')
      const via = parts.length === 2 ? parts.join(' + ') : parts[0]
      toast.success(via
        ? (lang === 'es' ? `Factura enviada por ${via} ✓` : `Invoice sent via ${via} ✓`)
        : (smsTried
            ? (lang === 'es' ? 'Factura creada — no se pudo enviar el texto' : "Invoice created — couldn't text the link")
            : (lang === 'es' ? 'Factura creada — sin notificación' : 'Invoice created — no notification sent'))
      )
      setShowWalkInInvoice(false); loadData()
    } catch (err) { toast.error(err.message || translate('common', 'error')) }
    finally { setInvoicingWalkIn(false); invoiceInFlight.current = false }
  }

  async function handleComplete(schedule) {
    try {
      await updateSchedule(schedule.id, { status: 'completed' })
      loadData()

      // Crew job (I'm the assigned Worker, not the owner): mark done and stop —
      // no access to the owner's client/invoices, and no billing prompt applies.
      if (schedule.gardenerUid && user?.uid && schedule.gardenerUid !== user.uid) { toast.success('✓'); return }

      // For walk-in or no clientId — just show toast
      if (!schedule.clientId || schedule.isWalkIn) {
        toast.success('✓')
        return
      }

      // Check if a paid invoice already exists this billing period
      const client = clientMap[schedule.clientId]
      const pkg = client?.packageType || 'onetime'
      const now = new Date()

      let periodStart = null
      if (pkg === 'monthly') {
        periodStart = new Date(now.getFullYear(), now.getMonth(), 1)
      } else if (pkg === 'quarterly') {
        periodStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)
      } else if (pkg === 'annual') {
        periodStart = new Date(now.getFullYear(), 0, 1)
      } else if (pkg === 'weekly') {
        periodStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay())
      }
      // onetime or unknown: periodStart stays null — always show prompt

      try {
        const clientInvoices = await getClientInvoices(user.uid, schedule.clientId)
        const hasPaidInPeriod = periodStart && clientInvoices.some(inv => {
          if (inv.status !== 'paid') return false
          const d = inv.createdAt?.toDate ? inv.createdAt.toDate() : new Date(inv.createdAt || 0)
          return d >= periodStart
        })

        if (hasPaidInPeriod) {
          toast.success(lang === 'es' ? 'Trabajo completo — ya facturado ✓' : 'Job complete — already invoiced ✓')
        } else {
          setCompletePrompt(schedule)
        }
      } catch {
        // If invoice check fails, still show prompt
        setCompletePrompt(schedule)
      }
    } catch { toast.error(translate('common', 'error')) }
  }

  // ── Reschedule ──────────────────────────────────────────────────────────
  function openReschedule(schedule) {
    setExpandedId(null)
    setRescheduleMode('single')
    setRescheduleJob(schedule)
    setRescheduleDate(schedule.serviceDate || '')
    setRescheduleTime(schedule.time || '9:00 AM')
    setRescheduleReason('generic')
    setRescheduleNotify(true)
  }

  function openRescheduleDay() {
    if (!selectedDay) return
    setRescheduleMode('day')
    setRescheduleJob(null)
    setRescheduleDate(toDateStr(selectedDay))
    setRescheduleReason('generic')
    setRescheduleNotify(true)
  }

  function closeReschedule() {
    setRescheduleMode(null)
    setRescheduleJob(null)
  }

  // Jobs affected by a 'day' reschedule: every non-completed job on the day.
  const pendingDayJobs = selectedDay
    ? getSchedulesForDay(selectedDay).filter(s => s.status !== 'completed')
    : []

  async function handleRescheduleConfirm() {
    if (!rescheduleDate) return
    if (rescheduleDate < toDateStr(new Date())) {
      toast.error(lang === 'es' ? 'No se puede reprogramar en el pasado' : "Can't reschedule to a past date")
      return
    }

    const jobs = rescheduleMode === 'single'
      ? (rescheduleJob ? [rescheduleJob] : [])
      : pendingDayJobs
    if (jobs.length === 0) { closeReschedule(); return }

    setRescheduleSaving(true)
    try {
      // 1) Move the job(s). Single also takes a new time; bulk keeps each time.
      await Promise.all(jobs.map(j => updateSchedule(j.id, {
        serviceDate: rescheduleDate,
        ...(rescheduleMode === 'single' ? { time: rescheduleTime } : {}),
      })))

      // 2) Optionally notify each client by SMS (A2P path appends STOP). Only
      //    clients with a valid phone are texted; the rest are skipped.
      let texted = 0, skipped = 0, limited = null
      if (rescheduleNotify) {
        await Promise.all(jobs.map(async (j) => {
          const c     = clientMap[j.clientId]
          const phone = c?.phone || j.clientPhone
          if (!phone || !validatePhone(phone)) { skipped++; return }
          const clientLang = c?.language === 'es' ? 'es' : 'en'
          const time = rescheduleMode === 'single' ? rescheduleTime : j.time
          const message = buildRescheduleSms({
            name:      c?.name || j.clientName || '',
            business:  profile?.businessName || profile?.displayName || '',
            oldDate:   formatDateLocalized(dateFromStr(j.serviceDate), 'EEE, MMM d', clientLang),
            newDate:   formatDateLocalized(dateFromStr(rescheduleDate), 'EEE, MMM d', clientLang),
            time,
            reason:    rescheduleReason,
            clientLang,
          })
          try {
            const res = await postAuthed('/api/twilio/send', {
                clientPhone: phone, message, language: clientLang,
                gardenerUid: user?.uid, scheduleId: j.id, clientId: j.clientId || null,
              }, { timeoutMs: 15000 })
            if (res.ok) texted++; else skipped++
            if (res.status === 429) limited = await res.json()
          } catch { skipped++ }
        }))
      }

      if (rescheduleNotify && (texted || skipped)) {
        toast.success(lang === 'es'
          ? `Reprogramado · ${texted} avisado(s)${skipped ? `, ${skipped} sin avisar` : ''}`
          : `Rescheduled · ${texted} notified${skipped ? `, ${skipped} skipped` : ''}`)
      } else {
        toast.success(lang === 'es' ? 'Reprogramado ✓' : 'Rescheduled ✓')
      }
      if (limited) toast.error(smsLimitMessage(limited, lang), { duration: 7000 })
      closeReschedule()
      loadData()
    } catch {
      toast.error(translate('common', 'error'))
    } finally {
      setRescheduleSaving(false)
    }
  }

  function promptDelete(schedule) { setDeleteTarget(schedule); setShowDeleteModal(true) }

  async function handleDeleteOne() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await deleteSchedule(deleteTarget.id)
      toast.success(translate('calendar', 'remove_visit') + ' ✓')
      setShowDeleteModal(false); setDeleteTarget(null); loadData()
    } catch { toast.error(translate('common', 'error')) }
    finally { setDeleting(false) }
  }

  async function handleDeleteAll() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      const count = await deleteAllClientSchedules(user.uid, deleteTarget.clientId)
      toast.success(`${count} ${translate('calendar', 'visits')} ✓`)
      setShowDeleteModal(false); setDeleteTarget(null); loadData()
    } catch { toast.error(translate('common', 'error')) }
    finally { setDeleting(false) }
  }

  function openMaterials(schedule) {
    setMaterialsTarget(schedule)
    const rows = schedule.materials?.length > 0
      ? schedule.materials.map(m => ({ ...m }))
      : [{ id: Date.now().toString(), name: '', qty: 1, unitCostCents: 0, totalCents: 0 }]
    setMaterialsRows(rows)
    const display = {}
    rows.forEach(r => {
      display[r.id] = { qty: String(r.qty || 1), cost: ((r.unitCostCents || 0) / 100).toFixed(2) }
    })
    setMatDisplay(display)
  }

  function addMaterialRow() {
    const newId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    setMaterialsRows(prev => [...prev, { id: newId, name: '', qty: 1, unitCostCents: 0, totalCents: 0 }])
    setMatDisplay(prev => ({ ...prev, [newId]: { qty: '1', cost: '0.00' } }))
  }

  function updateMaterialRow(id, field, value) {
    setMaterialsRows(prev => prev.map(r => {
      if (r.id !== id) return r
      const updated = { ...r, [field]: value }
      updated.totalCents = (updated.qty || 0) * (updated.unitCostCents || 0)
      return updated
    }))
  }

  function removeMaterialRow(id) {
    setMaterialsRows(prev => prev.filter(r => r.id !== id))
  }

  async function handleSaveMaterials() {
    if (!materialsTarget) return
    setMaterialsSaving(true)
    try {
      const cleaned = materialsRows.filter(r => r.name.trim()).map(r => ({
        ...r, name: r.name.trim(), totalCents: (r.qty || 0) * (r.unitCostCents || 0),
      }))
      await updateScheduleMaterials(materialsTarget.id, cleaned)
      toast.success(translate('materials', 'saved'))
      setMaterialsTarget(null)
      loadData()
    } catch {
      toast.error(translate('common', 'error'))
    } finally {
      setMaterialsSaving(false)
    }
  }

  const materialsSubtotal = materialsRows.reduce((s, r) => s + ((r.qty || 0) * (r.unitCostCents || 0)), 0)

  const rawDaySchedules = selectedDay ? getSchedulesForDay(selectedDay) : []
  const dayCounts = {
    all:       rawDaySchedules.length,
    pending:   rawDaySchedules.filter(s => s.status !== 'completed').length,
    completed: rawDaySchedules.filter(s => s.status === 'completed').length,
  }
  const inRouteMode = dayFilter === 'route'
  const routeSorted = [...rawDaySchedules].sort((a, b) => {
    const ai = a.routeIndex ?? 9999
    const bi = b.routeIndex ?? 9999
    if (ai !== bi) return ai - bi
    return (a.time || '').localeCompare(b.time || '')
  })
  const selectedDaySchedules = (() => {
    if (inRouteMode) {
      if (dragOrder) {
        const map = Object.fromEntries(routeSorted.map(s => [s.id, s]))
        return dragOrder.map(id => map[id]).filter(Boolean)
      }
      return routeSorted
    }
    if (dayFilter === 'pending')   return rawDaySchedules.filter(s => s.status !== 'completed')
    if (dayFilter === 'completed') return rawDaySchedules.filter(s => s.status === 'completed')
    return rawDaySchedules
  })()

  function handleDragPointerDown(e, schedule) {
    if (!inRouteMode) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDraggingId(schedule.id)
    setDragOrder(routeSorted.map(s => s.id))
  }
  function handleDragPointerMove(e) {
    if (!draggingId) return
    const el = document.elementFromPoint(e.clientX, e.clientY)
    const card = el?.closest('[data-schedule-id]')
    if (!card) return
    const overId = card.getAttribute('data-schedule-id')
    if (!overId || overId === draggingId) return
    setDragOrder(prev => {
      if (!prev) return prev
      const from = prev.indexOf(draggingId)
      const to   = prev.indexOf(overId)
      if (from < 0 || to < 0 || from === to) return prev
      const next = [...prev]
      next.splice(from, 1)
      next.splice(to, 0, draggingId)
      return next
    })
  }
  async function handleDragPointerUp() {
    if (!draggingId || !dragOrder) { setDraggingId(null); setDragOrder(null); return }
    const finalOrder = dragOrder
    setDraggingId(null)
    setDragOrder(null)
    try {
      await Promise.all(finalOrder.map((id, i) => updateSchedule(id, { routeIndex: i })))
      loadData()
    } catch {
      toast.error(translate('common', 'error'))
    }
  }

  const clientMap             = Object.fromEntries(clients.map(c => [c.id, c]))
  const selectedClientObj     = clients.find(c => c.id === selectedClient)
  const totalJobsThisMonth    = schedules.length

  // Owner calendar member-colors: map each crew member → their color (their saved
  // memberColor, else a palette default) so the owner sees at a glance who's on
  // each job. Used to tint the owner's OWN jobs that are assignedTo a member.
  const memberColorMap = Object.fromEntries(teamMembers.map((m, i) => [
    m.memberUid,
    { color: m.memberColor || CREW_PALETTE[i % CREW_PALETTE.length], name: m.inviteName || m.memberEmail || (lang === 'es' ? 'Miembro' : 'Member') },
  ]))

  // ── Reschedule preview derivations ───────────────────────────────────────
  // The set of jobs the current reschedule will move, how many clients will
  // actually be texted (valid phone only), and a live preview of the exact
  // message the FIRST affected client will receive (so the contractor never
  // sends blind). Day mode can span multiple clients/languages, so the preview
  // is labeled as a sample.
  const rescheduleJobs = rescheduleMode === 'single'
    ? (rescheduleJob ? [rescheduleJob] : [])
    : pendingDayJobs
  const reschedNotifyCount = rescheduleNotify
    ? rescheduleJobs.filter(j => {
        const phone = clientMap[j.clientId]?.phone || j.clientPhone
        return phone && validatePhone(phone)
      }).length
    : 0
  const reschedPreview = (() => {
    const j = rescheduleJobs[0]
    if (!j || !rescheduleDate) return null
    const c         = clientMap[j.clientId]
    const cLang     = c?.language === 'es' ? 'es' : 'en'
    const time      = rescheduleMode === 'single' ? rescheduleTime : j.time
    const body = buildRescheduleSms({
      name:      c?.name || j.clientName || (cLang === 'es' ? 'Cliente' : 'Customer'),
      business:  profile?.businessName || profile?.displayName || '',
      oldDate:   formatDateLocalized(dateFromStr(j.serviceDate), 'EEE, MMM d', cLang),
      newDate:   formatDateLocalized(dateFromStr(rescheduleDate), 'EEE, MMM d', cLang),
      time,
      reason:    rescheduleReason,
      clientLang: cLang,
    })
    const stop = cLang === 'es' ? 'Responda STOP para cancelar. – YardSync' : 'Reply STOP to opt out. – YardSync'
    return { text: `${body}\n${stop}`, lang: cLang, sample: rescheduleMode === 'day' && rescheduleJobs.length > 1 }
  })()

  const walkInBase           = walkInInvoiceTarget?.basePrice || 0
  const walkInInvAddonTotal  = getAddonTotal(walkInInvAddons, walkInInvVariables)
  const walkInMaterialsList  = walkInInvoiceTarget?.materials || []
  const walkInMaterialsTotal = walkInMaterialsList.reduce((s, m) => s + (m.totalCents || 0), 0)
  const walkInInvoiceTotal   = walkInBase + walkInInvAddonTotal + walkInMaterialsTotal

  if (!mounted) return null

  return (
    <AppShell>
      <div className="page-content">
        <PageHeader
          title={translate('calendar', 'title')}
          subtitle={`${totalJobsThisMonth} ${translate('calendar', 'jobs_in')} ${formatDateLocalized(currentDate, 'month_year', lang).split(' ')[0]}`}
        />

        <div className="px-4 py-4 max-w-lg mx-auto space-y-4">

          <div className="flex items-center justify-between">
            <button onClick={() => { setCurrentDate(d => new Date(d.getFullYear(), d.getMonth() - 1)); setSelectedDay(null) }} aria-label="Previous month" className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors">
              <ChevronLeft size={18} className="text-gray-600" />
            </button>
            <h2 className="text-[16px] font-semibold text-gray-900">{formatDateLocalized(currentDate, 'MMMM yyyy', lang)}</h2>
            <button onClick={() => { setCurrentDate(d => new Date(d.getFullYear(), d.getMonth() + 1)); setSelectedDay(null) }} aria-label="Next month" className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors">
              <ChevronRight size={18} className="text-gray-600" />
            </button>
          </div>

          {/* Crew color legend — only when I'm a member of other crews */}
          {Object.keys(crewColorMap).length > 0 && (
            <div className="flex items-center gap-3 flex-wrap text-[11px]">
              <span className="inline-flex items-center gap-1 text-gray-600"><span className="w-2.5 h-2.5 rounded-full bg-brand-500" /> {lang === 'es' ? 'Tú' : 'You'}</span>
              {Object.values(crewColorMap).map((c, i) => (
                <span key={i} className="inline-flex items-center gap-1 text-gray-600"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} /> {c.name}</span>
              ))}
            </div>
          )}

          {/* Team-member legend — for owners who assign jobs to their crew. */}
          {teamMembers.length > 0 && (
            <div className="flex items-center gap-3 flex-wrap text-[11px]">
              <span className="inline-flex items-center gap-1 text-gray-600"><span className="w-2.5 h-2.5 rounded-full bg-brand-500" /> {lang === 'es' ? 'Yo' : 'Me'}</span>
              {teamMembers.map((m, i) => {
                const c = memberColorMap[m.memberUid]
                return <span key={m.id} className="inline-flex items-center gap-1 text-gray-600"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} /> {c.name}</span>
              })}
            </div>
          )}

          <Card padding={false}>
            <div className="p-3">
              <div className="grid grid-cols-7 mb-1">
                {(lang === 'es' ? ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'] : ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']).map(d => (
                  <div key={d} className="text-center text-[10px] font-medium text-gray-400 py-1">{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-y-1">
                {[...Array(startPad)].map((_, i) => <div key={`pad-${i}`} />)}
                {monthDays.map(date => {
                  const daySchedules = getSchedulesForDay(date)
                  const hasJobs      = daySchedules.length > 0
                  const isSelected   = selectedDay && isSameDay(date, selectedDay)
                  const todayDate    = isToday(date)
                  const jobCount     = daySchedules.length
                  return (
                    <button key={date.toISOString()} onClick={() => setSelectedDay(date)}
                      className={`relative flex flex-col items-center justify-start pt-1 pb-1 rounded-xl transition-all h-10 ${isSelected ? 'bg-brand-600 text-white' : ''} ${todayDate && !isSelected ? 'bg-brand-50 text-brand-700 font-semibold' : ''} ${!isSelected && !todayDate ? 'hover:bg-gray-50 text-gray-700' : ''}`}>
                      <span className="text-[12px] font-medium leading-none">{fmt(date, 'd')}</span>
                      {hasJobs && (
                        <div className="flex items-center gap-0.5 mt-0.5">
                          {jobCount <= 3
                            ? [...Array(jobCount)].map((_, i) => <div key={i} className={`w-1 h-1 rounded-full ${isSelected ? 'bg-white' : 'bg-brand-500'}`} />)
                            : <span className={`text-[9px] font-bold ${isSelected ? 'text-white' : 'text-brand-500'}`}>{jobCount}</span>}
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          </Card>

          {selectedDay && (
            <div className="animate-fade-up">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-[14px] font-semibold text-gray-800">{formatDateLocalized(selectedDay, 'EEEE, MMMM d', lang)}</h3>
                {!scopedWorker && (
                  <div className="flex items-center gap-2">
                    <Button icon={Zap} size="sm" variant="secondary" onClick={openWalkInModal}>
                      {lang === 'es' ? 'Ocasional' : 'Walk-in'}
                    </Button>
                    <Button icon={Plus} size="sm" onClick={openAddModal} disabled={clients.length === 0}>
                      {translate('calendar', 'add_job')}
                    </Button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 mb-3 overflow-x-auto -mx-1 px-1 pb-1">
                {[
                  { key: 'all',       labelEn: 'All',       labelEs: 'Todos',       count: dayCounts.all },
                  { key: 'pending',   labelEn: 'Pending',   labelEs: 'Pendientes',  count: dayCounts.pending },
                  { key: 'completed', labelEn: 'Completed', labelEs: 'Completados', count: dayCounts.completed },
                  { key: 'route',     labelEn: 'Set route', labelEs: 'Ruta',        icon: Route },
                ].map(chip => {
                  const active = dayFilter === chip.key
                  const Icon = chip.icon
                  return (
                    <button
                      key={chip.key}
                      type="button"
                      onClick={() => setDayFilter(chip.key)}
                      className={`flex items-center gap-1 whitespace-nowrap px-3 py-1.5 rounded-full text-[12px] font-medium transition-colors border ${active ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-600 border-gray-200 hover:border-brand-300'}`}
                    >
                      {Icon && <Icon size={12} />}
                      <span>{lang === 'es' ? chip.labelEs : chip.labelEn}</span>
                      {typeof chip.count === 'number' && (
                        <span className={`text-[10px] font-semibold ${active ? 'text-white/80' : 'text-gray-400'}`}>{chip.count}</span>
                      )}
                    </button>
                  )
                })}
              </div>

              {inRouteMode && rawDaySchedules.length > 0 && (
                <p className="text-[11px] text-gray-500 mb-2">
                  {lang === 'es' ? 'Arrastra la manija para ordenar tu ruta del día.' : 'Drag the handle to reorder jobs into your driving route.'}
                </p>
              )}

              {!inRouteMode && pendingDayJobs.length > 0 && (
                <div className="flex justify-end mb-2">
                  <button
                    type="button"
                    onClick={openRescheduleDay}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-600 hover:text-brand-700"
                  >
                    <CalendarClock size={13} />
                    {lang === 'es' ? 'Reprogramar el día' : 'Reschedule day'}
                  </button>
                </div>
              )}

              {loading ? <Skeleton className="h-16" /> : selectedDaySchedules.length === 0 ? (
                <Card className="text-center py-6">
                  <CalendarDays size={24} className="text-gray-300 mx-auto mb-2" />
                  <p className="text-[13px] text-gray-400">{translate('calendar', 'no_jobs')}</p>
                </Card>
              ) : (
                <div className="space-y-2">
                  {selectedDaySchedules.map((schedule, idx) => {
                    const client    = clientMap[schedule.clientId]
                    const done      = schedule.status === 'completed'
                    const hasAddons = schedule.addons?.length > 0
                    const isOpen    = expandedId === schedule.id
                    // Crew job (assigned to me in someone else's business): no local
                    // client doc — render from the denormalized fields + crew color.
                    const crew = (schedule.gardenerUid && user?.uid && schedule.gardenerUid !== user.uid) ? crewColorMap[schedule.gardenerUid] : null
                    // My OWN job assigned to a crew member → tint by that member's
                    // color (owner keeps full controls; this is display-only).
                    const teamOnJob = !crew ? crewMembersOf(schedule.assignedTeam || (schedule.assignedTo ? [schedule.assignedTo] : [])) : []
                    const teamCount = teamOnJob.length
                    const assignedMember = teamCount === 1 ? memberColorMap[teamOnJob[0]] : null
                    const ownerOnJob = !crew && Array.isArray(schedule.assignedTeam) && schedule.assignedTeam.includes(ownerUid) && teamCount >= 1
                    const dotStyle = crew ? { backgroundColor: crew.color } : (assignedMember ? { backgroundColor: assignedMember.color } : undefined)
                    return (
                      <div key={schedule.id} data-schedule-id={schedule.id}>
                      <Card padding={false} className={draggingId === schedule.id ? 'opacity-60 ring-2 ring-brand-400' : ''}>
                        <div className="flex items-center">
                        {inRouteMode && (
                          <div
                            className="flex flex-col items-center gap-0.5 pl-2 pr-1 py-3 touch-none cursor-grab active:cursor-grabbing select-none"
                            onPointerDown={(e) => handleDragPointerDown(e, schedule)}
                            onPointerMove={handleDragPointerMove}
                            onPointerUp={handleDragPointerUp}
                            onPointerCancel={handleDragPointerUp}
                          >
                            <GripVertical size={16} className="text-gray-400" />
                            <span className="text-[10px] font-bold text-brand-600 mt-0.5">{idx + 1}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedId(isOpen ? null : schedule.id)}
                          className="flex-1 w-full p-3 flex items-center gap-3 text-left"
                        >
                          <div className={`w-2 h-2 rounded-full flex-shrink-0 ${(crew || assignedMember) ? '' : (done ? 'bg-brand-500' : 'bg-amber-400')}`} style={dotStyle} />
                          <div className="flex-1 min-w-0">
                            <p className={`text-[13px] font-medium ${done ? 'text-gray-400 line-through' : 'text-gray-900'}`}>
                              {client?.name || schedule.clientName}
                              {schedule.isWalkIn && (
                                <span className="ml-1.5 text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full font-medium">
                                  {lang === 'es' ? 'Ocasional' : 'Walk-in'}
                                </span>
                              )}
                              {crew && (
                                <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium" style={{ backgroundColor: crew.color + '22', color: crew.color }}>
                                  {crew.name}
                                </span>
                              )}
                              {ownerOnJob && (
                                <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-brand-100 text-brand-700">
                                  {lang === 'es' ? 'Yo' : 'Me'}
                                </span>
                              )}
                              {teamCount > 1 && (
                                <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-gray-100 text-gray-600">
                                  {lang === 'es' ? `Equipo (${teamCount})` : `Team (${teamCount})`}
                                </span>
                              )}
                              {assignedMember && (
                                <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium" style={{ backgroundColor: assignedMember.color + '22', color: assignedMember.color }}>
                                  {assignedMember.name}
                                </span>
                              )}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                              <span className="text-[11px] text-gray-400">{schedule.time}</span>
                              {!schedule.isWalkIn && !crew && <Badge label={translate('packages', badgePackageType(client)) || badgePackageType(client)} variant={badgePackageType(client)} />}
                              {crew && schedule.serviceLabel && <span className="text-[11px] text-gray-500">{schedule.serviceLabel}</span>}
                              {crew && schedule.serviceAddress && <span className="text-[11px] text-gray-400 truncate max-w-[160px]">· {schedule.serviceAddress}</span>}
                              {schedule.isWalkIn && schedule.basePrice > 0 && <span className="text-[11px] text-brand-600 font-medium">{formatCents(schedule.basePrice)}</span>}
                              {schedule.isRecurring && (
                                <div className="flex items-center gap-0.5">
                                  <RefreshCw size={9} className="text-brand-400" />
                                  <span className="text-[10px] text-brand-500 font-medium">{translate('calendar', 'recurring')}</span>
                                </div>
                              )}
                              {hasAddons && <span className="text-[10px] bg-brand-50 text-brand-700 px-1.5 py-0.5 rounded-full font-medium">+{schedule.addons.length} {lang === 'es' ? 'adicionales' : 'add-ons'}</span>}
                              {schedule.materials?.length > 0 && (
                                <span className="text-[10px] bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded-full font-medium">
                                  📦 {translate('materials', 'attachedBadge')}: {formatCents(schedule.materialsTotal || 0)}
                                </span>
                              )}
                              {schedule.smsSent && <span className="text-[11px] text-brand-600 font-medium">SMS ✓</span>}
                            </div>
                          </div>
                          <ChevronDown size={16} className={`text-gray-400 flex-shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                        </button>
                        </div>

                        {isOpen && crew && (
                          <div className="px-3 pb-3 pt-1 border-t border-gray-100 space-y-2">
                            {schedule.serviceAddress && (
                              // Tappable → opens the phone's maps app (universal link;
                              // the OS picks Google/Apple Maps). One-tap routing for the
                              // crew member in the field.
                              <a
                                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(schedule.serviceAddress)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-2 bg-gray-50 rounded-lg px-3 py-2 hover:bg-brand-50 transition-colors"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-[10px] text-gray-400 font-medium uppercase mb-0.5">{lang === 'es' ? 'Dirección' : 'Address'}</p>
                                  <p className="text-[12px] text-gray-600 truncate">{schedule.serviceAddress}</p>
                                </div>
                                <span className="flex items-center gap-1 text-[11px] font-medium text-brand-700 flex-shrink-0">
                                  <Navigation size={13} /> {lang === 'es' ? 'Ir' : 'Navigate'}
                                </span>
                              </a>
                            )}
                            {/* Full job scope — the package + any add-on items to
                                perform (labels only, never prices). */}
                            {(schedule.serviceLabel || (schedule.addons || []).some(a => a.label)) && (
                              <div className="bg-gray-50 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-gray-400 font-medium uppercase mb-1">{lang === 'es' ? 'Servicios' : 'Services'}</p>
                                <ul className="text-[12px] text-gray-700 space-y-0.5">
                                  {schedule.serviceLabel && <li className="flex gap-1.5"><span className="text-brand-500">•</span>{schedule.serviceLabel}</li>}
                                  {(schedule.addons || []).filter(a => a.label).map((a, i) => (
                                    <li key={i} className="flex gap-1.5"><span className="text-brand-500">•</span>{a.label}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {/* Who else is on this job (co-assignees) — so the worker
                                knows if they're solo, with a teammate, or with the owner. */}
                            {(() => {
                              const others = (schedule.assignedTeam || []).filter(uid => uid !== user?.uid)
                              if (!others.length) return null
                              const labels = [(lang === 'es' ? 'Tú' : 'You'), ...others.map(uid => schedule.assignedTeamNames?.[uid] || (uid === schedule.gardenerUid ? (lang === 'es' ? 'Dueño' : 'Owner') : (lang === 'es' ? 'Compañero' : 'Teammate')))]
                              return (
                                <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
                                  <Users size={12} className="text-gray-400 flex-shrink-0" />
                                  <span>{lang === 'es' ? 'En este trabajo: ' : 'On this job: '}<span className="font-medium text-gray-700">{labels.join(' + ')}</span></span>
                                </div>
                              )
                            })()}
                            {/* Crew note (pets/animals, gate code, callback #) — set by
                                the owner, denormalized so the worker sees it here. */}
                            {schedule.crewNote && (
                              <div className="bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-amber-700 font-medium uppercase mb-0.5">{lang === 'es' ? 'Nota del trabajo' : 'Job note'}</p>
                                <p className="text-[12px] text-amber-900 whitespace-pre-line">{schedule.crewNote}</p>
                              </div>
                            )}
                            {!done && (
                              <Button icon={CheckCircle2} size="sm" variant="secondary" fullWidth onClick={() => { setExpandedId(null); handleComplete(schedule) }}>
                                {lang === 'es' ? 'Marcar completado' : 'Mark complete'}
                              </Button>
                            )}
                          </div>
                        )}
                        {isOpen && !crew && (
                          <div className="px-3 pb-3 pt-1 border-t border-gray-100 space-y-2">
                            {client?.notes && (
                              <div className="bg-gray-50 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-gray-400 font-medium uppercase mb-0.5">{translate('calendar_extra', 'notes')}</p>
                                <p className="text-[12px] text-gray-500 italic">{client.notes}</p>
                              </div>
                            )}
                            {teamMembers.length > 0 && (() => {
                              const cur = schedule.assignedTeam || (schedule.assignedTo ? [schedule.assignedTo] : [])
                              const meOn = cur.includes(ownerUid)
                              const memN = crewMembersOf(cur).length
                              return (
                                <div>
                                  <label className="text-[10px] text-gray-400 font-medium uppercase">{lang === 'es' ? 'Asignar a' : 'Assign to'}</label>
                                  <div className="flex flex-wrap gap-1.5 mt-1">
                                    <button type="button" onClick={() => toggleAssignee(schedule, ownerUid)}
                                      className={`text-[12px] font-medium px-2.5 py-1 rounded-full border transition-colors ${meOn ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
                                      {lang === 'es' ? 'Yo' : 'Me'}
                                    </button>
                                    {teamMembers.map(m => {
                                      const on = cur.includes(m.memberUid)
                                      return (
                                        <button key={m.id} type="button" onClick={() => toggleAssignee(schedule, m.memberUid)}
                                          className={`text-[12px] font-medium px-2.5 py-1 rounded-full border transition-colors ${on ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
                                          {m.inviteName || m.memberEmail || (lang === 'es' ? 'Miembro' : 'Member')}
                                        </button>
                                      )
                                    })}
                                  </div>
                                  <p className="text-[10px] text-gray-400 mt-1">
                                    {cur.length === 0
                                      ? (lang === 'es' ? 'Sin asignar (yo)' : 'Unassigned (me)')
                                      : [meOn ? (lang === 'es' ? 'Yo' : 'Me') : null, memN ? `${memN} ${lang === 'es' ? 'del equipo' : 'crew'}` : null].filter(Boolean).join(' + ')}
                                  </p>
                                </div>
                              )
                            })()}
                            {/* Crew note the worker will see (pets/gate code/callback). */}
                            {teamMembers.length > 0 && (() => {
                              const draft = noteDrafts[schedule.id] ?? (schedule.crewNote || '')
                              return (
                                <div>
                                  <label className="text-[10px] text-gray-400 font-medium uppercase">{lang === 'es' ? 'Nota para el equipo' : 'Note for the crew'}</label>
                                  <textarea
                                    value={draft}
                                    onChange={e => setNoteDrafts(d => ({ ...d, [schedule.id]: e.target.value }))}
                                    rows={2} maxLength={300}
                                    placeholder={lang === 'es' ? 'Perro en el patio · Código de puerta 1234' : 'Dog in the yard · Gate code 1234'}
                                    className="w-full mt-1 rounded-lg border border-gray-200 text-[12px] px-2 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500 resize-none"
                                  />
                                  {draft.trim() !== (schedule.crewNote || '') && (
                                    <button onClick={() => saveCrewNote(schedule)} className="text-[11px] text-brand-700 font-medium mt-1 hover:text-brand-800">
                                      {lang === 'es' ? 'Guardar nota' : 'Save note'}
                                    </button>
                                  )}
                                </div>
                              )
                            })()}
                            {!done && (
                              <>
                                <div className="grid grid-cols-2 gap-2">
                                  <Button icon={DollarSign} size="sm" loading={sendingInvoiceId === schedule.id} onClick={() => handleSendInvoice(schedule)}>
                                    {lang === 'es' ? 'Enviar factura' : 'Send invoice'}
                                  </Button>
                                  <Button icon={Package} size="sm" variant="secondary" onClick={() => { setExpandedId(null); openMaterials(schedule) }}>
                                    {lang === 'es' ? 'Materiales' : 'Add material'}
                                  </Button>
                                  <Button icon={CheckCircle2} size="sm" variant="secondary" onClick={() => { setExpandedId(null); handleComplete(schedule) }}>
                                    {lang === 'es' ? 'Completar' : 'Mark complete'}
                                  </Button>
                                  <Button icon={CalendarClock} size="sm" variant="secondary" onClick={() => openReschedule(schedule)}>
                                    {lang === 'es' ? 'Reprogramar' : 'Reschedule'}
                                  </Button>
                                  <Button icon={Plus} size="sm" variant="secondary" onClick={() => openExtraModal(schedule)}>
                                    {lang === 'es' ? 'Servicio extra' : 'Add extra service'}
                                  </Button>
                                </div>
                                <Button icon={Trash2} size="sm" variant="ghost" fullWidth onClick={() => { setExpandedId(null); promptDelete(schedule) }}>
                                  {lang === 'es' ? 'Eliminar' : 'Delete'}
                                </Button>
                              </>
                            )}
                            {done && (
                              <Button icon={Trash2} size="sm" variant="ghost" fullWidth onClick={() => { setExpandedId(null); promptDelete(schedule) }}>
                                {lang === 'es' ? 'Eliminar' : 'Delete'}
                              </Button>
                            )}
                            {schedule.clientId && (
                              <button onClick={() => router.push(`/clients/${schedule.clientId}`)} className="w-full text-[11px] text-brand-600 hover:underline pt-1">
                                {lang === 'es' ? 'Ver perfil del cliente →' : 'View client profile →'}
                              </button>
                            )}
                          </div>
                        )}
                      </Card>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {!selectedDay && <EmptyState icon={CalendarDays} title={translate('calendar', 'tap_day')} description={translate('calendar', 'dots_show')} />}
        </div>
      </div>

      {/* Add job modal */}
      <Modal
        open={showAddModal} onClose={() => { setShowAddModal(false); setAssignJobTeam([]); setCrewNote('') }}
        title={`${translate('calendar', 'add_job')} — ${selectedDay ? fmt(selectedDay, 'MMM d') : ''}`}
        footer={<>
          <Button variant="secondary" fullWidth onClick={() => setShowAddModal(false)}>{translate('common', 'cancel')}</Button>
          <Button fullWidth loading={saving} onClick={handleAddSchedule}>
            {repeatMode === 'none' ? translate('calendar', 'add_job') : `${translate('calendar', 'schedule')} ${occurrences} ${translate('calendar', 'visits')}`}
          </Button>
        </>}
      >
        <div className="space-y-4">
          <Input
            type="date"
            label={lang === 'es' ? 'Comenzando el' : 'Starting on'}
            value={selectedDay ? toDateStr(selectedDay) : ''}
            min={toDateStr(new Date())}
            hint={repeatMode !== 'none'
              ? (lang === 'es' ? 'Fecha de la primera visita' : 'Date of the first visit')
              : undefined}
            onChange={e => {
              const v = e.target.value
              if (!v) return
              const [y, m, d] = v.split('-').map(Number)
              setSelectedDay(new Date(y, m - 1, d))
            }}
          />
          <Select label={translate('calendar', 'client')} value={selectedClient} onChange={e => handleClientSelect(e.target.value)}>
            {clients
              .filter(c => c.leadStatus !== 'new' && c.leadStatus !== 'dismissed')
              .map(c => <option key={c.id} value={c.id}>{c.name} — {translate('packages', badgePackageType(c)) || badgePackageType(c)}</option>)}
          </Select>
          <Select label={translate('calendar', 'time')} value={selectedTime} onChange={e => setSelectedTime(e.target.value)}>
            {TIMES.map(t => <option key={t} value={t}>{t}</option>)}
          </Select>
          <Select label={translate('calendar', 'repeat')} value={repeatMode} onChange={e => setRepeatMode(e.target.value)}
            hint={selectedClientObj?.recurrence && selectedClientObj.recurrence !== 'onetime'
              ? `${selectedClientObj.name}: ${REPEAT_OPTIONS.find(o => o.value === selectedClientObj.recurrence)?.label || ''}`
              : undefined}>
            {REPEAT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          {/* Assign to Me (owner) and/or crew member(s) — tap to toggle, multi-select. */}
          {teamMembers.length > 0 && (() => {
            const memberUids = teamMembers.map(m => m.memberUid)
            const allMembers = memberUids.length > 0 && memberUids.every(u => assignJobTeam.includes(u))
            const meOn = assignJobTeam.includes(ownerUid)
            const memN = crewMembersOf(assignJobTeam).length
            return (
              <div>
                <label className="block text-[13px] font-medium text-gray-700 mb-1.5">{lang === 'es' ? 'Asignar a' : 'Assign to'}</label>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button"
                    onClick={() => setAssignJobTeam(meOn ? assignJobTeam.filter(u => u !== ownerUid) : [...assignJobTeam, ownerUid])}
                    className={`text-[12.5px] font-medium px-3 py-1.5 rounded-full border transition-colors ${meOn ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
                    {lang === 'es' ? 'Yo' : 'Me'}
                  </button>
                  {teamMembers.length > 1 && (
                    <button type="button"
                      onClick={() => setAssignJobTeam(allMembers ? assignJobTeam.filter(u => !memberUids.includes(u)) : Array.from(new Set([...assignJobTeam, ...memberUids])))}
                      className={`text-[12.5px] font-medium px-3 py-1.5 rounded-full border transition-colors ${allMembers ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
                      {lang === 'es' ? 'Todo el equipo' : 'Whole crew'}
                    </button>
                  )}
                  {teamMembers.map(m => {
                    const on = assignJobTeam.includes(m.memberUid)
                    return (
                      <button key={m.id} type="button"
                        onClick={() => setAssignJobTeam(on ? assignJobTeam.filter(u => u !== m.memberUid) : [...assignJobTeam, m.memberUid])}
                        className={`text-[12.5px] font-medium px-3 py-1.5 rounded-full border transition-colors ${on ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
                        {m.inviteName || m.memberEmail || (lang === 'es' ? 'Miembro' : 'Member')}
                      </button>
                    )
                  })}
                </div>
                <p className="text-[11px] text-gray-400 mt-1">
                  {assignJobTeam.length === 0
                    ? (lang === 'es' ? 'Sin asignar (yo)' : 'Unassigned (me)')
                    : [meOn ? (lang === 'es' ? 'Yo' : 'Me') : null, memN ? `${memN} ${lang === 'es' ? 'del equipo' : 'crew'}` : null].filter(Boolean).join(' + ')}
                </p>
              </div>
            )
          })()}
          {/* Note for the crew — pets/animals, gate code, callback #. Worker-visible. */}
          {teamMembers.length > 0 && (
            <div>
              <label className="block text-[13px] font-medium text-gray-700 mb-1.5">{lang === 'es' ? 'Nota para el equipo (opcional)' : 'Note for the crew (optional)'}</label>
              <textarea
                value={crewNote}
                onChange={e => setCrewNote(e.target.value)}
                rows={2}
                maxLength={300}
                placeholder={lang === 'es' ? 'Perro en el patio · Código de puerta 1234 · Llamar al llegar' : 'Dog in the yard · Gate code 1234 · Call on arrival'}
                className="w-full rounded-lg border border-gray-200 text-[13px] px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500 resize-none"
              />
            </div>
          )}
          {repeatMode !== 'none' && (
            <Select label={translate('calendar', 'occurrences')} value={occurrences} onChange={e => setOccurrences(e.target.value)}>
              {OCCURRENCE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label} {translate('calendar', 'visits')}</option>)}
            </Select>
          )}
          {repeatMode !== 'none' && previewDates.length > 0 && (
            <div>
              <button onClick={() => setShowPreview(!showPreview)} className="text-[12px] text-brand-600 font-medium">
                {showPreview ? translate('calendar', 'hide') : translate('calendar', 'preview')}
              </button>
              {showPreview && (
                <div className="mt-2 bg-brand-50 rounded-xl p-3 max-h-40 overflow-y-auto">
                  {previewDates.map((date, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-brand-500 flex-shrink-0" />
                      <p className="text-[12px] text-brand-700">{fmt(date, 'EEE, MMM d yyyy')}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="border-t border-gray-100 pt-3">
            <AddonSelector addonServices={addonServices} lang={lang} fixedAddons={selectedAddons} setFixedAddons={setSelectedAddons} variables={variableInputs} setVariables={setVariableInputs} />
          </div>
        </div>
      </Modal>

      {/* Reschedule modal (single job or whole day) */}
      <Modal
        open={rescheduleMode !== null}
        onClose={closeReschedule}
        title={rescheduleMode === 'day'
          ? (lang === 'es' ? 'Reprogramar el día' : 'Reschedule the day')
          : (lang === 'es' ? 'Reprogramar trabajo' : 'Reschedule job')}
        footer={<>
          <Button variant="secondary" fullWidth onClick={closeReschedule}>{translate('common', 'cancel')}</Button>
          <Button fullWidth loading={rescheduleSaving} onClick={handleRescheduleConfirm}>
            {reschedNotifyCount > 0
              ? (lang === 'es' ? `Reprogramar y avisar a ${reschedNotifyCount}` : `Reschedule & text ${reschedNotifyCount}`)
              : (lang === 'es' ? 'Reprogramar' : 'Reschedule')}
          </Button>
        </>}
      >
        <div className="space-y-4">
          <p className="text-[13px] text-gray-600">
            {rescheduleMode === 'day'
              ? (lang === 'es'
                  ? `Mover ${pendingDayJobs.length === 1 ? 'el trabajo' : `los ${pendingDayJobs.length} trabajos`}${selectedDay ? ` del ${fmt(selectedDay, 'MMM d')}` : ''} a una nueva fecha. Cada uno conserva su hora.`
                  : `Move ${pendingDayJobs.length === 1 ? 'the job' : `all ${pendingDayJobs.length} jobs`}${selectedDay ? ` on ${fmt(selectedDay, 'MMM d')}` : ''} to a new date. Each keeps its time.`)
              : (lang === 'es'
                  ? `Mover el trabajo de ${rescheduleJob?.clientName || clientMap[rescheduleJob?.clientId]?.name || ''} a una nueva fecha y hora.`
                  : `Move ${rescheduleJob?.clientName || clientMap[rescheduleJob?.clientId]?.name || ''}'s job to a new date and time.`)}
          </p>

          <Input
            type="date"
            label={lang === 'es' ? 'Nueva fecha' : 'New date'}
            value={rescheduleDate}
            min={toDateStr(new Date())}
            onChange={e => setRescheduleDate(e.target.value)}
          />

          {rescheduleMode === 'single' && (
            <Select
              label={lang === 'es' ? 'Nueva hora' : 'New time'}
              value={rescheduleTime}
              onChange={e => setRescheduleTime(e.target.value)}
            >
              {TIMES.map(t => <option key={t} value={t}>{t}</option>)}
            </Select>
          )}

          <div className="border-t border-gray-100 pt-3 space-y-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rescheduleNotify}
                onChange={e => setRescheduleNotify(e.target.checked)}
                className="w-4 h-4 accent-brand-600"
              />
              <span className="text-[13px] text-gray-700">
                {lang === 'es' ? 'Avisar a los clientes por SMS' : 'Notify clients by SMS'}
              </span>
            </label>

            {rescheduleNotify && (
              <>
                <Select
                  label={lang === 'es' ? 'Motivo (para el mensaje)' : 'Reason (for the message)'}
                  value={rescheduleReason}
                  onChange={e => setRescheduleReason(e.target.value)}
                >
                  <option value="generic">{lang === 'es' ? 'Cambio de programación' : 'Schedule change'}</option>
                  <option value="weather">{lang === 'es' ? 'Por el clima' : 'Weather'}</option>
                  <option value="emergency">{lang === 'es' ? 'Emergencia' : 'Emergency'}</option>
                </Select>
                {reschedNotifyCount > 0 && reschedPreview && (
                  <div className="bg-gray-50 border border-gray-200 rounded-xl p-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">
                        {lang === 'es' ? 'Vista previa del mensaje' : 'Message preview'}
                      </p>
                      {reschedPreview.sample && (
                        <span className="text-[10px] text-gray-400">
                          {lang === 'es' ? 'ejemplo · cada cliente en su idioma' : 'sample · each client in their language'}
                        </span>
                      )}
                    </div>
                    <p className="text-[12px] text-gray-700 whitespace-pre-line leading-snug">{reschedPreview.text}</p>
                    <p className="text-[10px] text-gray-400 mt-1.5">
                      {reschedPreview.lang === 'es' ? 'También se incluye un enlace al calendario.' : 'A calendar link is also attached.'}
                    </p>
                  </div>
                )}
                {reschedNotifyCount > 0 ? (
                  <p className="text-[11px] text-gray-400">
                    {lang === 'es'
                      ? 'Solo se envía a clientes con teléfono válido. Se agrega “Responda STOP para cancelar”.'
                      : 'Sent only to clients with a valid phone. “Reply STOP to opt out” is added automatically.'}
                  </p>
                ) : (
                  <div className="bg-amber-50 border border-amber-100 rounded-xl p-3">
                    <p className="text-[12px] text-amber-700">
                      {lang === 'es'
                        ? 'Ningún cliente con teléfono válido — no se enviará ningún mensaje.'
                        : 'No clients with a valid phone — no message will be sent.'}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </Modal>

      {/* Walk-in modal */}
      <Modal
        open={showWalkIn} onClose={() => setShowWalkIn(false)}
        title={lang === 'es' ? `Cliente ocasional — ${selectedDay ? fmt(selectedDay, 'MMM d') : ''}` : `Walk-in client — ${selectedDay ? fmt(selectedDay, 'MMM d') : ''}`}
        footer={<>
          <Button variant="secondary" fullWidth onClick={() => setShowWalkIn(false)}>{translate('common', 'cancel')}</Button>
          <Button fullWidth loading={savingWalkIn} onClick={handleAddWalkIn} disabled={!walkInName.trim()}>{lang === 'es' ? 'Agregar trabajo' : 'Add job'}</Button>
        </>}
      >
        <div className="space-y-4">
          <div className="bg-amber-50 border border-amber-100 rounded-xl p-3">
            <p className="text-[12px] text-amber-700">
              {lang === 'es' ? 'Para trabajos únicos o servicios adicionales. Para clientes recurrentes, agrégalos en Clientes primero.' : 'For one-off jobs or add-on services for existing clients. For new recurring clients, add them in Clients first.'}
            </p>
          </div>
          <Input label={lang === 'es' ? 'Nombre del cliente *' : 'Client name *'} placeholder={lang === 'es' ? 'Juan García' : 'John Smith'} value={walkInName} onChange={e => setWalkInName(e.target.value)} />
          <div>
            <PhoneInput
              label={lang === 'es' ? 'Teléfono' : 'Phone number'}
              value={walkInPhone}
              onChange={val => { setWalkInPhone(val); setWalkInPhoneError('') }}
              error={walkInPhoneError}
            />
          </div>
          <Input
            label={lang === 'es' ? 'Email' : 'Email'}
            placeholder="client@example.com"
            type="email"
            value={walkInEmail}
            onChange={e => setWalkInEmail(e.target.value)}
          />
          <p className="text-[11px] text-gray-400 -mt-2">{lang === 'es' ? 'Teléfono o email requerido para enviar factura' : 'Phone or email required to send invoice'}</p>
          <Input label={lang === 'es' ? 'Precio base' : 'Base job price'} placeholder="65" type="number" min="0" step="0.01" prefix="$" value={walkInPrice} onChange={e => setWalkInPrice(e.target.value)}
            hint={lang === 'es' ? 'Tarifa YardSync 5.5% aplica' : '5.5% YardSync fee applies'} />
          <Select label={translate('calendar', 'time')} value={walkInTime} onChange={e => setWalkInTime(e.target.value)}>
            {TIMES.map(t => <option key={t} value={t}>{t}</option>)}
          </Select>
          <div className="border-t border-gray-100 pt-3">
            <AddonSelector addonServices={addonServices} lang={lang} fixedAddons={walkInAddons} setFixedAddons={setWalkInAddons} variables={walkInVariables} setVariables={setWalkInVariables} />
          </div>
        </div>
      </Modal>

      {/* Walk-in invoice modal */}
      <Modal
        open={showWalkInInvoice} onClose={() => setShowWalkInInvoice(false)}
        title={lang === 'es' ? `Factura — ${walkInInvoiceTarget?.clientName || ''}` : `Invoice — ${walkInInvoiceTarget?.clientName || ''}`}
        footer={(() => {
          const cp = walkInInvoiceTarget?.clientPhone
          const ce = walkInInvoiceTarget?.clientEmail
          const has = { sms: !!cp, email: !!ce, both: !!cp && !!ce }
          const order = ['both', 'sms', 'email'].filter(c => has[c])
          const labels = { both: lang === 'es' ? 'Ambos' : 'Both', sms: lang === 'es' ? 'Texto' : 'Text', email: 'Email' }
          return <>
            <Button variant="secondary" fullWidth onClick={() => setShowWalkInInvoice(false)}>{translate('common', 'cancel')}</Button>
            {order.map((ch, i) => (
              <Button key={ch} variant={i === 0 ? 'primary' : 'secondary'} fullWidth loading={invoicingWalkIn} onClick={() => handleWalkInInvoice(ch)}>
                {labels[ch]}
              </Button>
            ))}
            {order.length === 0 && <Button fullWidth disabled>{lang === 'es' ? 'Sin teléfono ni email' : 'No phone or email'}</Button>}
            <p className="text-[11px] text-gray-500 text-center w-full">{lang === 'es' ? 'Total' : 'Total'}: {formatCents(walkInInvoiceTotal)}</p>
          </>
        })()}
      >
        <div className="space-y-4">
          <div className="bg-gray-50 rounded-xl p-3 space-y-1.5">
            <p className="text-[11px] font-medium text-gray-500 uppercase tracking-wide mb-2">{lang === 'es' ? 'Resumen' : 'Summary'}</p>
            <div className="flex justify-between text-[13px]">
              <span className="text-gray-600">{walkInInvoiceTarget?.clientName}</span>
              <span className="font-medium">{formatCents(walkInBase)}</span>
            </div>
            {walkInInvoiceTarget?.clientPhone && <p className="text-[11px] text-gray-400">{walkInInvoiceTarget.clientPhone}</p>}
            {walkInInvoiceTarget?.clientEmail && <p className="text-[11px] text-gray-400">{walkInInvoiceTarget.clientEmail}</p>}
            <div className="flex justify-between text-[12px]">
              <span className="text-gray-400">{lang === 'es' ? 'Tarifa YardSync (5.5%)' : 'YardSync fee (5.5%)'}</span>
              <span className="text-brand-600">{lang === 'es' ? 'deducido del pago' : 'deducted from payout'}</span>
            </div>
          </div>
          <AddonSelector addonServices={addonServices} lang={lang} fixedAddons={walkInInvAddons} setFixedAddons={setWalkInInvAddons} variables={walkInInvVariables} setVariables={setWalkInInvVariables} />
          <div className="bg-brand-50 border border-brand-100 rounded-xl p-4 space-y-1.5">
            <p className="text-[11px] font-medium text-brand-700 uppercase tracking-wide mb-2">{lang === 'es' ? 'Total de factura' : 'Invoice total'}</p>
            <div className="flex justify-between text-[13px]">
              <span className="text-brand-700">{lang === 'es' ? 'Base' : 'Base'}</span>
              <span className="font-medium text-brand-900">{formatCents(walkInBase)}</span>
            </div>
            {walkInInvAddonTotal > 0 && (
              <div className="flex justify-between text-[13px]">
                <span className="text-brand-700">{lang === 'es' ? 'Adicionales' : 'Add-ons'}</span>
                <span className="font-medium text-brand-900">{formatCents(walkInInvAddonTotal)}</span>
              </div>
            )}
            {walkInMaterialsTotal > 0 && (
              <div className="flex justify-between text-[13px]">
                <span className="text-amber-700">{lang === 'es' ? 'Materiales' : 'Materials'}</span>
                <span className="font-medium text-amber-800">{formatCents(walkInMaterialsTotal)}</span>
              </div>
            )}
            <label className="flex items-start gap-2 cursor-pointer border-t border-brand-200 pt-2 mt-1">
              <input
                type="checkbox"
                checked={coverFees}
                onChange={(e) => setCoverFees(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
              />
              <span className="text-[12px] leading-tight text-brand-800">
                <span className="font-semibold text-brand-900">
                  {lang === 'es' ? 'Incluir la comisión en mi precio' : 'Build the fee into my price'}
                </span>
                <br />
                {lang === 'es'
                  ? 'El cliente paga un poco más para que tú recibas tu precio completo.'
                  : 'Client pays a bit more so you keep your full price.'}
              </span>
            </label>
            {(() => {
              const billed = coverFees ? grossUpForFees(walkInInvoiceTotal) : walkInInvoiceTotal
              return (
                <div className="flex justify-between text-[15px] pt-1">
                  <span className="font-bold text-brand-900">{lang === 'es' ? 'Cliente paga' : 'Client pays'}</span>
                  <span className="font-bold text-brand-900">{formatCents(billed)}</span>
                </div>
              )
            })()}
          </div>
        </div>
      </Modal>

      {/* Delete modal */}
      <Modal
        open={showDeleteModal} onClose={() => { setShowDeleteModal(false); setDeleteTarget(null) }}
        title={translate('calendar', 'remove_visit')}
        footer={deleteTarget?.isRecurring ? (
          <div className="flex flex-col gap-2 w-full">
            <Button variant="secondary" fullWidth loading={deleting} onClick={handleDeleteOne}>{translate('calendar', 'remove_one')}</Button>
            <Button variant="danger" fullWidth loading={deleting} onClick={handleDeleteAll}>{translate('calendar', 'remove_all')}</Button>
            <Button variant="ghost" fullWidth onClick={() => { setShowDeleteModal(false); setDeleteTarget(null) }}>{translate('common', 'cancel')}</Button>
          </div>
        ) : <>
          <Button variant="secondary" fullWidth onClick={() => { setShowDeleteModal(false); setDeleteTarget(null) }}>{translate('common', 'cancel')}</Button>
          <Button variant="danger" fullWidth loading={deleting} onClick={handleDeleteOne}>{translate('common', 'remove')}</Button>
        </>}
      >
        {deleteTarget?.isRecurring ? (
          <div className="space-y-3">
            <div className="flex items-start gap-3 bg-amber-50 border border-amber-100 rounded-xl p-3">
              <AlertTriangle size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
              <p className="text-[13px] text-amber-700">{translate('calendar', 'recurring_warning')} <strong>{clientMap[deleteTarget?.clientId]?.name || deleteTarget?.clientName}</strong>.</p>
            </div>
            <p className="text-[12px] text-gray-400 text-center">{translate('calendar', 'completed_note')}</p>
          </div>
        ) : (
          <p className="text-[14px] text-gray-600">{translate('calendar', 'remove_visit')} — <strong>{clientMap[deleteTarget?.clientId]?.name || deleteTarget?.clientName}</strong>?</p>
        )}
      </Modal>

      {/* Materials modal */}
      <Modal
        open={!!materialsTarget}
        onClose={() => setMaterialsTarget(null)}
        title={`${translate('materials', 'title')} — ${clientMap[materialsTarget?.clientId]?.name || materialsTarget?.clientName || ''}`}
        footer={
          <>
            <Button variant="secondary" fullWidth onClick={() => setMaterialsTarget(null)}>
              {translate('common', 'cancel')}
            </Button>
            <Button fullWidth loading={materialsSaving} onClick={handleSaveMaterials}>
              {translate('materials', 'save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {materialsRows.length === 0 ? (
            <p className="text-[13px] text-gray-400 text-center py-4">{translate('materials', 'noMaterials')}</p>
          ) : (
            materialsRows.map((row, i) => (
              <div key={row.id} className="bg-gray-50 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] text-gray-400 font-medium">#{i + 1}</p>
                  <button onClick={() => removeMaterialRow(row.id)} className="text-red-400 hover:text-red-500 transition-colors" aria-label={translate('materials', 'remove')}>
                    <X size={14} />
                  </button>
                </div>
                <Input
                  label={translate('materials', 'materialName')}
                  placeholder={translate('materials', 'placeholder')}
                  value={row.name}
                  onChange={e => updateMaterialRow(row.id, 'name', e.target.value)}
                />
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    label={translate('materials', 'qty')}
                    type="text"
                    inputMode="numeric"
                    value={matDisplay[row.id]?.qty ?? String(row.qty || 1)}
                    onChange={e => {
                      const val = e.target.value.replace(/[^0-9]/g, '')
                      setMatDisplay(prev => ({ ...prev, [row.id]: { ...prev[row.id], qty: val } }))
                    }}
                    onBlur={() => {
                      const parsed = Math.max(1, parseInt(matDisplay[row.id]?.qty) || 1)
                      setMatDisplay(prev => ({ ...prev, [row.id]: { ...prev[row.id], qty: String(parsed) } }))
                      updateMaterialRow(row.id, 'qty', parsed)
                    }}
                    onWheel={e => e.target.blur()}
                  />
                  <Input
                    label={translate('materials', 'unitCost')}
                    type="text"
                    inputMode="decimal"
                    value={matDisplay[row.id]?.cost ?? ((row.unitCostCents || 0) / 100).toFixed(2)}
                    onChange={e => {
                      const val = e.target.value.replace(/[^0-9.]/g, '')
                      setMatDisplay(prev => ({ ...prev, [row.id]: { ...prev[row.id], cost: val } }))
                    }}
                    onBlur={() => {
                      const parsed = Math.max(0, parseFloat(matDisplay[row.id]?.cost) || 0)
                      setMatDisplay(prev => ({ ...prev, [row.id]: { ...prev[row.id], cost: parsed.toFixed(2) } }))
                      updateMaterialRow(row.id, 'unitCostCents', Math.round(parsed * 100))
                    }}
                    onWheel={e => e.target.blur()}
                  />
                  <div>
                    <p className="text-[13px] font-medium text-gray-700 mb-1">{translate('materials', 'total')}</p>
                    <p className="text-[14px] font-semibold text-gray-900 bg-white border border-gray-200 rounded-xl px-3 py-2.5">
                      {formatCents((row.qty || 0) * (row.unitCostCents || 0))}
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
          <button
            onClick={addMaterialRow}
            className="w-full text-[13px] text-brand-600 font-medium bg-brand-50 hover:bg-brand-100 rounded-xl py-2.5 transition-colors"
          >
            {translate('materials', 'addMaterial')}
          </button>
          {materialsSubtotal > 0 && (
            <div className="flex justify-between items-center bg-amber-50 border border-amber-100 rounded-xl px-4 py-3">
              <span className="text-[13px] font-medium text-amber-800">{translate('materials', 'subtotal')}</span>
              <span className="text-[15px] font-bold text-amber-900">{formatCents(materialsSubtotal)}</span>
            </div>
          )}
        </div>
      </Modal>

      {/* Complete → invoice prompt */}
      <Modal
        open={!!completePrompt}
        onClose={() => { setCompletePrompt(null); toast.success('✓') }}
        title={lang === 'es' ? 'Trabajo completo! 🎉' : 'Job complete! 🎉'}
        footer={<>
          <Button variant="secondary" fullWidth onClick={() => { setCompletePrompt(null); toast.success('✓') }}>
            {lang === 'es' ? 'Omitir' : 'Skip for now'}
          </Button>
          <Button fullWidth onClick={() => {
            const cid = completePrompt?.clientId
            setCompletePrompt(null)
            if (cid) router.push(`/clients/${cid}?openInvoice=true`)
          }}>
            {lang === 'es' ? 'Enviar factura' : 'Send invoice'}
          </Button>
        </>}
      >
        <p className="text-[14px] text-gray-600">
          {lang === 'es'
            ? `¿Enviar factura a ${clientMap[completePrompt?.clientId]?.name || ''} ahora?`
            : `Send invoice to ${clientMap[completePrompt?.clientId]?.name || ''} now?`}
        </p>
      </Modal>

      {/* Invoice preview / confirm modal */}
      <Modal
        open={!!invoicePreview}
        onClose={() => !sendingInvoiceId && setInvoicePreview(null)}
        title={lang === 'es' ? 'Confirmar factura' : 'Confirm invoice'}
      >
        {invoicePreview && (() => {
          // Fee pass-through: when on, the client is billed a grossed-up total
          // so the contractor nets their listed price.
          const billed = coverFees ? grossUpForFees(invoicePreview.totalCents) : invoicePreview.totalCents
          const fee = calcApplicationFee(billed)
          // Direct charge: the contractor also pays Stripe's processing fee
          // (≈2.9% + $0.30). Show it so "You receive" is never a surprise.
          const stripeFee = Math.round(billed * 0.029) + 30
          const net = billed - fee - stripeFee
          return (
            <div className="space-y-3">
              <p className="text-[12px] text-gray-500">
                {lang === 'es' ? 'Para' : 'To'} <span className="font-medium text-gray-700">{invoicePreview.clientName}</span>
                {invoicePreview.clientPhone && <> · {invoicePreview.clientPhone}</>}
              </p>
              {!invoicePreview.isWalkIn && (
                <div className="rounded-lg bg-brand-50 border border-brand-100 px-3 py-2 text-[12px] text-brand-700">
                  {lang === 'es'
                    ? 'El servicio base ya está cubierto por el plan recurrente — esta factura solo cobra los extras y materiales de esta visita.'
                    : 'Base service is already covered by the recurring plan — this invoice only charges the extras and materials for this visit.'}
                </div>
              )}
              <div className="rounded-lg border border-gray-200 divide-y divide-gray-100">
                {invoicePreview.baseCents > 0 && (
                  <div className="flex justify-between px-3 py-2 text-[13px]">
                    <span className="text-gray-700">{invoicePreview.baseLabel}</span>
                    <span className="font-medium">{formatCents(invoicePreview.baseCents)}</span>
                  </div>
                )}
                {invoicePreview.extras.map((a, i) => (
                  <div key={`e${i}`} className="flex justify-between px-3 py-2 text-[13px]">
                    <span className="text-gray-700">+ {a.label}</span>
                    <span className="font-medium">{formatCents(a.amountCents || 0)}</span>
                  </div>
                ))}
                {invoicePreview.materials.map((m, i) => (
                  <div key={`m${i}`} className="flex justify-between px-3 py-2 text-[13px] bg-amber-50">
                    <span className="text-amber-800">📦 {m.name}</span>
                    <span className="font-medium text-amber-800">{formatCents(m.totalCents || 0)}</span>
                  </div>
                ))}
                <label className="flex items-start gap-2 px-3 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={coverFees}
                    onChange={(e) => setCoverFees(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span className="text-[12px] leading-tight text-gray-700">
                    <span className="font-semibold text-gray-900">
                      {lang === 'es' ? 'Incluir la comisión en mi precio' : 'Build the fee into my price'}
                    </span>
                    <br />
                    {lang === 'es'
                      ? 'El cliente paga un poco más para que tú recibas tu precio completo.'
                      : 'Client pays a bit more so you keep your full price.'}
                  </span>
                </label>
                <div className="flex justify-between px-3 py-2 text-[13px] bg-gray-50">
                  <span className="text-gray-500">{lang === 'es' ? 'Cliente paga' : 'Client pays'}</span>
                  <span className="font-bold text-gray-900">{formatCents(billed)}</span>
                </div>
                <div className="flex justify-between px-3 py-1.5 text-[11px] text-gray-500">
                  <span>{isFeeCapped(billed)
                    ? (lang === 'es' ? 'Comisión YardSync (con tope)' : 'YardSync fee (capped)')
                    : (lang === 'es' ? 'Comisión YardSync (5.5%)' : 'YardSync fee (5.5%)')}</span>
                  <span>−{formatCents(fee)}</span>
                </div>
                <div className="flex justify-between px-3 py-1.5 text-[11px] text-gray-500">
                  <span>{lang === 'es' ? 'Tarifa de procesamiento Stripe' : 'Stripe processing fee'}</span>
                  <span>−{formatCents(stripeFee)}</span>
                </div>
                <div className="flex justify-between px-3 py-2 text-[13px] bg-brand-50">
                  <span className="text-brand-700 font-medium">{lang === 'es' ? 'Tú recibes' : 'You receive'}</span>
                  <span className="font-bold text-brand-700">{formatCents(net)}</span>
                </div>
              </div>
              <div className="pt-1">
                {(() => {
                  const cp = invoicePreview.clientPhone
                  const ce = invoicePreview.clientEmail
                  const has = { sms: !!cp, email: !!ce, both: !!cp && !!ce }
                  const order = ['both', 'sms', 'email'].filter(c => has[c])
                  const labels = { both: lang === 'es' ? 'Ambos' : 'Both', sms: lang === 'es' ? 'Texto' : 'Text', email: 'Email' }
                  return (
                    <div className={`grid gap-2 ${order.length <= 1 ? 'grid-cols-2' : 'grid-cols-' + (order.length + 1)}`}>
                      <Button variant="secondary" onClick={() => setInvoicePreview(null)} disabled={!!sendingInvoiceId}>
                        {lang === 'es' ? 'Cancelar' : 'Cancel'}
                      </Button>
                      {order.map((ch, i) => (
                        <Button key={ch} variant={i === 0 ? 'primary' : 'secondary'} loading={!!sendingInvoiceId} onClick={() => confirmSendInvoice(ch)}>
                          {labels[ch]}
                        </Button>
                      ))}
                    </div>
                  )
                })()}
              </div>
            </div>
          )
        })()}
      </Modal>

      {/* Add extra service modal */}
      <Modal
        open={!!extraTarget}
        onClose={() => { setExtraTarget(null); setExtraCustomLabel(''); setExtraCustomPrice('') }}
        title={lang === 'es' ? 'Agregar servicio extra' : 'Add extra service'}
      >
        {extraTarget && (
          <div className="space-y-4">
            <p className="text-[12px] text-gray-500">
              {lang === 'es' ? 'Se agrega a esta visita —' : 'Adds to this visit —'} <span className="font-medium text-gray-700">{clientMap[extraTarget.clientId]?.name || extraTarget.clientName}</span>
            </p>

            {addonServices.length > 0 && (
              <div>
                <p className="text-[11px] uppercase font-medium text-gray-400 mb-2">{lang === 'es' ? 'Servicios guardados' : 'Saved services'}</p>
                <div className="space-y-1.5">
                  {addonServices.map(svc => (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => addSavedExtra(svc)}
                      disabled={extraSaving}
                      className="w-full flex items-center justify-between p-3 rounded-lg border border-gray-200 hover:border-brand-400 hover:bg-brand-50 text-left disabled:opacity-50"
                    >
                      <span className="text-[13px] text-gray-800">{svc.label}</span>
                      <span className="text-[12px] text-brand-600 font-medium">
                        {svc.pricingType === 'variable' ? (lang === 'es' ? 'Variable' : 'Variable') : formatCents(svc.priceCents || 0)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="border-t border-gray-100 pt-3">
              <p className="text-[11px] uppercase font-medium text-gray-400 mb-2">{lang === 'es' ? 'Personalizado' : 'Custom one-off'}</p>
              <div className="space-y-2">
                <Input
                  placeholder={lang === 'es' ? 'Descripción (ej. Pintar garaje)' : 'Description (e.g. Paint garage)'}
                  value={extraCustomLabel}
                  onChange={e => setExtraCustomLabel(e.target.value)}
                />
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={lang === 'es' ? 'Precio en dólares' : 'Price in dollars'}
                  value={extraCustomPrice}
                  onChange={e => setExtraCustomPrice(e.target.value)}
                />
                <Button size="sm" fullWidth icon={Plus} onClick={addCustomExtra} loading={extraSaving} disabled={!extraCustomLabel.trim() || !extraCustomPrice}>
                  {lang === 'es' ? 'Agregar personalizado' : 'Add custom'}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </AppShell>
  )
}