import { useState, useRef, useEffect, useMemo } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronRight, User, LogOut, ShoppingBag as Package, UserCircle, Bell, ShieldCheck, Building2, Briefcase } from 'lucide-react'
// import { useCart } from '../context/CartContext'
import { useAuth } from '../context/AuthContext'
import { API_BASE } from '../lib/api'
import { fetchCatalogCategories, fetchCatalogSubcategories } from '../lib/catalogCategories'
import { fetchCatalogServices } from '../lib/catalogServices'
import { iconForService } from '../lib/serviceIcon'
import KyndWordmark from './KyndWordmark'
import OptimizedImage from './OptimizedImage'

function AuthButton({ compact = false }) {
  const { user, isAuthenticated, logout } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const timer = useRef(null)
  const containerRef = useRef(null)
  const onEnter = () => { clearTimeout(timer.current); setOpen(true) }
  const onLeave = () => { timer.current = setTimeout(() => setOpen(false), 120) }

  useEffect(() => {
    if (!open) return
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  if (!isAuthenticated) {
    return (
      <div ref={containerRef} className="relative" onMouseEnter={onEnter} onMouseLeave={onLeave}>
        <button
          type="button"
          aria-label="Sign in"
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
          className={`inline-flex items-center justify-center rounded-full bg-terracotta hover:bg-charcoal text-white transition ${compact ? 'w-9 h-9' : 'w-10 h-10'}`}
        >
          <User className="w-[18px] h-[18px]" strokeWidth={2} />
        </button>
        {open && (
          <div className="absolute right-0 top-full pt-3 z-30">
            <div className="bg-white rounded-2xl shadow-[0_25px_50px_-12px_rgba(74,46,31,0.25)] ring-1 ring-black/5 p-2 min-w-[220px] space-y-0.5">
              <Link
                to="/login"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-accent-50 group transition"
              >
                <span className="w-8 h-8 rounded-lg bg-warmlinen grid place-items-center shrink-0 text-terracotta">
                  <User className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-charcoal group-hover:text-terracotta leading-tight transition">Customer login</span>
                  <span className="block text-[11px] text-warmgrey leading-tight mt-0.5">Book &amp; manage services</span>
                </span>
              </Link>
              <Link
                to="/login?role=vendor"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-accent-50 group transition"
              >
                <span className="w-8 h-8 rounded-lg bg-warmlinen grid place-items-center shrink-0 text-terracotta">
                  <Building2 className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-charcoal group-hover:text-terracotta leading-tight transition">Vendor login</span>
                  <span className="block text-[11px] text-warmgrey leading-tight mt-0.5">Partner dashboard</span>
                </span>
              </Link>
              <Link
                to="/login?role=provider"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-accent-50 group transition"
              >
                <span className="w-8 h-8 rounded-lg bg-warmlinen grid place-items-center shrink-0 text-terracotta">
                  <Briefcase className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-charcoal group-hover:text-terracotta leading-tight transition">Kynd Professional</span>
                  <span className="block text-[11px] text-warmgrey leading-tight mt-0.5">Professional portal</span>
                </span>
              </Link>
            </div>
          </div>
        )}
      </div>
    )
  }

  const initials = (user?.name || user?.email || '?')
    .split(' ')
    .map(s => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()

  return (
    <div ref={containerRef} className="relative" onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-label="Account"
        className={`inline-flex items-center justify-center rounded-full bg-accent-50 hover:bg-accent-100 text-terracotta font-semibold ${compact ? 'w-9 h-9 text-xs' : 'w-10 h-10 text-sm'}`}
      >
        {initials || <User className="w-4 h-4" />}
      </button>
      {open && (
        <div className="absolute right-0 top-full pt-3 z-30">
          <div className="bg-white rounded-2xl shadow-[0_25px_50px_-12px_rgba(74,46,31,0.25)] ring-1 ring-black/5 p-3 min-w-[220px]">
            <div className="px-2 py-1.5">
              <div className="text-sm font-semibold text-charcoal truncate">{user?.name}</div>
              <div className="text-xs text-warmgrey truncate">{user?.email}</div>
            </div>
            <div className="mt-2 pt-2 border-t border-lightstone space-y-0.5">
              <Link
                to="/account"
                onClick={() => setOpen(false)}
                className="w-full flex items-center gap-2 text-sm text-charcoal hover:bg-accent-50 hover:text-terracotta rounded-md px-2 py-1.5 transition"
              >
                <UserCircle className="w-4 h-4" /> Profile
              </Link>
              <Link
                to="/bookings"
                onClick={() => setOpen(false)}
                className="w-full flex items-center gap-2 text-sm text-charcoal hover:bg-accent-50 hover:text-terracotta rounded-md px-2 py-1.5 transition"
              >
                <Package className="w-4 h-4" /> My bookings
              </Link>
              <button
                onClick={() => { logout(); navigate('/login'); setOpen(false) }}
                className="w-full flex items-center gap-2 text-sm text-charcoal hover:bg-accent-50 hover:text-terracotta rounded-md px-2 py-1.5 transition"
              >
                <LogOut className="w-4 h-4" /> Sign out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function CartButton({ className = '' }) {
  const { count } = useCart()
  return (
    <Link to="/cart" aria-label="Cart" className={`relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-accent-50 hover:bg-accent-100 text-terracotta transition ${className}`}>
      <ShoppingBag className="w-4 h-4" />
      {count > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-charcoal text-white text-[10px] font-bold">
          {count}
        </span>
      )}
    </Link>
  )
}

/* Mobile only: keeps the cart reachable from the minimal app-style header,
   but stays out of the way until something is actually in it. */
function MobileCartLink() {
  const { count } = useCart()
  if (!count) return null
  return (
    <Link to="/cart" aria-label={`Cart, ${count} item${count > 1 ? 's' : ''}`} className="relative inline-flex items-center justify-center w-10 h-10 text-charcoal">
      <ShoppingBag className="w-[22px] h-[22px]" strokeWidth={1.75} />
      <span className="absolute top-1 right-1 min-w-[17px] h-[17px] px-1 grid place-items-center rounded-full bg-terracotta text-white text-[10px] font-bold">
        {count}
      </span>
    </Link>
  )
}

/* Hover-aware dropdown menu anchored to the navbar container (equal width,
   strictly inside the navbar container, compact height, and smoothly animated). */
function NavDropdown({ label, children, noPadding = false, compact = false }) {
  const [open, setOpen] = useState(false)
  const timer = useRef(null)
  const onEnter = () => { clearTimeout(timer.current); setOpen(true) }
  const onLeave = () => { timer.current = setTimeout(() => setOpen(false), 150) }

  return (
    <div className={compact ? 'relative' : 'static'} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className={`inline-flex items-center gap-1 transition-colors duration-200 ${open ? 'text-terracotta' : 'hover:text-terracotta'}`}
      >
        {label}
        <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${open ? 'rotate-180 text-terracotta' : ''}`} />
      </button>
      <div
        aria-hidden={!open}
        className={`absolute ${compact ? 'left-0 w-56' : 'inset-x-0'} top-full pt-2.5 z-30 origin-top transition-all duration-200 ease-out ${
          open
            ? 'opacity-100 translate-y-0 scale-100 pointer-events-auto'
            : 'opacity-0 -translate-y-2 scale-[0.98] pointer-events-none'
        }`}
      >
        <div
          className={`w-full bg-white rounded-2xl shadow-[0_24px_54px_-12px_rgba(74,46,31,0.24)] ring-1 ring-black/5 overflow-hidden ${
            noPadding ? '' : compact ? 'p-2.5' : 'px-4 py-3'
          }`}
        >
          {typeof children === 'function' ? children(() => setOpen(false)) : (
            <div onClick={() => setOpen(false)}>{children}</div>
          )}
        </div>
      </div>
    </div>
  )
}

/* Compact visual card for each subcategory inside the Mega Dropdown right pane. */
const SubcategoryCard = ({ sub, category, to, onClose }) => {
  const candidates = [sub.img, category?.img].filter(Boolean)
  const [imgIdx, setImgIdx] = useState(0)
  const Icon = iconForService(sub.name)
  const imgSrc = candidates[imgIdx]

  return (
    <Link
      to={to}
      onClick={onClose}
      className="group flex flex-col h-full rounded-xl bg-white border border-lightstone/80 hover:border-terracotta/40 hover:shadow-sm overflow-hidden transition"
    >
      <div className="relative w-full aspect-[16/10] shrink-0 bg-warmlinen grid place-items-center overflow-hidden">
        {imgSrc ? (
          <OptimizedImage
            src={imgSrc}
            alt={sub.name}
            loading="eager"
            decoding="async"
            onError={() => setImgIdx(i => i + 1)}
            className="absolute inset-0 w-full h-full object-cover group-hover:scale-[1.06] transition duration-300"
          />
        ) : (
          <Icon className="w-5 h-5 text-terracotta" strokeWidth={1.75} />
        )}
      </div>
      <div className="px-2.5 py-2 min-w-0">
        <div className="text-xs font-semibold text-charcoal group-hover:text-terracotta truncate leading-tight transition">
          {sub.name}
        </div>
        <div className="text-[11px] text-warmgrey leading-tight mt-0.5 truncate">
          {sub.serviceCount > 0 ? `${sub.serviceCount} option${sub.serviceCount === 1 ? '' : 's'}` : 'Coming soon'}
        </div>
      </div>
    </Link>
  )
}

const CategoryThumb = ({ c }) => {
  const [failed, setFailed] = useState(false)
  const Icon = iconForService(c.name)
  return (
    <div className="relative w-9 h-9 shrink-0 rounded-lg bg-warmlinen grid place-items-center overflow-hidden ring-1 ring-black/5">
      {c.img && !failed ? (
        <OptimizedImage
          src={c.img}
          alt=""
          loading="eager"
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 w-full h-full object-cover"
        />
      ) : (
        <Icon className="w-4 h-4 text-terracotta" strokeWidth={1.75} />
      )}
    </div>
  )
}

const ServicesMegaMenu = ({ categories, subcategories, services, onClose }) => {
  const [activeCatId, setActiveCatId] = useState(null)

  const activeCategory = useMemo(() => {
    if (!categories.length) return null
    return categories.find(c => c.id === activeCatId) || categories[0]
  }, [categories, activeCatId])

  const activeSubcategories = useMemo(() => {
    if (!activeCategory) return []
    return subcategories
      .filter(s => !s.isAddon && s.sortIn && s.sortIn[activeCategory.id] !== undefined)
      .sort((a, b) => (a.sortIn[activeCategory.id] ?? 0) - (b.sortIn[activeCategory.id] ?? 0))
  }, [subcategories, activeCategory])

  const linkForSubcategory = (sub) => {
    const entry = services.find(s => String(s.subcategoryId) === String(sub.id))
    if (entry?.slug) return `/services/${entry.slug}`
    return `/?category=${activeCategory.slug}&subcategory=${sub.slug}#services`
  }

  return (
    <div className="flex flex-col">
      <div className="flex min-h-[260px]">
        {/* Left category rail */}
        <div className="w-[240px] shrink-0 bg-warmlinen/55 border-r border-lightstone/80 p-2.5 flex flex-col gap-1">
          {categories.map((c) => {
            const isActive = activeCategory?.id === c.id
            return (
              <Link
                key={c.id}
                to={`/?category=${c.slug}#services`}
                onMouseEnter={() => setActiveCatId(c.id)}
                onFocus={() => setActiveCatId(c.id)}
                onClick={onClose}
                className={`group flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition ${
                  isActive
                    ? 'bg-white shadow-sm ring-1 ring-black/5 text-terracotta'
                    : 'text-charcoal hover:bg-white/70'
                }`}
              >
                <CategoryThumb c={c} />
                <div className="min-w-0 flex-1">
                  <div className={`text-xs font-semibold truncate leading-tight ${isActive ? 'text-terracotta' : 'text-charcoal'}`}>
                    {c.name}
                  </div>
                  <div className="text-[11px] text-warmgrey leading-tight mt-0.5">
                    {c.subcategoryCount > 0 ? `${c.subcategoryCount} categories` : 'Coming soon'}
                  </div>
                </div>
                <ChevronRight className={`w-3.5 h-3.5 shrink-0 transition-transform ${isActive ? 'text-terracotta translate-x-0.5' : 'text-warmgrey/60'}`} />
              </Link>
            )
          })}
        </div>

        {/* Right subcategories visual grid */}
        <div className="flex-1 min-w-0 p-4 flex flex-col">
          {activeCategory && (
            <>
              <div className="flex items-baseline justify-between gap-3 pb-3 mb-3 border-b border-lightstone/70">
                <div className="min-w-0">
                  <div className="font-heading text-sm font-bold text-charcoal truncate">
                    {activeCategory.name}
                  </div>
                  {activeCategory.description && (
                    <p className="text-xs text-warmgrey truncate mt-0.5">{activeCategory.description}</p>
                  )}
                </div>
                <Link
                  to={`/?category=${activeCategory.slug}#services`}
                  onClick={onClose}
                  className="text-xs font-semibold text-terracotta hover:text-charcoal shrink-0 transition"
                >
                  Explore all →
                </Link>
              </div>

              {activeSubcategories.length > 0 ? (
                <div className="grid grid-cols-3 auto-rows-max items-stretch gap-3 max-h-[360px] overflow-y-auto pr-1">
                  {activeSubcategories.map((sub) => (
                    <SubcategoryCard
                      key={sub.id}
                      sub={sub}
                      category={activeCategory}
                      to={linkForSubcategory(sub)}
                      onClose={onClose}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex-1 grid place-items-center text-xs text-warmgrey">
                  Coming soon in {activeCategory.name}.
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Compact footer strip */}
      <div className="px-4 py-2.5 bg-warmlinen/40 border-t border-lightstone/80 flex items-center justify-between gap-4">
        <span className="inline-flex items-center gap-1.5 text-[11px] text-warmgrey">
          <ShieldCheck className="w-3.5 h-3.5 text-sage" />
          Verified &amp; insured Field Agents · Transparent pricing
        </span>
        <Link
          to="/services"
          onClick={onClose}
          className="text-xs font-semibold text-terracotta hover:text-charcoal transition"
        >
          View all services →
        </Link>
      </div>
    </div>
  )
}

const CitiesMenu = ({ cities }) => (
  <div>
    <div className="flex flex-col gap-0.5 max-h-[220px] overflow-y-auto">
      {cities.map(c => (
        <Link
          key={c.slug}
          to={`/cities/${c.slug}`}
          className="text-sm text-charcoal hover:text-terracotta hover:bg-accent-50 rounded-lg px-2.5 py-1.5 transition truncate"
        >
          {c.name}
        </Link>
      ))}
    </div>
    <div className="mt-2 pt-2 border-t border-lightstone px-2.5">
      <Link to="/cities" className="text-xs font-semibold text-terracotta hover:text-charcoal transition">
        View all cities →
      </Link>
    </div>
  </div>
)

export default function Header() {
  const [cities, setCities] = useState([])
  const [categories, setCategories] = useState([])
  const [subcategories, setSubcategories] = useState([])
  const [services, setServices] = useState([])

  useEffect(() => {
    const fetchCities = async () => {
      try {
        const response = await fetch(`${API_BASE}/cities`)
        if (!response.ok) throw new Error('Failed to fetch cities')
        const result = await response.json()
        const data = result.data || []
        const transformedCities = data.map(city => ({
          id: city.id,
          slug: city.cityName.toLowerCase().replace(/\s+/g, '-'),
          name: city.cityName,
        }))
        setCities(transformedCities)
      } catch (error) {
        console.error('Error fetching cities:', error)
      }
    }

    const fetchTaxonomy = async () => {
      try {
        const [cats, subs, svcs] = await Promise.all([
          fetchCatalogCategories(),
          fetchCatalogSubcategories(),
          fetchCatalogServices(),
        ])
        setCategories(cats)
        setSubcategories(subs)
        setServices(svcs)
      } catch (error) {
        console.error('Error fetching catalog taxonomy:', error)
      }
    }

    fetchCities()
    fetchTaxonomy()
  }, [])

  return (
    <header className="app-header">
      {/* Mobile: minimal, transparent app-style header (wordmark + quick links + account) */}
      <div className="md:hidden flex items-center justify-between px-4 sm:px-6">
        <Link to="/" aria-label="Kynd home" className="flex items-center -my-1">
          <KyndWordmark className="text-[26px] sm:text-[28px]" />
        </Link>
        <div className="flex items-center gap-1.5">
          {/* <MobileCartLink /> */}
          <Link
            to="/about"
            className="text-xs sm:text-[13px] font-semibold text-charcoal hover:text-terracotta px-1.5 py-1 transition"
          >
            About us
          </Link>
          <Link
            to="/bookings"
            aria-label="Notifications"
            className="inline-flex items-center justify-center w-9 h-9 text-charcoal"
          >
            <Bell className="w-5 h-5" strokeWidth={1.75} />
          </Link>
          <AuthButton compact />
        </div>
      </div>

      {/* Tablet / desktop: floating pill nav with container-aligned dropdowns */}
      <div className="hidden md:block max-w-5xl mx-auto px-4">
        <nav className="relative bg-white rounded-full shadow-[0_10px_30px_-12px_rgba(74,46,31,0.18)] ring-1 ring-black/5 px-5 lg:px-7 py-2.5 lg:py-3 flex items-center justify-between gap-3 lg:gap-4">
          {/* Left links */}
          <div className="hidden md:flex items-center gap-4 lg:gap-6 text-sm lg:text-[15px] font-medium text-charcoal flex-1">
            <NavLink to="/" end className={({ isActive }) => `hover:text-terracotta transition ${isActive ? 'text-terracotta' : ''}`}>
              Home
            </NavLink>
            <NavDropdown label="Services" noPadding>
              {(close) => (
                <ServicesMegaMenu
                  categories={categories}
                  subcategories={subcategories}
                  services={services}
                  onClose={close}
                />
              )}
            </NavDropdown>
            <NavDropdown label="Cities" compact><CitiesMenu cities={cities} /></NavDropdown>
          </div>

          {/* Logo */}
          <Link to="/" className="flex items-center gap-0">
            <KyndWordmark className="text-2xl md:text-3xl" />
          </Link>

          {/* Right links */}
          <div className="hidden md:flex items-center gap-4 lg:gap-6 text-sm lg:text-[15px] font-medium text-charcoal flex-1 justify-end">
            {/* <a href={import.meta.env.BASE_URL + "#how"} className="hover:text-terracotta transition">How it works</a>
            <a href={import.meta.env.BASE_URL + "#faq"} className="hover:text-terracotta transition">FAQs</a> */}
            {/* <CartButton /> */}
            <NavLink to="/about" className={({ isActive }) => `hover:text-terracotta transition ${isActive ? 'text-terracotta' : ''}`}>
              About us
            </NavLink>
            <AuthButton />
          </div>
        </nav>
      </div>
    </header>
  )
}
