import { signatureOK } from '../net/identity.ts'
import { log, type Island } from '../state.ts'
import {
  exact,
  hash,
  nonce,
  positive,
  sign,
  sized,
  utf8,
  verify,
  worldId,
  type Identity,
  type Member,
} from '../net/protocol.ts'
import { projectShift, validPlan, type Schedule, type Flow } from './shift.ts'

const rule = 'SkyOrigin/Duty-1'
export type Order = {
  rule: string
  world: string
  island: string
  owner: string
  seq: number
  previous: string
  id: string
  at: number
  plan: Schedule
  start: string
  end: string
  signature: string
}
export type DutyState = { seq: number; head: string; pending?: Order }
export type Receipt = { order: Order; decision: 'settle' | 'cancel'; flow: Flow | null; signature: string }
export type Book = Receipt[]
export const slot = (id: string) => 'duty:' + worldId + ':' + id
const digest = (v: unknown) => hash(utf8.encode(JSON.stringify(v)))
// The ledger keeps only hashes of private business inputs. No promise text or wallet is copied to it.
export function economicState(s: Island) {
  return digest([
    rule,
    worldId,
    s.id,
    s.seconds,
    s.stock,
    s.harvestedAt,
    s.repaired,
    s.made,
    s.milled,
    s.work,
    s.roots,
    s.drySince,
    s.roads,
    s.dispatch,
    s.delivered,
    s.wallet ?? null,
    s.stall ?? null,
    s.stamps ?? null,
  ])
}
const body = (o: Omit<Order, 'signature'>) => [
  rule,
  'order',
  o.world,
  o.island,
  o.owner,
  o.seq,
  o.previous,
  o.id,
  o.at,
  o.plan,
  o.start,
  o.end,
]
const verdict = (r: Omit<Receipt, 'signature'>) => [rule, 'receipt', r.order.signature, r.decision, r.flow]
function ensure(test: unknown): asserts test {
  if (!test) throw new Error('值守签名、存档或进度不一致，已停止入账。')
}
function cursor(s: Island) {
  const d = s.duty ?? { seq: 0, head: '' }
  ensure(Number.isSafeInteger(d.seq) && d.seq >= 0 && (d.seq ? signatureOK(d.head) : d.head === ''))
  return d
}
export async function arrange(s: Island, me: Identity, plan: Schedule, at = Date.now()): Promise<Order> {
  const { seq, head, pending } = cursor(s)
  ensure(!pending && me.islandId === s.id && Number.isSafeInteger(seq + 1) && positive(at) && validPlan(plan))
  const copy = structuredClone(plan)
  const { next } = projectShift(s, copy, me.key)
  const [start, end] = await Promise.all([economicState(s), economicState(next)])
  const o = {
    rule,
    world: worldId,
    island: s.id,
    owner: me.key,
    seq: seq + 1,
    previous: head,
    id: nonce(),
    at,
    plan: copy,
    start,
    end,
  }
  return { ...o, signature: await sign(me, body(o)) }
}
async function verifyOrder(o: Order, me: Member) {
  ensure(
    exact(o, 'rule world island owner seq previous id at plan start end signature') &&
      o.rule === rule &&
      o.world === worldId &&
      o.owner === me.key &&
      o.island === me.islandId &&
      positive(o.seq) &&
      (o.seq === 1 ? o.previous === '' : signatureOK(o.previous)) &&
      sized(o.id, 16) &&
      positive(o.at) &&
      validPlan(o.plan) &&
      sized(o.start, 32) &&
      sized(o.end, 32) &&
      (await verify(me.key, body(o), o.signature)),
  )
}
export async function inspect(s: Island, me: Member, order: Order) {
  const { seq, head } = cursor(s)
  ensure(me.islandId === s.id && order.seq === seq + 1 && order.previous === head)
  await verifyOrder(order, me)
  ensure((await economicState(s)) === order.start)
  const projected = projectShift(s, order.plan, me.key)
  ensure((await economicState(projected.next)) === order.end)
  return projected
}
export async function decide(s: Island, me: Identity, decision: Receipt['decision']): Promise<Receipt> {
  const order = cursor(s).pending
  ensure(order && ['settle', 'cancel'].includes(decision))
  const { flow } = await inspect(s, me, order)
  const r = { order, decision, flow: decision === 'settle' ? flow : null }
  return { ...r, signature: await sign(me, verdict(r)) }
}
async function verifyReceipt(r: Receipt, me: Member) {
  ensure(
    exact(r, 'order decision flow signature') &&
      (r.decision === 'cancel' ? r.flow === null : r.decision === 'settle' && !!r.flow) &&
      (await verify(me.key, verdict(r), r.signature)),
  )
  await verifyOrder(r.order, me)
}
// compare-and-set inside one IndexedDB readwrite transaction, before updating localStorage.
export function append(book: Book = [], r: Receipt): Book {
  const last = book.at(-1)
  if (last?.signature === r.signature) return book
  ensure((last?.signature ?? '') === r.order.previous && (last?.order.seq ?? 0) + 1 === r.order.seq)
  return [...book.slice(-29), r]
}
export async function reconcile(s: Island, me: Member, book: Book) {
  ensure(me.islandId === s.id && Array.isArray(book) && book.length <= 30)
  const d = cursor(s)
  for (let i = 0; i < book.length; i++) {
    const r = book[i]
    await verifyReceipt(r, me)
    if (i > 0) ensure(book[i - 1].signature === r.order.previous && book[i - 1].order.seq + 1 === r.order.seq)
  }
  const last = book.at(-1)
  if (last && d.pending && last.order.signature === d.pending.signature) {
    // Recovery after the receipt was committed but before the island save reached disk.
    const { next, flow } = await inspect(s, me, d.pending)
    const approved = last.decision === 'settle'
    ensure(!approved || JSON.stringify(flow) === JSON.stringify(last.flow))
    const result = approved ? next : { ...s, log: [...s.log] }
    result.duty = { seq: last.order.seq, head: last.signature }
    log(
      result,
      approved
        ? '值守结束，管家已送来第 ' + last.order.seq + ' 封回信。'
        : '岛主取消了这次值守，库存没有变化。',
    )
    return result
  }
  ensure((last?.signature ?? '') === d.head && (last?.order.seq ?? 0) === d.seq)
  if (d.pending) await inspect(s, me, d.pending)
  return s
}
