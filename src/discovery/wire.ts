import {
  packBeacon,
  unpackBeacon,
  packDescription,
  unpackDescription,
  packDeparture,
  unpackDeparture,
} from './compact.ts'
import { signatureOK, splitProof } from '../net/identity.ts'
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure'
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import {
  reunionKeys,
  exchangeKeys,
  publicBytes,
  cipherBytes,
  encapsulate,
  decapsulate,
  sealOnce,
  openOnce,
  sealBytesOnce,
  openBytesOnce,
} from '../net/secure.ts'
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

const domain = 'SkyOrigin/Discovery-2'
export function discoveryKeys() {
  // These keys must not be derived from the public relay's classical identity.
  const auth = ml_dsa65.keygen()
  const kem = exchangeKeys()
  const secret = generateSecretKey()
  return {
    secret,
    pub: getPublicKey(secret),
    auth,
    kem,
    issuer: '',
    verifyKey: encode(auth.publicKey),
    exchange: encode(kem.publicKey),
    destroy() {
      secret.fill(0)
      auth.secretKey.fill(0)
      kem.secretKey.fill(0)
    },
  }
}
type Keys = ReturnType<typeof discoveryKeys>
const hex = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
export type Route = {
  topic: string
  scope: Scope
  friend?: Member
  secret?: Uint8Array
  creator: boolean
  fastReturn?: boolean
}
export type Beacon = Member & {
  exchange: string
  verifyKey: string
  compact: boolean
  issuer: string
  op: 'here' | 'reply' | 'bye'
  seq: number
  pub: string
  topic: string
  until: number
}
export type Packet = {
  op: 'request' | 'decline' | 'accept' | 'offer' | 'answer' | 'cancel' | 'approved' | 'resume'
  mode?: string
  call: string
  deadline: number
  data: string
}
export const createCode = () => encode(crypto.getRandomValues(new Uint8Array(32)))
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
      if (!secret.some(Boolean)) throw Error()
      audience = [await hash(utf8.encode(JSON.stringify([domain, 'invite', code])))]
    } catch {
      throw new Error('请粘贴对方本次生成的完整邀请码。')
    }
  } else if (scope === 'friends') {
    if (!other || other.key === me.key) throw new Error('请先选择已登记的朋友。')
    audience = [me.key, other.key].sort()
    // Mask public-key bundles from passive topic subscribers. Both IDs are
    // public, so this is metadata minimization, not a shared private secret.
    secret = decode(await hash(utf8.encode(JSON.stringify([domain, worldId, 'beacon', audience]))))
  }
  const topic = await hash(utf8.encode(JSON.stringify([domain, worldId, scope, audience])))
  return { topic, scope, friend: scope === 'friends' ? other : undefined, secret, creator }
}

// A separate key from the prior secure session protects the return route. Re-open neither
// the invitation nor the normal friend topic after an unexpected interruption.
export async function reunionRoute(me: Member, other: Member, binding: [string, string], secret: Uint8Array) {
  if (binding.some((n) => !sized(n, 16)) || binding[0] === binding[1]) throw Error('缺少连接凭证')
  if (me.key === other.key) throw Error('重连身份不符')
  // Derive before yielding. Cancellation may wipe the plan immediately.
  const context = [domain, worldId, 'resume/1', [me.key, other.key].sort(), [...binding].sort()]
  return { scope: 'friends' as const, friend: other, creator: false, ...reunionKeys(secret, context) }
}

function fields(
  r: Route,
  pub: string,
  owner: Member,
  op: string,
  seq: number,
  stamp: number,
  exchange: string,
  verifyKey: string,
  received = false,
) {
  const values = [
    domain,
    worldId,
    r.scope,
    r.topic,
    pub,
    owner.key,
    owner.islandId,
    op,
    seq,
    stamp,
    exchange,
    verifyKey,
  ]
  // Two guests using the same copied code cannot pair after the host leaves.
  if (r.scope === 'invite') values.push(r.creator !== received ? 'host' : 'guest')
  return values
}
// A small transport hint asks an already subscribed room for a full beacon.
// It cannot register a peer, accept a call, or initiate address collection.
export function seek(keys: Keys, r: Route, stamp: number) {
  const role = r.scope !== 'invite' ? 'pair' : r.creator ? 'host' : 'guest'
  const body = r.secret ? sealOnce(r.secret, [domain, 'seek/1', r.topic, keys.pub, stamp], role) : role
  return finalizeEvent(
    { kind: eventKind, created_at: stamp, tags: [['t', r.topic]], content: '?' + body },
    keys.secret,
  )
}
export function isSeek(e: Event, r: Route) {
  if (
    !e.content.startsWith('?') ||
    e.content.length > 128 ||
    e.tags[0][0] !== 't' ||
    e.tags[0][1] !== r.topic
  )
    return false
  try {
    const body = e.content.slice(1)
    const role = r.secret
      ? openOnce(r.secret, [domain, 'seek/1', r.topic, e.pubkey, e.created_at], body)
      : body
    return role === (r.scope !== 'invite' ? 'pair' : r.creator ? 'guest' : 'host')
  } catch {
    return false
  }
}

export async function announce(
  me: Identity,
  keys: Keys,
  r: Route,
  op: Beacon['op'],
  seq: number,
  stamp: number,
  compact = false,
) {
  const { secret, pub } = keys
  if (keys.issuer && keys.issuer !== me.issuer) throw Error('寻找期间身份发生变化')
  keys.issuer = me.issuer
  // Departure is still dual-signed, but cannot authorize any new messages.
  const exchange = op === 'bye' ? '' : keys.exchange
  const verifyKey = op === 'bye' ? '' : keys.verifyKey
  const proof = await sign(me, fields(r, pub, me, op, seq, stamp, exchange, verifyKey))
  if (op === 'bye' && compact) {
    const bytes = packDeparture(proof, seq)
    const content =
      '!' +
      (r.secret ? sealBytesOnce(r.secret, [domain, 'bye/1', r.topic, pub, stamp], bytes) : encode(bytes))
    return finalizeEvent({ kind: eventKind, content, created_at: stamp, tags: [['t', r.topic]] }, secret)
  }
  const proofBody = { op, seq, proof, exchange, verifyKey }
  const body = r.friend ? proofBody : { ...proofBody, key: me.key, islandId: me.islandId }
  const packed = compact ? packBeacon(body) : undefined
  const content = packed
    ? '~' +
      (r.secret ? sealBytesOnce(r.secret, [domain, 'packed/1', r.topic, pub, stamp], packed) : encode(packed))
    : r.secret
      ? sealOnce(r.secret, [domain, 'presence', r.topic, pub, stamp], JSON.stringify(body))
      : JSON.stringify(body)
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
    if (!topics.has(target) || value.content.length > 18000) return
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

export async function readBeacon(e: Event, r: Route, known?: Beacon): Promise<Beacon | undefined> {
  if (e.tags[0][0] !== 't' || e.tags[0][1] !== r.topic) return
  const compact = e.content.startsWith('~') || e.content.startsWith('!')
  let body
  try {
    if (e.content.length > 18000) return
    if (e.content.startsWith('!')) {
      if (!known?.compact || known.pub !== e.pubkey || known.topic !== r.topic || known.op === 'bye') return
      const value = e.content.slice(1)
      const bytes = r.secret
        ? openBytesOnce(r.secret, [domain, 'bye/1', r.topic, e.pubkey, e.created_at], value)
        : decode(value)
      body = {
        op: 'bye',
        ...unpackDeparture(bytes, known.issuer),
        exchange: '',
        verifyKey: '',
        ...(r.friend ? {} : { key: known.key, islandId: known.islandId }),
      }
    } else if (compact) {
      const value = e.content.slice(1)
      const bytes = r.secret
        ? openBytesOnce(r.secret, [domain, 'packed/1', r.topic, e.pubkey, e.created_at], value)
        : decode(value)
      body = unpackBeacon(bytes, !!r.friend)
    } else {
      const raw = r.secret
        ? openOnce(r.secret, [domain, 'presence', r.topic, e.pubkey, e.created_at], e.content)
        : e.content
      body = parse(raw, 13000)
    }
  } catch {
    return
  }
  if (
    !exact(
      body,
      r.friend ? 'op seq proof exchange verifyKey' : 'op seq proof exchange verifyKey key islandId',
    ) ||
    (body.op !== 'here' && body.op !== 'reply' && body.op !== 'bye') ||
    !positive(body.seq) ||
    typeof body.exchange !== 'string' ||
    typeof body.verifyKey !== 'string' ||
    (body.op === 'bye'
      ? body.exchange !== '' || body.verifyKey !== ''
      : !sized(body.exchange, publicBytes) || !sized(body.verifyKey, 1952)) ||
    !signatureOK(body.proof)
  )
    return
  const { key, islandId } = r.friend ?? body
  if (
    !sized(key, 32) ||
    !safeId(islandId) ||
    !(await verify(
      key,
      fields(
        r,
        e.pubkey,
        { key, islandId },
        body.op,
        body.seq,
        e.created_at,
        body.exchange,
        body.verifyKey,
        true,
      ),
      body.proof,
    ))
  )
    return
  return {
    key,
    islandId,
    pub: e.pubkey,
    compact,
    issuer: splitProof(body.proof).issuer,
    exchange: body.exchange,
    verifyKey: body.verifyKey,
    op: body.op,
    seq: body.seq,
    topic: r.topic,
    until: e.created_at + liveSeconds,
  }
}

// Each directed event gets a fresh X-Wing encapsulation. Authenticate its
// entire ciphertext under the delegated signing key in the verified beacon.
const directive = (topic: string, from: string, to: string, time: number) => [
  domain,
  'direct',
  topic,
  from,
  to,
  time,
]
export function deliver(keys: Keys, recipient: Beacon, packet: Packet, now: number) {
  const { topic, pub } = recipient
  const raw = JSON.stringify({ domain, topic, ...packet })
  if (utf8.encode(raw).length > 55000) throw Error('连接信息过长，请改用手动连接。')
  const { sharedSecret, cipher } = encapsulate(recipient.exchange)
  const aad = directive(topic, keys.pub, pub, now)
  try {
    const compressed = recipient.compact && ['offer', 'answer', 'approved', 'resume'].includes(packet.op)
    const body = compressed
      ? '~' + sealBytesOnce(sharedSecret, [...aad, cipher, 'sdp/1'], packDescription(raw, keys.issuer))
      : sealOnce(sharedSecret, [...aad, cipher], raw)
    const proof = encode(
      ml_dsa65.sign(utf8.encode(JSON.stringify([...aad, cipher, body])), keys.auth.secretKey),
    )
    const content = JSON.stringify([cipher, body, proof])
    return finalizeEvent({ kind: eventKind, created_at: now, tags: [['p', pub]], content }, keys.secret)
  } finally {
    sharedSecret.fill(0)
  }
}
export function openPacket(e: Event, keys: Keys, sender: Beacon, now: number): Packet | undefined {
  if (
    e.pubkey !== sender.pub ||
    e.tags[0][0] !== 'p' ||
    e.tags[0][1] !== keys.pub ||
    e.content.length > 96000
  )
    return
  let m
  try {
    const tuple = JSON.parse(e.content)
    if (!Array.isArray(tuple) || tuple.length !== 3) return
    const [cipher, body, proof] = tuple
    const aad = directive(sender.topic, sender.pub, keys.pub, e.created_at)
    if (
      !sized(cipher, cipherBytes) ||
      !sized(proof, 3309) ||
      typeof body !== 'string' ||
      body.length > 75000 ||
      !ml_dsa65.verify(
        decode(proof),
        utf8.encode(JSON.stringify([...aad, cipher, body])),
        decode(sender.verifyKey),
      )
    )
      return
    const shared = decapsulate(cipher, keys.kem.secretKey)
    try {
      m = body.startsWith('~')
        ? unpackDescription(openBytesOnce(shared, [...aad, cipher, 'sdp/1'], body.slice(1)), sender.issuer)
        : parse(openOnce(shared, [...aad, cipher], body), 55000)
    } finally {
      shared.fill(0)
    }
  } catch {
    return
  }
  if (
    !exact(
      m,
      m.op === 'approved' || m.op === 'resume'
        ? 'domain topic op call deadline data mode'
        : 'domain topic op call deadline data',
    ) ||
    m.domain !== domain ||
    m.topic !== sender.topic ||
    !sized(m.call, 16) ||
    !positive(m.deadline) ||
    m.deadline <= now ||
    m.deadline > e.created_at + callSeconds + 30 ||
    typeof m.op !== 'string' ||
    !['request', 'decline', 'accept', 'cancel', 'offer', 'answer', 'approved', 'resume'].includes(m.op) ||
    ((m.op === 'approved' || m.op === 'resume') &&
      (!sender.compact ||
        typeof m.mode !== 'string' ||
        !['', 'stun', 'turn', 'turn-only'].includes(m.mode))) ||
    (m.op === 'request' && m.deadline !== e.created_at + callSeconds) ||
    (m.op === 'offer' || m.op === 'answer' || m.op === 'approved' || m.op === 'resume'
      ? typeof m.data !== 'string' || !m.data || m.data.length > 48000
      : m.data !== '' &&
        !(
          (m.op === 'request' || m.op === 'accept') &&
          (m.data === 'stun' || m.data === 'turn' || m.data === 'turn-only')
        ))
  )
    return
  return {
    op: m.op as Packet['op'],
    call: m.call,
    deadline: m.deadline,
    data: m.data as string,
    ...(typeof m.mode === 'string' ? { mode: m.mode } : {}),
  }
}
