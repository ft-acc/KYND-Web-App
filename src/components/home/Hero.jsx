import { useNavigate } from 'react-router-dom'
import { useState, useEffect, useMemo, useRef } from 'react'
import { Search, ArrowRight, ShieldCheck, X, Star } from 'lucide-react'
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
          className="absolute left-0 right-0 top-full mt-2 z-30 max-h-72 overflow-y-auto bg-white rounded-2xl border border-lightstone shadow-[0_24px_48px_-12px_rgba(74,46,31,0.22)] p-1.5 text-left"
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

  const navigate = useNavigate()
  const quickPicks = useMemo(() => {
    const subs = searchItems.filter((it) => it.priority === 0)
    const source = subs.length >= 3 ? subs : searchItems
    return source.slice(0, 5)
  }, [searchItems])

  return (
    <section className="relative overflow-x-clip bg-warmlinen">
      {/* ---------------- Tablet / desktop: aligned inside max-w-5xl container ---------------- */}
      <div className="hidden md:block pt-24 lg:pt-28 pb-10 lg:pb-12">
        <div className="max-w-5xl mx-auto px-5 lg:px-6">
          <div className="grid grid-cols-12 gap-8 lg:gap-10 items-center py-4 lg:py-6">
            <div className="col-span-6 lg:col-span-6 text-left space-y-4 lg:space-y-5">
              <div className="inline-flex items-center gap-2 rounded-full bg-sage/10 border border-sage/20 px-3.5 py-1.5 max-w-md text-left">
                <ShieldCheck className="w-4 h-4 text-sage shrink-0" />
                <p className="text-xs font-medium text-warmgrey leading-snug">
                  Every Field Agent is verified and insured for your peace of mind.
                </p>
              </div>

              <div>
                <h1 className="font-heading text-3xl lg:text-[2.75rem] xl:text-5xl font-extrabold tracking-tight text-charcoal leading-[1.06]">
                  Trusted help for<br />
                  <span className="text-terracotta">life&rsquo;s moments.</span>
                </h1>
                <p className="mt-3.5 text-sm lg:text-base text-warmgrey leading-relaxed max-w-md">
                  Book verified Field Agents in minutes&mdash;with upfront pricing and zero hassle.
                </p>
              </div>

              <ServiceSearch items={searchItems} variant="desktop" />

              {quickPicks.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] font-medium text-warmgrey mr-1">Popular:</span>
                  {quickPicks.slice(0, 4).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => navigate(item.to)}
                      className="rounded-full bg-white/80 hover:bg-white border border-lightstone hover:border-terracotta/50 px-3 py-1 text-xs font-medium text-charcoal hover:text-terracotta transition"
                    >
                      {item.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="col-span-6 lg:col-span-6 relative overflow-hidden rounded-3xl aspect-[4/3] shadow-soft ring-1 ring-black/5">
              <OptimizedImage
                src={peopleImage('women child.png')}
                alt="A parent and child caring for a plant together"
                className="w-full h-full object-cover object-[70%_center]"
                draggable="false"
              />
              <div
                className="absolute inset-0 pointer-events-none"
                style={{ backgroundImage: overlay('18%', '10%', '14%', '10%') }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ---------------- Mobile: clean, thumb-friendly responsive layout ---------------- */}
      <div className="md:hidden pt-[calc(76px_+_var(--safe-top))] pb-6 px-4 sm:px-6">
        <div className="max-w-xl mx-auto space-y-4">
          {/* Trust pill */}
          <div className="inline-flex items-center gap-1.5 rounded-full bg-sage/12 border border-sage/25 px-3 py-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-sage shrink-0" />
            <span className="text-[11px] sm:text-xs font-medium text-charcoal/80 leading-none">
              Verified &amp; insured Field Agents
            </span>
          </div>

          {/* Headline & subtitle */}
          <div>
            <h1 className="font-heading font-extrabold tracking-tight text-charcoal leading-[1.06] text-[clamp(1.95rem,8.2vw,2.6rem)]">
              Trusted help for{' '}
              <span className="text-terracotta block sm:inline">life&rsquo;s moments.</span>
            </h1>
            <p className="mt-2.5 text-sm sm:text-[15px] text-warmgrey leading-relaxed max-w-md">
              Book verified Field Agents in minutes&mdash;with upfront pricing and zero hassle.
            </p>
          </div>

          {/* Search front-and-center */}
          <div className="relative z-20">
            <ServiceSearch items={searchItems} variant="mobile" />
          </div>

          {/* 1-tap popular quick chips */}
          {quickPicks.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 pb-0.5">
              {quickPicks.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigate(item.to)}
                  className="shrink-0 rounded-full bg-white border border-lightstone active:scale-[0.98] hover:border-terracotta/50 px-3.5 py-1.5 text-xs font-semibold text-charcoal shadow-[0_1px_2px_rgba(74,46,31,0.06)] transition"
                >
                  {item.name}
                </button>
              ))}
            </div>
          )}

          {/* Framed editorial hero card — never collides with text */}
          <div className="relative rounded-3xl overflow-hidden aspect-[16/10] sm:aspect-[16/9] bg-lightstone shadow-soft ring-1 ring-black/5">
            <OptimizedImage
              src={peopleImage('women child.png')}
              alt="A parent and child caring for a plant together"
              className="w-full h-full object-cover object-[58%_22%]"
              draggable="false"
            />
            <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-charcoal/65 via-charcoal/20 to-transparent pointer-events-none" />
            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/95 backdrop-blur-sm px-3 py-1.5 shadow-sm">
                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
                <span className="text-xs font-bold text-charcoal">4.8</span>
                <span className="text-[11px] text-warmgrey">· Trusted across Singapore</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
