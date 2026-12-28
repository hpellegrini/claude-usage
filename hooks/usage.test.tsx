import { expect, test } from 'claude-code/testing'
import type { Rec } from '../types'
import { ringsSvg } from './rings'
import { build, model, rereadShare, time, tokens } from './usage'

const at = (d: number, h: number, m = 0, mo = 11) => new Date(2026, mo, d, h, m).getTime()
const rec = (t: number, x: Partial<Rec> = {}): Rec => ({ t, ms: 60_000, s: 'a', m: 'claude-opus-5-6', i: 1, o: 100, w: 10, r: 1000, c: 1, ...x })
const reset = new Date(2026, 11, 29, 6).toISOString()
const old = new Date(2026, 11, 22, 6).toISOString()

test('separa dia, semana e mês; a semana começa no reset', () => {
  const v = build([
    rec(at(22, 5), { p7: 91, r7: old }),
    rec(at(22, 12), { p7: 4, r7: reset }),
    rec(at(23, 12), { p7: 10, r7: reset }),
    rec(at(23, 13), { p7: 4, r7: reset }), // leitura velha de conversa parada
  ], at(23, 14), 'a')
  expect(v.seven?.percent).toBe(10)
  expect(v.seven?.resetsAt).toBe(at(29, 6))
  expect(v.week.sum.turns).toBe(3)
  expect(v.week.sum.weekly).toBe(10)
  expect(v.day.sum.turns).toBe(2)
  expect(v.day.sum.weekly).toBe(6)
  expect(v.month.sum.turns).toBe(4)
  expect(v.month.days.map(d => d.name).join()).toBe('Wed 23/12,Tue 22/12')
})
test('depois do reset, sem leitura nova, não inventa porcentagem', () => {
  const v = build([rec(at(22, 5), { p7: 91, r7: old })], at(22, 8), 'a')
  expect(v.seven).toBe(null)
  expect(v.week.sum.turns).toBe(0)
})
test('reset usado no meio da semana: a % recomeça, com a mesma data de renovação', () => {
  const five = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString()
  const before = [
    rec(at(22, 12), { p7: 20, r7: reset, p5: 10, r5: five(22, 17), c: 4 }),
    rec(at(24, 21, 35), { p7: 46, r7: reset, p5: 69, r5: five(25, 2, 30), c: 5 }),
  ]
  const after = [
    rec(at(24, 21, 51), { ms: 1_800_000, p7: 0, r7: reset, p5: 0, r5: five(25, 2, 50) }),
    rec(at(24, 21, 55), { s: 'b', p7: 46, r7: reset, p5: 69, r5: five(25, 2, 30) }), // leitura velha de conversa parada
    rec(at(24, 23), { p7: 3, r7: reset, p5: 9, r5: five(25, 2, 50) }),
  ]
  const v = build([...before, ...after], at(24, 23, 30), 'a')
  expect(v.seven?.percent).toBe(3)
  expect(v.five?.percent).toBe(9)
  expect(v.week.sum.weekly).toBe(3)
  expect(v.week.sum.cost).toBe(3)
  expect(v.last.sum.weekly).toBe(46)
  expect(v.last.sum.cost).toBe(9)
  // Na renovação normal seguinte, a semana anterior é a que começou no reset.
  const next = build([...before, ...after], at(29, 8), 'a')
  expect(next.seven).toBe(null)
  expect(next.week.sum.turns).toBe(0)
  expect(next.last.sum.weekly).toBe(3)
  // Outro reset na mesma semana.
  const twice = build([...before, ...after, rec(at(26, 9), { p7: 0, r7: reset, p5: 0, r5: five(26, 14) })], at(26, 10), 'a')
  expect(twice.seven?.percent).toBe(0)
  expect(twice.last.sum.weekly).toBe(3)
})
test('conversas em paralelo não dobram o tempo; subagente soma só tokens', () => {
  const h = 3_600_000
  const v = build([rec(at(23, 12), { ms: h }), rec(at(23, 12, 30), { ms: h, s: 'b' }), rec(at(23, 12), { a: 'x', ms: h })], at(23, 14), 'a')
  expect(v.day.sum.ms).toBe(1.5 * h)
  expect(v.day.sum.turns).toBe(2)
  expect(v.day.sum.output).toBe(300)
})
test('formatos', () => {
  expect(model('claude-opus-5-6')).toBe('Opus 5.6')
  expect(model('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
  expect(tokens(164_200)).toBe('164.2k')
  expect(time(121_000)).toBe('2m')
})
type Home = { name: string; env: Record<string, string>; root: string; repo: string }
const MAC: Home = { name: 'Mac', env: { HOME: '/h' }, root: '/h/.claude', repo: '/h/Developer/my-project' }
// HOME do Git Bash junto com o USERPROFILE: vale o segundo.
const WINDOWS: Home = { name: 'Windows', env: { HOME: '/c/Users/ana', USERPROFILE: 'C:\\Users\\ana' }, root: 'C:/Users/ana/.claude', repo: 'C:\\dev\\my-project' }

for (const home of [MAC, WINDOWS]) for (const hasRename of [true, false])
test(`grava uma resposta e desenha a faixa: ${home.name}${hasRename ? '' : ', Claude Code antigo'}`, async ($, on) => {
  const title = '{"type":"ai-title","aiTitle":"Meu chat"}\n'
  const disk = new Map<string, string>([
    // Registro antigo, sem nome, no arquivo único das primeiras versões: a janela busca na conversa.
    [`${home.root}/uso-claude/2026-12.jsonl`, `${JSON.stringify(rec(at(21, 9), { s: 's0', c: 0 }))}\n`],
    [`${home.root}/projects/p1/s0.jsonl`, title],
    [`${home.root}/projects/p2/s1.jsonl`, `${'x'.repeat(3_000_000)}\n${title}${'y'.repeat(1_500_000)}\n`],
  ])
  const mine = `${home.root}/uso-claude/2026-12/s1.jsonl`
  // No Mac, o motor toma C:/ por pasta relativa e põe a pasta atual na frente; no Windows, não.
  const real = (path: string) => path.replace(/^.*\/(?=C:\/)/, '')
  const under = (dir: string) => [...disk.keys()].filter(k => k.startsWith(`${dir}/`))
  let cost = 2
  on('clock.now', () => ({ value: at(22, 13) }))
  on('env.get', (_, e) => ({ value: home.env[e.name] }) as never)
  on('session.id', () => ({ value: 's1' }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 320_000, window: 1_000_000, percent: 32, breakdown: { rawMaxTokens: 400_000 } }, cost: { usd: cost }, rateLimits: [{ kind: 'seven_day', percentUsed: 3, resetsAt: reset }] } }) as never)
  on('session.repo', () => ({ value: { root: home.repo } }) as never)
  on('fs.exists', (_, e) => ({ value: disk.has(real(e.path)) || under(real(e.path)).length > 0 }) as never)
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: disk.get(real(e.path))!.length, mtimeMs: 1 } }) as never)
  on('fs.list', (_, e) => {
    const names = new Map<string, number | null>()
    for (const k of under(real(e.path!))) {
      const [first, ...rest] = k.slice(real(e.path!).length + 1).split('/')
      names.set(first!, rest.length > 0 ? null : disk.get(k)!.length)
    }
    return { value: [...names].map(([name, size]) => ({ name, kind: size === null ? 'dir' : 'file', size: size ?? 0, mtimeMs: 1, isLink: false })) } as never
  })
  on('fs.read', (_, e) => {
    const { offset = 0, length = 4 * 1024 * 1024 } = e as { offset?: number; length?: number }
    return { value: disk.get(real(e.path))!.slice(offset, offset + length) } as never
  })
  on('fs.write', (_, e) => {
    disk.set(real(e.path), (e as unknown as { data?: string; text?: string }).data ?? (e as unknown as { text: string }).text)
    return { value: undefined } as never
  })
  on('fs.*' as never, ((_: never, e: { from?: string; to?: string }, next: (e: unknown) => unknown) => {
    if (e.from === undefined || e.to === undefined) return next(e)
    if (!hasRename) throw new Error('no rename')
    disk.set(real(e.to), disk.get(real(e.from))!)
    disk.delete(real(e.from))
    return { value: undefined }
  }) as never)
  on('store.set', () => ({ value: undefined }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  await $.turn.start({ turnId: 't', text: '' } as never)
  cost = 2.5
  await $.turn.complete({ turnId: 't', answer: '', durationMs: 120_000, isAborted: false, reason: 'completed', usage: { model: 'claude-opus-5-6', input_tokens: 2, output_tokens: 500, cache_read_input_tokens: 9000, cache_creation_input_tokens: 100 } } as never)
  const saved = JSON.parse(disk.get(mine)!)
  expect(saved.c).toBe(0.5)
  expect(saved.d).toBe('my-project')
  expect(saved.n).toBe('Meu chat')
  // Duas respostas terminando juntas: nenhuma se perde.
  const more = { turnId: 'u', answer: '', durationMs: 0, isAborted: false, reason: 'completed', agentId: 'sub' }
  await Promise.all([$.turn.complete(more as never), $.turn.complete({ ...more, turnId: 'v' } as never)])
  expect(disk.get(mine)!.trim().split('\n').length).toBe(3)
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ plugin: 'uso-claude', component: 'AbovePrompt', surface, props: { hasSurvey: false, bodyColumns: 120 } } as never)
    expect((await ui.find({ type: 'Text', text: /^\$0\.50$/ }))?.text).toBe('$0.50')
    if (surface === 'desktop') expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe('context 80%, 5h —, week 3%')
    else expect((await ui.find({ type: 'Text', text: /^80%$/ }))?.text).toBe('80%')
    expect((await ui.find({ type: 'Text', text: /Heavy chat/ }))?.text).toContain('320.0k context')
    expect((await ui.find({ type: 'Text', text: /Opus/ }))?.text).toBe('Opus 5.6')
    await ui.press({ key: 'fold' })
    if (surface === 'desktop') expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe('context 80%, 5h —, week 3%, chat 100%')
    expect(await ui.find({ type: 'Text', text: /Heavy chat/ })).toBe(undefined)
    await ui.press({ key: 'fold' })
    await ui.unmount()
    const all = await $.ui.mount({ plugin: 'uso-claude', component: 'Pane', requestId: 'uso-claude', surface, props: { title: 'x', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as never)
    expect((await all.find({ type: 'Text', text: /my-project/ }))?.text).toBe('my-project')
    expect((await all.find({ type: 'Text', text: /Meu chat/ }))?.text).toBe('Meu chat')
    await all.press({ key: 'all-month' })
    expect((await all.findAll({ type: 'Text', text: /Meu chat/ })).length).toBe(2)
    expect(await all.find({ type: 'Text', text: /^Chat s0/ })).toBe(undefined)
    // Cada número na sua célula, não mais numa frase só.
    expect((await all.findAll({ type: 'Text', text: /^\$0\.50$/ })).length).toBe(3)
    expect((await all.findAll({ type: 'Text', text: /^cost$/ })).length).toBe(3)
    await all.unmount()
    // Com Month escolhido no painel, a faixa segue sem ele e marca a semana.
    const after = await $.ui.mount({ plugin: 'uso-claude', component: 'AbovePrompt', surface, props: { hasSurvey: false, bodyColumns: 120 } } as never)
    expect(await after.find({ key: 'tab-month' })).toBe(undefined)
    expect((await after.find({ key: 'tab-week' }))?.props.variant).toBe('primary')
    await after.unmount()
  }
})
test('agrupa por projeto e por conversa, inclusive as outras', () => {
  const v = build([rec(at(23, 10), { d: 'x', n: 'velho' }), rec(at(23, 11), { d: 'x', n: 'novo' }), rec(at(23, 12), { s: 'b', d: 'y', c: 5 })], at(23, 14), 'a')
  expect(v.day.projects.map(p => `${p.name}${p.cost}`).join()).toBe('y5,x2')
  expect(v.day.chats.map(p => p.name).join()).toBe('Chat b,novo')
  expect(v.chat.cost).toBe(2)
  expect(v.day.sum.cost).toBe(7)
})

test('releitura: bate com uma resposta real e só avisa acima do limite', () => {
  const real = { r: 362084, i: 6, w: 1467, o: 390, c: 0.091977 }
  const v = build([rec(at(23, 10), { ...real, x: 122_000 })], at(23, 14), 'a')
  expect(Math.round(rereadShare(v.chat) * 100)).toBe(79)
  expect(v.context?.isHeavy).toBe(false)
  expect(build([rec(at(23, 10), { x: 300_000 })], at(23, 14), 'a').context?.isHeavy).toBe(true)
  expect(build([rec(at(23, 10))], at(23, 14), 'a').context).toBe(null)
})

test('semana passada: usa o importado e não conta a leitura como conversa', () => {
  const read = { s: '', a: 'reading', m: '', i: 0, o: 0, w: 0, r: 0, c: 0, ms: 0, h: 1 as const, r7: old }
  const v = build([rec(at(20, 10), { h: 1, d: 'x' }), rec(at(20, 23), { ...read, p7: 40 }), rec(at(21, 23), { ...read, p7: 91 }), rec(at(22, 12), { p7: 1, r7: reset })], at(22, 13), 'a')
  expect(v.last.sum.turns).toBe(1)
  expect(v.last.sum.weekly).toBe(91)
  expect(v.last.chats.length).toBe(1)
  expect(v.week.sum.turns).toBe(1)
  expect(v.rebuiltTo).toBe(at(20, 10))
})

test('parte da conversa: só a semana de limite atual, e nunca em cor de alerta', () => {
  const recs = [rec(at(21, 10), { c: 50, p7: 80, r7: old }), rec(at(22, 10), { c: 3, p7: 1, r7: reset }), rec(at(22, 11), { s: 'b', c: 1, p7: 1, r7: reset })]
  expect(build(recs, at(23, 14), 'a').share).toBe(75)
  expect(build(recs, at(23, 14), 'nova').share).toBe(0)
  expect(build([], at(23, 14), 'a').share).toBe(null)
  expect(ringsSvg([{ label: 'chat', percent: 95, isNeutral: true }]).source).toContain('class="own"')
  expect(ringsSvg([{ label: 'week', percent: 95 }]).source).toContain('class="bad"')
})

test('sem dados ainda, a faixa segue no lugar em vez de sumir', async $ => {
  const ui = await $.ui.mount({ plugin: 'uso-claude', component: 'AbovePrompt', surface: 'desktop', props: { hasSurvey: false, bodyColumns: 120 } } as never)
  expect((await ui.find({ type: 'Text', text: /updating/ }))?.text).toBe('Claude usage: updating…')
  await ui.unmount()
})
