import { useEffect, useState } from 'react'
import { API_BASE } from './api'

const cache = new Map()

export function useCmsPage(slug) {
  const [page, setPage] = useState(() => (cache.has(slug) ? cache.get(slug) : null))

  useEffect(() => {
    if (!slug) return
    let cancelled = false
    fetch(`${API_BASE}/pages/${encodeURIComponent(slug)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled) return
        const data = json?.data || null
        cache.set(slug, data)
        setPage(data)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [slug])

  return page
}

export function parseFaqFromCmsBody(body = '') {
  const blocks = body.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
  const items = []
  let current = null
  for (const block of blocks) {
    if (block.startsWith('## ')) {
      if (current && current.a) items.push(current)
      current = { q: block.slice(3).trim(), a: '' }
    } else if (current) {
      current.a = current.a ? `${current.a}\n\n${block}` : block
    }
  }
  if (current && current.a) items.push(current)
  return items
}
