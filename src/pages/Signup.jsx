import { useMemo, useState } from 'react'
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { Eye, EyeOff, Mail, Lock, User, Loader2, Check, Building2, Briefcase, Phone, MapPin } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { API_BASE } from '../lib/api'
import KyndWordmark from '../components/KyndWordmark'
import BottomNav from '../components/BottomNav'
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
  const [mobile, setMobile] = useState('')
  const [city, setCity] = useState('Singapore')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [accept, setAccept] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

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

  const onSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return }
    if (password !== confirm) { setError('Passwords do not match.'); return }
    if (!accept) { setError('Please accept the Terms to continue.'); return }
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
          body: JSON.stringify({ companyName, name, email, mobile, city, password }),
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
          body: JSON.stringify({ name, email, mobile, city, password }),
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
    <section className="pt-28 md:pt-32 pb-24 min-h-screen">
      <div className="max-w-md mx-auto px-5 sm:px-6">
        <div className="bg-white rounded-3xl ring-1 ring-lightstone shadow-soft p-6 sm:p-8">
          <div className="text-center">
            <Link to="/"><KyndWordmark className="text-3xl" /></Link>
            <h1 className="font-heading mt-4 text-2xl sm:text-3xl font-extrabold text-charcoal">Create your account</h1>
            <p className="mt-1.5 text-sm text-warmgrey">{activeTab.subtitle}</p>
          </div>

          <div
            role="tablist"
            aria-label="Account type"
            className="mt-6 grid grid-cols-3 gap-1 rounded-full bg-warmlinen p-1"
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

          {error && (
            <div className="mt-5 rounded-xl bg-red-50 text-red-700 text-sm px-4 py-2.5 ring-1 ring-red-100">
              {error}
            </div>
          )}

          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            {role === 'vendor' && (
              <div>
                <label htmlFor="companyName" className="block text-xs font-semibold text-charcoal mb-1.5">Company name</label>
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
                    className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3 py-3 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25"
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
                  className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3 py-3 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25"
                />
              </div>
            </div>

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
                  placeholder={activeTab.emailPlaceholder}
                  className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3 py-3 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25"
                />
              </div>
            </div>

            {(role === 'vendor' || role === 'provider') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mobile" className="block text-xs font-semibold text-charcoal mb-1.5">Mobile number</label>
                  <div className="relative">
                    <Phone className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
                    <input
                      id="mobile"
                      type="tel"
                      autoComplete="tel"
                      required={role === 'provider'}
                      value={mobile}
                      onChange={e => setMobile(e.target.value)}
                      placeholder="+65 9123 4567"
                      className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3 py-3 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="city" className="block text-xs font-semibold text-charcoal mb-1.5">City</label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
                    <input
                      id="city"
                      type="text"
                      value={city}
                      onChange={e => setCity(e.target.value)}
                      placeholder="Singapore"
                      className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-3 py-3 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25"
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="password" className="block text-xs font-semibold text-charcoal mb-1.5">Password</label>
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
                  placeholder="At least 8 characters"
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
              {password && (
                <div className="mt-2">
                  <div className="h-1.5 w-full bg-warmlinen rounded-full overflow-hidden">
                    <div className={`h-full ${strengthColor} transition-all`} style={{ width: `${(strength / 4) * 100}%` }} />
                  </div>
                  <div className="mt-1 text-[11px] text-warmgrey">{strengthLabel}</div>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="confirm" className="block text-xs font-semibold text-charcoal mb-1.5">Confirm password</label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-warmgrey/70" />
                <input
                  id="confirm"
                  type={showPwd ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={e => setConfirm(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full rounded-xl border border-lightstone bg-white pl-10 pr-11 py-3 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25"
                />
                {confirm && confirm === password && (
                  <Check className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-terracotta" />
                )}
              </div>
            </div>

            <label className="flex items-start gap-2 text-sm text-warmgrey select-none">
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
              className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-3 transition"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {loading ? 'Creating account…' : `Create ${activeTab.label.toLowerCase()} account`}
            </button>
          </form>

          <SocialAuthButtons role={role} />

          <p className="mt-5 text-center text-sm text-warmgrey">
            Already have an account?{' '}
            <Link
              to={role === 'customer' ? '/login' : `/login?role=${role}`}
              state={location.state}
              className="font-semibold text-terracotta hover:text-charcoal transition"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
      <BottomNav />
    </section>
  )
}
