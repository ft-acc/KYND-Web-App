import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, X } from 'lucide-react'
import { dismissBookingResume, getBookingResume, isResumeDismissed } from '../lib/bookingResume'
import { iconForService } from '../lib/serviceIcon'
import OptimizedImage from './OptimizedImage'

const HIDDEN_PREFIXES = ['/services/', '/checkout', '/booking/confirmed', '/login', '/signup', '/chat/']
// Idle time on another page before we assume the visitor has drifted away.
const IDLE_MS = 25000
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel']

export default function ResumeBookingBar() {
  const { pathname } = useLocation()
  const [draft, setDraft] = useState(() => getBookingResume())
  const [imgFailed, setImgFailed] = useState(false)
  // Exit intent only: the bar must never render on first paint.
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const sync = () => {
      setDraft(getBookingResume())
      setImgFailed(false)
    }
    sync()
    window.addEventListener('kynd:resume-booking-updated', sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('kynd:resume-booking-updated', sync)
      window.removeEventListener('storage', sync)
    }
  }, [pathname])

  const hidden =
    !draft ||
    isResumeDismissed() ||
    HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    pathname === draft.path

  useEffect(() => {
    setVisible(false)
    if (hidden) return undefined

    let idleTimer = 0
    const show = () => setVisible(true)
    // Desktop: pointer leaves through the top edge (towards the tab bar).
    const onMouseOut = (event) => {
      if (!event.relatedTarget && event.clientY <= 0) show()
    }
    // Mobile: back gesture / hardware back inside the SPA.
    const onPopState = () => show()
    const resetIdle = () => {
      window.clearTimeout(idleTimer)
      idleTimer = window.setTimeout(show, IDLE_MS)
    }

    document.addEventListener('mouseout', onMouseOut)
    window.addEventListener('popstate', onPopState)
    ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, resetIdle, { passive: true }))
    resetIdle()

    return () => {
      window.clearTimeout(idleTimer)
      document.removeEventListener('mouseout', onMouseOut)
      window.removeEventListener('popstate', onPopState)
      ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, resetIdle))
    }
  }, [hidden, draft, pathname])

  if (hidden || !draft || !visible) return null

  const Icon = iconForService(draft.serviceName)
  const priceText = draft.price != null ? `S$${Math.round(draft.price)}` : ''
  const metaParts = [draft.scheduleLabel, priceText].filter(Boolean).join(' · ')

  return (
    <div
      role="region"
      aria-label="Continue your booking"
      className="fixed left-3 right-3 bottom-[calc(76px_+_var(--safe-bottom)_+_0.5rem)] md:left-1/2 md:-translate-x-1/2 md:right-auto md:bottom-6 md:w-full md:max-w-xl md:px-4 z-40"
    >
      <div className="rounded-2xl bg-charcoal text-white shadow-[0_20px_50px_-10px_rgba(34,24,18,0.55)] ring-2 ring-terracotta/90 p-3 md:px-4 md:py-3.5 flex items-center gap-3 md:gap-4">
        <div className="w-11 h-11 md:w-12 md:h-12 rounded-xl bg-white/10 shrink-0 overflow-hidden grid place-items-center">
          {draft.img && !imgFailed ? (
            <OptimizedImage
              src={draft.img}
              alt={draft.serviceName}
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <Icon className="w-5 h-5 text-accent-200" strokeWidth={1.75} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[10px] md:text-[11px] font-semibold uppercase tracking-wider text-accent-200">
            <span className="w-1.5 h-1.5 rounded-full bg-terracotta animate-pulse shrink-0" aria-hidden="true" />
            Continue your booking
          </div>
          <div className="text-sm md:text-base font-bold text-white truncate">{draft.serviceName}</div>
          {metaParts && (
            <div className="text-xs text-white/80 truncate">{metaParts}</div>
          )}
        </div>

        <Link
          to={draft.path}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-terracotta hover:bg-accent-500 text-white text-xs md:text-sm font-semibold px-3.5 md:px-5 py-2 md:py-2.5 transition"
        >
          Resume
          <ArrowRight className="w-3.5 h-3.5 md:w-4 md:h-4" />
        </Link>

        <button
          type="button"
          onClick={() => {
            dismissBookingResume()
            setDraft(null)
            setVisible(false)
          }}
          aria-label="Dismiss saved booking"
          className="shrink-0 p-1 text-white/60 hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
