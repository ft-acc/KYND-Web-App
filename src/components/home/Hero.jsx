import { useNavigate } from 'react-router-dom'
import { useState, useEffect, useMemo, useRef } from 'react'
import { Search, ArrowRight, ShieldCheck, X } from 'lucide-react'
import { fetchCatalogCategories, fetchCatalogSubcategories } from '../../lib/catalogCategories'
import { fetchCatalogServices } from '../../lib/catalogServices'
import { iconForService } from '../../lib/serviceIcon'
import OptimizedImage from '../OptimizedImage'

const peopleImage = (name) =>
  import.meta.env.BASE_URL + 'images/people/' + encodeURIComponent(name)

const overlay = (left = '40%', top = '10%', bottom = '15%', right = '10%') =>
  [
    `linear-gradient(to right, rgba(245,241,234,1), rgba(245,241,234,0) ${left})`,
    `linear-gradient(to bottom, rgba(245,241,234,1), rgba(245,241,234,0) ${top})`,
    `linear-gradient(to top, rgba(245,241,234,1), rgba(245,241,234,0) ${bottom})`,
    `linear-gradient(to left, rgba(245,241,234,1), rgba(245,241,234,0) ${right})`
  ].join(', ')

function ServiceSearch({ items, variant = 'desktop' }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const wrapperRef = useRef(null)
  const isMobile = variant === 'mobile'

  useEffect(() => {
    const onOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onOutside)
    return () => document.removeEventListener('mousedown', onOutside)
  }, [])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items.slice(0, 6)
    const tokens = q.split(/\s+/).filter(Boolean)
    const scored = []
    for (const item of items) {
      const name = item.name.toLowerCase()
      const meta = (item.meta || '').toLowerCase()
      const keywords = (item.keywords || '').toLowerCase()
      const haystack = `${name} ${meta} ${keywords}`
      if (name.startsWith(q)) scored.push({ item, rank: 0 })
      else if (name.includes(q)) scored.push({ item, rank: 1 })
      else if (tokens.length > 1 && tokens.every(t => name.includes(t))) scored.push({ item, rank: 2 })
      else if (meta.includes(q) || keywords.includes(q)) scored.push({ item, rank: 3 })
      else if (tokens.every(t => haystack.includes(t))) scored.push({ item, rank: 4 })
    }
    scored.sort((a, b) => a.rank - b.rank || a.item.priority - b.item.priority)
    return scored.slice(0, 6).map(s => s.item)
  }, [items, query])

  const go = (item) => {
    setOpen(false)
    setActiveIndex(-1)
    if (item) {
      navigate(item.to)
    } else if (matches.length > 0) {
      navigate(matches[0].to)
    } else {
      navigate('/services')
    }
  }

  const onKeyDown = (e) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true)
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex(i => (matches.length ? (i + 1) % matches.length : -1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex(i => (matches.length ? (i <= 0 ? matches.length - 1 : i - 1) : -1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      go(activeIndex >= 0 ? matches[activeIndex] : null)
    } else if (e.key === 'Escape') {
      setOpen(false)
      setActiveIndex(-1)
    }
  }

  return (
    <form
      ref={wrapperRef}
      onSubmit={(e) => { e.preventDefault(); go(activeIndex >= 0 ? matches[activeIndex] : null) }}
      className={isMobile ? 'relative' : 'relative max-w-md'}
    >
      <div
        className={`flex items-center gap-2 bg-white rounded-full border border-lightstone shadow-soft pl-4 pr-1.5 py-1.5 focus-within:border-terracotta focus-within:ring-2 focus-within:ring-terracotta/25 transition ${
          isMobile ? 'shadow-[0_14px_32px_-16px_rgba(74,46,31,0.35)]' : ''
        }`}
      >
        <Search className="w-4 h-4 text-terracotta shrink-0" />
        <input
          type="text"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); setActiveIndex(-1) }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search services (e.g. cleaning, aircon, massage…)"
          aria-label="Search services"
          aria-expanded={open}
          aria-autocomplete="list"
          className="flex-1 min-w-0 bg-transparent text-sm text-charcoal placeholder:text-warmgrey outline-none py-1.5"
        />
        {query && (
          <button
            type="button"
            onClick={() => { setQuery(''); setActiveIndex(-1) }}
            aria-label="Clear search"
            className="p-1.5 text-warmgrey hover:text-charcoal transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="submit"
          aria-label="Search services"
          className="shrink-0 inline-flex items-center justify-center rounded-full bg-terracotta hover:bg-charcoal text-white w-9 h-9 transition"
        >
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {open && (
        <div
          role="listbox"
          className={`absolute left-0 right-0 z-30 bg-white rounded-2xl border border-lightstone shadow-[0_24px_48px_-12px_rgba(74,46,31,0.22)] p-1.5 text-left ${
            isMobile ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          {matches.length > 0 ? (
            matches.map((item, idx) => {
              const Icon = iconForService(item.name)
              const isHighlighted = idx === activeIndex
              return (
                <button
                  key={item.key}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => go(item)}
                  className={`w-full flex items-center gap-3 rounded-xl px-3 py-2 text-left transition ${
                    isHighlighted ? 'bg-accent-50 text-terracotta' : 'text-charcoal hover:bg-accent-50/70'
                  }`}
                >
                  <span className="w-8 h-8 rounded-lg bg-warmlinen grid place-items-center shrink-0 overflow-hidden">
                    {item.img ? (
                      <OptimizedImage
                        src={item.img}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Icon className="w-4 h-4 text-terracotta" strokeWidth={1.75} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold truncate leading-tight">
                      {item.name}
                    </span>
                    {item.meta && (
                      <span className="block text-[11px] text-warmgrey truncate leading-tight mt-0.5">
                        {item.meta}
                      </span>
                    )}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-warmgrey/70 shrink-0" />
                </button>
              )
            })
          ) : (
            <div className="px-3 py-3 text-xs text-warmgrey text-center">
              No matching services found for &ldquo;{query.trim()}&rdquo;.
            </div>
          )}
        </div>
      )}
    </form>
  )
}

export default function Hero() {
  const [searchItems, setSearchItems] = useState([])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetchCatalogCategories().catch(() => []),
      fetchCatalogSubcategories().catch(() => []),
      fetchCatalogServices().catch(() => []),
    ]).then(([categories, subcategories, services]) => {
      if (cancelled) return
      const catById = new Map(categories.map(c => [String(c.id), c]))
      const seen = new Set()
      const list = []

      const searchKeywordsFor = (name = '', category = '') => {
        const text = `${name} ${category}`.toLowerCase()
        const extra = []
        if (text.includes('general package') || text.includes('general home cleaning') || text.includes('one-time cleaning') || (text.includes('cleaning') && !text.includes('office') && !text.includes('aircon') && !text.includes('ac '))) {
          extra.push('home cleaning house cleaning domestic cleaning maid')
        }
        if (text.includes('aircon') || /\bac\b/.test(text)) extra.push('ac aircon air conditioning')
        if (text.includes('baby') || text.includes('child')) extra.push('babysitter nanny childcare')
        if (text.includes('massage') || text.includes('wellness')) extra.push('spa massage wellness')
        return extra.join(' ')
      }

      // 1. Bookable subcategories (best landing target for broad queries)
      for (const sub of subcategories) {
        if (sub.isAddon) continue
        const entry = services.find(s => String(s.subcategoryId) === String(sub.id))
        const catId = sub.categoryId || Object.keys(sub.sortIn || {})[0]
        const cat = catById.get(String(catId))
        const isCleaningGeneralPkg = sub.name.trim().toLowerCase() === 'general package' && /cleaning/i.test(cat?.name || '')
        const displayName = isCleaningGeneralPkg ? 'General Home Cleaning' : sub.name
        const to = entry?.slug
          ? `/services/${entry.slug}`
          : cat?.slug
            ? `/?category=${cat.slug}&subcategory=${sub.slug}#services`
            : '/services'
        const dedupeKey = displayName.trim().toLowerCase()
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        list.push({
          key: `sub-${sub.id}`,
          name: displayName,
          meta: cat?.name || 'Service',
          keywords: searchKeywordsFor(displayName, cat?.name || ''),
          img: sub.img || cat?.img || null,
          to,
          priority: 0,
        })
      }

      // 2. Individual services
      for (const s of services) {
        if (!s.slug || !s.name) continue
        const dedupeKey = s.name.trim().toLowerCase()
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        const meta = s.category || s.subcategory || 'Service'
        list.push({
          key: `svc-${s.id}`,
          name: s.name,
          meta,
          keywords: searchKeywordsFor(`${s.name} ${s.subcategory || ''}`, s.category || ''),
          img: s.img || s.groupImg || s.heroImg || null,
          to: `/services/${s.slug}`,
          priority: 1,
        })
      }

      // 3. Top-level categories
      for (const c of categories) {
        const dedupeKey = c.name.trim().toLowerCase()
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        list.push({
          key: `cat-${c.id}`,
          name: c.name,
          meta: 'Category',
          keywords: searchKeywordsFor(c.name, ''),
          img: c.img || null,
          to: `/?category=${c.slug}#services`,
          priority: 2,
        })
      }

      setSearchItems(list)
    })
    return () => { cancelled = true }
  }, [])

  return (
    <section className="relative overflow-x-clip bg-warmlinen">
      {/* ---------------- Tablet / desktop: aligned inside max-w-5xl container ---------------- */}
      <div className="hidden md:block pt-24 lg:pt-28 pb-8 lg:pb-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-2 gap-6 lg:gap-10 items-center py-4 lg:py-6">
            <div className="text-left space-y-4 lg:space-y-5">
              <div className="inline-flex items-center gap-2 rounded-full bg-sage/10 border border-sage/20 px-3.5 py-2 max-w-md text-left">
                <ShieldCheck className="w-4 h-4 text-sage shrink-0" />
                <p className="text-xs text-warmgrey leading-snug">
                  Every field agent is verified and insured so you can feel at ease.
                </p>
              </div>

              <div>
                <h1 className="font-heading text-3xl lg:text-[2.75rem] xl:text-5xl font-extrabold tracking-tight text-charcoal leading-[1.06]">
                  Trusted help for<br />
                  <span className="text-terracotta">life's moments.</span>
                </h1>
                <p className="mt-3.5 text-sm lg:text-base text-warmgrey leading-relaxed max-w-md">
                  Book vetted, caring home professionals in minutes—with upfront pricing and zero hassle.
                </p>
              </div>

              <ServiceSearch items={searchItems} variant="desktop" />
            </div>

            <div className="relative overflow-hidden aspect-[4/3]">
              <OptimizedImage
                src={peopleImage('women child.png')}
                alt="A parent and child caring for a plant together"
                className="w-full h-full object-cover object-[70%_center]"
                draggable="false"
              />
              <div
                className="absolute inset-0 pointer-events-none"
                style={{ backgroundImage: overlay('22%', '14%', '18%', '14%') }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ---------------- Mobile: purpose-built app home screen ---------------- */}
      <div className="md:hidden relative flex flex-col min-h-[calc(100svh_-_5.5rem_-_var(--safe-top)_-_var(--safe-bottom))]">
        {/* Hero image sits behind the content and melts into the linen background */}
        <div className="absolute inset-x-0 bottom-0 top-[20%] pointer-events-none select-none">
          <OptimizedImage
            src={peopleImage('women child.png')}
            alt="A parent and child caring for a plant together"
            className="w-full h-full object-cover object-[44%_14%]"
            draggable="false"
          />
          <div
            className="absolute inset-0"
            style={{ backgroundImage: overlay('22%', '38%', '20%', '10%') }}
          />
        </div>

        <div className="relative z-10 px-5 sm:px-6 pt-[calc(72px_+_var(--safe-top))] space-y-3">
          <div className="inline-flex items-start gap-2 rounded-full bg-sage/15 border border-sage/25 backdrop-blur-[6px] px-3 py-1.5">
            <ShieldCheck className="w-4 h-4 text-sage shrink-0 mt-0.5" />
            <p className="text-[11px] sm:text-xs text-warmgrey leading-snug">
              Every field agent is verified and insured so you can feel at ease.
            </p>
          </div>
          <h1 className="font-heading font-extrabold tracking-tight text-charcoal leading-[1.02] text-[clamp(2rem,9.5vw,2.75rem)]">
            Trusted help for<br />
            <span className="text-terracotta">life’s moments.</span>
          </h1>
          <p className="text-sm text-charcoal/80 leading-relaxed max-w-xs">
            Book vetted, caring home professionals in minutes—with upfront pricing and zero hassle.
          </p>
        </div>

        <div className="relative z-10 mt-auto px-5 pt-12 pb-5">
          <ServiceSearch items={searchItems} variant="mobile" />
        </div>
      </div>
    </section>
  )
}
