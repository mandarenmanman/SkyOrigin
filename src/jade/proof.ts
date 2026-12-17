import {
  hash,
  head,
  matches,
  nonce,
  protocol,
  sign,
  sized,
  textField,
  utf8,
  verify,
  worldId,
  type Header,
  type Identity,
} from '../net/protocol.ts'

export const labels = {
  issue: '签发',
  accept: '收牌',
  pass: '转赠',
  refuse: '拒收转赠',
  ask: '发起求助',
  challenge: '核对持有人',
  request: '申请兑现',
  start: '受理',
  decline: '未受理',
  deliver: '交付',
  dispute: '提出异议',
  correct: '补充说明',
  receipt: '签收',
  done: '核销确认',
} as const
export type Op = keyof typeof labels
export type Step = {
  op: Op
  id: string
  parent: string
  from: string
  to: string
  text: string
  amount: number
  signature: string
}
export type Chain = Header & { issuer: string; number: string; steps: Step[] }
export type RecordEntry = { chain: Chain; conflict?: Chain }
export type Wallet = Record<string, RecordEntry>
export function numberOf(c: Chain) {
  return c.issuer + '.' + c.number
}
export type Status = {
  phase: Op
  holder: string
  issuer: string
  offered: string
  tip: string
  original: Step
  last: Step
  count: number
  steps: Set<string>
}
function ensure(ok: unknown): asserts ok {
  if (!ok) throw new Error('无法核对玉牌原件、持有人或凭证顺序')
}
export const fields = (chain: Pick<Chain, 'issuer' | 'number'>, m: Omit<Step, 'signature'>) => [
  protocol,
  worldId,
  'jade/1',
  chain.issuer,
  chain.number,
  m.op,
  m.id,
  m.parent,
  m.from,
  m.to,
  m.text,
  m.amount,
]
export const digest = (chain: Pick<Chain, 'issuer' | 'number'>, m: Step) =>
  hash(utf8.encode(JSON.stringify([...fields(chain, m), m.signature])))

export function bearerActions(state: Status, key: string): Op[] {
  const { phase, issuer, holder, offered, count } = state
  switch (phase) {
    case 'issue':
      return key === holder ? ['accept'] : []
    case 'pass':
      return key === offered ? ['accept', 'refuse'] : []
    case 'accept':
    case 'refuse':
    case 'decline':
      return key === holder ? (count <= 34 ? ['ask', 'pass'] : ['ask']) : []
    case 'ask':
      return key === issuer ? ['challenge'] : []
    case 'challenge':
      return key === holder ? ['request'] : []
    case 'request':
      return key === issuer ? ['start', 'decline'] : []
    case 'start':
      return key === issuer ? ['deliver'] : []
    case 'deliver':
    case 'correct':
      return key === holder ? ['receipt', 'dispute'] : []
    case 'dispute':
      return key === issuer ? ['correct'] : []
    case 'receipt':
      return key === issuer ? ['done'] : []
    default:
      return []
  }
}
export function recipient(state: Status, op: Op, offer = '') {
  if (op === 'pass') return offer
  if (op === 'accept' || op === 'refuse') return state.last.from
  return ['ask', 'request', 'receipt', 'dispute'].includes(op) ? state.issuer : state.holder
}

function validText(op: Op, text: string) {
  if (op === 'issue' || op === 'ask' || op === 'dispute' || op === 'decline')
    return textField(text, 240) && !!text.trim()
  if (op === 'deliver' || op === 'correct') return textField(text, 1800) && !!text.trim()
  return text === ''
}
export async function inspectChain(value: unknown, checkSignatures = true): Promise<Status> {
  ensure(matches(value, 'jade/1', 'issuer number steps'))
  const c = value as Chain
  ensure(
    sized(c.issuer, 32) &&
      sized(c.number, 16) &&
      Array.isArray(c.steps) &&
      c.steps.length > 0 &&
      c.steps.length <= 120,
  )
  let current: Status | undefined
  const ids = new Set<string>()
  for (const step of c.steps) {
    ensure(
      !!step &&
        typeof step === 'object' &&
        Object.keys(step).length === 8 &&
        typeof step.op === 'string' &&
        Object.hasOwn(labels, step.op),
    )
    const { from, to, amount, op } = step
    ensure(
      sized(from, 32) &&
        sized(to, 32) &&
        from !== to &&
        sized(step.id, 16) &&
        !ids.has(step.id) &&
        validText(op, step.text),
    )
    if (checkSignatures) ensure(await verify(from, fields(c, step), step.signature))
    ids.add(step.id)
    if (!current) {
      ensure(
        op === 'issue' &&
          from === c.issuer &&
          step.parent === '' &&
          Number.isSafeInteger(amount) &&
          amount >= 0 &&
          amount <= 99,
      )
      current = {
        phase: op,
        holder: to,
        offered: '',
        issuer: from,
        tip: '',
        original: step,
        last: step,
        count: 0,
        steps: ids,
      }
    } else {
      ensure(
        bearerActions(current, from).includes(op) &&
          step.parent === current.tip &&
          recipient(current, op, to) === to,
      )
      ensure(amount === (op === 'deliver' ? current.original.amount : 0))
      if (op === 'pass') {
        ensure(to !== c.issuer)
        current.offered = to
      }
      if (op === 'accept' && current.phase === 'pass') current.holder = current.offered
      if (op === 'accept' || op === 'refuse') current.offered = ''
    }
    current.count++
    current.phase = op
    current.tip = await digest(c, step)
    current.last = step
  }
  ensure(current)
  return current
}
async function append(
  c: Chain,
  me: Identity,
  op: Op,
  to: string,
  text: string,
  amount: number,
  parent: string,
) {
  const data = { op, id: nonce(), parent, from: me.key, to, text: text.trim(), amount }
  const signature = await sign(me, fields(c, data))
  const next = { ...c, steps: [...c.steps, { ...data, signature }] }
  await inspectChain(next, false)
  return next
}
export function issue(me: Identity, to: string, text: string, amount = 0, number = nonce()) {
  const chain = { ...head('jade/1'), issuer: me.key, number, steps: [] }
  return append(chain, me, 'issue', to, text, amount, '')
}
export async function extend(c: Chain, me: Identity, op: Op, text = '', offer = '') {
  const state = await inspectChain(c)
  if (!bearerActions(state, me.key).includes(op)) throw new Error('当前身份不能执行这一步')
  return append(
    c,
    me,
    op,
    recipient(state, op, offer),
    text,
    op === 'deliver' ? state.original.amount : 0,
    state.tip,
  )
}
// All events are append-only. A longer divergent branch is still a conflict.
export function compare(c: Chain, incoming: Chain) {
  if (numberOf(c) !== numberOf(incoming)) return 'different'
  for (let i = 0; i < Math.min(c.steps.length, incoming.steps.length); i++)
    if (c.steps[i].signature !== incoming.steps[i].signature) return 'conflict'
  return c.steps.length === incoming.steps.length
    ? 'equal'
    : c.steps.length > incoming.steps.length
      ? 'older'
      : 'newer'
}
export async function incomingEntry(old: RecordEntry | undefined, next: Chain, me: Identity, from: string) {
  const state = await inspectChain(next)
  const last = state.last
  ensure(last.from === from && last.to === me.key)
  if (old) {
    const result = compare(old.chain, next)
    if (result === 'conflict')
      return { entry: { chain: old.chain, conflict: old.conflict ?? next }, credit: 0 }
    if (result !== 'newer' || old.conflict) return { entry: old, credit: 0 }
  }
  // A lost local ledger must not turn a replayed delivery into new inventory.
  const credit =
    last.op === 'deliver' &&
    old &&
    ((old.chain.steps.length + 1 === next.steps.length && old.chain.steps.at(-1)?.op === 'start') ||
      (old.chain.steps.length + 2 === next.steps.length && old.chain.steps.at(-1)?.op === 'request'))
      ? last.amount
      : 0
  let chain = next
  if (last.op === 'issue') chain = await extend(next, me, 'accept')
  if (last.op === 'ask') chain = await extend(next, me, 'challenge')
  if (last.op === 'challenge') chain = await extend(next, me, 'request')
  if (last.op === 'receipt') chain = await extend(next, me, 'done')
  return { entry: { chain }, credit }
}
export function packets(chain: Chain) {
  if (utf8.encode(JSON.stringify(chain)).length > 512 * 1024) throw new Error('凭证过长')
  return chain.steps.map((step, index) => ({
    ...head('jade/1'),
    op: 'step',
    issuer: chain.issuer,
    number: chain.number,
    index,
    total: chain.steps.length,
    step,
  }))
}
export class Inbox {
  private chain?: Chain
  private total = 0
  add(m: unknown) {
    ensure(
      matches(m, 'jade/1', 'op issuer number index total step') &&
        m.op === 'step' &&
        sized(m.issuer, 32) &&
        sized(m.number, 16),
    )
    ensure(
      typeof m.total === 'number' &&
        Number.isInteger(m.total) &&
        m.total >= 1 &&
        m.total <= 120 &&
        utf8.encode(JSON.stringify(m.step)).length <= 15000,
    )
    if (m.index === 0) {
      this.chain = { ...head('jade/1'), issuer: m.issuer, number: m.number, steps: [] }
      this.total = m.total
    }
    const c = this.chain
    ensure(
      c &&
        c.issuer === m.issuer &&
        c.number === m.number &&
        m.total === this.total &&
        m.index === c.steps.length,
    )
    c.steps.push(m.step as Step)
    if (c.steps.length === this.total) {
      this.chain = undefined
      return c
    }
  }
}
