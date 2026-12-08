import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckCircle2, Loader2, AlertTriangle } from 'lucide-react'
import AuthShell from '../components/AuthShell'
import Seo from '../components/Seo'
import { API_BASE } from '../lib/api'

export default function VerifyEmail() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') || ''
  const [status, setStatus] = useState(token ? 'verifying' : 'error')
  const [message, setMessage] = useState(token ? '' : 'Missing verification token.')

  useEffect(() => {
    if (!token) return
    let active = true
    fetch(`${API_BASE}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!active) return
        if (!res.ok) {
          setStatus('error')
          setMessage(data.error || 'This verification link is invalid or has expired.')
          return
        }
        setStatus('verified')
      })
      .catch(() => {
        if (!active) return
        setStatus('error')
        setMessage('Could not verify your email right now. Please try again.')
      })
    return () => { active = false }
  }, [token])

  return (
    <>
      <Seo title="Confirm email" description="Confirm your Kynd email address." path="/verify-email" noindex />
      <AuthShell>
        <div className="text-center py-4">
          {status === 'verifying' && (
            <>
              <Loader2 className="w-10 h-10 mx-auto text-terracotta animate-spin" />
              <h1 className="mt-4 font-heading text-xl font-bold text-charcoal">Confirming your email…</h1>
              <p className="mt-2 text-sm text-warmgrey">Just a moment while we verify your link.</p>
            </>
          )}
          {status === 'verified' && (
            <>
              <div className="mx-auto w-12 h-12 rounded-full bg-sage/15 text-sage grid place-items-center">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <h1 className="mt-4 font-heading text-xl font-bold text-charcoal">Email confirmed</h1>
              <p className="mt-2 text-sm text-warmgrey">Your Kynd account is verified and ready for booking.</p>
              <Link
                to="/services"
                className="mt-6 inline-block rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold px-6 py-2.5 text-sm transition"
              >
                Browse services
              </Link>
            </>
          )}
          {status === 'error' && (
            <>
              <div className="mx-auto w-12 h-12 rounded-full bg-red-50 text-red-600 grid place-items-center">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <h1 className="mt-4 font-heading text-xl font-bold text-charcoal">Verification failed</h1>
              <p className="mt-2 text-sm text-warmgrey">{message}</p>
              <Link
                to="/login"
                className="mt-6 inline-block rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold px-6 py-2.5 text-sm transition"
              >
                Go to sign in
              </Link>
            </>
          )}
        </div>
      </AuthShell>
    </>
  )
}
