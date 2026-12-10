import { useState, useEffect, useMemo, useRef } from 'react'
import { useParams, Link, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { Check, X, ChevronLeft, ChevronRight, Heart, Star, ShieldCheck, ChevronUp, ChevronDown, CreditCard, Banknote, Tag, User, Info } from 'lucide-react'
import { useServices } from '../context/ServicesContext'
import { useBookings } from '../context/BookingsContext'
import { useAuth } from '../context/AuthContext'
import { iconForService } from '../lib/serviceIcon'
import { localServiceImage, servicePeopleImage } from '../lib/serviceImage'
import { taglineForService } from '../lib/serviceTagline'
import { API_BASE, apiFetch, appUrl } from '../lib/api'
import { toSgtIsoFromParts } from '../lib/sgt'
import { OFFERS, getStoredOffer, storeOffer, clearStoredOffer, computeDiscount, offerIsApplicable, validateReferralCode } from '../lib/offers'
import Seo from '../components/Seo'
import OptimizedImage from '../components/OptimizedImage'
import MonthCalendar from '../components/MonthCalendar'
import { serviceSchema, breadcrumbSchema } from '../lib/schema'
import { usePrefillDetails, rememberedPayment } from '../lib/lastBooking'
import { saveLastOrder } from '../lib/lastOrder'
import { saveBookingResume, clearBookingResume } from '../lib/bookingResume'
import { slugify } from '../lib/catalogCategories'
import { formatSingaporePhoneInput, isValidSingaporePhone } from '../lib/phone'

/** Payment methods this form offers — anything else cannot be prefilled. */
const PAY_METHODS = ['card', 'cod']

/* ---------- helpers ---------- */
const parsePrice = (str = '') => {
  const n = parseFloat(String(str).replace(/[^0-9.]/g, ''))
  return Number.isFinite(n) ? n : 0
}

const parseDurationMinutes = (str = '') => {
  const s = String(str).toLowerCase()
  const hourMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:hour|hr|hrs|h)/)
  if (hourMatch) return Math.round(parseFloat(hourMatch[1]) * 60)
  const minMatch = s.match(/(\d+)\s*(?:min|mins|minute|minutes|m)/)
  if (minMatch) return parseInt(minMatch[1], 10)
  const n = parseFloat(s.replace(/[^0-9.]/g, ''))
  if (Number.isFinite(n)) return n < 20 ? Math.round(n * 60) : Math.round(n)
  return null
}

const formatPrice = (n) => `S$${Math.round(n)}`

const inputCls = 'w-full rounded-xl border border-lightstone bg-white px-4 py-3 text-sm text-charcoal placeholder-warmgrey/60 focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 transition'
const selectCls = 'w-full rounded-xl border border-lightstone bg-white px-4 py-3 pr-10 text-sm text-charcoal focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 transition appearance-none'

const Field = ({ label, children, error }) => (
  <label className="block">
    <span className="block text-sm font-semibold text-charcoal mb-1.5">{label}</span>
    {children}
    {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
  </label>
)

const SectionCard = ({ title, summary, open, setOpen, children }) => (
  <div className={`rounded-3xl bg-white border p-4 sm:p-5 transition ${open ? 'border-terracotta' : 'border-lightstone'}`}>
    <button
      type="button"
      onClick={() => setOpen(o => !o)}
      className="w-full flex items-center justify-between gap-3 text-left"
    >
      <div className="min-w-0">
        <h3 className="font-heading text-lg font-bold text-charcoal">{title}</h3>
        {summary && <p className="text-sm text-warmgrey mt-0.5 truncate">{summary}</p>}
      </div>
      {open ? <ChevronUp className="w-5 h-5 text-charcoal shrink-0" /> : <ChevronDown className="w-5 h-5 text-charcoal shrink-0" />}
    </button>
    {open && <div className="mt-4">{children}</div>}
  </div>
)

const Pill = ({ selected, onClick, title, subtitle, error }) => (
  <button
    type="button"
    onClick={onClick}
    className={`rounded-3xl border px-2 py-3 sm:py-4 text-center transition w-full ${
      error
        ? 'bg-white border-red-500 ring-1 ring-red-500 text-charcoal'
        : selected
          ? 'bg-accent-100 border-terracotta text-terracotta'
          : 'bg-white border-lightstone text-charcoal hover:border-terracotta/50'
    }`}
  >
    <div className={`text-sm sm:text-base font-bold ${selected ? 'text-terracotta' : 'text-charcoal'}`}>{title}</div>
    <div className="text-[11px] sm:text-xs mt-0.5 leading-tight">{subtitle}</div>
  </button>
)

/* ---------- Variant picker ---------- */
// The services inside one subcategory are the variants of a single offering
// ("Single Session 1.0 / 1.5 / 2.0 hr"), so they are picked here rather than
// on the home grid.
const RATE_LABELS = {
  day_rate: 'day rate',
  evening_rate: 'evening rate',
  per_unit: 'per unit',
  per_job: 'per job',
  package: 'package price'
}

const formatHours = (minutes) => minutes < 60 ? `${minutes} min` : `${(minutes / 60).toFixed(1)} hr`

/** "1 worker · day rate" — whichever of the two the catalog knows. */
const variantMeta = (svc) => {
  const parts = []
  if (svc.workers) parts.push(`${svc.workers} worker${svc.workers > 1 ? 's' : ''}`)
  const rate = RATE_LABELS[svc.rateType] || (svc.rateType ? svc.rateType.replace(/_/g, ' ') : '')
  if (rate) parts.push(rate)
  return parts.join(' · ')
}

// A merged subcategory like Cleaning's "General Package" spans different kinds
// of offering; the service name says which. When more than one group is
// present the options list gets a heading per group — a single-group list
// stays flat. The array order is the display order.
const VARIANT_GROUP_ORDER = ['One-time visits', 'Session bundles', 'Weekly plans']
const variantGroupLabel = (name = '') => {
  if (/per week/i.test(name)) return 'Weekly plans'
  if (/x\s*\d+\s*sessions?|session bundles?/i.test(name)) return 'Session bundles'
  return 'One-time visits'
}

// A few groups list separate treatments rather than sizes of one visit, so
// several of them can be booked into the same appointment. Those get
// checkboxes and add up; everywhere else one option replaces another.
// Move-out tiers are chosen by the size of the flat, so the rows are labelled
// with the unit ("2BR (600-799 sqft)") rather than the hours it takes. The
// "Move-Out" / "Condo" parts of the service name repeat the page heading.
const MOVE_OUT_RE = /move[\s-]?out/i
const roomLabel = (name = '') =>
  name
    .replace(/\s*move[\s-]?out\b/i, '')
    .replace(/,?\s*condo\b/i, '')
    .replace(/\(\s*\)/, '')
    .replace(/\s+/g, ' ')
    .trim() || name

const MULTI_SELECT_GROUPS = new Set(['heena art', 'threading', 'waxing', 'waxing & threading'])
const isMultiSelectGroup = (name = '') => MULTI_SELECT_GROUPS.has(String(name).trim().toLowerCase())

const VariantRow = ({ svc, label, meta, selected, multi, onSelect }) => (
  <button
    type="button"
    onClick={onSelect}
    className="w-full flex items-center gap-3 py-3 text-left"
    aria-pressed={selected}
  >
    <span
      className={`w-5 h-5 border-2 grid place-items-center shrink-0 transition ${multi ? 'rounded-md' : 'rounded-full'} ${
        selected ? (multi ? 'bg-terracotta border-terracotta text-white' : 'border-terracotta') : 'border-lightstone'
      }`}
    >
      {selected && (multi ? <Check className="w-3.5 h-3.5" strokeWidth={3} /> : <span className="w-2.5 h-2.5 rounded-full bg-terracotta" />)}
    </span>
    <span className="min-w-0 flex-1">
      <span className={`block text-sm sm:text-base font-semibold ${selected ? 'text-terracotta' : 'text-charcoal'}`}>{label}</span>
      {meta && <span className="block text-xs text-warmgrey mt-0.5">{meta}</span>}
    </span>
    <span className="shrink-0 text-sm sm:text-base font-bold text-charcoal">
      {svc.price === null ? 'Custom quote' : formatPrice(svc.price)}
    </span>
  </button>
)

// A weekly plan is a point on a two-axis grid (hours per visit x visits per
// week), so listing every combination costs one long row each. These two
// pickers cover the same grid in a third of the space.
const WEEKLY_RE = /^(\d+(?:\.\d+)?)\s*Hours?\/Visit\s*-\s*(\d+)\s*Times?\s+per\s+Week$/i
const parseWeekly = (name = '') => {
  const m = name.match(WEEKLY_RE)
  return m ? { hours: Number(m[1]), times: Number(m[2]) } : null
}

const AxisPill = ({ selected, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={selected}
    className={`rounded-2xl border px-2 py-2.5 text-sm font-semibold transition ${
      selected
        ? 'bg-accent-100 border-terracotta text-terracotta'
        : 'bg-white border-lightstone text-charcoal hover:border-terracotta/50'
    }`}
  >
    {children}
  </button>
)

const WeeklyPicker = ({ items, selectedSlug, onSelect }) => {
  const plans = items.map(svc => ({ svc, ...(parseWeekly(svc.name) || {}) })).filter(p => p.hours)
  if (!plans.length) return null

  const uniq = (xs) => [...new Set(xs)].sort((a, b) => a - b)
  const hoursOptions = uniq(plans.map(p => p.hours))
  const timesOptions = uniq(plans.map(p => p.times))
  const current = plans.find(p => p.svc.slug === selectedSlug) || null

  // Changing one axis keeps the other, falling back to its first value so a
  // single tap always resolves to a real plan.
  const pick = (hours, times) => {
    const match = plans.find(p => p.hours === hours && p.times === times) || plans.find(p => p.hours === hours)
    if (match && match.svc.slug !== selectedSlug) onSelect(match.svc)
  }

  return (
    <div className="pt-1">
      <p className="text-xs font-semibold text-charcoal mb-2">Hours per visit</p>
      <div className="grid grid-cols-3 gap-2">
        {hoursOptions.map(h => (
          <AxisPill key={h} selected={current?.hours === h} onClick={() => pick(h, current?.times ?? timesOptions[0])}>
            {h} hr
          </AxisPill>
        ))}
      </div>

      <p className="text-xs font-semibold text-charcoal mt-4 mb-2">Visits per week</p>
      <div className="grid grid-cols-3 gap-2">
        {timesOptions.map(t => (
          <AxisPill key={t} selected={current?.times === t} onClick={() => pick(current?.hours ?? hoursOptions[0], t)}>
            {t}&times; / week
          </AxisPill>
        ))}
      </div>

      {current && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-warmlinen p-3">
          <span className="text-xs text-warmgrey">
            {current.hours} hr &times; {current.times}/week · {current.times * 4} visits/month
          </span>
          <span className="shrink-0 text-base font-bold text-charcoal">
            {current.svc.price === null ? 'Custom quote' : `${formatPrice(current.svc.price)}/mo`}
          </span>
        </div>
      )}
    </div>
  )
}

// An add-on is either a row in `addons` or a service from an add-on
// subcategory, so the two id spaces have to be kept apart.
const addonKey = (a) => a.key || `addon:${a.id}`

const addonMeta = (a) => {
  const mins = parseDurationMinutes(a.duration)
  return [mins ? formatHours(mins) : null, variantMeta({ workers: a.worker_count, rateType: a.rate_type })]
    .filter(Boolean)
    .join(' · ')
}

const NOTES_MAX = 500

const AddonToggle = ({ checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative w-12 h-7 rounded-full p-1 transition ${checked ? 'bg-terracotta' : 'bg-lightstone'}`}
  >
    <span className={`block w-5 h-5 rounded-full bg-white shadow transition transform ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
  </button>
)

/* ---------- Offer selector modal ---------- */
const offerUnavailableReason = (offerId) => {
  if (offerId === 'bundle') return 'Add 3 or more services to use this offer.'
  if (offerId === 'referral_credit') return 'Earn S$10 credit when a referred friend completes their first booking.'
  if (offerId === 'first') return 'Available for your first booking only.'
  return 'This offer is not eligible for your current booking.'
}

const OfferModal = ({ open, onClose, subtotal, selectedServicesCount, hasBooked, referralCreditCount = 0, selectedOffer, onSelect, onClear }) => {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-bold text-charcoal">Apply a one-time offer</h3>
            <p className="text-xs text-warmgrey mt-0.5">
              Promotional offers are one-time use. Recurring plan discounts are applied automatically to every visit.
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-warmgrey/70 hover:text-charcoal">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {(() => {
            const visibleOffers = OFFERS.filter((offer) => offer.id !== 'refer' && (offer.id !== 'first' || !hasBooked))
            const bestOfferId = visibleOffers.reduce((best, offer) => {
              const app = offerIsApplicable(offer, selectedServicesCount, hasBooked, referralCreditCount)
              if (!app) return best
              const disc = computeDiscount(offer, subtotal, selectedServicesCount)
              return disc > best.disc ? { id: offer.id, disc } : best
            }, { id: null, disc: 0 }).id
            return visibleOffers.map((offer) => {
              const applicable = offerIsApplicable(offer, selectedServicesCount, hasBooked, referralCreditCount)
              const discount = applicable ? computeDiscount(offer, subtotal, selectedServicesCount) : 0
              const selected = selectedOffer?.id === offer.id
              const isBest = applicable && offer.id === bestOfferId
              return (
                <button
                  key={offer.id}
                  type="button"
                  disabled={!applicable}
                  onClick={() => onSelect(offer)}
                  className={`w-full text-left rounded-2xl border p-4 transition ${
                    selected
                      ? 'bg-accent-50 border-terracotta'
                      : applicable
                        ? 'bg-white border-lightstone hover:border-terracotta/50'
                        : 'bg-lightstone/30 border-lightstone opacity-60 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded-full bg-warmlinen text-charcoal font-semibold px-2 py-1 text-[10px]">
                          {offer.badge}
                        </span>
                        {isBest && (
                          <span className="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 font-semibold px-2 py-1 text-[10px]">
                            Best deal
                          </span>
                        )}
                      </div>
                      <h4 className="mt-2 font-semibold text-charcoal text-sm">{offer.title}</h4>
                      <p className="text-xs text-warmgrey">{offer.subtitle}</p>
                      {!applicable && (
                        <p className="text-xs text-red-600 mt-1">{offerUnavailableReason(offer.id)}</p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      {discount > 0 ? (
                        <span className="text-sm font-bold text-terracotta">- {formatPrice(discount)}</span>
                      ) : (
                        applicable && <span className="text-sm font-bold text-terracotta">Free</span>
                      )}
                    </div>
                  </div>
                </button>
              )
            })
          })()}
        </div>

        <div className="mt-5 flex gap-2">
          {selectedOffer && (
            <button
              type="button"
              onClick={onClear}
              className="flex-1 rounded-full bg-warmlinen hover:bg-lightstone text-charcoal font-semibold py-2.5 text-sm transition"
            >
              Remove offer
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className={`flex-1 rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold py-2.5 text-sm transition ${selectedOffer ? '' : 'w-full'}`}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

/* ---------- Sticky bottom booking bar ---------- */
// The Details toggle unfolds a summary card above the total: what was picked,
// when it repeats and how the price builds up.
const BookingBar = ({ price, discount, submitting, quoteLoading = false, quoteFailed = false, onRetryQuote, quoteError = '', note, subnote, details = [] }) => {
  const [open, setOpen] = useState(false)
  return (
    <div className="fixed bottom-[calc(76px_+_var(--safe-bottom)_+_0.5rem)] md:bottom-0 left-0 right-0 z-50 bg-terracotta shadow-[0_-8px_24px_-12px_rgba(74,46,31,0.35)]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 sm:py-4">
        <div className="hidden sm:block text-center text-xs text-white/80 mb-2">Free cancellation up to 2 hrs before</div>
        {open && details.length > 0 && (
          <div className="mb-3 max-h-[45vh] overflow-y-auto overscroll-contain rounded-2xl bg-white px-4 sm:px-5 py-1.5 shadow-lg">
            <dl className="divide-y divide-lightstone">
              {details.map((row, i) => (
                <div key={i} className="flex items-baseline justify-between gap-4 py-2">
                  <dt className="shrink-0 text-sm text-warmgrey">{row.label}</dt>
                  <dd className={`text-sm sm:text-base font-semibold text-right ${row.tone === 'discount' ? 'text-sage' : 'text-charcoal'}`}>
                    {(row.lines || [row.value]).map((line, j) => <span key={j} className="block">{line}</span>)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-white/80 uppercase tracking-wide">Total</div>
            <div className="font-heading text-xl sm:text-2xl font-extrabold text-white truncate">
              {formatPrice(price)}
              {note && <span className="text-sm font-medium text-white/80"> · {note}</span>}
            </div>
            {discount > 0 && <div className="text-xs text-white/80 mt-0.5">You save {formatPrice(discount)}</div>}
            {subnote && <div className="text-xs text-white/80 mt-0.5">{subnote}</div>}
            {details.length > 0 && (
              <button
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                className="mt-1 inline-flex items-center gap-0.5 text-xs font-semibold text-white/90 hover:text-white transition"
              >
                Details
                {open ? <ChevronUp className="w-3.5 h-3.5" strokeWidth={2.5} /> : <ChevronDown className="w-3.5 h-3.5" strokeWidth={2.5} />}
              </button>
            )}
          </div>
          {quoteFailed ? (
            <button
              type="button"
              onClick={onRetryQuote}
              className="shrink-0 inline-flex items-center justify-center rounded-full bg-white hover:bg-white/90 text-terracotta font-semibold text-sm sm:text-base px-6 sm:px-8 py-3 transition"
            >
              Retry price check
            </button>
          ) : (
            <button
              type="submit"
              form="booking-form"
              disabled={submitting || quoteLoading}
              className="shrink-0 inline-flex items-center justify-center rounded-full bg-white hover:bg-white/90 disabled:opacity-60 text-terracotta font-semibold text-sm sm:text-base px-6 sm:px-8 py-3 transition"
            >
              {submitting ? 'Confirming...' : quoteLoading ? 'Checking price...' : 'Confirm booking'}
            </button>
          )}
        </div>
        {quoteError && <p className="mt-2 text-right text-xs text-white">{quoteError}</p>}
      </div>
    </div>
  )
}

/* ---------- Full-width hero ---------- */
const ServiceHero = ({ svc, title, isAuthenticated, onSignIn }) => {
  const HeroIcon = iconForService(svc.name)
  const [liked, setLiked] = useState(false)

  const sources = [svc.heroImg, servicePeopleImage(svc.slug || svc.name), svc.img, localServiceImage(svc.slug || svc.name), svc.groupImg].filter(Boolean)
  const [sourceIndex, setSourceIndex] = useState(0)
  const heroSrc = sources[sourceIndex] ?? null
  // The admin-set focal point only applies to the admin-uploaded hero photo —
  // once onError falls through to a different image, "center" is correct again.
  const heroObjectPosition = heroSrc && heroSrc === svc.heroImg ? (svc.heroImgFocus || 'center') : 'center'

  const rating = svc.rating || 4.8
  const reviewCount = svc.reviewCount || 236

  return (
    <section className="bg-warmlinen pb-6 sm:pb-8">
      <div className="relative w-full aspect-[4/3] sm:aspect-[3/2] lg:aspect-[16/9] min-h-[260px] max-h-[78vh] lg:max-h-[680px] overflow-hidden bg-lightstone">
        {heroSrc ? (
          <OptimizedImage
            src={heroSrc}
            alt={svc.name}
            fetchpriority="high"
            decoding="async"
            onError={() => setSourceIndex(i => i + 1)}
            className="absolute inset-0 w-full h-full object-cover"
            style={{ objectPosition: heroObjectPosition }}
          />
        ) : (
          <div className="absolute inset-0 grid place-items-center">
            <HeroIcon className="w-20 h-20 sm:w-24 sm:h-24 text-terracotta" strokeWidth={1.5} />
          </div>
        )}

        <div className="absolute top-3 sm:top-4 left-4 sm:left-6 right-4 sm:right-6 flex items-center justify-between">
          <Link
            to={`/?category=${slugify(svc.category)}#services`}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/90 text-charcoal grid place-items-center shadow-soft hover:bg-white transition"
            aria-label="Back"
          >
            <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2} />
          </Link>
          <div className="flex items-center gap-2">
            {!isAuthenticated && onSignIn && (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/95 hover:bg-white text-charcoal text-xs sm:text-sm font-semibold px-3.5 py-2 shadow-soft transition"
              >
                <User className="w-3.5 h-3.5 text-terracotta" />
                Sign in
              </button>
            )}
            <button
              onClick={() => setLiked(!liked)}
              className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full grid place-items-center shadow-soft transition ${liked ? 'bg-terracotta text-white' : 'bg-white/90 text-charcoal hover:bg-white'}`}
              aria-label={liked ? 'Remove from favorites' : 'Add to favorites'}
            >
              <Heart className={`w-5 h-5 sm:w-6 sm:h-6 ${liked ? 'fill-current' : ''}`} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="absolute bottom-3 sm:bottom-4 left-4 sm:left-6">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-charcoal/80 backdrop-blur-sm text-white text-[11px] sm:text-xs font-bold px-2.5 sm:px-3 py-1 sm:py-1.5">
            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
            Top Rated · {Number(rating).toFixed(1)} ({reviewCount.toLocaleString()} reviews)
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4 sm:pt-5 md:pt-6">
        <h1 className="font-heading text-2xl sm:text-3xl md:text-4xl font-extrabold text-charcoal leading-[1.1]">
          {title || svc.name}
        </h1>
        <p className="mt-1.5 sm:mt-2 text-warmgrey text-sm sm:text-base">
          {taglineForService(svc.name)}
        </p>

        <div className="mt-4 sm:mt-5 grid grid-cols-3 gap-2 sm:gap-3">
          <div className="flex items-start gap-1.5 rounded-2xl bg-white border border-lightstone p-2.5 sm:p-3 shadow-soft">
            <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-terracotta shrink-0" strokeWidth={2} />
            <span className="text-[10px] sm:text-xs font-semibold text-charcoal leading-tight">Background Checked</span>
          </div>
          <div className="flex items-start gap-1.5 rounded-2xl bg-white border border-lightstone p-2.5 sm:p-3 shadow-soft">
            <Check className="w-4 h-4 sm:w-5 sm:h-5 text-terracotta shrink-0" strokeWidth={3} />
            <span className="text-[10px] sm:text-xs font-semibold text-charcoal leading-tight">Insured Service</span>
          </div>
          <div className="flex items-start gap-1.5 rounded-2xl bg-white border border-lightstone p-2.5 sm:p-3 shadow-soft">
            <Star className="w-4 h-4 sm:w-5 sm:h-5 text-terracotta shrink-0" strokeWidth={2} />
            <span className="text-[10px] sm:text-xs font-semibold text-charcoal leading-tight">Satisfaction Guaranteed</span>
          </div>
        </div>
      </div>
    </section>
  )
}

/* ---------- What's included ---------- */
const Inclusions = ({ svc }) => {
  const notIncluded = svc.notIncluded || [
    'Specialty deep-clean services such as ceiling, exterior facade or fumigation',
    'Removal of heavy or industrial machinery',
    'Use of harsh chemicals not approved by Kynd',
    'Pickup or disposal of hazardous waste',
    'Anything outside the scope of the booked service',
    'No-stage rescue / handling of belongings beyond reach'
  ]

  return (
    <section className="py-6 sm:py-8 bg-warmlinen">
      <div className="max-w-5xl mx-auto px-4 sm:px-6">
        <h2 className="font-heading text-xl sm:text-2xl font-extrabold text-charcoal">
          What&apos;s included
        </h2>

        <div className="mt-4 sm:mt-5 flex flex-col sm:flex-row gap-4 sm:gap-6">
          <div className="flex-1">
            <ul className="space-y-3 sm:space-y-4">
              {svc.bullets.map((b, i) => (
                <li key={i} className="flex items-start gap-3 text-sm sm:text-base text-charcoal">
                  <span className="mt-0.5 shrink-0 w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-terracotta text-white grid place-items-center">
                    <Check className="w-3 h-3 sm:w-4 sm:h-4" strokeWidth={3} />
                  </span>
                  {b}
                </li>
              ))}
            </ul>

            <hr className="my-6 sm:my-8 border-lightstone" />

            <h3 className="font-heading text-base sm:text-lg font-extrabold text-charcoal">Not included</h3>
            <ul className="mt-3 sm:mt-4 space-y-2.5 sm:space-y-3 text-sm text-warmgrey">
              {notIncluded.map((b, i) => (
                <li key={i} className="flex items-start gap-2">
                  <X className="shrink-0 w-4 h-4 mt-0.5 text-warmgrey/70" strokeWidth={2.5} />
                  {b}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
}

// Weekly plans: which weekdays the visits fall on. Numbers match JS getDay()
// (0 = Sun) and the API's recurrence.days; listed Monday first.
const WEEK_DAYS = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 0]]
const weekdayOf = (isoDate) => (isoDate ? new Date(`${isoDate}T12:00:00`).getDay() : null)
const mondayFirst = (a, b) => ((a + 6) % 7) - ((b + 6) % 7)
/** Picked days plus the start date's weekday, which is always a visit day. */
const weeklyDays = (days = [], startDate) => {
  const start = weekdayOf(startDate)
  return [...new Set([...days, ...(start === null ? [] : [start])])].sort(mondayFirst)
}
const dayNames = (days = []) => WEEK_DAYS.filter(([, d]) => days.includes(d)).map(([l]) => l).join(', ')
const weeklyLabel = (days = [], prefix = 'weekly') => (days.length ? `${prefix} (${dayNames(days)})` : prefix)
const FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const formatMins = (mins) => (mins < 120 ? `${mins} min` : `${+(mins / 60).toFixed(1)} hr`)

/** Available start times for one date, from the partner-availability API. */
const useSlots = (enabled, date, serviceName, city, duration) => {
  const [slots, setSlots] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  useEffect(() => {
    if (!enabled || !date || !serviceName || !city || !duration) return
    let ignore = false
    const load = async () => {
      setLoading(true)
      setError(null)
      try {
        const q = new URLSearchParams({ service: serviceName, city, date, duration: String(duration) })
        const res = await fetch(`${API_BASE}/availability?${q.toString()}`)
        const json = await res.json()
        if (ignore) return
        if (res.ok) {
          setSlots(json.slots || [])
        } else {
          setError(json.error || 'Failed to load slots')
          setSlots([])
        }
      } catch (e) {
        if (!ignore) {
          setError('Failed to load slots')
          setSlots([])
        }
      } finally {
        if (!ignore) setLoading(false)
      }
    }
    load()
    return () => { ignore = true }
  }, [enabled, date, serviceName, city, duration])
  return { slots, setSlots, loading, error, setError }
}

/* ---------- House cleaning ---------- */
// House cleaning is sold by the hour: the "One-Time Cleaning" rows (2, 2.5, 3,
// 4 hr) are the hours options, each priced for one cleaner. The size of the
// home only suggests the hours; each extra cleaner adds the same price again.
const HOUSE_RE = /^one-time cleaning\b/i
// Fallback when the subcategory has no admin-set home sizes (superadmin's
// Subcategory > Home sizes — see src/lib/catalogServices.js homeSizes).
const DEFAULT_HOME_SIZES = [['Studio', 2, 'A studio'], ['1BR', 2.5, 'A 1-bedroom'], ['2BR', 3, 'A 2-bedroom'], ['3BR', 4, 'A 3-bedroom'], ['4BR+', 4, 'A 4-bedroom']]
const toHomeSizeTuples = (sizes) =>
  Array.isArray(sizes) && sizes.length
    ? sizes.map(s => [s.label, Number(s.hours) || 0, s.description || s.label])
    : DEFAULT_HOME_SIZES
const MAX_CLEANERS = 4
// Recurring discounts are tiered by cadence; one weekly visit keeps the
// sheet's base recurring rate (Service Master: "Recurring (15%)").
const RECURRING_DISCOUNT = 0.15
const formatHrs = (hours) => `${hours} hr${hours === 1 ? '' : 's'}`

// `perMonth` turns the number of chosen weekdays into visits a month.
// `allowedDays` limits which chips can be ticked; `defaultDays` seeds them
// when the plan is picked. `pct` is the headline card discount.
const HOUSE_PLANS = [
  { id: 'weekly', title: 'Weekly', subtitle: '1 to 4 days a week', pct: 0.20, maxDays: 4, cap: 'Up to 4', next: 'weekdays', perMonth: (n) => (n * 52) / 12 },
  { id: 'biweekly', title: 'Every 2 weeks', subtitle: 'Choose your days', pct: 0.10, maxDays: 4, cap: 'Up to 4', perMonth: (n) => (n * 26) / 12 },
  { id: 'weekdays', title: 'Dedicated, Mon to Fri', subtitle: 'Same cleaner every weekday', pct: 0.25, allowedDays: [1, 2, 3, 4, 5], defaultDays: [1, 2, 3, 4, 5], maxDays: 5, cap: '5 weekdays', next: 'daily', perMonth: (n) => (n * 52) / 12 },
  { id: 'daily', title: 'Dedicated, every day', subtitle: 'Regular team, 7 days a week', pct: 0.30, allowedDays: [0, 1, 2, 3, 4, 5, 6], defaultDays: [0, 1, 2, 3, 4, 5, 6], maxDays: 7, cap: 'Every day', perMonth: (n) => (n * 52) / 12 }
]
/** The discount that actually applies for `n` chosen days under `plan`. */
const planDiscount = (plan, n) => {
  if (plan.id === 'biweekly') return n > 0 ? plan.pct : 0
  // A dedicated plan trimmed below its full set prices like a weekly plan.
  if (n >= plan.maxDays) return plan.pct
  if (n >= 5) return 0.25
  if (n >= 2) return 0.20
  return n > 0 ? RECURRING_DISCOUNT : 0
}
/** The house plan a recurrence was built from; `plan` rides along and the API ignores it. */
const housePlanOf = (recurrence) => HOUSE_PLANS.find(p => p.id === recurrence?.plan) || null
const planRecurrence = (plan, days = []) => {
  const value = plan.id === 'biweekly' ? 'biweekly'
    : plan.id === 'daily' && days.length === 7 ? 'daily'
    : 'weekly'
  return { type: 'preset', value, days, plan: plan.id }
}
const planDays = (recurrence, date) => weeklyDays(recurrence.days, date)

const mondayWeekOf = (iso) => Math.floor((Date.parse(`${iso}T00:00:00Z`) / 86400000 + 3) / 7)
/** Whether `iso` is a repeat visit of a series starting on `first` — mirrors the API's recurrence.ts. */
const isRepeatVisit = (plan, days, first, iso) => {
  if (!first || iso <= first || !days.includes(weekdayOf(iso))) return false
  return plan.id !== 'biweekly' || (mondayWeekOf(iso) - mondayWeekOf(first)) % 2 === 0
}

// Office cleaning: premises-size bands with flat monthly plan rates (per
// cleaner), the one-time hourly rate/hour options, and the
// dedicated-onsite-cleaner quote rows. These are the built-in defaults — a
// subcategory overrides them via its office_pricing column (Superadmin >
// Subcategory > Office pricing). A band/plan combo with no fixed rate yet
// ("By quote") always routes to a quote instead of a bookable number — as
// does the dedicated table, which is priced as a range rather than a fixed
// rate.
const DEFAULT_OFFICE_PRICING = {
  // One-time/ad-hoc visits aren't in the contract table, so they price like
  // the other ad-hoc cleaning rows: an hourly day rate per cleaner.
  hourlyRate: 28,
  hours: [2, 3, 4, 6, 8],
  sizes: [
    { id: '1-2k', label: '1,000\u20132,000 sqft', threeWeek: 450, daily: 550 },
    { id: '2-3k', label: '2,001\u20133,000 sqft', threeWeek: 650, daily: 750 },
    { id: '3-4k', label: '3,001\u20134,000 sqft', threeWeek: 850, daily: 1100 },
    { id: '4-5k', label: '4,001\u20135,000 sqft', threeWeek: null, daily: 1250 },
    { id: '5-7k', label: '5,001\u20137,000 sqft', threeWeek: null, daily: 1520 },
    { id: '7k+', label: '7,001 sqft onwards', threeWeek: null, daily: null },
  ],
  // Dedicated, full-time onsite cleaners are quoted as a range — always a
  // "Contact us", never a bookable card.
  dedicated: [
    { id: 'dedicatedWeekday', title: 'Dedicated cleaner, Mon\u2013Fri', subtitle: 'Full-time, stationed onsite', range: 'S$2,900\u2013S$4,200/mo' },
    { id: 'dedicatedFull', title: 'Dedicated cleaner, Mon\u2013Sun', subtitle: 'Full-time, incl. public holidays', range: 'S$3,800\u2013S$4,800/mo' },
  ],
}
// The plan cards stay in code — they carry booking behaviour (which weekdays
// a plan allows, how many can be picked, the recurrence preset it maps to),
// not just labels. `key` addresses the price column on each size row, and
// the ids are what `recurrence.plan` round-trips through the API.
const OFFICE_PLANS = [
  { id: 'threeWeek', title: '3x per week', subtitle: 'Per cleaner, per month', key: 'threeWeek', allowedDays: [1, 2, 3, 4, 5], maxDays: 3, cap: '3 weekdays' },
  { id: 'daily', title: 'Daily, Mon\u2013Fri', subtitle: 'Per cleaner, per month', key: 'daily', allowedDays: [1, 2, 3, 4, 5], maxDays: 5, defaultDays: [1, 2, 3, 4, 5], cap: '5 weekdays' },
]
const officeNum = (v) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}
// The subcategory's office_pricing overrides the defaults field-by-field and
// each field is validated on the way in, so a partial or malformed blob
// falls back per field instead of wedging the picker.
const officePricingOf = (svc) => {
  const raw = svc?.officePricing
  if (!raw || typeof raw !== 'object') return DEFAULT_OFFICE_PRICING
  const sizes = (Array.isArray(raw.sizes) ? raw.sizes : [])
    .filter(s => s && typeof s === 'object' && s.label)
    .map((s, i) => ({ id: s.id || `s${i}`, label: s.label, threeWeek: officeNum(s.threeWeek), daily: officeNum(s.daily) }))
  const hours = (Array.isArray(raw.hours) ? raw.hours : []).map(Number).filter(n => Number.isFinite(n) && n > 0)
  const dedicated = (Array.isArray(raw.dedicated) ? raw.dedicated : [])
    .filter(d => d && typeof d === 'object' && d.title)
    .map((d, i) => ({ id: d.id || `d${i}`, title: d.title, subtitle: d.subtitle || '', range: d.range || '' }))
  return {
    hourlyRate: officeNum(raw.hourlyRate) ?? DEFAULT_OFFICE_PRICING.hourlyRate,
    hours: hours.length ? hours : DEFAULT_OFFICE_PRICING.hours,
    sizes: sizes.length ? sizes : DEFAULT_OFFICE_PRICING.sizes,
    dedicated: dedicated.length ? dedicated : DEFAULT_OFFICE_PRICING.dedicated,
  }
}
const officeSizeOf = (sizes, id) => sizes.find(s => s.id === id) || sizes[0]
const officePlanOf = (recurrence) => OFFICE_PLANS.find(p => p.id === recurrence?.plan) || null
const officePlanPrice = (size, plan) => size?.[plan.key] ?? null
// A 'daily' office plan trimmed below its full Mon–Fri set is sent as 'weekly'
// so the API honors the chosen days (it ignores `days` on the 'daily' preset).
const officePlanRecurrence = (plan, days = []) => ({ type: 'preset', value: plan.id === 'daily' && days.length >= plan.maxDays ? 'daily' : 'weekly', days, plan: plan.id })
const officeQuoteMailto = (title, size) =>
  `mailto:help@kynd.sg?subject=${encodeURIComponent(`Office cleaning quote: ${title}`)}&body=${encodeURIComponent(`Hi Kynd team,\n\nI'd like a quote for "${title}"${size ? ` (${size.label})` : ''}.\n\n`)}`

const AxisStepper = ({ value, min, max, onChange }) => (
  <div className="flex items-center gap-3 shrink-0">
    <button
      type="button"
      onClick={() => onChange(value - 1)}
      disabled={value <= min}
      aria-label="Fewer"
      className="w-11 h-11 rounded-full border border-lightstone bg-white text-lg font-bold text-charcoal grid place-items-center hover:border-terracotta disabled:opacity-40 disabled:hover:border-lightstone transition"
    >
      &minus;
    </button>
    <span className="w-5 text-center text-base font-bold text-charcoal">{value}</span>
    <button
      type="button"
      onClick={() => onChange(value + 1)}
      disabled={value >= max}
      aria-label="More"
      className="w-11 h-11 rounded-full border border-lightstone bg-white text-lg font-bold text-charcoal grid place-items-center hover:border-terracotta disabled:opacity-40 disabled:hover:border-lightstone transition"
    >
      +
    </button>
  </div>
)

const HousePicker = ({ options, selectedSlug, homeSize, setHomeSize, cleaners, setCleaners, onSelect, onContinue, sizes = DEFAULT_HOME_SIZES }) => {
  const current = options.find(o => o.svc.slug === selectedSlug)
  const size = sizes.find(([label]) => label === homeSize)
  const pickSize = ([label, hours]) => {
    setHomeSize(label)
    const match = options.find(o => o.hours >= hours) || options[options.length - 1]
    if (match) onSelect(match.svc)
  }
  return (
    <div className="pt-1">
      <p className="text-sm font-bold text-charcoal mb-2">Size of your home</p>
      <div className="grid grid-cols-5 gap-2">
        {sizes.map(s => (
          <AxisPill key={s[0]} selected={homeSize === s[0]} onClick={() => pickSize(s)}>{s[0]}</AxisPill>
        ))}
      </div>

      <p className="text-sm font-bold text-charcoal mt-5 mb-2">Hours per visit</p>
      <div className="grid grid-cols-4 gap-2">
        {options.map(o => (
          <AxisPill key={o.svc.slug} selected={current?.svc.slug === o.svc.slug} onClick={() => onSelect(o.svc)}>
            {formatHrs(o.hours)}
          </AxisPill>
        ))}
      </div>
      <p className="mt-2 text-xs text-warmgrey">
        {size ? `${size[2]} usually takes ${formatHrs(size[1])}.` : 'Pick your home size and we\u2019ll suggest the hours.'}
      </p>

      <div className="mt-5 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-bold text-charcoal">Cleaners</p>
          <p className="text-xs text-warmgrey mt-0.5">More cleaners, same job done faster</p>
        </div>
        <AxisStepper value={cleaners} min={1} max={MAX_CLEANERS} onChange={setCleaners} />
      </div>

      <button
        type="button"
        onClick={onContinue}
        className="mt-5 w-full rounded-full bg-warmlinen hover:bg-lightstone text-charcoal font-semibold py-2.5 text-sm transition"
      >
        Continue
      </button>
    </div>
  )
}

// Office cleaning's picker mirrors HousePicker's shape (size, hours,
// cleaners) but the size feeds the recurring plan table further down instead
// of suggesting hours — office contracts are priced by premises size, not by
// how long a single visit takes.
const OfficePicker = ({ officeSize, setOfficeSize, hours, setHours, cleaners, setCleaners, onContinue, sizes, hourOptions }) => (
  <div className="pt-1">
    <p className="text-sm font-bold text-charcoal mb-2">Size of your office</p>
    <div className="grid grid-cols-2 gap-2">
      {sizes.map(s => (
        <AxisPill key={s.id} selected={officeSize === s.id} onClick={() => setOfficeSize(s.id)}>{s.label}</AxisPill>
      ))}
    </div>

    <p className="text-sm font-bold text-charcoal mt-5 mb-2">Hours per visit</p>
    <div className="grid grid-cols-5 gap-2">
      {hourOptions.map(h => (
        <AxisPill key={h} selected={hours === h} onClick={() => setHours(h)}>{formatHrs(h)}</AxisPill>
      ))}
    </div>
    <p className="mt-2 text-xs text-warmgrey">Hours are for one-time visits — recurring contracts are priced by office size.</p>

    <div className="mt-5 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-bold text-charcoal">Cleaners</p>
        <p className="text-xs text-warmgrey mt-0.5">More cleaners, same job done faster</p>
      </div>
      <AxisStepper value={cleaners} min={1} max={MAX_CLEANERS} onChange={setCleaners} />
    </div>

    <button
      type="button"
      onClick={onContinue}
      className="mt-5 w-full rounded-full bg-warmlinen hover:bg-lightstone text-charcoal font-semibold py-2.5 text-sm transition"
    >
      Continue
    </button>
  </div>
)

/* ---------- Wellness sessions ---------- */
// Wellness visits are per session; recurring discounts are gentler than
// cleaning's — monthly (every 4 weeks) 5%, fortnightly 10%, weekly 15%.
const SESSION_PLANS = [
  { id: 'once', title: 'One-time', subtitle: 'A single session', pct: 0 },
  { id: 'monthly', title: 'Monthly', subtitle: 'Same day every 4 weeks', pct: 0.05 },
  { id: 'biweekly', title: 'Every 2 weeks', subtitle: 'Same day every 2 weeks', pct: 0.10 },
  { id: 'weekly', title: 'Weekly', subtitle: 'Same day every week', pct: 0.15 }
]
const SESSION_PLAN_IDS = new Set(SESSION_PLANS.map(p => p.id))

/** Repeat-session marker for the calendar — mirrors the API's recurrence.ts. */
const sessionRepeat = (planId, first, iso) => {
  if (!first || iso <= first) return false
  if (planId === 'weekly') return weekdayOf(iso) === weekdayOf(first)
  if (planId === 'biweekly') {
    return weekdayOf(iso) === weekdayOf(first) && (mondayWeekOf(iso) - mondayWeekOf(first)) % 2 === 0
  }
  if (planId === 'monthly') {
    return (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) % (28 * 86400000) === 0
  }
  return false
}

// Wellness sessions pick a cadence up front — recurring or not — then a first
// session date and time, all inside the "When?" card.
const SessionPlanPanel = ({ sessionPrice, planId, onChoose, date, onPickDate, time, setTime, minDate, onContinue, error, serviceName, city, duration }) => {
  const plan = SESSION_PLANS.find(p => p.id === planId) || SESSION_PLANS[0]
  const { slots, loading, error: slotsError } = useSlots(true, date, serviceName, city, duration)

  return (
    <div className="mt-1">
      <h4 className="font-heading text-base sm:text-lg font-bold text-charcoal">How often?</h4>
      <div className="mt-3 space-y-3">
        {SESSION_PLANS.map(p => (
          <PlanCard
            key={p.id}
            selected={p.id === plan.id}
            onClick={() => onChoose(p.id)}
            title={p.title}
            subtitle={p.subtitle}
            price={Math.round(sessionPrice * (1 - p.pct))}
            save={p.pct ? `Save ${Math.round(p.pct * 100)}%` : null}
          />
        ))}
      </div>

      <h4 className="mt-6 mb-3 font-heading text-base sm:text-lg font-bold text-charcoal">
        {plan.id === 'once' ? 'Session date' : 'First session'}
      </h4>
      <MonthCalendar
        value={date}
        minDate={minDate}
        canPick={(iso) => iso >= minDate}
        isRepeat={plan.id === 'once' ? undefined : (iso) => sessionRepeat(plan.id, date, iso)}
        onPick={onPickDate}
      />
      <SlotGrid loading={loading} error={slotsError} date={date} slots={slots} selected={time} onSelect={setTime} />
      {error && (!date || !time) && <p className="text-xs text-red-600 mt-2">{error}</p>}

      <button
        type="button"
        onClick={onContinue}
        disabled={!date || !time}
        className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-50 text-white font-semibold py-2.5 text-sm transition"
      >
        Continue
      </button>
    </div>
  )
}

const SlotGrid = ({ loading, error, date, slots, selected, onSelect }) => {
  if (loading) return <p className="mt-4 text-sm text-warmgrey">Loading slots…</p>
  if (error) return <p className="mt-4 text-xs text-red-600">{error}</p>
  if (!date) return null
  if (slots.length === 0) return <p className="mt-4 text-sm text-warmgrey">No available slots for this date. Try another.</p>
  return (
    <div className="mt-3 grid grid-cols-3 sm:grid-cols-4 gap-2">
      {slots.map((slot) => (
        <button
          key={slot}
          type="button"
          onClick={() => onSelect(slot)}
          className={`rounded-full px-2 py-2 text-xs sm:text-sm font-semibold border transition ${
            selected === slot
              ? 'bg-accent-100 border-terracotta text-terracotta'
              : 'bg-white border-lightstone text-charcoal hover:border-terracotta'
          }`}
        >
          {formatSlot(slot)}
        </button>
      ))}
    </div>
  )
}

const formatSlot = (slot) => {
  const [h, min] = String(slot).split(':').map(Number)
  if (!Number.isFinite(h)) return slot
  return `${((h + 11) % 12) + 1}:${String(min || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

const PlanCard = ({ selected, onClick, title, subtitle, price, save }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={selected}
    className={`w-full flex items-start justify-between gap-3 rounded-3xl border px-4 py-3.5 sm:px-5 sm:py-4 text-left transition ${
      selected ? 'bg-accent-100 border-terracotta' : 'bg-white border-lightstone hover:border-terracotta/50'
    }`}
  >
    <span className="min-w-0">
      <span className="block text-sm sm:text-base font-bold text-charcoal">{title}</span>
      <span className="block text-xs sm:text-sm text-warmgrey mt-0.5">{subtitle}</span>
    </span>
    <span className="shrink-0 text-right">
      <span className="block text-sm sm:text-base font-bold text-charcoal">
        {formatPrice(price)}<span className="text-xs font-medium text-warmgrey"> /visit</span>
      </span>
      {save && (
        <span className="mt-1 inline-block rounded-full bg-sage/15 px-2.5 py-0.5 text-[11px] font-bold text-sage">{save}</span>
      )}
    </span>
  </button>
)

// Recurring house cleaning, inline in "When?": cadence, weekdays, first visit
// and its time. The date and time write straight to the booking.
const HouseRecurringPanel = ({ oneTimePrice, recurrence, setRecurrence, date, setDate, time, setTime, minDate, onContinue, error, serviceName, city, duration }) => {
  const plan = housePlanOf(recurrence) || HOUSE_PLANS[0]
  const days = planDays(recurrence, date)
  const { slots, loading, error: slotsError } = useSlots(true, date, serviceName, city, duration)

  // Plans that name their days ("Mon to Fri", "every day") select them all;
  // open plans (weekly / every 2 weeks) keep whichever chosen days still fit.
  const choosePlan = (next) => {
    if (next.id === plan.id) return
    const kept = next.defaultDays
      ? [...next.defaultDays]
      : (recurrence.days || [])
          .filter(d => (next.allowedDays || WEEK_DAYS.map(([, x]) => x)).includes(d))
          .slice(0, next.maxDays)
    if (date && kept.length && !kept.includes(weekdayOf(date))) { setDate(''); setTime('') }
    setRecurrence(planRecurrence(next, kept))
  }

  // Rebuilding through planRecurrence keeps `value` honest: a dedicated plan
  // trimmed below its full set must send 'weekly', since the API ignores
  // `days` on the 'daily' preset.
  const toggleDay = (d) => {
    const current = recurrence.days || []
    if (current.includes(d)) {
      if (date && weekdayOf(date) === d) { setDate(''); setTime('') }
      setRecurrence(planRecurrence(plan, current.filter(x => x !== d)))
    } else if (current.length < plan.maxDays) {
      setRecurrence(planRecurrence(plan, [...current, d]))
    }
  }

  // With no weekdays chosen yet, any date is fine and its weekday becomes the first.
  const canPick = (iso) => iso >= minDate && (!days.length || days.includes(weekdayOf(iso)))
  const pickDate = (iso) => {
    const wd = weekdayOf(iso)
    const current = recurrence.days || []
    if (!current.includes(wd) && current.length < plan.maxDays) {
      setRecurrence(planRecurrence(plan, [...current, wd]))
    }
    setDate(iso)
    setTime('')
  }

  const dayCount = days.length
  const pct = Math.round(planDiscount(plan, dayCount) * 100)
  const nextPlan = HOUSE_PLANS.find(p => p.id === plan.next)
  const hint = !dayCount
    ? 'Pick at least one day.'
    : plan.id === 'weekly' && dayCount === 1
      ? `Add 1 more day to save ${Math.round(plan.pct * 100)}%.`
      : `You\u2019re saving ${pct}%.`

  return (
    <div className="mt-5">
      <h4 className="font-heading text-base sm:text-lg font-bold text-charcoal">How often?</h4>
      <div className="mt-3 space-y-3">
        {HOUSE_PLANS.map(p => {
          const selectedDays = p.id === plan.id
            ? planDays(recurrence, date)
            : weeklyDays(
                (p.defaultDays || recurrence.days || [])
                  .filter(d => !p.allowedDays || p.allowedDays.includes(d))
                  .slice(0, p.maxDays),
                date
              )
          const count = selectedDays.length || p.defaultDays?.length || 1
          const pct = planDiscount(p, count)
          return (
            <PlanCard
              key={p.id}
              selected={p.id === plan.id}
              onClick={() => choosePlan(p)}
              title={p.title}
              subtitle={p.subtitle}
              price={Math.round(oneTimePrice * (1 - pct))}
              save={`Save ${Math.round(pct * 100)}%`}
            />
          )
        })}
      </div>

      <div className="mt-6 flex items-baseline justify-between">
        <h4 className="font-heading text-base sm:text-lg font-bold text-charcoal">Which days?</h4>
        <span className="text-xs sm:text-sm text-warmgrey">{plan.cap}</span>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1.5 sm:gap-2">
        {WEEK_DAYS.map(([label, d]) => {
          const on = days.includes(d)
          const notAllowed = plan.allowedDays && !plan.allowedDays.includes(d)
          const full = !on && (recurrence.days || []).length >= plan.maxDays
          return (
            <button
              key={label}
              type="button"
              onClick={() => toggleDay(d)}
              disabled={!!notAllowed || full}
              aria-pressed={on}
              className={`rounded-2xl border py-2.5 text-xs sm:text-sm font-semibold transition ${
                on
                  ? 'bg-accent-100 border-terracotta text-terracotta'
                  : 'bg-white border-lightstone text-charcoal hover:border-terracotta/50'
              } ${(notAllowed || full) ? 'opacity-40 hover:border-lightstone' : ''}`}
            >
              {label.slice(0, 2)}
            </button>
          )
        })}
      </div>
      <p className="mt-2 text-xs sm:text-sm font-semibold text-sage">
        {dayCount >= plan.maxDays && nextPlan
          ? <>Need {plan.maxDays === 4 ? '5 days' : 'more days'}? {nextPlan.title} saves {Math.round(nextPlan.pct * 100)}%.{' '}
              <button type="button" onClick={() => choosePlan(nextPlan)} className="underline hover:text-charcoal transition">Switch</button></>
          : hint}
      </p>
      {plan.allowedDays && dayCount > 0 && (
        <p className="mt-3 rounded-2xl bg-sage/10 px-4 py-3 text-xs sm:text-sm text-charcoal leading-relaxed">
          The same cleaner comes {plan.id === 'weekdays' ? 'Monday to Friday' : 'every day'}. If they&rsquo;re on leave, we send a verified stand-in and tell you first.
        </p>
      )}

      <h4 className="mt-6 mb-3 font-heading text-base sm:text-lg font-bold text-charcoal">First visit</h4>
      <MonthCalendar
        value={date}
        minDate={minDate}
        canPick={canPick}
        isRepeat={(iso) => isRepeatVisit(plan, days, date, iso)}
        onPick={pickDate}
      />
      <SlotGrid loading={loading} error={slotsError} date={date} slots={slots} selected={time} onSelect={setTime} />
      {error && (!date || !time) && <p className="text-xs text-red-600 mt-2">{error}</p>}

      <button
        type="button"
        onClick={onContinue}
        disabled={!date || !time}
        className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-50 text-white font-semibold py-2.5 text-sm transition"
      >
        Continue
      </button>
    </div>
  )
}

// Recurring office cleaning, inline in "When?": same shape as
// HouseRecurringPanel (plan cards, weekday chips, first-visit calendar), but
// the plan price comes straight from the office-size table instead of a %
// off the one-time rate, and a plan/size with no fixed rate is a "Contact us"
// quote link rather than a selectable card.
const OfficeRecurringPanel = ({ officeSize, sizes, dedicated, cleaners, recurrence, setRecurrence, date, setDate, time, setTime, minDate, onContinue, error, serviceName, city, duration }) => {
  const plan = officePlanOf(recurrence) || OFFICE_PLANS[0]
  const size = officeSizeOf(sizes, officeSize)
  const days = planDays(recurrence, date)
  const price = officePlanPrice(size, plan)
  const { slots, loading, error: slotsError } = useSlots(true, date, serviceName, city, duration)

  const choosePlan = (next) => {
    if (next.id === plan.id) return
    const kept = next.defaultDays
      ? [...next.defaultDays]
      : (recurrence.days || [])
          .filter(d => (next.allowedDays || []).includes(d))
          .slice(0, next.maxDays)
    if (date && kept.length && !kept.includes(weekdayOf(date))) { setDate(''); setTime('') }
    setRecurrence(officePlanRecurrence(next, kept))
  }

  const toggleDay = (d) => {
    const current = recurrence.days || []
    if (current.includes(d)) {
      if (date && weekdayOf(date) === d) { setDate(''); setTime('') }
      setRecurrence(officePlanRecurrence(plan, current.filter(x => x !== d)))
    } else if (current.length < plan.maxDays) {
      setRecurrence(officePlanRecurrence(plan, [...current, d]))
    }
  }

  const canPick = (iso) => iso >= minDate && (!days.length || days.includes(weekdayOf(iso)))
  const pickDate = (iso) => {
    const wd = weekdayOf(iso)
    const current = recurrence.days || []
    if (!current.includes(wd) && current.length < plan.maxDays) {
      setRecurrence(officePlanRecurrence(plan, [...current, wd]))
    }
    setDate(iso)
    setTime('')
  }

  const dayCount = days.length
  const hint = !dayCount
    ? 'Pick at least one day.'
    : plan.id === 'threeWeek' && dayCount < 3
      ? `Add ${3 - dayCount} more day${3 - dayCount > 1 ? 's' : ''} to complete your 3x/week plan.`
      : `${dayCount} visit${dayCount === 1 ? '' : 's'} a week.`

  return (
    <div className="mt-5">
      <h4 className="font-heading text-base sm:text-lg font-bold text-charcoal">How often?</h4>
      <div className="mt-3 space-y-3">
        {OFFICE_PLANS.map(p => {
          const pPrice = officePlanPrice(size, p)
          const cardDays = p.id === plan.id
            ? days
            : weeklyDays(
                (p.defaultDays || recurrence.days || [])
                  .filter(d => !p.allowedDays || p.allowedDays.includes(d))
                  .slice(0, p.maxDays),
                date
              )
          const dayCount = cardDays.length || p.defaultDays?.length || p.maxDays
          const visitPrice = pPrice === null
            ? null
            : Math.round((pPrice * cleaners) / (dayCount * 52 / 12))
          return pPrice === null ? (
            <a
              key={p.id}
              href={officeQuoteMailto(p.title, size)}
              className="w-full flex items-start justify-between gap-3 rounded-3xl border border-lightstone bg-white px-4 py-3.5 sm:px-5 sm:py-4 text-left hover:border-terracotta/50 transition"
            >
              <span className="min-w-0">
                <span className="block text-sm sm:text-base font-bold text-charcoal">{p.title}</span>
                <span className="block text-xs sm:text-sm text-warmgrey mt-0.5">{p.subtitle} · {size.label}</span>
              </span>
              <span className="shrink-0 text-sm font-bold text-terracotta">Contact us</span>
            </a>
          ) : (
            <PlanCard
              key={p.id}
              selected={p.id === plan.id}
              onClick={() => choosePlan(p)}
              title={p.title}
              subtitle={`Monthly contract · ${size.label}`}
              price={visitPrice}
            />
          )
        })}
        {dedicated.map(p => (
          <a
            key={p.id}
            href={officeQuoteMailto(p.title, null)}
            className="w-full flex items-start justify-between gap-3 rounded-3xl border border-lightstone bg-white px-4 py-3.5 sm:px-5 sm:py-4 text-left hover:border-terracotta/50 transition"
          >
            <span className="min-w-0">
              <span className="block text-sm sm:text-base font-bold text-charcoal">{p.title}</span>
              <span className="block text-xs sm:text-sm text-warmgrey mt-0.5">{p.subtitle}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-xs text-warmgrey">{p.range}</span>
              <span className="block text-sm font-bold text-terracotta">Contact us</span>
            </span>
          </a>
        ))}
      </div>

      {price !== null && (
        <>
          <div className="mt-6 flex items-baseline justify-between">
            <h4 className="font-heading text-base sm:text-lg font-bold text-charcoal">Which days?</h4>
            <span className="text-xs sm:text-sm text-warmgrey">{plan.cap}</span>
          </div>
          <div className="mt-3 grid grid-cols-7 gap-1.5 sm:gap-2">
            {WEEK_DAYS.map(([label, d]) => {
              const on = days.includes(d)
              const notAllowed = plan.allowedDays && !plan.allowedDays.includes(d)
              const full = !on && (recurrence.days || []).length >= plan.maxDays
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => toggleDay(d)}
                  disabled={!!notAllowed || full}
                  aria-pressed={on}
                  className={`rounded-2xl border py-2.5 text-xs sm:text-sm font-semibold transition ${
                    on
                      ? 'bg-accent-100 border-terracotta text-terracotta'
                      : 'bg-white border-lightstone text-charcoal hover:border-terracotta/50'
                  } ${(notAllowed || full) ? 'opacity-40 hover:border-lightstone' : ''}`}
                >
                  {label.slice(0, 2)}
                </button>
              )
            })}
          </div>
          <p className="mt-2 text-xs sm:text-sm font-semibold text-sage">{hint}</p>
          {plan.id === 'daily' && (
            <p className="mt-3 rounded-2xl bg-sage/10 px-4 py-3 text-xs sm:text-sm text-charcoal leading-relaxed">
              The same cleaner comes Monday to Friday. If they&rsquo;re on leave, we send a verified stand-in and tell you first.
            </p>
          )}

          <h4 className="mt-6 mb-3 font-heading text-base sm:text-lg font-bold text-charcoal">First visit</h4>
          <MonthCalendar
            value={date}
            minDate={minDate}
            canPick={canPick}
            isRepeat={(iso) => isRepeatVisit(plan, days, date, iso)}
            onPick={pickDate}
          />
          <SlotGrid loading={loading} error={slotsError} date={date} slots={slots} selected={time} onSelect={setTime} />
          {error && (!date || !time) && <p className="text-xs text-red-600 mt-2">{error}</p>}

          <button
            type="button"
            onClick={onContinue}
            disabled={!dayCount || !date || !time}
            className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-50 text-white font-semibold py-2.5 text-sm transition"
          >
            Continue
          </button>
        </>
      )}
    </div>
  )
}

/* ---------- How soon? ---------- */
// A one-off scheduled visit, inline in "When?": the same calendar + slot grid
// the recurring panels use, so picking a time never leaves the page.
const ScheduledPanel = ({ date, setDate, time, setTime, minDate, onContinue, error, serviceName, city, duration }) => {
  const { slots, loading, error: slotsError } = useSlots(true, date, serviceName, city, duration)
  return (
    <div className="mt-5">
      <h4 className="mb-3 font-heading text-base sm:text-lg font-bold text-charcoal">Visit</h4>
      <MonthCalendar
        value={date}
        minDate={minDate}
        canPick={(iso) => iso >= minDate}
        onPick={(iso) => { setDate(iso); setTime('') }}
      />
      <SlotGrid loading={loading} error={slotsError} date={date} slots={slots} selected={time} onSelect={setTime} />
      {error && (!date || !time) && <p className="text-xs text-red-600 mt-2">{error}</p>}

      <button
        type="button"
        onClick={onContinue}
        disabled={!date || !time}
        className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-50 text-white font-semibold py-2.5 text-sm transition"
      >
        Continue
      </button>
    </div>
  )
}

// Visit spacing in days for the generic cadences — mirrors the API's
// recurrence.ts UNIT_DAYS; only used for the calendar's repeat-visit highlight.
const GENERIC_UNIT_DAYS = { day: 1, week: 7, month: 30 }

// Recurring visits for services without a dedicated plan picker: cadence
// chips, repeat weekdays on the weekly cadence, then the shared
// calendar + slot grid.
const GenericRecurringPanel = ({ recurrence, setRecurrence, customTimes, setCustomTimes, customUnit, setCustomUnit, date, setDate, time, setTime, minDate, onContinue, error, serviceName, city, duration }) => {
  const { slots, loading, error: slotsError } = useSlots(true, date, serviceName, city, duration)
  const isWeekly = recurrence.type === 'preset' && recurrence.value === 'weekly'
  const days = weeklyDays(recurrence.days, date)
  const startDay = weekdayOf(date)

  // The first visit's weekday is always a visit day, so its chip stays on.
  const toggleDay = (d) => {
    if (d === startDay) return
    const current = recurrence.days || []
    setRecurrence({ ...recurrence, days: current.includes(d) ? current.filter(x => x !== d) : [...current, d] })
  }
  const pickDate = (iso) => {
    setDate(iso)
    setTime('')
    if (isWeekly) setRecurrence({ ...recurrence, days: weeklyDays(recurrence.days, iso) })
  }
  const isRepeat = (iso) => {
    if (!date || iso <= date) return false
    if (isWeekly && days.length) return days.includes(weekdayOf(iso))
    const delta = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000)
    if (recurrence.type === 'custom') {
      const unitDays = GENERIC_UNIT_DAYS[recurrence.unit] || 7
      return Array.from({ length: 90 }, (_, i) => Math.round(unitDays * (i + 1) / (recurrence.times || 1)))
        .some(offset => offset === delta)
    }
    const step = recurrence.value === 'daily' ? 1 : recurrence.value === 'monthly' ? 30 : 7
    return delta % step === 0
  }

  return (
    <div className="mt-5">
      <h4 className="font-heading text-base sm:text-lg font-bold text-charcoal">How often?</h4>
      <div className="mt-3 flex flex-wrap gap-2">
        {['Daily', 'Weekly', 'Monthly'].map((c) => {
          const key = c.toLowerCase()
          return (
            <button
              key={c}
              type="button"
              onClick={() => setRecurrence(
                key === 'weekly' && recurrence.value === 'weekly'
                  ? recurrence
                  : { type: 'preset', value: key, ...(key === 'weekly' ? { days: [] } : {}) }
              )}
              className={`rounded-full px-4 py-2 text-sm font-medium border transition ${
                recurrence.type === 'preset' && recurrence.value === key
                  ? 'bg-accent-100 border-terracotta text-terracotta'
                  : 'bg-white border-lightstone text-charcoal'
              }`}
            >
              {c}
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => setRecurrence({ type: 'custom', times: customTimes, unit: customUnit })}
          className={`rounded-full px-4 py-2 text-sm font-medium border transition ${
            recurrence.type === 'custom'
              ? 'bg-accent-100 border-terracotta text-terracotta'
              : 'bg-white border-lightstone text-charcoal'
          }`}
        >
          Custom
        </button>
      </div>

      {recurrence.type === 'custom' && (
        <div className="mt-4 flex items-center gap-2">
          <input
            type="number"
            min={1}
            max={GENERIC_UNIT_DAYS[customUnit] || 31}
            value={customTimes}
            onChange={(e) => {
              const n = Math.max(1, Math.min(GENERIC_UNIT_DAYS[customUnit] || 31, Number(e.target.value) || 1))
              setCustomTimes(n)
              setRecurrence({ type: 'custom', times: n, unit: customUnit })
            }}
            className="w-16 rounded-lg border border-lightstone px-2 py-1.5 text-sm text-center"
          />
          <span className="text-xs text-warmgrey">time(s) per</span>
          <select
            value={customUnit}
            onChange={(e) => {
              const u = e.target.value
              const times = Math.min(customTimes, GENERIC_UNIT_DAYS[u] || 31)
              setCustomUnit(u)
              setCustomTimes(times)
              setRecurrence({ type: 'custom', times, unit: u })
            }}
            className="rounded-lg border border-lightstone px-2 py-1.5 text-sm bg-white"
          >
            <option value="day">day</option>
            <option value="week">week</option>
            <option value="month">month</option>
          </select>
        </div>
      )}

      {isWeekly && (
        <>
          <h4 className="mt-6 font-heading text-base sm:text-lg font-bold text-charcoal">Which days?</h4>
          <div className="mt-3 grid grid-cols-7 gap-1.5 sm:gap-2">
            {WEEK_DAYS.map(([label, d]) => {
              const on = days.includes(d)
              const locked = d === startDay
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => toggleDay(d)}
                  disabled={locked}
                  aria-pressed={on}
                  title={locked ? 'Your start date falls on this day' : undefined}
                  className={`rounded-2xl border py-2.5 text-xs sm:text-sm font-semibold transition ${
                    on
                      ? 'bg-accent-100 border-terracotta text-terracotta'
                      : 'bg-white border-lightstone text-charcoal hover:border-terracotta/50'
                  } ${locked ? 'cursor-default' : ''}`}
                >
                  {label.slice(0, 2)}
                </button>
              )
            })}
          </div>
        </>
      )}

      <h4 className="mt-6 mb-3 font-heading text-base sm:text-lg font-bold text-charcoal">First visit</h4>
      <MonthCalendar
        value={date}
        minDate={minDate}
        canPick={(iso) => iso >= minDate}
        isRepeat={isRepeat}
        onPick={pickDate}
      />
      <SlotGrid loading={loading} error={slotsError} date={date} slots={slots} selected={time} onSelect={setTime} />
      {error && (!date || !time) && <p className="text-xs text-red-600 mt-2">{error}</p>}

      <button
        type="button"
        onClick={onContinue}
        disabled={!date || !time}
        className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-50 text-white font-semibold py-2.5 text-sm transition"
      >
        Continue
      </button>
    </div>
  )
}

const HowSoonPanel = ({ open, setOpen, summary, goToAddons, schedule, setSchedule, date, setDate, time, setTime, recurrence, setRecurrence, customTimes, setCustomTimes, customUnit, setCustomUnit, arrivalTime, errors, serviceName, city, duration, houseMode, officeMode, officeSize, officePricing, oneTimePrice, wellnessMode }) => {
  const minDate = useMemo(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(new Date()), [])

  // House and office cleaning pick their cadence through plan cards; seed the
  // default plan if another mode left a mismatched recurrence behind.
  const selectRecurring = () => {
    if (houseMode) {
      setSchedule('recurring')
      if (!housePlanOf(recurrence)) setRecurrence(planRecurrence(HOUSE_PLANS[0], recurrence.days || []))
      return
    }
    if (officeMode) {
      setSchedule('recurring')
      if (!officePlanOf(recurrence)) setRecurrence(officePlanRecurrence(OFFICE_PLANS[0], recurrence.days || []))
      return
    }
    setSchedule('recurring')
  }

  // Wellness sessions: only highlight a plan card once the customer picks one.
  const sessionPlanId = !wellnessMode || !schedule ? null
    : schedule === 'recurring'
      ? (recurrence.value === 'fourweekly' ? 'monthly' : recurrence.value === 'biweekly' ? 'biweekly' : 'weekly')
      : 'once'
  const chooseSessionPlan = (id) => {
    if (id === 'once') { setSchedule('scheduled'); return }
    setSchedule('recurring')
    const p = SESSION_PLANS.find(x => x.id === id)
    const wd = weekdayOf(date)
    if (id === 'monthly') setRecurrence({ type: 'preset', value: 'fourweekly', pct: p.pct })
    else setRecurrence({ type: 'preset', value: id, pct: p.pct, days: wd !== null ? [wd] : [] })
  }
  // The session's weekday is the visit day for weekly / fortnightly plans.
  const wellnessPickDate = (iso) => {
    setDate(iso)
    setTime('')
    if (!schedule || schedule === 'instant') setSchedule('scheduled')
    if (schedule === 'recurring' && (recurrence.value === 'weekly' || recurrence.value === 'biweekly')) {
      setRecurrence({ ...recurrence, days: [weekdayOf(iso)] })
    }
  }

  const datetimeError = !!errors?.datetime && (!date || !time)

  return (
    <SectionCard
      title="When?"
      summary={summary}
      open={open}
      setOpen={setOpen}
    >
      {wellnessMode && (
        <SessionPlanPanel
          sessionPrice={oneTimePrice}
          planId={sessionPlanId}
          onChoose={chooseSessionPlan}
          date={date}
          onPickDate={wellnessPickDate}
          time={time}
          setTime={setTime}
          minDate={minDate}
          onContinue={goToAddons}
          error={errors?.datetime}
          serviceName={serviceName}
          city={city}
          duration={duration}
        />
      )}
      {!wellnessMode && (
      <>
      <div className="grid grid-cols-3 gap-3">
        <Pill
          selected={schedule === 'instant'}
          onClick={() => { setSchedule('instant'); setDate(''); setTime(''); goToAddons() }}
          title="ASAP"
          subtitle={`arrives by ${arrivalTime}`}
        />
        <Pill
          selected={schedule === 'scheduled'}
          onClick={() => setSchedule('scheduled')}
          title="Scheduled"
          subtitle="pick a time"
          error={datetimeError && schedule === 'scheduled'}
        />
        <Pill
          selected={schedule === 'recurring'}
          onClick={selectRecurring}
          title="Recurring"
          subtitle={officeMode ? 'monthly contract' : houseMode ? 'tiered savings' : 'save 15%'}
          error={datetimeError && schedule === 'recurring'}
        />
      </div>
      {!schedule && errors?.schedule && (
        <p className="mt-3 text-xs font-medium text-red-600">{errors.schedule}</p>
      )}

      {schedule === 'scheduled' && (
        <ScheduledPanel
          date={date}
          setDate={setDate}
          time={time}
          setTime={setTime}
          minDate={minDate}
          onContinue={goToAddons}
          error={errors?.datetime}
          serviceName={serviceName}
          city={city}
          duration={duration}
        />
      )}

      {houseMode && schedule === 'recurring' && (
        <HouseRecurringPanel
          oneTimePrice={oneTimePrice}
          recurrence={recurrence}
          setRecurrence={setRecurrence}
          date={date}
          setDate={setDate}
          time={time}
          setTime={setTime}
          minDate={minDate}
          onContinue={goToAddons}
          error={errors?.datetime}
          serviceName={serviceName}
          city={city}
          duration={duration}
        />
      )}

      {officeMode && schedule === 'recurring' && (
        <OfficeRecurringPanel
          officeSize={officeSize}
          sizes={officePricing.sizes}
          dedicated={officePricing.dedicated}
          cleaners={cleaners}
          recurrence={recurrence}
          setRecurrence={setRecurrence}
          date={date}
          setDate={setDate}
          time={time}
          setTime={setTime}
          minDate={minDate}
          onContinue={goToAddons}
          error={errors?.datetime}
          serviceName={serviceName}
          city={city}
          duration={duration}
        />
      )}

      {!houseMode && !officeMode && schedule === 'recurring' && (
        <GenericRecurringPanel
          recurrence={recurrence}
          setRecurrence={setRecurrence}
          customTimes={customTimes}
          setCustomTimes={setCustomTimes}
          customUnit={customUnit}
          setCustomUnit={setCustomUnit}
          date={date}
          setDate={setDate}
          time={time}
          setTime={setTime}
          minDate={minDate}
          onContinue={goToAddons}
          error={errors?.datetime}
          serviceName={serviceName}
          city={city}
          duration={duration}
        />
      )}
      </>
      )}
    </SectionCard>
  )
}

/* ---------- Address & payment ---------- */
const AddressPaymentPanel = ({
  availableCities,
  name, setName, phone, setPhone,
  address, setAddress, city,
  area, setArea, pincode, setPincode,
  notes, setNotes,
  pay, setPay,
  autofilled,
  onClearAddress,
  selectedOffer,
  discount,
  promoCodeInput,
  setPromoCodeInput,
  applyPromoCode,
  removePromoCode,
  appliedReferralCode,
  promoDiscount,
  promoError,
  promoLoading,
  onOpenOfferModal,
  errors,
  isRecurring = false,
  monthlyEstimate = null,
  perVisitPrice = null,
  recurringDiscountPct = 0,
  isAuthenticated = false,
  onSignIn = null,
  isWellness = false,
}) => {
  const fieldInputClass = (field) => errors?.[field] ? `${inputCls} !border-red-500` : inputCls
  const fieldSelectClass = (field) => errors?.[field] ? `${selectCls} !border-red-500` : selectCls
  const cityData = availableCities.find(c => c.name === city)
  const cityAreas = cityData?.areas || []
  return (
    <div className="space-y-5">
      {!isAuthenticated && onSignIn && (
        <div className="rounded-2xl border border-terracotta/30 bg-accent-50/80 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-charcoal">Already have an account?</div>
            <p className="text-xs text-warmgrey mt-0.5">
              Sign in to auto-fill your saved details. Your selections will be kept.
            </p>
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-terracotta hover:bg-charcoal text-white text-xs font-semibold px-4 py-2 transition"
          >
            <User className="w-3.5 h-3.5" />
            Sign in
          </button>
        </div>
      )}

      {isWellness && (
        <div className="rounded-2xl border border-terracotta/30 bg-warmlinen p-4 flex items-start gap-3">
          <Info className="w-4 h-4 text-terracotta shrink-0 mt-0.5" />
          <div className="text-xs text-charcoal leading-relaxed">
            <span className="font-bold">Women-only service:</span> Wellness @ Home treatments are exclusively for female clients and delivered by female therapists.
          </div>
        </div>
      )}
      <div className="rounded-2xl bg-white ring-1 ring-lightstone p-4">
        <h4 className="font-heading font-bold text-charcoal">Contact</h4>
        <div className="mt-3 grid sm:grid-cols-2 gap-4">
          <Field label="Full name" error={errors?.name}>
            <input className={fieldInputClass('name')} value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter your name" required />
          </Field>
          <Field label="Phone" error={errors?.phone}>
            <input
              className={fieldInputClass('phone')}
              type="tel"
              value={phone}
              onChange={(e) => setPhone(formatSingaporePhoneInput(e.target.value))}
              pattern="[+]65[89][0-9]{7}"
              title="Enter a valid Singapore number: +65 followed by 8 digits starting with 8 or 9"
              required
            />
          </Field>
        </div>
      </div>

      <div className="rounded-2xl bg-white ring-1 ring-lightstone p-4">
        <h4 className="font-heading font-bold text-charcoal">Service address</h4>
        {autofilled && (
          <p className="mt-1 text-xs text-warmgrey">
            Filled in from your {autofilled === 'saved' ? 'saved details' : 'last booking'}.{' '}
            <button type="button" onClick={onClearAddress} className="font-semibold text-terracotta hover:underline">
              Use a different address
            </button>
          </p>
        )}
        <div className="mt-3 grid gap-4">
          <Field label="Address" error={errors?.address}>
            <textarea
              className={`${fieldInputClass('address')} min-h-[80px] resize-none`}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Enter your address"
              required
            />
          </Field>
          <Field label="Area" error={errors?.area}>
            <div className="relative">
              <select
                className={fieldSelectClass('area')}
                value={area}
                onChange={(e) => setArea(e.target.value)}
                disabled={!cityAreas.length}
                required
              >
                <option value="">Select area</option>
                {cityAreas.map((a, i) => (
                  <option key={i} value={a}>{a}</option>
                ))}
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-warmgrey pointer-events-none" />
            </div>
          </Field>
          <Field label="City" error={errors?.city}>
            <input
              className={inputCls}
              value={city || 'Singapore'}
              readOnly
              tabIndex={-1}
            />
          </Field>
          <Field label="Country">
            <input
              className={inputCls}
              value="Singapore"
              readOnly
              tabIndex={-1}
            />
          </Field>
          <Field label="Pincode" error={errors?.pincode}>
            <input
              className={fieldInputClass('pincode')}
              value={pincode}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 6)
                setPincode(digits)
              }}
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              placeholder="Enter your pincode"
              required
            />
          </Field>
        </div>
      </div>

      <div className="rounded-2xl bg-white ring-1 ring-lightstone p-4">
        <h4 className="font-heading font-bold text-charcoal">Instructions for your Field Agent</h4>
        <p className="text-xs text-warmgrey mt-1">Optional — gate codes, pets, which rooms to focus on, anything else they should know.</p>
        <div className="mt-3">
          <textarea
            className={`${inputCls} min-h-[90px] resize-none`}
            value={notes}
            onChange={(e) => setNotes(e.target.value.slice(0, NOTES_MAX))}
            placeholder="e.g. Doorbell is broken, please call on arrival. Friendly dog at home."
            maxLength={NOTES_MAX}
          />
          <p className="mt-1 text-right text-xs text-warmgrey">{notes.length}/{NOTES_MAX}</p>
        </div>
      </div>

      <div className="rounded-2xl bg-white ring-1 ring-lightstone p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="font-heading font-bold text-charcoal">Promo / discount</h4>
            <p className="text-[11px] text-warmgrey mt-0.5">
              {isRecurring
                ? `Repeat plan discount${recurringDiscountPct > 0 ? ` (${Math.round(recurringDiscountPct * 100)}% off every visit)` : ''} is applied automatically. Offers & referral codes are one-time use.`
                : 'Offers and referral codes are one-time use.'}
            </p>
          </div>
          {discount > 0 && (
            <span className="text-xs font-semibold text-terracotta shrink-0">- {formatPrice(discount)}</span>
          )}
        </div>
        <div className="mt-3 space-y-2">
          {selectedOffer ? (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-accent-50 p-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-charcoal">{selectedOffer.title}</div>
                <div className="text-xs text-warmgrey">{selectedOffer.subtitle}</div>
              </div>
              <button
                type="button"
                onClick={onOpenOfferModal}
                className="shrink-0 text-xs font-semibold text-terracotta hover:text-charcoal transition"
              >
                Change
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenOfferModal}
              className="w-full flex items-center justify-between gap-3 rounded-xl border border-terracotta/40 bg-accent-50/70 hover:bg-accent-100 hover:border-terracotta px-4 py-3 text-left transition"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Tag className="w-4 h-4 shrink-0 text-terracotta" />
                <span className="text-sm font-semibold text-charcoal">Apply a discount</span>
              </span>
              <span className="shrink-0 inline-flex items-center gap-1 text-xs font-semibold text-terracotta">
                View offers
                <ChevronRight className="w-4 h-4" />
              </span>
            </button>
          )}

          {appliedReferralCode ? (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-accent-50 p-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-charcoal">Referral code {appliedReferralCode}</div>
                <div className="text-xs text-warmgrey">You save {formatPrice(promoDiscount)}</div>
              </div>
              <button
                type="button"
                onClick={removePromoCode}
                className="shrink-0 text-xs font-semibold text-terracotta hover:text-charcoal transition"
              >
                Remove
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={promoCodeInput}
                onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => { if (e.key === 'Enter') applyPromoCode() }}
                placeholder="Enter referral code"
                className="min-w-0 flex-1 h-11 rounded-xl border border-lightstone bg-white px-3 text-sm text-charcoal placeholder-warmgrey/60 focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 transition"
              />
              <button
                type="button"
                onClick={applyPromoCode}
                disabled={promoLoading || !promoCodeInput.trim()}
                className="shrink-0 h-11 rounded-xl bg-terracotta hover:bg-charcoal disabled:opacity-60 text-white text-sm font-semibold px-4 transition"
              >
                {promoLoading ? '...' : 'Apply'}
              </button>
            </div>
          )}
          {promoError && <p className="text-xs text-red-600">{promoError}</p>}
        </div>
      </div>

      <div className="rounded-2xl bg-white ring-1 ring-lightstone p-4">
        <h4 className="font-heading font-bold text-charcoal">Payment</h4>
        {isRecurring && (
          <div className="mt-3 rounded-xl border border-terracotta/30 bg-accent-50/70 p-3 text-xs text-charcoal space-y-1">
            <div className="font-semibold text-charcoal">Billed monthly in advance</div>
            <p className="text-warmgrey leading-relaxed">
              {monthlyEstimate != null
                ? <>Estimated <strong className="text-charcoal">{formatPrice(monthlyEstimate)}/month</strong> ({perVisitPrice != null ? `${formatPrice(perVisitPrice)}/visit` : 'per plan'}), collected monthly in advance by card.</>
                : <>Your recurring plan is collected <strong className="text-charcoal">monthly in advance</strong> by card.</>
              } You can pause, reschedule, or cancel anytime before the next billing cycle.
            </p>
          </div>
        )}
        <div className="mt-3 grid gap-2">
          <label className={`flex items-center gap-3 p-3 rounded-xl border transition cursor-pointer ${pay === 'card' ? 'bg-accent-100 border-terracotta' : 'bg-white border-lightstone'}`}>
            <input type="radio" name="payment" value="card" checked={pay === 'card'} onChange={() => setPay('card')} className="accent-terracotta" />
            <CreditCard className="w-4 h-4 text-charcoal" />
            <span className="text-sm font-medium text-charcoal">
              {isRecurring ? 'Card (monthly in advance)' : 'Card'}
            </span>
          </label>
          {!isRecurring ? (
            <label className={`flex items-center gap-3 p-3 rounded-xl border transition cursor-pointer ${pay === 'cod' ? 'bg-accent-100 border-terracotta' : 'bg-white border-lightstone'}`}>
              <input type="radio" name="payment" value="cod" checked={pay === 'cod'} onChange={() => setPay('cod')} className="accent-terracotta" />
              <Banknote className="w-4 h-4 text-charcoal" />
              <span className="text-sm font-medium text-charcoal">Cash after service</span>
            </label>
          ) : (
            <p className="text-[11px] text-warmgrey px-1">
              Cash after service is available for one-time bookings only.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export default function ServiceDetail() {
  const { slug } = useParams()
  const { services, loading, reload } = useServices()
  const { bookings, addBooking, loaded: bookingsLoaded } = useBookings()
  const { token, user, sessionReady } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [availableCities, setAvailableCities] = useState([])

  const [openSections, setOpenSections] = useState({ variant: false, how: true, addons: false, payment: false })
  const goToHow = () => setOpenSections({ variant: false, how: true, addons: false, payment: false })
  const goToAddons = () => {
    if (addonsLoading || addons.length > 0) {
      setOpenSections({ variant: false, how: false, addons: true, payment: false })
    } else {
      setOpenSections({ variant: false, how: false, addons: false, payment: true })
    }
  }
  const goToPayment = () => setOpenSections({ variant: false, how: false, addons: false, payment: true })
  const [errors, setErrors] = useState({})
  const [selectedOffer, setSelectedOffer] = useState(() => getStoredOffer())
  const hasBooked = user && bookingsLoaded && bookings.length > 0
  useEffect(() => {
    if (selectedOffer?.id === 'refer') {
      setSelectedOffer(null)
      clearStoredOffer()
    }
  }, [selectedOffer])
  // The first-booking discount is one-time only; clear it if the customer is
  // no longer a first-timer and remove it from the stored selection.
  useEffect(() => {
    if (selectedOffer?.id === 'first' && hasBooked) {
      setSelectedOffer(null)
      clearStoredOffer()
    }
  }, [selectedOffer, hasBooked])
  const [offerModalOpen, setOfferModalOpen] = useState(false)
  const [promoCodeInput, setPromoCodeInput] = useState('')
  const [promoDiscount, setPromoDiscount] = useState(0)
  const [appliedReferralCode, setAppliedReferralCode] = useState(null)
  const [promoError, setPromoError] = useState('')
  const [promoLoading, setPromoLoading] = useState(false)
  const [schedule, setSchedule] = useState(null)
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [recurrence, setRecurrence] = useState({ type: 'preset', value: 'weekly' })
  const [homeSize, setHomeSize] = useState(null)
  const [cleaners, setCleaners] = useState(1)
  const [officeSize, setOfficeSize] = useState(DEFAULT_OFFICE_PRICING.sizes[0].id)
  const [officeHours, setOfficeHours] = useState(DEFAULT_OFFICE_PRICING.hours[1])
  const [customTimes, setCustomTimes] = useState(3)
  const [customUnit, setCustomUnit] = useState('week')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('+65')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('Singapore')
  const [area, setArea] = useState('')
  const [pincode, setPincode] = useState('')
  const [notes, setNotes] = useState('')
  const [pay, setPay] = useState('card')
  const [addons, setAddons] = useState([])
  const [addonsLoading, setAddonsLoading] = useState(false)
  const [selectedAddons, setSelectedAddons] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [serverQuote, setServerQuote] = useState(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const [quoteRetry, setQuoteRetry] = useState(0)
  useEffect(() => {
    if (openSections.addons && !addonsLoading && addons.length === 0) {
      setOpenSections({ variant: false, how: false, addons: false, payment: true })
    }
  }, [openSections.addons, addonsLoading, addons.length])

  // A returning customer's contact details, address and payment method.
  // Saved profile takes precedence; the latest booking is the fallback.
  const prefill = usePrefillDetails()

  const [autofilled, setAutofilled] = useState(null)
  const prefilled = useRef(false)
  const addressPrefilled = useRef(false)
  useEffect(() => {
    prefilled.current = false
    addressPrefilled.current = false
  }, [user?.id])
  useEffect(() => {
    if (!prefill || prefilled.current) return
    // Latch once both sources have reported in. Every write below is a no-op
    // unless the field still holds its untouched default, so this is safe to
    // re-run until then.
    prefilled.current = true
    setName(prev => prev || prefill.name || '')
    setPhone(prev => (!prev || prev === '+65' ? formatSingaporePhoneInput(prefill.phone || '') : prev))
    setAddress(prev => prev || prefill.address || '')
    setPincode(prev => prev || prefill.pincode || '')
    const remembered = rememberedPayment(prefill.payment, PAY_METHODS)
    if (remembered) setPay(prev => (prev === 'card' ? remembered : prev))
    if (prefill.source && prefill.address) setAutofilled(prefill.source)
  }, [prefill])

  // Booking for somewhere else: drop the remembered address, keep the account
  // name and phone.
  const clearAddress = () => {
    setAddress('')
    setArea('')
    setPincode('')
    setAutofilled(null)
  }

  // City and area can only be restored against the list this service is actually
  // offered in, which arrives separately. Prefilling an area that is not in the
  // dropdown would leave the select blank while the state still held a value.
  useEffect(() => {
    if (!prefill?.city || addressPrefilled.current || availableCities.length === 0) return
    const match = availableCities.find(
      c => c.name.toLowerCase() === prefill.city.toLowerCase()
    )
    if (!match) return
    addressPrefilled.current = true
    setCity(prev => (prev === 'Singapore' || !prev ? match.name : prev))
    if (prefill.area && (match.areas || []).includes(prefill.area)) {
      setArea(prev => prev || prefill.area)
    }
  }, [prefill, availableCities])

  const stateSlugs = location.state?.selectedSlugs || []
  const selectedServices = useMemo(() => {
    const slugs = stateSlugs.length ? stateSlugs : [slug]
    return slugs.map(s => services.find(svc => svc.slug === s)).filter(Boolean)
  }, [stateSlugs, services, slug])
  const primary = selectedServices[0]
  // An explicit "Booking style" set on the subcategory in Superadmin overrides
  // the name-based inference below; null/'auto' keeps the legacy rules.
  const explicit = primary?.bookingBehavior && primary.bookingBehavior !== 'auto' ? primary.bookingBehavior : null
  const multiSelect = explicit ? explicit === 'multi_select' : isMultiSelectGroup(primary?.subcategory)
  // The house/office cleaning pickers only exist under the cleaning
  // categories ("Cleaning", "Office Cleaning") — a "One-Time Cleaning" name
  // or an explicit cleaning booking style anywhere else must not turn them
  // on. /cleaning/i matches both category names.
  const cleaningCategory = /cleaning/i.test(primary?.category || '')

  // A slug the shared cache can't resolve may be a stale empty load (the
  // catalog is fetched once at boot and a failure is swallowed) — retry the
  // fetch once per slug before giving up and bouncing to /services.
  const retriedFor = useRef(null)
  const [exhaustedSlug, setExhaustedSlug] = useState(null)
  useEffect(() => {
    if (loading || primary || retriedFor.current === slug) return
    retriedFor.current = slug
    Promise.resolve(reload()).finally(() => setExhaustedSlug(slug))
  }, [loading, primary, slug, reload])

  // Sibling services in the same subcategory, offered as options on this page.
  // Only for a single-service booking — the multi-select flow already has its
  // own list, and switching variant there would drop the other picks. A
  // multi-select group is the exception: its list stays on screen because
  // ticking a second option is the point.
  const variants = useMemo(() => {
    if (!primary?.subcategoryId) return []
    if (selectedServices.length > 1 && !multiSelect) return []
    const siblings = services.filter(s => s.subcategoryId === primary.subcategoryId)
    if (siblings.length < 2) return []
    return siblings
  }, [services, primary, selectedServices.length, multiSelect])

  // Most subcategories vary by length of visit; others vary by unit size or
  // treatment, where the duration is not a distinguishing label.
  const roomMode = explicit ? explicit === 'room_type' : MOVE_OUT_RE.test(primary?.subcategory || '')
  const durationMode = useMemo(() => {
    if (explicit) return explicit === 'duration_list'
    if (!variants.length || roomMode) return false
    const minutes = variants.map(v => parseDurationMinutes(v.duration))
    return minutes.every(Boolean) && new Set(minutes).size === minutes.length
  }, [variants, roomMode, explicit])

  const sortedVariants = useMemo(() => {
    const list = [...variants]
    if (durationMode) {
      return list.sort((a, b) => parseDurationMinutes(a.duration) - parseDurationMinutes(b.duration))
    }
    return list.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.name.localeCompare(b.name))
  }, [variants, durationMode])

  // Options spanning more than one kind of offering get a heading per group.
  const groupedVariants = useMemo(() => {
    if (explicit === 'simple_list' || durationMode || sortedVariants.length === 0) return null
    const groups = new Map()
    for (const v of sortedVariants) {
      const label = variantGroupLabel(v.name)
      if (!groups.has(label)) groups.set(label, [])
      groups.get(label).push(v)
    }
    if (groups.size < 2) return null
    return VARIANT_GROUP_ORDER.filter(l => groups.has(l)).map(l => [l, groups.get(l)])
  }, [sortedVariants, durationMode])

  const variantLabel = (svc) => (
    durationMode ? formatHours(parseDurationMinutes(svc.duration)) : roomMode ? roomLabel(svc.name) : svc.name
  )
  const variantSubline = (svc) => {
    const meta = variantMeta(svc)
    if (durationMode) return meta
    const mins = parseDurationMinutes(svc.duration)
    return [mins ? formatHours(mins) : null, meta].filter(Boolean).join(' · ')
  }

  // House cleaning sells by the hour: flagged services are the hours options
  // of the size/hours/cleaners picker, priced per cleaner. With no flagged
  // siblings (or under the legacy 'auto' behaviour) the "One-Time Cleaning"
  // name rule fills in, so unflagged old data keeps working.
  const houseOptions = useMemo(() => {
    if (multiSelect || selectedServices.length !== 1) return []
    if (!cleaningCategory) return []
    if (explicit && explicit !== 'house_cleaning') return []
    const flagged = variants.filter(v => v.isPickerOption)
    const source = flagged.length ? flagged : variants.filter(v => HOUSE_RE.test(v.name))
    const list = source
      .map(v => ({ svc: v, hours: (parseDurationMinutes(v.duration) || 0) / 60 }))
      .filter(o => o.hours > 0)
      .sort((a, b) => a.hours - b.hours)
    return list.length > 1 ? list : []
  }, [variants, multiSelect, selectedServices.length, explicit, cleaningCategory])
  const houseMode = houseOptions.length > 0
  // Office cleaning gets its own size/plan picker and recurring panel,
  // mirroring house cleaning's UX with contract pricing from the ops sheet.
  const officeMode = !houseMode && selectedServices.length === 1 && cleaningCategory &&
    (explicit ? explicit === 'office_cleaning' : /office cleaning/i.test(primary?.category || ''))
  // Wellness sessions book by duration and cadence, not an instant dispatch.
  const wellnessMode = !houseMode && !officeMode && selectedServices.length === 1 &&
    (explicit ? explicit === 'wellness_session' : /wellness/i.test(primary?.category || ''))

  // The subcategory's office_pricing (Superadmin > Subcategory > Office
  // pricing) overrides the built-in tables field-by-field.
  const officePricing = useMemo(() => officePricingOf(primary), [primary])
  // DB-provided tables can carry different size ids/hour options than the
  // defaults the state seeds from — snap a stale pick back into range.
  useEffect(() => {
    if (!officePricing.sizes.some(s => s.id === officeSize)) {
      setOfficeSize(officePricing.sizes[0]?.id)
    }
    if (!officePricing.hours.includes(officeHours)) {
      setOfficeHours(officePricing.hours[1] ?? officePricing.hours[0])
    }
  }, [officePricing])

  useEffect(() => {
    if (wellnessMode && schedule === 'instant') setSchedule('scheduled')
  }, [wellnessMode])

  // Landing on a sibling that isn't an hours option (a single session, bundle
  // or weekly-plan row) re-anchors to the hours option with the same length.
  useEffect(() => {
    if (!houseMode || !primary || houseOptions.some(o => o.svc.slug === primary.slug)) return
    const hours = (parseDurationMinutes(primary.duration) || 0) / 60
    const target = houseOptions.find(o => o.hours === hours) || houseOptions[0]
    navigate(`/services/${target.svc.slug}`, { replace: true, state: { skipScrollTop: true } })
  }, [houseMode, primary])

  const hasVariants = sortedVariants.length > 0
  // The office picker's content comes from the subcategory's office pricing,
  // not sibling services — it must render even for a single-service
  // subcategory, where there are no variants to gate on.
  const showPickerCard = hasVariants || officeMode
  // Once the catalog has loaded, the choice of variant comes before everything
  // else — it sets the price the rest of the form is built on.
  useEffect(() => {
    if (showPickerCard) setOpenSections({ variant: true, how: false, addons: false, payment: false })
  }, [showPickerCard])

  // Picking a variant only swaps the service in place — the card stays open
  // so the customer can compare options; the Continue button advances.
  const selectVariant = (svc) => {
    if (svc.slug !== primary.slug) navigate(`/services/${svc.slug}`, { replace: true, state: { skipScrollTop: true } })
  }

  const isPicked = (svc) => selectedServices.some(s => s.slug === svc.slug)

  // In a multi-select group a tick adds to the selection instead of replacing
  // it; the option picked last owns the URL. The last remaining tick cannot be
  // cleared — a booking needs at least one service.
  const toggleVariant = (svc) => {
    const slugs = selectedServices.map(s => s.slug)
    const next = slugs.includes(svc.slug) ? slugs.filter(s => s !== svc.slug) : [...slugs, svc.slug]
    if (!next.length) return
    navigate(`/services/${next[next.length - 1]}`, { replace: true, state: { selectedSlugs: next, skipScrollTop: true } })
  }

  const arrivalTime = useMemo(() => {
    const d = new Date(Date.now() + 15 * 60 * 1000)
    return d.toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Singapore' })
  }, [])

  useEffect(() => {
    const parseCategoryIds = (value) => {
      if (!value) return []
      try {
        const parsed = JSON.parse(value)
        if (Array.isArray(parsed)) return parsed.map(String)
      } catch { }
      return [String(value)]
    }

    const fetchCitiesForService = async () => {
      if (!primary) return
      try {
        const [catRes, cityRes] = await Promise.all([
          fetch(`${API_BASE}/service-categories`),
          fetch(`${API_BASE}/cities`),
        ])
        const catJson = await catRes.json()
        const cityJson = await cityRes.json()
        const categories = catJson.data || []
        const allCities = cityJson.data || []

        const matchedCategory = categories.find(
          c => (c.name || '').toLowerCase() === (primary.short || '').toLowerCase()
        )

        const categoryIds = new Set()
        if (matchedCategory) categoryIds.add(String(matchedCategory.id))
        if (primary.categoryId) categoryIds.add(String(primary.categoryId))

        let matchingCities = allCities.filter(city => {
          const ids = parseCategoryIds(city.serviceCategoryId)
          return ids.some(id => categoryIds.has(id))
        })

        // If the data has no match, let the customer pick from all cities instead of showing an empty dropdown.
        if (matchingCities.length === 0) {
          matchingCities = allCities
        }

        setAvailableCities(matchingCities.map(city => ({
          id: city.id,
          slug: city.cityName.toLowerCase().replace(/\s+/g, '-'),
          name: city.cityName,
          areas: city.areas || [],
        })))
      } catch (error) {
        console.error('Failed to fetch cities for service:', error)
      }
    }
    if (services.length > 0) {
      fetchCitiesForService()
    }
  }, [slug, services])

  // Switching variant re-fetches: a tick made against the previous service's
  // add-on list must not survive into a list it may not belong to.
  useEffect(() => {
    setSelectedAddons({})
  }, [primary?.catalogId])

  useEffect(() => {
    if (!primary?.catalogId) return
    const fetchAddons = async () => {
      setAddonsLoading(true)
      try {
        const res = await fetch(`${API_BASE}/catalog/services/${primary.catalogId}/addons`)
        const json = await res.json()
        if (json.data) setAddons(json.data)
      } catch (error) {
        console.error('Failed to fetch add-ons:', error)
      } finally {
        setAddonsLoading(false)
      }
    }
    fetchAddons()
  }, [primary?.catalogId])

  useEffect(() => {
    setDate('')
    setTime('')
  }, [city])

  // Office cleaning's one-time price is an hourly day rate per cleaner —
  // there's no real catalog row backing it since the contract table above is
  // what's actually priced.
  const basePrice = officeMode
    ? officePricing.hourlyRate * officeHours * cleaners
    : selectedServices.reduce((sum, s) => sum + (s.price || parsePrice(s.pricingFrom)), 0) * (houseMode ? cleaners : 1)
  const addOnTotal = addons.reduce((sum, a) => sum + (selectedAddons[addonKey(a)] ? Number(a.customer_price) : 0), 0)
  // Recurring visits are priced per visit at the plan's tiered discount —
  // the sheet's 15% is the floor for a single weekly visit / other services.
  const housePlan = housePlanOf(recurrence) || HOUSE_PLANS[0]
  const recurringDayCount = weeklyDays(recurrence.days, date).length
  const officePlan = officePlanOf(recurrence) || OFFICE_PLANS[0]
  // The office contract price is already a flat monthly rate per cleaner —
  // back it into a "per visit" number using the same visits/month basis the
  // house cleaning plans use, so the rest of the pricing UI (which is all
  // framed per visit) still adds up to that monthly figure.
  const officeMonthlyPrice = officeMode ? officePlanPrice(officeSizeOf(officePricing.sizes, officeSize), officePlan) : null
  const officeVisitsPerMonth = (recurringDayCount || officePlan.defaultDays?.length || (officePlan.id === 'threeWeek' ? 3 : 5)) * 52 / 12
  const effectiveDiscount = houseMode && housePlan
    ? planDiscount(housePlan, recurringDayCount || housePlan.defaultDays?.length || 1)
    : wellnessMode && Number.isFinite(recurrence.pct)
      ? recurrence.pct
      : RECURRING_DISCOUNT
  const visitPrice = schedule === 'recurring'
    ? (officeMode && officeMonthlyPrice != null
        ? Math.round((officeMonthlyPrice * cleaners) / officeVisitsPerMonth)
        : Math.round(basePrice * (1 - effectiveDiscount)))
    : basePrice
  const displayPrice = visitPrice + addOnTotal
  const offerDiscount = computeDiscount(selectedOffer, displayPrice, selectedServices.length)
  const totalDiscount = Math.min(displayPrice, offerDiscount + promoDiscount)
  const discountedPrice = Math.max(0, displayPrice - totalDiscount)

  const quoteItems = selectedServices.map(s => ({
    slug: s.slug,
    name: s.name,
    img: s.img,
    priceFrom: officeMode ? basePrice : (s.price || parsePrice(s.pricingFrom)),
    duration: s.duration,
    catalogId: s.catalogId || s.id || null,
    qty: houseMode || officeMode ? cleaners : 1,
    ...(houseMode ? { homeSize, cleaners } : {}),
    ...(officeMode ? {
      officeSize,
      officeSizeLabel: officeSizeOf(officePricing.sizes, officeSize).label,
      officeHours,
      cleaners,
    } : {}),
  }))
  const quoteAddOns = addons
    .filter(a => selectedAddons[addonKey(a)])
    .map(a => ({ id: a.id, source: a.source || 'addon', name: a.name, price: Number(a.customer_price) }))
  const quoteScheduledAt = schedule !== 'instant' && date && time
    ? toSgtIsoFromParts(date, time)
    : null
  const quotePayload = {
    items: quoteItems,
    addOns: quoteAddOns,
    schedule: schedule || 'scheduled',
    recurrence: schedule === 'recurring' ? recurrence : null,
    scheduledAt: quoteScheduledAt,
    offer: selectedOffer,
    referralCode: appliedReferralCode,
  }
  const quoteKey = JSON.stringify(quotePayload)
  useEffect(() => {
    if (!token || !sessionReady || !primary || !quoteItems.length) {
      setQuoteLoading(false)
      return
    }
    let ignore = false
    setQuoteLoading(true)
    setQuoteError('')
    apiFetch(`${API_BASE}/payments/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: quoteKey,
    })
      .then(async response => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Unable to confirm the service price.')
        if (!ignore) setServerQuote({ key: quoteKey, data })
      })
      .catch(error => {
        if (!ignore) {
          setServerQuote(null)
          setQuoteError(error.message || 'Unable to confirm the service price.')
        }
      })
      .finally(() => {
        if (!ignore) setQuoteLoading(false)
      })
    return () => { ignore = true }
  }, [token, sessionReady, primary?.catalogId, quoteKey, quoteRetry])

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-warmgrey">Loading...</div>
      </div>
    )
  }

  if (!primary) {
    if (exhaustedSlug !== slug) {
      return (
        <div className="min-h-screen flex items-center justify-center">
          <div className="text-warmgrey">Loading...</div>
        </div>
      )
    }
    return <Navigate to="/services" replace />
  }

  const quoteMatchesCurrent = serverQuote?.key === quoteKey
  const planTotal = quoteMatchesCurrent ? Number(serverQuote.data.total) : discountedPrice
  const planDiscountAmount = quoteMatchesCurrent ? Number(serverQuote.data.discount) : totalDiscount
  // Every selected service happens in the same visit, so the slot has to be
  // long enough for all of them.
  const serviceDuration = selectedServices.reduce((sum, s) => sum + (parseDurationMinutes(s.duration) || 60), 0) || 60

  const applyPromoCode = async () => {
    if (!promoCodeInput.trim()) return
    setPromoLoading(true)
    setPromoError('')
    try {
      const data = await validateReferralCode(promoCodeInput.trim(), token)
      setPromoDiscount(data.discount || 15)
      setAppliedReferralCode(promoCodeInput.trim().toUpperCase())
      setPromoCodeInput('')
    } catch (err) {
      setPromoDiscount(0)
      setAppliedReferralCode(null)
      setPromoError(err.message || 'Invalid referral code.')
    } finally {
      setPromoLoading(false)
    }
  }

  const removePromoCode = () => {
    setPromoDiscount(0)
    setAppliedReferralCode(null)
    setPromoError('')
    setPromoCodeInput('')
  }

  const cadence = recurrence.type === 'custom'
    ? `${recurrence.times} time${recurrence.times > 1 ? 's' : ''}/${recurrence.unit}`
    : recurrence.value === 'weekly'
      ? weeklyLabel(weeklyDays(recurrence.days, date))
      : recurrence.value === 'biweekly'
        ? weeklyLabel(weeklyDays(recurrence.days, date), 'every 2 weeks')
        : recurrence.value === 'fourweekly'
          ? 'every 4 weeks'
          : recurrence.value

  const isValidPincode = (v) => /^\d{6}$/.test(v)

  const draftStorageKey = `kynd.bookingDraft:${location.pathname}`

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(draftStorageKey)
      if (!raw) return
      const d = JSON.parse(raw)
      sessionStorage.removeItem(draftStorageKey)
      if (d.schedule !== undefined) setSchedule(d.schedule)
      if (d.date) setDate(d.date)
      if (d.time) setTime(d.time)
      if (d.recurrence) setRecurrence(d.recurrence)
      if (d.homeSize) setHomeSize(d.homeSize)
      if (d.cleaners) setCleaners(d.cleaners)
      if (d.officeSize) setOfficeSize(d.officeSize)
      if (d.officeHours) setOfficeHours(d.officeHours)
      if (d.name) setName(d.name)
      if (d.phone) setPhone(d.phone)
      if (d.address) setAddress(d.address)
      if (d.city) setCity(d.city)
      if (d.area) setArea(d.area)
      if (d.pincode) setPincode(d.pincode)
      if (d.notes) setNotes(d.notes)
      if (d.pay) setPay(d.pay)
      if (d.selectedAddons && typeof d.selectedAddons === 'object') setSelectedAddons(d.selectedAddons)
      setOpenSections({ variant: false, how: false, addons: false, payment: true })
    } catch {}
  }, [draftStorageKey])

  useEffect(() => {
    if (!primary) return
    saveBookingResume({
      path: location.pathname,
      serviceName: primary.subcategory || primary.name,
      img: primary.img || primary.groupImg || primary.heroImg || null,
      scheduleLabel: schedule === 'recurring'
        ? `Recurring${cadence ? ` (${cadence})` : ''}`
        : schedule === 'instant'
          ? 'ASAP'
          : date
            ? `Scheduled · ${date}`
            : 'In progress',
      price: planTotal,
    })
  }, [primary?.id, primary?.name, primary?.subcategory, primary?.img, primary?.groupImg, primary?.heroImg, location.pathname, schedule, cadence, date, planTotal])

  const saveDraftAndSignIn = () => {
    try {
      sessionStorage.setItem(draftStorageKey, JSON.stringify({
        schedule, date, time, recurrence, homeSize, cleaners,
        officeSize, officeHours, name, phone: phone === '+65' ? '' : phone,
        address, city, area, pincode, notes, pay, selectedAddons,
      }))
    } catch {}
    navigate('/login', { state: { from: location.pathname } })
  }

  const onSubmit = async (e) => {
    e.preventDefault()
    if (!token) {
      saveDraftAndSignIn()
      return
    }
    const nextErrors = {}
    if (!schedule) nextErrors.schedule = 'Please choose a booking option (ASAP, Scheduled, or Recurring).'
    else if (schedule !== 'instant' && (!date || !time)) nextErrors.datetime = 'Please pick a date & time'
    if (!name.trim()) nextErrors.name = 'Required'
    if (!phone.trim()) nextErrors.phone = 'Required'
    else if (!isValidSingaporePhone(phone)) nextErrors.phone = 'Enter a valid Singapore mobile number'
    if (!address.trim()) nextErrors.address = 'Required'
    if (!city) nextErrors.city = 'Required'
    if (!area) nextErrors.area = 'Required'
    if (!pincode.trim()) nextErrors.pincode = 'Required'
    else if (!isValidPincode(pincode.trim())) nextErrors.pincode = 'Enter a valid 6-digit postal code'
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors)
      const needHow = Boolean(nextErrors.schedule || nextErrors.datetime)
      setOpenSections(prev => ({ ...prev, variant: false, how: needHow, addons: false, payment: !needHow }))
      return
    }
    setErrors({})
    setSubmitting(true)

    const scheduledAt = schedule !== 'instant' && date && time
      ? toSgtIsoFromParts(date, time)
      : ''
    const order = {
      items: quoteItems,
      total: planTotal,
      discount: planDiscountAmount,
      offer: selectedOffer,
      referralCode: appliedReferralCode,
      addOns: quoteAddOns,
      schedule,
      scheduledAt,
      cadence: schedule === 'recurring' ? cadence : '',
      recurrence: schedule === 'recurring' ? recurrence : null,
      contact: { name, phone, address, city, pincode, area },
      notes: notes.trim(),
      payment: pay
    }

    const headers = { 'Content-Type': 'application/json' }

    if (pay !== 'card') {
      // Cash: create the booking directly.
      try {
        const response = await apiFetch(`${API_BASE}/bookings`, {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify(order)
        })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Failed to create booking')
        const orderWithId = {
          ...order,
          bookingId: data.bookingId,
          id: data.id,
          placedAt: data.placedAt,
          total: data.total ?? order.total,
          items: data.items || order.items,
          addOns: data.addOns || order.addOns,
          discount: data.discount ?? order.discount,
          provider: data.provider,
          cadence: data.cadence || order.cadence,
          recurrence: data.recurrence || order.recurrence,
        }
        clearBookingResume()
        saveLastOrder(user?.id, orderWithId)
        addBooking(orderWithId)
        navigate('/booking/confirmed', { state: orderWithId, replace: true })
      } catch (error) {
        console.error('Booking error:', error)
        alert(error.message || 'Failed to create booking. Please try again.')
      } finally {
        setSubmitting(false)
      }
      return
    }

    // Card: start an Airwallex PaymentIntent and redirect to the hosted payment page.
    try {
      const res = await apiFetch(`${API_BASE}/payments/create-intent`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          items: order.items,
          addOns: order.addOns || [],
          schedule: order.schedule,
          cadence: order.cadence || null,
          recurrence: order.recurrence || null,
          scheduledAt: order.scheduledAt || null,
          offer: order.offer || null,
          referralCode: order.referralCode || null,
          contact: order.contact,
          notes: order.notes || null,
          returnUrl: appUrl('/booking/confirmed'),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to start payment')
      order.bookingId = data.bookingId
      order.total = data.pricedTotal
      order.items = data.items || order.items
      order.addOns = data.addOns || order.addOns
      order.discount = data.discount ?? order.discount

      localStorage.setItem('kynd.pendingOrder', JSON.stringify({
        bookingId: data.bookingId,
        intentId: data.id,
        order,
      }))

      const { init } = await import('@airwallex/components-sdk')
      const AIRWALLEX_ENV = import.meta.env.VITE_AIRWALLEX_ENV || 'prod'
      const { payments } = await init({
        env: AIRWALLEX_ENV,
        enabledElements: ['payments'],
      })

      payments.redirectToCheckout({
        intent_id: data.id,
        client_secret: data.clientSecret,
        currency: data.currency,
        country_code: 'SG',
      })
    } catch (error) {
      console.error('Payment init error:', error)
      alert(error.message || 'Could not start payment. Please try again.')
      setSubmitting(false)
    }
  }

  const paymentSummary = city ? `${city}${area ? ', ' + area : ''} — ${pay === 'card' ? 'Card' : 'Cash'}` : 'Enter your details'

  const howSummary = !schedule
    ? 'Choose a booking option'
    : schedule === 'instant'
      ? 'ASAP'
      : schedule === 'scheduled'
        ? wellnessMode ? 'One-time' : 'Scheduled'
        : `Recurring (${cadence})`

  const variantTitle = houseMode ? 'Your home' : officeMode ? 'Your office' : wellnessMode ? 'How long?' : durationMode ? 'Duration' : roomMode ? 'Unit type' : primary.subcategory || 'Options'
  // Service names are variant labels ("One-Time Cleaning 2.0 hr",
  // "2BR Move-Out (600-799 sqft)") — the subcategory the customer picked is
  // the real offering and makes the proper page title.
  const heroTitle = primary.subcategory || primary.name
  const primaryWeekly = parseWeekly(primary.name)
  const primaryHours = (parseDurationMinutes(primary.duration) || 0) / 60
  const variantSummary = !showPickerCard
    ? ''
    : houseMode
      ? `${[homeSize, primaryHours ? formatHrs(primaryHours) : null, `${cleaners} cleaner${cleaners > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}`
      : officeMode
        ? `${[officeSizeOf(officePricing.sizes, officeSize).label, formatHrs(officeHours), `${cleaners} cleaner${cleaners > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}`
        : multiSelect && selectedServices.length > 1
          ? `${selectedServices.length} selected`
          : `${primaryWeekly ? `${primaryWeekly.hours} hr × ${primaryWeekly.times}/week` : variantLabel(primary)} selected`
  // The price is for the whole visit, not per hour — say which visit it buys.
  const primaryMinutes = parseDurationMinutes(primary.duration)
  const totalNote = selectedServices.length > 1
    ? `${selectedServices.length} services`
    : houseMode || officeMode
      ? 'per visit'
      : wellnessMode
        ? 'per session'
      : [
          primaryMinutes ? formatHours(primaryMinutes) : null,
          primary.workers ? `${primary.workers} worker${primary.workers > 1 ? 's' : ''}` : null
        ].filter(Boolean).join(' · ')

  // Chosen weekdays drive the monthly estimate of a recurring house booking.
  useEffect(() => {
    if (schedule === 'recurring' && pay === 'cod') setPay('card')
  }, [schedule, pay])

  const visitsPerMonth = housePlan.perMonth(recurringDayCount || housePlan.defaultDays?.length || 1)
  const recurringMonthlyEstimate = schedule === 'recurring'
    ? houseMode
      ? visitPrice * visitsPerMonth
      : officeMode && officeMonthlyPrice != null
        ? officeMonthlyPrice * cleaners
        : recurrence?.value === 'weekly'
          ? planTotal * 4
          : recurrence?.value === 'biweekly'
            ? planTotal * 2
            : recurrence?.value === 'fourweekly' || recurrence?.value === 'monthly'
              ? planTotal
              : null
    : null
  const barSubnote = houseMode && schedule === 'recurring'
    ? `Save ${Math.round(effectiveDiscount * 100)}% · ~${formatPrice(visitPrice * visitsPerMonth)}/mo billed monthly in advance`
    : officeMode && schedule === 'recurring'
      ? (officeMonthlyPrice != null ? `${officePlan.title} · ~${formatPrice(officeMonthlyPrice * cleaners)}/mo billed monthly in advance` : null)
      : wellnessMode && schedule === 'recurring'
        ? `Save ${Math.round(effectiveDiscount * 100)}% · billed monthly in advance`
        : schedule === 'recurring'
          ? 'Billed monthly in advance · pause or cancel anytime'
          : null

  // Rows for the bar's expandable details box: what was picked, when it
  // repeats, and how the headline price is built up.
  const visitDays = weeklyDays(recurrence.days, date)
  const repeatsLabel = schedule !== 'recurring'
    ? 'Just once'
    : recurrence.type === 'custom'
      ? `${recurrence.times}× per ${recurrence.unit}`
      : officeMode && officePlan?.id === 'daily' && visitDays.length >= officePlan.maxDays
        ? 'Every weekday'
        : officeMode && officePlan?.id === 'threeWeek'
          ? `3x a week${visitDays.length ? ` (${dayNames(visitDays)})` : ''}`
          : recurrence.value === 'daily'
        ? 'Every day'
        : recurrence.value === 'fourweekly'
          ? (visitDays.length === 1 ? `Every 4th ${FULL_DAYS[visitDays[0]]}` : 'Every 4 weeks')
          : recurrence.value === 'biweekly'
            ? (visitDays.length === 1 ? `Every 2nd ${FULL_DAYS[visitDays[0]]}` : `Every 2 weeks${visitDays.length ? ` (${dayNames(visitDays)})` : ''}`)
            : recurrence.value === 'monthly'
              ? 'Every month'
              : housePlan?.id === 'weekdays' && visitDays.length >= 5
                ? 'Every weekday'
                : visitDays.length === 1
                  ? `Every ${FULL_DAYS[visitDays[0]]}`
                  : `Weekly${visitDays.length ? ` (${dayNames(visitDays)})` : ''}`

  const whenLabel = schedule === 'recurring' ? (wellnessMode ? 'First session' : 'First visit') : 'When'
  const whenValue = schedule === 'instant'
    ? `Today, by ${arrivalTime}`
    : date
      ? `${new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}${time ? `, ${formatSlot(time)}` : ''}`
      : 'Not picked yet'

  const serviceLines = selectedServices.map((s) => {
    const mins = parseDurationMinutes(s.duration)
    return `${s.name}${mins ? `, ${formatMins(mins)}` : ''}`
  })
  if (houseMode && serviceLines.length) {
    serviceLines[0] += ` · ${[homeSize, `${cleaners} cleaner${cleaners > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}`
  }
  if (officeMode && serviceLines.length) {
    serviceLines[0] += ` · ${[officeSizeOf(officePricing.sizes, officeSize).label, `${cleaners} cleaner${cleaners > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}`
  }

  const detailRows = [
    { label: wellnessMode ? 'Session' : houseMode || officeMode ? 'Visit' : selectedServices.length > 1 ? 'Services' : 'Service', lines: serviceLines },
    { label: 'Repeats', value: repeatsLabel },
    { label: whenLabel, value: whenValue },
  ]
  if (schedule === 'recurring') {
    detailRows.push({ label: `Price per ${wellnessMode ? 'session' : 'visit'}`, value: formatPrice(basePrice) })
    if (addOnTotal > 0) detailRows.push({ label: 'Add-ons', value: `+${formatPrice(addOnTotal)}` })
    const planCut = officeMode ? 0 : basePrice - visitPrice
    if (planCut > 0) {
      const planName = houseMode
        ? { weekly: 'Weekly', biweekly: 'Every 2 weeks', weekdays: 'Mon–Fri', daily: 'Daily' }[housePlan?.id] || 'Recurring'
        : officeMode
          ? officePlan?.title || 'Recurring'
          : wellnessMode
            ? SESSION_PLANS.find(p => (p.id === 'monthly' ? 'fourweekly' : p.id) === recurrence.value)?.title || 'Recurring'
            : 'Recurring'
      detailRows.push({ label: `${planName} discount`, value: `−${formatPrice(planCut)}`, tone: 'discount' })
    }
  } else {
    detailRows.push({ label: 'Subtotal', value: formatPrice(displayPrice) })
  }
  if (offerDiscount > 0) detailRows.push({ label: 'Offer discount', value: `−${formatPrice(offerDiscount)}`, tone: 'discount' })
  if (promoDiscount > 0) detailRows.push({ label: 'Promo code', value: `−${formatPrice(Math.min(promoDiscount, displayPrice))}`, tone: 'discount' })
  const displayedDetailRows = quoteMatchesCurrent
    ? [...detailRows.slice(0, 3), { label: 'Final price', value: formatPrice(planTotal) }]
    : detailRows

  const addonCount = Object.values(selectedAddons).filter(Boolean).length
  const addonSummary = addonCount ? `${addonCount} selected` : 'None selected'

  return (
    <div className="pb-28">
      <Seo
        title={heroTitle}
        description={taglineForService(primary.name) || `Book ${primary.name} with verified Kynd Pros in Singapore.`}
        path={`/services/${slug}`}
        image={primary.img || primary.groupImg || undefined}
        jsonLd={[
          serviceSchema({
            name: primary.name,
            description: taglineForService(primary.name),
            path: `/services/${slug}`,
            price: primary.price || parsePrice(primary.pricingFrom),
            image: primary.img || primary.groupImg,
          }),
          breadcrumbSchema([
            { name: 'Home', path: '/' },
            { name: 'Services', path: '/services' },
            { name: primary.name, path: `/services/${slug}` },
          ]),
        ]}
      />
      <ServiceHero svc={primary} title={heroTitle} isAuthenticated={!!token} onSignIn={saveDraftAndSignIn} />
      <Inclusions svc={primary} />

      <section className="py-6 sm:py-8 bg-warmlinen">
        <div className="max-w-5xl mx-auto px-4 sm:px-6">
          <p className="text-center text-xs font-semibold text-warmgrey tracking-widest uppercase mb-4">Book below</p>

          {selectedServices.length > 1 && !multiSelect && (
            <div className="mb-4 rounded-3xl bg-white border border-lightstone p-4 sm:p-5">
              <h3 className="font-heading text-lg font-bold text-charcoal">Your selection</h3>
              <ul className="mt-3 divide-y divide-lightstone">
                {selectedServices.map(s => (
                  <li key={s.slug} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-sm text-charcoal font-medium truncate">{s.name}</span>
                    <span className="text-sm font-semibold text-charcoal shrink-0">
                      {formatPrice(s.price || parsePrice(s.pricingFrom))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <form id="booking-form" onSubmit={onSubmit} className="space-y-4">
            {showPickerCard && (
              <SectionCard
                title={variantTitle}
                summary={variantSummary}
                open={openSections.variant}
                setOpen={() => setOpenSections(prev => ({ ...prev, variant: !prev.variant, how: false, addons: false, payment: false }))}
              >
                {houseMode ? (
                  <HousePicker
                    options={houseOptions}
                    selectedSlug={primary.slug}
                    homeSize={homeSize}
                    setHomeSize={setHomeSize}
                    cleaners={cleaners}
                    setCleaners={setCleaners}
                    onSelect={selectVariant}
                    onContinue={goToHow}
                    sizes={toHomeSizeTuples(primary.homeSizes)}
                  />
                ) : officeMode ? (
                  <OfficePicker
                    officeSize={officeSize}
                    setOfficeSize={setOfficeSize}
                    hours={officeHours}
                    setHours={setOfficeHours}
                    cleaners={cleaners}
                    setCleaners={setCleaners}
                    onContinue={goToHow}
                    sizes={officePricing.sizes}
                    hourOptions={officePricing.hours}
                  />
                ) : wellnessMode ? (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      {sortedVariants.map(v => (
                        <AxisPill key={v.slug} selected={isPicked(v)} onClick={() => selectVariant(v)}>
                          {Math.round(parseDurationMinutes(v.duration) || 0)} min
                        </AxisPill>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={goToHow}
                      className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold py-2.5 text-sm transition"
                    >
                      Continue
                    </button>
                  </>
                ) : (
                <>
                {multiSelect && (
                  <p className="pt-1 text-xs text-warmgrey">Pick as many as you need — they are booked into one visit.</p>
                )}
                {groupedVariants ? (
                  groupedVariants.map(([label, items]) => (
                    <div key={label}>
                      <p className="pt-3 pb-1 text-[11px] font-bold uppercase tracking-widest text-warmgrey">{label}</p>
                      {label === 'Weekly plans' ? (
                        <WeeklyPicker items={items} selectedSlug={primary.slug} onSelect={selectVariant} />
                      ) : (
                        <div className="divide-y divide-lightstone">
                          {items.map(v => (
                            <VariantRow
                              key={v.slug}
                              svc={v}
                              label={variantLabel(v)}
                              meta={variantSubline(v)}
                              multi={multiSelect}
                              selected={isPicked(v)}
                              onSelect={() => (multiSelect ? toggleVariant(v) : selectVariant(v))}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="divide-y divide-lightstone">
                    {sortedVariants.map(v => (
                      <VariantRow
                        key={v.slug}
                        svc={v}
                        label={variantLabel(v)}
                        meta={variantSubline(v)}
                        multi={multiSelect}
                        selected={isPicked(v)}
                        onSelect={() => (multiSelect ? toggleVariant(v) : selectVariant(v))}
                      />
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={goToHow}
                  className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold py-2.5 text-sm transition"
                >
                  Continue
                </button>
                </>
                )}
              </SectionCard>
            )}

            <HowSoonPanel
              open={openSections.how}
              setOpen={() => setOpenSections(prev => ({ ...prev, variant: false, how: !prev.how, addons: false, payment: false }))}
              summary={howSummary}
              goToAddons={goToAddons}
              schedule={schedule}
              setSchedule={setSchedule}
              date={date}
              setDate={setDate}
              time={time}
              setTime={setTime}
              recurrence={recurrence}
              setRecurrence={setRecurrence}
              customTimes={customTimes}
              setCustomTimes={setCustomTimes}
              customUnit={customUnit}
              setCustomUnit={setCustomUnit}
              arrivalTime={arrivalTime}
              errors={errors}
              serviceName={primary.name}
              city={city}
              duration={serviceDuration}
              houseMode={houseMode}
              officeMode={officeMode}
              officeSize={officeSize}
              officePricing={officePricing}
              oneTimePrice={basePrice}
              wellnessMode={wellnessMode}
            />

            {(addons.length > 0 || addonsLoading) && (
              <SectionCard
                title="Add-ons"
                summary={addonSummary}
                open={openSections.addons}
                setOpen={() => setOpenSections(prev => ({ ...prev, variant: false, how: false, addons: !prev.addons, payment: false }))}
              >
                <div className="space-y-1">
                  {addonsLoading ? (
                    <p className="text-sm text-warmgrey py-2">Loading add-ons…</p>
                  ) : (
                    addons.map(a => {
                      const key = addonKey(a)
                      const meta = addonMeta(a)
                      return (
                        <label key={key} className="flex items-center justify-between gap-3 p-3 -mx-1 rounded-2xl hover:bg-warmlinen transition cursor-pointer">
                          <span className="min-w-0">
                            <span className="block text-sm sm:text-base text-charcoal font-medium">
                              {a.name} <span className="text-warmgrey font-normal">+S${Math.round(Number(a.customer_price))}</span>
                            </span>
                            {meta && <span className="block text-xs text-warmgrey mt-0.5">{meta}</span>}
                          </span>
                          <AddonToggle
                            checked={!!selectedAddons[key]}
                            onChange={(checked) => setSelectedAddons(prev => ({ ...prev, [key]: checked }))}
                          />
                        </label>
                      )
                    })
                  )}
                </div>
                <button
                  type="button"
                  onClick={goToPayment}
                  className="mt-4 w-full rounded-full bg-warmlinen hover:bg-lightstone text-charcoal font-semibold py-2.5 text-sm transition"
                >
                  Continue to payment
                </button>
              </SectionCard>
            )}

            <SectionCard
              title="Address & payment"
              summary={paymentSummary}
              open={openSections.payment}
              setOpen={() => setOpenSections(prev => ({ ...prev, variant: false, how: false, addons: false, payment: !prev.payment }))}
            >
              <AddressPaymentPanel
                availableCities={availableCities}
                name={name} setName={setName}
                phone={phone} setPhone={setPhone}
                address={address} setAddress={setAddress}
                city={city}
                area={area} setArea={setArea}
                pincode={pincode} setPincode={setPincode}
                notes={notes} setNotes={setNotes}
                pay={pay} setPay={setPay}
                selectedOffer={selectedOffer}
                discount={totalDiscount}
                promoCodeInput={promoCodeInput}
                setPromoCodeInput={setPromoCodeInput}
                applyPromoCode={applyPromoCode}
                removePromoCode={removePromoCode}
                appliedReferralCode={appliedReferralCode}
                promoDiscount={promoDiscount}
                promoError={promoError}
                promoLoading={promoLoading}
                onOpenOfferModal={() => setOfferModalOpen(true)}
                errors={errors}
                autofilled={autofilled}
                onClearAddress={clearAddress}
                isRecurring={schedule === 'recurring'}
                monthlyEstimate={recurringMonthlyEstimate}
                perVisitPrice={planTotal}
                recurringDiscountPct={effectiveDiscount}
                isAuthenticated={!!token}
                onSignIn={saveDraftAndSignIn}
                isWellness={wellnessMode || /wellness/i.test(primary?.category || '')}
              />
            </SectionCard>
          </form>
        </div>
      </section>

      <BookingBar
        price={planTotal}
        discount={planDiscountAmount}
        submitting={submitting}
        quoteLoading={!!token && (quoteLoading || (!sessionReady && !quoteMatchesCurrent))}
        quoteFailed={!!token && sessionReady && !quoteLoading && !quoteMatchesCurrent}
        onRetryQuote={() => setQuoteRetry((n) => n + 1)}
        quoteError={quoteError}
        note={totalNote}
        subnote={barSubnote}
        details={displayedDetailRows}
      />

      <OfferModal
        open={offerModalOpen}
        onClose={() => setOfferModalOpen(false)}
        subtotal={displayPrice}
        selectedServicesCount={selectedServices.length}
        hasBooked={hasBooked}
        referralCreditCount={user?.availableReferralCredits || 0}
        selectedOffer={selectedOffer}
        onSelect={(offer) => { setSelectedOffer(offer); storeOffer(offer); setOfferModalOpen(false) }}
        onClear={() => { setSelectedOffer(null); clearStoredOffer(); setOfferModalOpen(false) }}
      />
    </div>
  )
}
