import optimizedStems from '../lib/optimizedImages.json'

const MANIFEST = new Set(optimizedStems)
const MANIFEST_LOWER = new Map(optimizedStems.map((s) => [s.toLowerCase(), s]))

function encodePathSegments(relPath) {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
}

/**
 * Resolves a storefront or catalog image URL into { avif, webp, jpg } URLs
 * when pre-generated variants exist in src/lib/optimizedImages.json.
 * Returns null for external URLs or dynamically uploaded images without variants.
 */
export function resolveOptimizedVariants(src) {
  if (typeof src !== 'string' || !src) return null
  const [pathOnly, query] = src.split('?')
  const marker = '/images/'
  const idx = pathOnly.indexOf(marker)
  if (idx === -1) return null

  const prefix = pathOnly.slice(0, idx) // '' | '/mykynd' | 'http://localhost:3001'
  const rawAfter = pathOnly.slice(idx + marker.length)
  let decodedAfter
  try {
    decodedAfter = decodeURIComponent(rawAfter)
  } catch {
    decodedAfter = rawAfter
  }

  const extMatch = decodedAfter.match(/\.(png|jpe?g|webp|avif)$/i)
  if (!extMatch) return null
  const stemAfter = decodedAfter.slice(0, -extMatch[0].length)
  const lookupKey = `/images/${stemAfter}`
  // Use canonical manifest casing when available (for case-sensitive Linux disk files);
  // otherwise use the exact stem so DB-stored category/subcategory/service images
  // are automatically served as AVIF -> WebP -> JPG by GET /images/:name.
  const matchedStem = MANIFEST.has(lookupKey)
    ? lookupKey
    : MANIFEST_LOWER.get(lookupKey.toLowerCase()) || lookupKey

  const canonicalAfter = matchedStem.slice(marker.length)
  const encodedBase = `${prefix}${marker}${encodePathSegments(canonicalAfter)}`
  const qs = query ? `?${query}` : ''
  return {
    avif: `${encodedBase}.avif${qs}`,
    webp: `${encodedBase}.webp${qs}`,
    jpg: `${encodedBase}.jpg${qs}`,
  }
}

/**
 * Renders a progressive <picture> element (AVIF -> WebP -> JPG) whenever
 * optimized variants exist in the manifest, falling back transparently to a
 * plain <img> for unoptimized or external URLs. Uses `display: contents` on
 * <picture> so parent flex/grid layouts and <img> classes behave identically.
 */
export default function OptimizedImage({ src, alt = '', pictureClassName = 'contents', ...imgProps }) {
  const variants = resolveOptimizedVariants(src)
  if (!variants) {
    return <img src={src} alt={alt} {...imgProps} />
  }
  return (
    <picture className={pictureClassName}>
      <source srcSet={variants.avif} type="image/avif" />
      <source srcSet={variants.webp} type="image/webp" />
      <img src={variants.jpg} alt={alt} {...imgProps} />
    </picture>
  )
}
