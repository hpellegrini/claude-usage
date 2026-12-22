import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Limit, Period, Rec, Row, View } from '../types'
import { ringsSvg } from './rings'
import type { Ring } from './rings'
import { build, clock, date, model, monthKey, parse, pct, rereadShare, time, tokens, usd } from './usage'

const PANE = 'uso-claude'
const view = atom({ plugin: 'uso-claude', key: 'view' } as const, null, { shape: 'view-6' })
const period = atom({ plugin: 'uso-claude', key: 'period' } as const, 'day')
const compact = atom({ plugin: 'uso-claude', key: 'compact' } as const, false)

// Se o painel estava aberto, para reabri-lo quando o plugin recarrega. Some ao fechar o app.
const isOpen = atom({ plugin: 'uso-claude', key: 'isOpen' } as const, false)

const TABS: [Period, string][] = [['chat', 'Chat'], ['day', 'Today'], ['week', 'Week'], ['last', 'Last week'], ['month', 'Month']]
type Tone = 'error' | 'warning'
const tone = (l: { percent: number | null } | null): Tone | undefined => (l === null || l.percent === null || l.percent < 70 ? undefined : l.percent >= 90 ? 'error' : 'warning')
const CHUNK = 4 * 1024 * 1024

const folder = async ($: EngineInterface) =>
  `${(await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${await $.env.get('HOME')}/.claude`}/uso-claude`

// $.fs.read lê até 4 MiB por vez.
async function readAll($: EngineInterface, file: string): Promise<string> {
  if (!(await $.fs.exists(file))) return ''
  const { size } = await $.fs.stat(file)
  let text = ''
  for (let offset = 0; offset < size; offset += CHUNK) text += await $.fs.read(file, { offset, length: CHUNK })
  return text
}

async function refresh($: EngineInterface) {
  const now = await $.clock.now()
  const dir = await folder($)
  // O mês anterior entra porque a semana pode começar nele.
  const d = new Date(now)
  const before = new Date(d.getFullYear(), d.getMonth(), 0).getTime()
  const texts = await Promise.all([before, now].flatMap(t => ['.import.jsonl', '.jsonl'].map(end => readAll($, `${dir}/${monthKey(t)}${end}`))))
  const recs = texts.flatMap(parse).sort((x, y) => x.t - y.t)
  const session = await $.session.id()
  // A conversa aberta sempre relê o nome (pode ter sido renomeada); as outras, só se nenhum registro o trouxe.
  const last = new Map<string, Rec>()
  const named = new Set<string>()
  for (const r of recs) {
    last.set(r.s, r)
    if (r.n) named.add(r.s)
  }
  for (const [id, r] of last) {
    if (id !== session && named.has(id)) continue
    const n = await chatName($, id).catch(() => undefined)
    if (n) r.n = n
  }
  // `summary` conta aqui mesmo, sem chamar o servidor.
  const broken = (await $.session.usage({ breakdown: 'summary' }).catch(() => undefined))?.context.breakdown
  const next: View = { ...build(recs, now, session), window: broken?.rawMaxTokens ?? null }
  await update($, view, () => next)
}

async function project($: EngineInterface): Promise<string | undefined> {
  const path = (await $.session.repo().catch(() => null))?.root ?? (await $.session.cwd())
  // Conversa sem pasta: o app cria uma temporária.
  if (path.includes('/scratch-workspaces/')) return undefined
  return path.replace(/\/+$/, '').split('/').pop()
}

// O nome da barra lateral, regravado sempre perto do fim do arquivo da conversa.
async function chatName($: EngineInterface, session: string): Promise<string | undefined> {
  const root = (await folder($)).replace(/\/uso-claude$/, '/projects')
  const ran = await $.process.run(
    ['/bin/sh', '-c', 'for f in "$1"/*/"$2".jsonl; do tail -c 2000000 "$f" | grep -E \'"type":"(custom|ai)-title"\'; done', 'sh', root, session],
  )
  let ai: string | undefined
  let custom: string | undefined
  for (const line of ran.stdout.split('\n')) {
    try {
      const x = JSON.parse(line)
      if (x.type === 'custom-title') custom = x.customTitle
      if (x.type === 'ai-title') ai = x.aiTitle
    } catch {
      // linha cortada pelo tail
    }
  }
  return custom || ai || undefined
}

async function append($: EngineInterface, rec: Rec) {
  const dir = await folder($)
  // Uma linha por escrita, com >>: conversas em paralelo não se sobrescrevem.
  const ran = await $.process.run(
    ['/bin/sh', '-c', 'mkdir -p "$1" && cat >> "$2"', 'sh', dir, `${dir}/${monthKey(rec.t)}.jsonl`],
    { stdin: `${JSON.stringify(rec)}\n` },
  )
  if (ran.exitCode !== 0) throw new Error(ran.stderr)
}

async function openPane($: EngineInterface) {
  await update($, isOpen, () => true)
  await $.ui.open({ id: PANE, title: 'Claude usage' })
}

async function pick($: EngineInterface, p: Period) {
  await update($, period, () => p)
  await $.store.set('period', p)
}

export const register: Register = on => {
  // Custo acumulado da conversa já registrado; a diferença é o custo da resposta.
  let base: { session: string; usd: number } | null = null
  // Tempo parado numa pergunta ao usuário, descontado do tempo de trabalho.
  let waited = 0

  on('session.start', async ($, e, next) => {
    const done = await next(e)
    const saved = await $.store.get('period')
    if (saved === 'chat' || saved === 'day' || saved === 'week' || saved === 'last' || saved === 'month') await update($, period, () => saved)
    const small = (await $.store.get('compact')) === true
    await update($, compact, () => small)
    await refresh($).catch(() => undefined)
    // Uma atualização do plugin não pode fechar o painel de quem está olhando.
    // Pede de novo mesmo se constar aberto: a janela do app pode tê-lo perdido, e abrir duas vezes não duplica.
    if (await read($, isOpen)) await openPane($).catch(() => undefined)
    // As outras conversas gravam no mesmo arquivo.
    $.clock.every(60_000, () => refresh($).catch(() => undefined))
    return done
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (e.origin.kind !== 'unload') await update($, isOpen, () => false)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      waited = 0
      const session = await $.session.id()
      if (base?.session !== session) base = { session, usd: (await $.session.usage()).cost?.usd ?? 0 }
    }
    return next(e)
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const from = await $.clock.now()
    try {
      return await next(e)
    } finally {
      waited += (await $.clock.now()) - from
    }
  })

  on('turn.complete', async ($, e, next) => {
    try {
      const [usage, session, t] = await Promise.all([$.session.usage(), $.session.id(), $.clock.now()])
      const total = usage.cost?.usd ?? 0
      const known = base?.session === session ? base.usd : total
      base = { session, usd: total }
      const u = e.usage
      const five = usage.rateLimits.find(x => x.kind === 'five_hour')
      const seven = usage.rateLimits.find(x => x.kind === 'seven_day')
      const main = e.agentId === undefined
      const [d, n] = await Promise.all([
        project($).catch(() => undefined),
        main ? chatName($, session).catch(() => undefined) : undefined,
      ])
      await append($, {
        t,
        ms: Math.max(0, e.durationMs - (main ? waited : 0)),
        ...(main && waited > 0 ? { q: waited } : {}),
        s: session,
        ...(main ? {} : { a: e.agentId }),
        ...(d ? { d } : {}),
        ...(n ? { n } : {}),
        m: u?.model ?? '',
        i: u?.input_tokens ?? 0,
        o: u?.output_tokens ?? 0,
        w: u?.cache_creation_input_tokens ?? 0,
        r: u?.cache_read_input_tokens ?? 0,
        // Menor que o conhecido: o contador da conversa recomeçou.
        c: +(total >= known ? total - known : total).toFixed(6),
        ...(usage.context.tokens === undefined ? {} : { x: usage.context.tokens }),
        ...(five ? { p5: five.percentUsed, r5: five.resetsAt } : {}),
        ...(seven ? { p7: seven.percentUsed, r7: seven.resetsAt } : {}),
      })
      await refresh($)
      $.ui.status(undefined)
    } catch {
      $.ui.status('usage: could not save this reply')
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const v = await read($, view)
    if (e.props.hasSurvey) return next(e)
    // Divide o espaço com outras janelas, como a do ponytail.
    const below = await next(e).catch(() => undefined)
    const { Box, Button, Text } = $.ui.resolve(e)
    // Logo depois de uma atualização, enquanto refaz as contas: a faixa segue no lugar.
    if (v === null) return <Box flexDirection="column"><Text dimColor>Claude usage: updating…</Text>{below}</Box>
    // Month só existe no painel; escolhido lá, a faixa fica na semana.
    const chosen = await read($, period)
    const which = chosen === 'month' ? 'week' : chosen
    const small = await read($, compact)
    const s = which === 'chat' ? v.chat : v[which].sum
    const fold = async () => {
      await update($, compact, x => !x)
      await $.store.set('compact', !small)
    }
    const open = () => openPane($)
    // Depois de reabrir a conversa, a % só volta na próxima resposta: até lá, vale o último tamanho gravado.
    const live = (await $.session.usage().catch(() => undefined))?.context
    const size = live?.tokens ?? v.context?.tokens
    const room = v.window ?? live?.window
    const full = size !== undefined && room ? (size / room) * 100 : null
    const rings: Ring[] = [
      { label: 'context', percent: full },
      { label: '5h', percent: v.five?.percent ?? null },
      { label: 'week', percent: v.seven?.percent ?? null },
    ]
    // No modo compacto, também a parte desta conversa no custo da semana.
    const shown: Ring[] = small ? [...rings, { label: 'chat', percent: v.share, isNeutral: true }] : rings
    let wheel = null
    if (e.surface === 'desktop') {
      const { Svg } = $.ui.resolve(e)
      wheel = <Svg {...ringsSvg(shown, small)} alt={shown.map(r => `${r.label} ${r.percent === null ? '—' : pct(r.percent)}`).join(', ')} />
    }
    const cells: { k: string; v: string; tone?: Tone }[] = [
      // Onde não há desenho, os três viram colunas.
      ...(wheel ? [] : rings.map(r => ({ k: r.label, v: r.percent === null ? '—' : pct(r.percent), tone: tone(r) }))),
      { k: 'cost', v: usd(s.cost) },
      { k: 'in', v: tokens(s.input) },
      { k: 'reread', v: `${Math.round(rereadShare(s) * 100)}%` },
      { k: 'out', v: tokens(s.output) },
      { k: 'model', v: s.models[0] ? model(s.models[0].name) : '—' },
      { k: 'time', v: time(s.ms) },
    ]
    // No compacto, a rodinha amarela já avisa.
    const heavy = v.context?.isHeavy && !small ? (
      <Text color="warning">
        Heavy chat: {tokens(v.context.tokens)} context, ~{usd(v.context.perReply)} per reply just to reread. /compact, or start a new chat.
      </Text>
    ) : null
    const bar = small ? (
      <Box flexDirection="row" alignItems="center" gap={2}>
        {wheel ?? <Text bold color={tone(v.seven)}>{v.seven ? pct(v.seven.percent) : '—'} week</Text>}
        <Text dimColor>today {usd(v.day.sum.cost)} · {time(v.day.sum.ms)}</Text>
        <Box flexGrow={1} />
        <Button key="all" plain label="All usage" onPress={open} />
        <Button key="fold" plain label="More" onPress={fold} />
      </Box>
    ) : (
      <Box flexDirection="column" gap={e.surface === 'terminal' ? 0 : 1}>
        <Box flexDirection="row" alignItems="center" gap={1}>
          {TABS.filter(([p]) => p !== 'month').map(([p, label]) => (
            <Button key={`tab-${p}`} label={label} {...(p === which ? { variant: 'primary' as const } : { plain: true as const })} onPress={() => pick($, p)} />
          ))}
          <Box flexGrow={1} />
          {wheel}
          {wheel && <Box flexGrow={1} />}
          <Button key="all" plain label="All usage" onPress={open} />
          <Button key="fold" plain label="Less" onPress={fold} />
        </Box>
        <Box flexDirection="row" gap={2}>
          {cells.map(c => (
            <Box key={c.k} flexDirection="column" flexGrow={1}>
              <Text dimColor>{c.k}</Text>
              <Text bold color={c.tone}>{c.v}</Text>
            </Box>
          ))}
        </Box>
      </Box>
    )
    const mine = heavy ? <Box flexDirection="column" gap={e.surface === 'terminal' ? 0 : 1}>{bar}{heavy}</Box> : bar
    // Sem espaço entre elas: o que vem de baixo pode ser vazio, e o espaço sobraria.
    return below ? <Box flexDirection="column">{mine}{below}</Box> : mine
  })

  // Tudo: todas as conversas e projetos.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const v = await read($, view)
    if (v === null) return <Text dimColor>Updating…</Text>
    const chosen = await read($, period)
    const which = chosen === 'chat' ? 'week' : chosen
    const r = v[which]
    const thin = e.surface === 'terminal' ? 1 : 0.3
    const bar = (share: number, color: Tone | 'suggestion') => (
      <Box width="100%" height={thin} backgroundColor={e.surface === 'terminal' ? 'userMessageBackground' : 'promptBorder'}>
        <Box width={`${Math.max(1, Math.min(100, Math.round(share * 100)))}%`} height={thin} backgroundColor={color} />
      </Box>
    )
    const cap = (name: string, l: Limit) => (
      <Box key={name} flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold>{name} {l ? pct(l.percent) : '—'}</Text>
          <Text dimColor>{l ? `resets ${date(l.resetsAt)} ${clock(l.resetsAt)}` : 'no reading'}</Text>
        </Box>
        {bar((l?.percent ?? 0) / 100, tone(l) ?? 'suggestion')}
      </Box>
    )
    // Largura fixa: os números ficam na mesma coluna em todas as linhas e listas.
    const cols = (cells: string[], isHead = false) => (
      <Box flexDirection="row" flexShrink={0} gap={1}>
        {cells.map((c, i) => (
          <Box key={String(i)} width={8} flexShrink={0} justifyContent="flex-end">
            <Text dimColor={isHead || c === '—'}>{c}</Text>
          </Box>
        ))}
      </Box>
    )
    const list = (title: string, rows: Row[], max: number, first: string, value: (x: Row) => string) => {
      const top = Math.max(...rows.map(x => x.cost), 0.000001)
      return (
        <Box key={title} flexDirection="column" gap={e.surface === 'terminal' ? 0 : 1}>
          <Box flexDirection="row" justifyContent="space-between" gap={2}>
            <Text bold>{title}</Text>
            {cols([first, 'cost', 'out', 'time'], true)}
          </Box>
          {rows.slice(0, max).map(x => (
            <Box key={x.key} flexDirection="column">
              <Box flexDirection="row" justifyContent="space-between" gap={2}>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text wrap="truncate-end">{x.name}</Text>
                </Box>
                {cols([value(x), usd(x.cost), tokens(x.output), time(x.ms)])}
              </Box>
              {bar(x.cost / top, 'suggestion')}
            </Box>
          ))}
          {rows.length > max && <Text dimColor>+{rows.length - max} more</Text>}
        </Box>
      )
    }
    const again = (x: Row) => `${Math.round(rereadShare(x) * 100)}%`
    return (
      <Box flexDirection="column" gap={e.surface === 'terminal' ? 1 : 2}>
        {cap('5h', v.five)}
        {cap('Week', v.seven)}
        <Box flexDirection="row" gap={1}>
          {TABS.filter(([p]) => p !== 'chat').map(([p, label]) => (
            <Button key={`all-${p}`} label={label} {...(p === which ? { variant: 'primary' as const } : { plain: true as const })} onPress={() => pick($, p)} />
          ))}
        </Box>
        <Box flexDirection="column">
          <Text bold>{usd(r.sum.cost)} · {time(r.sum.ms)} · {r.sum.turns} replies{which === 'last' && r.sum.weekly > 0 ? ` · ${pct(r.sum.weekly)} of limit` : ''}</Text>
          <Text dimColor>{tokens(r.sum.input)} in · {tokens(r.sum.cached)} cached · {tokens(r.sum.output)} out</Text>
          <Text dimColor>{usd(r.sum.reread)} rereading chats ({Math.round(rereadShare(r.sum) * 100)}% of cost)</Text>
          <Text dimColor>{r.sum.models.map(m => `${model(m.name)} ${Math.round(m.share * 100)}%`).join(' · ')}</Text>
        </Box>
        {which !== 'day' && list('By day', r.days, 31, 'limit', x => (x.weekly >= 0.5 ? `+${Math.round(x.weekly)}%` : '—'))}
        {v.rebuiltTo !== null && <Text dimColor>Up to {date(v.rebuiltTo)} {clock(v.rebuiltTo)}: rebuilt from saved chats, cost ~9% low.</Text>}
        {list('By project', r.projects, 10, 'reread', again)}
        {list('By chat', r.chats, 15, 'reread', again)}
      </Box>
    )
  })
}
