import { useState, useEffect, useRef } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { CreditCard, Banknote, ShieldCheck, User, Info } from 'lucide-react'
import { useCart } from '../context/CartContext'
import { useBookings } from '../context/BookingsContext'
import { useAuth } from '../context/AuthContext'
import { API_BASE, apiFetch, appUrl } from '../lib/api'
import { usePrefillDetails, rememberedPayment } from '../lib/lastBooking'
import { saveLastOrder } from '../lib/lastOrder'
import { formatSingaporePhoneInput, isValidSingaporePhone } from '../lib/phone'
import { pickBestOffer } from '../lib/offers'
import SingaporeNotice from '../components/SingaporeNotice'

const PAY_METHODS = [
  { id: 'card', label: 'Card', icon: CreditCard },
  { id: 'cod', label: 'Cash after service', icon: Banknote }
]

const Field = ({ label, children }) => (
  <label className="block">
    <span className="block text-xs font-semibold text-charcoal mb-1.5">{label}</span>
    {children}
  </label>
)

const inputCls = 'w-full rounded-lg border border-lightstone px-3 py-2 text-sm focus:outline-none focus:border-terracotta focus:ring-2 focus:ring-terracotta/25'

const NOTES_MAX = 500
const CHECKOUT_STEPS = ['Details', 'Payment', 'Review & pay']

export default function Checkout() {
  const { items: cartItems, clear } = useCart()
  const { addBooking, bookings } = useBookings()
  const { token, user } = useAuth()
  const { state, pathname } = useLocation()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [cities, setCities] = useState([])
  const [selectedArea, setSelectedArea] = useState('')
  const [pincode, setPincode] = useState('')
  const [notes, setNotes] = useState(() => state?.notes || '')
  const [pay, setPay] = useState('card')
  const [submitting, setSubmitting] = useState(false)
  const [payError, setPayError] = useState(null)
  const [resendingVerify, setResendingVerify] = useState(false)
  const [verifySentMsg, setVerifySentMsg] = useState('')
  const [serverQuote, setServerQuote] = useState(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteRetry, setQuoteRetry] = useState(0)
  // Three-step wizard: details → payment → review & pay. ServiceDetail can hand
  // off at step 2 when it already collected the contact + address.
  const [step, setStep] = useState(() => (state?.step === 2 ? 2 : 1))
  const [agreed, setAgreed] = useState(false)
  const [stepError, setStepError] = useState('')

  // A returning customer's details — saved profile first, else most recent booking.
  const prefill = usePrefillDetails()
  const [autofilled, setAutofilled] = useState(null)
  const prefilled = useRef(false)
  const addressPrefilled = useRef(false)
  const restoredCheckoutDraft = useRef(null)
  if (restoredCheckoutDraft.current === null) {
    try {
      const raw = sessionStorage.getItem('kynd.checkoutDraft')
      restoredCheckoutDraft.current = raw ? JSON.parse(raw) : {}
      if (raw) sessionStorage.removeItem('kynd.checkoutDraft')
    } catch {
      restoredCheckoutDraft.current = {}
    }
  }
  const draft = restoredCheckoutDraft.current || {}
  // A bundle hand-off (BundleDetail → cart → checkout): the slug, campaign code
  // and ticked add-ons live here so the server can re-price the bundle. The
  // discount and fee are always computed server-side from these ids.
  const bundleDraft = useRef(undefined)
  if (bundleDraft.current === undefined) {
    try {
      const raw = sessionStorage.getItem('kynd.bundleDraft')
      bundleDraft.current = raw ? JSON.parse(raw) : null
    } catch {
      bundleDraft.current = null
    }
  }
  const bundleInfo = bundleDraft.current || null
  const bundleSlug = bundleInfo?.bundleSlug || null
  const campaignCode = bundleInfo?.campaignCode || null
  const addOns = Array.isArray(state?.addOns) && state.addOns.length > 0
    ? state.addOns
    : Array.isArray(bundleInfo?.addOns) ? bundleInfo.addOns : []
  const items = Array.isArray(state?.items) && state.items.length > 0
    ? state.items
    : Array.isArray(draft.items) && draft.items.length > 0
      ? draft.items
      : cartItems
  const subtotal = items.reduce((sum, it) => sum + Number(it.priceFrom || 0) * Number(it.qty || 1), 0)
  const hasBooked = Array.isArray(bookings) && bookings.some(b => b.status !== 'cancelled')
  const explicitOffer = state?.offer || draft.offer || null
  const autoOffer = !explicitOffer
    ? pickBestOffer({
        subtotal,
        selectedServiceCount: items.length,
        hasBooked,
        referralCreditCount: user?.availableReferralCredits || 0,
      })
    : null
  const activeOffer = explicitOffer || autoOffer
  const schedule = state?.schedule || draft.schedule || 'scheduled'
  const scheduledAt = state?.scheduledAt || draft.scheduledAt || ''
  const cadence = state?.cadence || draft.cadence || 'weekly'
  const recurrence = state?.recurrence || draft.recurrence || null

  useEffect(() => {
    if (!draft || !Object.keys(draft).length) return
    if (draft.name) setName(draft.name)
    if (draft.phone) setPhone(draft.phone)
    if (draft.address) setAddress(draft.address)
    if (draft.city) setCity(draft.city)
    if (draft.selectedArea) setSelectedArea(draft.selectedArea)
    if (draft.pincode) setPincode(draft.pincode)
    if (draft.notes) setNotes(draft.notes)
    if (draft.pay) setPay(draft.pay)
  }, [])
  const quotePayload = {
    items,
    addOns,
    schedule,
    recurrence: recurrence || null,
    scheduledAt: scheduledAt || null,
    offer: activeOffer,
    referralCode: state?.referralCode || null,
    bundleSlug,
    campaignCode,
  }
  const quoteKey = JSON.stringify(quotePayload)

  useEffect(() => {
    if (!token || !items.length) {
      setQuoteLoading(false)
      return
    }
    let ignore = false
    setQuoteLoading(true)
    setServerQuote(null)
    setPayError(null)
    const headers = { 'Content-Type': 'application/json' }
    apiFetch(`${API_BASE}/payments/quote`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: quoteKey,
    })
      .then(async response => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Could not price this order.')
        if (!ignore) setServerQuote({ key: quoteKey, token, data })
      })
      .catch(error => {
        if (!ignore) {
          setServerQuote(null)
          setPayError(error.message)
        }
    })
      .finally(() => {
        if (!ignore) setQuoteLoading(false)
      })
    return () => { ignore = true }
  }, [items.length, token, quoteKey, quoteRetry])

  useEffect(() => {
    prefilled.current = false
    addressPrefilled.current = false
  }, [user?.id])

  useEffect(() => {
    if (!prefill || prefilled.current) return
    prefilled.current = true
    setName(prev => prev || prefill.name || '')
    setPhone(prev => (prev && prev !== '+65' ? prev : (prefill.phone ? formatSingaporePhoneInput(prefill.phone) : prev)))
    setAddress(prev => prev || prefill.address || '')
    setPincode(prev => prev || prefill.pincode || '')
    const remembered = rememberedPayment(prefill.payment, PAY_METHODS.map(p => p.id))
    if (remembered) setPay(prev => (prev === 'card' ? remembered : prev))
    if (prefill.source && prefill.address) setAutofilled(prefill.source)
  }, [prefill])

  // City and area wait for the city list: restoring an area that is not in the
  // dropdown would leave the select blank while the state still held a value.
  useEffect(() => {
    if (!prefill?.city || addressPrefilled.current || cities.length === 0) return
    const match = cities.find(c => c.name.toLowerCase() === prefill.city.toLowerCase())
    if (!match) return
    addressPrefilled.current = true
    setCity(match.name)
    if (prefill.area && (match.areas || []).includes(prefill.area)) {
      setSelectedArea(prev => prev || prefill.area)
    }
  }, [prefill, cities])

  // Booking for somewhere else: drop the remembered address, keep name and phone.
  const clearAddress = () => {
    setAddress('')
    setSelectedArea('')
    setPincode('')
    setAutofilled(null)
  }

  // Fetch cities from API
  useEffect(() => {
    const fetchCities = async () => {
      try {
        const response = await fetch(`${API_BASE}/cities`)
        if (!response.ok) {
          throw new Error('Failed to fetch cities')
        }
        const result = await response.json()
        const data = result.data || []
        // Transform backend city data to match frontend format
        const transformedCities = data.map(city => ({
          id: city.id,
          slug: city.cityName.toLowerCase().replace(/\s+/g, '-'),
          name: city.cityName,
          tagline: `Trusted house help across ${city.cityName}.`,
          img: '',
          areas: city.areas || []
        }))
        setCities(transformedCities)
        // Default to the first city, unless a returning customer's own city was
        // already restored.
        if (transformedCities.length > 0) {
          setCity(prev => prev || transformedCities[0].name)
        }
      } catch (error) {
        console.error('Error fetching cities:', error)
      }
    }

    fetchCities()
  }, [])

  // Get areas for selected city from API response
  const selectedCityData = cities.find(c => c.name === city)
  const cityAreas = selectedCityData?.areas || []

  const handleAreaChange = (e) => {
    const value = e.target.value
    setSelectedArea(value)
  }

  if (items.length === 0) return <Navigate to="/cart" replace />

  const quoteMatchesCurrent = serverQuote?.key === quoteKey && serverQuote?.token === token
  const pricedQuote = quoteMatchesCurrent ? serverQuote.data : null
  const displayTotal = pricedQuote?.total ?? subtotal

  const buildOrder = () => {
    return {
      items: pricedQuote?.items || items,
      addOns: pricedQuote?.addOns || addOns,
      total: displayTotal,
      schedule, scheduledAt, cadence, recurrence,
      offer: activeOffer,
      referralCode: pricedQuote?.referralCode || state?.referralCode || null,
      bundleSlug: pricedQuote?.bundleSlug || bundleSlug,
      campaignCode: pricedQuote?.campaignCode || campaignCode,
      contact: { name, phone, address, city, pincode, area: selectedArea },
      notes: notes.trim(),
      payment: pay
    }
  }

  // Persist the booking on the backend and route to the confirmation page.
  const finalizeBooking = async (order) => {
    const headers = { 'Content-Type': 'application/json' }
    const response = await apiFetch(`${API_BASE}/bookings`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify(order)
    })
    const data = await response.json()
    if (!response.ok) {
      throw new Error(data.error || 'Failed to create booking')
    }
    // Store the database ID from the backend response, plus the recurrence the
    // server normalized (it owns the planned visit dates).
    const orderWithId = {
      ...order,
      bookingId: data.bookingId,
      id: data.id,
      placedAt: data.placedAt,
      total: data.total ?? order.total,
      items: data.items || order.items,
      addOns: data.addOns || order.addOns,
      discount: data.discount ?? order.discount,
      bundleDiscount: data.bundleDiscount ?? order.bundleDiscount,
      campaignDiscount: data.campaignDiscount ?? order.campaignDiscount,
      bookingFee: data.bookingFee ?? order.bookingFee,
      bundleSlug: data.bundleSlug ?? order.bundleSlug,
      campaignCode: data.campaignCode ?? order.campaignCode,
      provider: data.provider,
      cadence: data.cadence || order.cadence,
      recurrence: data.recurrence || order.recurrence,
    }
    saveLastOrder(user?.id, orderWithId)
    addBooking(orderWithId)
    clear()
    // The bundle identity is spent once the order exists; a later single-service
    // booking must not inherit the bundle discount.
    try { sessionStorage.removeItem('kynd.bundleDraft') } catch {}
    navigate('/booking/confirmed', { state: orderWithId, replace: true })
  }

  const isValidPincode = (v) => /^\d{6}$/.test(v)

  const hasErrors = () => {
    const next = {}
    if (!name.trim()) next.name = 'Required'
    if (!phone.trim()) next.phone = 'Required'
    else if (!isValidSingaporePhone(phone)) next.phone = 'Enter a valid Singapore mobile number'
    if (!address.trim()) next.address = 'Required'
    if (!city) next.city = 'Required'
    if (!selectedArea) next.area = 'Required'
    if (!pincode.trim()) next.pincode = 'Required'
    else if (!isValidPincode(pincode.trim())) next.pincode = 'Enter a valid 6-digit postal code'
    return next
  }

  const saveDraftAndSignIn = () => {
    try {
      sessionStorage.setItem('kynd.checkoutDraft', JSON.stringify({
        name, phone, address, city, selectedArea, pincode, notes, pay,
        schedule, scheduledAt, cadence, recurrence,
        items, offer: activeOffer,
      }))
    } catch {}
    navigate('/login', { state: { from: pathname } })
  }

  // Step 1 → 2 validates the details, 2 → 3 needs a priced quote and a signed-in
  // customer, and only step 3 actually submits the order.
  const goNext = () => {
    if (step === 1) {
      const nextErrors = hasErrors()
      if (Object.keys(nextErrors).length) {
        setStepError(
          nextErrors.name || nextErrors.phone || nextErrors.address || nextErrors.area ||
            nextErrors.pincode || 'Please complete your details.'
        )
        return
      }
      setStepError('')
      setPayError(null)
      setStep(2)
      return
    }
    if (step === 2) {
      if (!token) {
        saveDraftAndSignIn()
        return
      }
      if (!quoteMatchesCurrent || quoteLoading || !pricedQuote) {
        setPayError('Please wait while we confirm the current price.')
        return
      }
      setStepError('')
      setPayError(null)
      setStep(3)
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    if (step < 3) {
      goNext()
      return
    }
    if (!agreed) {
      setPayError('Please accept the terms to continue.')
      return
    }
    if (!token) {
      saveDraftAndSignIn()
      return
    }
    if (!quoteMatchesCurrent || quoteLoading || !pricedQuote) {
      setPayError('Please wait while we confirm the current price.')
      return
    }
    const nextErrors = hasErrors()
    if (Object.keys(nextErrors).length) {
      alert(nextErrors.phone || nextErrors.pincode || nextErrors.address || 'Please complete your address.')
      return
    }
    setPayError(null)
    setSubmitting(true)

    const order = buildOrder()

    // Cash after service: no online payment, create the booking directly.
    if (pay === 'cod') {
      try {
        await finalizeBooking(order)
      } catch (error) {
        console.error('Booking error:', error)
        alert(error.message || 'Failed to create booking. Please try again.')
      } finally {
        setSubmitting(false)
      }
      return
    }

    // Online payment via Airwallex Hosted Payment Page: create a PaymentIntent and redirect.
    try {
      const res = await apiFetch(`${API_BASE}/payments/create-intent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          items: items,
          addOns: addOns,
          schedule: order.schedule,
          scheduledAt: order.scheduledAt || null,
          offer: order.offer || null,
          referralCode: order.referralCode || null,
          recurrence: order.recurrence || null,
          cadence: order.cadence || null,
          notes: order.notes || '',
          contact: order.contact,
          bundleSlug: order.bundleSlug || null,
          campaignCode: order.campaignCode || null,
          returnUrl: appUrl('/booking/confirmed'),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to start payment')
      order.bookingId = data.bookingId
      order.total = data.pricedTotal
      order.items = data.items || order.items
      order.addOns = data.addOns || order.addOns
      order.discount = data.discount ?? order.discount
      order.bundleDiscount = data.bundleDiscount ?? order.bundleDiscount
      order.campaignDiscount = data.campaignDiscount ?? order.campaignDiscount
      order.bookingFee = data.bookingFee ?? order.bookingFee
      order.bundleSlug = data.bundleSlug ?? order.bundleSlug
      order.campaignCode = data.campaignCode ?? order.campaignCode

      // Store order data for verification after payment redirect
      localStorage.setItem('kynd.pendingOrder', JSON.stringify({
        bookingId: data.bookingId,
        intentId: data.id,
        order,
      }))

      // Redirect to Hosted Payment Page
      const { init } = await import('@airwallex/components-sdk')
      const AIRWALLEX_ENV = import.meta.env.VITE_AIRWALLEX_ENV || 'prod'
      const { payments } = await init({
        env: AIRWALLEX_ENV,
        enabledElements: ['payments'],
      })

      const checkoutOptions = {
        intent_id: data.id,
        client_secret: data.clientSecret,
        currency: data.currency,
        country_code: 'SG',
      }
      if (data.recurring && data.airwallexCustomerId) {
        checkoutOptions.mode = 'recurring'
        checkoutOptions.recurringOptions = {
          card: {
            next_triggered_by: 'merchant',
            merchant_trigger_reason: 'scheduled',
            currency: data.currency,
          },
        }
      }
      payments.redirectToCheckout(checkoutOptions)
    } catch (error) {
      console.error('Payment init error:', error)
      alert(error.message || 'Could not start payment. Please try again.')
      setSubmitting(false)
    }
  }

  const sgt = { timeZone: 'Asia/Singapore' }
  const MAX_CASH_TOTAL = 250
  const isRecurring = schedule === 'recurring'
  const cashBlockedByCap = !isRecurring && Number(displayTotal) > MAX_CASH_TOTAL
  useEffect(() => {
    if ((isRecurring || cashBlockedByCap) && pay === 'cod') setPay('card')
  }, [isRecurring, cashBlockedByCap, pay])

  const visiblePayMethods = (isRecurring || cashBlockedByCap)
    ? PAY_METHODS.filter(p => p.id !== 'cod')
    : PAY_METHODS

  const scheduleLabel = schedule === 'instant'
    ? 'ASAP — Field Agent arrives ASAP'
    : schedule === 'scheduled'
      ? `Scheduled${scheduledAt ? ` for ${new Date(scheduledAt).toLocaleString('en-SG', sgt)}` : ''}`
      : `Recurring (${cadence})`

  const hasWellnessItem = items.some((it) =>
    /wellness|massage/i.test(`${it.category || ''} ${it.subcategory || ''} ${it.name || ''}`)
  )

  return (
    <section className="pt-32 md:pt-36 pb-16">
      <div className="max-w-5xl mx-auto px-6">
        <nav className="text-xs text-warmgrey mb-4">
          <Link to="/" className="hover:text-accent-700">Home</Link>
          <span className="mx-1.5">›</span>
          <Link to="/cart" className="hover:text-accent-700">Cart</Link>
          <span className="mx-1.5">›</span>
          <span className="text-charcoal">Checkout</span>
        </nav>
        <h1 className="font-heading text-3xl md:text-4xl font-extrabold text-charcoal">Checkout</h1>

        <SingaporeNotice className="mt-4" />

        {!token && (
          <div className="mt-5 rounded-2xl border border-terracotta/30 bg-accent-50/80 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-bold text-charcoal">Already have an account?</div>
              <p className="text-xs text-warmgrey mt-0.5">
                Sign in to auto-fill your saved details and keep your booking ready.
              </p>
            </div>
            <button
              type="button"
              onClick={saveDraftAndSignIn}
              className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-terracotta hover:bg-charcoal text-white text-xs font-semibold px-4 py-2 transition"
            >
              <User className="w-3.5 h-3.5" />
              Sign in
            </button>
          </div>
        )}

        {hasWellnessItem && (
          <div className="mt-5 rounded-2xl border border-terracotta/30 bg-warmlinen p-4 flex items-start gap-3">
            <Info className="w-4 h-4 text-terracotta shrink-0 mt-0.5" />
            <div className="text-xs text-charcoal leading-relaxed">
              <span className="font-bold">Women-only service:</span> Wellness @ Home treatments are exclusively for female clients and delivered by female therapists.
            </div>
          </div>
        )}

        {user && user.emailVerified === false && (
          <div className="mt-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold">Please confirm your email address before booking</div>
              <p className="text-xs text-amber-900 mt-0.5">
                We sent a confirmation link to <strong>{user.email}</strong>. Click it to unlock checkout.
              </p>
              {verifySentMsg && <p className="text-xs font-semibold text-sage mt-1">{verifySentMsg}</p>}
            </div>
            <button
              type="button"
              disabled={resendingVerify}
              onClick={async () => {
                setResendingVerify(true)
                setVerifySentMsg('')
                try {
                  const res = await apiFetch(`${API_BASE}/auth/resend-verification`, {
                    method: 'POST',
                    credentials: 'include',
                  })
                  const d = await res.json().catch(() => ({}))
                  setVerifySentMsg(res.ok ? 'Verification link resent — check your inbox.' : (d.error || 'Could not resend email.'))
                } catch {
                  setVerifySentMsg('Could not resend email.')
                } finally {
                  setResendingVerify(false)
                }
              }}
              className="rounded-full bg-charcoal hover:bg-terracotta text-white text-xs font-semibold px-4 py-2 transition disabled:opacity-60"
            >
              {resendingVerify ? 'Sending…' : 'Resend confirmation email'}
            </button>
          </div>
        )}

        <ol className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold" aria-label="Checkout steps">
          {CHECKOUT_STEPS.map((label, index) => {
            const number = index + 1
            const active = step === number
            const done = step > number
            return (
              <li key={label} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={`grid place-items-center w-6 h-6 rounded-full text-[11px] ${active ? 'bg-terracotta text-white' : done ? 'bg-sage text-white' : 'bg-lightstone text-warmgrey'}`}
                >
                  {done ? '✓' : number}
                </span>
                <span className={active ? 'text-charcoal' : 'text-warmgrey'} aria-current={active ? 'step' : undefined}>
                  {label}
                </span>
                {number < CHECKOUT_STEPS.length && <span className="w-5 h-px bg-lightstone" aria-hidden="true" />}
              </li>
            )
          })}
        </ol>
        {stepError && <p className="mt-3 text-xs font-semibold text-red-600">{stepError}</p>}

        <form onSubmit={submit} className="mt-8 grid lg:grid-cols-[1fr_360px] gap-8">
          <div className="space-y-6">
            {step === 1 && (
            <>
            <div className="rounded-2xl bg-white ring-1 ring-lightstone p-5">
              <h2 className="font-heading font-bold text-charcoal">Contact</h2>
              <div className="mt-4 grid sm:grid-cols-2 gap-4">
                <Field label="Full name"><input className={inputCls} value={name} onChange={e => setName(e.target.value)} required /></Field>
                <Field label="Phone">
                  <input
                    className={inputCls}
                    type="tel"
                    value={phone}
                    onChange={e => setPhone(formatSingaporePhoneInput(e.target.value))}
                    pattern="\\+65[89][0-9]{7}"
                    title="Enter a valid Singapore mobile number: +65 followed by 8 digits starting with 8 or 9"
                    required
                  />
                </Field>
              </div>
            </div>

            <div className="rounded-2xl bg-white ring-1 ring-lightstone p-5">
              <h2 className="font-heading font-bold text-charcoal">Service address</h2>
              {autofilled && (
                <p className="mt-1 text-xs text-warmgrey">
                  Filled in from your {autofilled === 'saved' ? 'saved details' : 'last booking'}.{' '}
                  <button type="button" onClick={clearAddress} className="font-semibold text-terracotta hover:underline">
                    Use a different address
                  </button>
                </p>
              )}
              <div className="mt-4 grid gap-4">
                <Field label="Address"><textarea rows={2} className={inputCls} value={address} onChange={e => setAddress(e.target.value)} required /></Field>
                <div className="grid sm:grid-cols-2 gap-4">
                  <Field label="Area">
                    <select className={inputCls} value={selectedArea} onChange={handleAreaChange} required>
                      <option value="">Select area</option>
                      {cityAreas.map(area => (
                        <option key={area} value={area}>{area}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="City">
                    <input className={inputCls} value={city || 'Singapore'} readOnly tabIndex={-1} />
                  </Field>
                </div>
                <Field label="Country"><input className={inputCls} value="Singapore" readOnly tabIndex={-1} /></Field>
                <Field label="Pincode">
                  <input
                    className={inputCls}
                    value={pincode}
                    onChange={e => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 6)
                      setPincode(digits)
                    }}
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    placeholder="Enter your pincode"
                    required
                  />
                </Field>
              </div>
            </div>

            <div className="rounded-2xl bg-white ring-1 ring-lightstone p-5">
              <h2 className="font-heading font-bold text-charcoal">Instructions for your partner</h2>
              <p className="text-xs text-warmgrey mt-1">Optional — gate codes, pets, which rooms to focus on, anything else they should know.</p>
              <div className="mt-4">
                <textarea
                  rows={3}
                  className={inputCls}
                  value={notes}
                  onChange={e => setNotes(e.target.value.slice(0, NOTES_MAX))}
                  placeholder="e.g. Doorbell is broken, please call on arrival. Friendly dog at home."
                  maxLength={NOTES_MAX}
                />
                <p className="mt-1 text-right text-[11px] text-warmgrey">{notes.length}/{NOTES_MAX}</p>
              </div>
            </div>
            </>
            )}

            {step === 2 && (
            <div className="rounded-2xl bg-white ring-1 ring-lightstone p-5">
              <h2 className="font-heading font-bold text-charcoal">Payment method</h2>
              {isRecurring && (
                <div className="mt-3 rounded-xl border border-terracotta/30 bg-accent-50/70 p-3 text-xs text-charcoal space-y-1">
                  <div className="font-semibold text-charcoal">Billed monthly in advance</div>
                  <p className="text-warmgrey leading-relaxed">
                    Recurring plans are charged <strong className="text-charcoal">monthly on the same date and time</strong> by card at your exact checkout amount. Cash after service is available for one-time bookings up to S${MAX_CASH_TOTAL} only.
                  </p>
                </div>
              )}
              {cashBlockedByCap && (
                <div className="mt-3 rounded-xl border border-terracotta/30 bg-accent-50/70 p-3 text-xs text-charcoal space-y-1">
                  <div className="font-semibold text-charcoal">Card payment required</div>
                  <p className="text-warmgrey leading-relaxed">
                    Cash after service is available for one-time orders up to <strong className="text-charcoal">S${MAX_CASH_TOTAL}</strong>. Please complete this order by card.
                  </p>
                </div>
              )}
              <div className="mt-4 grid sm:grid-cols-3 gap-3">
                {visiblePayMethods.map(p => {
                  const active = pay === p.id
                  const Icon = p.icon
                  return (
                    <button key={p.id} type="button" onClick={() => setPay(p.id)} className={`rounded-xl border p-3 text-left transition ${active ? 'border-terracotta bg-accent-50 ring-2 ring-terracotta/20' : 'border-lightstone bg-white hover:border-terracotta'}`}>
                      <Icon className={`w-4 h-4 ${active ? 'text-terracotta' : 'text-warmgrey'}`} />
                      <div className="mt-2 text-sm font-semibold text-charcoal">{p.label}</div>
                    </button>
                  )
                })}
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-[11px] text-warmgrey"><ShieldCheck className="w-3.5 h-3.5 text-terracotta" /> {pay === 'cod' ? 'Pay your Field Agent in cash after the service.' : 'Secure online payment processed by Airwallex.'}</p>
            </div>
            )}

            {step === 3 && (
            <div className="space-y-6">
              <div className="rounded-2xl bg-white ring-1 ring-lightstone p-5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-heading font-bold text-charcoal">Review &amp; pay</h2>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="text-xs font-semibold text-terracotta hover:underline"
                  >
                    Edit details
                  </button>
                </div>
                <dl className="mt-4 grid sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <dt className="text-xs font-semibold text-warmgrey">Name</dt>
                    <dd className="text-charcoal">{name || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-warmgrey">Phone</dt>
                    <dd className="text-charcoal">{phone || '—'}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-semibold text-warmgrey">Service address</dt>
                    <dd className="text-charcoal">
                      {[address, selectedArea, pincode].filter(Boolean).join(', ') || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-warmgrey">Payment</dt>
                    <dd className="text-charcoal">{pay === 'cod' ? 'Cash after service' : 'Card'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-warmgrey">Schedule</dt>
                    <dd className="text-charcoal">{scheduleLabel}</dd>
                  </div>
                </dl>
                {notes.trim() && (
                  <p className="mt-4 text-xs text-warmgrey">
                    Notes: <span className="text-charcoal">{notes.trim()}</span>
                  </p>
                )}
              </div>

              <label className="flex items-start gap-3 rounded-2xl bg-white ring-1 ring-lightstone p-5 text-sm text-charcoal">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={e => setAgreed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-terracotta"
                />
                <span>
                  I agree to the{' '}
                  <Link to="/tnc" className="font-semibold text-terracotta hover:underline">Terms &amp; Conditions</Link>{' '}
                  and the{' '}
                  <Link to="/cancellation-policy" className="font-semibold text-terracotta hover:underline">cancellation policy</Link>.
                </span>
              </label>
            </div>
            )}
          </div>

          <aside className="lg:sticky lg:top-28 self-start">
            <div className="rounded-2xl bg-white ring-1 ring-lightstone p-5 shadow-soft">
              <h3 className="font-bold text-charcoal">Summary</h3>
              <ul className="mt-4 space-y-2 text-sm">
                {(pricedQuote?.items || items).map(it => (
                  <li key={it.slug} className="flex justify-between gap-2 text-charcoal">
                    <span className="truncate">{it.name} × {it.qty}</span>
                    <span>S${(it.priceFrom * it.qty).toFixed(2)}</span>
                  </li>
                ))}
                {(pricedQuote?.addOns || []).map(a => (
                  <li key={`addon-${a.id}`} className="flex justify-between gap-2 text-warmgrey">
                    <span className="truncate">+ {a.name}</span>
                    <span>S${Number(a.price).toFixed(2)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 pt-4 border-t text-xs text-warmgrey">{scheduleLabel}</div>
              {bundleInfo?.bundleName && (
                <div className="mt-2 text-xs font-semibold text-terracotta">{bundleInfo.bundleName}</div>
              )}
              {pricedQuote?.discount > 0 && (
                <div className="mt-2 flex items-center justify-between text-xs font-semibold text-sage">
                  <span>
                    {pricedQuote.bundleDiscount > 0
                      ? 'Bundle discount'
                      : pricedQuote.campaignDiscount > 0
                        ? `Campaign ${pricedQuote.campaignCode || ''}`.trim()
                        : `Discount${autoOffer ? ' (Best deal auto-applied)' : ''}`}
                  </span>
                  <span>-S${Number(pricedQuote.discount).toFixed(2)}</span>
                </div>
              )}
              {pricedQuote?.bookingFee > 0 && (
                <div className="mt-2 flex items-center justify-between text-xs text-charcoal">
                  <span>Booking fee (non-refundable)</span>
                  <span>S${Number(pricedQuote.bookingFee).toFixed(2)}</span>
                </div>
              )}
              <div className="mt-3 flex justify-between font-bold text-charcoal">
                <span>Total</span><span>{quoteLoading ? 'Updating…' : `S$${displayTotal.toFixed(2)}`}</span>
              </div>
              {payError && <p className="mt-3 text-xs text-red-600">{payError}</p>}
              {step < 3 ? (
                <>
                  <button
                    type="button"
                    onClick={goNext}
                    disabled={step === 2 && !!token && quoteLoading}
                    className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-60 text-white font-semibold py-3 transition"
                  >
                    {step === 1 ? 'Continue to payment' : token ? 'Review order' : 'Sign in & review'}
                  </button>
                  {step > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setStepError('')
                        setPayError(null)
                        setStep(step - 1)
                      }}
                      className="mt-2 w-full rounded-full border border-lightstone text-charcoal text-sm font-semibold py-2.5 hover:border-terracotta transition"
                    >
                      {step === 3 ? 'Back to payment' : 'Back to details'}
                    </button>
                  )}
                </>
              ) : token && !quoteLoading && !quoteMatchesCurrent ? (
                <button
                  type="button"
                  onClick={() => setQuoteRetry((n) => n + 1)}
                  className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold py-3 transition"
                >
                  Retry price check
                </button>
              ) : (
                <button
                  disabled={submitting || !agreed || (!!token && quoteLoading)}
                  className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal disabled:opacity-60 text-white font-semibold py-3 transition"
                >
                  {submitting
                    ? 'Processing…'
                    : token && quoteLoading
                      ? 'Updating price…'
                    : !agreed
                      ? 'Accept terms to continue'
                    : pay === 'cod'
                      ? `Place booking · S$${displayTotal.toFixed(2)}`
                      : `Pay & confirm · S$${displayTotal.toFixed(2)}`}
                </button>
              )}
            </div>
          </aside>
        </form>
      </div>
    </section>
  )
}