import { safeId } from '../ids.ts'
import {
  checkCard,
  exact,
  head,
  matches,
  positive,
  protocol,
  sign,
  sized,
  verify,
  worldId,
  type Card,
  type Header,
  type Identity,
  type Member,
} from '../net/protocol.ts'

export type NodeInfo = { id: string; url: string }
export type Entry = Header & {
  islandId: string
  owner: string
  audience: string
  seq: number
  expiresAt: number
  relays: NodeInfo[]
  signature: string
}
export type Bundle = { entry: Entry; card: Card | null }
export const nowSeconds = () => Math.floor(Date.now() / 1000)
export function validNode(value: unknown): value is NodeInfo {
  return exact(value, 'id url') && sized(value.id, 32) && validURL(value.url)
}
export function validURL(url: unknown): url is string {
  if (
    typeof url !== 'string' ||
    url.length > 300 ||
    !/^wss:\/\/[a-zA-Z0-9.:[\]-]+(?:\/[A-Za-z0-9._~/-]*)?$/.test(url)
  )
    return false
  try {
    const u = new URL(url)
    return (
      !!u.hostname &&
      u.port !== '0' &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      u.protocol === 'wss:' &&
      (u.href === url || u.href === url + '/')
    )
  } catch {
    return false
  }
}
export function uniqueNodes(nodes: unknown): nodes is NodeInfo[] {
  return (
    Array.isArray(nodes) &&
    nodes.length <= 8 &&
    nodes.every(validNode) &&
    new Set(nodes.map((n) => n.id)).size === nodes.length &&
    new Set(nodes.map((n) => new URL(n.url).href)).size === nodes.length
  )
}
const fields = (e: Omit<Entry, 'signature'>) => [
  protocol,
  e.worldId,
  'relay/1',
  e.islandId,
  e.owner,
  e.audience,
  e.seq,
  e.expiresAt,
  e.relays.map((n) => [n.id, n.url]),
]
export async function issueEntry(
  me: Identity,
  audience: string,
  seq: number,
  expiresAt: number,
  relays: NodeInfo[],
): Promise<Entry> {
  if (
    !uniqueNodes(relays) ||
    !positive(seq) ||
    !positive(expiresAt) ||
    audience === me.key ||
    !(audience === 'public' || sized(audience, 32))
  )
    throw new Error('中继身份、接收人或有效期不正确。')
  const body = {
    ...head('relay/1'),
    islandId: me.islandId,
    owner: me.key,
    audience,
    seq,
    expiresAt,
    relays: relays.map(({ id, url }) => ({ id, url })),
  }
  return { ...body, signature: await sign(me, fields(body)) }
}
export async function checkEntry(
  input: unknown,
  member: Member,
  viewer: string,
  card?: Card,
  world = worldId,
) {
  if (!matches(input, 'relay/1', 'islandId owner audience seq expiresAt relays signature', world))
    return false
  const e = input as Entry
  if (
    !safeId(e.islandId) ||
    member.islandId !== e.islandId ||
    member.key !== e.owner ||
    !positive(e.seq) ||
    !positive(e.expiresAt) ||
    e.expiresAt > 8640000000000 ||
    !uniqueNodes(e.relays)
  )
    return false
  if (e.audience === 'public') {
    if (!card || card.islandId !== e.islandId || card.owner !== e.owner || !(await checkCard(card, world)))
      return false
  } else if (!sized(e.audience, 32) || e.audience === e.owner || e.audience !== viewer) return false
  return verify(e.owner, fields(e), e.signature)
}
export const scope = (e: Pick<Entry, 'owner' | 'audience'>) => e.owner + ':' + e.audience
export const available = (e: Entry | undefined, now = nowSeconds()): e is Entry =>
  !!e && e.relays.length > 0 && e.expiresAt > now
export class Directory {
  entries = new Map<string, Entry>()
  conflicts = new Map<string, Entry>()
  // Expired versions and withdrawals remain as the high-water mark of each scope.
  merge(e: Entry, now = nowSeconds()) {
    const key = scope(e),
      old = this.entries.get(key)
    if (old && old.seq > e.seq) return 'old'
    if (old?.seq === e.seq) {
      if (old.signature === e.signature) return 'duplicate'
      this.conflicts.set(key, e)
      return 'conflict'
    }
    this.conflicts.delete(key)
    this.entries.set(key, e)
    return !e.relays.length ? 'withdrawn' : e.expiresAt <= now ? 'expired' : 'new'
  }
  latest(owner: string, audience: string) {
    const key = owner + ':' + audience
    if (!this.conflicts.has(key)) return this.entries.get(key)
  }
  routes(owner: string, reader: string, now = nowSeconds()) {
    return [this.latest(owner, reader), this.latest(owner, 'public')].filter((e): e is Entry =>
      available(e, now),
    )
  }
  // Public revocations are propagated for their advertised lifetime, too.
  broadcast(owner: string, now = nowSeconds()) {
    const e = this.latest(owner, 'public')
    if (e && e.expiresAt > now) return e
  }
}
