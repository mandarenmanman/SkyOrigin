import { safeId } from '../ids.ts'
import { publicBytes, cipherBytes } from './secure.ts'
import { sized, nonce, utf8 } from './codec.ts'
import { sign, verify, type Identity } from './identity.ts'

export const protocol = 'SkyOrigin/0.2'
export const practice = 'sky-lake-01'
export let worldId = practice
// Called once during boot, only after checking the complete membership record.
export function enterWorld(id: string) {
  if (worldId !== practice || !sized(id, 32)) throw new Error('世界标识不符')
  worldId = id
}
export const services = [
  'library',
  'visit/1',
  'postcard/1',
  'copy/1',
  'gallery/1',
  'jade/1',
  'receipt/1',
  'chat/1',
  'group/1',
  'relay/1',
  'shop/1',
  'friend/1',
  'mail/1',
  'passage/1',
  'source/1',
  'tour/1',
  'freight/1',
]
export const head = (type: string, world = worldId) => ({ protocol, worldId: world, type })
export type Member = { key: string; islandId: string }
export type { Identity } from './identity.ts'
export type Header = ReturnType<typeof head>
export type Hello = Header & { key: string; nonce: string; exchange: string }
export type Proof = Header & { member: string; signature: string }
export type Card = Header & {
  islandId: string
  owner: string
  name: string
  rev: number
  services: string[]
  signature: string
}
export type Data = Record<string, unknown>
export { utf8, encode, decode, hash, nonce, sized } from './codec.ts'
export const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
export const textField = (t: unknown, limit: number): t is string =>
  typeof t === 'string' &&
  t.length <= limit &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(t)
export function exact(v: unknown, fields: string): v is Data {
  const list = fields.split(' ')
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).length === list.length &&
    list.every((f) => Object.hasOwn(v, f))
  )
}
export function matches(x: unknown, type: string, fields: string, world = worldId): x is Data {
  return (
    exact(x, 'protocol worldId type ' + fields) &&
    x.type === type &&
    x.protocol === protocol &&
    x.worldId === world
  )
}
// JSON.parse silently keeps the last duplicate. Scan quoted keys at each object depth as well.
export function parse(text: string, limit = 65536): Data {
  if (typeof text !== 'string' || text.length > limit || utf8.encode(text).length > limit)
    throw new Error('消息过长')
  const value: unknown = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('消息格式不符')
  const stack: Set<string>[] = []
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}\[\]]/g)) {
    const ch = token[0]
    if (ch === '{' || ch === '[') {
      if (stack.length >= 16) throw new Error('消息层数过多')
      stack.push(new Set())
    } else if (ch === '}' || ch === ']') stack.pop()
    else if (token[1]) {
      const key = JSON.parse(ch.slice(0, -token[1].length))
      const keys = stack[stack.length - 1]
      if (keys.has(key)) throw new Error('消息字段重复')
      keys.add(key)
    }
  }
  return value as Data
}
export { createIdentity, sign, verify, signatureOK } from './identity.ts'
export const greet = (me: Member): Hello => ({ ...head('hello'), key: me.key, nonce: nonce(), exchange: '' })
export function checkHello(m: Data, other: Member): m is Hello {
  return (
    matches(m, 'hello', 'key nonce exchange') &&
    m.key === other.key &&
    sized(m.nonce, 16) &&
    (sized(m.exchange, publicBytes) || sized(m.exchange, cipherBytes))
  )
}
function validPair(a: Hello, b: Hello) {
  return (
    a.nonce !== b.nonce &&
    a.key !== b.key &&
    ((sized(a.exchange, publicBytes) && sized(b.exchange, cipherBytes)) ||
      (sized(a.exchange, cipherBytes) && sized(b.exchange, publicBytes)))
  )
}
const proofFields = (a: Hello, b: Hello, member: string) => [
  protocol,
  worldId,
  'proof',
  a.key,
  b.key,
  a.nonce,
  b.nonce,
  a.exchange,
  b.exchange,
  member,
]
export async function prove(id: Identity, a: Hello, b: Hello): Promise<Proof> {
  if (id.key !== a.key || !validPair(a, b)) throw Error('身份核验需要完整的混合密钥协商')
  return { ...head('proof'), member: id.islandId, signature: await sign(id, proofFields(a, b, id.islandId)) }
}
export async function checkProof(m: Data, other: Member, a: Hello, b: Hello) {
  return (
    matches(m, 'proof', 'member signature') &&
    m.member === other.islandId &&
    a.key === other.key &&
    validPair(a, b) &&
    typeof m.signature === 'string' &&
    verify(other.key, proofFields(a, b, other.islandId), m.signature)
  )
}
const cardFields = (c: Omit<Card, 'signature'>) => [
  protocol,
  c.worldId,
  'card',
  c.islandId,
  c.owner,
  c.name,
  c.rev,
  c.services,
]
export async function makeCard(id: Identity, name: string, rev: number, features = services): Promise<Card> {
  const body = {
    ...head('card'),
    islandId: id.islandId,
    owner: id.key,
    name,
    rev,
    services: features.slice(),
  }
  return { ...body, signature: await sign(id, cardFields(body)) }
}
export async function checkCard(input: unknown, world = worldId) {
  if (!matches(input, 'card', 'islandId owner name rev services signature', world)) return false
  const m = input as Card
  return (
    safeId(m.islandId) &&
    textField(m.name, 32) &&
    !!m.name.trim() &&
    positive(m.rev) &&
    Array.isArray(m.services) &&
    m.services.length <= 32 &&
    m.services.every((t) => textField(t, 48)) &&
    (await verify(m.owner, cardFields(m), m.signature))
  )
}

export class Chart {
  members = new Map<string, Member>()
  cards = new Map<string, Card>()
  conflicts = new Map<string, Card>()
  pending = new Map<string, Card>()
  register(m: Member) {
    if (!safeId(m.islandId) || !sized(m.key, 32)) throw new Error('成员凭证无效')
    for (const known of this.members.values()) {
      if ((known.islandId === m.islandId) !== (known.key === m.key))
        throw new Error('此岛屿和已登记的身份不符')
    }
    this.members.set(m.islandId, { islandId: m.islandId, key: m.key })
  }
  async accept(input: unknown) {
    if (!(await checkCard(input))) return 'invalid'
    const card = input as Card
    const id = card.islandId
    const member = this.members.get(id)
    if (!member) {
      if (this.pending.has(card.signature)) return 'duplicate'
      const prior = [...this.pending.values()].filter((c) => c.owner === card.owner || c.islandId === id)
      if (prior.some((c) => c.owner === card.owner && c.islandId !== id)) return 'invalid'
      if (prior.some((c) => c.owner === card.owner && c.rev > card.rev)) return 'stale'
      for (const other of prior)
        if (other.owner === card.owner && other.rev < card.rev) this.pending.delete(other.signature)
      if (this.pending.size >= 100 || prior.filter((c) => this.pending.has(c.signature)).length >= 3)
        return 'invalid'
      this.pending.set(card.signature, card)
      return 'missing'
    }
    if (member.key !== card.owner) return 'invalid'
    const old = this.cards.get(id)
    if (old && card.rev < old.rev) return 'stale'
    if (old && old.rev === card.rev) {
      if (JSON.stringify(cardFields(old)) === JSON.stringify(cardFields(card))) return 'duplicate'
      this.conflicts.set(id, card)
      return 'conflict'
    }
    this.cards.set(id, card)
    this.conflicts.delete(id)
    return 'accepted'
  }
  async confirm(m: Member) {
    this.register(m)
    for (const [signature, card] of this.pending)
      if (card.islandId === m.islandId) {
        await this.accept(card)
        this.pending.delete(signature)
      }
  }
  sample(exclude: string[], seen: Set<string>, limit: number, allow: (card: Card) => boolean = () => true) {
    const pool = [...this.cards.values()].filter(
      (c) =>
        !exclude.includes(c.islandId) &&
        !this.conflicts.has(c.islandId) &&
        !seen.has(c.signature) &&
        allow(c),
    )
    const batch: Card[] = []
    while (pool.length && batch.length < limit) {
      const [card] = pool.splice(Math.floor(Math.random() * pool.length), 1)
      batch.push(card)
      seen.add(card.signature)
    }
    return batch
  }
}
