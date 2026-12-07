import { useEffect, useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { API_BASE } from '../lib/api'
import Seo from '../components/Seo'
import BottomNav from '../components/BottomNav'
import AuthShell from '../components/AuthShell'
import SocialAuthButtons from '../components/SocialAuthButtons'

const safeRedirect = (target, fallback = '/') => {
  if (typeof target !== 'string') return fallback
  if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) return fallback
  if (target === '/login' || target === '/signup') return fallback
  return target
}

const SIGNUP_TABS = [
  { id: 'customer', label: 'Customer', emailPlaceholder: 'you@example.com' },
  { id: 'vendor', label: 'Partner', emailPlaceholder: 'partner@company.com' },
  { id: 'provider', label: 'Field Agent', emailPlaceholder: 'agent@company.com' },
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
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)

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
    setMobileDigits(e.target.value.replace(/\D/g, '').slice(0, 8))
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
        if (data.pendingApproval) {
          setNotice(data.message || 'Your application has been received and is pending verification.')
          setPassword('')
          setConfirm('')
          return
        }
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
      <AuthShell>
        <h1 className="font-heading text-xl font-bold text-charcoal tracking-tight">
          {role === 'vendor'
            ? 'Partner registration'
            : role === 'provider'
              ? 'Field Agent registration'
              : 'Create your account'}
        </h1>

        {role !== 'customer' && (
          <div
            role="tablist"
            aria-label="Partner portal account type"
            className="mt-5 flex items-center gap-1 rounded-lg bg-warmlinen p-1 border border-lightstone/70"
          >
            {SIGNUP_TABS.filter((tab) => tab.id !== 'customer').map((tab) => {
              const isActive = role === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => switchRole(tab.id)}
                  className={`flex-1 whitespace-nowrap rounded-md py-2 px-2.5 text-[13px] text-center transition ${
                    isActive
                      ? 'bg-white font-semibold text-charcoal shadow-sm'
                      : 'font-medium text-warmgrey hover:text-charcoal'
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        )}

        {notice && (
          <div className="mt-4 rounded-lg bg-emerald-50 border border-emerald-200/80 text-emerald-800 text-xs px-3.5 py-2.5">
            {notice}
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg bg-red-50 border border-red-200/80 text-red-700 text-xs px-3.5 py-2.5">
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} className="mt-5 space-y-3.5" noValidate>
          {role === 'vendor' && (
            <div>
              <label htmlFor="companyName" className="block text-xs font-medium text-charcoal mb-1.5">
                Company name
              </label>
              <input
                id="companyName"
                type="text"
                autoComplete="organization"
                required
                value={companyName}
                onChange={e => setCompanyName(e.target.value)}
                placeholder="Acme Home Services Pte Ltd"
                className="w-full rounded-lg border border-lightstone bg-white px-3.5 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/60 focus:outline-none focus:border-charcoal transition"
              />
            </div>
          )}

          <div>
            <label htmlFor="name" className="block text-xs font-medium text-charcoal mb-1.5">
              {role === 'vendor' ? 'Owner full name' : 'Full name'}
            </label>
            <input
              id="name"
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Jane Doe"
              className="w-full rounded-lg border border-lightstone bg-white px-3.5 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/60 focus:outline-none focus:border-charcoal transition"
            />
          </div>

          <div>
            <label htmlFor="email" className="block text-xs font-medium text-charcoal mb-1.5">
              Email
            </label>
            <input
              id="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder={activeTab.emailPlaceholder}
              className="w-full rounded-lg border border-lightstone bg-white px-3.5 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/60 focus:outline-none focus:border-charcoal transition"
            />
          </div>

          {(role === 'vendor' || role === 'provider') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mobile" className="block text-xs font-medium text-charcoal mb-1.5">
                  Mobile number
                </label>
                <div className="flex items-stretch rounded-lg border border-lightstone bg-white overflow-hidden focus-within:border-charcoal transition">
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center px-2.5 bg-warmlinen/70 border-r border-lightstone text-sm font-medium text-charcoal select-none shrink-0"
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
                    className="w-full min-w-0 bg-white px-3 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/60 outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="city" className="block text-xs font-medium text-charcoal mb-1.5">
                  City
                </label>
                <select
                  id="city"
                  required
                  disabled={citiesLoading || cities.length === 0}
                  value={city}
                  onChange={e => setCity(e.target.value)}
                  className="w-full rounded-lg border border-lightstone bg-white px-3 py-2.5 text-sm text-charcoal focus:outline-none focus:border-charcoal disabled:bg-warmlinen/50 disabled:text-warmgrey transition"
                >
                  {citiesLoading ? (
                    <option value="">Loading…</option>
                  ) : cities.length === 0 ? (
                    <option value="">No cities</option>
                  ) : (
                    cities.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))
                  )}
                </select>
              </div>
            </div>
          )}

          <div>
            <label htmlFor="password" className="block text-xs font-medium text-charcoal mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPwd ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="w-full rounded-lg border border-lightstone bg-white pl-3.5 pr-10 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/60 focus:outline-none focus:border-charcoal transition"
              />
              <button
                type="button"
                onClick={() => setShowPwd(s => !s)}
                aria-label={showPwd ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-warmgrey hover:text-charcoal"
              >
                {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="confirm" className="block text-xs font-medium text-charcoal mb-1.5">
              Confirm password
            </label>
            <input
              id="confirm"
              type={showPwd ? 'text' : 'password'}
              autoComplete="new-password"
              required
              value={confirm}
              onChange={e => setConfirm(e.target.value)}
              placeholder="Re-enter password"
              className="w-full rounded-lg border border-lightstone bg-white px-3.5 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/60 focus:outline-none focus:border-charcoal transition"
            />
          </div>

          <label className="flex items-start gap-2 text-xs text-warmgrey select-none pt-0.5">
            <input
              type="checkbox"
              checked={accept}
              onChange={e => setAccept(e.target.checked)}
              className="mt-0.5 w-3.5 h-3.5 rounded border-lightstone text-terracotta focus:ring-terracotta"
            />
            <span>
              I agree to the{' '}
              <Link to="/tnc" className="text-charcoal underline underline-offset-2 hover:text-terracotta">Terms</Link>
              {' '}and{' '}
              <Link to="/privacy-policy" className="text-charcoal underline underline-offset-2 hover:text-terracotta">Privacy Policy</Link>.
            </span>
          </label>

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-terracotta hover:bg-charcoal disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold py-2.5 transition"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <SocialAuthButtons role={role} />

        <p className="mt-6 text-center text-xs text-warmgrey">
          Already have an account?{' '}
          <Link
            to={role === 'customer' ? '/login' : `/login?role=${role}`}
            state={location.state}
            className="font-semibold text-charcoal hover:text-terracotta underline underline-offset-2 transition"
          >
            Sign in
          </Link>
        </p>
      </AuthShell>
      <BottomNav />
    </>
  )
}
