import React, { useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, Calendar, Clock, MapPin, Phone, User, CreditCard, Wallet, Banknote,
  CheckCircle2, XCircle, Repeat, Zap, AlertTriangle, RotateCcw, X, StickyNote, MessageCircle
} from 'lucide-react'
import { useBookings } from '../context/BookingsContext'
import { useAuth } from '../context/AuthContext'
import { iconForService } from '../lib/serviceIcon'
import DateTimePicker from '../components/DateTimePicker'
import OptimizedImage from '../components/OptimizedImage'
import { normalizeSingaporePhone } from '../lib/phone'

const paymentLabel = (p) => p === 'cod' ? 'Cash after service' : p === 'upi' ? 'UPI' : p === 'card' ? 'Card' : (p || '').toUpperCase()
const paymentIcon = (p) => p === 'cod' ? Banknote : p === 'card' ? CreditCard : Wallet

function isReschedulable(b) {
  if (b.status !== 'upcoming') return false
  if (b.schedule === 'recurring' || b.schedule === 'instant') return false
  if (!b.scheduledAt) return false
  return new Date(b.scheduledAt).getTime() > Date.now()
}

function nextOccurrenceAt(booking) {
  if (!Array.isArray(booking.occurrences) || booking.occurrences.length === 0) return null
  const next = booking.occurrences
    .filter((o) => o.status === 'upcoming')
    .map((o) => ({ ...o, ts: new Date(o.scheduledAt).getTime() }))
    .filter((o) => !Number.isNaN(o.ts))
    .sort((a, b) => a.ts - b.ts)[0]
  return next?.scheduledAt || null
}
function isCancellable(b) {
  if (b.status !== 'upcoming') return false
  if (b.schedule === 'scheduled' && b.scheduledAt) {
    return new Date(b.scheduledAt).getTime() > Date.now()
  }
  return true
}

function toLocalInput(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const tz = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - tz).toISOString().slice(0, 16)
}

const cancelledByLabel = (by) => {
  if (by === 'customer') return 'Cancelled by you'
  if (by === 'admin') return 'Cancelled by Kynd support'
  if (by === 'provider') return 'Cancelled by the partner'
  return 'Cancelled'
}

function StatusBanner({ booking }) {
  let cls = 'bg-accent-50 text-terracotta border-accent-100'
  let Icon = Calendar
  let label = 'Scheduled'
  
  // For recurring bookings, check the status of occurrences
  if (booking.schedule === 'recurring' && Array.isArray(booking.occurrences) && booking.occurrences.length > 0) {
    const hasUpcoming = booking.occurrences.some(o => o.status === 'upcoming')
    const hasCompleted = booking.occurrences.some(o => o.status === 'completed')
    const hasCancelled = booking.occurrences.some(o => o.status === 'cancelled')
    
    {/* A skipped/cancelled visit does not end the series — only report it
        "Cancelled" once nothing is left upcoming or completed. */}
    if (hasUpcoming) { cls = 'bg-indigo-50 text-indigo-700 border-indigo-100'; Icon = Repeat; label = `Recurring · ${booking.cadence}` }
    else if (hasCompleted) { cls = 'bg-sage/10 text-sage border-sage/20'; Icon = CheckCircle2; label = 'All visits completed' }
    else if (hasCancelled) { cls = 'bg-red-50 text-red-700 border-red-100'; Icon = XCircle; label = 'Cancelled' }
  } else {
    // For non-recurring bookings, use the main booking status
    if (booking.status === 'cancelled') { cls = 'bg-red-50 text-red-700 border-red-100'; Icon = XCircle; label = cancelledByLabel(booking.cancelledBy) }
    else if (booking.status === 'completed') { cls = 'bg-sage/10 text-sage border-sage/20'; Icon = CheckCircle2; label = 'Completed' }
    else if (booking.schedule === 'instant') { cls = 'bg-amber-50 text-amber-700 border-amber-100'; Icon = Zap; label = 'In progress — Field Agent on the way' }
  }
  
  return (
    <div className={`flex items-center gap-2 px-4 py-3 rounded-2xl border text-sm font-semibold ${cls}`}>
      <Icon className="w-4 h-4" /> {label}
    </div>
  )
}

export default function BookingDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { getBooking, cancelBooking, rescheduleBooking, rescheduleOccurrence, skipOccurrence } = useBookings()
  const { user } = useAuth()
  const booking = getBooking(id)

  const [showReschedule, setShowReschedule] = useState(false)
  const [showCancel, setShowCancel] = useState(false)
  const [newAt, setNewAt] = useState(() => toLocalInput(booking?.scheduledAt) || '')
  const [rescheduleError, setRescheduleError] = useState(null)
  const [rescheduling, setRescheduling] = useState(false)
  const [reason, setReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState(null)
  const [imgFailed, setImgFailed] = useState({})

  // Per-visit "move" modal for a recurring booking's series.
  const [moveVisit, setMoveVisit] = useState(null)
  const [visitAt, setVisitAt] = useState('')
  const [movingVisit, setMovingVisit] = useState(false)
  const [moveError, setMoveError] = useState(null)
  const [skippingVisitId, setSkippingVisitId] = useState(null)

  const minDt = useMemo(() => toLocalInput(new Date(Date.now() + 60 * 60 * 1000).toISOString()), [])

  if (!booking) return <Navigate to="/bookings" replace />

  const PIcon = paymentIcon(booking.payment)
  const callablePhone = normalizeSingaporePhone(booking.contact?.phone)

  const onConfirmReschedule = async () => {
    if (!newAt) return
    setRescheduling(true)
    setRescheduleError(null)
    const result = await rescheduleBooking(booking.bookingId, new Date(newAt).toISOString())
    setRescheduling(false)
    if (!result?.ok) {
      setRescheduleError(result?.error || 'Failed to reschedule booking.')
      return
    }
    setShowReschedule(false)
  }

  const openMoveVisit = (v) => {
    setMoveVisit(v)
    setVisitAt(toLocalInput(v.scheduledAt))
    setMoveError(null)
    setMovingVisit(false)
  }
  const onConfirmMoveVisit = async () => {
    if (!visitAt || !moveVisit) return
    setMovingVisit(true)
    setMoveError(null)
    const result = await rescheduleOccurrence(booking.bookingId, moveVisit.id, new Date(visitAt).toISOString())
    setMovingVisit(false)
    if (result?.ok) setMoveVisit(null)
    else setMoveError(result?.error || 'Failed to move visit. Please try again.')
  }
  const onSkipVisit = async (v) => {
    if (!window.confirm(`Skip visit #${v.seq}? We'll add another visit to keep your plan length.`)) return
    setSkippingVisitId(v.id)
    const result = await skipOccurrence(booking.bookingId, v.id)
    setSkippingVisitId(null)
    if (!result?.ok) alert(result?.error || 'Failed to skip visit. Please try again.')
  }
  const onConfirmCancel = async () => {
    setCancelling(true)
    setCancelError(null)
    const result = await cancelBooking(booking.bookingId, reason.trim())
    setCancelling(false)
    if (result?.ok) {
      setShowCancel(false)
      setReason('')
    } else {
      setCancelError(result?.error || 'Failed to cancel booking. Please try again.')
    }
  }

  const closeCancel = () => {
    if (cancelling) return
    setShowCancel(false)
    setCancelError(null)
  }

  const sgt = { timeZone: 'Asia/Singapore' }
  const nextVisitAt = nextOccurrenceAt(booking)
  const whenText = booking.schedule === 'instant'
    ? `ASAP booking · placed ${new Date(booking.placedAt).toLocaleString('en-SG', sgt)}`
    : booking.schedule === 'recurring'
      ? nextVisitAt
        ? `Recurring (${booking.cadence}) · next ${new Date(nextVisitAt).toLocaleString('en-SG', sgt)}`
        : `Recurring (${booking.cadence}) · started ${new Date(booking.placedAt).toLocaleDateString('en-SG', sgt)}`
      : booking.scheduledAt ? new Date(booking.scheduledAt).toLocaleString('en-SG', sgt) : '—'

  const visits = booking.schedule === 'recurring' ? (booking.occurrences || []) : []
  const rescheduleEntries = (booking.history || []).filter(
    h => h?.type === 'rescheduled' || h?.type === 'visit_rescheduled'
  )
  const latestReschedule = rescheduleEntries.length > 0
    ? rescheduleEntries[rescheduleEntries.length - 1]
    : null
  const isRescheduled = Boolean(latestReschedule)

  return (
    <section className="pt-28 md:pt-32 pb-24">
      <div className="max-w-2xl mx-auto px-5">
        <button
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-sm text-warmgrey hover:text-terracotta mb-3"
        >
          <ArrowLeft className="w-4 h-4" /> Back
        </button>

        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-heading text-2xl md:text-3xl font-extrabold text-charcoal">Booking details</h1>
              {isRescheduled && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-900 border border-amber-200 px-2.5 py-0.5 text-[11px] font-semibold">
                  Updated Schedule
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-warmgrey">ID #{booking.bookingId}</p>
          </div>
        </div>

        <div className="mt-4">
          <StatusBanner booking={booking} />
        </div>

        <div className="mt-5 rounded-2xl bg-white ring-1 ring-lightstone p-5 space-y-3">
          <div className="flex items-start gap-3">
            <Clock className="w-4 h-4 text-terracotta mt-0.5" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-warmgrey">When</span>
                {isRescheduled && (
                  <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-900 px-2 py-0.5 text-[10px] font-semibold">
                    Updated Schedule
                  </span>
                )}
              </div>
              <div className="text-sm font-semibold text-charcoal">{whenText}</div>
              {latestReschedule?.note && (
                <div className="mt-0.5 text-xs text-amber-800">{latestReschedule.note}</div>
              )}
            </div>
          </div>
          <div className="flex items-start gap-3">
            <MapPin className="w-4 h-4 text-terracotta mt-0.5" />
            <div>
              <div className="text-xs text-warmgrey">Where</div>
              <div className="text-sm font-semibold text-charcoal">
                {[booking.contact?.address, booking.contact?.area, booking.contact?.city, 'Singapore'].filter(Boolean).join(', ')}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex items-start gap-3">
              <User className="w-4 h-4 text-terracotta mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs text-warmgrey">Name</div>
                <div className="text-sm font-semibold text-charcoal truncate">{booking.contact?.name}</div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Phone className="w-4 h-4 text-terracotta mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs text-warmgrey">Phone</div>
                {callablePhone
                  ? <a href={`tel:${callablePhone}`} className="text-sm font-semibold text-charcoal">{booking.contact?.phone}</a>
                  : <span className="text-sm font-semibold text-charcoal">{booking.contact?.phone || '—'}</span>}
              </div>
            </div>
          </div>
          {booking.notes && (
            <div className="flex items-start gap-3">
              <StickyNote className="w-4 h-4 text-terracotta mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs text-warmgrey">Instructions for your Field Agent</div>
                <div className="text-sm font-semibold text-charcoal whitespace-pre-line break-words">{booking.notes}</div>
              </div>
            </div>
          )}
        </div>

        {visits.length > 0 && (
          <div className="mt-5 rounded-2xl bg-white ring-1 ring-lightstone p-5">
            <h2 className="font-heading font-bold text-charcoal">Visit schedule</h2>
            <p className="mt-1 text-xs text-warmgrey">Repeats {booking.cadence}. Your Field Agent is reminded before each visit.</p>
            <ol className="mt-3 divide-y">
              {visits.map(v => (
                <li key={v.id || v.seq} className="py-2.5 flex items-center justify-between gap-3">
                  <span className="text-sm text-charcoal">
                    <span className="text-warmgrey mr-2">#{v.seq}</span>
                    {v.scheduledAt ? new Date(v.scheduledAt).toLocaleString('en-SG', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...sgt }) : '—'}
                    <span className="block text-xs text-warmgrey mt-1">{v.providerName || 'Awaiting Field Agent assignment'}</span>
                  </span>
                  <div className="flex items-center gap-3 shrink-0">
                    {v.status === 'upcoming' && (
                      <>
                        <button onClick={() => openMoveVisit(v)} className="text-xs font-semibold text-terracotta hover:underline">
                          Move
                        </button>
                        <button
                          onClick={() => onSkipVisit(v)}
                          disabled={skippingVisitId === v.id}
                          className="text-xs font-semibold text-warmgrey hover:text-red-600 disabled:opacity-50"
                        >
                          {skippingVisitId === v.id ? 'Skipping…' : 'Skip'}
                        </button>
                      </>
                    )}
                    <span className={`text-[11px] font-semibold uppercase ${v.status === 'completed' ? 'text-emerald-700' : v.status === 'cancelled' ? 'text-red-600' : 'text-amber-700'}`}>
                      {v.status}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="mt-5 rounded-2xl bg-white ring-1 ring-lightstone p-5">
          <h2 className="font-heading font-bold text-charcoal">Services</h2>
          <ul className="mt-3 divide-y">
            {booking.items?.map(it => {
              const Icon = iconForService(it.name)
              const showImage = it.img && !imgFailed[it.slug]
              return (
                <li key={it.slug} className="py-3 flex items-center gap-3">
                  {showImage ? (
                    <OptimizedImage
                      src={it.img}
                      alt={it.name}
                      onError={() => setImgFailed(f => ({ ...f, [it.slug]: true }))}
                      className="w-12 h-12 rounded-lg bg-warmlinen shrink-0 object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <Icon className="w-12 h-12 rounded-lg bg-warmlinen p-2.5 text-charcoal shrink-0" strokeWidth={1.5} />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-charcoal truncate">{it.name}</div>
                    <div className="text-xs text-warmgrey">Qty {it.qty}{it.duration ? ` · ${it.duration}` : ''}</div>
                  </div>
                  <div className="text-sm font-semibold text-charcoal">S${(it.priceFrom * it.qty).toFixed(2)}</div>
                </li>
              )
            })}
          </ul>
          <div className="mt-3 pt-3 border-t flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm text-charcoal">
              <PIcon className="w-4 h-4 text-terracotta" /> {paymentLabel(booking.payment)}
            </div>
            <div className="font-bold text-charcoal">Total · S${booking.total}</div>
          </div>
        </div>

        {booking.history?.length > 0 && (
          <div className="mt-5 rounded-2xl bg-white ring-1 ring-lightstone p-5">
            <h2 className="font-heading font-bold text-charcoal">Activity</h2>
            <ol className="mt-3 space-y-2">
              {booking.history.map((h, i) => (
                <li key={i} className="text-xs text-warmgrey flex gap-2">
                  <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-terracotta shrink-0" />
                  <div>
                    <div className="font-semibold text-charcoal capitalize">{h.type}</div>
                    <div className="text-warmgrey">{new Date(h.at).toLocaleString('en-SG', sgt)}{h.note ? ` — ${h.note}` : ''}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        {booking.status === 'upcoming' && (
          <div className="mt-5 grid sm:grid-cols-2 gap-3">
            <button
              onClick={() => setShowReschedule(true)}
              disabled={!isReschedulable(booking)}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-white ring-1 ring-lightstone hover:ring-terracotta text-charcoal font-semibold py-3 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-4 h-4" /> Reschedule
            </button>
            <button
              onClick={() => setShowCancel(true)}
              disabled={!isCancellable(booking)}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-red-600 hover:bg-red-700 text-white font-semibold py-3 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <XCircle className="w-4 h-4" /> Cancel booking
            </button>
            {!isReschedulable(booking) && booking.schedule !== 'instant' && booking.schedule !== 'recurring' && (
              <p className="sm:col-span-2 text-[11px] text-warmgrey flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> Reschedule unavailable for past or in-progress bookings.
              </p>
            )}
          </div>
        )}

        {/* Messaging section - available for upcoming and completed bookings with an assigned partner */}
        {(booking.status === 'upcoming' || booking.status === 'completed') && booking.providerId && (
          <div className="mt-5">
            <button
              onClick={() => navigate(`/chat/${booking.id}`)}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-terracotta hover:bg-accent-600 text-white font-semibold py-3 px-5 text-sm transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              Message your Field Agent
            </button>
          </div>
        )}
      </div>

      {/* Reschedule modal */}
      {showReschedule && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setShowReschedule(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md max-h-[92dvh] rounded-2xl bg-white shadow-xl flex flex-col">
            <div className="flex items-start justify-between p-5 pb-0">
              <div>
                <h3 className="font-bold text-charcoal">Reschedule booking</h3>
                <p className="text-xs text-warmgrey mt-0.5">Pick a new date & time.</p>
              </div>
              <button onClick={() => setShowReschedule(false)} className="text-warmgrey/70 hover:text-charcoal"><X className="w-4 h-4" /></button>
            </div>
            <div className="mt-4 px-5 overflow-y-auto">
              <DateTimePicker value={newAt} min={minDt} onChange={setNewAt} />
              {rescheduleError && <p className="mt-2 text-xs text-red-600">{rescheduleError}</p>}
            </div>
            <div className="p-5 pt-4 flex gap-2">
              <button onClick={() => setShowReschedule(false)} disabled={rescheduling} className="flex-1 rounded-full bg-warmlinen hover:bg-lightstone text-charcoal font-semibold py-2.5 text-sm disabled:opacity-50">Back</button>
              <button onClick={onConfirmReschedule} disabled={!newAt || rescheduling} className="flex-1 rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-50 text-white font-semibold py-2.5 text-sm">{rescheduling ? 'Saving…' : 'Confirm'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Move single visit modal (recurring bookings) */}
      {moveVisit && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setMoveVisit(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md max-h-[92dvh] rounded-2xl bg-white shadow-xl flex flex-col">
            <div className="flex items-start justify-between p-5 pb-0">
              <div>
                <h3 className="font-bold text-charcoal">Move visit #{moveVisit.seq}</h3>
                <p className="text-xs text-warmgrey mt-0.5">Pick a new date & time for just this visit.</p>
              </div>
              <button onClick={() => setMoveVisit(null)} className="text-warmgrey/70 hover:text-charcoal"><X className="w-4 h-4" /></button>
            </div>
            <div className="mt-4 px-5 overflow-y-auto">
              <DateTimePicker value={visitAt} min={minDt} onChange={setVisitAt} />
              {moveError && <p className="mt-2 text-xs text-red-600">{moveError}</p>}
            </div>
            <div className="p-5 pt-4 flex gap-2">
              <button onClick={() => setMoveVisit(null)} className="flex-1 rounded-full bg-warmlinen hover:bg-lightstone text-charcoal font-semibold py-2.5 text-sm">Back</button>
              <button onClick={onConfirmMoveVisit} disabled={!visitAt || movingVisit} className="flex-1 rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-50 text-white font-semibold py-2.5 text-sm">
                {movingVisit ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel modal */}
      {showCancel && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={closeCancel}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-bold text-charcoal">Are you sure you want to cancel?</h3>
                <p className="text-xs text-warmgrey mt-0.5">
                  Booking #{booking.bookingId} will be cancelled. This cannot be undone.
                </p>
              </div>
              <button onClick={closeCancel} disabled={cancelling} className="text-warmgrey/70 hover:text-charcoal disabled:opacity-50"><X className="w-4 h-4" /></button>
            </div>
            <label className="block mt-4">
              <span className="block text-xs font-semibold text-charcoal mb-1.5">Reason (optional)</span>
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                disabled={cancelling}
                placeholder="Plans changed, found another option, etc."
                className="w-full rounded-lg border border-lightstone px-3 py-2 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25 disabled:opacity-60"
              />
            </label>
            {cancelError && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-red-600">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {cancelError}
              </p>
            )}
            <div className="mt-5 flex gap-2">
              <button onClick={closeCancel} disabled={cancelling} className="flex-1 rounded-full bg-warmlinen hover:bg-lightstone text-charcoal font-semibold py-2.5 text-sm disabled:opacity-50">Keep booking</button>
              <button onClick={onConfirmCancel} disabled={cancelling} className="flex-1 rounded-full bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 text-sm disabled:opacity-60">
                {cancelling ? 'Cancelling…' : 'Yes, cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
