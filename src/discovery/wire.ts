import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure'
import { v2 } from 'nostr-tools/nip44'
import { safeId } from '../ids.ts'
import {
  decode,
  encode,
  exact,
  hash,
  parse,
  positive,
  sign,
  sized,
  utf8,
  verify,
  worldId,
  type Identity,
  type Member,
} from '../net/protocol.ts'
import { callSeconds, eventKind, liveSeconds, type Scope } from './mode.ts'

const domain = 'SkyOrigin/Discovery-1'
const hex = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
export type Route = { topic: string; scope: Scope; friend?: Member; secret?: Uint8Array; creator: boolean }
export type Beacon = Member & { op: 'here' | 'bye'; seq: number; pub: string; topic: string; until: number }
export type Packet = {
  op: 'request' | 'decline' | 'accept' | 'offer' | 'answer' | 'cancel'
  call: string
  deadline: number
  data: string
}
export const createCode = () => encode(generateSecretKey())
export async function routeFor(
  me: Member,
  scope: Scope,
  other?: Member,
  code = '',
  creator = false,
): Promise<Route> {
  let audience: string[] = []
  let secret: Uint8Array | undefined
  if (scope === 'invite') {
    try {
      if (!sized(code, 32)) throw Error()
      secret = decode(code)
      audience = [getPublicKey(secret)]
    } catch {
      throw new Error('请粘贴对方本次生成的完整邀请码。')
    }
  } else if (scope === 'friends') {
    if (!other || other.key === me.key) throw new Error('请先选择已登记的朋友。')
    audience = [me.key, other.key].sort()
  }
  const topic = await hash(utf8.encode(JSON.stringify([domain, worldId, scope, audience])))
  return { topic, scope, friend: scope === 'friends' ? other : undefined, secret, creator }
}

// Only the two just-authenticated browsers have these nonces. Re-open neither
// the invitation nor the normal friend topic after an unexpected interruption.
export async function reunionRoute(me: Member, other: Member, binding: [string, string]): Promise<Route> {
  if (binding.some((n) => !sized(n, 16)) || binding[0] === binding[1]) throw Error('缺少连接凭证')
  const route = await routeFor(me, 'friends', other)
  route.topic = await hash(
    utf8.encode(JSON.stringify([domain, 'resume/1', route.topic, [...binding].sort()])),
  )
  return route
}

function fields(
  r: Route,
  pub: string,
  owner: Member,
  op: string,
  seq: number,
  stamp: number,
  received = false,
) {
  const values = [domain, worldId, r.scope, r.topic, pub, owner.key, owner.islandId, op, seq, stamp]
  // Two guests using the same copied code cannot pair after the host leaves.
  if (r.scope === 'invite') values.push(r.creator !== received ? 'host' : 'guest')
  return values
}
const shared = v2.utils.getConversationKey
export async function announce(
  me: Identity,
  secret: Uint8Array,
  r: Route,
  op: Beacon['op'],
  seq: number,
  stamp: number,
) {
  const pub = getPublicKey(secret)
  const proof = await sign(me, fields(r, pub, me, op, seq, stamp))
  // Paired users already know each other's game keys. Never publish their IDs.
  const body = r.friend ? { op, seq, proof } : { op, seq, proof, key: me.key, islandId: me.islandId }
  const raw = JSON.stringify(body)
  const content = r.secret ? v2.encrypt(raw, shared(r.secret, pub)) : raw
  return finalizeEvent({ kind: eventKind, content, created_at: stamp, tags: [['t', r.topic]] }, secret)
}

// Filter cheaply before signature verification. Rebuild the object so no cached
// verification result supplied by a transport can cross this trust boundary.
export function checkEvent(
  value: unknown,
  now: number,
  pub: string,
  topics: Set<string>,
  known: (id: string) => boolean,
): Event | undefined {
  if (
    !exact(value, 'kind id sig pubkey tags content created_at') ||
    value.kind !== eventKind ||
    !hex(value.id) ||
    !hex(value.pubkey) ||
    value.pubkey === pub ||
    !positive(value.created_at) ||
    value.created_at > now + 15 ||
    value.created_at + liveSeconds <= now ||
    typeof value.sig !== 'string' ||
    !/^[a-f0-9]{128}$/.test(value.sig) ||
    typeof value.content !== 'string' ||
    !Array.isArray(value.tags) ||
    value.tags.length !== 1 ||
    !Array.isArray(value.tags[0]) ||
    value.tags[0].length !== 2
  )
    return
  const [field, target] = value.tags[0]
  if (field === 't') {
    if (!topics.has(target) || value.content.length > 2048) return
  } else if (field !== 'p' || target !== pub || !known(value.pubkey) || value.content.length > 96000) return
  const e = {
    kind: eventKind,
    id: value.id,
    sig: value.sig,
    pubkey: value.pubkey,
    tags: [[field, target]],
    content: value.content,
    created_at: value.created_at,
  }
  if (verifyEvent(e)) return e
}

export async function readBeacon(e: Event, r: Route): Promise<Beacon | undefined> {
  if (e.tags[0][0] !== 't' || e.tags[0][1] !== r.topic) return
  const raw = r.secret ? v2.decrypt(e.content, shared(r.secret, e.pubkey)) : e.content
  const body = parse(raw, 1024)
  if (
    !exact(body, r.friend ? 'op seq proof' : 'op seq proof key islandId') ||
    (body.op !== 'here' && body.op !== 'bye') ||
    !positive(body.seq) ||
    !sized(body.proof, 64)
  )
    return
  const { key, islandId } = r.friend ?? body
  if (
    !sized(key, 32) ||
    !safeId(islandId) ||
    !(await verify(
      key,
      fields(r, e.pubkey, { key, islandId }, body.op, body.seq, e.created_at, true),
      body.proof,
    ))
  )
    return
  return {
    key,
    islandId,
    pub: e.pubkey,
    op: body.op,
    seq: body.seq,
    topic: r.topic,
    until: e.created_at + liveSeconds,
  }
}

export function deliver(secret: Uint8Array, recipient: string, topic: string, packet: Packet, now: number) {
  const raw = JSON.stringify({ domain, topic, ...packet })
  if (utf8.encode(raw).length > 60000) throw new Error('连接信息过长，请改用手动连接。')
  const content = v2.encrypt(raw, shared(secret, recipient))
  return finalizeEvent({ kind: eventKind, created_at: now, tags: [['p', recipient]], content }, secret)
}
export function openPacket(e: Event, secret: Uint8Array, sender: Beacon, now: number): Packet | undefined {
  if (e.pubkey !== sender.pub || e.tags[0][0] !== 'p' || e.tags[0][1] !== getPublicKey(secret)) return
  const m = parse(v2.decrypt(e.content, shared(secret, sender.pub)), 60000)
  if (
    !exact(m, 'domain topic op call deadline data') ||
    m.domain !== domain ||
    m.topic !== sender.topic ||
    !sized(m.call, 16) ||
    !positive(m.deadline) ||
    m.deadline <= now ||
    m.deadline > e.created_at + callSeconds + 30 ||
    typeof m.op !== 'string' ||
    !['request', 'decline', 'accept', 'cancel', 'offer', 'answer'].includes(m.op) ||
    (m.op === 'request' && m.deadline !== e.created_at + callSeconds) ||
    (m.op === 'offer' || m.op === 'answer'
      ? typeof m.data !== 'string' || !m.data || m.data.length > 48000
      : m.data !== '' &&
        !(
          (m.op === 'request' || m.op === 'accept') &&
          (m.data === 'stun' || m.data === 'turn' || m.data === 'turn-only')
        ))
  )
    return
  return { op: m.op as Packet['op'], call: m.call, deadline: m.deadline, data: m.data as string }
}
