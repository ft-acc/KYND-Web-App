// Client helpers for the occasion bundles (`/help` hub + `/bundles/:slug`).
//
// Prices always come from the API: `GET /api/bundles/:slug` carries per-slot
// unit prices and `POST /api/bundles/:slug/price` re-prices the live selection
// through `priceOrder()`, so the page never invents a number checkout would not
// honour.
import { API_BASE, apiFetch } from './api'

export async function fetchBundles() {
  const res = await apiFetch(`${API_BASE}/bundles`)
  if (!res.ok) throw new Error('Unable to load occasions right now.')
  const data = await res.json()
  return Array.isArray(data) ? data : []
}

export async function fetchBundle(slug) {
  const res = await apiFetch(`${API_BASE}/bundles/${encodeURIComponent(slug)}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error('Unable to load this bundle right now.')
  return res.json()
}

export async function priceBundle(slug, { items, addOns, campaignCode, scheduledAt } = {}) {
  const res = await apiFetch(`${API_BASE}/bundles/${encodeURIComponent(slug)}/price`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, addOns, campaignCode, scheduledAt }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error || 'Unable to price this bundle right now.')
  return data
}

export const OCCASION_LABELS = {
  moving: 'Moving home',
  new_baby: 'New baby',
  festive: 'Festive',
  reset: 'Busy week',
  elder: 'Elder care',
  other: 'Everyday',
}

export function occasionLabel(occasion) {
  return OCCASION_LABELS[occasion] || OCCASION_LABELS.other
}

export function formatSgd(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  const rounded = Math.round(n * 100) / 100
  return `S$${rounded.toLocaleString('en-SG', {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`
}

// Campaign windows are SGT wall-clock strings ("2026-12-24 23:59:59"); only the
// date part is shown, so no timezone conversion is needed.
export function campaignWindowLabel(campaign) {
  if (!campaign || campaign.status !== 'live' || !campaign.endsAt) return null
  const end = String(campaign.endsAt).slice(0, 10)
  const date = new Date(`${end}T00:00:00+08:00`)
  if (Number.isNaN(date.getTime())) return null
  return `Book by ${date.toLocaleDateString('en-SG', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Singapore',
  })}`
}
