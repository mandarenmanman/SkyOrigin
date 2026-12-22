import { publicBytes } from '../net/secure.ts'
import { signatureOK } from '../net/identity.ts'
import { safeId } from '../ids.ts'
import { readSignal } from '../net/direct.ts'
import {
  exact,
  nonce,
  positive,
  sign,
  sized,
  verify,
  worldId,
  type Identity,
  type Member,
} from '../net/protocol.ts'
import { nowSeconds } from './entry.ts'

const wire = 'SkyOrigin/Signal-2'
export const limit = 65536
export const loginFields = (
  id: string,
  client: string,
  salt: string,
  world: string,
  m: Member,
  exchange: string,
  cipher: string,
) => [wire, 'login', id, client, salt, world, m.islandId, m.key, exchange, cipher]
export type Hello = {
  op: 'node'
  client: string
  salt: string
  id: string
  exchange: string
  capability: 'signal'
  ttl: number
  capacity: number
  signature: string
}
export const greeting = (m: Omit<Hello, 'signature'>) => [
  wire,
  'node',
  m.client,
  m.salt,
  m.id,
  m.capability,
  m.ttl,
  m.capacity,
  m.exchange,
]
export async function checkHello(m: unknown, id: string, client: string): Promise<boolean> {
  if (!exact(m, 'op client salt id capability ttl capacity exchange signature')) return false
  const hello = m as Hello
  return (
    hello.op === 'node' &&
    hello.client === client &&
    hello.id === id &&
    sized(client, 16) &&
    sized(hello.salt, 16) &&
    sized(hello.exchange, publicBytes) &&
    hello.capability === 'signal' &&
    positive(hello.ttl) &&
    hello.ttl <= 3600 &&
    positive(hello.capacity) &&
    (await verify(id, greeting(hello), hello.signature))
  )
}
export type Knock = {
  op: 'knock'
  call: string
  node: string
  world: string
  from: string
  islandId: string
  owner: string
  target: string
  permit: string
  deadline: number
  signature: string
}
const intent = (k: Omit<Knock, 'signature'>) => [
  wire,
  'knock',
  k.node,
  k.world,
  k.call,
  k.from,
  k.islandId,
  k.owner,
  k.target,
  k.permit,
  k.deadline,
]
export async function knock(
  me: Identity,
  node: string,
  host: Member,
  permit: string,
  now = nowSeconds(),
): Promise<Knock> {
  const data = {
    op: 'knock' as const,
    call: nonce(),
    node,
    world: worldId,
    from: me.key,
    islandId: me.islandId,
    owner: host.key,
    target: host.islandId,
    permit,
    deadline: now + 90,
  }
  return { ...data, signature: await sign(me, intent(data)) }
}
export async function validKnock(value: unknown, node: string, world = worldId, now = nowSeconds()) {
  if (!exact(value, 'op call node world from islandId owner target permit deadline signature')) return false
  const m = value as Knock
  return (
    m.op === 'knock' &&
    m.world === world &&
    m.node === node &&
    sized(m.call, 16) &&
    safeId(m.islandId) &&
    safeId(m.target) &&
    m.from !== m.owner &&
    m.islandId !== m.target &&
    sized(m.owner, 32) &&
    signatureOK(m.permit) &&
    positive(m.deadline) &&
    m.deadline > now &&
    m.deadline <= now + 120 &&
    (await verify(m.from, intent(m), m.signature))
  )
}
export type Stage = 'accept' | 'decline' | 'offer' | 'answer'
export type Reply = { op: Stage; call: string; data: string; signature: string }
const use = (k: Knock, op: Stage, data: string) => [wire, op, k.node, k.world, k.call, k.signature, data]
export async function reply(me: Identity, k: Knock, op: Stage, data = ''): Promise<Reply> {
  return { op, call: k.call, data, signature: await sign(me, use(k, op, data)) }
}
export async function validReply(value: unknown, k: Knock, now = nowSeconds()) {
  if (!exact(value, 'op call data signature')) return false
  const m = value as Reply
  if (
    !['accept', 'decline', 'offer', 'answer'].includes(m.op) ||
    k.deadline <= now ||
    m.call !== k.call ||
    typeof m.data !== 'string' ||
    m.data.length > 48000
  )
    return false
  const visitor = m.op === 'offer'
  const sender = visitor ? k.from : k.owner
  if (!(await verify(sender, use(k, m.op, m.data), m.signature))) return false
  if (m.op === 'accept' || m.op === 'decline') return m.data === ''
  try {
    const endpoint = visitor ? { islandId: k.target, key: k.owner } : { islandId: k.islandId, key: k.from }
    const signal = await readSignal(m.data, endpoint, k.world)
    return (
      signal.type === m.op && signal.key === sender && signal.islandId === (visitor ? k.islandId : k.target)
    )
  } catch {
    return false
  }
}
