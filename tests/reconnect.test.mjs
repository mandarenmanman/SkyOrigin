import assert from 'node:assert/strict'
import test from 'node:test'
import { Handshake } from '../src/net/secure.ts'
import { Direct } from '../src/net/direct.ts'
import { Metrics } from '../src/net/metrics.ts'
import { turnLimitHint } from '../src/net/turn.ts'
import { createIdentity, nonce, head, greet, prove, checkProof } from '../src/net/protocol.ts'
import { reunionRoute, routeFor } from '../src/discovery/wire.ts'
import { Finder } from '../src/discovery/finder.ts'

const a = await createIdentity('first')
const b = await createIdentity('second')
const c = await createIdentity('third')
test('重连主题仅由本次握手的双方共享，不复用好友主题或上次会话', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const first = nonce(),
    second = nonce()
  const r = await reunionRoute(a, b, [first, second], secret)
  assert.equal(r.topic, (await reunionRoute(b, a, [second, first], secret)).topic)
  assert.notEqual(r.topic, (await routeFor(a, 'friends', b)).topic)
  assert.notEqual(r.topic, (await reunionRoute(a, b, [first, nonce()], secret)).topic)
  assert.notEqual(r.topic, (await reunionRoute(a, c, [first, second], secret)).topic)
  assert.notEqual(
    r.topic,
    (await reunionRoute(a, b, [first, second], crypto.getRandomValues(new Uint8Array(32)))).topic,
  )
  assert.deepEqual(r.secret, (await reunionRoute(b, a, [second, first], secret)).secret)
  await assert.rejects(reunionRoute(a, b, [first, first], secret))
  await assert.rejects(reunionRoute(a, b, [first, ''], secret))
})
function browser(t) {
  const previous = globalThis.window
  const oldPC = globalThis.RTCPeerConnection
  let n = 0,
    now = 0
  const timers = new Map()
  globalThis.window = {
    setTimeout: (f, ms) => {
      timers.set(++n, { f, end: now + ms })
      return n
    },
  }
  const cancel = globalThis.clearTimeout
  globalThis.clearTimeout = (id) => {
    if (!timers.delete(id)) cancel(id)
  }
  class PC {
    connectionState = 'connected'
    change(name) {
      this.connectionState = name
      this.onconnectionstatechange()
    }
    async getStats() {
      return new Map()
    }
    close() {
      this.connectionState = 'closed'
    }
  }
  globalThis.RTCPeerConnection = PC
  t.after(() => {
    if (previous) globalThis.window = previous
    else delete globalThis.window
    if (oldPC) globalThis.RTCPeerConnection = oldPC
    else delete globalThis.RTCPeerConnection
    globalThis.clearTimeout = cancel
  })
  return {
    advance(ms) {
      now += ms
      for (const [id, v] of timers)
        if (v.end <= now) {
          timers.delete(id)
          v.f()
        }
    },
    timers,
  }
}
test('TURN 限额和容量提示只用本机错误码，忽略无关告警，不导出错误详情', (t) => {
  browser(t)
  for (const code of [486, 508]) {
    const metrics = new Metrics()
    const trace = metrics.begin('signal', 'public')
    const d = new Direct(a, { trace, authenticated() {}, receive() {}, closed() {} }, false, {
      mode: 'turn-only',
      server: { urls: ['turn:example.test'], username: 'demo', credential: 'test' },
    })
    const error = { url: 'turn:example.test', errorText: 'private-detail' }
    d.pc.onicecandidateerror({ ...error, errorCode: 701 })
    assert.equal(turnLimitHint(trace.path.turnLimit), undefined)
    d.pc.onicecandidateerror({ ...error, errorCode: code })
    d.pc.onicecandidateerror({ ...error, errorCode: 701 })
    assert.match(
      turnLimitHint(trace.path.turnLimit),
      code === 486 ? /限额.*486.*1 分钟/ : /地址.*508.*1 分钟/,
    )
    assert.doesNotMatch(JSON.stringify(trace), /private-detail|example\.test/)
    assert.doesNotMatch(JSON.stringify(metrics.report(false)), /486|508|turnLimit/)
    d.close()
    d.pc.onicecandidateerror({ ...error, errorCode: code === 486 ? 508 : 486 })
    assert.equal(trace.path.turnLimit, code)
  }
})
test('应答端先等有效问候，已打开或消息抢先到达时仍按顺序只回复一次', async (t) => {
  const { advance } = browser(t)
  for (const state of ['open', 'connecting']) {
    const sent = []
    const ch = {
      label: 'sky',
      ordered: true,
      maxRetransmits: null,
      maxPacketLifeTime: null,
      readyState: state,
      bufferedAmount: 0,
      send: (raw) => sent.push(typeof raw === 'string' ? JSON.parse(raw) : raw),
      close() {},
    }
    let authenticated = 0
    const d = new Direct(a, {
      trace: new Metrics().begin('signal', 'public'),
      authenticated() {
        authenticated++
      },
      receive() {},
      closed() {},
    })
    d.other = b
    d.pc.ondatachannel({ channel: ch })
    if (state === 'open') ch.onopen()
    assert.deepEqual(sent, [])
    const handshake = new Handshake()
    const peer = { ...greet(b), exchange: handshake.start() }
    ch.readyState = 'open'
    ch.onmessage({ data: JSON.stringify(peer) })
    await d.queue
    assert.equal(sent[0].type, 'hello')
    assert.ok(sent[1] instanceof Uint8Array)
    const msg = sent[0]
    handshake.finish(msg.exchange, [msg.protocol, msg.worldId, d.ticket, b.key, peer.nonce, a.key, msg.nonce])
    ch.onopen()
    assert.ok(await checkProof(JSON.parse(handshake.stream.decode(sent[1])), a, msg, peer))
    const [proof] = handshake.stream.encode(JSON.stringify(await prove(b, peer, msg)))
    ch.onmessage({ data: proof.buffer })
    handshake.close()
    await d.queue
    assert.equal(authenticated, 1)
    ch.onopen()
    advance(15000)
    assert.equal(d.closed, false)
    assert.equal(sent.length, 2)
    d.close()
  }
})
test('一端的接收方通道先打开，发起方尚未就绪时不丢问候，互认后不重复发送', async (t) => {
  const { advance } = browser(t)
  const authenticated = []
  const create = (id) =>
    new Direct(id, {
      trace: new Metrics().begin('signal', 'public'),
      authenticated: () => {
        authenticated.push(id)
      },
      receive() {},
      closed() {},
    })
  const caller = create(a),
    guest = create(b)
  caller.other = b
  guest.other = a
  guest.ticket = caller.ticket
  const channel = (readyState) => ({
    label: 'sky',
    ordered: true,
    readyState,
    maxRetransmits: null,
    maxPacketLifeTime: null,
    bufferedAmount: 0,
    close() {
      this.readyState = 'closed'
    },
  })
  const x = channel('connecting'),
    y = channel('open')
  const transcript = []
  const deliver = (role, ch, data) => {
    const binary = typeof data !== 'string'
    transcript.push([role, binary ? 'encrypted' : JSON.parse(data).type])
    if (ch.readyState === 'open') ch.onmessage({ data: binary ? data.buffer : data })
  }
  x.send = (data) => deliver('caller', y, data)
  y.send = (data) => deliver('guest', x, data)
  caller.bind(x)
  guest.pc.ondatachannel({ channel: y })
  y.onopen()
  advance(750)
  assert.deepEqual(transcript, [])
  x.readyState = 'open'
  x.onopen()
  for (let round = 0; round < 4; round++) {
    await Promise.all([caller.queue, guest.queue])
  }
  assert.deepEqual(transcript.slice(0, 2), [
    ['caller', 'hello'],
    ['guest', 'hello'],
  ])
  // Once both greetings are delivered, either signature may finish first.
  for (const role of ['caller', 'guest'])
    assert.deepEqual(
      transcript.filter(([sender]) => sender === role).map(([, type]) => type),
      ['hello', 'encrypted'],
    )
  assert.equal(authenticated.length, 2)
  assert.ok(caller.active && guest.active)
  x.onopen()
  y.onopen()
  assert.equal(transcript.length, 4)
  caller.close()
  guest.close()
})
test('应答端等待超时或先收到证明时，终止连接且不发送自己的身份消息', async (t) => {
  const { advance } = browser(t)
  for (const firstProof of [false, true]) {
    const sent = []
    const ch = {
      label: 'sky',
      ordered: true,
      maxRetransmits: null,
      maxPacketLifeTime: null,
      readyState: 'open',
      bufferedAmount: 0,
      send(data) {
        sent.push(data)
      },
      close() {},
    }
    const d = new Direct(a, {
      trace: new Metrics().begin('signal', 'public'),
      authenticated() {
        assert.fail()
      },
      receive() {},
      closed() {},
    })
    d.other = b
    d.pc.ondatachannel({ channel: ch })
    if (firstProof) {
      ch.onmessage({
        data: JSON.stringify({ ...head('proof'), member: b.islandId, signature: 'unsolicited' }),
      })
      await d.queue
    } else advance(12001)
    assert.equal(d.closed, true)
    assert.equal(d.active, false)
    assert.deepEqual(sent, [])
  }
})
function link(canResume) {
  const metric = new Metrics()
  const changes = [],
    ended = []
  const d = new Direct(a, {
    trace: metric.begin('signal', 'public'),
    authenticated() {},
    receive() {},
    change: (x) => changes.push(x),
    closed: (_, reason) => ended.push(reason),
    reconnect: true,
    canResume,
  })
  // Skip just the handshake in the timer tests. tests/reconnect.mjs checks the real signatures.
  clearTimeout(d.timer)
  d.active = true
  d.trace.stage = 'connected'
  return { d, metric, changes, ended }
}
test('仅已获双方授权且仍可重拨的纯中转连接使用 5 秒宽限', (t) => {
  const { advance } = browser(t)
  for (const [mode, negotiated, armed] of [
    ['turn-only', true, true],
    ['turn-only', false, true],
    ['turn-only', true, false],
    ['turn', true, true],
  ]) {
    const { d } = link(() => armed)
    d.features = negotiated ? ['resume/1'] : []
    d.trace.path.turn = mode
    d.pc.change('disconnected')
    advance(4999)
    assert.equal(d.closed, false)
    advance(1)
    assert.equal(d.closed, mode === 'turn-only' && negotiated && armed)
    advance(7000)
    assert.equal(d.interrupted, true)
  }
})
test('缩短收集窗口只适用于单个回环 UDP 地址，公网同一 URL 仍可能有多个候选', (t) => {
  browser(t)
  for (const [mode, urls, expected] of [
    ['turn-only', ['turn:127.0.0.1:3478?transport=udp'], 200],
    ['turn-only', ['turn:example.org:3478?transport=tcp'], 1500],
    ['turn-only', ['turn:127.0.0.1:3478?transport=tcp'], 1500],
    ['turn-only', ['turn:127.0.0.1', 'turn:example.org'], 1500],
    ['turn', ['turn:127.0.0.1'], 1500],
  ]) {
    const d = new Direct(
      a,
      { trace: new Metrics().begin('signal', 'public'), authenticated() {}, receive() {}, closed() {} },
      false,
      { mode, server: { urls, username: 'demo', credential: 'demo' } },
    )
    assert.equal(d.settleMs, expected)
    d.close()
  }
})
test('短断网保留原会话，重复状态不延长宽限期，恢复时取消计时', (t) => {
  const { advance, timers } = browser(t)
  const { d, changes, ended } = link()
  d.pc.change('disconnected')
  advance(11999)
  d.pc.change('disconnected')
  assert.equal(changes.length, 1)
  assert.equal(d.trace.path.recovering, true)
  assert.equal(d.active, true)
  d.pc.change('connected')
  advance(60000)
  assert.equal(timers.size, 0)
  assert.equal(d.trace.path.restored, 1)
  assert.equal(d.trace.path.recovering, false)
  assert.equal(d.closed, false)
  d.pc.change('disconnected')
  advance(10000)
  d.pc.change('disconnected')
  advance(2000)
  assert.equal(d.closed, true)
  assert.equal(d.interrupted, true)
  assert.equal(ended.length, 1)
  d.pc.change('failed')
  assert.equal(ended.length, 1)
})
test('手动断开清除等待计时，晚到的失败不会重拨', (t) => {
  const { advance, timers } = browser(t)
  const { d, ended } = link()
  d.pc.change('disconnected')
  d.close()
  d.pc.change('failed')
  advance(15000)
  assert.equal(timers.size, 0)
  assert.equal(d.interrupted, false)
  assert.equal(ended.length, 1)
})
test('测速只接受当前回声，不重复发送，超时可恢复且本地路径不写入报告', async (t) => {
  const { advance } = browser(t)
  const { d, metric } = link()
  const sent = []
  const peer = new Handshake()
  const cipher = peer.respond(d.handshake.start(), ['echo'])
  d.handshake.finish(cipher, ['echo'])
  t.after(() => peer.close())
  d.channel = {
    readyState: 'open',
    bufferedAmount: 0,
    send: (s) => sent.push(JSON.parse(peer.stream.decode(s))),
    close() {},
  }
  d.other = b
  d.measure()
  assert.equal(sent.length, 0)
  d.features = ['echo/1']
  d.measure()
  d.measure()
  assert.equal(sent.length, 1)
  const reply = (id) => d.accept({ ...head('echo/1'), op: 'pong', id })
  await reply(nonce())
  assert.equal(d.trace.path.roundTrip, 0)
  advance(10001)
  assert.equal(d.trace.path.roundTrip, -1)
  d.measure()
  await reply(sent[0].id)
  assert.equal(d.trace.path.roundTrip, 0)
  await reply(sent[1].id)
  assert.ok(d.trace.path.roundTrip > 0)
  assert.doesNotMatch(
    JSON.stringify(metric.report(false)),
    /recovering|reconnected|roundTrip|restored|echo\/1/,
  )
  d.close()
})
test('取消重连、授权过期和主动退出不再连接任何节点', async (t) => {
  const { advance } = browser(t)
  const h = {
    me: a,
    shop: { watching: false },
    relay: { contact: {} },
    mode: 'quiet',
    peers: new Map(),
    compatible: () => true,
  }
  const finder = new Finder(h, () => {})
  let count = 0,
    pending
  const returnTo = finder.returnTo.bind(finder)
  finder.returnTo = (plan) => (pending = returnTo(plan))
  finder.open = () => {
    count++
  }
  for (const mode of ['cancel', 'expired', 'intentional', 'busy', 'closed', 'normal']) {
    const d = {
      binding: [nonce(), nonce()],
      interrupted: mode !== 'intentional',
    }
    h.pending = mode === 'busy' ? {} : undefined
    h.mode = mode === 'closed' ? 'closed' : 'quiet'
    finder.plan = {
      secret: crypto.getRandomValues(new Uint8Array(32)),
      peer: b,
      link: d,
      dialing: false,
      turn: undefined,
      stun: false,
      urls: [],
      until: Math.floor(Date.now() / 1000) + (mode === 'expired' ? -1 : 20),
    }
    pending = undefined
    finder.directEnded(d, '断开')
    if (mode === 'cancel') finder.stop()
    assert.equal(!!pending, mode === 'normal' || mode === 'cancel')
    await pending
    advance(200)
    assert.equal(count, mode === 'normal' ? 1 : 0)
    const secret = finder.plan?.secret
    finder.stop()
    if (secret) assert.ok(secret.every((x) => x === 0))
  }
})
