import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, Mail, Lock, User, Loader2, Check, Building2, Briefcase, MapPin } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { API_BASE } from '../lib/api'
import Seo from '../components/Seo'
import BottomNav from '../components/BottomNav'
import AuthShell from '../components/AuthShell'
import SocialAuthButtons from '../components/SocialAuthButtons'

const scorePassword = (pwd) => {
  let score = 0
  if (!pwd) return 0
  if (pwd.length >= 8) score++
  if (pwd.length >= 10) score++
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score++
  if (/\d/.test(pwd)) score++
  if (/[^A-Za-z0-9]/.test(pwd)) score++
  return Math.min(score, 4)
}

const safeRedirect = (target, fallback = '/') => {
  if (typeof target !== 'string') return fallback
  if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) return fallback
  if (target === '/login' || target === '/signup') return fallback
  return target
}

const SIGNUP_TABS = [
  {
    id: 'customer',
    label: 'Customer',
    icon: User,
    subtitle: 'Book trusted home services in minutes.',
    emailPlaceholder: 'you@example.com',
  },
  {
    id: 'vendor',
    label: 'Vendor',
    icon: Building2,
    subtitle: 'Register your company on Partner OS.',
    emailPlaceholder: 'partner@company.com',
  },
  {
    id: 'provider',
    label: 'Provider',
    icon: Briefcase,
    subtitle: 'Join Kynd as a verified field agent.',
    emailPlaceholder: 'agent@company.com',
  },
]

const VALID_TABS = new Set(SIGNUP_TABS.map(t => t.id))

export default function Signup() {
  const { signup } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const redirectTo = safeRedirect(location.state?.from, '/')

  const paramRole = searchParams.get('role')
  const role = VALID_TABS.has(paramRole) ? paramRole : 'customer'
  const activeTab = SIGNUP_TABS.find(t => t.id === role) || SIGNUP_TABS[0]

  const [companyName, setCompanyName] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [mobileDigits, setMobileDigits] = useState('')
  const [cities, setCities] = useState([])
  const [citiesLoading, setCitiesLoading] = useState(true)
  const [city, setCity] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [accept, setAccept] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  // Load cities exclusively from the database API
  useEffect(() => {
    let cancelled = false
    fetch(`${API_BASE}/cities`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Failed to load cities'))))
      .then((result) => {
        if (cancelled) return
        const rows = Array.isArray(result?.data) ? result.data : []
        const names = rows
          .map((c) => String(c.cityName || c.name || '').trim())
          .filter(Boolean)
        setCities(names)
        if (names.length > 0) setCity((prev) => prev || names[0])
      })
      .catch(() => {
        if (!cancelled) setCities([])
      })
      .finally(() => {
        if (!cancelled) setCitiesLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  const strength = useMemo(() => scorePassword(password), [password])
  const strengthLabel = ['Too short', 'Weak', 'Okay', 'Good', 'Strong'][strength]
  const strengthColor = ['bg-lightstone', 'bg-red-400', 'bg-amber-400', 'bg-lime-500', 'bg-terracotta'][strength]

  const switchRole = (nextRole) => {
    setError('')
    const next = new URLSearchParams(searchParams)
    if (nextRole === 'customer') {
      next.delete('role')
    } else {
      next.set('role', nextRole)
    }
    setSearchParams(next, { replace: true })
  }

  const onMobileChange = (e) => {
    const digits = e.target.value.replace(/\D/g, '').slice(0, 8)
    setMobileDigits(digits)
  }

  const onSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return }
    if (password !== confirm) { setError('Passwords do not match.'); return }
    if (!accept) { setError('Please accept the Terms to continue.'); return }

    if ((role === 'vendor' || role === 'provider') && !city) {
      setError('Please select a city.')
      return
    }
    if (role === 'provider' && mobileDigits.length < 8) {
      setError('Please enter a valid 8-digit Singapore mobile number.')
      return
    }
    if (role === 'vendor' && mobileDigits && mobileDigits.length < 8) {
      setError('Please enter a valid 8-digit Singapore mobile number.')
      return
    }

    const fullMobile = mobileDigits ? `+65${mobileDigits}` : ''

    setLoading(true)
    try {
      if (role === 'customer') {
        await signup({ name, email, password })
        const dest = redirectTo === '/login' || redirectTo === '/signup' ? '/' : redirectTo
        navigate(dest, { replace: true })
        return
      }

      const base = import.meta.env.BASE_URL
      if (role === 'vendor') {
        const res = await fetch(`${API_BASE}/auth/vendor-signup`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ companyName, name, email, mobile: fullMobile, city, password }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Unable to create vendor account.')
        const session = {
          name: data.name,
          email: data.email,
          id: data.id,
          role: data.role,
          vendorId: data.vendorId,
          vendorName: data.vendorName,
          vendorCategories: data.vendorCategories || [],
        }
        try { localStorage.setItem('helpr.vendor.auth.v1', JSON.stringify(session)) } catch {}
        window.location.assign(`${base}vendor/`)
        return
      }

      if (role === 'provider') {
        const res = await fetch(`${API_BASE}/auth/provider-signup`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, mobile: fullMobile, city, password }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Unable to create provider account.')
        const session = {
          name: data.name,
          email: data.email,
          id: data.id,
          role: data.role,
        }
        try { localStorage.setItem('helpr.provider.auth.v1', JSON.stringify(session)) } catch {}
        window.location.assign(`${base}provider/`)
        return
      }
    } catch (err) {
      setError(err.message || 'Unable to create account.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <Seo title="Create account" description="Create your Kynd account." path="/signup" noindex />
      <AuthShell role={role}>
        <div>
          <h1 className="font-heading text-2xl sm:text-[28px] font-extrabold text-charcoal tracking-tight">
            Create your account
          </h1>
          <p className="mt-1 text-sm text-warmgrey">{activeTab.subtitle}</p>
        </div>

        <div
          role="tablist"
          aria-label="Account type"
          className="mt-6 grid grid-cols-3 gap-1 rounded-2xl bg-warmlinen p-1"
        >
          {SIGNUP_TABS.map((tab) => {
            const Icon = tab.icon
            const isActive = role === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => switchRole(tab.id)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-2 text-xs sm:text-sm transition ${
                  isActive
                    ? 'bg-white font-semibold text-charcoal shadow-sm ring-1 ring-black/5'
                    : 'font-medium text-warmgrey hover:text-charcoal'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-terracotta' : ''}`} />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </div>

        {error && (
          <div className="mt-5 rounded-xl bg-red-50 text-red-700 text-xs sm:text-sm px-4 py-3 ring-1 ring-red-100">
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
          {role === 'vendor' && (
            <div>
              <label htmlFor="companyName" className="block text-xs font-semibold text-charcoal mb-1.5">
                Company name
              </label>
              <div className="relative">
                <Building2 className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
                <input
                  id="companyName"
                  type="text"
                  autoComplete="organization"
                  required
                  value={companyName}
                  onChange={e => setCompanyName(e.target.value)}
                  placeholder="Acme Home Services Pte Ltd"
                  className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3.5 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/70 focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 transition"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="name" className="block text-xs font-semibold text-charcoal mb-1.5">
              {role === 'vendor' ? 'Owner full name' : 'Full name'}
            </label>
            <div className="relative">
              <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
              <input
                id="name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Jane Doe"
                className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3.5 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/70 focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 transition"
              />
            </div>
          </div>

          <div>
            <label htmlFor="email" className="block text-xs font-semibold text-charcoal mb-1.5">
              Email address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
              <input
                id="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder={activeTab.emailPlaceholder}
                className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3.5 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/70 focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 transition"
              />
            </div>
          </div>

          {(role === 'vendor' || role === 'provider') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mobile" className="block text-xs font-semibold text-charcoal mb-1.5">
                  Mobile number
                </label>
                <div className="flex items-stretch rounded-xl border border-lightstone bg-white overflow-hidden focus-within:border-terracotta focus-within:ring-2 focus-within:ring-terracotta/20 transition">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center px-3 bg-warmlinen/70 border-r border-lightstone text-sm font-semibold text-charcoal select-none shrink-0"
                  >
                    +65
                  </span>
                  <input
                    id="mobile"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxLength={8}
                    required={role === 'provider'}
                    value={mobileDigits}
                    onChange={onMobileChange}
                    placeholder="91234567"
                    className="w-full min-w-0 bg-white px-3 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/70 outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="city" className="block text-xs font-semibold text-charcoal mb-1.5">
                  City
                </label>
                <div className="relative">
                  <MapPin className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70 pointer-events-none" />
                  <select
                    id="city"
                    required
                    disabled={citiesLoading || cities.length === 0}
                    value={city}
                    onChange={e => setCity(e.target.value)}
                    className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3 py-2.5 text-sm text-charcoal focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 disabled:bg-warmlinen/50 disabled:text-warmgrey transition"
                  >
                    {citiesLoading ? (
                      <option value="">Loading cities…</option>
                    ) : cities.length === 0 ? (
                      <option value="">No cities available</option>
                    ) : (
                      cities.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="password" className="block text-xs font-semibold text-charcoal mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
                <input
                  id="password"
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Min 8 characters"
                  className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-10 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/70 focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd(s => !s)}
                  aria-label={showPwd ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-warmgrey/70 hover:text-charcoal"
                >
                  {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="confirm" className="block text-xs font-semibold text-charcoal mb-1.5">
                Confirm password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
                <input
                  id="confirm"
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={e => setConfirm(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-9 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/70 focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/20 transition"
                />
                {confirm && confirm === password && (
                  <Check className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-sage" />
                )}
              </div>
            </div>
          </div>

          {password && (
            <div>
              <div className="h-1.5 w-full bg-warmlinen rounded-full overflow-hidden">
                <div className={`h-full ${strengthColor} transition-all`} style={{ width: `${(strength / 4) * 100}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-warmgrey">Password strength: {strengthLabel}</div>
            </div>
          )}

          <label className="flex items-start gap-2 text-xs sm:text-sm text-warmgrey select-none">
            <input
              type="checkbox"
              checked={accept}
              onChange={e => setAccept(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-lightstone text-terracotta focus:ring-terracotta"
            />
            <span>
              I agree to the{' '}
              <Link to="/tnc" className="font-medium text-terracotta hover:text-charcoal">Terms</Link>
              {' '}and{' '}
              <Link to="/privacy-policy" className="font-medium text-terracotta hover:text-charcoal">Privacy Policy</Link>.
            </span>
          </label>

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-terracotta hover:bg-charcoal disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold py-3 shadow-sm transition"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Creating account…' : `Create ${activeTab.label.toLowerCase()} account`}
          </button>
        </form>

        <SocialAuthButtons role={role} />

        <p className="mt-6 text-center text-sm text-warmgrey">
          Already have an account?{' '}
          <Link
            to={role === 'customer' ? '/login' : `/login?role=${role}`}
            state={location.state}
            className="font-semibold text-terracotta hover:text-charcoal transition"
          >
            Sign in
          </Link>
        </p>
      </AuthShell>
      <BottomNav />
    </>
  )
}
