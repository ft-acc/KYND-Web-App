import { API_BASE } from '../lib/api'

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  )
}

function FacebookIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#1877F2"
        d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.97h-1.513c-1.491 0-1.956.93-1.956 1.886v2.268h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z"
      />
    </svg>
  )
}

export default function SocialAuthButtons({ role = 'customer' }) {
  const base = encodeURIComponent(import.meta.env.BASE_URL || '/')
  const qs = `role=${encodeURIComponent(role)}&base=${base}`

  return (
    <div className="mt-5">
      <div className="relative flex items-center justify-center">
        <div className="w-full border-t border-lightstone" />
        <span className="bg-white px-3 text-xs text-warmgrey whitespace-nowrap">or continue with</span>
        <div className="w-full border-t border-lightstone" />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <a
          href={`${API_BASE}/auth/oauth/google?${qs}`}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-lightstone bg-white hover:bg-warmlinen/60 hover:border-charcoal/25 px-3 py-2.5 text-sm font-semibold text-charcoal transition"
        >
          <GoogleIcon />
          <span>Google</span>
        </a>
        <a
          href={`${API_BASE}/auth/oauth/facebook?${qs}`}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-lightstone bg-white hover:bg-warmlinen/60 hover:border-charcoal/25 px-3 py-2.5 text-sm font-semibold text-charcoal transition"
        >
          <FacebookIcon />
          <span>Facebook</span>
        </a>
      </div>
    </div>
  )
}
