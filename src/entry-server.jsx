import React from 'react'
import { renderToPipeableStream } from 'react-dom/server'
import { Writable } from 'node:stream'
import { StaticRouter } from 'react-router-dom'
import AppRoot from './AppRoot.jsx'
import { mapCategory, mapSubcategory } from './lib/catalogCategories.js'
import { mapCatalogService } from './lib/catalogServices.js'

export async function prefetchInitialData(apiBase) {
  const base = String(apiBase || '').replace(/\/+$/, '')
  if (!base) return null
  const getJson = async (path) => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 2500)
    try {
      const res = await fetch(`${base}${path}`, { signal: controller.signal })
      if (!res.ok) return []
      const json = await res.json()
      return Array.isArray(json?.data) ? json.data : []
    } catch {
      return []
    } finally {
      clearTimeout(timeout)
    }
  }

  const [rawCats, rawSubs, rawSvcs, rawCities] = await Promise.all([
    getJson('/catalog/categories'),
    getJson('/catalog/subcategories'),
    getJson('/catalog/services'),
    getJson('/cities'),
  ])

  const categories = rawCats.map(mapCategory)
  const subcategories = rawSubs.map(mapSubcategory)
  const services = rawSvcs.map(mapCatalogService)
  const cities = rawCities.map((c) => {
    const name = String(c.cityName || c.name || '').trim()
    return {
      ...c,
      id: c.id,
      name,
      cityName: name,
      slug: name.toLowerCase().replace(/\s+/g, '-'),
      tagline: c.tagline || `Trusted home & office services in ${name}.`,
      areas: Array.isArray(c.areas) ? c.areas : [],
    }
  }).filter((c) => c.name)
  if (!categories.length && !services.length && !cities.length) return null
  return { categories, subcategories, services, cities }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function buildHeadTags(seo) {
  if (!seo || !seo.title) return ''
  const tags = [
    `<title>${escapeHtml(seo.title)}</title>`,
    seo.description ? `<meta name="description" content="${escapeHtml(seo.description)}" />` : '',
    seo.robots ? `<meta name="robots" content="${escapeHtml(seo.robots)}" />` : '',
    seo.url ? `<link rel="canonical" href="${escapeHtml(seo.url)}" />` : '',
    seo.type ? `<meta property="og:type" content="${escapeHtml(seo.type)}" />` : '',
    `<meta property="og:site_name" content="Kynd" />`,
    `<meta property="og:locale" content="en_SG" />`,
    `<meta property="og:title" content="${escapeHtml(seo.title)}" />`,
    seo.description ? `<meta property="og:description" content="${escapeHtml(seo.description)}" />` : '',
    seo.url ? `<meta property="og:url" content="${escapeHtml(seo.url)}" />` : '',
    seo.image ? `<meta property="og:image" content="${escapeHtml(seo.image)}" />` : '',
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(seo.title)}" />`,
    seo.description ? `<meta name="twitter:description" content="${escapeHtml(seo.description)}" />` : '',
    seo.image ? `<meta name="twitter:image" content="${escapeHtml(seo.image)}" />` : '',
  ].filter(Boolean)

  if (seo.jsonLd) {
    const payload = Array.isArray(seo.jsonLd)
      ? {
          '@context': 'https://schema.org',
          '@graph': seo.jsonLd.map((item) => {
            if (!item || typeof item !== 'object') return item
            const { '@context': _ctx, ...rest } = item
            return rest
          }),
        }
      : seo.jsonLd
    const safeJson = JSON.stringify(payload).replace(/<\/script>/gi, '<\\/script>')
    tags.push(`<script type="application/ld+json" id="kynd-jsonld-page">${safeJson}</script>`)
  }

  return tags.join('\n    ')
}

// Routes are code-split with React.lazy, and `renderToString` would give up on a
// suspended boundary and emit its fallback (an empty shell for crawlers). The
// streaming API resolves every boundary first via `onAllReady`; the HTML is then
// collected into a string so the caller keeps its simple string contract.
function renderToStringAsync(element) {
  return new Promise((resolve, reject) => {
    let html = ''
    const sink = new Writable({
      write(chunk, _encoding, done) {
        html += chunk.toString()
        done()
      },
    })
    sink.on('finish', () => resolve(html))
    sink.on('error', reject)
    const { pipe } = renderToPipeableStream(element, {
      onAllReady() {
        pipe(sink)
      },
      onError(err) {
        console.error('[SSR] render error:', err)
      },
    })
  })
}

export async function render(url, { basename = '', initialData = null } = {}) {
  const seoCollector = {}
  const cleanBase = basename ? basename.replace(/\/$/, '') : undefined
  const appHtml = await renderToStringAsync(
    <React.StrictMode>
      <StaticRouter location={url} basename={cleanBase}>
        <AppRoot seoCollector={seoCollector} initialData={initialData} />
      </StaticRouter>
    </React.StrictMode>
  )

  return {
    appHtml,
    headHtml: buildHeadTags(seoCollector),
    statusCode: seoCollector.statusCode || 200,
    seo: seoCollector,
  }
}
