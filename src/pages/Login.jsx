import { useState } from 'react'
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

const LOGIN_TABS = [
  { id: 'customer', label: 'Customer', placeholder: 'you@example.com' },
  { id: 'vendor', label: 'Partner', placeholder: 'partner@company.com' },
  { id: 'provider', label: 'Field Agent', placeholder: 'agent@company.com' },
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
    <>
      <Seo title="Sign in" description="Sign in to your Kynd account." path="/login" noindex />
      <AuthShell>
        <h1 className="font-heading text-xl font-bold text-charcoal tracking-tight">
          {role === 'vendor'
            ? 'Partner sign in'
            : role === 'provider'
              ? 'Field Agent sign in'
              : 'Sign in to your account'}
        </h1>

        {role !== 'customer' && (
          <div
            role="tablist"
            aria-label="Partner portal account type"
            className="mt-5 flex items-center gap-1 rounded-lg bg-warmlinen p-1 border border-lightstone/70"
          >
            {LOGIN_TABS.filter((tab) => tab.id !== 'customer').map((tab) => {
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

        {displayError && (
          <div className="mt-4 rounded-lg bg-red-50 border border-red-200/80 text-red-700 text-xs px-3.5 py-2.5">
            {displayError}
          </div>
        )}

        <form onSubmit={onSubmit} className="mt-5 space-y-4" noValidate>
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
              placeholder={activeTab.placeholder}
              className="w-full rounded-lg border border-lightstone bg-white px-3.5 py-2.5 text-sm text-charcoal placeholder:text-warmgrey/60 focus:outline-none focus:border-charcoal transition"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="password" className="block text-xs font-medium text-charcoal">
                Password
              </label>
              {role === 'customer' && (
                <Link to="/forgot-password" className="text-xs font-medium text-terracotta hover:text-charcoal transition">
                  Forgot password?
                </Link>
              )}
            </div>
            <div className="relative">
              <input
                id="password"
                type={showPwd ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Enter your password"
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

          <label className="flex items-center gap-2 text-xs text-warmgrey select-none">
            <input
              type="checkbox"
              checked={remember}
              onChange={e => setRemember(e.target.checked)}
              className="w-3.5 h-3.5 rounded border-lightstone text-terracotta focus:ring-terracotta"
            />
            Keep me signed in
          </label>

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-terracotta hover:bg-charcoal disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold py-2.5 transition"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <SocialAuthButtons role={role} />

        <p className="mt-6 text-center text-xs text-warmgrey">
          Don&apos;t have an account?{' '}
          <Link
            to={role === 'customer' ? '/signup' : `/signup?role=${role}`}
            state={location.state}
            className="font-semibold text-charcoal hover:text-terracotta underline underline-offset-2 transition"
          >
            Sign up
          </Link>
        </p>

        {role === 'customer' && (
          <p className="mt-4 pt-4 border-t border-lightstone/70 text-center text-[11px] text-warmgrey">
            Kynd Partner or Field Agent?{' '}
            <a
              href={import.meta.env.VITE_PARTNER_PORTAL_URL || '/login?role=vendor'}
              className="font-medium text-charcoal/80 hover:text-terracotta underline underline-offset-2 transition"
            >
              Partner Portal
            </a>
            {' · '}
            <a
              href={import.meta.env.VITE_AGENT_PORTAL_URL || '/login?role=provider'}
              className="font-medium text-charcoal/80 hover:text-terracotta underline underline-offset-2 transition"
            >
              Field Agent Portal
            </a>
          </p>
        )}
      </AuthShell>
      <BottomNav />
    </>
  )
}
