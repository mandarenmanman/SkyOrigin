import { resources, type Island, type Resource } from '../state.ts'
import { safeId } from '../ids.ts'
import {
  exact,
  head,
  matches,
  nonce,
  positive,
  protocol,
  sign,
  sized,
  verify,
  worldId,
  type Header,
  type Identity,
  type Member,
} from '../net/protocol.ts'

// Cargo leaves the vendor's usable stock when the bill is signed. Only the
// named buyer may partition it into accepted lots and the remainder to return.
export type Lane = {
  buyer: Member
  keeper: Member | null
  give: Resource
  count: number
  want: Resource
  price: number
  lots: number
}
export type Bill = Header & Lane & { id: string; vendor: Member; at: number; signature: string }
export type Deal = { bill: Bill; taken: number | null; decision: string; receipt: string }
export type Entry = { deal: Deal; carrying: boolean; sent: string[]; unread: boolean }
export type Line = Lane & { id: string }
export type Freight = { level: number; lines: Line[]; orders: Entry[] }
export const yards = [
  { name: '风帆栈桥', capacity: 4, lines: 2, wood: 0, wheat: 0 },
  { name: '双桅船坞', capacity: 8, lines: 5, wood: 4, wheat: 2 },
  { name: '远洋云港', capacity: 16, lines: 10, wood: 8, wheat: 4 },
]
export const yard = (s: Island) => yards[s.freight?.level ?? 0]
export const blank = (): Freight => ({ level: 0, orders: [], lines: [] })
const person = (m: unknown): m is Member => exact(m, 'islandId key') && safeId(m.islandId) && sized(m.key, 32)
const goods = (t: unknown): t is Resource => typeof t === 'string' && Object.hasOwn(resources, t)
export function terms(l: Lane, capacity = 16) {
  return (
    person(l.buyer) &&
    (l.keeper === null ||
      (person(l.keeper) && l.keeper.key !== l.buyer.key && l.keeper.islandId !== l.buyer.islandId)) &&
    goods(l.give) &&
    goods(l.want) &&
    l.give !== l.want &&
    positive(l.lots) &&
    l.lots <= 4 &&
    positive(l.count) &&
    positive(l.price) &&
    Math.max(l.count, l.price) * l.lots <= capacity
  )
}
export function validBook(b: Freight) {
  return (
    !!b &&
    Number.isInteger(b.level) &&
    b.level >= 0 &&
    b.level <= 2 &&
    Array.isArray(b.lines) &&
    b.lines.length <= yards[b.level].lines &&
    b.lines.every((l) => l && sized(l.id, 16) && terms(l, yards[b.level].capacity)) &&
    new Set(b.lines.map((l) => l.id)).size === b.lines.length &&
    Array.isArray(b.orders) &&
    b.orders.length <= 512 &&
    b.orders.every(
      (e) =>
        e &&
        Array.isArray(e.sent) &&
        e.sent.every((k) => sized(k, 32)) &&
        typeof e.carrying === 'boolean' &&
        typeof e.unread === 'boolean' &&
        e.deal?.bill &&
        sized(e.deal.bill.id, 16) &&
        terms(e.deal.bill),
    )
  )
}
export function lane(l: Lane): Lane {
  const member = (m: Member) => ({ islandId: m.islandId, key: m.key })
  return {
    buyer: member(l.buyer),
    keeper: l.keeper ? member(l.keeper) : null,
    give: l.give,
    count: l.count,
    want: l.want,
    price: l.price,
    lots: l.lots,
  }
}
export function parties(b: Bill) {
  return [b.vendor, b.buyer, ...(b.keeper ? [b.keeper] : [])]
}
const fields = (b: Omit<Bill, 'signature'>) => [
  protocol,
  worldId,
  'freight/1',
  'offer',
  b.id,
  b.at,
  b.vendor.key,
  b.vendor.islandId,
  b.buyer.key,
  b.buyer.islandId,
  b.keeper?.key ?? '',
  b.keeper?.islandId ?? '',
  b.give,
  b.count,
  b.want,
  b.price,
  b.lots,
]
const answer = (b: Bill, n: number) => [protocol, worldId, 'freight/1', 'decision', b.signature, n]
const received = (d: Deal) => [protocol, worldId, 'freight/1', 'receipt', d.bill.signature, d.decision]
export const stage = (d: Deal) => (d.receipt ? 2 : d.decision ? 1 : 0)
export const proof = (d: Deal) => d.receipt || d.decision || d.bill.signature
export const orderKey = (d: Deal) => d.bill.vendor.key + '/' + d.bill.id
export function role(b: Bill, key: string) {
  return key === b.vendor.key
    ? 'vendor'
    : key === b.buyer.key
      ? 'buyer'
      : key === b.keeper?.key
        ? 'keeper'
        : 'outside'
}
export function permittedHop(b: Bill, step: number, from: string, to: string) {
  const a = role(b, from),
    z = role(b, to)
  const src = step === 1 ? 'buyer' : 'vendor',
    dest = step === 1 ? 'vendor' : 'buyer'
  return (a === src && (z === dest || z === 'keeper')) || (a === 'keeper' && z === dest)
}
export async function issue(id: Identity, l: Lane): Promise<Deal> {
  if (!terms(l) || [l.buyer, l.keeper].some((m) => m && (m.key === id.key || m.islandId === id.islandId)))
    throw Error('请核对航线、货物和收货人。')
  const body = {
    ...head('freight/1'),
    ...lane(l),
    id: nonce(),
    at: Date.now(),
    vendor: { key: id.key, islandId: id.islandId },
  }
  const bill = { ...body, signature: await sign(id, fields(body)) }
  return { bill, taken: null, decision: '', receipt: '' }
}
export async function decide(id: Identity, d: Deal, taken: number): Promise<Deal> {
  const b = d.bill
  if (
    stage(d) !== 0 ||
    role(b, id.key) !== 'buyer' ||
    b.buyer.islandId !== id.islandId ||
    !Number.isInteger(taken) ||
    taken < 0 ||
    taken > b.lots
  )
    throw Error('这张货单不能再签收。')
  return { ...d, taken, decision: await sign(id, answer(b, taken)) }
}
export async function seal(id: Identity, d: Deal): Promise<Deal> {
  if (
    stage(d) !== 1 ||
    role(d.bill, id.key) !== 'vendor' ||
    id.islandId !== d.bill.vendor.islandId ||
    !(await checkDeal(d))
  )
    throw Error('签收记录不符，暂停结算。')
  return { ...d, receipt: await sign(id, received(d)) }
}
export async function checkDeal(raw: unknown): Promise<boolean> {
  if (
    !exact(raw, 'bill taken decision receipt') ||
    !matches(raw.bill, 'freight/1', 'vendor buyer keeper give count want price lots id at signature')
  )
    return false
  const d = raw as Deal,
    b = d.bill
  if (!sized(b.id, 16) || !person(b.vendor) || !terms(b) || !positive(b.at) || b.at > 8640000000000000)
    return false
  const all = parties(b)
  if (
    new Set(all.map((m) => m.key)).size !== all.length ||
    new Set(all.map((m) => m.islandId)).size !== all.length
  )
    return false
  if (!(await verify(b.vendor.key, fields(b), b.signature))) return false
  if (d.taken === null) return d.decision === '' && d.receipt === ''
  if (
    !Number.isInteger(d.taken) ||
    d.taken < 0 ||
    d.taken > b.lots ||
    !(await verify(b.buyer.key, answer(b, d.taken), d.decision))
  )
    return false
  return d.receipt === '' || verify(b.vendor.key, received(d), d.receipt)
}
export function difference(d: Deal, actor: 'vendor' | 'buyer', reserve = false) {
  const { bill: b, taken: n } = d
  if (reserve) return { [b.give]: -b.count * b.lots }
  if (n === null) throw Error('正在等待买家签收。')
  return actor === 'buyer'
    ? { [b.want]: -b.price * n, [b.give]: b.count * n }
    : { [b.want]: b.price * n, [b.give]: b.count * (b.lots - n) }
}
export function adjust(stock: Island['stock'], delta: Partial<Record<Resource, number>>) {
  const next = { ...stock }
  for (const k of Object.keys(delta) as Resource[]) {
    const total = next[k] + delta[k]!
    if (!Number.isSafeInteger(total) || total < 0) throw Error(resources[k] + '库存不足或已满，请核对仓库。')
    next[k] = total
  }
  return next
}
