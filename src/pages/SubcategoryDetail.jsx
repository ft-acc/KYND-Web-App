import { useState, useEffect, useMemo } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import {
  ChevronLeft,
  Image as ImageIcon,
  Check,
  MessageCircle,
  Plus,
  Minus,
  Sparkles,
  Calendar,
  SlidersHorizontal,
  ArrowRight,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { API_BASE, serviceImageUrl } from '../lib/api'
import { iconForService } from '../lib/serviceIcon'
import { slugify } from '../lib/catalogCategories'
import { fetchCatalogServices } from '../lib/catalogServices'
import { OFFERS } from '../lib/offers'
import { saveBookingResume } from '../lib/bookingResume'
import Seo from '../components/Seo'
import OptimizedImage from '../components/OptimizedImage'
import DateTimePicker from '../components/DateTimePicker'
import { breadcrumbSchema } from '../lib/schema'

const DEFAULT_HOME_SIZES = [
  { label: 'Studio / 1BR', hours: 2 },
  { label: '2BR', hours: 3 },
  { label: '3BR', hours: 4 },
  { label: '4BR+', hours: 5 },
]

function parseHours(text = '') {
  const m = String(text).match(/(\d+(?:\.\d+)?)\s*(?:hr|hour)/i)
  return m ? Number(m[1]) : null
}

function qtyLabelFor(familyName = '', category = '') {
  const t = `${familyName} ${category}`.toLowerCase()
  if (t.includes('clean')) return 'Cleaners'
  if (t.includes('chef') || t.includes('cook')) return 'Chefs'
  if (t.includes('baby') || t.includes('sitter') || t.includes('nanny')) return 'Babysitters'
  if (t.includes('massage') || t.includes('facial') || t.includes('beauty') || t.includes('nail')) return 'Guests / Sessions'
  return 'Quantity'
}

function isCleaningFamily(family) {
  return /cleaning/i.test(family.category || '') && !/office|aircon|\bac\b/i.test(family.name || '')
}

function minDateTimeLocal() {
  const d = new Date(Date.now() + 2 * 60 * 60 * 1000)
  const tz = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - tz).toISOString().slice(0, 16)
}

function CoreServiceCard({ family, selected, onToggle }) {
  const Icon = iconForService(family.name)
  const [imgFailed, setImgFailed] = useState(false)
  const showImage = family.img && !imgFailed

  return (
    <button
      type="button"
      onClick={onToggle}
      className={`group relative flex flex-col rounded-3xl bg-white border overflow-hidden text-left transition ${
        selected
          ? 'border-terracotta ring-2 ring-terracotta/25 shadow-soft'
          : 'border-lightstone hover:shadow-soft hover:border-terracotta/40'
      }`}
    >
      <div className="relative aspect-[3/2] overflow-hidden bg-warmlinen grid place-items-center">
        {showImage ? (
          <OptimizedImage
            src={family.img}
            alt={family.name}
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center group-hover:scale-[1.06] transition duration-300"
          />
        ) : (
          <Icon className="w-10 h-10 sm:w-12 sm:h-12 text-terracotta group-hover:scale-[1.08] transition duration-300" strokeWidth={1.5} />
        )}
        <div
          className={`absolute top-3 right-3 px-2.5 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 transition ${
            selected
              ? 'bg-terracotta text-white shadow-sm'
              : 'bg-white/90 text-charcoal border border-lightstone'
          }`}
        >
          {selected ? <><Check className="w-3.5 h-3.5" strokeWidth={3} /> Included</> : <><Plus className="w-3.5 h-3.5" /> Add</>}
        </div>
      </div>
      <div className="p-4 flex flex-col flex-1">
        <h3 className="font-heading text-base font-bold text-charcoal leading-snug">{family.name}</h3>
        {family.category && <p className="mt-0.5 text-xs text-warmgrey">{family.category}</p>}
        <div className="mt-auto pt-3 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-charcoal">
            {family.minPrice != null ? `from S$${Math.round(family.minPrice)}` : 'Custom quote'}
          </span>
          <span className="text-[11px] font-medium text-warmgrey">
            {family.variants.length > 1 ? `${family.variants.length} options` : 'Customisable'}
          </span>
        </div>
      </div>
    </button>
  )
}

function CustomizerRow({ family, config, onChange, onRemove }) {
  const Icon = iconForService(family.name)
  const activeVariant = family.variants.find((v) => v.id === config.variantId) || family.variants[0]
  const cleaning = isCleaningFamily(family)
  const homeSizes = activeVariant?.homeSizes?.length ? activeVariant.homeSizes : DEFAULT_HOME_SIZES
  const unitPrice = Number(activeVariant?.price || 0)
  const lineTotal = unitPrice * (config.qty || 1)
  const qLabel = qtyLabelFor(family.name, family.category)

  const pickHomeSize = (size) => {
    const targetHrs = Number(size.hours)
    let best = family.variants[0]
    let bestDiff = Infinity
    for (const v of family.variants) {
      const h = parseHours(v.duration || v.name)
      if (h != null && Math.abs(h - targetHrs) < bestDiff) {
        bestDiff = Math.abs(h - targetHrs)
        best = v
      }
    }
    onChange({
      ...config,
      homeSize: size.label,
      variantId: best?.id ?? config.variantId,
    })
  }

  return (
    <div className="rounded-3xl bg-white border border-lightstone p-4 sm:p-5 space-y-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-accent-50 text-terracotta grid place-items-center shrink-0">
            <Icon className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h3 className="font-heading text-base font-bold text-charcoal truncate">{family.name}</h3>
            <p className="text-xs text-warmgrey">{family.category || 'Core service'}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <div className="text-right">
            <div className="text-sm font-bold text-charcoal">
              {unitPrice > 0 ? `S$${lineTotal.toFixed(0)}` : 'Quote'}
            </div>
            {config.qty > 1 && unitPrice > 0 && (
              <div className="text-[11px] text-warmgrey">S${unitPrice} × {config.qty}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onRemove}
            className="text-xs font-semibold text-warmgrey hover:text-red-600 transition"
          >
            Remove
          </button>
        </div>
      </div>

      {/* Optional home size suggestion for cleaning */}
      {cleaning && family.variants.length > 1 && (
        <div>
          <div className="text-xs font-semibold text-charcoal mb-2">
            Home size <span className="font-normal text-warmgrey">(optional — suggests duration)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {homeSizes.map((sz) => {
              const active = config.homeSize === sz.label
              return (
                <button
                  key={sz.label}
                  type="button"
                  onClick={() => pickHomeSize(sz)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition ${
                    active
                      ? 'bg-charcoal text-white border-charcoal'
                      : 'bg-warmlinen/60 text-charcoal border-lightstone hover:border-terracotta'
                  }`}
                >
                  {sz.label}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Option / variant selector — never assume the size or type */}
      {family.variants.length > 1 && (
        <div>
          <div className="text-xs font-semibold text-charcoal mb-2">Choose option</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {family.variants.map((v) => {
              const active = v.id === activeVariant?.id
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onChange({ ...config, variantId: v.id })}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition ${
                    active
                      ? 'border-terracotta bg-accent-50 ring-1 ring-terracotta/30'
                      : 'border-lightstone bg-white hover:border-terracotta/50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-charcoal truncate">{v.name}</div>
                    {v.duration && v.duration !== 'Variable' && (
                      <div className="text-[11px] text-warmgrey">{v.duration}</div>
                    )}
                  </div>
                  <span className="shrink-0 text-xs sm:text-sm font-bold text-charcoal">
                    {v.price != null ? `S$${Math.round(v.price)}` : 'Quote'}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Quantity / headcount stepper + optional notes */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-lightstone/70">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-charcoal">{qLabel}</span>
          <div className="inline-flex items-center rounded-full border border-lightstone bg-warmlinen/50">
            <button
              type="button"
              onClick={() => onChange({ ...config, qty: Math.max(1, (config.qty || 1) - 1) })}
              disabled={(config.qty || 1) <= 1}
              aria-label={`Decrease ${qLabel}`}
              className="w-8 h-8 grid place-items-center text-charcoal hover:text-terracotta disabled:opacity-40"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-7 text-center text-sm font-bold text-charcoal">{config.qty || 1}</span>
            <button
              type="button"
              onClick={() => onChange({ ...config, qty: Math.min(10, (config.qty || 1) + 1) })}
              disabled={(config.qty || 1) >= 10}
              aria-label={`Increase ${qLabel}`}
              className="w-8 h-8 grid place-items-center text-charcoal hover:text-terracotta disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <input
          type="text"
          value={config.note || ''}
          onChange={(e) => onChange({ ...config, note: e.target.value.slice(0, 120) })}
          placeholder={`Optional note for ${family.name.toLowerCase()}…`}
          className="flex-1 min-w-[200px] rounded-xl border border-lightstone bg-white px-3 py-2 text-xs text-charcoal placeholder:text-warmgrey/70 focus:outline-none focus:border-terracotta"
        />
      </div>
    </div>
  )
}

function NoneOfTheseCard({ selected, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`group w-full flex items-center gap-4 rounded-3xl p-4 text-left transition ${
        selected
          ? 'bg-accent-50 border-terracotta ring-1 ring-terracotta/30'
          : 'bg-white border-lightstone hover:border-terracotta/40'
      } border`}
    >
      <div className="w-10 h-10 rounded-full bg-warmlinen grid place-items-center shrink-0">
        <MessageCircle className="w-5 h-5 text-terracotta" strokeWidth={1.5} />
      </div>
      <div className="flex-1 min-w-0">
        <h3 className="text-sm font-bold text-charcoal">Need something custom? Tell us</h3>
        <p className="text-xs text-warmgrey">Describe your event or home setup and our team will tailor a package for you.</p>
      </div>
      <div
        className={`w-6 h-6 rounded-md border-2 grid place-items-center shrink-0 transition ${
          selected ? 'bg-terracotta border-terracotta text-white' : 'bg-white border-charcoal/20'
        }`}
      >
        {selected && <Check className="w-4 h-4" strokeWidth={3} />}
      </div>
    </button>
  )
}

export default function SubcategoryDetail() {
  const { slug } = useParams()
  const navigate = useNavigate()
  const [subcategory, setSubcategory] = useState(null)
  const [catalog, setCatalog] = useState([])
  const [loading, setLoading] = useState(true)
  const [selectedConfigs, setSelectedConfigs] = useState({})
  const [extraFamilyKeys, setExtraFamilyKeys] = useState([])
  const [showMorePicker, setShowMorePicker] = useState(false)
  const [otherSelected, setOtherSelected] = useState(false)
  const [schedule, setSchedule] = useState('scheduled')
  const [scheduledAt, setScheduledAt] = useState(() => minDateTimeLocal())
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetch(`${API_BASE}/service-subcategories/${slug}`).then((r) => r.json()).catch(() => ({})),
      fetchCatalogServices().catch(() => []),
    ]).then(([subRes, catalogList]) => {
      if (cancelled) return
      if (subRes?.data) setSubcategory(subRes.data)
      setCatalog(Array.isArray(catalogList) ? catalogList.filter((s) => !s.isAddon) : [])
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [slug])

  // Build core service families from the full catalog, keyed by subcategoryId (or service slug).
  const allFamilies = useMemo(() => {
    const byKey = new Map()
    for (const s of catalog) {
      if (s.price == null) continue
      const key = s.subcategoryId ? `sub:${s.subcategoryId}` : `svc:${s.id}`
      const rawName = s.subcategory || s.name
      const displayName =
        rawName.trim().toLowerCase() === 'general package' && /cleaning/i.test(s.category || '')
          ? 'General Home Cleaning'
          : rawName
      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          name: displayName,
          category: s.category || '',
          img: s.groupImg || s.img || s.heroImg || null,
          variants: [],
          minPrice: s.price,
        })
      }
      const fam = byKey.get(key)
      fam.variants.push(s)
      if (s.price != null && (fam.minPrice == null || s.price < fam.minPrice)) {
        fam.minPrice = s.price
      }
    }
    for (const fam of byKey.values()) {
      fam.variants.sort((a, b) => Number(a.price || 0) - Number(b.price || 0))
    }
    return [...byKey.values()]
  }, [catalog])

  // Resolve the curated core services for this Help Moment / Package without assuming sizes.
  const curatedFamilies = useMemo(() => {
    if (!subcategory?.services?.length) return []
    const famBySubId = new Map(allFamilies.map((f) => [f.key, f]))
    const byServiceId = new Map(catalog.map((s) => [String(s.id), s]))
    const byServiceName = new Map(catalog.map((s) => [s.name.trim().toLowerCase(), s]))
    const picked = []
    const seen = new Set()

    for (const raw of subcategory.services) {
      const catSvc =
        byServiceId.get(String(raw.id)) ||
        byServiceName.get(String(raw.name || '').trim().toLowerCase())
      if (catSvc) {
        const key = catSvc.subcategoryId ? `sub:${catSvc.subcategoryId}` : `svc:${catSvc.id}`
        const fam = famBySubId.get(key)
        if (fam && !seen.has(fam.key)) {
          seen.add(fam.key)
          picked.push(fam)
          continue
        }
      }
      // Fallback if the linked service isn't in the active catalog list
      const fallbackKey = `moment:${raw.id}`
      if (!seen.has(fallbackKey)) {
        seen.add(fallbackKey)
        const priceNum = Number(String(raw.pricingFrom || '').replace(/[^0-9.]/g, '')) || 0
        picked.push({
          key: fallbackKey,
          name: raw.name,
          category: raw.category || '',
          img: raw.image ? serviceImageUrl(raw.image) : null,
          minPrice: priceNum || null,
          variants: [{
            id: raw.id,
            catalogId: raw.id,
            slug: slugify(raw.name),
            name: raw.name,
            price: priceNum,
            duration: raw.duration || 'Variable',
            img: raw.image ? serviceImageUrl(raw.image) : null,
          }],
        })
      }
    }
    return picked
  }, [subcategory, allFamilies, catalog])

  const displayedFamilies = useMemo(() => {
    const map = new Map(curatedFamilies.map((f) => [f.key, f]))
    for (const k of extraFamilyKeys) {
      const extra = allFamilies.find((f) => f.key === k)
      if (extra && !map.has(extra.key)) map.set(extra.key, extra)
    }
    return [...map.values()]
  }, [curatedFamilies, extraFamilyKeys, allFamilies])

  const moreFamilies = useMemo(() => {
    const shown = new Set(displayedFamilies.map((f) => f.key))
    return allFamilies.filter((f) => !shown.has(f.key))
  }, [displayedFamilies, allFamilies])

  const toggleFamily = (family) => {
    setError('')
    setOtherSelected(false)
    setSelectedConfigs((prev) => {
      if (prev[family.key]) {
        const next = { ...prev }
        delete next[family.key]
        return next
      }
      return {
        ...prev,
        [family.key]: {
          variantId: family.variants[0]?.id,
          qty: 1,
          homeSize: '',
          note: '',
        },
      }
    })
  }

  const updateConfig = (familyKey, nextCfg) => {
    setSelectedConfigs((prev) => ({ ...prev, [familyKey]: nextCfg }))
  }

  const removeFamily = (familyKey) => {
    setSelectedConfigs((prev) => {
      const next = { ...prev }
      delete next[familyKey]
      return next
    })
  }

  const selectedEntries = displayedFamilies
    .filter((f) => selectedConfigs[f.key])
    .map((f) => {
      const cfg = selectedConfigs[f.key]
      const variant = f.variants.find((v) => v.id === cfg.variantId) || f.variants[0]
      return { family: f, config: cfg, variant }
    })

  const selectedCount = selectedEntries.length
  const subtotal = selectedEntries.reduce(
    (sum, e) => sum + Number(e.variant?.price || 0) * (e.config.qty || 1),
    0
  )
  const bundlePct = Number(subcategory?.bundleDiscountPct) > 0 ? Number(subcategory.bundleDiscountPct) : 15
  const bundleEligible = selectedCount >= 3
  const bundleDiscount = bundleEligible ? Math.round(subtotal * (bundlePct / 100)) : 0
  const estimatedTotal = Math.max(0, subtotal - bundleDiscount)
  const canContinue = selectedCount > 0 || otherSelected

  useEffect(() => {
    if (!subcategory || selectedCount === 0) return
    saveBookingResume({
      path: `/help/${slug}`,
      serviceName: `${subcategory.title} (${selectedCount} ${selectedCount === 1 ? 'service' : 'services'})`,
      img: subcategory.image ? serviceImageUrl(subcategory.image) : null,
      scheduleLabel: bundleEligible ? `Custom package · ${bundlePct}% bundle savings` : 'Custom package',
      price: estimatedTotal,
    })
  }, [subcategory, slug, selectedCount, bundleEligible, bundlePct, estimatedTotal])

  const onContinue = () => {
    if (otherSelected && selectedCount === 0) {
      const body = `Package request: ${subcategory.title}\n\nPlease tell us what services, dates, and headcount you need:\n\n`
      window.location.href = `mailto:hello@kynd.sg?subject=${encodeURIComponent('Custom package request: ' + subcategory.title)}&body=${encodeURIComponent(body)}`
      return
    }
    if (selectedCount === 0) return
    if (schedule === 'scheduled' && !scheduledAt) {
      setError('Please pick a date & time for your package.')
      return
    }

    const checkoutItems = selectedEntries.map(({ family, config, variant }) => ({
      catalogId: variant.catalogId || variant.id,
      slug: variant.slug || slugify(variant.name),
      name: variant.name,
      img: variant.img || family.img || null,
      priceFrom: Number(variant.price || 0),
      duration: variant.duration || 'Variable',
      qty: config.qty || 1,
    }))

    const noteLines = [
      `Custom package: ${subcategory.title}`,
      ...selectedEntries
        .filter((e) => e.config.note?.trim() || e.config.homeSize)
        .map((e) => {
          const bits = [
            e.config.homeSize ? `Size: ${e.config.homeSize}` : '',
            e.config.note?.trim() || '',
          ].filter(Boolean)
          return `${e.family.name}: ${bits.join(' — ')}`
        }),
    ]

    const bundleOffer = bundleEligible
      ? OFFERS.find((o) => o.id === 'bundle') || { id: 'bundle', title: '15% Bundle Discount' }
      : null

    navigate('/checkout', {
      state: {
        items: checkoutItems,
        schedule,
        scheduledAt: schedule === 'scheduled' ? new Date(scheduledAt).toISOString() : '',
        notes: noteLines.join('\n').slice(0, 500),
        offer: bundleOffer,
      },
    })
  }

  if (loading) {
    return (
      <section className="bg-warmlinen min-h-screen pb-20 pt-32">
        <div className="max-w-5xl mx-auto px-6 text-center text-warmgrey">
          Loading package builder...
        </div>
      </section>
    )
  }

  if (!subcategory) {
    return (
      <section className="bg-warmlinen min-h-screen pb-20 pt-32">
        <div className="max-w-5xl mx-auto px-6 text-center text-warmgrey">
          Package not found.
        </div>
      </section>
    )
  }

  return (
    <section className="bg-warmlinen min-h-screen pb-36 md:pb-28">
      <Seo
        title={`${subcategory.title} — Custom Package`}
        description={`${subcategory.label}: ${subcategory.title}. Pick the core services you want and customise every detail to fit your home and guests.`}
        path={`/help/${slug}`}
        image={subcategory.image ? serviceImageUrl(subcategory.image) : undefined}
        jsonLd={breadcrumbSchema([
          { name: 'Home', path: '/' },
          { name: subcategory.title, path: `/help/${slug}` },
        ])}
      />

      <div className="relative w-full aspect-[4/3] sm:aspect-[3/2] max-h-[52vh] overflow-hidden bg-lightstone">
        {subcategory.image ? (
          <OptimizedImage
            src={serviceImageUrl(subcategory.image)}
            alt={subcategory.title}
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
        ) : (
          <div className="absolute inset-0 grid place-items-center text-warmgrey">
            <ImageIcon className="w-16 h-16" strokeWidth={1.5} />
          </div>
        )}
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="absolute top-4 left-4 w-10 h-10 rounded-full bg-white/90 text-charcoal grid place-items-center shadow-soft hover:bg-white transition"
          aria-label="Back"
        >
          <ChevronLeft className="w-5 h-5" strokeWidth={2} />
        </button>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-accent-50 border border-terracotta/30 px-3 py-1 text-xs font-semibold text-terracotta">
          <Sparkles className="w-3.5 h-3.5" />
          Build your own package · No fixed assumptions
        </div>
        <h1 className="font-heading text-2xl sm:text-3xl md:text-4xl font-extrabold text-charcoal mt-2">
          {subcategory.title}
        </h1>
        <p className="mt-1.5 text-sm text-warmgrey max-w-2xl">
          Start with the core services you need, then customise the home size, duration, variant, and number of Field Agents for each one. Pick 3 or more services to unlock 15% bundle savings.
        </p>

        {/* Step 1: Pick core services */}
        <div className="mt-8">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-lg font-bold text-charcoal">
              1. Choose your core services
            </h2>
            {selectedCount > 0 && (
              <span className="text-xs font-semibold text-terracotta">
                {selectedCount} selected{bundleEligible ? ' · 15% bundle off' : ` · add ${3 - selectedCount} more for 15% off`}
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {displayedFamilies.map((family) => (
              <CoreServiceCard
                key={family.key}
                family={family}
                selected={Boolean(selectedConfigs[family.key])}
                onToggle={() => toggleFamily(family)}
              />
            ))}
          </div>

          {displayedFamilies.length === 0 && (
            <p className="mt-4 text-sm text-warmgrey">
              No preset services linked yet — add any services below or tell us what you need.
            </p>
          )}

          {/* Add more services from the full catalog */}
          {moreFamilies.length > 0 && (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => setShowMorePicker((v) => !v)}
                className="inline-flex items-center gap-2 rounded-full bg-white border border-lightstone hover:border-terracotta px-4 py-2 text-xs font-semibold text-charcoal transition"
              >
                <Plus className="w-3.5 h-3.5 text-terracotta" />
                Add more services to this package
                {showMorePicker ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
              {showMorePicker && (
                <div className="mt-3 flex flex-wrap gap-2 rounded-2xl bg-white border border-lightstone p-4">
                  {moreFamilies.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => {
                        setExtraFamilyKeys((prev) => [...prev, f.key])
                        toggleFamily(f)
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-warmlinen hover:bg-accent-50 border border-lightstone hover:border-terracotta px-3 py-1.5 text-xs font-semibold text-charcoal transition"
                    >
                      <Plus className="w-3 h-3 text-terracotta" />
                      {f.name}
                      {f.minPrice != null && <span className="text-warmgrey font-normal">· from S${Math.round(f.minPrice)}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Step 2: Customise each selected service */}
        {selectedEntries.length > 0 && (
          <div className="mt-10">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-terracotta" />
              <h2 className="font-heading text-lg font-bold text-charcoal">
                2. Customise each service
              </h2>
            </div>
            <p className="mt-1 text-xs text-warmgrey">
              Pick the exact duration, variant, and number of Field Agents for each service in your package.
            </p>
            <div className="mt-4 space-y-4">
              {selectedEntries.map(({ family, config }) => (
                <CustomizerRow
                  key={family.key}
                  family={family}
                  config={config}
                  onChange={(nextCfg) => updateConfig(family.key, nextCfg)}
                  onRemove={() => removeFamily(family.key)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Step 3: When */}
        {selectedEntries.length > 0 && (
          <div className="mt-10 rounded-3xl bg-white border border-lightstone p-5">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-terracotta" />
              <h2 className="font-heading text-lg font-bold text-charcoal">
                3. When do you need this package?
              </h2>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setSchedule('scheduled')}
                className={`rounded-full px-4 py-2 text-xs font-semibold border transition ${
                  schedule === 'scheduled'
                    ? 'bg-terracotta text-white border-terracotta'
                    : 'bg-white text-charcoal border-lightstone hover:border-terracotta'
                }`}
              >
                Schedule date &amp; time
              </button>
              <button
                type="button"
                onClick={() => setSchedule('instant')}
                className={`rounded-full px-4 py-2 text-xs font-semibold border transition ${
                  schedule === 'instant'
                    ? 'bg-terracotta text-white border-terracotta'
                    : 'bg-white text-charcoal border-lightstone hover:border-terracotta'
                }`}
              >
                ASAP
              </button>
            </div>
            {schedule === 'scheduled' && (
              <div className="mt-4 max-w-md">
                <DateTimePicker value={scheduledAt} min={minDateTimeLocal()} onChange={setScheduledAt} />
              </div>
            )}
            {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
          </div>
        )}

        <div className="mt-6">
          <NoneOfTheseCard
            selected={otherSelected}
            onToggle={() => {
              setOtherSelected((prev) => {
                if (!prev) setSelectedConfigs({})
                return !prev
              })
            }}
          />
        </div>
      </div>

      {/* Sticky summary bar */}
      <div className="fixed bottom-[calc(76px_+_var(--safe-bottom))] md:bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur border-t border-lightstone shadow-[0_-8px_24px_-12px_rgba(74,46,31,0.25)]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-warmgrey">
              {selectedCount > 0
                ? `${selectedCount} ${selectedCount === 1 ? 'service' : 'services'} in package`
                : otherSelected
                  ? 'Custom package enquiry'
                  : 'Select services to build your package'}
            </div>
            {selectedCount > 0 && (
              <div className="flex items-baseline gap-2">
                <span className="font-heading text-lg sm:text-xl font-extrabold text-charcoal">
                  S${estimatedTotal.toFixed(0)}
                </span>
                {bundleDiscount > 0 && (
                  <span className="text-xs font-semibold text-emerald-700">
                    Saves S${bundleDiscount} ({bundlePct}% bundle)
                  </span>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onContinue}
            disabled={!canContinue}
            className={`shrink-0 inline-flex items-center justify-center gap-1.5 rounded-full font-semibold text-sm sm:text-base px-6 sm:px-8 py-3 transition ${
              canContinue
                ? 'bg-terracotta hover:bg-charcoal text-white'
                : 'bg-lightstone text-warmgrey'
            }`}
          >
            {otherSelected && selectedCount === 0 ? 'Send enquiry' : 'Continue to checkout'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>
  )
}
