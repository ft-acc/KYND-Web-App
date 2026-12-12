import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, CalendarClock, MessageCircle, ShieldCheck, Sparkles } from 'lucide-react'
import { useCart } from '../context/CartContext'
import { serviceImageUrl } from '../lib/api'
import {
  campaignWindowLabel,
  fetchBundle,
  formatSgd,
  occasionLabel,
  priceBundle,
} from '../lib/bundles'
import { slugify } from '../lib/catalogCategories'
import Seo from '../components/Seo'
import OptimizedImage from '../components/OptimizedImage'
import SingaporeNotice from '../components/SingaporeNotice'
import BundleServicePicker from '../components/bundles/BundleServicePicker'
import BundleAddonSuggestions from '../components/bundles/BundleAddonSuggestions'
import BundleSummaryBar from '../components/bundles/BundleSummaryBar'

// Required slots are ticked for the customer; optional slots start empty so the
// page never presumes a bigger booking than they asked for. A subcategory-only
// slot defaults to its cheapest priced variant, not whichever sorts first.
function initialSelection(items = []) {
  const next = {}
  for (const item of items) {
    const options = Array.isArray(item.options) ? item.options : []
    const priced = options.filter((o) => o.unitPrice !== null && o.unitPrice !== undefined)
    const cheapest = priced.length
      ? priced.reduce((a, b) => (Number(b.unitPrice) < Number(a.unitPrice) ? b : a))
      : null
    const catalogId = item.catalogId || cheapest?.catalogId || options[0]?.catalogId || null
    next[item.id] = {
      checked: Boolean(item.isRequired),
      qty: item.defaultQty || 1,
      catalogId,
    }
  }
  return next
}

export default function BundleDetail() {
  const { slug } = useParams()
  const navigate = useNavigate()
  const { addItem } = useCart()

  const [bundle, setBundle] = useState(null)
  const [status, setStatus] = useState('loading')
  const [selection, setSelection] = useState({})
  const [addonIds, setAddonIds] = useState([])
  const [priced, setPriced] = useState(null)
  const [pricing, setPricing] = useState(false)
  const [priceError, setPriceError] = useState('')
  const [handoffNotice, setHandoffNotice] = useState('')

  useEffect(() => {
    let alive = true
    setStatus('loading')
    setBundle(null)
    setPriced(null)
    setAddonIds([])
    setPriceError('')
    fetchBundle(slug)
      .then((data) => {
        if (!alive) return
        if (!data) {
          setStatus('missing')
          return
        }
        setBundle(data)
        setSelection(initialSelection(data.items))
        setStatus('ready')
      })
      .catch(() => {
        if (alive) setStatus('error')
      })
    return () => {
      alive = false
    }
  }, [slug])

  const chosenItems = useMemo(() => {
    if (!bundle) return []
    return bundle.items
      .map((item) => {
        const chosen = selection[item.id] || {}
        if (!chosen.checked || !chosen.catalogId) return null
        return { catalogId: chosen.catalogId, qty: chosen.qty || 1 }
      })
      .filter(Boolean)
  }, [bundle, selection])

  const chosenAddOns = useMemo(() => {
    if (!bundle) return []
    return bundle.suggestions
      .filter((s) => addonIds.includes(s.id))
      .map((s) =>
        s.addonId
          ? { id: s.addonId, source: 'addon' }
          : s.catalogId
            ? { id: s.catalogId, source: 'service' }
            : null
      )
      .filter(Boolean)
  }, [bundle, addonIds])

  const signature = useMemo(
    () => JSON.stringify({ items: chosenItems, addOns: chosenAddOns }),
    [chosenItems, chosenAddOns]
  )

  // Re-price on the server whenever the selection settles. Debounced so a qty
  // stepper held down does not fire a request per click.
  useEffect(() => {
    if (!bundle || !chosenItems.length) {
      setPriced(null)
      setPriceError('')
      return
    }
    let alive = true
    setPricing(true)
    const timer = setTimeout(() => {
      priceBundle(bundle.slug, {
        items: chosenItems,
        addOns: chosenAddOns,
        campaignCode: bundle.campaign?.status === 'live' ? bundle.campaign.code : null,
      })
        .then((data) => {
          if (!alive) return
          setPriced(data)
          setPriceError('')
        })
        .catch((err) => {
          if (!alive) return
          setPriced(null)
          setPriceError(err.message || 'Unable to price this bundle right now.')
        })
        .finally(() => {
          if (alive) setPricing(false)
        })
    }, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle, signature])

  const fallbackTotal = useMemo(() => {
    if (!bundle) return 0
    let total = 0
    for (const item of bundle.items) {
      const chosen = selection[item.id] || {}
      if (!chosen.checked) continue
      const options = item.options || []
      const unit = options.length
        ? (options.find((o) => o.catalogId === chosen.catalogId)?.unitPrice ?? item.unitPrice)
        : item.unitPrice
      if (unit === null || unit === undefined) continue
      total += unit * (chosen.qty || 1)
    }
    for (const suggestion of bundle.suggestions || []) {
      if (!addonIds.includes(suggestion.id)) continue
      if (suggestion.price !== null && suggestion.price !== undefined) total += suggestion.price
    }
    // Two-decimal money, matching the server's roundMoney, so the pre-quote
    // estimate never drifts by a cent from the priced figure.
    return Math.round(total * 100) / 100
  }, [bundle, selection, addonIds])

  const toggleItem = (itemId) => {
    setSelection((prev) => {
      const current = prev[itemId] || {}
      return { ...prev, [itemId]: { ...current, checked: !current.checked } }
    })
  }

  const setQty = (itemId, qty) => {
    setSelection((prev) => {
      const current = prev[itemId] || {}
      return { ...prev, [itemId]: { ...current, qty } }
    })
  }

  const setVariant = (itemId, catalogId) => {
    setSelection((prev) => {
      const current = prev[itemId] || {}
      return { ...prev, [itemId]: { ...current, catalogId } }
    })
  }

  const toggleAddon = (suggestionId) => {
    setAddonIds((prev) =>
      prev.includes(suggestionId) ? prev.filter((id) => id !== suggestionId) : [...prev, suggestionId]
    )
  }

  const continueToCart = () => {
    if (!bundle || !chosenItems.length) return
    const lines = []
    const unpriced = []
    for (const item of bundle.items) {
      const chosen = selection[item.id] || {}
      if (!chosen.checked) continue
      const options = item.options || []
      const option = options.find((o) => o.catalogId === chosen.catalogId)
      const unit = options.length ? (option?.unitPrice ?? item.unitPrice) : item.unitPrice
      const name = option?.name || item.name || item.label
      if (!chosen.catalogId || unit === null || unit === undefined) {
        // Quote-only slots have no price to charge, so they cannot become a cart
        // line. Say so instead of silently dropping them from the total.
        unpriced.push(name || item.label || 'One service')
        continue
      }
      lines.push({
        slug: slugify(name),
        name,
        img: serviceImageUrl(option?.img || item.img),
        price: unit,
        duration: option?.duration || item.duration,
        catalogId: chosen.catalogId,
        qty: chosen.qty || 1,
      })
    }
    if (unpriced.length) {
      setHandoffNotice(
        `${unpriced.join(' and ')} ${unpriced.length === 1 ? 'is' : 'are'} priced after a consultation. Ask us to plan it, or untick to continue without it.`
      )
      return
    }
    setHandoffNotice('')
    for (const line of lines) {
      const { qty, ...service } = line
      addItem(service, qty)
    }
    // The cart and checkout still work from plain service lines; the bundle
    // identity (plus the ticked add-ons, which have no cart line) is kept here so
    // checkout can attach the bundle discount and fee without re-picking.
    const draftAddOns = (bundle.suggestions || [])
      .filter((s) => addonIds.includes(s.id))
      .map((s) => (s.addonId
        ? { id: s.addonId, source: 'addon' }
        : { id: s.catalogId, source: 'service' }))
      .filter((a) => Number.isFinite(Number(a.id)) && Number(a.id) > 0)
    try {
      sessionStorage.setItem(
        'kynd.bundleDraft',
        JSON.stringify({
          bundleSlug: bundle.slug,
          bundleName: bundle.name,
          campaignCode: bundle.campaign?.status === 'live' ? bundle.campaign.code : null,
          addOns: draftAddOns,
        })
      )
    } catch {
      // Private mode: the cart still works, only the bundle badge is lost.
    }
    navigate('/cart')
  }

  if (status === 'loading') {
    return (
      <section className="pt-32 md:pt-36 pb-24">
        <div className="max-w-3xl mx-auto px-6" role="status" aria-live="polite">
          <div className="h-6 w-32 rounded-full bg-warmlinen animate-pulse" />
          <div className="mt-4 h-12 w-3/4 rounded-2xl bg-warmlinen animate-pulse" />
          <div className="mt-3 h-4 w-1/2 rounded-full bg-warmlinen animate-pulse" />
          <div className="mt-8 space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-24 rounded-2xl bg-warmlinen animate-pulse" />
            ))}
          </div>
        </div>
      </section>
    )
  }

  if (status === 'missing' || status === 'error') {
    return (
      <section className="pt-32 md:pt-36 pb-24">
        <div className="max-w-xl mx-auto px-6 text-center">
          <h1 className="font-heading text-3xl font-extrabold text-charcoal">
            {status === 'missing' ? 'This bundle is not available' : 'We could not load this bundle'}
          </h1>
          <p className="mt-3 text-warmgrey">
            {status === 'missing'
              ? 'It may have been retired. Browse the occasions we plan for today.'
              : 'Check your connection and try again in a moment.'}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              to="/help"
              className="inline-flex items-center justify-center rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold px-6 py-3"
            >
              Browse occasions
            </Link>
            <Link
              to="/services"
              className="inline-flex items-center justify-center rounded-full border border-lightstone hover:border-terracotta text-charcoal font-semibold px-6 py-3"
            >
              All services
            </Link>
          </div>
        </div>
      </section>
    )
  }

  const windowLabel = campaignWindowLabel(bundle.campaign)
  const count = chosenItems.length
  const subtotal = priced ? priced.subtotal : fallbackTotal
  const bundleDiscount = priced
    ? Number(priced.bundleDiscount || 0) + Number(priced.campaignDiscount || 0)
    : 0
  const fee = priced ? priced.bookingFee : 0
  const total = priced ? priced.total : fallbackTotal

  return (
    <>
      <Seo
        title={`${bundle.name} — Kynd`}
        description={bundle.tagline || bundle.description || 'Trusted help for life\u2019s moments.'}
        path={`/bundles/${bundle.slug}`}
        image={bundle.heroImage || undefined}
      />

      <section className="pt-28 md:pt-32 pb-44 md:pb-40">
        <div className="max-w-5xl mx-auto px-6">
          <Link
            to="/help"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-terracotta hover:text-charcoal transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> All occasions
          </Link>

          <div className="mt-4 grid gap-6 md:grid-cols-[1.15fr_0.85fr] items-center rounded-3xl bg-warmlinen p-6 md:p-8">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/70 text-charcoal text-[11px] font-semibold uppercase tracking-wider px-3 py-1">
                <Sparkles className="w-3.5 h-3.5 text-terracotta" />
                {occasionLabel(bundle.occasion)}
              </span>
              <h1 className="font-heading mt-3 text-3xl md:text-4xl font-extrabold text-charcoal">
                {bundle.name}
              </h1>
              {bundle.tagline && <p className="mt-2 text-warmgrey">{bundle.tagline}</p>}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {bundle.fromPrice !== null && (
                  <span className="rounded-full bg-white text-charcoal text-sm font-bold px-3 py-1.5">
                    From {formatSgd(bundle.fromPrice)}
                  </span>
                )}
                {bundle.discountPct > 0 && (
                  <span className="rounded-full bg-terracotta text-white text-xs font-semibold px-3 py-1.5">
                    {bundle.discountPct}% bundle discount
                  </span>
                )}
                {windowLabel && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white text-charcoal text-xs font-semibold px-3 py-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-terracotta" />
                    {windowLabel}
                  </span>
                )}
              </div>

              {bundle.description && (
                <p className="mt-4 text-sm text-warmgrey leading-relaxed">{bundle.description}</p>
              )}
            </div>

            {bundle.heroImage && (
              <OptimizedImage
                src={serviceImageUrl(bundle.heroImage)}
                alt={bundle.name}
                className="w-full h-52 md:h-64 rounded-2xl object-cover bg-white"
                loading="eager"
              />
            )}
          </div>

          <SingaporeNotice className="mt-4" />

          <div className="mt-8 grid gap-8 lg:grid-cols-[1.6fr_1fr] items-start">
            <div>
              <h2 className="font-heading text-xl md:text-2xl font-extrabold text-charcoal">
                What&rsquo;s included
              </h2>
              <p className="mt-1 text-sm text-warmgrey">
                Tick the services you want. Leave the rest for later &mdash; we confirm the date with you at
                checkout.
              </p>

              <div className="mt-4">
                <BundleServicePicker
                  items={bundle.items}
                  selection={selection}
                  onToggle={toggleItem}
                  onQty={setQty}
                  onVariant={setVariant}
                />
              </div>

              <div className="mt-4">
                <BundleAddonSuggestions
                  suggestions={bundle.suggestions}
                  selected={addonIds}
                  onToggle={toggleAddon}
                />
              </div>

              {priceError && (
                <p role="alert" className="mt-4 rounded-xl bg-accent-50 text-accent-700 text-sm px-3 py-2">
                  {priceError}
                </p>
              )}
            </div>

            <aside className="space-y-4 lg:sticky lg:top-28">
              <div className="rounded-2xl border border-lightstone bg-white p-4">
                <h2 className="font-heading text-sm font-bold text-charcoal">Your total</h2>
                <dl className="mt-3 space-y-1.5 text-sm">
                  <div className="flex items-center justify-between gap-3 text-warmgrey">
                    <dt>Services</dt>
                    <dd className="text-charcoal font-medium">{formatSgd(subtotal)}</dd>
                  </div>
                  {bundleDiscount > 0 && (
                    <div className="flex items-center justify-between gap-3 text-sage">
                      <dt>Bundle discount</dt>
                      <dd className="font-medium">&minus;{formatSgd(bundleDiscount)}</dd>
                    </div>
                  )}
                  {fee > 0 && (
                    <div className="flex items-center justify-between gap-3 text-warmgrey">
                      <dt>Booking fee</dt>
                      <dd className="text-charcoal font-medium">{formatSgd(fee)}</dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3 border-t border-lightstone pt-2 text-charcoal font-bold">
                    <dt>Total</dt>
                    <dd>{formatSgd(total)}</dd>
                  </div>
                </dl>
                <p className="mt-2 text-[11px] text-warmgrey">
                  {bundle.discountPct > 0 && count < bundle.minServices
                    ? `Add ${bundle.minServices - count} more service${bundle.minServices - count === 1 ? '' : 's'} to unlock the ${bundle.discountPct}% bundle discount.`
                    : 'The final price is confirmed at checkout.'}
                </p>
              </div>

              <div className="rounded-2xl bg-warmlinen p-4">
                <h2 className="flex items-center gap-2 font-heading text-sm font-bold text-charcoal">
                  <ShieldCheck className="w-4 h-4 text-terracotta" /> What you can count on
                </h2>
                <ul className="mt-2 space-y-1.5 text-xs text-warmgrey">
                  <li>Background-checked, vetted helpers</li>
                  <li>Insured visits, reschedule up to 24 hours before</li>
                  <li>Support on WhatsApp while the visit is running</li>
                </ul>
              </div>

              <div className="rounded-2xl border border-lightstone p-4">
                <h2 className="flex items-center gap-2 font-heading text-sm font-bold text-charcoal">
                  <MessageCircle className="w-4 h-4 text-terracotta" /> Rather have us plan it?
                </h2>
                <p className="mt-1 text-xs text-warmgrey">
                  Tell us the occasion and we will put the plan together for you.
                </p>
                <Link
                  to="/support"
                  className="mt-3 inline-flex items-center justify-center rounded-full border border-terracotta text-terracotta hover:bg-terracotta hover:text-white text-xs font-semibold px-4 py-2 transition"
                >
                  Talk to us
                </Link>
              </div>
            </aside>
          </div>
        </div>
      </section>

      <BundleSummaryBar
        priced={priced}
        fallbackTotal={fallbackTotal}
        count={count}
        pending={pricing}
        onContinue={continueToCart}
        notice={handoffNotice}
      />
    </>
  )
}
