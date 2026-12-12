const RESUME_KEY = 'kynd.resumeBooking.v1'
const DISMISS_KEY = 'kynd.resumeBooking.dismissedAt.v1'
const MAX_AGE_MS = 24 * 60 * 60 * 1000
const DISMISS_MS = 30 * 60 * 1000

export function saveBookingResume(draft) {
  if (typeof window === 'undefined' || !draft?.path || !draft?.serviceName) return
  try {
    const payload = {
      path: draft.path,
      serviceName: draft.serviceName,
      img: draft.img || null,
      scheduleLabel: draft.scheduleLabel || '',
      price: typeof draft.price === 'number' && Number.isFinite(draft.price) ? draft.price : null,
      updatedAt: Date.now(),
    }
    localStorage.setItem(RESUME_KEY, JSON.stringify(payload))
    // A fresh draft is a fresh intent: lift any earlier dismissal.
    localStorage.removeItem(DISMISS_KEY)
    window.dispatchEvent(new Event('kynd:resume-booking-updated'))
  } catch {}
}

export function getBookingResume() {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(RESUME_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed?.path || !parsed?.serviceName) return null
    if (Date.now() - Number(parsed.updatedAt || 0) > MAX_AGE_MS) {
      localStorage.removeItem(RESUME_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function clearBookingResume() {
  if (typeof window === 'undefined') return
  try {
    localStorage.removeItem(RESUME_KEY)
    window.dispatchEvent(new Event('kynd:resume-booking-updated'))
  } catch {}
}

/**
 * The visitor closed the bar: drop the draft and stay quiet for 30 minutes so
 * the prompt can never nag on every page view.
 */
export function dismissBookingResume() {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(DISMISS_KEY, String(Date.now()))
  } catch {}
  clearBookingResume()
}

export function isResumeDismissed() {
  if (typeof window === 'undefined') return false
  try {
    const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || 0)
    if (!dismissedAt) return false
    if (Date.now() - dismissedAt > DISMISS_MS) {
      localStorage.removeItem(DISMISS_KEY)
      return false
    }
    return true
  } catch {
    return false
  }
}
