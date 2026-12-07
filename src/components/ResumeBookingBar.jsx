import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, X } from 'lucide-react'
import { clearBookingResume, getBookingResume } from '../lib/bookingResume'
import { iconForService } from '../lib/serviceIcon'
import OptimizedImage from './OptimizedImage'

const HIDDEN_PREFIXES = ['/services/', '/checkout', '/booking/confirmed', '/login', '/signup', '/chat/']

export default function ResumeBookingBar() {
  const { pathname } = useLocation()
  const [draft, setDraft] = useState(() => getBookingResume())
  const [imgFailed, setImgFailed] = useState(false)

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

  if (!draft) return null
  if (HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return null

  const Icon = iconForService(draft.serviceName)
  const priceText = draft.price != null ? `S$${Math.round(draft.price)}` : ''
  const metaParts = [draft.scheduleLabel, priceText].filter(Boolean).join(' · ')

  return (
    <div
      role="region"
      aria-label="Continue your booking"
      className="fixed left-3 right-3 bottom-[calc(76px_+_var(--safe-bottom)_+_0.5rem)] md:left-auto md:right-6 md:bottom-6 md:max-w-sm z-40"
    >
      <div className="rounded-2xl bg-charcoal text-white shadow-[0_18px_40px_-12px_rgba(34,24,18,0.45)] border border-white/10 p-3 flex items-center gap-3">
        <div className="w-11 h-11 rounded-xl bg-white/10 shrink-0 overflow-hidden grid place-items-center">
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
          <div className="text-[10px] font-semibold uppercase tracking-wider text-accent-200">
            Continue your booking
          </div>
          <div className="text-sm font-bold text-white truncate">{draft.serviceName}</div>
          {metaParts && (
            <div className="text-xs text-white/75 truncate">{metaParts}</div>
          )}
        </div>

        <Link
          to={draft.path}
          className="shrink-0 inline-flex items-center gap-1 rounded-full bg-terracotta hover:bg-accent-500 text-white text-xs font-semibold px-3.5 py-2 transition"
        >
          Resume
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>

        <button
          type="button"
          onClick={() => {
            clearBookingResume()
            setDraft(null)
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
