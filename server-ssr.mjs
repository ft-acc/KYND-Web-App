import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const PORT = Number(process.env.SSR_PORT || 4173)
const HOST = process.env.SSR_HOST || '127.0.0.1'
const APP_BASE = (process.env.APP_BASE || '').replace(/\/+$/, '')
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

function injectSsr(html, { appHtml, headHtml, initialData }) {
  let out = html
  if (headHtml) {
    out = out.replace(/<!--ssr-head-start-->[\s\S]*?<!--ssr-head-end-->/, headHtml)
  }
  out = out.replace('<!--ssr-outlet-->', appHtml)
  const stateScript = initialData
    ? `<script>window.__INITIAL_DATA__=${JSON.stringify(initialData).replace(/</g, '\\u003c')};</script>`
    : ''
  out = out.replace('<!--ssr-state-->', stateScript)
  return out
}

const server = http.createServer(async (req, res) => {
  const url = req.url || '/'
  if (url === '/__ssr_health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' })
    res.end('ok')
    return
  }

  try {
    const initialData = await getCatalogData()
    const { appHtml, headHtml } = render(url, { basename: APP_BASE, initialData })
    const html = injectSsr(template, { appHtml, headHtml, initialData })
    res.writeHead(200, {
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
