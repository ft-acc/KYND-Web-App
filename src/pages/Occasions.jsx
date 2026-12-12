import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Baby, CalendarClock, Heart, Home, Key, MessageCircle, RefreshCw, Sparkles } from 'lucide-react'
import { fetchBundles, formatSgd, occasionLabel } from '../lib/bundles'
import { serviceImageUrl } from '../lib/api'
import Seo from '../components/Seo'
import OptimizedImage from '../components/OptimizedImage'
import SingaporeNotice from '../components/SingaporeNotice'

// Occasions hub — the solution-first entry point. It renders whatever bundles
// the API marks `live`, so merchandising is a data change, not a deploy.
const OCCASION_ICONS = {
  moving: Key,
  new_baby: Baby,
  festive: Sparkles,
  reset: RefreshCw,
  elder: Heart,
  other: Home,
}

function BundleCard({ bundle }) {
  const Icon = OCCASION_ICONS[bundle.occasion] || OCCASION_ICONS.other
  return (
    <Link
      to={`/bundles/${bundle.slug}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-lightstone bg-white hover:border-terracotta transition"
    >
      <div className="relative h-40 bg-warmlinen">
        {bundle.cardImage || bundle.heroImage ? (
          <OptimizedImage
            src={serviceImageUrl(bundle.cardImage || bundle.heroImage)}
            alt={bundle.name}
            className="w-full h-full object-cover"
            loading="lazy"
          />
        ) : (
          <span className="w-full h-full grid place-items-center text-charcoal">
            <Icon className="w-10 h-10" strokeWidth={1.5} />
          </span>
        )}
        {bundle.discountPct > 0 && (
          <span className="absolute top-3 left-3 rounded-full bg-terracotta text-white text-[11px] font-semibold px-2.5 py-1">
            {bundle.discountPct}% off
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-warmgrey">
          <Icon className="w-3.5 h-3.5 text-terracotta" />
          {occasionLabel(bundle.occasion)}
        </span>
        <h3 className="font-heading mt-1.5 text-lg font-bold text-charcoal group-hover:text-terracotta transition">
          {bundle.name}
        </h3>
        {bundle.tagline && <p className="mt-1 text-sm text-warmgrey">{bundle.tagline}</p>}
        <div className="mt-auto pt-3 flex items-center justify-between gap-3">
          <span className="text-sm font-bold text-charcoal">
            {bundle.fromPrice !== null && bundle.fromPrice !== undefined
              ? `From ${formatSgd(bundle.fromPrice)}`
              : 'By quote'}
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-terracotta">
            View plan <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </div>
    </Link>
  )
}

export default function Occasions() {
  const [bundles, setBundles] = useState([])
  const [status, setStatus] = useState('loading')

  useEffect(() => {
    let alive = true
    fetchBundles()
      .then((data) => {
        if (!alive) return
        setBundles(data)
        setStatus('ready')
      })
      .catch(() => {
        if (alive) setStatus('error')
      })
    return () => {
      alive = false
    }
  }, [])

  return (
    <>
      <Seo
        title="Help for life's moments — Kynd"
        description="Moving, a new baby, the festive rush or just a busy week: pick the moment and Kynd puts the right help together."
        path="/help"
      />
      <section className="pt-28 md:pt-32 pb-24">
        <div className="max-w-6xl mx-auto px-6">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-50 text-terracotta text-[11px] font-semibold uppercase tracking-wider px-3 py-1">
              <Sparkles className="w-3.5 h-3.5" /> Trusted help for life&rsquo;s moments
            </span>
            <h1 className="font-heading mt-4 text-3xl md:text-5xl font-extrabold text-charcoal">
              What are you planning?
            </h1>
            <p className="mt-3 text-warmgrey">
              Pick the moment. We&rsquo;ll show you the services people usually book for it, priced together.
            </p>
          </div>

          <SingaporeNotice className="mt-6" />

          {status === 'loading' && (
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-live="polite">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-64 rounded-2xl bg-warmlinen animate-pulse" />
              ))}
            </div>
          )}

          {status === 'error' && (
            <div className="mt-8 rounded-2xl border border-lightstone bg-white p-6">
              <h2 className="font-heading text-lg font-bold text-charcoal">
                We couldn&rsquo;t load the occasions
              </h2>
              <p className="mt-1 text-sm text-warmgrey">
                You can still browse every service and book it directly.
              </p>
              <Link
                to="/services"
                className="mt-4 inline-flex items-center justify-center rounded-full bg-terracotta hover:bg-charcoal text-white text-sm font-semibold px-5 py-2.5"
              >
                Browse all services
              </Link>
            </div>
          )}

          {status === 'ready' && bundles.length > 0 && (
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {bundles.map((bundle) => (
                <BundleCard key={bundle.slug} bundle={bundle} />
              ))}
            </div>
          )}

          {status === 'ready' && bundles.length === 0 && (
            <div className="mt-8 rounded-2xl border border-lightstone bg-white p-6">
              <h2 className="font-heading text-lg font-bold text-charcoal">Occasions are being prepared</h2>
              <p className="mt-1 text-sm text-warmgrey">
                In the meantime, every service is available to book one at a time.
              </p>
              <Link
                to="/services"
                className="mt-4 inline-flex items-center justify-center rounded-full bg-terracotta hover:bg-charcoal text-white text-sm font-semibold px-5 py-2.5"
              >
                Browse all services
              </Link>
            </div>
          )}

          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl bg-warmlinen p-5">
              <h2 className="flex items-center gap-2 font-heading text-base font-bold text-charcoal">
                <MessageCircle className="w-4 h-4 text-terracotta" /> Not sure what you need?
              </h2>
              <p className="mt-1 text-sm text-warmgrey">
                Tell us the situation and we will come back with a plan and a price. No obligation.
              </p>
              <Link
                to="/support"
                className="mt-3 inline-flex items-center justify-center rounded-full border border-terracotta text-terracotta hover:bg-terracotta hover:text-white text-sm font-semibold px-4 py-2 transition"
              >
                Talk to us
              </Link>
            </div>
            <div className="rounded-2xl border border-lightstone p-5">
              <h2 className="flex items-center gap-2 font-heading text-base font-bold text-charcoal">
                <CalendarClock className="w-4 h-4 text-terracotta" /> Prefer to browse?
              </h2>
              <p className="mt-1 text-sm text-warmgrey">
                Every service, by category, with availability for the next few days.
              </p>
              <Link
                to="/services"
                className="mt-3 inline-flex items-center justify-center rounded-full border border-lightstone text-charcoal hover:border-terracotta text-sm font-semibold px-4 py-2 transition"
              >
                All services
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
