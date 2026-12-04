
export default function PageHero({ title, subtitle, children }) {
  return (
    <section className="pt-24 sm:pt-28 md:pt-32 pb-8 sm:pb-12 bg-warmlinen">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 text-center">
        <h1 className="font-heading text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-extrabold tracking-tight text-charcoal leading-tight">{title}</h1>
        {subtitle && <p className="mt-3 text-sm sm:text-base text-warmgrey leading-relaxed">{subtitle}</p>}
        {children}
      </div>
    </section>
  )
}
