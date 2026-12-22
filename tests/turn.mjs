import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { startTurn } from '../scripts/turn-process.mjs'

const button = (p, id) => p.$('[data-do^="find:' + id + ':"]:visible')
const wait = (p, s, timeout = 13000) => p.page.getByText(s, { exact: false }).first().waitFor({ timeout })
async function setup(p, url, profile, mode, force = false, limit) {
  await p.nav()
  if (limit)
    await p.page.evaluate(
      ({ profile, limit }) => {
        // Check the provider form without contacting it, even on the failure path.
        const PC = window.RTCPeerConnection
        window.RTCPeerConnection = class extends PC {
          constructor(config) {
            super({ iceTransportPolicy: 'relay', iceServers: [] })
            const server = config.iceServers[0]
            window.limitSelected =
              config.iceTransportPolicy === 'relay' &&
              config.iceServers.length === 1 &&
              server.urls.length === 1 &&
              server.urls[0] === profile.urls[0] &&
              server.username === profile.username &&
              server.credential === profile.credential
          }
          async setLocalDescription() {
            this.onicecandidateerror?.({
              errorCode: limit,
              errorText: profile.credential,
              url: profile.urls[0],
            })
            throw Error('Test allocation refused')
          }
        }
      },
      { profile, limit },
    )
  // One control withholds direct candidates. Another keeps the candidates
  // but directs those checks into an unresponsive loopback socket. The
  // TURN-only and direct controls use unmodified browser SDP.
  if (force)
    await p.page.evaluate((sink) => {
      const PC = window.RTCPeerConnection
      window.RTCPeerConnection = class extends PC {
        get localDescription() {
          const d = super.localDescription
          if (!d) return d
          const sdp = d.sdp
            .split('\r\n')
            .flatMap((l) => {
              if (!l.startsWith('a=candidate:') || l.includes(' typ relay ')) return [l]
              if (sink === true) return []
              const fields = l.split(' ')
              fields[4] = '127.0.0.1'
              fields[5] = String(sink)
              return [fields.join(' ')]
            })
            .join('\r\n')
          return new RTCSessionDescription({ type: d.type, sdp })
        }
      }
    }, force)
  await p.net()
  for (const id of ['find:home', 'find:public', 'find:friends']) await p.click(id)
  assert.equal(await p.$('#find-turn-mode').inputValue(), 'off')
  assert.equal(await p.$('#find-turn-profile').inputValue(), '')
  assert.equal(await p.$('#find-turn-profile').isVisible(), false)
  await p.$('#find-urls').fill(url)
  if (mode) {
    await p.$('#find-turn-mode').selectOption(mode)
    assert.equal(await p.$('#find-stun').isVisible(), false)
    if (mode === 'turn-only' && force === false) await p.capture('turn-setup-' + p.page.viewportSize().width)
    await p.$('#find-turn-profile').fill(JSON.stringify(profile))
  }
  await p.click('find:start:friends')
  await p.wait('find:stop')
}
async function session(a, b, relay, events, trial) {
  const transport = trial === 'mixed' || trial === 'blocked-udp' ? 'tcp' : 'udp'
  const svc = await startTurn({ transport })
  const { profile } = svc
  let sink,
    dropped = 0
  try {
    if (trial === 'blocked-direct' || trial === 'blocked-udp') {
      sink = createSocket('udp4')
      sink.on('message', () => dropped++)
      sink.bind(0, '127.0.0.1')
      await once(sink, 'listening')
    }
    // Both browsers receive a real TCP entrance and a UDP entrance that never replies.
    if (trial === 'blocked-udp')
      profile.urls.unshift('turn:127.0.0.1:' + sink.address().port + '?transport=udp')
    const firstAllocator =
      trial === 'wrong' ? { ...profile, credential: profile.credential + '-wrong' } : profile
    const force = trial === 'blocked-direct' ? sink.address().port : trial === 'fallback'
    const auto = !!force || trial === 'direct'
    await Promise.all([
      setup(a, relay, profile, auto ? 'turn' : 'turn-only', force),
      setup(
        b,
        relay,
        firstAllocator,
        trial === 'one' ? null : auto || trial === 'mixed' ? 'turn' : 'turn-only',
        force,
      ),
    ])
    await Promise.all([button(a, 'ask').waitFor(), button(b, 'ask').waitFor()])
    await button(a, 'ask').click()
    if (trial === 'one') {
      await wait(a, '对方未接受连接')
      await wait(b, 'TURN 选择不一致')
      for (const p of [a, b]) assert.equal(await p.page.evaluate(() => window.rtc.length), 0)
      assert.equal((await svc.stats()).created, 0)
      console.log('TURN mismatch: no allocation and no RTCPeerConnection')
      return
    }
    await button(b, 'yes').waitFor()
    assert.equal((await svc.stats()).created, 0)
    for (const p of [a, b]) assert.equal(await p.page.evaluate(() => window.rtc.length), 0)
    await button(b, 'yes').click()
    if (trial === 'wrong') {
      // In a compact session the accepting peer sends the first offer.
      await wait(b, 'TURN 连接失败', 18000)
      assert.equal((await svc.stats()).created, 0)
      assert.equal(await a.page.evaluate(() => window.rtc.length), 0)
      for (const [p, other] of [
        [a, b],
        [b, a],
      ]) {
        assert.deepEqual(await p.lines(), [])
        assert.equal(await p.action('net:peer:' + other.id).count(), 0)
      }
      console.log('Bad TURN credential: no allocation, no direct downgrade')
      return
    }
    await Promise.all([a.wait('net:peer:' + b.id), b.wait('net:peer:' + a.id)])
    for (const p of [a, b]) {
      const route = await p.page.evaluate(async () => {
        const pc = window.rtc[0],
          stats = await pc.getStats()
        const pair = stats.get(
          [...stats.values()].find((v) => v.type === 'transport').selectedCandidatePairId,
        )
        const l = stats.get(pair.localCandidateId),
          r = stats.get(pair.remoteCandidateId)
        const types = (d) => [...d.sdp.matchAll(/^a=candidate:.*\styp (\w+)/gm)].map((t) => t[1])
        return {
          policy: pc.getConfiguration().iceTransportPolicy,
          local: types(pc.localDescription),
          remote: types(pc.remoteDescription),
          selected: [l.candidateType, r.candidateType],
          transport: l.relayProtocol,
        }
      })
      console.log(trial, 'observed candidates', route)
      assert.equal(route.policy, auto ? 'all' : 'relay')
      if (trial === 'direct') {
        assert.ok(!route.selected.includes('relay'))
        // Browsers may stop gathering on the answering side when direct ICE already succeeds.
        assert.ok(route.local.includes('host') && route.remote.includes('host'))
      } else {
        if (trial === 'blocked-direct')
          assert.ok(route.local.includes('host') && route.remote.includes('host'))
        else assert.ok([...route.local, ...route.remote].every((t) => t === 'relay'))
        assert.deepEqual(route.selected, ['relay', 'relay'])
        assert.equal(route.transport, transport)
      }
      assert.deepEqual(
        (await p.lines()).map((m) => m.type),
        ['hello', 'proof'],
      )
      await p.click('find:stop')
    }
    const before = await svc.stats()
    if (trial !== 'direct') assert.ok(before.active >= 2)
    else assert.ok(before.created > 0)
    await a.click('net:peer:' + b.id)
    await a.click('net:request:' + b.id)
    await wait(b, '有人申请登岛')
    await b.click('net:peer:' + a.id)
    await b.click('net:allow:' + a.id)
    await a.click('net:enter:' + b.id)
    await a.wait('net:back')
    await a.click('net:back')
    await b.click('net:metrics')
    if (trial !== 'direct') {
      await wait(b, '中转地址 → 中转地址')
      await wait(b, '1 座中转')
    } else await wait(b, '1 座直连')
    await b.capture('turn-' + trial)
    const after = await svc.stats()
    if (trial !== 'direct') assert.ok(after.bytes > before.bytes)
    assert.ok(
      (await b.lines()).some((m) => m.op === 'part') && (await a.lines()).some((m) => m.op === 'leave'),
    )
    const report = decodeURIComponent((await b.$('#diagnostics').getAttribute('href')).split(',')[1])
    for (const raw of [
      report,
      JSON.stringify(events),
      ...(await Promise.all(
        [a, b].map((p) => p.page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))),
      )),
    ]) {
      for (const text of [profile.username, profile.credential, ...profile.urls])
        assert.ok(!raw.includes(text), 'Credential or server in report, saved settings or signaling')
    }
    if (sink) assert.ok(dropped > 0, 'Expected UDP packets at the unresponsive test endpoint')
    console.log(
      'TURN scenario',
      trial,
      'visit, return, counters, privacy OK',
      after,
      'test packets blocked',
      dropped,
    )
  } finally {
    sink?.close()
    await svc.close()
  }
}
async function checkLimits(a, b, relay, events, limit) {
  const host = 'aws-global-1.c.rstream.io'
  const profile = {
    username: 'offline-test-username',
    credential: 'offline-test-password',
    urls: [
      'turn:' + host + ':3478?transport=udp',
      'turn:' + host + ':3478?transport=tcp',
      'turns:' + host + ':5349?transport=udp',
      'turns:' + host + ':5349?transport=tcp',
    ],
    ttl: 3600,
  }
  await Promise.all([a, b].map((p) => setup(p, relay, profile, 'turn-only', false, limit)))
  await button(a, 'ask').click()
  await button(b, 'yes').waitFor()
  for (const p of [a, b]) assert.equal(await p.page.evaluate(() => window.rtc.length), 0)
  await button(b, 'yes').click()
  const hint = limit === 486 ? 'TURN 分配已达限额（486）' : 'TURN 暂无可用的中转地址（508）'
  await wait(b, hint)
  assert.equal(await b.page.evaluate(() => window.limitSelected), true)
  assert.equal(await a.page.evaluate(() => window.rtc.length), 0)
  await b.click('find:stop')
  await b.click('net:chart')
  await b.click('net:metrics')
  await wait(b, hint)
  const report = decodeURIComponent(await b.$('#diagnostics').getAttribute('href'))
  assert.ok(!report.includes('turnLimit'))
  for (const source of [
    report,
    JSON.stringify(events),
    ...(await Promise.all(
      [a, b].map((p) =>
        p.page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.body.innerText])),
      ),
    )),
  ])
    for (const value of [profile.username, profile.credential, host])
      assert.ok(!source.includes(value), 'TURN detail leaked')
  console.log('Offline TURN profile and local allocation warning OK', limit)
}

export async function checkTurn(a, b, relay, events) {
  assert.match(relay, /^wss:\/\/127\.0\.0\.1:\d+\/$/)
  for (const limit of [486, 508]) await checkLimits(a, b, relay, events, limit)
  for (const tc of ['one', 'wrong', 'mixed', 'direct', 'fallback', 'blocked-direct', 'blocked-udp'])
    await session(a, b, relay, events, tc)
}
