import assert from 'node:assert/strict'
import test from 'node:test'
import { readTurn, compatibleTurn, rtcConfig, permittedCandidates } from '../src/net/turn.ts'
import { collectAddresses } from '../src/net/direct.ts'
import { Metrics } from '../src/net/metrics.ts'

const profile = {
  urls: ['turn:server.example:3478?transport=udp', 'turns:[2001:db8::1]:5349?transport=tcp'],
  username: 'helper',
  credential: 'private-fixture-value',
}
const input = (fields = {}) => JSON.stringify({ ...profile, ...fields })
const access = (mode) => readTurn(input(), mode)
const auto = access('turn'),
  only = access('turn-only')
const host = 'a=candidate:1 1 udp 50 private.local 1234 typ host\r\n'
const relay = 'a=candidate:2 1 udp 60 192.0.2.1 5678 typ relay raddr 0.0.0.0 rport 0\r\n'

test('仅解析本地 TURN 配置，格式和过期错误不回显凭据', () => {
  assert.deepEqual(only.server, profile)
  const single = readTurn(
    input({ urls: 'turns:server.example', expires: Math.floor(Date.now() / 1000) + 60 }),
    'turn-only',
  )
  assert.deepEqual(single.server.urls, ['turns:server.example'])
  for (const urls of [
    [],
    ...[
      'stun:a',
      'turn://a',
      'turn:bad@host',
      'turn:peer:0',
      'turn:a:65536',
      'turns:x?transport=udp',
      'turn:peer:3478?password=1',
      'turn:host#token',
      'turn:server.test/path',
      'turn:bad..name',
      'turn:192.256.1.1',
      'turn:bad\n',
      'turn:[nope]',
      'turn:[]',
      'turn:peer:3478?transport=udp&x=a',
    ],
    Array(5).fill('turn:peer'),
    [profile.urls[0], 'https://example.test'],
  ]) {
    assert.throws(() => readTurn(input({ urls }), 'turn'), /配置无效/)
  }
  for (const s of [
    input({ extra: 1 }),
    input({ credential: '' }),
    input({ username: '\n' }),
    input({ expires: 'never' }),
    input({ expires: 1 }),
    input().replace('"username":', '"username":"other","username":'),
    input().slice(0, -2),
    profile.credential.repeat(500),
  ]) {
    assert.throws(
      () => readTurn(s, 'turn'),
      (e) => !e.message.includes(profile.credential) && /TURN 配置/.test(e.message),
    )
  }
  assert.throws(() => readTurn(input(), 'maybe'))
  assert.throws(() => rtcConfig(false, { ...only, expires: 1 }), /过期/)
})
test('rstream 免费配置只申请一个 UDP 地址，完整保留凭据和用户的中转选择', () => {
  const host = 'aws-global-1.c.rstream.io'
  const udp = 'turn:' + host + ':3478?transport=udp'
  const tcp = 'turn:' + host + ':3478?transport=tcp'
  const dtls = 'turns:' + host + ':5349?transport=udp'
  const tls = 'turns:' + host + ':5349?transport=tcp'
  const urls = [tls, udp, dtls, tcp]
  const raw = { urls, ttl: 3600 }
  for (const mode of ['turn', 'turn-only']) {
    const access = readTurn(input(raw), mode)
    assert.equal(access.mode, mode)
    assert.deepEqual(access.server, { ...profile, urls: [udp] })
    assert.equal(access.expires, undefined)
    assert.equal(rtcConfig(true, access).iceTransportPolicy, mode === 'turn' ? 'all' : 'relay')
  }
  for (const fields of [
    { ttl: 0 },
    { ttl: '3600' },
    { ttl: 3601 },
    { extra: 1 },
    { expires: 42 },
    { urls: [tls, dtls, tcp] },
    { urls: [...urls, udp] },
    { urls: [tls, udp, tcp, tcp] },
    { urls: [tls, udp, dtls, tcp + '&x=1'] },
    { urls: urls.map((u) => u.replace(host, host + '.example')) },
    { urls: [tls, udp, dtls, 'turn:other.example'] },
    { username: '' },
    { credential: '' },
  ])
    assert.throws(
      () => readTurn(input({ ...raw, ...fields }), 'turn-only'),
      (e) => /配置无效/.test(e.message) && !e.message.includes(profile.credential),
    )
  assert.throws(() => readTurn(input({ urls }), 'turn-only'), /配置无效/)
  assert.deepEqual(readTurn(input({ urls: [tcp] }), 'turn-only').server.urls, [tcp])
})
test('只有双方授权才能启用 TURN，任何一侧的仅中转偏好优先', () => {
  for (const l of [auto, only, undefined])
    for (const r of ['turn', 'turn-only', '', 'stun', undefined]) {
      const got = compatibleTurn(l, r)
      if (!l || !['turn', 'turn-only'].includes(r)) assert.equal(got, undefined)
      else {
        assert.equal(got.mode, l === only || r === 'turn-only' ? 'turn-only' : 'turn')
        assert.equal(got.server, l.server)
      }
    }
  assert.equal(rtcConfig(true, only).iceTransportPolicy, 'relay')
  assert.deepEqual(rtcConfig(true, only).iceServers, [profile])
  assert.equal(rtcConfig(false, auto).iceTransportPolicy, 'all')
  assert.deepEqual(rtcConfig(false).iceServers, [])
  assert.deepEqual(rtcConfig(true).iceServers, [{ urls: 'stun:stun.cloudflare.com:3478' }])
})
test('只有中转候选可以通过强制模式，直连优先允许多种路径', async () => {
  assert.equal(permittedCandidates(host + relay, true), false)
  assert.equal(permittedCandidates(host + relay, false, 'turn'), true)
  assert.equal(permittedCandidates(host + relay, true, 'turn-only'), false)
  assert.equal(permittedCandidates(relay + ' ' + host, true, 'turn-only'), false)
  for (const [sdp, complete, mode, ok] of [
    [host, true, 'turn-only', false],
    [host, true, 'turn', true],
    [host + relay, false, 'turn', true],
    [host + relay, true, 'turn-only', false],
    [relay, true, 'turn-only', true],
    [relay, false, 'turn-only', true],
    [relay, false, undefined, false],
    [host, false, 'turn', false],
  ]) {
    const pc = Object.assign(new EventTarget(), {
      iceGatheringState: complete ? 'complete' : 'gathering',
      signalingState: 'stable',
      localDescription: { sdp },
    })
    const promise = collectAddresses(pc, false, new AbortController().signal, 25, 3, mode)
    if (ok) assert.equal((await promise).sdp, sdp)
    else await assert.rejects(promise)
  }
})
test('中转模式、传输类型和分配信息不进入导出报告', () => {
  const m = new Metrics()
  const t = m.begin('signal', 'public')
  Object.assign(t.path, {
    turn: 'turn-only',
    localRelay: true,
    remoteRelay: true,
    relayProtocol: 'tcp',
    local: 'relay',
    remote: 'relay',
  })
  const result = m.report(false)
  assert.equal(result.mode, 'opt-in')
  assert.equal(Object.hasOwn(result.direct[0], 'path'), false)
  assert.doesNotMatch(JSON.stringify(result), /turn-only|relayProtocol|localRelay|credential/)
})
