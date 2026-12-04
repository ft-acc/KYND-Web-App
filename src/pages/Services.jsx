import { Link } from 'react-router-dom'
import { useState, useEffect, useMemo } from 'react'
import { Search, ArrowRight } from 'lucide-react'
import { iconForService } from '../lib/serviceIcon'
import { taglineForService } from '../lib/serviceTagline'
import { fetchCatalogServices } from '../lib/catalogServices'
import Seo from '../components/Seo'
import OptimizedImage from '../components/OptimizedImage'

function ServicesSearch({ value, onChange }) {
  return (
    <div className="mt-8 max-w-xl mx-auto">
      <div className="flex items-center gap-2 bg-white rounded-full border border-lightstone shadow-soft px-4 py-1.5 focus-within:border-terracotta focus-within:ring-2 focus-within:ring-terracotta/25 transition">
        <Search className="w-5 h-5 text-terracotta shrink-0" />
        <input
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="What can we help you with today?"
          aria-label="What can we help you with today?"
          className="flex-1 min-w-0 bg-transparent text-sm md:text-base text-charcoal placeholder:text-warmgrey outline-none py-2.5"
        />
      </div>
    </div>
  )
}

function ServiceCard({ s }) {
  const Icon = iconForService(s.name)
  const imageCandidates = [s.img, s.groupImg, s.heroImg].filter(Boolean)
  const [imgIndex, setImgIndex] = useState(0)
  const currentImg = imageCandidates[imgIndex]
  return (
    <Link
      to={`/services/${s.slug}`}
      className="group flex flex-col rounded-2xl bg-white border border-lightstone overflow-hidden hover:shadow-soft hover:border-terracotta/40 transition"
    >
      <div className="relative aspect-square overflow-hidden bg-warmlinen grid place-items-center">
        {currentImg ? (
          <OptimizedImage
            src={currentImg}
            alt={s.name}
            loading="lazy"
            decoding="async"
            onError={() => setImgIndex((idx) => idx + 1)}
            className="absolute inset-0 w-full h-full object-cover object-center group-hover:scale-[1.08] transition duration-300"
          />
        ) : (
          <Icon className="w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 text-terracotta group-hover:scale-[1.08] transition duration-300" strokeWidth={1.5} />
        )}
      </div>
      <div className="p-3 md:p-4 flex-1 flex flex-col">
        <h2 className="font-heading text-sm md:text-base font-bold text-charcoal line-clamp-2">{s.name}</h2>
        <div className="mt-auto pt-2 flex items-center justify-between">
          <span className="text-xs md:text-sm font-semibold text-charcoal">From {s.pricingFrom}</span>
          <span className="inline-flex items-center gap-1 text-xs md:text-sm font-semibold text-terracotta group-hover:gap-2 transition-all">
            Book <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </div>
    </Link>
  )
}

export default function Services() {
  const [services, setServices] = useState([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')

  useEffect(() => {
    const fetchServices = async () => {
      try {
        const mappedServices = await fetchCatalogServices()
        // Add-ons are only bookable on top of another service.
        setServices(mappedServices.filter(s => !s.isAddon))
      } catch (error) {
        console.error('Failed to fetch catalog services:', error)
      } finally {
        setLoading(false)
      }
    }
    fetchServices()
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return services
    return services.filter(s =>
      s.name.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q) ||
      taglineForService(s.name).toLowerCase().includes(q)
    )
  }, [services, query])

  return (
    <div className="pt-24 sm:pt-28 md:pt-32 pb-20 bg-warmlinen min-h-[60vh]">
      <Seo
        title="All services"
        description="Browse trusted Kynd services in Singapore — home cleaning, office cleaning, wellness at home, beauty services, and pest control. Transparent pricing."
        path="/services"
      />
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="text-center">
          <h1 className="font-heading text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-extrabold tracking-tight text-charcoal">All Kynd services</h1>
          <p className="mt-3 text-sm sm:text-base text-warmgrey max-w-xl mx-auto">
            {loading ? 'Loading services...' : `${services.length} trusted services. Transparent flat pricing. Book a Pro in minutes.`}
          </p>
        </div>

        {!loading && <ServicesSearch value={query} onChange={setQuery} />}
      </div>

      {!loading && (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 mt-8 sm:mt-10">
          {filtered.length === 0 ? (
            <p className="text-center text-sm sm:text-base text-warmgrey">
              No services match “{query}”. Try a different word.
            </p>
          ) : (
            <div className="grid grid-cols-1 min-[380px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4 md:gap-5">
              {filtered.map(s => <ServiceCard key={s.id} s={s} />)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
