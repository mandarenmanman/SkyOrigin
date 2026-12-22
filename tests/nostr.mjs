import assert from 'node:assert/strict'
import { signalNode } from './nostr-fixture.mjs'
import { fixture } from './relay-fixture.mjs'
import { player, finish } from './peers.mjs'
import { createCode } from '../src/discovery/wire.ts'

// Independent local TLS test servers. This test never posts to third-party nodes.
const f = await fixture()
const relays = []
const events = []
let subscriptions = 0
async function node() {
  const relay = await signalNode(f, events, () => subscriptions++)
  relays.push(relay)
  return relay
}
const one = await node()
const two = await node()
const urls = [one.url, two.url].join('\n')
const action = (p, id) => p.$('[data-do^="find:' + id + ':"]:visible').first()
const wait = (p, text) => p.page.getByText(text, { exact: false }).first().waitFor()
const none = async (p) => assert.deepEqual(await p.page.evaluate(() => window.servers), [])
const start = async (p, op, code = '', nodes = urls) => {
  await p.click('find:public')
  await p.click('find:' + op)
  assert.equal(await p.$('#find-stun').isChecked(), false)
  if (op === 'join') await p.$('#find-code').fill(code)
  if (op === 'friends') assert.ok(await p.$('input[name=find-member]').isChecked())
  await p.$('#find-urls').fill(nodes)
  await p.click('find:start:' + op)
  await p.wait('find:stop')
}
async function pair(a, b) {
  await Promise.all([action(a, 'ask').waitFor(), action(b, 'ask').waitFor()])
  await action(a, 'ask').click()
  await action(b, 'yes').waitFor()
  assert.equal(await b.$('[data-do^="find:yes:"]').count(), 1)
  await none(a)
  await none(b)
  await action(b, 'yes').click()
  await Promise.all([a.wait('net:peer:' + b.id), b.wait('net:peer:' + a.id)])
  for (const p of [a, b]) {
    assert.deepEqual(await p.page.evaluate(() => window.servers), [[]])
    assert.deepEqual(
      (await p.lines()).slice(0, 2).map((l) => l.type),
      ['hello', 'proof'],
    )
    assert.equal(
      (await p.lines()).some((l) => l.type === 'card' || l.type === 'visit/1'),
      false,
    )
  }
}
let a, b
try {
  const privateFields = [
    '枫屿测试',
    '云屿测试',
    'sky-lake-01',
    'SkyOrigin',
    'a=candidate:',
    'v=0',
    'islandId',
    '"sdp"',
  ]
  a = await player(privateFields[0], false, undefined, f)
  b = await player(privateFields[1], true, undefined, f)
  for (const p of [a, b]) {
    await p.net()
    await p.click('net:members')
    privateFields.push(p.id, await p.$('.fingerprint').innerText())
    await p.click('net:chart')
    await p.click('find:home')
    assert.equal(await p.action('find:local').count(), 0)
  }
  await b.click('find:public')
  await b.click('find:join')
  await b.capture('public-join')
  await b.$('#find-urls').fill(urls)
  await b.$('#find-code').fill('incorrect')
  await b.click('find:start:join')
  await b.wait('find:start:join')
  assert.equal(subscriptions, 0)
  await b.click('find:public')
  await b.click('find:home')
  await start(b, 'new', '', one.url + 'reject')
  await wait(b, '不接受订阅')
  assert.equal(events.length, 0)
  await b.click('find:stop')
  await start(b, 'new', '', one.url + 'slow')
  await wait(b, '节点限流')
  assert.equal(events.length, 0)
  await b.click('find:stop')
  await start(a, 'new')
  const code = await a.code()
  assert.equal(code.length, 43)
  privateFields.push(code)
  await a.page.waitForFunction(
    () => document.querySelector('.pane')?.innerText.split('节点已确认发布').length === 3,
  )
  assert.equal(events.length, 2, 'Each ready relay needs only one announcement')
  await start(b, 'join', createCode())
  await wait(b, '节点已确认发布')
  assert.equal(await action(a, 'ask').count(), 0)
  assert.equal(await action(b, 'ask').count(), 0)
  // Closing discovery sends a final announcement even after the user resets counters.
  for (const op of [
    'net:chart',
    'net:metrics',
    'net:resetMetrics',
    'net:chart',
    'find:home',
    'find:stop',
    'net:chart',
    'net:metrics',
  ])
    await b.click(op)
  const afterStop = JSON.parse(
    decodeURIComponent((await b.$('#diagnostics').getAttribute('href')).split(',')[1]),
  )
  assert.equal(afterStop.signal.attempted, 0)
  assert.ok(afterStop.signal.sent > 0)
  assert.equal(afterStop.mode, 'opt-in')
  await b.click('net:chart')
  await b.click('find:home')
  await start(b, 'join', code)
  await action(a, 'ask').waitFor()
  await action(a, 'ask').click()
  await action(b, 'no').click()
  await wait(a, '对方正忙或婉拒')
  await none(a)
  await none(b)
  await pair(a, b)
  for (const p of [a, b]) {
    await p.wait('find:public')
    assert.equal(await p.$('#outgoing').count(), 0)
    await p.click('net:chart')
    await p.click('net:metrics')
    await wait(p, '公共中继 · 已互认')
    await wait(p, '公网地址探测未开启')
    await wait(p, '建连路径')
    await p.capture('public-path-' + (p === a ? 'desktop' : 'portrait'))
    const report = JSON.parse(
      decodeURIComponent((await p.$('#diagnostics').getAttribute('href')).split(',')[1]),
    )
    assert.equal(report.mode, 'opt-in')
    assert.equal(report.direct[0].route, 'signal')
    assert.equal(Object.hasOwn(report.direct[0], 'path'), false)
    assert.equal(
      await p.page.evaluate(
        (code) => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(code),
        code,
      ),
      false,
    )
  }
  const first = events.length
  const pubs = new Set(events.map((e) => e.pubkey))
  assert.ok(events.filter((e) => e.tags[0][0] === 'p').length >= 8)
  assert.ok(events.filter((e) => e.tags[0][0] === 't').every((e) => !e.content.includes('{')))
  for (const p of [a, b]) {
    await p.nav()
    await p.net()
    await p.click('find:home')
    await p.wait('find:public')
    await none(p)
  }
  await start(a, 'friends')
  await start(b, 'friends')
  await action(b, 'ask').waitFor()
  await b.capture('public-friends')
  assert.equal(await a.$('#outgoing').count(), 0)
  for (const ws of two.clients.keys()) ws.terminate()
  await pair(b, a)
  assert.ok(
    events.slice(first).some(
      (e) =>
        e.tags[0][0] === 't' &&
        /^~[a-zA-Z0-9_-]+$/.test(e.content) &&
        // Fresh public-key bundles are binary inside the sealed envelope.
        // 5,358 + 1,216 + 1,952 bytes, metadata and 40-byte AEAD overhead.
        Buffer.from(e.content.slice(1), 'base64url').length > 8566 &&
        Buffer.from(e.content.slice(1), 'base64url').length <= 8650 &&
        !pubs.has(e.pubkey),
    ),
  )
  await a.click('find:stop')
  await b.click('find:stop')
  if (process.argv.includes('--turn')) {
    const { checkTurn } = await import('./turn.mjs')
    await checkTurn(a, b, one.url, events)
  }
  if (process.argv.includes('--nat')) {
    const { checkMappings } = await import('./nat.mjs')
    await checkMappings(a, b, one.url)
  }
  for (const value of privateFields)
    assert.ok(!JSON.stringify(events).includes(value), 'Private value leaked to a relay')
  console.log(
    'NIP-01 TLS relays · malformed/replayed frames, refusal, invite isolation, no address before consent, two-node failover, returning friends and encrypted signaling OK',
  )
} catch (e) {
  for (const p of [a, b])
    if (p) console.log('WebRTC attempts:', await p.page.evaluate(() => window.rtc.length).catch(() => 0))
  throw e
} finally {
  try {
    await finish()
  } finally {
    await Promise.all(relays.map((r) => r.close()))
    await f.close()
  }
}
