import type { Limit, Rec, Report, Row, Sum, View } from '../types'

const DAY = 86_400_000
const WEEK = 7 * DAY

// US$ por milhão de tokens relidos do cache (platform.claude.com/docs, 22/12/2026).
const REREAD: [RegExp, number][] = [
  [/opus-5-[56]/, 0.2],
  [/sonnet-5-[56]/, 0.1],
  [/haiku-5-5/, 0.01],
  [/fable-5-2/, 0.2],
  [/fable-5-1/, 0.25],
  [/fable-5/, 1],
  [/opus-(5|4-[5-8])/, 0.5],
  [/sonnet-5/, 0.2],
  [/sonnet-4/, 0.3],
  [/haiku-4-5/, 0.1],
]
export const reread = (r: Rec) => (r.r * (REREAD.find(([re]) => re.test(r.m))?.[1] ?? 0)) / 1e6

// Em dezembro/2026, 27% das respostas passaram disso e somaram 51% da releitura.
const HEAVY = 300_000

export function parse(text: string): Rec[] {
  const out: Rec[] = []
  for (const line of text.split('\n')) {
    try {
      const r = JSON.parse(line)
      if (typeof r?.t === 'number') out.push(r)
    } catch {
      // linha vazia ou cortada
    }
  }
  return out
}

export const monthKey = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const dayStart = (t: number) => new Date(t).setHours(0, 0, 0, 0)

const SAME = 300_000 // folga entre dois horários de renovação iguais

type Restart = { t: number; key: number; five: number }
const windowKey = (reset: number) => Math.round(reset / 3_600_000)

/** Resets usados no meio da semana: a % cai, mas a data de renovação continua a mesma.
 *  Uma conversa parada também traz % menor; a diferença é que a leitura dela está
 *  atrás no limite de 5 h, e a do reset está à frente de todas. */
export function restarts(recs: Rec[]): Restart[] {
  const found: Restart[] = []
  let top = { t: 0, key: 0, p7: 0, five: 0, p5: 0 }
  for (const r of recs) {
    const reset = Date.parse(r.r7 ?? '')
    const five = Date.parse(r.r5 ?? '')
    if (r.p7 === undefined || r.p5 === undefined || !(reset > r.t) || !(five > 0)) continue
    const key = windowKey(reset)
    const isAhead = five > top.five + SAME || (five >= top.five - SAME && r.p5 > top.p5)
    if (key > top.key) top = { t: r.t, key, p7: r.p7, five, p5: r.p5 }
    else if (key === top.key && isAhead) {
      // Um ponto a menos pode ser só arredondamento.
      const isRestart = r.p7 < top.p7 - 1
      // A resposta pode ter começado antes do reset: a última leitura de antes fica de fora.
      if (isRestart) found.push({ t: Math.max(r.t - r.ms, top.t + 1), key, five })
      top = { t: r.t, key, p7: isRestart ? r.p7 : Math.max(top.p7, r.p7), five, p5: r.p5 }
    } else if (key === top.key && r.p7 === top.p7) top.t = r.t
  }
  return found
}

/** Sem as leituras de antes do reset que uma conversa parada trouxe depois dele. */
function current(recs: Rec[], resets: Restart[]): Rec[] {
  if (resets.length === 0) return recs
  return recs.map(r => {
    const isOld = resets.some(x => r.t > x.t && windowKey(Date.parse(r.r7 ?? '')) === x.key && Date.parse(r.r5 ?? '') < x.five - SAME)
    return isOld ? { ...r, p5: undefined, r5: undefined, p7: undefined, r7: undefined } : r
  })
}

/** Quanto o limite semanal subiu em cada leitura. Uma conversa parada pode trazer
 *  leitura velha, por isso só conta o que passa do maior valor já visto na janela. */
export function weeklySteps(recs: Rec[], resets: Restart[] = []): { t: number; up: number }[] {
  const top = new Map<string, number>()
  const steps: { t: number; up: number }[] = []
  for (const r of recs) {
    if (r.p7 === undefined || !r.r7) continue
    const reset = Date.parse(r.r7)
    if (!(reset > r.t)) continue
    const key = `${windowKey(reset)}/${resets.filter(x => x.t < r.t).length}`
    const before = top.get(key) ?? 0
    if (r.p7 > before) {
      steps.push({ t: r.t, up: r.p7 - before })
      top.set(key, r.p7)
    }
  }
  return steps
}

/** Horas de relógio: conversas em paralelo contam uma vez só. */
export function busy(recs: Rec[], from: number, to: number): number {
  const spans = recs
    .filter(r => r.a === undefined && r.t > from && r.t - r.ms < to)
    .map(r => [Math.max(from, r.t - r.ms), Math.min(to, r.t)] as const)
    .sort((x, y) => x[0] - y[0])
  let total = 0
  let end = 0
  for (const [a, b] of spans) {
    total += Math.max(0, b - Math.max(a, end))
    end = Math.max(end, b)
  }
  return total
}

export function sum(recs: Rec[], steps: { t: number; up: number }[], from: number, to: number): Sum {
  const s: Sum = { input: 0, cached: 0, output: 0, cost: 0, ms: busy(recs, from, to), turns: 0, reread: 0, weekly: 0, models: [] }
  const models = new Map<string, number>()
  for (const r of recs) {
    if (r.t < from || r.t >= to) continue
    s.input += r.i + r.w
    s.cached += r.r
    s.output += r.o
    s.cost += r.c
    s.reread += reread(r)
    if (r.a === undefined) s.turns += 1
    if (r.m) models.set(r.m, (models.get(r.m) ?? 0) + r.o)
  }
  for (const x of steps) if (x.t >= from && x.t < to) s.weekly += x.up
  s.models = [...models]
    .sort((a, b) => b[1] - a[1])
    .map(([name, output]) => ({ name, output, share: s.output > 0 ? output / s.output : 0 }))
  return s
}

/** A janela mais nova que ainda não renovou e, nela, a maior leitura. */
export function limit(recs: Rec[], now: number, percent: (r: Rec) => number | undefined, resets: (r: Rec) => string | undefined): Limit {
  let found = null as Limit
  for (const r of recs) {
    const p = percent(r)
    const at = Date.parse(resets(r) ?? '')
    if (p === undefined || !(at > now)) continue
    if (found === null || at > found.resetsAt + 1_800_000) found = { percent: p, resetsAt: at }
    else if (Math.abs(at - found.resetsAt) <= 1_800_000) found = { percent: Math.max(found.percent, p), resetsAt: found.resetsAt }
  }
  return found
}

const NO_PROJECT = 'No folder'

function report(recs: Rec[], steps: { t: number; up: number }[], from: number, to: number): Report {
  // Sem conversa: só leitura do limite.
  const inside = recs.filter(r => r.s !== '' && r.t >= from && r.t < to)
  // O nome mais novo da conversa vale para ela toda.
  const names = new Map<string, string>()
  const folders = new Map<string, string>()
  for (const r of recs) {
    if (r.n) names.set(r.s, r.n)
    if (r.d) folders.set(r.s, r.d)
  }
  const group = (keyOf: (r: Rec) => string, name: (key: string) => string): Row[] => {
    const parts = new Map<string, Rec[]>()
    for (const r of inside) {
      const list = parts.get(keyOf(r))
      if (list) list.push(r)
      else parts.set(keyOf(r), [r])
    }
    return [...parts]
      .map(([key, list]) => {
        const s = sum(list, [], from, to)
        return { key, name: name(key), cost: s.cost, output: s.output, ms: s.ms, reread: s.reread, weekly: 0 }
      })
      .sort((a, b) => b.cost - a.cost)
  }
  const days: Row[] = []
  for (let day = dayStart(to - 1); day >= dayStart(from); day = dayStart(day - DAY / 2)) {
    const s = sum(recs, steps, Math.max(from, day), Math.min(to, dayStart(day + DAY * 1.5)))
    if (s.turns > 0 || s.output > 0) days.push({ key: String(day), name: date(day), cost: s.cost, output: s.output, ms: s.ms, reread: s.reread, weekly: s.weekly })
  }
  return {
    sum: sum(recs, steps, from, to),
    days,
    projects: group(r => r.d ?? folders.get(r.s) ?? NO_PROJECT, key => key),
    chats: group(r => r.s, key => names.get(key) ?? `Chat ${key.slice(0, 8)}`),
  }
}

/** Que parte do custo foi reler a conversa. */
export const rereadShare = (s: { cost: number; reread: number }) => (s.cost > 0 ? Math.min(1, s.reread / s.cost) : 0)

function context(recs: Rec[], session: string): View['context'] {
  const mine = recs.filter(r => r.s === session && r.a === undefined).slice(-5)
  const tokens = mine[mine.length - 1]?.x
  if (tokens === undefined) return null
  return { tokens, perReply: mine.reduce((n, r) => n + reread(r), 0) / mine.length, isHeavy: tokens >= HEAVY }
}

export function build(all: Rec[], now: number, session: string): Omit<View, 'window'> {
  const sorted = [...all].sort((a, b) => a.t - b.t)
  const resets = restarts(sorted)
  const recs = current(sorted, resets)
  const steps = weeklySteps(recs, resets)
  // Depois de um reset, só vale o que foi lido dele em diante.
  const since = resets[resets.length - 1]?.t ?? 0
  const live = recs.filter(r => r.t > since)
  const seven = limit(live, now, r => r.p7, r => r.r7)
  let weekFrom = now - WEEK
  if (seven !== null) weekFrom = seven.resetsAt - WEEK
  else {
    // Já renovou e ainda não houve resposta nova: a semana começa no último reset.
    const last = recs.reduce((m, r) => Math.max(m, Date.parse(r.r7 ?? '') || 0), 0)
    if (last > 0) weekFrom = last + Math.floor((now - last) / WEEK) * WEEK
  }
  // Um reset usado no meio da semana começa outra: é dele em diante que a % conta.
  const starts = [weekFrom - WEEK, weekFrom, ...resets.map(x => x.t).filter(t => t > weekFrom - WEEK)].sort((a, b) => a - b)
  weekFrom = starts[starts.length - 1] ?? weekFrom
  const lastFrom = starts[starts.length - 2] ?? weekFrom - WEEK
  const d = new Date(now)
  const end = now + 1
  const week = report(recs, steps, weekFrom, end)
  const mine = week.chats.find(x => x.key === session)?.cost ?? 0
  return {
    share: week.sum.cost > 0 ? (mine / week.sum.cost) * 100 : null,
    chat: sum(recs.filter(r => r.s === session), [], 0, end),
    context: context(recs, session),
    day: report(recs, steps, dayStart(now), end),
    week,
    last: report(recs, steps, lastFrom, weekFrom),
    month: report(recs, steps, new Date(d.getFullYear(), d.getMonth(), 1).getTime(), end),
    five: limit(live, now, r => r.p5, r => r.r5),
    seven,
    rebuiltTo: recs.reduce<number | null>((m, r) => (r.h && r.s !== '' ? r.t : m), null),
  }
}

export const tokens = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n)
export const usd = (n: number) => `$${n.toFixed(2)}`
export const pct = (n: number) => `${+n.toFixed(1)}%`
export const time = (ms: number) => {
  const min = Math.round(ms / 60_000)
  if (min < 1) return `${Math.round(ms / 1000)}s`
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`
}
/** claude-opus-5-6 → Opus 5.6 */
export const model = (id: string) => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(id)
  return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id
}
const two = (n: number) => String(n).padStart(2, '0')
export function date(t: number) {
  const d = new Date(t)
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${two(d.getDate())}/${two(d.getMonth() + 1)}`
}
export function clock(t: number) {
  const d = new Date(t)
  return `${two(d.getHours())}:${two(d.getMinutes())}`
}
