import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { fixture } from './relay-fixture.mjs'
import { worldId, nonce, sign, createIdentity } from '../src/net/protocol.ts'
import { Handshake } from '../src/net/secure.ts'
import { knock, greeting, checkHello, loginFields, reply } from '../src/relay/wire.ts'
import { issueEntry } from '../src/relay/entry.ts'

const f = await fixture()
const host = await createIdentity('host')
const visitor = await createIdentity('visitor')
const other = await createIdentity('other')
let now = 1797336000
const peers = new Set()
const open = async (node, who, world = worldId, expected = 'ready', old) => {
  const ws = new WebSocket(node.url, { ca: f.cert, handshakeTimeout: 4000 })
  peers.add(ws)
  ws.on('close', () => peers.delete(ws))
  const secure = new Handshake()
  ws.on('close', () => secure.close())
  const send = (data) => {
    const raw = JSON.stringify(data)
    if (!secure.stream) return ws.send(raw)
    for (const frame of secure.stream.encode(raw)) ws.send(frame)
  }
  async function read() {
    const [raw, binary] = await once(ws, 'message', { signal: AbortSignal.timeout(4000) })
    assert.equal(binary, Boolean(secure.stream))
    return JSON.parse(binary ? secure.stream.decode(raw) : String(raw))
  }
  async function exchange(data) {
    const incoming = read()
    send(data)
    return incoming
  }
  await once(ws, 'open')
  const client = nonce()
  const h = await exchange({ op: 'probe', client })
  assert.ok(await checkHello(h, node.id, client))
  assert.ok(!(await checkHello(h, who.key, client)))
  assert.ok(!(await checkHello(h, node.id, nonce())))
  assert.ok(!(await checkHello({ ...h, capacity: h.capacity + 1 }, node.id, client)))
  assert.ok(!(await checkHello({ ...h, exchange: h.exchange.slice(1) }, node.id, client)))
  const cipher = secure.respond(h.exchange, greeting(h))
  ws.send(JSON.stringify({ op: 'establish', cipher }))
  const auth = old ?? {
    op: 'login',
    world,
    key: who.key,
    islandId: who.islandId,
    signature: await sign(who, loginFields(node.id, client, h.salt, world, who, h.exchange, cipher)),
  }
  const r = await exchange(auth)
  assert.deepEqual(r, expected === 'ready' ? { op: 'ready' } : { op: 'error', why: expected })
  return { ws, read, send, exchange, auth }
}
try {
  const node = await f.start({
    worlds: [worldId],
    accounts: [host.key, visitor.key],
    capacity: 12,
    maxCalls: 1,
    ttl: 8,
    clock: () => now,
  })
  await open(node, other, worldId, 'denied')
  await open(node, host, 'wrong', 'denied')
  const p = await open(node, host)
  await open(node, host, worldId, 'denied', p.auth)
  assert.equal(node.stats().denied, 3)
  const v = await open(node, visitor)
  const listen = { op: 'listen' }
  assert.deepEqual(await p.exchange(listen), { op: 'listening', until: now + 8 })
  const duplicate = await open(node, host)
  assert.deepEqual(await duplicate.exchange(listen), { op: 'error', why: 'busy' })
  const permit = await issueEntry(host, visitor.key, 1, now + 8, [node.info])
  const k = await knock(visitor, node.id, host, permit.signature, now)
  const get = p.read()
  v.send(k)
  assert.deepEqual(await get, k)
  assert.equal(node.stats().calls, 1)
  const no = await reply(host, k, 'decline')
  const denial = v.read()
  p.send(no)
  assert.deepEqual(await denial, no)
  assert.equal((await v.exchange(k)).why, 'expired')
  now += 6
  assert.deepEqual(await p.exchange(listen), { op: 'listening', until: now + 8 })
  now += 2
  node.expire()
  assert.equal(node.stats().active, 1)
  now += 6
  const expired = p.read()
  node.expire()
  assert.deepEqual(await expired, { op: 'expired' })
  assert.equal(node.stats().active, 0)
  assert.equal((await v.exchange(await knock(visitor, node.id, host, permit.signature, now))).why, 'offline')
  await p.exchange(listen)
  assert.deepEqual(await p.exchange({ op: 'stop' }), { op: 'stopped' })
  assert.equal(node.stats().active, 0)
  await p.exchange(listen)
  const k2 = await knock(visitor, node.id, host, permit.signature, now)
  const incoming = p.read()
  v.send(k2)
  await incoming
  assert.equal((await v.exchange(await reply(visitor, k2, 'offer', '正文'))).why, 'invalid')
  assert.equal(node.stats().offers, 0)
  assert.equal(node.stats().calls, 0)
  const bad = await open(node, visitor)
  assert.equal((await bad.exchange({ op: 'chat', text: '正文' })).why, 'invalid')
  const capped = await f.start({ capacity: 1 })
  await open(capped, host)
  await assert.rejects(open(capped, visitor), /503/)
  assert.equal(capped.stats().full, 1)
  console.log(
    'R04/R05/R07 真实 WSS 挑战、准入拒绝、满载、重复登记、续期、到期、立即撤销、拒绝越序消息和正文均通过。',
  )
} finally {
  for (const ws of peers) ws.terminate()
  await f.close()
}
