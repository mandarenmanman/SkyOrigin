import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createIdentity, makeCard, checkCard, nonce, worldId, sign, protocol } from '../src/net/protocol.ts'
import { available, checkEntry, Directory, issueEntry, validNode, uniqueNodes } from '../src/relay/entry.ts'
import { knock, validKnock, reply, validReply } from '../src/relay/wire.ts'

const samples = [
  ...(await readFile(new URL('../PROTOCOL.md', import.meta.url), 'utf8')).matchAll(
    /```json\s+([\s\S]+?)\s+```/g,
  ),
].map((m) => JSON.parse(m[1]))
const entry = samples.find((x) => x.type === 'relay/1')
const card = samples.find((x) => x.type === 'card' && x.owner === entry.owner)
const host = await createIdentity('host')
const guest = await createIdentity('guest')
const now = 1797336000
const nodes = entry.relays
const [a, b] = nodes

test('R03 双节点协议样例可验签，绑定公开名片、世界、分享范围与节点顺序', async () => {
  const owner = { key: entry.owner, islandId: entry.islandId }
  const check = (e) => checkEntry(e, owner, guest.key, card, entry.worldId)
  assert.ok(await checkCard(card, entry.worldId))
  assert.ok(await check(entry))
  assert.ok(available(entry, now))
  assert.ok(!available(entry, entry.expiresAt))
  assert.ok(!(await checkEntry(entry, owner, guest.key, undefined, entry.worldId)))
  assert.ok(!(await checkEntry(entry, owner, guest.key, card)))
  for (const changes of [
    { expiresAt: entry.expiresAt + 1 },
    { seq: 8 },
    { audience: guest.key },
    { owner: host.key },
    { islandId: 'other' },
    { relays: [b, a] },
    { relays: [{ ...a, url: 'wss://test.invalid' }, b] },
    { relays: [] },
    { token: 'forbidden' },
  ])
    assert.equal(await check({ ...entry, ...changes }), false)
})
test('R03 仅接受可公开的规范 WSS 地址和不重复的节点', () => {
  for (const url of [
    'ws://test',
    'https://test',
    'wss://x/../',
    'wss://x?key=1',
    'wss://a@host/',
    'wss://a:0x1/',
    'wss://x/#a',
    'wss://x\\y',
    'wss://x /x',
    'wss://x/ "',
  ])
    assert.ok(!validNode({ ...a, url }), url)
  assert.ok(validNode({ ...a, url: 'wss://[::1]:9443/relay' }))
  assert.ok(validNode({ ...a, url: 'wss://127.0.0.1:1234/relay' }))
  assert.ok(!uniqueNodes([a, a]))
  assert.ok(!uniqueNodes([a, { ...b, url: a.url }]))
  assert.ok(!uniqueNodes([{ ...a, secret: 1 }]))
  assert.ok(uniqueNodes([]))
})
test('R04/R06 保存撤回和到期水位，冲突停止转发，私发独立计数', async () => {
  const directory = new Directory()
  const issue = (seq, list = nodes, who = 'public', ttl = 50) => issueEntry(host, who, seq, now + ttl, list)
  const pub = await issue(1)
  const named = await issue(1, [b], guest.key)
  assert.ok(await checkEntry(pub, host, guest.key, await makeCard(host, '云', 1)))
  assert.ok(await checkEntry(named, host, guest.key))
  assert.ok(!(await checkEntry(named, host, host.key)))
  assert.equal(directory.merge(pub, now), 'new')
  assert.equal(directory.merge(named, now), 'new')
  assert.deepEqual(directory.routes(host.key, guest.key, now), [named, pub])
  assert.equal(directory.broadcast(host.key, now), pub)
  assert.equal(directory.merge(await issue(1, [b]), now), 'conflict')
  assert.equal(directory.merge(pub, now), 'duplicate')
  assert.equal(directory.broadcast(host.key, now), undefined)
  const revoke = await issue(2, [])
  assert.equal(directory.merge(revoke, now), 'withdrawn')
  assert.equal(directory.merge(pub, now), 'old')
  assert.equal(directory.broadcast(host.key, now), revoke)
  assert.equal(directory.merge(await issue(3, nodes, 'public', 0), now), 'expired')
  assert.equal(directory.merge(await issue(2, nodes), now), 'old')
  assert.deepEqual(directory.routes(host.key, guest.key, now), [named])
  assert.deepEqual(directory.routes(host.key, guest.key, now + 50), [])
})
test('R07/R08 接洽请求、双方许可、直连信令均绑定本次随机数与身份', async () => {
  const permit = await issueEntry(host, 'public', 1, now + 100, nodes)
  const k = await knock(guest, a.id, host, permit.signature, now)
  assert.ok(await validKnock(k, a.id, worldId, now))
  for (const alt of [
    { ...k, permit: entry.signature },
    { ...k, call: nonce() },
    { ...k, from: host.key },
    { ...k, deadline: now + 91 },
  ])
    assert.ok(!(await validKnock(alt, a.id, worldId, now)))
  assert.ok(!(await validKnock(k, b.id, worldId, now)))
  assert.ok(!(await validKnock(k, a.id, worldId, now + 90)))
  const yes = await reply(host, k, 'accept')
  assert.ok(await validReply(yes, k, now))
  assert.ok(!(await validReply({ ...yes, op: 'decline' }, k, now)))
  assert.ok(!(await validReply(await reply(guest, k, 'accept'), k, now)))
  assert.ok(!(await validReply(await reply(host, k, 'accept', '书页正文'), k, now)))
  const next = await knock(guest, a.id, host, permit.signature, now)
  assert.ok(!(await validReply({ ...yes, call: next.call }, next, now)))
  const data = JSON.stringify({ type: 'chat/1' })
  assert.ok(!(await validReply(await reply(guest, k, 'offer', data), k, now)))
  const sdp =
    'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 00\r\na=candidate:1 1 UDP 1 127.0.0.1 1 typ host\r\n'
  const ticket = nonce()
  const offer = {
    protocol,
    worldId,
    type: 'offer',
    key: guest.key,
    islandId: guest.islandId,
    ticket,
    to: '',
    services: [],
    sdp,
  }
  const signed = { ...offer, signature: await sign(guest, Object.values(offer)) }
  assert.ok(await validReply(await reply(guest, k, 'offer', JSON.stringify(signed)), k, now))
  assert.ok(
    !(await validReply(
      await reply(guest, k, 'offer', JSON.stringify({ ...signed, ticket: nonce() })),
      k,
      now,
    )),
  )
})
