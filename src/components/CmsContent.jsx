export default function CmsContent({ body = '' }) {
  const blocks = body
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)

  return (
    <div className="space-y-4">
      {blocks.map((block, i) => {
        if (block.startsWith('## ')) {
          return (
            <h2 key={i} className="pt-4 font-heading text-lg font-bold text-charcoal">
              {block.slice(3).trim()}
            </h2>
          )
        }
        const lines = block.split('\n')
        if (lines.every((l) => /^[-•*]\s+/.test(l.trim()))) {
          return (
            <ul key={i} className="list-disc pl-5 space-y-1.5 text-sm text-charcoal leading-relaxed">
              {lines.map((l, j) => (
                <li key={j}>{l.trim().replace(/^[-•*]\s+/, '')}</li>
              ))}
            </ul>
          )
        }
        return (
          <p key={i} className="text-sm text-charcoal leading-relaxed whitespace-pre-line">
            {block}
          </p>
        )
      })}
    </div>
  )
}
