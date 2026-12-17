import {
  matches,
  exact,
  head,
  sign,
  sized,
  verify,
  worldId,
  positive,
  type Header,
  type Identity,
  type Member,
} from '../net/protocol.ts'
import { inspectChain, numberOf, compare, type Wallet, type RecordEntry, type Chain } from '../jade/proof.ts'
import { related, requireShop } from './basket.ts'
export { requireShop } from './basket.ts'

export type License = Header & {
  island: string
  owner: string
  baker: string
  grant: string
  accepted: string
}
export type Stall = {
  license: License
  stock: number
  keep: number
  received: number
  returned: number
  open: boolean
  orders: Wallet
  rev: number
  signature: string
}
export type Stamp = { license: License; entry: RecordEntry }
const appointment = (l: Omit<License, 'grant' | 'accepted'>) => [
  l.protocol,
  l.worldId,
  l.type,
  'appoint',
  l.island,
  l.owner,
  l.baker,
]
export async function appoint(owner: Identity, baker: Identity): Promise<License> {
  requireShop(owner.key !== baker.key && owner.islandId === baker.islandId)
  const l = { ...head('shop/1'), island: owner.islandId, owner: owner.key, baker: baker.key }
  const grant = await sign(owner, appointment(l))
  return { ...l, grant, accepted: await sign(baker, [...appointment(l), grant]) }
}
export async function checkLicense(v: unknown, owner: Member) {
  if (!matches(v, 'shop/1', 'island owner baker grant accepted')) return false
  const l = v as License
  return (
    l.owner === owner.key &&
    l.island === owner.islandId &&
    sized(l.baker, 32) &&
    l.baker !== l.owner &&
    (await verify(l.owner, appointment(l), l.grant)) &&
    (await verify(l.baker, [...appointment(l), l.grant], l.accepted))
  )
}
export function tally(stall: Stall) {
  let reserved = 0,
    delivered = 0,
    pending = 0,
    disputed = 0,
    settled = 0
  for (const row of Object.values(stall.orders)) {
    const steps = row.chain.steps,
      amount = steps[0].amount
    const op = steps.at(-1)!.op
    if (steps.some((s) => s.op === 'deliver')) {
      delivered += amount
      if (op === 'done') settled += amount
      else pending += amount
    } else reserved += amount
    if (row.conflict || op === 'dispute') disputed++
  }
  return {
    reserved,
    delivered,
    pending,
    settled,
    disputed,
    free: Math.max(0, stall.stock - stall.keep - reserved),
  }
}
function solvent(s: Stall) {
  const t = tally(s)
  requireShop(
    [s.stock, s.keep, s.received, s.returned, t.reserved, t.delivered].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
      s.received - s.returned - t.delivered === s.stock &&
      s.keep <= s.stock - t.reserved &&
      typeof s.open === 'boolean' &&
      positive(s.rev),
    '店里要先留足口粮和已许诺的面包。',
  )
}
const stamp = (s: Stall) => [
  'SkyOrigin/shop/1',
  'book',
  worldId,
  s.license.accepted,
  s.rev,
  s.open,
  s.received,
  s.returned,
  s.keep,
  s.stock,
  Object.keys(s.orders)
    .sort()
    .map((id) => [
      id,
      s.orders[id].chain.steps.at(-1)?.signature,
      s.orders[id].conflict?.steps.at(-1)?.signature ?? null,
    ]),
]
export async function seal(stall: Stall, baker: Identity) {
  requireShop(stall.license.baker === baker.key && baker.islandId === stall.license.island)
  const next = { ...stall, rev: stall.rev + 1 }
  solvent(next)
  return { ...next, signature: await sign(baker, stamp(next)) }
}
export async function setup(owner: Identity, baker: Identity) {
  return seal(
    {
      license: await appoint(owner, baker),
      stock: 0,
      received: 0,
      returned: 0,
      keep: 0,
      open: false,
      orders: {},
      rev: 0,
      signature: '',
    },
    baker,
  )
}
export function description(amount: number) {
  return '凭此麦穗印向桂婶领取 ' + amount + ' 个面包。'
}
export async function checkChain(chain: Chain, license: License) {
  const status = await inspectChain(chain)
  const amount = status.original.amount
  requireShop(
    status.issuer === license.baker &&
      amount >= 1 &&
      amount <= 99 &&
      chain.steps.every((m) => m.op !== 'decline' && m.text.length <= 240) &&
      status.original.text === description(amount),
  )
  return status
}
export async function checkRow(id: string, row: RecordEntry, license: License) {
  requireShop(numberOf(row.chain) === id)
  const checked = await checkChain(row.chain, license)
  if (row.conflict) {
    await checkChain(row.conflict, license)
    requireShop(compare(row.chain, row.conflict) === 'conflict')
  }
  return checked
}
export async function audit(s: Stall, owner: Member) {
  requireShop(
    exact(s, 'license stock keep received returned open orders rev signature') &&
      (await checkLicense(s.license, owner)) &&
      !!s.orders &&
      typeof s.orders === 'object' &&
      !Array.isArray(s.orders),
  )
  for (const [id, row] of Object.entries(s.orders)) {
    await checkRow(id, row, s.license)
    related(row.chain, (key) => s.orders[key])
  }
  solvent(s)
  requireShop(await verify(s.license.baker, stamp(s), s.signature))
}
