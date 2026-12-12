import { Check, Minus, Plus } from 'lucide-react'
import { formatSgd } from '../../lib/bundles'
import { iconForService } from '../../lib/serviceIcon'
import OptimizedImage from '../OptimizedImage'

// One card per recommended slot. Required slots are pre-ticked and cannot be
// unticked (the bundle discount depends on them); optional slots start
// unticked so the customer only pays for what they want.
function SlotImage({ name, img }) {
  if (img) {
    return (
      <OptimizedImage
        src={img}
        alt={name || 'Service'}
        className="w-16 h-16 rounded-xl object-cover bg-warmlinen shrink-0"
        loading="lazy"
      />
    )
  }
  const Icon = iconForService(name || '')
  return (
    <span className="w-16 h-16 rounded-xl bg-warmlinen grid place-items-center shrink-0 text-charcoal">
      <Icon className="w-6 h-6" strokeWidth={1.5} />
    </span>
  )
}

export default function BundleServicePicker({ items, selection, onToggle, onQty, onVariant }) {
  if (!items?.length) return null
  return (
    <ul className="space-y-3">
      {items.map((item) => {
        const chosen = selection[item.id] || {}
        const options = item.options || []
        const unitPrice = options.length
          ? (options.find((o) => o.catalogId === chosen.catalogId)?.unitPrice ?? item.unitPrice)
          : item.unitPrice
        const qty = chosen.qty || item.defaultQty || 1
        const lineTotal = unitPrice !== null && unitPrice !== undefined ? unitPrice * qty : null
        return (
          <li
            key={item.id}
            className={`rounded-2xl border p-4 transition ${
              chosen.checked
                ? 'border-terracotta bg-accent-50/60 ring-1 ring-terracotta/20'
                : 'border-lightstone bg-white'
            }`}
          >
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => onToggle(item.id)}
                disabled={item.isRequired}
                aria-pressed={Boolean(chosen.checked)}
                aria-label={`${chosen.checked ? 'Remove' : 'Add'} ${item.label}`}
                className={`mt-1 w-6 h-6 rounded-md border grid place-items-center shrink-0 transition ${
                  chosen.checked
                    ? 'bg-terracotta border-terracotta text-white'
                    : 'bg-white border-lightstone text-transparent hover:border-terracotta'
                } ${item.isRequired ? 'opacity-70 cursor-default' : ''}`}
              >
                <Check className="w-4 h-4" strokeWidth={3} />
              </button>

              <SlotImage name={item.label} img={item.img} />

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold text-charcoal text-sm md:text-base">{item.label}</h3>
                  {item.isRequired ? (
                    <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full bg-terracotta/10 text-terracotta px-2 py-0.5">
                      Included
                    </span>
                  ) : (
                    <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full bg-warmlinen text-warmgrey px-2 py-0.5">
                      Optional
                    </span>
                  )}
                </div>
                {item.note && <p className="mt-1 text-xs text-warmgrey">{item.note}</p>}

                {options.length > 1 && (
                  <label className="mt-2 block text-xs text-warmgrey">
                    <span className="sr-only">Choose a variant</span>
                    <select
                      value={chosen.catalogId || ''}
                      onChange={(e) => onVariant(item.id, Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-lightstone bg-white px-2 py-1.5 text-sm text-charcoal"
                    >
                      {options.map((option) => (
                        <option key={option.catalogId} value={option.catalogId}>
                          {option.name}
                          {option.unitPrice !== null && option.unitPrice !== undefined
                            ? ` — ${formatSgd(option.unitPrice)}`
                            : ' — by quote'}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-charcoal">
                    {unitPrice !== null && unitPrice !== undefined ? (
                      <>
                        {formatSgd(unitPrice)}
                        <span className="text-xs font-normal text-warmgrey"> / visit</span>
                      </>
                    ) : (
                      <span className="text-xs font-semibold text-warmgrey">By quote</span>
                    )}
                  </span>

                  <div className="flex items-center gap-2">
                    {lineTotal !== null && chosen.checked && (
                      <span className="text-xs text-warmgrey">Line {formatSgd(lineTotal)}</span>
                    )}
                    {item.maxQty > 1 && (
                      <span className="inline-flex items-center rounded-full border border-lightstone bg-white">
                        <button
                          type="button"
                          onClick={() => onQty(item.id, Math.max(1, qty - 1))}
                          disabled={qty <= 1}
                          aria-label={`Fewer ${item.label}`}
                          className="w-7 h-7 grid place-items-center text-charcoal disabled:opacity-40"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-6 text-center text-xs font-semibold text-charcoal">{qty}</span>
                        <button
                          type="button"
                          onClick={() => onQty(item.id, Math.min(item.maxQty, qty + 1))}
                          disabled={qty >= item.maxQty}
                          aria-label={`More ${item.label}`}
                          className="w-7 h-7 grid place-items-center text-charcoal disabled:opacity-40"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
