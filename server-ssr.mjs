import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const PORT = Number(process.env.SSR_PORT || 4173)
const HOST = process.env.SSR_HOST || '127.0.0.1'
const APP_BASE = (process.env.APP_BASE || '').replace(/\/+$/, '')
const SITE_URL = (process.env.VITE_SITE_URL || 'https://kyndpro.com').replace(/\/+$/, '')
const SSR_API_BASE = (process.env.SSR_API_BASE || 'http://127.0.0.1:3001/api').replace(/\/+$/, '')
const HTML_PATH = process.env.SSR_HTML_PATH || path.resolve(process.cwd(), 'dist/index.html')
const ENTRY_PATH = process.env.SSR_ENTRY_PATH || path.resolve(process.cwd(), 'dist/server/entry-server.js')
const CACHE_TTL_MS = Number(process.env.SSR_CACHE_TTL_MS || 60_000)

const template = fs.readFileSync(HTML_PATH, 'utf-8')
const { render, prefetchInitialData } = await import(pathToFileURL(ENTRY_PATH).href)

let cachedData = null
let cachedAt = 0
let inflight = null

async function getCatalogData() {
  const now = Date.now()
  if (cachedData && now - cachedAt < CACHE_TTL_MS) return cachedData
  if (!inflight) {
    inflight = prefetchInitialData(SSR_API_BASE)
      .then((data) => {
        if (data) {
          cachedData = data
          cachedAt = Date.now()
        }
        return cachedData
      })
      .catch(() => cachedData)
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}

function xmlEscape(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function buildSitemapXml(initialData) {
  const staticPaths = [
    { path: '/', priority: '1.0', changefreq: 'daily' },
    { path: '/services', priority: '0.9', changefreq: 'daily' },
    { path: '/cities', priority: '0.8', changefreq: 'weekly' },
    { path: '/about', priority: '0.7', changefreq: 'monthly' },
    { path: '/frequently-asked-questions', priority: '0.7', changefreq: 'monthly' },
    { path: '/support', priority: '0.6', changefreq: 'monthly' },
    { path: '/tnc', priority: '0.3', changefreq: 'yearly' },
    { path: '/privacy-policy', priority: '0.3', changefreq: 'yearly' },
    { path: '/cancellation-policy', priority: '0.3', changefreq: 'yearly' },
  ]

  const urls = [...staticPaths]
  const seen = new Set(staticPaths.map((u) => u.path))

  for (const s of initialData?.services || []) {
    if (!s?.slug) continue
    const p = `/services/${s.slug}`
    if (seen.has(p)) continue
    seen.add(p)
    urls.push({ path: p, priority: '0.85', changefreq: 'weekly' })
  }

  for (const c of initialData?.cities || []) {
    if (!c?.slug) continue
    const p = `/cities/${c.slug}`
    if (seen.has(p)) continue
    seen.add(p)
    urls.push({ path: p, priority: '0.75', changefreq: 'weekly' })
  }

  const today = new Date().toISOString().slice(0, 10)
  const items = urls
    .map(
      (u) =>
        `  <url>\n    <loc>${xmlEscape(`${SITE_URL}${APP_BASE}${u.path}`)}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
    )
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</urlset>\n`
}

function injectSsr(html, { appHtml, headHtml, initialData }) {
  let out = html
  if (headHtml) {
    out = out.replace(/<!--ssr-head-start-->[\s\S]*?<!--ssr-head-end-->/, headHtml)
  }
  out = out.replace('<!--ssr-outlet-->', appHtml)
  const stateScript = initialData
    ? `<script type="application/json" id="__KYND_INITIAL_DATA__">${JSON.stringify(initialData).replace(/</g, '\\u003c')}</script>`
    : ''
  out = out.replace('<!--ssr-state-->', stateScript)
  return out
}

const server = http.createServer(async (req, res) => {
  const url = req.url || '/'
  const pathname = url.split('?')[0]

  if (pathname === '/__ssr_health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('ok')
    return
  }

  if (pathname === `${APP_BASE}/sitemap.xml` || pathname === '/sitemap.xml') {
    try {
      const initialData = await getCatalogData()
      const xml = buildSitemapXml(initialData)
      res.writeHead(200, {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      })
      res.end(xml)
      return
    } catch (err) {
      console.error('[SSR] Sitemap error:', err)
      res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end('Unable to generate sitemap')
      return
    }
  }

  try {
    const initialData = await getCatalogData()
    const { appHtml, headHtml, statusCode } = await render(url, { basename: APP_BASE, initialData })
    const html = injectSsr(template, { appHtml, headHtml, initialData })
    res.writeHead(statusCode || 200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    })
    res.end(html)
  } catch (err) {
    console.error('[SSR] Render error for', url, err)
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    })
    res.end(template)
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[SSR] Listening on http://${HOST}:${PORT} (base="${APP_BASE || '/'}", api="${SSR_API_BASE}")`)
})
