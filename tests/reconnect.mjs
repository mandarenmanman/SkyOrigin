import assert from 'node:assert/strict'
import { once } from 'node:events'
import { sampleEcho, quantile } from './latency.mjs'
import { createServer, connect } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture } from './relay-fixture.mjs'
import { signalNode } from './nostr-fixture.mjs'
import { player, finish } from './peers.mjs'
import { startTurn } from '../scripts/turn-process.mjs'

// Disconnect the forwarding sockets, not the browsers. The original TURN
// instance and its credentials remain valid. The local test never needs WAN.
const oneWay = Number(process.env.SKY_TEST_ONE_WAY_MS ?? 0)
assert.ok(Number.isInteger(oneWay) && oneWay >= 0 && oneWay <= 100)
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
    if (!oneWay) a.pipe(b).pipe(a)
    else {
      // Test-only fixed propagation delay on the guest's two TCP directions.
      // Queue writes in order without charging the delay once per chunk.
      const forward = (source, dest) => {
        const timers = new Set()
        source.on('data', (chunk) => {
          const t = setTimeout(() => {
            timers.delete(t)
            if (!dest.destroyed && !dest.write(chunk)) source.pause()
          }, oneWay)
          timers.add(t)
        })
        dest.on('drain', () => source.resume())
        source.on('end', () => {
          setTimeout(() => dest.end(), oneWay)
        })
        source.on('close', () => {
          for (const timer of timers) clearTimeout(timer)
        })
      }
      forward(a, b)
      forward(b, a)
    }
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
const chooseFirst = (p, prefix) =>
  p
    .$('#dialog [data-do^="' + prefix + '"]:visible')
    .first()
    .click()
const stock = async (p) => {
  const { wood, wheat } = (await p.saved()).stock
  return [wood, wheat]
}
async function shipment(a, b) {
  await a.click('dock')
  await a.click('trade:home')
  await a.click('trade:new')
  await a.$('#buyer').selectOption(b.id)
  await a.click('trade:add')
  await chooseFirst(a, 'trade:send:')
  await b.page.waitForFunction(
    () => !!JSON.parse(localStorage.getItem('skyorigin.home.pq1')).freight?.orders.length,
  )
  await a.close()
  await a.net()
}
async function readyToPay(b) {
  await b.close()
  await b.click('journal')
  await b.click('dock')
  await b.click('trade:ledger')
  await chooseFirst(b, 'trade:order:')
  await chooseFirst(b, 'trade:take:')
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
    await p.click('pause')
    await p.net()
    await p.click('find:home')
  }
  await pair(a, b, 1)
  await Promise.all([verifyPath(a, 'udp'), verifyPath(b, 'tcp')])
  await shipment(a, b)
  await visit(a, b)
  await readyToPay(b)
  console.log('Connected, visitor admitted, cutting only the guest TCP path')
  const at = Date.now()
  gateB.cut()
  await chooseFirst(b, 'trade:buy:')
  const pending = (await b.saved()).freight.orders[0].deal
  assert.equal(pending.taken, 1)
  assert.equal(pending.receipt, '')
  assert.equal((await a.saved()).freight.orders[0].deal.taken, null)
  assert.deepEqual(await stock(b), [14, 5])
  assert.deepEqual(await stock(a), [10, 6])
  await b.close()
  await b.net()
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
  for (const p of [a, b])
    await p.page.waitForFunction(
      () => !!JSON.parse(localStorage.getItem('skyorigin.home.pq1')).freight.orders[0].deal.receipt,
    )
  const settled = (await a.saved()).freight.orders[0].deal
  assert.equal(settled.decision, pending.decision)
  assert.deepEqual(settled, (await b.saved()).freight.orders[0].deal)
  assert.deepEqual(await stock(a), [10, 7])
  assert.deepEqual(await stock(b), [14, 5])
  console.log(
    'Payment signed during transport outage, delivered after reconnection and credited exactly once.',
  )
  assert.equal(await a.action('net:back').count(), 0)
  if (!(await a.action('net:peer:' + b.id).count())) await a.net()
  await a.click('net:peer:' + b.id)
  await a.wait('net:request:' + b.id)
  assert.equal(await a.action('net:enter:' + b.id).count(), 0)
  await a.click('net:chart')
  await a.click('net:metrics')
  await a.page
    .getByText(/后量子混合加密 · 双签名已核验/)
    .first()
    .waitFor()
  await a.click('net:measure')
  await a.page
    .getByText(/消息往返 · \d+ ms/)
    .first()
    .waitFor()
  console.log(
    await a.page
      .getByText(/消息往返 · \d+ ms/)
      .first()
      .innerText(),
  )
  await a.page.getByText('已自动重连并重新核验身份', { exact: false }).first().waitFor()
  if (oneWay) {
    await delay(300)
    const rtt = await sampleEcho(a.page, 12)
    assert.ok(quantile(rtt, 0.5) >= 2 * oneWay - 3)
    console.log(
      'Local TCP timing',
      JSON.stringify({ oneWay, rtt, median: quantile(rtt, 0.5), p95: quantile(rtt, 0.95) }),
    )
  }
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
