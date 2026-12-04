import { useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, Mail, Lock, Loader2, User, Building2, Briefcase } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { API_BASE } from '../lib/api'
import KyndWordmark from '../components/KyndWordmark'
import Seo from '../components/Seo'
import BottomNav from '../components/BottomNav'
import SocialAuthButtons from '../components/SocialAuthButtons'

const safeRedirect = (target, fallback = '/') => {
  if (typeof target !== 'string') return fallback
  if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) return fallback
  if (target === '/login' || target === '/signup') return fallback
  return target
}

const LOGIN_TABS = [
  {
    id: 'customer',
    label: 'Customer',
    icon: User,
    subtitle: 'Sign in to manage your bookings.',
    placeholder: 'you@example.com',
  },
  {
    id: 'vendor',
    label: 'Vendor',
    icon: Building2,
    subtitle: 'Sign in to your Partner OS dashboard.',
    placeholder: 'partner@company.com',
  },
  {
    id: 'provider',
    label: 'Provider',
    icon: Briefcase,
    subtitle: 'Sign in to your field agent portal.',
    placeholder: 'agent@company.com',
  },
]

const VALID_TABS = new Set(LOGIN_TABS.map(t => t.id))

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const redirectTo = safeRedirect(location.state?.from, '/')

  const paramRole = searchParams.get('role')
  const role = VALID_TABS.has(paramRole) ? paramRole : 'customer'
  const oauthError = searchParams.get('oauth_error') || ''
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const activeTab = LOGIN_TABS.find(t => t.id === role) || LOGIN_TABS[0]
  const displayError = error || oauthError

  const switchRole = (nextRole) => {
    setError('')
    const next = new URLSearchParams(searchParams)
    next.delete('oauth_error')
    if (nextRole === 'customer') {
      next.delete('role')
    } else {
      next.set('role', nextRole)
    }
    setSearchParams(next, { replace: true })
  }

  const onSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      if (role === 'customer') {
        await login({ email, password })
        navigate(redirectTo, { replace: true })
        return
      }

      const normalizedEmail = String(email).trim().toLowerCase()
      if (!normalizedEmail || !password) {
        throw new Error('Email and password are required.')
      }

      const base = import.meta.env.BASE_URL
      if (role === 'vendor') {
        const res = await fetch(`${API_BASE}/auth/vendor-login`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: normalizedEmail, password }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Unable to sign in.')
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
        const res = await fetch(`${API_BASE}/auth/provider-login`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: normalizedEmail, password }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'Unable to sign in.')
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
      setError(err.message || 'Unable to sign in.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="pt-28 md:pt-32 pb-24 min-h-screen">
      <Seo title="Sign in" description="Sign in to your Kynd account." path="/login" noindex />
      <div className="max-w-md mx-auto px-5 sm:px-6">
        <div className="bg-white rounded-3xl ring-1 ring-lightstone shadow-soft p-6 sm:p-8">
          <div className="text-center">
            <Link to="/"><KyndWordmark className="text-3xl" /></Link>
            <h1 className="font-heading mt-4 text-2xl sm:text-3xl font-extrabold text-charcoal">Welcome back</h1>
            <p className="mt-1.5 text-sm text-warmgrey">{activeTab.subtitle}</p>
          </div>

          <div
            role="tablist"
            aria-label="Account type"
            className="mt-6 grid grid-cols-3 gap-1 rounded-full bg-warmlinen p-1"
          >
            {LOGIN_TABS.map((tab) => {
              const Icon = tab.icon
              const isActive = role === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => switchRole(tab.id)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-full py-2.5 px-2 text-xs sm:text-sm transition ${
                    isActive
                      ? 'bg-white font-semibold text-charcoal shadow-sm'
                      : 'font-medium text-warmgrey hover:text-charcoal'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-terracotta' : ''}`} />
                  <span>{tab.label}</span>
                </button>
              )
            })}
          </div>

          {displayError && (
            <div className="mt-5 rounded-xl bg-red-50 text-red-700 text-sm px-4 py-2.5 ring-1 ring-red-100">
              {displayError}
            </div>
          )}

          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="email" className="block text-xs font-semibold text-charcoal mb-1.5">Email</label>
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
                  placeholder={activeTab.placeholder}
                  className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3 py-3 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="password" className="block text-xs font-semibold text-charcoal">Password</label>
                {role === 'customer' && (
                  <Link to="/forgot-password" className="text-xs font-medium text-terracotta hover:text-charcoal">Forgot?</Link>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
                <input
                  id="password"
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Your password"
                  className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-11 py-3 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd(s => !s)}
                  aria-label={showPwd ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-warmgrey/70 hover:text-charcoal"
                >
                  {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-warmgrey select-none">
              <input
                type="checkbox"
                checked={remember}
                onChange={e => setRemember(e.target.checked)}
                className="w-4 h-4 rounded border-lightstone text-terracotta focus:ring-terracotta"
              />
              Remember me
            </label>

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-3 transition"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {loading ? 'Signing in…' : `Sign in as ${activeTab.label}`}
            </button>
          </form>

          <SocialAuthButtons role={role} />

          <p className="mt-5 text-center text-sm text-warmgrey">
            New to Kynd?{' '}
            <Link
              to={role === 'customer' ? '/signup' : `/signup?role=${role}`}
              state={location.state}
              className="font-semibold text-terracotta hover:text-charcoal transition"
            >
              Create {activeTab.label.toLowerCase()} account
            </Link>
          </p>
        </div>

        <p className="mt-6 text-center text-[11px] text-warmgrey/70 px-4">
          By continuing, you agree to our{' '}
          <Link to="/tnc" className="underline">Terms</Link> and{' '}
          <Link to="/privacy-policy" className="underline">Privacy Policy</Link>.
        </p>
      </div>
      <BottomNav />
    </section>
  )
}
