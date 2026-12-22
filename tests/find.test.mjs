import assert from 'node:assert/strict'
import test from 'node:test'
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { createIdentity, nonce, sign, worldId } from '../src/net/protocol.ts'
import { readSignal } from '../src/net/direct.ts'
import { Harbor } from '../src/net/harbor.ts'
import { Finder } from '../src/discovery/finder.ts'
import { eventKind, liveSeconds, callSeconds } from '../src/discovery/mode.ts'
import {
  discoveryKeys,
  announce,
  readBeacon,
  routeFor,
  checkEvent,
  seek,
  isSeek,
  createCode,
  deliver,
  openPacket,
} from '../src/discovery/wire.ts'
import { publicURLs, frame } from '../src/discovery/transport.ts'
import { sameComputer } from '../scripts/nearby.mjs'
import { nowSeconds } from '../src/relay/entry.ts'

const a = await createIdentity('a')
const b = await createIdentity('b')
const c = await createIdentity('c')
const sk = discoveryKeys(),
  other = discoveryKeys()
const from = sk.pub,
  to = other.pub
const now = nowSeconds()
const local = await routeFor(a, 'local')
const known = () => true
const checked = (event, t = now, r = local) => checkEvent(event, t, to, new Set([r.topic]), known)

test('本机发现仅接受回环来源，同源且同端口，公共服务只用规范 WSS 地址', () => {
  const req = {
    headers: { host: '127.0.0.1:4173', origin: 'http://127.0.0.1:4173' },
    socket: { remoteAddress: '127.0.0.1' },
  }
  assert.ok(sameComputer(req))
  for (const origin of [
    'null',
    'http://localhost:4173',
    'http://127.0.0.1:4174',
    undefined,
    'https://unrelated.invalid',
  ])
    assert.equal(sameComputer({ ...req, headers: { ...req.headers, origin } }), false)
  assert.equal(sameComputer({ ...req, socket: { remoteAddress: '192.0.2.1' } }), false)
  assert.equal(
    sameComputer({ ...req, headers: { host: 'example.org', origin: 'http://example.org' } }),
    false,
  )
  assert.deepEqual(publicURLs('wss://example.org\nwss://example.org/'), ['wss://example.org/'])
  for (const url of [
    '',
    'https://example.org',
    'ws://localhost',
    'wss://user:pass@example.org',
    'wss://example.org?a=1',
    'wss://example.org#frag',
    'wss://a wss://b wss://c wss://d',
  ])
    assert.throws(() => publicURLs(url))
  assert.deepEqual(frame('["EOSE","test"]'), ['EOSE', 'test'])
  assert.throws(() => frame('["EVENT","test",{"a":1,"\\u0061":2}]'))
  assert.equal(frame('{"frame":[]}'), undefined)
  assert.equal(frame('x'.repeat(140000)), undefined)
})

test('在场补发仍带有经过核验的临时公钥，离线公告仍须双签且不再委托密钥', async () => {
  const reply = await announce(a, sk, local, 'reply', 2, now)
  const bye = await announce(a, sk, local, 'bye', 3, now)
  const active = await readBeacon(checked(reply), local)
  assert.equal(active.op, 'reply')
  assert.equal(active.exchange, sk.exchange)
  assert.equal(active.verifyKey, sk.verifyKey)
  const stop = await readBeacon(checked(bye), local)
  assert.equal(stop.op, 'bye')
  assert.equal(stop.key, a.key)
  assert.equal(stop.exchange + stop.verifyKey, '')
  assert.ok(bye.content.length + 4000 < reply.content.length)
  const invalid = { ...JSON.parse(bye.content), proof: JSON.parse(reply.content).proof }
  assert.equal(await readBeacon({ ...bye, content: JSON.stringify(invalid) }, local), undefined)
})

test('签名在线消息限定时间、临时公钥、主题与唯一标签，不能用中继身份代签岛主', async () => {
  const e = await announce(a, sk, local, 'here', 1, now)
  assert.equal((await readBeacon(checked(e), local)).key, a.key)
  for (const change of [
    { kind: eventKind + 1 },
    { content: e.content + ' ' },
    { sig: 'a'.repeat(128) },
    { id: 'b'.repeat(64) },
    { extra: 1 },
    { pubkey: to },
    {
      tags: [
        ['t', local.topic],
        ['p', to],
      ],
    },
  ])
    assert.equal(checked({ ...e, ...change }), undefined)
  assert.equal(checked(e, now + liveSeconds), undefined)
  assert.equal(checked(e, now - 16), undefined)
  const altered = finalizeEvent(
    { kind: eventKind, tags: e.tags, created_at: now, content: e.content },
    generateSecretKey(),
  )
  assert.ok(checked(altered))
  assert.equal(await readBeacon(altered, local), undefined)
  const moved = finalizeEvent(
    {
      kind: eventKind,
      tags: e.tags,
      created_at: now,
      content: JSON.stringify({ ...JSON.parse(e.content), op: 'bye' }),
    },
    sk.secret,
  )
  assert.equal(await readBeacon(moved, local), undefined)
})

test('已登记朋友互选同一主题，旁人无权替换身份，公开事件不含岛屿编号和长期公钥', async () => {
  const left = await routeFor(a, 'friends', b),
    right = await routeFor(b, 'friends', a)
  assert.equal(left.topic, right.topic)
  assert.notEqual(left.topic, (await routeFor(a, 'friends', c)).topic)
  assert.notEqual(left.topic, local.topic)
  const e = await announce(a, sk, left, 'here', 8, now)
  assert.ok(!e.content.includes('proof') && !e.content.includes(a.issuer))
  assert.ok(!e.content.includes(a.key) && !e.content.includes(b.key))
  assert.equal((await readBeacon(checked(e, now, right), right)).key, a.key)
  assert.equal(await readBeacon(e, { ...right, friend: c }), undefined)
  await assert.rejects(routeFor(a, 'friends', a))
})

test('邀请码用加密身份消息，生成者和加入者相互验证，两个加入者不能配对', async () => {
  const code = createCode()
  const host = await routeFor(a, 'invite', undefined, code, true)
  const guest = await routeFor(b, 'invite', undefined, code)
  const extra = await routeFor(c, 'invite', undefined, code)
  const wrong = await routeFor(b, 'invite', undefined, createCode())
  assert.equal(host.topic, guest.topic)
  const e = await announce(a, sk, host, 'here', 1, now)
  for (const field of [a.key, code, 'islandId', '"proof"']) assert.ok(!JSON.stringify(e).includes(field))
  assert.equal((await readBeacon(e, guest)).key, a.key)
  assert.equal(await readBeacon(e, wrong), undefined)
  const reply = await announce(b, other, guest, 'here', 3, now)
  assert.equal((await readBeacon(reply, host)).key, b.key)
  assert.equal(await readBeacon(reply, extra), undefined)
  for (const bad of ['test', '', code + 'x', 'A'.repeat(43)])
    await assert.rejects(routeFor(a, 'invite', undefined, bad))
})

test('加密协商须核对目标、在场身份、时限和主题。非协商消息不能携带地址', async () => {
  const peer = await readBeacon(await announce(a, sk, local, 'here', 1, now), local)
  const destination = await readBeacon(await announce(b, other, local, 'here', 1, now), local)
  const packet = { op: 'request', call: nonce(), deadline: now + callSeconds, data: '' }
  const e = deliver(sk, destination, packet, now)
  assert.ok(checked(e))
  assert.equal(
    checkEvent(e, now, to, new Set(), () => false),
    undefined,
  )
  assert.equal(openPacket(e, other, peer, packet.deadline), undefined)
  assert.equal(openPacket(e, sk, peer, now), undefined)
  assert.equal(openPacket(e, other, { ...peer, topic: 'wrong' }, now), undefined)
  assert.deepEqual(openPacket(e, other, peer, now), packet)
  for (const bad of [
    { op: 'publish' },
    { op: 'accept', data: 'host-address' },
    { data: 'offer' },
    { extra: 1 },
    { call: 'x' },
    { deadline: now + 999 },
  ])
    assert.equal(
      openPacket(deliver(sk, destination, { ...packet, ...bad }, now), other, peer, now),
      undefined,
    )
  for (const mode of ['turn', 'turn-only']) {
    for (const op of ['request', 'accept']) {
      const intent = { ...packet, op, data: mode }
      assert.deepEqual(openPacket(deliver(sk, destination, intent, now), other, peer, now), intent)
    }
    for (const bad of [
      { op: 'cancel', data: mode },
      { op: 'request', data: 'turn:injected.invalid' },
      { op: 'accept', data: JSON.stringify({ mode }) },
    ]) {
      assert.equal(
        openPacket(deliver(sk, destination, { ...packet, ...bad }, now), other, peer, now),
        undefined,
      )
    }
  }
  const signal = { ...packet, op: 'answer', data: 'a=candidate: private.local' }
  const out = deliver(sk, destination, signal, now)
  assert.ok(!out.content.includes('private.local'))
  assert.deepEqual(openPacket(out, other, peer, now), signal)
  assert.throws(() => deliver(sk, destination, { ...signal, data: 'x'.repeat(64000) }, now))
})

test('轻量问询只触发公告，邀请码、角色、话题、时间和真实身份分别核验', async () => {
  const code = createCode()
  const host = await routeFor(a, 'invite', undefined, code, true)
  const join = await routeFor(b, 'invite', undefined, code)
  const hello = seek(sk, host, now)
  assert.ok(hello.content.length < 100)
  assert.ok(isSeek(checked(hello, now, join), join))
  assert.equal(isSeek(hello, host), false)
  assert.equal(isSeek({ ...hello, created_at: now + 1 }, join), false)
  assert.equal(isSeek(hello, await routeFor(c, 'invite', undefined, createCode())), false)
  assert.equal(await readBeacon(hello, join), undefined)
  assert.ok(!JSON.stringify(hello).includes(a.key))
  const full = await announce(a, sk, host, 'here', 6, now)
  const compact = await announce(a, sk, host, 'here', 6, now, true)
  const peer = await readBeacon(checked(compact, now, join), join)
  assert.ok(compact.content.length < full.content.length * 0.8)
  assert.equal(peer.issuer, a.issuer)
  assert.equal(peer.verifyKey, sk.verifyKey)
  assert.equal(peer.exchange, sk.exchange)
  assert.equal(peer.compact, true)
  for (const field of [a.issuer, a.key, code, sk.exchange, sk.verifyKey])
    assert.ok(!compact.content.includes(field))
  const bye = await announce(a, sk, host, 'bye', 7, now, true)
  assert.ok(bye.content.length < 4700)
  assert.equal(await readBeacon(bye, join), undefined)
  assert.equal((await readBeacon(checked(bye, now, join), join, peer)).op, 'bye')
  for (const bad of [
    { issuer: b.issuer },
    { key: b.key },
    { pub: other.pub },
    { topic: local.topic },
    { compact: false },
  ])
    assert.equal(await readBeacon(bye, join, { ...peer, ...bad }), undefined)
  const corrupt = { ...bye, content: bye.content.slice(0, 42) + '!' + bye.content.slice(43) }
  assert.equal(await readBeacon(corrupt, join, peer), undefined)
})

test('精简提议和应答还原为逐字节相同的双签名，缓存公钥错配时拒收', async () => {
  const source = await readBeacon(await announce(a, sk, local, 'here', 1, now, true), local)
  const target = await readBeacon(await announce(b, other, local, 'reply', 2, now, true), local)
  for (const op of ['approved', 'resume', 'offer', 'answer']) {
    const type = op === 'answer' ? 'answer' : 'offer'
    const m = {
      protocol: 'SkyOrigin/0.2',
      worldId,
      type,
      key: a.key,
      islandId: a.islandId,
      ticket: nonce(),
      to: type === 'offer' ? '' : b.key,
      services: ['resume/1', 'resume-fast/1'],
      sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 22\r\na=candidate:1 1 udp 1 192.0.2.1 1234 typ relay\r\n',
    }
    m.signature = await sign(a, Object.values(m))
    const packet = {
      op,
      call: nonce(),
      deadline: now + callSeconds,
      data: JSON.stringify(m),
      ...(['approved', 'resume'].includes(op) ? { mode: 'turn-only' } : {}),
    }
    const event = deliver(sk, target, packet, now)
    const fallback = deliver(sk, { ...target, compact: false }, packet, now)
    assert.ok(fallback.content.length - event.content.length > 4800)
    assert.ok(!event.content.includes(a.issuer))
    assert.deepEqual(openPacket(event, other, source, now), packet)
    assert.deepEqual(
      await readSignal(openPacket(event, other, source, now).data, b, worldId, false, 'turn-only'),
      m,
    )
    const wrong = openPacket(event, other, { ...source, issuer: c.issuer }, now)
    await assert.rejects(readSignal(wrong.data, b, worldId, false, 'turn-only'))
    for (const change of [{ mode: 'etc' }, { mode: 'turn:example.invalid' }])
      assert.equal(
        openPacket(deliver(sk, target, { ...packet, ...change }, now), other, source, now),
        undefined,
      )
    assert.throws(() => deliver({ ...sk, issuer: c.issuer }, target, packet, now))
  }
})

test('地址探测和 TURN 分别授权。文件及普通发现拒绝 relay，仅中转拒绝所有直连候选', async () => {
  async function input(type) {
    const m = {
      protocol: 'SkyOrigin/0.2',
      worldId,
      type: 'answer',
      key: a.key,
      islandId: a.islandId,
      ticket: nonce(),
      to: b.key,
      services: [],
      sdp:
        'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 22\r\na=candidate:1 1 udp 1 192.0.2.1 1234 typ ' +
        type +
        '\r\n',
    }
    m.signature = await sign(a, Object.values(m))
    return JSON.stringify(m)
  }
  const address = await input('srflx raddr 0.0.0.0 rport 0')
  await assert.rejects(readSignal(address, b))
  assert.ok(await readSignal(address, b, worldId, true))
  for (const type of ['relay', 'prflx', 'relay typ host', 'hostile'])
    await assert.rejects(readSignal(await input(type), b, worldId, true))
  const via = await input('relay raddr 0.0.0.0 rport 0')
  await assert.rejects(readSignal(via, b))
  for (const mode of ['turn', 'turn-only']) assert.ok(await readSignal(via, b, worldId, false, mode))
  await assert.rejects(readSignal(address, b, worldId, true, 'turn-only'))
  await assert.rejects(readSignal(await input('host'), b, worldId, false, 'turn-only'))
  await assert.rejects(readSignal(await input('relay typ host'), b, worldId, false, 'turn-only'))
  assert.ok(await readSignal(address, b, worldId, false, 'turn'))
})

test('受邀世界拒绝陌生身份，同一公钥不得冒领另一岛屿', () => {
  const h = new Harbor(
    {},
    () => {},
    () => true,
  )
  h.me = a
  h.chart.register(a)
  h.chart.register(b)
  assert.ok(h.compatible(c))
  assert.equal(h.compatible(a), false)
  assert.equal(h.compatible({ ...b, islandId: 'c' }), false)
  assert.equal(h.compatible({ ...c, islandId: 'b' }), false)
  h.certified = { me: a, members: [a, b], name: 'test' }
  assert.equal(h.compatible(c), false)
  assert.ok(h.compatible(b))
})

function fake(me, pub, target, stun) {
  const sent = [],
    started = []
  const h = {
    me,
    shop: { watching: false },
    mode: 'quiet',
    relay: { contact: {} },
    peers: new Map(),
    metrics: { signal: { requests: 0 } },
    compatible: (p) => p.key === target.key,
    name: () => target.islandId,
    create(source, useStun, turn) {
      started.push(turn ? [source, useStun, turn.mode] : [source, useStun])
      return (h.pending = {
        offer: async () => 'test',
        active: false,
        close: () => {
          h.pending = undefined
        },
      })
    },
  }
  const f = new Finder(h, () => {})
  f.room = {
    pub,
    enabled: true,
    stun,
    peers: new Map([[target.pub, target]]),
    send(peer, msg) {
      sent.push(msg)
      return true
    },
    close() {},
  }
  return { f, h, sent, started }
}
const beacon = (m, pub) => ({
  key: m.key,
  islandId: m.islandId,
  pub,
  topic: local.topic,
  until: nowSeconds() + liveSeconds,
})
test('精简协商仍需当前申请和明确同意，主动退出、过期及非原会话不能借用重拨', async (t) => {
  const old = globalThis.window
  globalThis.window = globalThis
  const peer = { ...beacon(b, 'bb'), compact: true }
  const x = fake(a, 'aa', peer, false)
  t.after(() => {
    x.f.stop()
    globalThis.window = old
  })
  const request = { op: 'request', call: nonce(), deadline: nowSeconds() + 80, data: '' }
  const resume = { ...request, op: 'resume', data: 'invalid', mode: '' }
  const approved = { ...resume, op: 'approved' }
  await x.f.receive(peer, resume)
  await x.f.receive(peer, approved)
  assert.equal(x.f.current, undefined)
  await x.f.receive(peer, request)
  await x.f.receive(peer, approved)
  await x.f.receive(peer, resume)
  assert.equal(x.f.current.phase, 'incoming')
  assert.equal(x.started.length, 0)
  x.f.decide(false, request.call)
  await x.f.receive(peer, resume)
  assert.equal(x.started.length, 0)
  await x.f.receive(peer, { ...request, call: nonce() })
  x.f.decide(true, x.f.current.call)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(x.started.length, 1)
  assert.equal(x.sent.at(-1).op, 'approved')
  assert.equal(x.sent.at(-1).mode, '')
  assert.equal(x.sent.at(-1).data, 'test')
  x.f.cancel()
  await x.f.receive(peer, resume)
  assert.equal(x.started.length, 1)
})

test('同时发起只保留一份待同意请求，拒绝后重放不弹窗，过期和已取消申请不触发地址收集', async (t) => {
  const previous = globalThis.window
  globalThis.window = globalThis
  const x = fake(a, 'aa', beacon(b, 'bb'), false),
    y = fake(b, 'bb', beacon(a, 'aa'), false)
  t.after(() => {
    x.f.stop()
    y.f.stop()
    globalThis.window = previous
  })
  x.f.request('bb')
  y.f.request('aa')
  await x.f.receive(beacon(b, 'bb'), y.sent[0])
  await y.f.receive(beacon(a, 'aa'), x.sent[0])
  assert.equal(x.f.current.phase, 'waiting')
  assert.equal(y.f.current.phase, 'incoming')
  assert.equal(x.f.current.call, y.f.current.call)
  assert.throws(() => y.f.decide(true, 'not-this-call'))
  y.f.decide(false, y.f.current.call)
  await x.f.receive(beacon(b, 'bb'), y.sent[1])
  assert.ok(!x.f.current && !y.f.current)
  await y.f.receive(beacon(a, 'aa'), x.sent[0])
  const expired = { ...x.sent[0], call: nonce(), deadline: nowSeconds() - 1 }
  await y.f.receive(beacon(a, 'aa'), expired)
  const another = { ...x.sent[0], call: nonce() }
  await y.f.receive(beacon(a, 'aa'), { ...another, op: 'cancel' })
  await y.f.receive(beacon(a, 'aa'), another)
  assert.ok(!y.f.current)
  assert.deepEqual([...x.started, ...y.started], [])
})
test('TURN 许可绑定当前申请，强制中转不能降级，控制消息绝不附带配置', async (t) => {
  const saved = globalThis.window
  globalThis.window = globalThis
  t.after(() => {
    globalThis.window = saved
  })
  for (const left of ['turn', 'turn-only', undefined])
    for (const right of ['turn', 'turn-only', undefined]) {
      const x = fake(a, 'a', beacon(b, 'b'), false)
      const server = { username: 'privatetest', credential: 'not-for-peers', urls: ['turn:private.test'] }
      if (left) x.f.room.turn = { mode: left, server }
      try {
        x.f.request('b')
        const request = x.sent[0]
        assert.equal(request.data, left ?? '')
        assert.ok(!JSON.stringify(request).includes('privatetest'))
        const reply = { ...request, op: 'accept', data: right ?? '' }
        await x.f.receive(beacon(b, 'b'), reply)
        if (!!left !== !!right || (left === 'turn-only' && right !== 'turn-only'))
          assert.deepEqual(x.started, [])
        else if (left) assert.deepEqual(x.started, [['find', false, right]])
        else assert.deepEqual(x.started, [['find', false]])
        assert.ok(!JSON.stringify(x.sent).includes('not-for-peers'))
      } finally {
        x.f.stop()
      }
    }
})

test('只有双方明确选中才启用地址探测，拒绝、错配应答和重复许可不会额外建连', async (t) => {
  const previous = globalThis.window
  globalThis.window = globalThis
  t.after(() => {
    globalThis.window = previous
  })
  for (const left of [true, false])
    for (const right of [true, false]) {
      const x = fake(a, 'aa', beacon(b, 'bb'), left),
        y = fake(b, 'bb', beacon(a, 'aa'), right)
      try {
        x.f.request('bb')
        const knock = x.sent[0]
        await y.f.receive(beacon(a, 'aa'), knock)
        y.f.decide(true, knock.call)
        const accepted = y.sent[0]
        await x.f.receive(beacon(b, 'bb'), { ...accepted, call: nonce() })
        await x.f.receive(beacon(b, 'cc'), accepted)
        await x.f.receive(beacon(b, 'bb'), { ...accepted, deadline: accepted.deadline + 1 })
        assert.deepEqual([...x.started, ...y.started], [])
        await x.f.receive(beacon(b, 'bb'), accepted)
        await x.f.receive(beacon(b, 'bb'), accepted)
        assert.deepEqual(x.started, [['find', left && right]])
        x.h.pending.active = true
        x.f.cancel()
        assert.equal(x.h.pending, undefined)
      } finally {
        x.f.stop()
        y.f.stop()
      }
    }
})
