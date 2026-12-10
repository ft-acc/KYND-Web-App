// Helpers for the new modular catalog on the customer storefront.
import { API_BASE, serviceImageUrl } from './api'
import { slugify, fallbackSubcategoryImage } from './catalogCategories'

export function mapCatalogService(service) {
  const price = service.customer_price !== null && service.customer_price !== undefined
    ? Number(service.customer_price)
    : null

  return {
    id: service.id,
    slug: slugify(service.name),
    name: service.name,
    short: service.category || 'Professional service',
    category: service.category || '',
    categoryId: service.category_id != null ? String(service.category_id) : null,
    subcategory: service.subcategory || '',
    subcategoryId: service.subcategory_id != null ? String(service.subcategory_id) : null,
    isAddon: Boolean(service.subcategory_is_addon),
    // Admin-set home-size suggestions for the house-cleaning picker (see
    // superadmin's Subcategory > Home sizes); null/empty means ServiceDetail
    // falls back to its own built-in Studio/1BR/2BR/3BR/4BR+ defaults.
    homeSizes: Array.isArray(service.subcategory_home_sizes) && service.subcategory_home_sizes.length
      ? service.subcategory_home_sizes
      : null,
    // Admin-set office-cleaning pricing (premises-size monthly rates,
    // one-time hourly rate/hour options, dedicated-cleaner quote rows — see
    // superadmin's Subcategory > Office pricing); null means ServiceDetail
    // falls back to its built-in tables.
    officePricing: service.subcategory_office_pricing &&
      typeof service.subcategory_office_pricing === 'object'
      ? service.subcategory_office_pricing
      : null,
    // Explicit picker set by the subcategory's "Booking style" in Superadmin;
    // null means ServiceDetail falls back to inferring it from names.
    bookingBehavior: service.subcategory_booking_behavior || null,
    // Under bookingBehavior 'house_cleaning', flagged services are the
    // "Hours per visit" options; ServiceDetail falls back to the
    // "One-Time Cleaning" name rule when nothing in the subcategory is flagged.
    isPickerOption: Boolean(service.is_picker_option),
    img: serviceImageUrl(service.image),
    // Admin-uploaded ServiceDetail banner, set once per subcategory so every
    // service under it shares the same artwork; wins over the committed
    // people artwork (see ServiceHero in src/pages/ServiceDetail.jsx).
    heroImg: serviceImageUrl(service.subcategory_hero_image),
    // CSS object-position for heroImg (admin-set focal point), so the crop
    // keeps the subject in frame across the hero's mobile/desktop aspect
    // ratios; null/unset means "center center".
    heroImgFocus: service.subcategory_hero_image_focus || null,
    // Subcategory (else category) tile art, for screens that need a picture
    // even when the service itself has none.
    groupImg: serviceImageUrl(
      service.subcategory_image
      || fallbackSubcategoryImage(service.subcategory)
      || service.category_image
    ),
    price,
    pricingFrom: price === null ? 'Custom quote' : `S$${price.toFixed(2)}`,
    duration: service.duration || 'Variable',
    workers: service.worker_count != null ? Number(service.worker_count) : null,
    rateType: service.rate_type || null,
    description: service.description || '',
    status: service.status,
    rating: 0,
    reviewCount: 0,
    bullets: ['Professional service', 'Quality guaranteed', 'Trusted providers'],
    // Keep the customer-safe catalog data for detail/quote screens.
    catalogId: service.id,
    _catalog: service
  }
}

export async function fetchCatalogServices(slugs = null) {
  try {
    let url = `${API_BASE}/catalog/services`
    if (slugs && slugs.length > 0) {
      url += `?slugs=${slugs.join(',')}`
    }
    const response = await fetch(url)
    const result = await response.json()
    if (result.data) {
      return result.data.map(mapCatalogService)
    }
    return []
  } catch (error) {
    console.error('Failed to fetch catalog services:', error)
    return []
  }
}

export async function fetchCatalogServiceQuote(serviceId, params = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value))
    }
  }
  try {
    const response = await fetch(`${API_BASE}/catalog/services/${serviceId}/quote?${query.toString()}`)
    if (!response.ok) throw new Error('Failed to fetch quote')
    return await response.json()
  } catch (error) {
    console.error('Failed to fetch catalog quote:', error)
    return null
  }
}
