import { lazy, Suspense, useEffect, useState } from 'react'
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import Launch from './pages/Launch'
import { hasLaunched } from './lib/launch'
import MainLayout from './layouts/MainLayout'
import Home from './pages/Home'

// Route-level code splitting. Home, the layout and the launch gate stay in the
// entry chunk so first paint never waits on a second request; every other page
// is fetched on navigation. `pages/Legal` exports four named components, so each
// one is mapped onto the default export React.lazy expects.
const Services = lazy(() => import('./pages/Services'))
const ServiceDetail = lazy(() => import('./pages/ServiceDetail'))
const Cities = lazy(() => import('./pages/Cities'))
const CityDetail = lazy(() => import('./pages/CityDetail'))
const FAQ = lazy(() => import('./pages/FAQ'))
const About = lazy(() => import('./pages/About'))
const Support = lazy(() => import('./pages/Support'))
const Messages = lazy(() => import('./pages/Messages'))
const Chat = lazy(() => import('./pages/Chat'))
const DeleteAccount = lazy(() => import('./pages/DeleteAccount'))
const TnC = lazy(() => import('./pages/Legal').then((m) => ({ default: m.TnC })))
const PrivacyPolicy = lazy(() => import('./pages/Legal').then((m) => ({ default: m.PrivacyPolicy })))
const CancellationPolicy = lazy(() => import('./pages/Legal').then((m) => ({ default: m.CancellationPolicy })))
const Credits = lazy(() => import('./pages/Legal').then((m) => ({ default: m.Credits })))
const Cart = lazy(() => import('./pages/Cart'))
const Checkout = lazy(() => import('./pages/Checkout'))
const BookingConfirmed = lazy(() => import('./pages/BookingConfirmed'))
const Login = lazy(() => import('./pages/Login'))
const Signup = lazy(() => import('./pages/Signup'))
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'))
const Account = lazy(() => import('./pages/Account'))
const Bookings = lazy(() => import('./pages/Bookings'))
const BookingDetail = lazy(() => import('./pages/BookingDetail'))
const SubcategoryDetail = lazy(() => import('./pages/SubcategoryDetail'))
const Occasions = lazy(() => import('./pages/Occasions'))
const BundleDetail = lazy(() => import('./pages/BundleDetail'))
const NotFound = lazy(() => import('./pages/NotFound'))

// Shown while a lazy page chunk downloads. Deliberately layout-free and styled
// inline so it cannot depend on CSS that arrives with the page it is waiting for.
function PageFallback() {
  return (
    <div role="status" aria-live="polite" style={{ minHeight: '60vh', display: 'grid', placeItems: 'center' }}>
      <style>{'@keyframes kynd-spin{to{transform:rotate(360deg)}}'}</style>
      <span
        style={{
          width: 28,
          height: 28,
          border: '3px solid rgba(17,24,39,0.15)',
          borderTopColor: 'rgba(17,24,39,0.75)',
          borderRadius: '50%',
          animation: 'kynd-spin 0.8s linear infinite',
        }}
      />
    </div>
  )
}

// Cart feature removed — AuthCartSync no longer required
// function AuthCartSync() { ... }

// Before launch every route renders the landing page. When the countdown hits
// zero the app unlocks and the visitor is dropped on the home page.
function LaunchGate({ children }) {
  const navigate = useNavigate()
  const [launched, setLaunched] = useState(() => hasLaunched())

  useEffect(() => {
    if (launched) return
    const id = setInterval(() => {
      if (!hasLaunched()) return
      clearInterval(id)
      setLaunched(true)
      navigate('/', { replace: true })
    }, 500)
    return () => clearInterval(id)
  }, [launched, navigate])

  return launched ? children : <Launch />
}

export default function App() {
  return (
    <LaunchGate>
      {/* <AuthCartSync /> */}
      <Suspense fallback={<PageFallback />}>
        <Routes>
          {/* Auth pages without header */}
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />

          {/* Main app with header */}
          <Route element={<MainLayout />}>
          <Route path="/" element={<Home />} />
          <Route path="/services" element={<Services />} />
          <Route path="/services/:slug" element={<ServiceDetail />} />
          <Route path="/cities" element={<Cities />} />
          <Route path="/cities/:slug" element={<CityDetail />} />
          <Route path="/partners" element={<Navigate to="/" replace />} />
          <Route path="/frequently-asked-questions" element={<FAQ />} />
          <Route path="/about" element={<About />} />
          <Route path="/support" element={<Support />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/chat/:bookingId" element={<Chat />} />
          <Route path="/delete-account" element={<DeleteAccount />} />
          <Route path="/cart" element={<Cart />} />
          <Route path="/checkout" element={<Checkout />} />
          <Route path="/booking/confirmed" element={<BookingConfirmed />} />
          <Route path="/account" element={<Account />} />
          <Route path="/bookings" element={<Bookings />} />
          <Route path="/bookings/:id" element={<BookingDetail />} />
          <Route path="/help/:slug" element={<SubcategoryDetail />} />
          <Route path="/help" element={<Occasions />} />
          <Route path="/bundles/:slug" element={<BundleDetail />} />
          <Route path="/tnc" element={<TnC />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/cancellation-policy" element={<CancellationPolicy />} />
          <Route path="/credits" element={<Credits />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        </Routes>
      </Suspense>
    </LaunchGate>
  )
}
