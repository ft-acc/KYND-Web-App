import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Eye, EyeOff, Gift, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import clsx from 'clsx'
import ModalPortal from '@/components/ModalPortal'
import { apiFetch } from '@/lib/api'

// Superadmin authoring for occasion bundles. The storefront's `/help` hub and
// `/bundles/:slug` pages render whatever `GET /api/bundles` returns, so a bundle
// created here goes live by flipping its status to "live" — no deploy, no seed
// script. Everything is validated server-side by `/api/admin/bundles`.

type AdminItem = {
  id: number
  catalogId: number | null
  subcategoryId: number | null
  label: string | null
  note: string | null
  name: string | null
  isRequired: boolean
  isOptional: boolean
  defaultQty: number
  maxQty: number
}

type AdminSuggestion = {
  id: number
  addonId: number | null
  catalogId: number | null
  label: string
  note: string | null
  name: string | null
  price: number | null
  discountPct: number | null
}

type AdminBundle = {
  id: number
  slug: string
  name: string
  tagline: string | null
  description: string | null
  occasion: string
  heroImage: string | null
  cardImage: string | null
  icon: string | null
  accentColor: string | null
  discountPct: number
  minServices: number
  isPromotional: boolean
  campaignId: number | null
  campaign: {
    code: string
    name: string
    status: string
    startsAt: string | null
    endsAt: string | null
    maxRedemptions: number | null
    redemptionCount: number
  } | null
  status: string
  sortOrder: number
  updatedAt: string | null
  items: AdminItem[]
  suggestions: AdminSuggestion[]
}

type OptionService = {
  id: number
  name: string
  status: string
  duration: string | null
  subcategoryName: string | null
  categoryName: string | null
}

type OptionSubcategory = {
  id: number
  name: string
  isAddon: boolean
  categoryName: string | null
}

type OptionAddon = { id: number; name: string; customerPrice: number }

type Campaign = {
  id: number
  code: string
  name: string
  status: string
  discountPct: number | null
  startsAt: string | null
  endsAt: string | null
  maxRedemptions: number | null
  redemptionCount: number
}

type Options = {
  services: OptionService[]
  subcategories: OptionSubcategory[]
  addons: OptionAddon[]
  campaigns: Campaign[]
}

type ItemRow = {
  key: number
  kind: 'service' | 'subcategory'
  refId: string
  label: string
  note: string
  isRequired: boolean
  defaultQty: string
  maxQty: string
}

type SuggestionRow = {
  key: number
  kind: 'addon' | 'service'
  refId: string
  label: string
  note: string
  discountPct: string
}

type FormState = {
  id: number | null
  name: string
  slug: string
  occasion: string
  tagline: string
  description: string
  discountPct: string
  minServices: string
  isPromotional: boolean
  campaignId: string
  status: string
  sortOrder: string
  heroImage: string
  cardImage: string
  icon: string
  accentColor: string
  items: ItemRow[]
  suggestions: SuggestionRow[]
}

const OCCASION_LABELS: Record<string, string> = {
  moving: 'Moving home',
  new_baby: 'New baby',
  festive: 'Festive',
  reset: 'Busy week',
  elder: 'Elder care',
  other: 'Everyday',
}

const inputCls =
  'w-full px-3 py-2 text-sm bg-gray-50 border border-lightstone rounded-xl focus:outline-none focus:ring-2 focus:ring-terracotta/30 focus:border-terracotta transition placeholder:text-warmgrey'
const labelCls = 'block text-[11px] font-semibold text-warmgrey uppercase tracking-wide mb-1'

let rowKey = 1
function nextKey() {
  rowKey += 1
  return rowKey
}

function emptyItemRow(): ItemRow {
  return { key: nextKey(), kind: 'service', refId: '', label: '', note: '', isRequired: true, defaultQty: '1', maxQty: '1' }
}

function emptySuggestionRow(): SuggestionRow {
  return { key: nextKey(), kind: 'addon', refId: '', label: '', note: '', discountPct: '' }
}

function emptyForm(): FormState {
  return {
    id: null,
    name: '',
    slug: '',
    occasion: 'other',
    tagline: '',
    description: '',
    discountPct: '15',
    minServices: '2',
    isPromotional: false,
    campaignId: '',
    status: 'draft',
    sortOrder: '0',
    heroImage: '',
    cardImage: '',
    icon: '',
    accentColor: '',
    items: [emptyItemRow()],
    suggestions: [],
  }
}

function formFromBundle(bundle: AdminBundle): FormState {
  return {
    id: bundle.id,
    name: bundle.name,
    slug: bundle.slug,
    occasion: bundle.occasion || 'other',
    tagline: bundle.tagline || '',
    description: bundle.description || '',
    discountPct: String(bundle.discountPct ?? 15),
    minServices: String(bundle.minServices ?? 2),
    isPromotional: bundle.isPromotional,
    campaignId: bundle.campaignId ? String(bundle.campaignId) : '',
    status: bundle.status,
    sortOrder: String(bundle.sortOrder ?? 0),
    heroImage: bundle.heroImage || '',
    cardImage: bundle.cardImage || '',
    icon: bundle.icon || '',
    accentColor: bundle.accentColor || '',
    items: bundle.items.length
      ? bundle.items.map((item) => ({
          key: nextKey(),
          kind: item.catalogId ? ('service' as const) : ('subcategory' as const),
          refId: String(item.catalogId ?? item.subcategoryId ?? ''),
          label: item.label || '',
          note: item.note || '',
          isRequired: item.isRequired,
          defaultQty: String(item.defaultQty || 1),
          maxQty: String(item.maxQty || 1),
        }))
      : [emptyItemRow()],
    suggestions: bundle.suggestions.map((suggestion) => ({
      key: nextKey(),
      kind: suggestion.addonId ? ('addon' as const) : ('service' as const),
      refId: String(suggestion.addonId ?? suggestion.catalogId ?? ''),
      label: suggestion.label || '',
      note: suggestion.note || '',
      discountPct: suggestion.discountPct === null ? '' : String(suggestion.discountPct),
    })),
  }
}

export default function BundlesPage() {
  const [bundles, setBundles] = useState<AdminBundle[]>([])
  const [options, setOptions] = useState<Options>({ services: [], subcategories: [], addons: [], campaigns: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [editorOpen, setEditorOpen] = useState(false)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<number | null>(null)

  const [campaignOpen, setCampaignOpen] = useState(false)
  const [campaignForm, setCampaignForm] = useState({ code: '', name: '', startsAt: '', endsAt: '', maxRedemptions: '' })
  const [campaignError, setCampaignError] = useState<string | null>(null)
  const [savingCampaign, setSavingCampaign] = useState(false)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const [bundleRes, optionRes] = await Promise.all([
        apiFetch('/api/admin/bundles'),
        apiFetch('/api/admin/bundles/options'),
      ])
      const bundleJson = await bundleRes.json().catch(() => ({}))
      if (!bundleRes.ok) throw new Error(bundleJson.error ?? 'Failed to load bundles.')
      setBundles(bundleJson.data ?? [])
      const optionJson = await optionRes.json().catch(() => ({}))
      if (optionRes.ok && optionJson.data) setOptions(optionJson.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bundles.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const servicesByCategory = useMemo(() => {
    const groups = new Map<string, OptionService[]>()
    for (const service of options.services) {
      const key = service.categoryName || 'Other'
      const list = groups.get(key) || []
      list.push(service)
      groups.set(key, list)
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [options.services])

  const subcategoriesByCategory = useMemo(() => {
    const groups = new Map<string, OptionSubcategory[]>()
    for (const sub of options.subcategories) {
      const key = sub.categoryName || 'Other'
      const list = groups.get(key) || []
      list.push(sub)
      groups.set(key, list)
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [options.subcategories])

  const patchForm = (patch: Partial<FormState>) => setForm((prev) => ({ ...prev, ...patch }))

  const patchItem = (key: number, patch: Partial<ItemRow>) =>
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    }))

  const patchSuggestion = (key: number, patch: Partial<SuggestionRow>) =>
    setForm((prev) => ({
      ...prev,
      suggestions: prev.suggestions.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    }))

  const openNew = () => {
    setForm(emptyForm())
    setFormError(null)
    setCampaignOpen(false)
    setEditorOpen(true)
  }

  const openEdit = (bundle: AdminBundle) => {
    setForm(formFromBundle(bundle))
    setFormError(null)
    setCampaignOpen(false)
    setEditorOpen(true)
  }


  const save = async () => {
    if (!form.name.trim()) {
      setFormError('Give the bundle a name.')
      return
    }
    const items = form.items
      .filter((row) => row.refId)
      .map((row) => ({
        catalogId: row.kind === 'service' ? Number(row.refId) : null,
        subcategoryId: row.kind === 'subcategory' ? Number(row.refId) : null,
        label: row.label.trim() || null,
        note: row.note.trim() || null,
        isRequired: row.isRequired,
        defaultQty: Number(row.defaultQty) || 1,
        maxQty: Number(row.maxQty) || 1,
      }))
    if (!items.length) {
      setFormError('Add at least one service to the bundle.')
      return
    }
    const suggestions = form.suggestions
      .filter((row) => row.refId)
      .map((row) => ({
        addonId: row.kind === 'addon' ? Number(row.refId) : null,
        catalogId: row.kind === 'service' ? Number(row.refId) : null,
        label: row.label.trim() || null,
        note: row.note.trim() || null,
        discountPct: row.discountPct === '' ? null : Number(row.discountPct),
      }))
    if (form.isPromotional && !form.campaignId) {
      setFormError('A promotional bundle needs a campaign — create one below.')
      return
    }

    const payload = {
      name: form.name.trim(),
      slug: form.slug.trim() || undefined,
      occasion: form.occasion,
      tagline: form.tagline.trim() || null,
      description: form.description.trim() || null,
      discountPct: Number(form.discountPct) || 0,
      minServices: Number(form.minServices) || 1,
      isPromotional: form.isPromotional,
      campaignId: form.campaignId ? Number(form.campaignId) : null,
      status: form.status,
      sortOrder: Number(form.sortOrder) || 0,
      heroImage: form.heroImage.trim() || null,
      cardImage: form.cardImage.trim() || null,
      icon: form.icon.trim() || null,
      accentColor: form.accentColor.trim() || null,
      items,
      suggestions,
    }

    setSaving(true)
    setFormError(null)
    try {
      const res = await apiFetch(form.id ? `/api/admin/bundles/${form.id}` : '/api/admin/bundles', {
        method: form.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? 'Failed to save the bundle.')
      setEditorOpen(false)
      await load()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save the bundle.')
    } finally {
      setSaving(false)
    }
  }

  const toggleStatus = async (bundle: AdminBundle) => {
    const next = bundle.status === 'live' ? 'draft' : 'live'
    setBusyId(bundle.id)
    try {
      const res = await apiFetch(`/api/admin/bundles/${bundle.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        throw new Error(json.error ?? 'Failed to update the status.')
      }
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update the status.')
    } finally {
      setBusyId(null)
    }
  }

  const remove = async (bundle: AdminBundle) => {
    if (!window.confirm(`Delete "${bundle.name}"? Past bookings keep their discount history.`)) return
    setBusyId(bundle.id)
    try {
      const res = await apiFetch(`/api/admin/bundles/${bundle.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        throw new Error(json.error ?? 'Failed to delete the bundle.')
      }
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete the bundle.')
    } finally {
      setBusyId(null)
    }
  }

  const createCampaign = async () => {
    if (!campaignForm.name.trim()) {
      setCampaignError('Give the campaign a name.')
      return
    }
    setSavingCampaign(true)
    setCampaignError(null)
    try {
      const res = await apiFetch('/api/admin/bundles/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: campaignForm.code.trim() || undefined,
          name: campaignForm.name.trim(),
          startsAt: campaignForm.startsAt || null,
          endsAt: campaignForm.endsAt || null,
          maxRedemptions: campaignForm.maxRedemptions === '' ? null : Number(campaignForm.maxRedemptions),
          status: 'live',
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? 'Failed to create the campaign.')
      const created = json.data as Campaign
      const optionRes = await apiFetch('/api/admin/bundles/options')
      const optionJson = await optionRes.json().catch(() => ({}))
      if (optionRes.ok && optionJson.data) setOptions(optionJson.data)
      if (created?.id) patchForm({ campaignId: String(created.id), isPromotional: true })
      setCampaignForm({ code: '', name: '', startsAt: '', endsAt: '', maxRedemptions: '' })
      setCampaignOpen(false)
    } catch (err) {
      setCampaignError(err instanceof Error ? err.message : 'Failed to create the campaign.')
    } finally {
      setSavingCampaign(false)
    }
  }


  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-heading font-bold text-charcoal flex items-center gap-2">
            <Gift size={22} className="text-terracotta" />
            Occasions
          </h1>
          <p className="text-sm text-warmgrey mt-0.5">
            Bundles shown on the storefront&apos;s <span className="font-medium">/help</span> hub. Publish one to make it live.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void load()}
            className="p-2 rounded-xl border border-lightstone text-warmgrey hover:text-terracotta hover:border-terracotta transition"
            title="Refresh"
          >
            <RefreshCw size={16} className={clsx(loading && 'animate-spin')} />
          </button>
          <button
            onClick={openNew}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-terracotta text-white text-sm font-semibold shadow-soft hover:bg-terracotta/90 transition"
          >
            <Plus size={16} /> New bundle
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}

      {loading && !bundles.length ? (
        <div className="flex justify-center py-16">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-terracotta" />
        </div>
      ) : !bundles.length ? (
        <div className="bg-white border border-lightstone rounded-2xl p-10 text-center">
          <Gift size={28} className="mx-auto text-warmgrey mb-3" />
          <p className="text-sm text-warmgrey">
            No bundles yet. Create one and publish it — the storefront picks it up on the next page load.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-lightstone rounded-2xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-warmlinen/60 text-warmgrey">
              <tr>
                <th className="text-left font-semibold px-4 py-3">Bundle</th>
                <th className="text-left font-semibold px-4 py-3">Occasion</th>
                <th className="text-left font-semibold px-4 py-3">Offer</th>
                <th className="text-left font-semibold px-4 py-3">Services</th>
                <th className="text-left font-semibold px-4 py-3">Status</th>
                <th className="text-right font-semibold px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {bundles.map((bundle) => (
                <tr key={bundle.id} className="border-t border-lightstone/70">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-charcoal">{bundle.name}</p>
                    <p className="text-xs text-warmgrey">/bundles/{bundle.slug}</p>
                  </td>
                  <td className="px-4 py-3 text-warmgrey">
                    {OCCASION_LABELS[bundle.occasion] ?? bundle.occasion}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-semibold text-charcoal">{bundle.discountPct}% off</span>
                    <p className="text-xs text-warmgrey">min {bundle.minServices} services</p>
                    {bundle.campaign && (
                      <p className="text-xs text-terracotta mt-0.5">
                        {bundle.campaign.code} · {bundle.campaign.status}
                        {bundle.campaign.endsAt ? ` · ends ${bundle.campaign.endsAt.slice(0, 10)}` : ''}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-warmgrey">
                    {bundle.items.length}
                    {bundle.suggestions.length ? (
                      <span className="text-xs"> +{bundle.suggestions.length} add-ons</span>
                    ) : null}
                  </td>

                  <td className="px-4 py-3">
                    <span
                      className={clsx(
                        'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold capitalize',
                        bundle.status === 'live'
                          ? 'bg-green-50 text-green-700'
                          : bundle.status === 'archived'
                            ? 'bg-gray-100 text-warmgrey'
                            : 'bg-amber-50 text-amber-700'
                      )}
                    >
                      {bundle.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => void toggleStatus(bundle)}
                        disabled={busyId === bundle.id}
                        className="p-2 rounded-lg text-warmgrey hover:text-terracotta hover:bg-accent-50 transition disabled:opacity-50"
                        title={bundle.status === 'live' ? 'Unpublish' : 'Publish'}
                      >
                        {bundle.status === 'live' ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                      <a
                        href={`/bundles/${bundle.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="p-2 rounded-lg text-warmgrey hover:text-terracotta hover:bg-accent-50 transition"
                        title="View on storefront"
                      >
                        <ExternalLink size={16} />
                      </a>
                      <button
                        onClick={() => openEdit(bundle)}
                        className="p-2 rounded-lg text-warmgrey hover:text-terracotta hover:bg-accent-50 transition"
                        title="Edit"
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        onClick={() => void remove(bundle)}
                        disabled={busyId === bundle.id}
                        className="p-2 rounded-lg text-warmgrey hover:text-red-600 hover:bg-red-50 transition disabled:opacity-50"
                        title="Delete"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}


      {editorOpen && (
        <ModalPortal>
          <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 overflow-y-auto">
            <div className="w-full max-w-4xl bg-white rounded-2xl shadow-xl my-6">
              <div className="flex items-center justify-between px-5 py-4 border-b border-lightstone">
                <div>
                  <h2 className="text-lg font-heading font-bold text-charcoal">
                    {form.id ? 'Edit bundle' : 'New bundle'}
                  </h2>
                  <p className="text-xs text-warmgrey mt-0.5">
                    Discount applies once the customer ticks the minimum number of services.
                  </p>
                </div>
                <button
                  onClick={() => setEditorOpen(false)}
                  className="p-2 rounded-lg text-warmgrey hover:text-terracotta hover:bg-accent-50 transition"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="px-5 py-4 space-y-5 max-h-[70vh] overflow-y-auto">
                {formError && (
                  <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
                    {formError}
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Name</label>
                    <input
                      className={inputCls}
                      value={form.name}
                      onChange={(e) => patchForm({ name: e.target.value })}
                      placeholder="Weekly Reset"
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Slug (optional)</label>
                    <input
                      className={inputCls}
                      value={form.slug}
                      onChange={(e) => patchForm({ slug: e.target.value })}
                      placeholder="weekly-reset"
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Occasion</label>
                    <select
                      className={inputCls}
                      value={form.occasion}
                      onChange={(e) => patchForm({ occasion: e.target.value })}
                    >
                      {Object.entries(OCCASION_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Status</label>
                    <select
                      className={inputCls}
                      value={form.status}
                      onChange={(e) => patchForm({ status: e.target.value })}
                    >
                      <option value="draft">Draft</option>
                      <option value="live">Live</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Tagline</label>
                    <input
                      className={inputCls}
                      value={form.tagline}
                      onChange={(e) => patchForm({ tagline: e.target.value })}
                      placeholder="A clean home every week, without the planning."
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Description</label>
                    <textarea
                      className={clsx(inputCls, 'min-h-[80px]')}
                      value={form.description}
                      onChange={(e) => patchForm({ description: e.target.value })}
                    />
                  </div>
                </div>


                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className={labelCls}>Discount %</label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      className={inputCls}
                      value={form.discountPct}
                      onChange={(e) => patchForm({ discountPct: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Min services</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      className={inputCls}
                      value={form.minServices}
                      onChange={(e) => patchForm({ minServices: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Sort order</label>
                    <input
                      type="number"
                      min={0}
                      className={inputCls}
                      value={form.sortOrder}
                      onChange={(e) => patchForm({ sortOrder: e.target.value })}
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-lightstone p-3 space-y-3">
                  <label className="flex items-center gap-2 text-sm font-medium text-charcoal">
                    <input
                      type="checkbox"
                      checked={form.isPromotional}
                      onChange={(e) => patchForm({ isPromotional: e.target.checked })}
                    />
                    Promotional bundle (limited by a campaign window)
                  </label>
                  {form.isPromotional && (
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>Campaign</label>
                        <select
                          className={inputCls}
                          value={form.campaignId}
                          onChange={(e) => patchForm({ campaignId: e.target.value })}
                        >
                          <option value="">Select a campaign…</option>
                          {options.campaigns.map((campaign) => (
                            <option key={campaign.id} value={campaign.id}>
                              {campaign.code} — {campaign.name} ({campaign.status})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-end">
                        <button
                          type="button"
                          onClick={() => setCampaignOpen((open) => !open)}
                          className="w-full px-3 py-2 rounded-xl border border-dashed border-terracotta text-sm font-medium text-terracotta hover:bg-accent-50 transition"
                        >
                          {campaignOpen ? 'Cancel new campaign' : 'New campaign'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>


                {form.isPromotional && campaignOpen && (
                  <div className="rounded-xl bg-warmlinen/60 p-3 space-y-2">
                    {campaignError && <p className="text-xs text-red-600">{campaignError}</p>}
                    <div className="grid sm:grid-cols-2 gap-2">
                      <input
                        className={inputCls}
                        placeholder="Code (XMAS2026)"
                        value={campaignForm.code}
                        onChange={(e) => setCampaignForm({ ...campaignForm, code: e.target.value })}
                      />
                      <input
                        className={inputCls}
                        placeholder="Campaign name"
                        value={campaignForm.name}
                        onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })}
                      />
                      <input
                        type="datetime-local"
                        className={inputCls}
                        value={campaignForm.startsAt}
                        onChange={(e) => setCampaignForm({ ...campaignForm, startsAt: e.target.value })}
                      />
                      <input
                        type="datetime-local"
                        className={inputCls}
                        value={campaignForm.endsAt}
                        onChange={(e) => setCampaignForm({ ...campaignForm, endsAt: e.target.value })}
                      />
                      <input
                        type="number"
                        min={0}
                        className={inputCls}
                        placeholder="Max redemptions (blank = unlimited)"
                        value={campaignForm.maxRedemptions}
                        onChange={(e) => setCampaignForm({ ...campaignForm, maxRedemptions: e.target.value })}
                      />
                      <button
                        type="button"
                        onClick={() => void createCampaign()}
                        disabled={savingCampaign}
                        className="px-3 py-2 rounded-xl bg-terracotta text-white text-sm font-semibold disabled:opacity-50"
                      >
                        {savingCampaign ? 'Creating…' : 'Create & select'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Card image</label>
                    <input
                      className={inputCls}
                      value={form.cardImage}
                      onChange={(e) => patchForm({ cardImage: e.target.value })}
                      placeholder="/images/bundles/weekly-reset.jpg"
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Hero image</label>
                    <input
                      className={inputCls}
                      value={form.heroImage}
                      onChange={(e) => patchForm({ heroImage: e.target.value })}
                      placeholder="/images/bundles/weekly-reset-hero.jpg"
                    />
                  </div>
                </div>


                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-charcoal">Services in this bundle</h3>
                      <p className="text-xs text-warmgrey">
                        Pick a subcategory to let the customer choose its variant on the bundle page.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, items: [...prev.items, emptyItemRow()] }))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-lightstone text-xs font-semibold text-charcoal hover:border-terracotta hover:text-terracotta transition"
                    >
                      <Plus size={14} /> Add service
                    </button>
                  </div>

                  {form.items.map((row) => (
                    <div key={row.key} className="rounded-xl border border-lightstone p-3 space-y-2">
                      <div className="grid sm:grid-cols-12 gap-2">
                        <select
                          className={clsx(inputCls, 'sm:col-span-3')}
                          value={row.kind}
                          onChange={(e) =>
                            patchItem(row.key, { kind: e.target.value as ItemRow['kind'], refId: '' })
                          }
                        >
                          <option value="service">Catalog service</option>
                          <option value="subcategory">Subcategory</option>
                        </select>
                        <select
                          className={clsx(inputCls, 'sm:col-span-9')}
                          value={row.refId}
                          onChange={(e) => patchItem(row.key, { refId: e.target.value })}
                        >
                          <option value="">Select…</option>
                          {row.kind === 'service'
                            ? servicesByCategory.map(([category, list]) => (
                                <optgroup key={category} label={category}>
                                  {list.map((service) => (
                                    <option key={service.id} value={service.id}>
                                      {service.name}
                                      {service.status !== 'live' ? ' (unpublished)' : ''}
                                    </option>
                                  ))}
                                </optgroup>
                              ))
                            : subcategoriesByCategory.map(([category, list]) => (
                                <optgroup key={category} label={category}>
                                  {list.map((sub) => (
                                    <option key={sub.id} value={sub.id}>
                                      {sub.name}
                                      {sub.isAddon ? ' (add-on)' : ''}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                        </select>
                      </div>
                      <div className="grid sm:grid-cols-12 gap-2">
                        <input
                          className={clsx(inputCls, 'sm:col-span-4')}
                          placeholder="Label (optional)"
                          value={row.label}
                          onChange={(e) => patchItem(row.key, { label: e.target.value })}
                        />
                        <input
                          className={clsx(inputCls, 'sm:col-span-4')}
                          placeholder="Note (optional)"
                          value={row.note}
                          onChange={(e) => patchItem(row.key, { note: e.target.value })}
                        />
                        <input
                          type="number"
                          min={1}
                          max={20}
                          className={clsx(inputCls, 'sm:col-span-2')}
                          placeholder="Qty"
                          value={row.defaultQty}
                          onChange={(e) => patchItem(row.key, { defaultQty: e.target.value })}
                        />
                        <label className="sm:col-span-1 flex items-center gap-1.5 text-xs text-charcoal">
                          <input
                            type="checkbox"
                            checked={row.isRequired}
                            onChange={(e) => patchItem(row.key, { isRequired: e.target.checked })}
                          />
                          Req
                        </label>
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({ ...prev, items: prev.items.filter((r) => r.key !== row.key) }))
                          }
                          className="sm:col-span-1 justify-self-end p-2 rounded-lg text-warmgrey hover:text-red-600 hover:bg-red-50 transition"
                          title="Remove"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>


                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-charcoal">Suggested add-ons</h3>
                      <p className="text-xs text-warmgrey">Optional upsells shown beside the bundle total.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({ ...prev, suggestions: [...prev.suggestions, emptySuggestionRow()] }))
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-lightstone text-xs font-semibold text-charcoal hover:border-terracotta hover:text-terracotta transition"
                    >
                      <Plus size={14} /> Add suggestion
                    </button>
                  </div>

                  {form.suggestions.map((row) => (
                    <div key={row.key} className="rounded-xl border border-lightstone p-3 space-y-2">
                      <div className="grid sm:grid-cols-12 gap-2">
                        <select
                          className={clsx(inputCls, 'sm:col-span-3')}
                          value={row.kind}
                          onChange={(e) =>
                            patchSuggestion(row.key, { kind: e.target.value as SuggestionRow['kind'], refId: '' })
                          }
                        >
                          <option value="addon">Add-on</option>
                          <option value="service">Catalog service</option>
                        </select>
                        <select
                          className={clsx(inputCls, 'sm:col-span-9')}
                          value={row.refId}
                          onChange={(e) => patchSuggestion(row.key, { refId: e.target.value })}
                        >
                          <option value="">Select…</option>
                          {row.kind === 'addon'
                            ? options.addons.map((addon) => (
                                <option key={addon.id} value={addon.id}>
                                  {addon.name} (S${addon.customerPrice})
                                </option>
                              ))
                            : servicesByCategory.map(([category, list]) => (
                                <optgroup key={category} label={category}>
                                  {list.map((service) => (
                                    <option key={service.id} value={service.id}>
                                      {service.name}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                        </select>
                      </div>
                      <div className="grid sm:grid-cols-12 gap-2">
                        <input
                          className={clsx(inputCls, 'sm:col-span-4')}
                          placeholder="Label (optional)"
                          value={row.label}
                          onChange={(e) => patchSuggestion(row.key, { label: e.target.value })}
                        />
                        <input
                          className={clsx(inputCls, 'sm:col-span-4')}
                          placeholder="Note (optional)"
                          value={row.note}
                          onChange={(e) => patchSuggestion(row.key, { note: e.target.value })}
                        />
                        <input
                          type="number"
                          min={0}
                          max={100}
                          className={clsx(inputCls, 'sm:col-span-3')}
                          placeholder="Discount %"
                          value={row.discountPct}
                          onChange={(e) => patchSuggestion(row.key, { discountPct: e.target.value })}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              suggestions: prev.suggestions.filter((r) => r.key !== row.key),
                            }))
                          }
                          className="sm:col-span-1 justify-self-end p-2 rounded-lg text-warmgrey hover:text-red-600 hover:bg-red-50 transition"
                          title="Remove"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-lightstone">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-lightstone text-sm font-semibold text-charcoal hover:bg-warmlinen transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-terracotta text-white text-sm font-semibold shadow-soft hover:bg-terracotta/90 transition disabled:opacity-50"
                >
                  {saving ? 'Saving…' : form.id ? 'Save changes' : 'Create bundle'}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  )
}

