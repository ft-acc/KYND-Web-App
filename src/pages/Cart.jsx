import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Trash2, Minus, Plus, ShoppingBag, Zap, Calendar, Repeat } from 'lucide-react'
import { useCart } from '../context/CartContext'
import { useServices } from '../context/ServicesContext'
import { iconForService } from '../lib/serviceIcon'
import DateTimePicker from '../components/DateTimePicker'
import OptimizedImage from '../components/OptimizedImage'

const CUSTOM_UNIT_DAYS = { day: 1, week: 7, month: 30 }

const ScheduleOption = ({ value, current, onChange, icon: Icon, title, sub }) => {
  const active = current === value
  return (
    <button
      type="button"
      onClick={() => onChange(value)}
      className={`text-left rounded-2xl border p-4 transition w-full ${active ? 'border-terracotta bg-accent-50 ring-2 ring-terracotta/20' : 'border-lightstone bg-white hover:border-terracotta'}`}
    >
      <div className="flex items-center gap-2">
        <span className={`w-9 h-9 grid place-items-center rounded-full ${active ? 'bg-terracotta text-white' : 'bg-warmlinen text-charcoal'}`}>
          <Icon className="w-4 h-4" />
        </span>
        <div className="font-semibold text-charcoal text-sm">{title}</div>
      </div>
      <div className="mt-2 text-xs text-warmgrey">{sub}</div>
    </button>
  )
}

function CartItemImage({ name, img }) {
  const [imgFailed, setImgFailed] = useState(false)
  const showImage = img && !imgFailed
  const Icon = iconForService(name)
  if (showImage) {
    return (
      <OptimizedImage
        src={img}
        alt={name}
        onError={() => setImgFailed(true)}
        className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-warmlinen shrink-0 object-cover"
        loading="lazy"
      />
    )
  }
  return <Icon className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-warmlinen shrink-0 p-3 text-charcoal" strokeWidth={1.5} />
}

export default function Cart() {
  const { items, subtotal, setQty, removeItem } = useCart()
  const { fetchServices } = useServices()
  const [schedule, setSchedule] = useState(null)
  const [scheduleError, setScheduleError] = useState('')
  const [scheduledAt, setScheduledAt] = useState('')
  const [recurrence, setRecurrence] = useState({ type: 'preset', value: 'weekly' })
  const [customTimes, setCustomTimes] = useState(3)
  const [customUnit, setCustomUnit] = useState('week')
  const [bundleDraft, setBundleDraft] = useState(null)
  const navigate = useNavigate()

  // The bundle hand-off leaves its identity in sessionStorage; the cart itself
  // only holds list prices, so the discount is applied at checkout.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('kynd.bundleDraft')
      setBundleDraft(raw ? JSON.parse(raw) : null)
    } catch {
      setBundleDraft(null)
    }
  }, [])

  // Earliest bookable slot, one hour out — same 'YYYY-MM-DDTHH:mm' shape the
  // picker and the old datetime-local input share.
  const minDt = new Date(Date.now() + 60 * 60 * 1000 - new Date().getTimezoneOffset() * 60000)
    .toISOString().slice(0, 16)

  const cadence = recurrence.type === 'custom'
    ? `${recurrence.times} time${recurrence.times > 1 ? 's' : ''}/${recurrence.unit}`
    : recurrence.value

  // Fetch only the services that are in the cart
  useEffect(() => {
    if (items.length > 0) {
      const cartSlugs = items.map(item => item.slug)
      fetchServices(cartSlugs)
    }
  }, [items, fetchServices])

  const proceed = () => {
    if (items.length === 0) return
    if (!schedule) {
      setScheduleError('Please choose when you would like us to come.')
      return
    }
    if (schedule === 'scheduled' && !scheduledAt) {
      setScheduleError('Please pick a date and time for your scheduled booking.')
      return
    }
    setScheduleError('')
    navigate('/checkout', { state: { schedule, scheduledAt, cadence, recurrence } })
  }

  if (items.length === 0) {
    return (
      <section className="pt-32 md:pt-36 pb-24">
        <div className="max-w-2xl mx-auto px-6 text-center">
          <div className="mx-auto w-16 h-16 grid place-items-center rounded-full bg-accent-50 text-terracotta">
            <ShoppingBag className="w-7 h-7" />
          </div>
          <h1 className="font-heading mt-5 text-3xl md:text-4xl font-extrabold text-charcoal">Your cart is empty</h1>
          <p className="mt-3 text-warmgrey">Pick from 18 trusted services and stack them into one booking.</p>
          <Link to="/services" className="mt-6 inline-flex items-center justify-center rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold px-6 py-3">
            Browse services
          </Link>
        </div>
      </section>
    )
  }

  return (
    <section className="pt-32 md:pt-36 pb-16">
      <div className="max-w-5xl mx-auto px-6">
        <nav className="text-xs text-warmgrey mb-4">
          <Link to="/" className="hover:text-terracotta">Home</Link>
          <span className="mx-1.5">›</span>
          <span className="text-charcoal">Cart</span>
        </nav>
        <h1 className="font-heading text-3xl md:text-4xl font-extrabold text-charcoal">Your booking</h1>
        <p className="mt-2 text-warmgrey text-sm">Stack tasks into one visit. One verified Pro will handle it all.</p>

        <div className="mt-8 grid lg:grid-cols-[1fr_360px] gap-8">
          {/* Items + schedule */}
          <div>
            <div className="rounded-2xl bg-white ring-1 ring-lightstone divide-y">
              {items.map(it => (
                <div key={it.slug} className="p-4">
                  {/* Top: image + name + remove */}
                  <div className="flex gap-3 items-start">
                    <CartItemImage name={it.name} img={it.img} />
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-charcoal text-sm leading-snug break-words">{it.name}</div>
                      <div className="text-xs text-warmgrey mt-0.5">{it.duration} · S${it.priceFrom.toFixed(2)} each</div>
                    </div>
                    <button
                      onClick={() => removeItem(it.slug)}
                      aria-label="Remove item"
                      className="text-warmgrey/70 hover:text-red-500 p-1 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  {/* Bottom: qty + price */}
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 rounded-full bg-warmlinen px-1 py-1">
                      <button onClick={() => setQty(it.slug, it.qty - 1)} aria-label="Decrease" className="w-7 h-7 grid place-items-center rounded-full hover:bg-white"><Minus className="w-3.5 h-3.5" /></button>
                      <span className="text-sm font-semibold w-6 text-center">{it.qty}</span>
                      <button onClick={() => setQty(it.slug, it.qty + 1)} aria-label="Increase" className="w-7 h-7 grid place-items-center rounded-full hover:bg-white"><Plus className="w-3.5 h-3.5" /></button>
                    </div>
                    <div className="font-bold text-charcoal text-sm">S${(it.priceFrom * it.qty).toFixed(2)}</div>
                  </div>
                </div>
              ))}
            </div>

            <h2 className="font-heading mt-8 text-lg font-bold text-charcoal">When should we come?</h2>
            <div className="mt-4 grid sm:grid-cols-3 gap-3">
              <ScheduleOption value="instant" current={schedule} onChange={(v) => { setSchedule(v); setScheduleError('') }} icon={Zap} title="ASAP" sub="Field agent arrives ASAP" />
              <ScheduleOption value="scheduled" current={schedule} onChange={(v) => { setSchedule(v); setScheduleError('') }} icon={Calendar} title="Scheduled" sub="Pick a date & time" />
              <ScheduleOption value="recurring" current={schedule} onChange={(v) => { setSchedule(v); setScheduleError('') }} icon={Repeat} title="Recurring" sub="Daily / weekly cadence" />
            </div>
            {scheduleError && (
              <p className="mt-2 text-xs font-medium text-red-600">{scheduleError}</p>
            )}

            {schedule === 'scheduled' && (
              <div className="mt-4 rounded-2xl bg-white ring-1 ring-lightstone p-4">
                <p className="text-xs font-semibold text-charcoal mb-2">Date & time</p>
                <DateTimePicker value={scheduledAt} min={minDt} onChange={setScheduledAt} />
              </div>
            )}
            {schedule === 'recurring' && (
              <div className="mt-4 rounded-2xl bg-white ring-1 ring-lightstone p-4">
                <label className="block text-xs font-semibold text-charcoal mb-1.5">Cadence</label>
                <div className="flex flex-wrap gap-2">
                  {['daily', 'weekly', 'biweekly', 'monthly'].map(c => {
                    const active = recurrence.type === 'preset' && recurrence.value === c
                    return (
                      <button
                        key={c}
                        onClick={() => setRecurrence({ type: 'preset', value: c })}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium capitalize ${active ? 'bg-terracotta text-white' : 'bg-warmlinen text-charcoal hover:bg-lightstone'}`}
                      >
                        {c}
                      </button>
                    )
                  })}
                  <button
                    onClick={() => setRecurrence({ type: 'custom', times: customTimes, unit: customUnit })}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium ${recurrence.type === 'custom' ? 'bg-terracotta text-white' : 'bg-warmlinen text-charcoal hover:bg-lightstone'}`}
                  >
                    Custom
                  </button>
                </div>

                {recurrence.type === 'custom' && (
                  <div className="mt-4 flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={CUSTOM_UNIT_DAYS[customUnit] || 31}
                      value={customTimes}
                      onChange={(e) => {
                        const n = Math.max(1, Math.min(CUSTOM_UNIT_DAYS[customUnit] || 31, Number(e.target.value) || 1))
                        setCustomTimes(n)
                        setRecurrence({ type: 'custom', times: n, unit: customUnit })
                      }}
                      className="w-16 rounded-lg border border-lightstone px-2 py-1.5 text-sm text-center"
                    />
                    <span className="text-xs text-warmgrey">time(s) per</span>
                    <select
                      value={customUnit}
                      onChange={(e) => {
                        const u = e.target.value
                        const times = Math.min(customTimes, CUSTOM_UNIT_DAYS[u] || 31)
                        setCustomUnit(u)
                        setCustomTimes(times)
                        setRecurrence({ type: 'custom', times, unit: u })
                      }}
                      className="rounded-lg border border-lightstone px-2 py-1.5 text-sm bg-white"
                    >
                      <option value="day">day</option>
                      <option value="week">week</option>
                      <option value="month">month</option>
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Summary */}
          <aside className="lg:sticky lg:top-28 self-start">
            <div className="rounded-2xl bg-white ring-1 ring-lightstone p-5 shadow-soft">
              <h3 className="font-bold text-charcoal">Summary</h3>
              <div className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between text-warmgrey"><span>Subtotal</span><span>S${subtotal.toFixed(2)}</span></div>
                <div className="flex justify-between text-warmgrey"><span>Visit fee</span><span>S$0</span></div>
                <div className="flex justify-between text-warmgrey"><span>Taxes</span><span>Included</span></div>
              </div>
              <div className="mt-4 pt-4 border-t flex justify-between font-bold text-charcoal">
                <span>Total</span><span>S${subtotal.toFixed(2)}</span>
              </div>
              {bundleDraft?.bundleName && (
                <p className="mt-3 rounded-xl bg-sage/10 px-3 py-2 text-xs text-charcoal">
                  {bundleDraft.bundleName}: your bundle discount
                  {bundleDraft.addOns?.length ? ' and add-ons' : ''} are applied at checkout.
                </p>
              )}
              <button
                onClick={proceed}
                className="mt-5 w-full rounded-full bg-terracotta hover:bg-charcoal text-white font-semibold py-3 transition"
              >
                Continue to checkout
              </button>
              <p className="mt-3 text-[11px] text-warmgrey/70 text-center">Transparent flat pricing. No hidden charges.</p>
            </div>
          </aside>
        </div>
      </div>
    </section>
  )
}
