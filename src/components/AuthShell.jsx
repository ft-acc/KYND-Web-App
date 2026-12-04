import { Link } from 'react-router-dom'
import { ShieldCheck, CheckCircle2, Sparkles } from 'lucide-react'
import KyndWordmark from './KyndWordmark'

const ROLE_COPY = {
  customer: {
    badge: 'Customer Portal',
    headline: 'Trusted help for every corner of your home.',
    body: 'Book verified professionals in minutes, manage recurring visits, and track every service in one place.',
    points: [
      'Background-checked & insured field agents',
      'Transparent upfront pricing with no hidden fees',
      'Flexible rescheduling & live support',
    ],
  },
  vendor: {
    badge: 'Partner OS',
    headline: 'Run your service team with clarity.',
    body: 'Manage bookings, dispatch staff, track payouts, and grow your recurring clients from one dashboard.',
    points: [
      'Real-time job dispatch & team scheduling',
      'Automated weekly payout statements',
      'Dedicated partner operations support',
    ],
  },
  provider: {
    badge: 'Field Agent Portal',
    headline: 'Your daily schedule, simplified.',
    body: 'View upcoming visits, navigate to jobs, and mark completed work seamlessly on the go.',
    points: [
      'Clear daily & upcoming visit timeline',
      'Instant job updates & client notes',
      'Direct communication when you need help',
    ],
  },
}

export default function AuthShell({ role = 'customer', children }) {
  const copy = ROLE_COPY[role] || ROLE_COPY.customer

  return (
    <section className="pt-24 md:pt-28 pb-24 min-h-screen bg-warmlinen">
      <div className="max-w-4xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 md:grid-cols-12 rounded-[2rem] bg-white shadow-[0_24px_60px_-20px_rgba(74,46,31,0.18)] ring-1 ring-black/[0.06] overflow-hidden">
          {/* Left editorial brand panel (desktop) */}
          <aside className="hidden md:flex md:col-span-5 flex-col justify-between bg-charcoal text-white p-8 lg:p-10 relative overflow-hidden">
            <div
              className="pointer-events-none absolute -top-24 -right-24 w-64 h-64 rounded-full opacity-25 blur-3xl"
              style={{ background: 'radial-gradient(circle, #A95F45 0%, transparent 70%)' }}
            />
            <div
              className="pointer-events-none absolute -bottom-24 -left-24 w-64 h-64 rounded-full opacity-20 blur-3xl"
              style={{ background: 'radial-gradient(circle, #7A8D72 0%, transparent 70%)' }}
            />

            <div className="relative z-10">
              <Link to="/" className="inline-block">
                <KyndWordmark className="text-3xl !text-white" />
              </Link>

              <div className="mt-8 inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1 text-[11px] font-semibold tracking-wide uppercase text-warmlinen/90">
                <Sparkles className="w-3 h-3 text-terracotta" />
                {copy.badge}
              </div>

              <h2 className="mt-4 font-heading text-2xl lg:text-[26px] font-extrabold leading-tight tracking-tight text-white">
                {copy.headline}
              </h2>
              <p className="mt-3 text-sm text-white/70 leading-relaxed">
                {copy.body}
              </p>

              <ul className="mt-8 space-y-3">
                {copy.points.map((point) => (
                  <li key={point} className="flex items-start gap-2.5 text-xs text-white/85 leading-snug">
                    <CheckCircle2 className="w-4 h-4 text-sage shrink-0 mt-0.5" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="relative z-10 pt-8 mt-8 border-t border-white/10 flex items-center gap-2 text-xs text-white/60">
              <ShieldCheck className="w-4 h-4 text-sage shrink-0" />
              <span>Verified &amp; insured service network across Singapore</span>
            </div>
          </aside>

          {/* Right form panel */}
          <div className="md:col-span-7 p-6 sm:p-9 lg:p-10">
            <div className="md:hidden text-center mb-5">
              <Link to="/"><KyndWordmark className="text-3xl" /></Link>
            </div>
            {children}
          </div>
        </div>

        <p className="mt-6 text-center text-[11px] text-warmgrey/80 px-4">
          By continuing, you agree to our{' '}
          <Link to="/tnc" className="underline hover:text-charcoal">Terms</Link> and{' '}
          <Link to="/privacy-policy" className="underline hover:text-charcoal">Privacy Policy</Link>.
        </p>
      </div>
    </section>
  )
}
