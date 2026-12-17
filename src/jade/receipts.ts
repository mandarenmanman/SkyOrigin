import {
  exact,
  head,
  matches,
  protocol,
  sign,
  sized,
  textField,
  verify,
  worldId,
  type Header,
  type Identity,
} from '../net/protocol.ts'
import { readRecord, saveRecord } from '../net/vault.ts'
import { digest, fields, inspectChain, type RecordEntry, type Step } from './proof.ts'

// Two adjacent signatures prove acknowledgement of a specific delivery hash.
// They deliberately do not reveal the original promise, requests or earlier holders.
export type Receipt = Header & {
  issuer: string
  number: string
  from: string
  to: string
  receipt: Step
  done: Step
  delivery: Step | null
  signature: string
}
const envelope = (m: Omit<Receipt, 'signature'>) => [
  protocol,
  worldId,
  'receipt/1',
  m.from,
  m.to,
  m.issuer,
  m.number,
  m.receipt.signature,
  m.done.signature,
  m.delivery?.signature ?? null,
]
export async function shareReceipt(
  entry: RecordEntry,
  me: Identity,
  to: string,
  include = false,
): Promise<Receipt> {
  const c = entry.chain
  const status = await inspectChain(c)
  if (
    entry.conflict ||
    status.phase !== 'done' ||
    ![status.issuer, status.holder].includes(me.key) ||
    !sized(to, 32) ||
    [status.issuer, status.holder].includes(to)
  )
    throw new Error('仅当事人可以将已核销收据分享给另一位好友。')
  const m = {
    ...head('receipt/1'),
    issuer: c.issuer,
    number: c.number,
    from: me.key,
    to,
    receipt: c.steps.at(-2)!,
    done: c.steps.at(-1)!,
    delivery: include ? c.steps.at(-3)! : null,
  }
  return { ...m, signature: await sign(me, envelope(m)) }
}
async function validStep(m: Receipt, s: Step, from: string, to: string) {
  return (
    exact(s, 'op id parent from to text amount signature') &&
    s.from === from &&
    s.to === to &&
    sized(s.id, 16) &&
    sized(s.parent, 32) &&
    (await verify(s.from, fields(m, s), s.signature))
  )
}
export async function verifyReceipt(value: unknown, from: string, to: string): Promise<boolean> {
  if (!matches(value, 'receipt/1', 'issuer number from to receipt done delivery signature')) return false
  const m = value as Receipt
  const { receipt: r, done: d, delivery: g, issuer } = m
  if (
    !sized(issuer, 32) ||
    !sized(m.number, 16) ||
    m.from !== from ||
    m.to !== to ||
    !sized(to, 32) ||
    !r ||
    !d ||
    !sized(r.from, 32) ||
    r.from === issuer ||
    ![issuer, r.from].includes(from) ||
    [issuer, r.from].includes(to) ||
    r.op !== 'receipt' ||
    d.op !== 'done' ||
    r.id === d.id ||
    r.amount !== 0 ||
    d.amount !== 0 ||
    r.text !== '' ||
    d.text !== ''
  )
    return false
  if (
    !(await validStep(m, r, r.from, issuer)) ||
    !(await validStep(m, d, issuer, r.from)) ||
    d.parent !== (await digest(m, r))
  )
    return false
  if (
    g !== null &&
    (!g ||
      !['deliver', 'correct'].includes(g.op) ||
      g.id === r.id ||
      g.id === d.id ||
      !Number.isSafeInteger(g.amount) ||
      g.amount < 0 ||
      g.amount > 99 ||
      (g.op === 'correct' && g.amount !== 0) ||
      !textField(g.text, 1800) ||
      !g.text.trim() ||
      !(await validStep(m, g, issuer, r.from)) ||
      r.parent !== (await digest(m, g)))
  )
    return false
  return verify(from, envelope(m), m.signature)
}
type Saved = { letters: Receipt[]; ignored: string[] }
export class Receipts {
  private me: Identity
  private update: (message: string) => void
  private storage: string
  private ignored = new Set<string>()
  letters = new Map<string, Receipt>()
  constructor(me: Identity, update: (message: string) => void) {
    this.me = me
    this.update = update
    this.storage = 'receipts:' + me.key
  }
  async load() {
    const data = await readRecord<Saved>(this.storage)
    if (!data) return
    this.ignored = new Set(data.ignored.slice(-256))
    for (const m of data.letters.slice(-64)) {
      if (!this.ignored.has(m.signature) && (await verifyReceipt(m, m.from, this.me.key)))
        this.letters.set(m.signature, m)
    }
  }
  private save() {
    return saveRecord(this.storage, { letters: [...this.letters.values()], ignored: [...this.ignored] })
  }
  async receive(from: string, m: unknown) {
    if (!(await verifyReceipt(m, from, this.me.key))) return
    const value = m as Receipt
    if (this.letters.has(value.signature) || this.ignored.has(value.signature) || this.letters.size >= 64)
      return
    this.letters.set(value.signature, value)
    await this.save()
    this.update('朋友私下分享了一份收据，在“我的玉牌”中查看。')
  }
  async dismiss(signature: string) {
    if (!this.letters.delete(signature)) return
    this.ignored.add(signature)
    if (this.ignored.size > 256) this.ignored.delete(this.ignored.values().next().value!)
    await this.save()
  }
}
