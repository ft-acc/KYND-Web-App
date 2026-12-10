import { useEffect } from 'react'
import { Link, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { Home, CalendarDays, MessageSquare, User } from 'lucide-react'
import Header from '../components/Header'
import Footer from '../components/Footer'
import ResumeBookingBar from '../components/ResumeBookingBar'
import { useAuth } from '../context/AuthContext'
import { useBookings } from '../context/BookingsContext'
import { useUnreadMessages } from '../hooks/useUnreadMessages.js'

export default function MainLayout() {
  const { pathname, hash, state } = useLocation()
  const navigate = useNavigate()
  const { isAuthenticated, sessionExpired } = useAuth()
  const { activeCount } = useBookings()
  const unreadMessages = useUnreadMessages()

  // Service detail has its own inline back button and hero, so the global header
  // is hidden there to match the native app design.
  const isServiceDetail = useMatch('/services/:slug')
  const isHelpDetail = useMatch('/help/:slug')
  const isChat = useMatch('/chat/:bookingId')

  useEffect(() => {
    // Selecting an option on the service detail page swaps the slug in place
    // (variant/checkbox picks navigate to a sibling service's URL) — that's
    // not a page change the viewport should jump for.
    if (state?.skipScrollTop) return
    if (hash) {
      const el = document.querySelector(hash)
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return }
    }
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' })
  }, [pathname, hash, state])

  const tabs = [
    { tab: 'home',     path: '/',                                     icon: Home,          label: 'Home',     match: ['/'] },
    { tab: 'bookings', path: isAuthenticated ? '/bookings' : '/login', icon: CalendarDays,  label: 'Bookings', match: ['/bookings', '/booking'], dot: activeCount > 0 },
    { tab: 'messages', path: '/messages',                             icon: MessageSquare, label: 'Messages', match: ['/messages', '/chat'], dot: unreadMessages > 0 },
    { tab: 'profile',  path: isAuthenticated ? '/account' : '/login', icon: User,          label: 'Profile',  match: ['/account', '/login', '/signup'] },
  ]

  const activeTab = tabs.find((t) =>
    t.match.some((m) => (m === '/' ? pathname === '/' : pathname.startsWith(m)))
  )?.tab

  return (
    <div className="min-h-full flex flex-col">
      {!isServiceDetail && !isHelpDetail && !isChat && <Header />}
      {sessionExpired && (
        <div role="status" className="bg-accent-50 ring-1 ring-accent-200 px-4 py-3">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center gap-3">
            <p className="flex-1 min-w-[180px] text-sm text-charcoal">
              Your session expired. Sign in again to access your account and bookings.
            </p>
            <Link to="/login" className="inline-flex rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold px-4 py-2 text-sm">
              Sign in
            </Link>
          </div>
        </div>
      )}
      <main className="flex-1">
        <Outlet />
      </main>
      {!isServiceDetail && !isHelpDetail && !isChat && <Footer />}
      {!isChat && <ResumeBookingBar />}

      {/* Mobile-only bottom tab bar (native app feel) */}
      {!isChat && <nav
        aria-label="Primary"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-sm rounded-t-[26px] border-t border-lightstone/60 shadow-[0_-10px_30px_-14px_rgba(74,46,31,0.25)] tabbar-safe"
      >
        <ul className="grid grid-cols-4">
          {tabs.map(({ tab, path, icon: Icon, label, dot }) => {
            const active = activeTab === tab
            return (
              <li key={tab}>
                <button
                  type="button"
                  onClick={() => navigate(path)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full min-h-[76px] flex flex-col items-center justify-center gap-1.5 pt-3.5 pb-3 transition ${
                    active ? 'text-terracotta' : 'text-warmgrey/70'
                  }`}
                >
                  <span className="relative">
                    <Icon
                      className="w-[22px] h-[22px]"
                      strokeWidth={active ? 2 : 1.75}
                      fill={active ? 'currentColor' : 'none'}
                    />
                    {dot && (
                      <span className="absolute -top-0.5 -right-1 w-2.5 h-2.5 rounded-full bg-red-500 ring-2 ring-white" />
                    )}
                  </span>
                  <span className={`text-[11px] leading-none ${active ? 'font-bold' : 'font-medium'}`}>
                    {label}
                  </span>
                  {dot && <span className="sr-only">(you have active bookings)</span>}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>}
    </div>
  )
}
