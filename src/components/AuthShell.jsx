import { Link } from 'react-router-dom'
import KyndWordmark from './KyndWordmark'

export default function AuthShell({ children }) {
  return (
    <section className="pt-28 md:pt-32 pb-24 min-h-screen bg-warmlinen">
      <div className="max-w-[420px] mx-auto px-4 sm:px-0">
        <div className="mb-6 text-center">
          <Link to="/" className="inline-block">
            <KyndWordmark className="text-3xl" />
          </Link>
        </div>

        <div className="rounded-2xl bg-white border border-lightstone/90 p-6 sm:p-8">
          {children}
        </div>

        <p className="mt-5 text-center text-xs text-warmgrey/80">
          By continuing, you agree to our{' '}
          <Link to="/tnc" className="underline hover:text-charcoal">Terms</Link> and{' '}
          <Link to="/privacy-policy" className="underline hover:text-charcoal">Privacy Policy</Link>.
        </p>
      </div>
    </section>
  )
}
