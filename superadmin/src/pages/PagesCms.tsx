import { useEffect, useState } from 'react'
import { FileText, Save, RotateCcw, Eye, Edit3, CheckCircle2 } from 'lucide-react'
import { apiFetch } from '../lib/api'

interface CmsPage {
  slug: string
  label: string
  title: string
  subtitle: string
  body: string
  updatedBy: string | null
  updatedAt: string | null
  customized: boolean
}

function renderPreviewBlocks(body: string) {
  return body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block, i) => {
      if (block.startsWith('## ')) {
        return (
          <h3 key={i} className="mt-5 text-base font-bold text-charcoal">
            {block.slice(3).trim()}
          </h3>
        )
      }
      const lines = block.split('\n')
      if (lines.every((l) => /^[-•*]\s+/.test(l.trim()))) {
        return (
          <ul key={i} className="mt-2 list-disc pl-5 space-y-1 text-sm text-charcoal">
            {lines.map((l, j) => (
              <li key={j}>{l.trim().replace(/^[-•*]\s+/, '')}</li>
            ))}
          </ul>
        )
      }
      return (
        <p key={i} className="mt-2 text-sm text-charcoal leading-relaxed whitespace-pre-line">
          {block}
        </p>
      )
    })
}

export default function PagesCms() {
  const [pages, setPages] = useState<CmsPage[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedSlug, setSelectedSlug] = useState<string>('about')
  const [title, setTitle] = useState('')
  const [subtitle, setSubtitle] = useState('')
  const [body, setBody] = useState('')
  const [previewMode, setPreviewMode] = useState(false)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedToast, setSavedToast] = useState<string | null>(null)

  const loadPages = async (keepSlug?: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetch('/api/pages')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to load pages.')
      const list: CmsPage[] = json.data || []
      setPages(list)
      const targetSlug = keepSlug || selectedSlug || list[0]?.slug || 'about'
      const current = list.find((p) => p.slug === targetSlug) || list[0]
      if (current) {
        setSelectedSlug(current.slug)
        setTitle(current.title)
        setSubtitle(current.subtitle || '')
        setBody(current.body || '')
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to load pages.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadPages()
  }, [])

  const selectPage = (page: CmsPage) => {
    setSelectedSlug(page.slug)
    setTitle(page.title)
    setSubtitle(page.subtitle || '')
    setBody(page.body || '')
    setPreviewMode(false)
    setError(null)
    setSavedToast(null)
  }

  const currentPage = pages.find((p) => p.slug === selectedSlug)

  const handleSave = async () => {
    if (!selectedSlug) return
    setSaving(true)
    setError(null)
    setSavedToast(null)
    try {
      const res = await apiFetch(`/api/pages/${encodeURIComponent(selectedSlug)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, subtitle, body }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to save page.')
      await loadPages(selectedSlug)
      setSavedToast('Page saved and published to the storefront.')
    } catch (e: any) {
      setError(e?.message || 'Failed to save page.')
    } finally {
      setSaving(false)
    }
  }

  const handleReset = async () => {
    if (!selectedSlug || !currentPage?.customized) return
    if (!window.confirm(`Reset "${currentPage.label}" back to its default storefront content?`)) return
    setResetting(true)
    setError(null)
    setSavedToast(null)
    try {
      const res = await apiFetch(`/api/pages/${encodeURIComponent(selectedSlug)}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to reset page.')
      await loadPages(selectedSlug)
      setSavedToast('Page reset to default storefront content.')
    } catch (e: any) {
      setError(e?.message || 'Failed to reset page.')
    } finally {
      setResetting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold text-charcoal">Pages CMS</h1>
          <p className="text-sm text-warmgrey mt-0.5">
            Edit About, Privacy Policy, Terms &amp; Conditions, Cancellation Policy, and FAQ content live on the storefront.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl bg-white border border-lightstone p-8 text-center text-sm text-warmgrey">
          Loading pages…
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Page list */}
          <div className="lg:col-span-4 rounded-2xl bg-white border border-lightstone p-3 space-y-1.5">
            {pages.map((p) => {
              const active = p.slug === selectedSlug
              return (
                <button
                  key={p.slug}
                  type="button"
                  onClick={() => selectPage(p)}
                  className={`w-full flex items-start justify-between gap-3 rounded-xl px-3.5 py-3 text-left transition ${
                    active
                      ? 'bg-accent-50 border border-terracotta/40 text-charcoal'
                      : 'hover:bg-warmlinen text-charcoal border border-transparent'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <FileText size={15} className={active ? 'text-terracotta' : 'text-warmgrey'} />
                      <span className="text-sm font-semibold truncate">{p.label}</span>
                    </div>
                    <div className="text-[11px] text-warmgrey mt-0.5">/{p.slug}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      p.customized
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-warmlinen text-warmgrey'
                    }`}
                  >
                    {p.customized ? 'CMS Live' : 'Default'}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Editor / Preview */}
          <div className="lg:col-span-8 rounded-2xl bg-white border border-lightstone p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-lightstone pb-3">
              <div>
                <h2 className="font-heading text-lg font-bold text-charcoal">
                  {currentPage?.label || selectedSlug}
                </h2>
                <p className="text-xs text-warmgrey">
                  {currentPage?.updatedAt
                    ? `Last updated ${currentPage.updatedAt}${currentPage.updatedBy ? ` by ${currentPage.updatedBy}` : ''}`
                    : 'Currently showing built-in storefront copy. Save below to publish custom CMS content.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewMode((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-lightstone px-3 py-1.5 text-xs font-semibold text-charcoal hover:bg-warmlinen transition"
                >
                  {previewMode ? <Edit3 size={14} /> : <Eye size={14} />}
                  {previewMode ? 'Edit' : 'Preview'}
                </button>
                {currentPage?.customized && (
                  <button
                    type="button"
                    onClick={handleReset}
                    disabled={resetting}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-lightstone px-3 py-1.5 text-xs font-semibold text-warmgrey hover:text-red-600 hover:border-red-200 transition disabled:opacity-50"
                  >
                    <RotateCcw size={14} />
                    {resetting ? 'Resetting…' : 'Reset to default'}
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                {error}
              </div>
            )}
            {savedToast && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 size={15} />
                {savedToast}
              </div>
            )}

            {previewMode ? (
              <div className="rounded-xl border border-lightstone bg-warmlinen/40 p-5">
                <h1 className="font-heading text-2xl font-extrabold text-charcoal">{title || currentPage?.label}</h1>
                {subtitle && <p className="mt-1 text-sm text-warmgrey">{subtitle}</p>}
                <div className="mt-4">
                  {body.trim()
                    ? renderPreviewBlocks(body)
                    : <p className="text-xs text-warmgrey italic">No custom body entered yet.</p>}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-charcoal mb-1">Page title</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Privacy Policy"
                    className="w-full rounded-xl border border-lightstone bg-white px-3.5 py-2.5 text-sm text-charcoal focus:outline-none focus:border-terracotta"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-charcoal mb-1">Subtitle / Last updated</label>
                  <input
                    type="text"
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="e.g. Last updated: December 2026"
                    className="w-full rounded-xl border border-lightstone bg-white px-3.5 py-2.5 text-sm text-charcoal focus:outline-none focus:border-terracotta"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-charcoal">Page content</label>
                    <span className="text-[11px] text-warmgrey">
                      Use <code>## Heading</code> for sections, blank lines between paragraphs, and <code>- item</code> for bullets (for FAQ, use <code>## Question</code> followed by the answer).
                    </span>
                  </div>
                  <textarea
                    rows={14}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Write or paste the page content here..."
                    className="w-full rounded-xl border border-lightstone bg-white px-3.5 py-3 text-sm text-charcoal font-mono leading-relaxed focus:outline-none focus:border-terracotta"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !title.trim() || !body.trim()}
                className="inline-flex items-center gap-2 rounded-xl bg-terracotta hover:bg-charcoal disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 transition"
              >
                <Save size={15} />
                {saving ? 'Saving…' : 'Save & publish'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
