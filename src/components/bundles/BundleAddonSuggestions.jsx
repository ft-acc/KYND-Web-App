import { Plus, Check } from 'lucide-react'
import { formatSgd } from '../../lib/bundles'

// "People also add" strip. One tap toggles the suggestion into the running
// total; the price shown is the server's, already discounted when the
// suggestion carries a `discount_pct`.
export default function BundleAddonSuggestions({ suggestions, selected, onToggle }) {
  if (!suggestions?.length) return null
  return (
    <div className="rounded-2xl border border-lightstone bg-warmlinen/60 p-4">
      <h3 className="font-heading text-sm font-bold text-charcoal">People also add</h3>
      <ul className="mt-3 space-y-2">
        {suggestions.map((suggestion) => {
          const active = selected.includes(suggestion.id)
          return (
            <li key={suggestion.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-charcoal truncate">{suggestion.label}</div>
                {suggestion.note && <div className="text-xs text-warmgrey truncate">{suggestion.note}</div>}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-sm font-semibold text-charcoal">
                  {suggestion.price !== null && suggestion.price !== undefined
                    ? `+${formatSgd(suggestion.price)}`
                    : 'By quote'}
                </span>
                <button
                  type="button"
                  onClick={() => onToggle(suggestion.id)}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-charcoal text-white hover:bg-charcoal/90'
                      : 'bg-white text-charcoal border border-lightstone hover:border-terracotta'
                  }`}
                >
                  {active ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {active ? 'Added' : 'Add'}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
