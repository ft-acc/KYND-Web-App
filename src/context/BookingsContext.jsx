import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { API_BASE } from '../lib/api'
import { useAuth } from './AuthContext'

const BookingsContext = createContext(null)
const STORAGE_KEY = 'kynd.bookings.v1'

const readStore = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch { return [] }
}

/**
 * Convert a MySQL DATETIME string stored as SGT into an unambiguous ISO string.
 * If the value is already an offset/Z ISO string, leave it alone.
 */
function toSgtIso(v) {
  if (!v || typeof v !== 'string') return v
  // Only a trailing Z / ±hh:mm counts as an offset — the date's own dashes don't.
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(v)) return v
  return v.replace(' ', 'T') + '+08:00'
}

function nextOccurrenceAt(booking) {
  if (!Array.isArray(booking.occurrences) || booking.occurrences.length === 0) {
    return booking.scheduledAt || booking.placedAt
  }
  const next = booking.occurrences
    .filter((o) => o.status === 'upcoming')
    .map((o) => ({ ...o, ts: new Date(o.scheduledAt).getTime() }))
    .filter((o) => !Number.isNaN(o.ts))
    .sort((a, b) => a.ts - b.ts)[0]
  return next?.scheduledAt || booking.scheduledAt || booking.placedAt
}

/**
 * Transform a raw MySQL booking row into the camelCase shape the UI expects.
 */
function transformBooking(row) {
  const parseJson = (v) => {
    if (!v) return []
    try {
      const parsed = typeof v === 'string' ? JSON.parse(v) : v
      return Array.isArray(parsed) ? parsed : []
    } catch { return [] }
  }
  const rawHistory = (() => {
    if (!row.history) return []
    try {
      const parsed = typeof row.history === 'string' ? JSON.parse(row.history) : row.history
      return Array.isArray(parsed) ? parsed : []
    } catch { return [] }
  })()
  const history = rawHistory.map((h) => (typeof h === 'object' && h ? { ...h, at: toSgtIso(h.at) } : h))
  return {
    id: row.id,
    bookingId: row.booking_id,
    items: parseJson(row.items),
    total: Number(row.total),
    schedule: row.schedule,
    scheduledAt: toSgtIso(row.scheduled_at),
    cadence: row.cadence,
    recurrence: (() => {
      if (!row.recurrence) return null
      try {
        return typeof row.recurrence === 'string' ? JSON.parse(row.recurrence) : row.recurrence
      } catch { return null }
    })(),
    // Individual visits of a recurring booking, oldest first.
    occurrences: (parseJson(row.occurrences) || []).map((o) => ({
      id: o.id,
      seq: o.seq,
      scheduledAt: toSgtIso(o.scheduled_at),
      status: o.status,
      notifiedAt: toSgtIso(o.notified_at),
      providerName: o.provider_name || null,
    })),
    contact: {
      name: row.contact_name,
      phone: row.contact_phone,
      address: row.contact_address,
      city: row.contact_city,
      pincode: row.contact_pincode,
      area: row.contact_area
    },
    notes: row.notes || '',
    payment: row.payment,
    placedAt: toSgtIso(row.placed_at),
    status: row.status,
    cancelledBy: row.cancelled_by || null,
    cancelledAt: toSgtIso(row.cancelled_at),
    cancelReason: row.cancel_reason || '',
    history,
    providerId: row.provider_id || row.providerId || null,
    provider: row.provider_name ? {
      id: row.provider_id,
      name: row.provider_name,
      rating: Number(row.provider_rating || 0),
      avatar: row.provider_avatar,
      mobile: row.provider_mobile
    } : (row.provider || null),
    assignedAt: toSgtIso(row.assigned_at)
  }
}

export function BookingsProvider({ children }) {
  const { user, token, expireSession } = useAuth()
  // Logged-in users start empty; the API will populate. Unauth users fall back to localStorage.
  const [bookings, setBookings] = useState(() => (user?.id ? [] : readStore()))
  // Track which user id `bookings` was loaded for so transitioning from
  // guest -> logged-in synchronously reports `loaded = false` before the
  // effect runs (preventing one-shot form prefills from latching onto []).
  const targetUserKey = user?.id ? String(user.id) : '__guest__'
  const [loadedForKey, setLoadedForKey] = useState(() => (user?.id ? null : '__guest__'))
  const loaded = loadedForKey === targetUserKey

  // Never persist bookings to localStorage for security - clear on logout
  useEffect(() => {
    if (user?.id) return
    try { localStorage.removeItem(STORAGE_KEY) } catch {}
  }, [user?.id])

  // Load real data from the API when a user is authenticated
  // Clear bookings when user logs out for security
  useEffect(() => {
    if (!user?.id || !token) {
      setBookings([])
      setLoadedForKey('__guest__')
      try { localStorage.removeItem(STORAGE_KEY) } catch {}
      return
    }
    const key = String(user.id)
    let ignore = false
    const fetchBookings = async () => {
      try {
        const response = await fetch(`${API_BASE}/bookings`, {
          credentials: 'include'
        })
        if (ignore) return
        // The session died server-side (expired or revoked): drop it so the UI
        // stops claiming to be signed in, and clear bookings.
        if (response.status === 401) {
          setBookings([])
          expireSession()
          try { localStorage.removeItem(STORAGE_KEY) } catch {}
          return
        }
        const json = await response.json()
        if (response.ok && Array.isArray(json.data)) {
          setBookings(json.data.map(transformBooking))
        } else {
          console.error('Failed to fetch bookings:', json.error)
        }
      } catch (error) {
        console.error('Error fetching bookings:', error)
      } finally {
        if (!ignore) setLoadedForKey(key)
      }
    }
    fetchBookings()

    // Visits are completed from the provider app, so re-sync whenever the
    // customer comes back to this tab rather than only once per sign-in.
    const onVisible = () => { if (document.visibilityState === 'visible') fetchBookings() }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      ignore = true
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [user?.id, token, expireSession])

  const addBooking = useCallback(async (order) => {
    const booking = {
      ...order,
      status: 'upcoming',
      history: [{ at: new Date().toISOString(), type: 'created', note: 'Booking placed' }],
    }
    setBookings(prev => [booking, ...prev])

    if (!user?.id) return booking

    try {
      // Re-fetch from API to sync with the backend booking.
      const res = await fetch(`${API_BASE}/bookings`, {
        credentials: 'include'
      })
      const json = await res.json()
      if (res.status === 401) expireSession()
      if (res.ok && Array.isArray(json.data)) {
        setBookings(json.data.map(transformBooking))
      }
    } catch (error) {
      console.error('Failed to sync bookings:', error)
    }
    return booking
  }, [user?.id, token, expireSession])

  const applyCancelLocally = useCallback((bookingId, reason, cancelledBy = 'customer') => {
    setBookings(prev => prev.map(b => b.bookingId === bookingId
      ? {
          ...b,
          status: 'cancelled',
          cancelledBy,
          cancelledAt: new Date().toISOString(),
          cancelReason: reason,
          history: [...(b.history || []), { at: new Date().toISOString(), type: 'cancelled', by: cancelledBy, note: reason || `Cancelled by ${cancelledBy}` }],
        }
      : b
    ))
  }, [])

  // Cancels server-side first so the UI never claims a cancellation that did not
  // persist. Returns { ok, error } so callers can surface a failure.
  const cancelBooking = useCallback(async (bookingId, reason = '') => {
    const booking = bookings.find(b => b.bookingId === bookingId)

    // Guests keep bookings only in localStorage — nothing to sync.
    if (!booking?.id || !token) {
      applyCancelLocally(bookingId, reason)
      return { ok: true }
    }

    try {
      const response = await fetch(`${API_BASE}/bookings/${booking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: 'cancelled', reason })
      })
      const json = await response.json().catch(() => ({}))
      if (response.status === 401) expireSession()
      if (!response.ok) {
        return { ok: false, error: json.error || 'Failed to cancel booking. Please try again.' }
      }

      applyCancelLocally(bookingId, json.cancelReason ?? reason, json.cancelledBy || 'customer')

      // Re-read the server state so status/history match the backend exactly.
      const res = await fetch(`${API_BASE}/bookings`, {
        credentials: 'include'
      })
      const list = await res.json().catch(() => ({}))
      if (res.status === 401) expireSession()
      if (res.ok && Array.isArray(list.data)) setBookings(list.data.map(transformBooking))

      return { ok: true }
    } catch (error) {
      console.error('Error cancelling booking:', error)
      return { ok: false, error: 'Network error. Please check your connection and try again.' }
    }
  }, [bookings, token, applyCancelLocally, expireSession])

  const rescheduleBooking = useCallback(async (bookingId, newAt) => {
    const booking = bookings.find(b => b.bookingId === bookingId)
    if (!booking) return { ok: false, error: 'Booking not found.' }
    if (booking.id && !token) return { ok: false, error: 'Your session expired. Please sign in again.' }

    const optimistic = {
      ...booking,
      schedule: 'scheduled',
      scheduledAt: newAt,
      history: [...(booking.history || []), { at: new Date().toISOString(), type: 'rescheduled', note: `Rescheduled to ${new Date(newAt).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' })}` }],
    }
    setBookings(prev => prev.map(b => b.bookingId === bookingId ? optimistic : b))
    if (!booking.id) return { ok: true }

    const rollback = () => setBookings(prev => prev.map(b =>
      b.bookingId === bookingId && b.scheduledAt === newAt ? booking : b
    ))

    let saved = false
    try {
      const response = await fetch(`${API_BASE}/bookings/${booking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ scheduledAt: newAt })
      })
      const json = await response.json().catch(() => ({}))
      if (response.status === 401) expireSession()
      if (!response.ok) {
        rollback()
        return { ok: false, error: json.error || 'Failed to reschedule booking. Please try again.' }
      }
      saved = true

      try {
        const res = await fetch(`${API_BASE}/bookings`, {
          credentials: 'include',
        })
        const list = await res.json().catch(() => ({}))
        if (res.status === 401) expireSession()
        if (res.ok && Array.isArray(list.data)) setBookings(list.data.map(transformBooking))
      } catch (error) {
        console.error('Failed to refresh bookings after reschedule:', error)
      }
      return { ok: true }
    } catch (error) {
      console.error('Error rescheduling booking:', error)
      if (saved) return { ok: true }
      rollback()
      return { ok: false, error: 'Network error. Please check your connection and try again.' }
    }
  }, [bookings, token, expireSession])

  // Moves a single visit of a recurring booking's series; the rest of the plan
  // is untouched. Server-first, like cancelBooking, so the UI never claims a
  // move that did not persist.
  const rescheduleOccurrence = useCallback(async (bookingId, occurrenceId, newAt) => {
    const booking = bookings.find(b => b.bookingId === bookingId)
    if (!booking?.id || !token) return { ok: false, error: 'Not available for this booking.' }

    try {
      const response = await fetch(`${API_BASE}/bookings/${booking.id}/occurrences/${occurrenceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ scheduledAt: newAt })
      })
      const json = await response.json().catch(() => ({}))
      if (response.status === 401) expireSession()
      if (!response.ok) {
        return { ok: false, error: json.error || 'Failed to move visit. Please try again.' }
      }

      // Re-read the server state so the visit list and history match the backend exactly.
      const res = await fetch(`${API_BASE}/bookings`, {
        credentials: 'include'
      })
      const list = await res.json().catch(() => ({}))
      if (res.status === 401) expireSession()
      if (res.ok && Array.isArray(list.data)) setBookings(list.data.map(transformBooking))

      return { ok: true, reassignNeeded: !!json.reassignNeeded }
    } catch (error) {
      console.error('Error moving visit:', error)
      return { ok: false, error: 'Network error. Please check your connection and try again.' }
    }
  }, [bookings, token, expireSession])

  // Cancels just the next/chosen visit of a recurring booking; the backend
  // tops the series back up so the plan keeps the same number of visits ahead.
  const skipOccurrence = useCallback(async (bookingId, occurrenceId) => {
    const booking = bookings.find(b => b.bookingId === bookingId)
    if (!booking?.id || !token) return { ok: false, error: 'Not available for this booking.' }

    try {
      const response = await fetch(`${API_BASE}/bookings/${booking.id}/occurrences/${occurrenceId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: 'cancelled' })
      })
      const json = await response.json().catch(() => ({}))
      if (response.status === 401) expireSession()
      if (!response.ok) {
        return { ok: false, error: json.error || 'Failed to skip visit. Please try again.' }
      }

      const res = await fetch(`${API_BASE}/bookings`, {
        credentials: 'include'
      })
      const list = await res.json().catch(() => ({}))
      if (res.status === 401) expireSession()
      if (res.ok && Array.isArray(list.data)) setBookings(list.data.map(transformBooking))

      return { ok: true }
    } catch (error) {
      console.error('Error skipping visit:', error)
      return { ok: false, error: 'Network error. Please check your connection and try again.' }
    }
  }, [bookings, token, expireSession])

  const getBooking = useCallback((bookingId) => bookings.find(b => b.bookingId === bookingId) || null, [bookings])

  // Bucket bookings: finished ones (completed or cancelled) go to Past, which is
  // what the Past tab's own copy promises. Leaving cancelled bookings in Upcoming
  // made them render as live cards with a Cancel button that appeared to do nothing.
  // For recurring bookings, check if there are any upcoming occurrences.
  const { upcoming, past } = useMemo(() => {
    const upcoming = []
    const past = []
    for (const b of bookings) {
      // For recurring bookings, check occurrences status
      if (b.schedule === 'recurring' && Array.isArray(b.occurrences) && b.occurrences.length > 0) {
        const hasUpcoming = b.occurrences.some(o => o.status === 'upcoming')
        const hasCompleted = b.occurrences.some(o => o.status === 'completed')
        const hasCancelled = b.occurrences.some(o => o.status === 'cancelled')
        
        // A skipped/cancelled visit does not end the series — only drop it to
        // Past once nothing is left upcoming or completed.
        if (hasUpcoming) {
          upcoming.push(b)
        } else if (hasCompleted) {
          past.push(b)
        } else if (hasCancelled) {
          past.push(b)
        } else {
          // Fallback to main booking status
          if (b.status === 'completed' || b.status === 'cancelled') {
            past.push(b)
          } else {
            upcoming.push(b)
          }
        }
      } else {
        // For non-recurring bookings, use main status
        if (b.status === 'completed' || b.status === 'cancelled') {
          past.push(b)
        } else {
          upcoming.push(b)
        }
      }
    }
    upcoming.sort((a, b) => {
      const ta = new Date(nextOccurrenceAt(a)).getTime() || 0
      const tb = new Date(nextOccurrenceAt(b)).getTime() || 0
      return ta - tb
    })
    past.sort((a, b) => new Date(b.placedAt).getTime() - new Date(a.placedAt).getTime())
    return { upcoming, past }
  }, [bookings])

  // Bookings still in flight. `upcoming` also holds cancelled bookings, which
  // need no attention, so they are excluded here.
  const activeCount = useMemo(
    () => bookings.filter(b => b.status !== 'completed' && b.status !== 'cancelled').length,
    [bookings]
  )

  const value = { bookings, loaded, upcoming, past, activeCount, addBooking, cancelBooking, rescheduleBooking, rescheduleOccurrence, skipOccurrence, getBooking }
  return <BookingsContext.Provider value={value}>{children}</BookingsContext.Provider>
}

export function useBookings() {
  const ctx = useContext(BookingsContext)
  if (!ctx) throw new Error('useBookings must be used within BookingsProvider')
  return ctx
}
