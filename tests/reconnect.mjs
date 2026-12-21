import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture } from './relay-fixture.mjs'
import { signalNode } from './nostr-fixture.mjs'
import { player, finish } from './peers.mjs'
import { startTurn } from '../scripts/turn-process.mjs'

// Disconnect the forwarding sockets, not the browsers. The original TURN
// instance and its credentials remain valid. The local test never needs WAN.
async function gate(port) {
  const sockets = new Set()
  const server = createServer((a) => {
    const b = connect(port, '127.0.0.1')
    for (const s of [a, b]) {
      sockets.add(s)
      s.on('error', () => s.destroy())
      s.on('close', () => {
        sockets.delete(s)
        ;(s === a ? b : a).destroy()
      })
    }
    a.pipe(b).pipe(a)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const cut = () => {
    for (const s of sockets) s.destroy()
  }
  return {
    url: 'turn:127.0.0.1:' + server.address().port + '?transport=tcp',
    cut,
    async close() {
      cut()
      await new Promise((done) => server.close(done))
    },
  }
}
const f = await fixture()
const events = []
const relay = await signalNode(f, events)
const trigger = (p, op) => p.$('[data-do^="find:' + op + ':"]:visible').first()
let turn, gateB
const mark = (p) => p.page.evaluate(() => window.rtc.length)
const choose = async (p, profile, code = '', allow = true) => {
  await p.click('find:public')
  const op = code ? 'join' : 'new'
  await p.click('find:' + op)
  await p.$('#find-urls').fill(relay.url)
  await p.$('#find-turn-mode').selectOption('turn-only')
  await p.$('#find-turn-profile').fill(JSON.stringify(profile))
  assert.equal(await p.$('#find-reconnect').isChecked(), false)
  if (allow) await p.$('#find-reconnect').check()
  if (code) await p.$('#find-code').fill(code)
  await p.click('find:start:' + op)
  await p.wait('find:stop')
}
async function pair(a, b, index, allowBoth = true) {
  const local = await turn.hostProfile()
  const remote = { ...turn.profile, urls: [gateB.url] }
  await choose(a, local)
  const code = await a.code()
  await choose(b, remote, code, allowBoth)
  await Promise.all([trigger(a, 'ask').waitFor(), trigger(b, 'ask').waitFor()])
  await trigger(a, 'ask').click()
  await trigger(b, 'yes').click()
  for (const p of [a, b]) {
    await p.wait('net:peer:' + (p === a ? b : a).id)
    assert.equal(await p.action('find:disable').count(), Number(allowBoth))
    assert.equal(await mark(p), index)
  }
  assert(!JSON.stringify(events).includes(code))
}
async function verifyPath(p, transport) {
  const r = await p.page.evaluate(async () => {
    const pc = window.rtc.at(-1)
    const stats = await pc.getStats()
    const s = stats.get([...stats.values()].find((v) => v.type === 'transport').selectedCandidatePairId)
    const l = stats.get(s.localCandidateId),
      r = stats.get(s.remoteCandidateId)
    return [pc.getConfiguration().iceTransportPolicy, l.candidateType, r.candidateType, l.relayProtocol]
  })
  assert.deepEqual(r, ['relay', 'relay', 'relay', transport])
}
async function visit(a, b) {
  await a.click('net:peer:' + b.id)
  await a.click('net:request:' + b.id)
  await b
    .action('net:peer:' + a.id)
    .filter({ hasText: '申请登岛' })
    .waitFor()
  await b.click('net:peer:' + a.id)
  await b.click('net:allow:' + a.id)
  await a.click('net:enter:' + b.id)
  await a.wait('net:back')
}
try {
  turn = await startTurn({ transport: 'both' })
  gateB = await gate(Number(/:(\d+)\?/.exec(turn.profile.urls[1])[1]))
  const a = await player('重连甲', false, undefined, f)
  const b = await player('重连乙', true, undefined, f)
  for (const p of [a, b]) {
    await p.net()
    await p.click('find:home')
  }
  await pair(a, b, 1)
  await Promise.all([verifyPath(a, 'udp'), verifyPath(b, 'tcp')])
  await visit(a, b)
  console.log('Connected, visitor admitted, cutting only the guest TCP path')
  const at = Date.now()
  gateB.cut()
  for (const p of [a, b]) {
    await p.page.waitForFunction(
      () => window.rtc.length >= 2 && window.rtc[1].connectionState === 'connected',
      null,
      { timeout: 92000 },
    )
    await p.page.waitForFunction(() => window.transcript.filter((m) => m.type === 'proof').length >= 2)
    const greetings = (await p.lines()).filter((m) => m.type === 'hello')
    assert.equal(greetings.length, 2)
    assert.notEqual(greetings[0].challenge, greetings[1].challenge)
    assert.equal(await mark(p), 2)
  }
  console.log('Fresh identity checks after network interruption in', Date.now() - at, 'ms')
  await Promise.all([verifyPath(a, 'udp'), verifyPath(b, 'tcp')])
  assert.equal(await a.action('net:back').count(), 0)
  if (!(await a.action('net:peer:' + b.id).count())) await a.net()
  await a.click('net:peer:' + b.id)
  await a.wait('net:request:' + b.id)
  assert.equal(await a.action('net:enter:' + b.id).count(), 0)
  await a.click('net:chart')
  await a.click('net:metrics')
  await a.click('net:measure')
  await a.page
    .getByText(/消息往返 · \d+ ms/)
    .first()
    .waitFor()
  await a.page.getByText('已自动重连并重新核验身份', { exact: false }).first().waitFor()
  await a.click('net:chart')
  await visit(a, b)
  await a.click('net:back')
  if (!(await a.action('net:peer:' + b.id).count())) await a.net()
  await a.click('net:peer:' + b.id)
  await a.click('net:disconnect:' + b.id)
  await delay(1600)
  for (const p of [a, b]) {
    assert.equal(await mark(p), 2)
    await p.click('find:home')
    await p.wait('find:public')
  }
  await pair(a, b, 3, false)
  await a.click('net:peer:' + b.id)
  await a.click('net:disconnect:' + b.id)
  await delay(800)
  assert.deepEqual(await Promise.all([mark(a), mark(b)]), [3, 3])
  assert(!JSON.stringify(events).includes(turn.profile.credential))
  console.log('Reconnect consent, route, fresh visit permission, latency check and deliberate disconnect OK')
} finally {
  try {
    await finish()
  } finally {
    await gateB?.close()
    await turn?.close()
    await relay.close()
    await f.close()
  }
}
