const RESUME_KEY = 'kynd.resumeBooking.v1'
const MAX_AGE_MS = 24 * 60 * 60 * 1000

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
