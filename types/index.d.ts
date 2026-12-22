export type Period = 'chat' | 'day' | 'week' | 'last' | 'month'
/** Uma resposta do Claude (ou de um subagente), uma linha do arquivo mensal. */
export type Rec = {
  t: number // fim, ms
  ms: number // tempo trabalhando
  q?: number // espera por uma resposta sua, fora do ms
  s: string // conversa
  a?: string // subagente
  d?: string // projeto
  n?: string // nome da conversa
  h?: 1 // reconstruído das conversas salvas (scripts/import.py)
  m: string // modelo
  i: number // entrada nova
  o: number // saída
  w: number // entrada gravada no cache
  r: number // entrada relida do cache
  c: number // US$ desta resposta
  x?: number // tamanho do contexto ao terminar
  p5?: number
  r5?: string
  p7?: number // % do limite semanal, do servidor
  r7?: string // quando o semanal renova
}
export type Sum = {
  input: number
  cached: number
  output: number
  cost: number
  ms: number
  turns: number
  reread: number // US$ só para reler a conversa
  weekly: number // pontos do limite semanal gastos no período
  models: { name: string; output: number; share: number }[]
}
export type Row = { key: string; name: string; cost: number; output: number; ms: number; reread: number; weekly: number }
export type Report = { sum: Sum; days: Row[]; projects: Row[]; chats: Row[] }
export type Limit = { percent: number; resetsAt: number } | null
export type View = {
  chat: Sum
  share: number | null // % do custo da semana de limite que veio da conversa aberta
  /** A conversa aberta: tamanho do contexto e US$ de releitura por resposta, nas últimas 5. */
  context: { tokens: number; perReply: number; isHeavy: boolean } | null
  window: number | null // tamanho da janela em que o Claude Code compacta, menor que a do modelo
  day: Report
  week: Report
  last: Report // a semana de limite anterior
  month: Report
  five: Limit
  seven: Limit
  rebuiltTo: number | null // até quando os números são reconstruídos
}
declare module 'claude-code' {
  interface PluginState {
    'uso-claude': { view: Shaped<View | null>; period: Period; compact: boolean; isOpen: boolean }
  }
}
