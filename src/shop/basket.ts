import { numberOf, type Chain, type RecordEntry } from '../jade/proof.ts'
import { sized } from '../net/protocol.ts'

const prefix = '合领/1 '
export const basketLimit = 8
export function requireShop(ok: unknown, message = '无法核对面包铺记录。'): asserts ok {
  if (!ok) throw new Error(message)
}

// The entire sorted manifest fits in a jade/1 ask field (at most 213 characters).
// Each ask and delivery signs it verbatim. Receipts sign the delivery digest.
export function manifest(chains: Chain[]) {
  requireShop(chains.length >= 2 && chains.length <= basketLimit, '请选 2 至 8 张麦穗印。')
  const issuer = chains[0].issuer
  requireShop(
    new Set(chains.map((c) => c.number)).size === chains.length &&
      chains.every(
        (c) =>
          c.issuer === issuer &&
          sized(c.number, 16) &&
          Number.isInteger(c.steps[0].amount) &&
          c.steps[0].amount >= 1 &&
          c.steps[0].amount <= 99,
      ),
    '请核对印号、面包数量与签发人。',
  )
  return (
    prefix +
    chains
      .map((c) => c.number + '=' + c.steps[0].amount)
      .sort()
      .join(',')
  )
}
export function batchText(c: Chain) {
  const ask = c.steps.find((m) => m.op === 'ask')
  return ask?.text.startsWith(prefix) ? ask.text : ''
}
export function idsFor(c: Chain) {
  const text = batchText(c)
  if (!text) return [numberOf(c)]
  const parts = text.slice(prefix.length).split(',')
  requireShop(parts.length >= 2 && parts.length <= basketLimit)
  const ids = parts.map((part) => {
    const [number, amount, extra] = part.split('=')
    requireShop(sized(number, 16) && /^[1-9][0-9]?$/.test(amount) && extra === undefined)
    return c.issuer + '.' + number
  })
  requireShop(new Set(ids).size === ids.length && ids.includes(numberOf(c)))
  return ids
}
export function checkBasket(chains: Chain[]) {
  requireShop(chains.length > 0)
  const text = chains.length > 1 ? manifest(chains) : ''
  let history = ''
  for (const c of chains) {
    requireShop(batchText(c) === text, '麦穗印与合领清单不符，整批未办理。')
    if (!text) continue
    const start = c.steps.findIndex((m) => m.op === 'ask')
    const tail = c.steps.slice(start)
    const proof = JSON.stringify(tail.map((m) => [m.op, m.from, m.to, m.text]))
    requireShop(
      (!history || proof === history) && tail.every((m) => m.op !== 'deliver' || m.text === text),
      '各张印的持有人、交付或签收记录不一致。',
    )
    history = proof
  }
}
export function related(c: Chain, lookup: (id: string) => RecordEntry | undefined) {
  const rows = idsFor(c).map((id) => {
    const row = lookup(id)
    requireShop(row && numberOf(row.chain) === id, '合领清单缺少原件，请核对存档。')
    return row
  })
  checkBasket(rows.map((r) => r.chain))
  return rows
}
export function canCollect(r: RecordEntry, owner: string) {
  const last = r.chain.steps.at(-1)!
  return (
    !r.conflict &&
    ((last.op === 'accept' && last.from === owner) || (last.op === 'refuse' && last.to === owner))
  )
}
