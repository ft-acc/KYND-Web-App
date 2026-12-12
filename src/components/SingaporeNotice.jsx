import { useEffect, useState } from 'react'
import { Globe2, X } from 'lucide-react'
import { API_BASE } from '../lib/api'

// Advisory-only: we never block a booking on geography. Overseas visitors (and
// anyone on a VPN that exits outside Singapore) may well be booking for family
// here, so this notice explains scope and gets out of the way.
const DISMISS_KEY = 'kynd.sgNotice.dismissedAt.v1'
const DISMISS_MS = 7 * 24 * 60 * 60 * 1000

function recentlyDismissed() {
  if (typeof window === 'undefined') return false
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) || 0)
    return Boolean(at) && Date.now() - at < DISMISS_MS
  } catch {
    return false
  }
}

export default function SingaporeNotice({ className = '' }) {
  const [show, setShow] = useState(false)

  useEffect(() => {
    if (recentlyDismissed()) return undefined
    let cancelled = false
    fetch(`${API_BASE}/geo`, { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        // Fail open: only an explicit "outside Singapore" answer shows the notice.
        if (!cancelled && data && data.isSingapore === false) setShow(true)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  if (!show) return null

  return (
    <div
      role="status"
      className={`rounded-2xl border border-accent-200 bg-accent-50/80 p-4 flex items-start gap-3 ${className}`}
    >
      <Globe2 className="w-5 h-5 text-accent-700 shrink-0 mt-0.5" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold text-charcoal">Kynd currently serves Singapore</div>
        <p className="text-xs text-warmgrey mt-0.5">
          You can still book for family or friends in Singapore — just use their address and a
          Singapore contact number. We'll confirm availability before any visit.
        </p>
      </div>
      <button
        type="button"
        aria-label="Dismiss Singapore notice"
        onClick={() => {
          setShow(false)
          try {
            localStorage.setItem(DISMISS_KEY, String(Date.now()))
          } catch {}
        }}
        className="shrink-0 p-1 text-warmgrey hover:text-charcoal transition"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  )
}
