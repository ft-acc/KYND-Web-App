import { ArrowRight, Loader2 } from 'lucide-react'
import { formatSgd } from '../../lib/bundles'

// Sticky running total, styled to sit where `ResumeBookingBar` does (above the
// mobile bottom nav, centred card on desktop). Figures come from the server's
// preview; nothing here is used to charge the customer.
export default function BundleSummaryBar({ priced, fallbackTotal, count, pending, onContinue, disabled, notice }) {
  const subtotal = priced ? priced.subtotal : fallbackTotal
  const discount = priced ? priced.discount : 0
  const fee = priced ? priced.bookingFee : 0
  const total = priced ? priced.total : fallbackTotal
  const ready = count > 0 && !disabled

  return (
    <div className="fixed left-3 right-3 bottom-[calc(76px_+_var(--safe-bottom)_+_0.5rem)] md:left-1/2 md:-translate-x-1/2 md:right-auto md:bottom-6 md:w-full md:max-w-xl md:px-4 z-40">
      {notice && (
        <p className="mb-2 rounded-xl bg-white text-charcoal text-[11px] md:text-xs font-semibold px-3 py-2 shadow-soft ring-1 ring-lightstone">
          {notice}
        </p>
      )}
      <div className="rounded-2xl bg-charcoal text-white shadow-[0_20px_50px_-10px_rgba(34,24,18,0.55)] ring-2 ring-terracotta/90 p-3 md:px-4 md:py-3.5">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] md:text-[11px] font-semibold uppercase tracking-wider text-accent-200">
              {count} service{count === 1 ? '' : 's'} selected
            </div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-lg md:text-xl font-bold">{formatSgd(total)}</span>
              {discount > 0 && (
                <span className="text-[11px] md:text-xs text-accent-200">
                  {formatSgd(subtotal)} − {formatSgd(discount)} bundle discount
                </span>
              )}
              {fee > 0 && (
                <span className="text-[11px] md:text-xs text-white/70">incl. {formatSgd(fee)} booking fee</span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onContinue}
            disabled={!ready}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-terracotta hover:bg-accent-500 disabled:opacity-50 disabled:hover:bg-terracotta text-white text-xs md:text-sm font-semibold px-3.5 md:px-5 py-2 md:py-2.5 transition"
          >
            {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            Continue
            <ArrowRight className="w-3.5 h-3.5 md:w-4 md:h-4" />
          </button>
        </div>
      </div>
    </div>
  )
}
