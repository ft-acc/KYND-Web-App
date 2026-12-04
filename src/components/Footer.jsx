import { Link } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import { useServices } from '../context/ServicesContext'
import { API_BASE } from '../lib/api'
import { SITE_URL } from '../lib/site'
import KyndWordmark from './KyndWordmark'

export default function Footer() {
  const { services } = useServices()
  const [cities, setCities] = useState([])

  // Services grouped under their catalog category, in first-seen order, so
  // the sitemap reads "Home Cleaning > its services" rather than one flat
  // wall of names.
  const servicesByCategory = useMemo(() => {
    const groups = new Map()
    for (const s of services) {
      const key = s.category || 'Other services'
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(s)
    }
    return [...groups.entries()]
  }, [services])

  useEffect(() => {
    const fetchCities = async () => {
      try {
        const response = await fetch(`${API_BASE}/cities`)
        if (!response.ok) throw new Error('Failed to fetch cities')
        const result = await response.json()
        const data = result.data || []
        const transformedCities = data.map(city => ({
          id: city.id,
          slug: city.cityName.toLowerCase().replace(/\s+/g, '-'),
          name: city.cityName,
        }))
        setCities(transformedCities)
      } catch (error) {
        console.error('Error fetching cities:', error)
      }
    }

    fetchCities()
  }, [])

  return (
    <footer className="bg-warmlinen md:pb-8">
      <div className="max-w-5xl mx-auto md:px-4">
        <div className="bg-charcoal text-lightstone md:rounded-[2rem] shadow-[0_20px_50px_-20px_rgba(26,20,16,0.4)]">
          {/* Extra bottom padding on mobile so the fixed tab bar never covers the footer */}
          <div className="px-5 sm:px-6 md:px-10 pt-10 sm:pt-12 md:pt-14 pb-[calc(3.5rem_+_84px_+_var(--safe-bottom))] md:pb-12">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-8 text-sm">
          <div className="sm:col-span-2">
            <div className="flex items-center gap-0">
              <KyndWordmark variant="white" className="text-3xl" />
            </div>
            <p className="mt-3 text-warmgrey max-w-xs">
              Trusted help for life's moments. Download the app and book your first service today.
            </p>
            <p className="mt-4 text-warmgrey">
              Reach us:<br />
              <a className="text-white hover:underline" href="mailto:help@kynd.sg">help@kynd.sg</a><br />
              Careers: <a className="text-white hover:underline" href="mailto:careers@kynd.sg">careers@kynd.sg</a>
            </p>
          </div>

          <div>
            <h4 className="text-white font-semibold mb-3">Support</h4>
            <ul className="space-y-2 text-warmgrey">
              <li><Link to="/support" className="hover:text-white">Contact Us</Link></li>
              <li><Link to="/frequently-asked-questions" className="hover:text-white">FAQs</Link></li>
              <li><Link to="/delete-account" className="hover:text-white">Delete Account</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="text-white font-semibold mb-3">Company</h4>
            <ul className="space-y-2 text-warmgrey">
              <li><Link to="/about" className="hover:text-white">About Us</Link></li>
              <li><a href="mailto:careers@kynd.sg?subject=Become%20a%20Kynd%20Field%20Agent" className="hover:text-white">Become a Field Agent</a></li>
              <li><a href="mailto:careers@kynd.sg?subject=Become%20a%20Kynd%20Partner" className="hover:text-white">Become a Partner / Service Provider</a></li>
              <li><Link to="/support" className="hover:text-white">Request Kynd in your locality</Link></li>
            </ul>
          </div>

          <div>
            <h4 className="text-white font-semibold mb-3">Legal</h4>
            <ul className="space-y-2 text-warmgrey">
              <li><Link to="/tnc" className="hover:text-white">Terms & Conditions</Link></li>
              <li><Link to="/privacy-policy" className="hover:text-white">Privacy Policy</Link></li>
              <li><Link to="/cancellation-policy" className="hover:text-white">Cancellation Policy</Link></li>
              <li><Link to="/credits" className="hover:text-white">Photo Credits</Link></li>
            </ul>
          </div>
        </div>

        {/* CSS columns balance the total height; a long list is allowed to
            split across columns (heading stays glued to its first items so
            it never dangles at a column bottom). */}
        <div className="mt-12 pt-8 border-t border-white/10 hidden md:block text-sm">
          <div className="columns-3 xl:columns-4 gap-10">
            {servicesByCategory.map(([category, list]) => (
              <div key={category} className="mb-8">
                <h4 className="text-white font-semibold mb-3 break-after-avoid">{category}</h4>
                <ul className="space-y-1.5 text-warmgrey">
                  {list.map(s => (
                    <li key={s.id} className="break-inside-avoid">
                      <Link to={`/services/${s.slug}`} className="hover:text-white">{s.name}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="mb-8">
              <h4 className="text-white font-semibold mb-3 break-after-avoid">All cities</h4>
              <ul className="space-y-1.5 text-warmgrey">
                {cities.map(c => (
                  <li key={c.slug} className="break-inside-avoid">
                    <Link to={`/cities/${c.slug}`} className="hover:text-white">{c.name}</Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-white/10 flex flex-wrap items-center justify-between gap-4 text-xs text-warmgrey">
          <div>
            Kynd © {new Date().getFullYear()} ·{' '}
            <a className="hover:text-white" href={SITE_URL}>
              {SITE_URL.replace(/^https?:\/\//, '')}
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <a href="/vendor/" className="hover:text-white">Partner / Service Provider Portal</a>
            <a href="/provider/" className="hover:text-white">Field Agent Portal</a>
          </div>
        </div>
          </div>
        </div>
      </div>
    </footer>
  )
}
