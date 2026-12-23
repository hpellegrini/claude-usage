export type Ring = { label: string; percent: number | null; isNeutral?: true }

// A imagem não enxerga o tema do app: segue o do sistema.
const STYLE =
  "text{font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif}.n{font-weight:600;fill:#1f1e1d}.l{font-size:12px;fill:#87867f}.t{stroke:#1f1e1d;stroke-opacity:.14}.ok{stroke:#3b7ddd}.warn{stroke:#c98a1b}.bad{stroke:#d64545}.own{stroke:#8b57c9}@media (prefers-color-scheme:dark){.n{fill:#ecebe6}.t{stroke:#fff;stroke-opacity:.18}.ok{stroke:#5a9bf0}.warn{stroke:#e3a03d}.bad{stroke:#ef6a5a}.own{stroke:#b48af2}}"

const BIG = { size: 38, r: 16, stroke: 3.5, font: 10, font3: 8.5, gap: 18 }
// A altura dos botões da linha: menor que isso não encolhe a faixa.
const SMALL = { size: 28, r: 12.2, stroke: 3, font: 8.5, font3: 7, gap: 14 }
// Largura do nome: aproximada, porque a imagem não mede texto.
const labelWidth = (s: string) => s.length * 7.4 + 2

/** As rodinhas: a volta preenchida é a %, com o número dentro e o nome ao lado. */
export function ringsSvg(rings: Ring[], isSmall = false): { source: string; width: number; height: number } {
  const { size, r, stroke, font, font3, gap } = isSmall ? SMALL : BIG
  const around = 2 * Math.PI * r
  const c = size / 2
  let next = 0
  const body = rings
    .map(({ label, percent, isNeutral }) => {
      const x = next
      next += size + 5 + Math.ceil(labelWidth(label)) + gap
      const p = percent === null ? 0 : Math.max(0, Math.min(100, percent))
      // Uma fatia não é limite: cor própria, e nunca a de alerta.
      const tone = isNeutral ? 'own' : p >= 90 ? 'bad' : p >= 70 ? 'warn' : 'ok'
      const arc =
        p > 0
          ? `<circle class="${tone}" cx="${x + c}" cy="${c}" r="${r}" fill="none" stroke-width="${stroke}" stroke-linecap="${p < 100 ? 'round' : 'butt'}" stroke-dasharray="${((around * p) / 100).toFixed(2)} ${around.toFixed(2)}" transform="rotate(-90 ${x + c} ${c})"/>`
          : ''
      const text = percent === null ? '—' : `${Math.round(percent)}%`
      return `<circle class="t" cx="${x + c}" cy="${c}" r="${r}" fill="none" stroke-width="${stroke}"/>${arc}<text class="n" style="font-size:${text.length > 3 ? font3 : font}px" x="${x + c}" y="${c + font * 0.35}" text-anchor="middle">${text}</text><text class="l" x="${x + size + 5}" y="${c + 4}">${label}</text>`
    })
    .join('')
  const width = Math.max(1, next - gap)
  return { source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${size}" viewBox="0 0 ${width} ${size}"><style>${STYLE}</style>${body}</svg>`, width, height: size }
}
