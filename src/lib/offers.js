import { API_BASE, apiFetch } from './api'

export const OFFERS = [
  { id: 'first', badge: 'S$10 off', title: 'First booking', subtitle: 'On any service (stacks with recurring)', action: 'Apply at checkout' },
  { id: 'referral_credit', badge: 'S$10 off', title: 'Referral reward', subtitle: 'Earned when your friend completes their first booking', action: 'Apply at checkout' },
  { id: 'refer', badge: 'S$15', title: 'Refer a friend', subtitle: 'Friend gets S$15 off first booking; you earn S$10 after completion', action: 'Copy code' },
  { id: 'bundle', badge: '15% off', title: 'Bundle 3+ services', subtitle: 'Book 3 or more services together', action: 'Build a bundle' },
]

const STORAGE_KEY = 'kynd.selectedOffer'

export function getStoredOffer() {
  try {
    const offer = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (offer?.id === 'refer') return null
    return offer
  } catch {
    return null
  }
}

export function storeOffer(offer) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(offer))
  } catch {}
}

export function clearStoredOffer() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {}
}

export function computeDiscount(offer, subtotal, selectedServiceCount = 1, bundleDiscountPct = 15) {
  if (!offer || !offer.id) return 0
  if (offer.id === 'first') return Math.min(subtotal, 10)
  if (offer.id === 'referral_credit') return Math.min(subtotal, 10)
  if (offer.id === 'refer') return 0 // referral discount is applied via a promo code, not as a self-selected offer
  if (offer.id === 'bundle') {
    if (selectedServiceCount < 3) return 0
    return Math.round(subtotal * (Number(bundleDiscountPct || 15) / 100))
  }
  return 0
}

export function offerIsApplicable(offer, selectedServiceCount = 1, hasBooked = false, referralCreditCount = 0) {
  if (!offer) return false
  if (offer.id === 'first') return !hasBooked
  if (offer.id === 'referral_credit') return Number(referralCreditCount) > 0
  if (offer.id === 'bundle') return selectedServiceCount >= 3
  return true
}

/**
 * Picks the highest-value eligible offer so checkout can auto-apply the best
 * deal for the customer automatically.
 */
export function pickBestOffer({
  subtotal,
  selectedServiceCount = 1,
  hasBooked = false,
  referralCreditCount = 0,
  bundleDiscountPct = 15,
} = {}) {
  let best = null
  let bestSavings = 0
  for (const offer of OFFERS) {
    if (offer.id === 'refer') continue
    if (!offerIsApplicable(offer, selectedServiceCount, hasBooked, referralCreditCount)) continue
    const savings = computeDiscount(offer, subtotal, selectedServiceCount, bundleDiscountPct)
    if (savings > bestSavings) {
      best = offer
      bestSavings = savings
    }
  }
  return best
}

export function getReferralCode(user) {
  if (!user) return null
  if (user.referralCode && !/^KYND-\d+$/i.test(user.referralCode)) return user.referralCode
  return null
}

export async function fetchReferralCode(token) {
  const res = await apiFetch(`${API_BASE}/auth/referral-code`, {
    credentials: 'include',
  })
  if (!res.ok) throw new Error('Unable to fetch referral code.')
  const data = await res.json()
  if (!data.referralCode) throw new Error('No referral code available.')
  return data.referralCode
}

async function writeToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const el = document.createElement('textarea')
  el.value = text
  el.style.position = 'fixed'
  el.style.opacity = '0'
  document.body.appendChild(el)
  el.select()
  try {
    document.execCommand('copy')
  } finally {
    document.body.removeChild(el)
  }
}

export async function copyReferralCode(user, token) {
  let code = getReferralCode(user)
  if (!code && token) {
    try {
      code = await fetchReferralCode(token)
    } catch (e) {
      console.error('Failed to fetch referral code:', e)
    }
  }
  if (!code) throw new Error('Sign in to get your referral code.')
  await writeToClipboard(code)
  return code
}

export async function validateReferralCode(code, token) {
  const headers = { 'Content-Type': 'application/json' }
  const res = await apiFetch(`${API_BASE}/auth/validate-referral`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ code: code.trim() })
  })
  if (!res.ok) throw new Error('Invalid referral code.')
  const data = await res.json()
  if (!data.valid) throw new Error('Invalid referral code.')
  return data
}
