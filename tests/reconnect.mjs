import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { launchPreview } from '../scripts/turn-preview.mjs'
import { sampleEcho, quantile } from './latency.mjs'
import { createServer, connect } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture } from './relay-fixture.mjs'
import { signalNode } from './nostr-fixture.mjs'
import { player, finish } from './peers.mjs'
import { startTurn } from '../scripts/turn-process.mjs'

// Disconnect the forwarding sockets, not the browsers. The original TURN
// instance and its credentials remain valid. The local test never needs WAN.
const udpLoss = process.argv.includes('--udp-loss')
const dropExitReplies = process.argv.includes('--drop-exit-replies')
assert.ok(!dropExitReplies || udpLoss, 'Dropping exit replies requires --udp-loss')
const otherTransport = udpLoss ? 'udp' : 'tcp'
const oneWay = Number(process.env.SKY_TEST_ONE_WAY_MS ?? 0)
assert.ok(Number.isInteger(oneWay) && oneWay >= 0 && oneWay <= 100)
assert.ok(!udpLoss || !oneWay, 'TCP delay is only available for the TCP test')
// Isolate a single local TURN/UDP browser. Retain one socket per browser port
// so an ICE restart cannot accidentally reuse the old allocation.
async function udpGate(port) {
  const host = '127.0.0.1'
  const rx = createSocket('udp4')
  const links = new Map()
  let mode = 'open',
    incoming = 0,
    outgoing = 0,
    failure
  const failed = (e) => {
    failure ??= e
  }
  rx.on('error', failed)
  rx.on('message', (msg, from) => {
    if (from.address !== host) return
    if (mode === 'both') {
      outgoing++
      return
    }
    let sock = links.get(from.port)
    if (!sock) {
      sock = createSocket('udp4')
      links.set(from.port, sock)
      sock.on('error', failed)
      sock.on('message', (data, source) => {
        if (source.address !== host || source.port !== port) return
        if (mode !== 'open') incoming++
        else rx.send(data, from.port, host)
      })
      sock.bind(0, host)
    }
    sock.send(msg, port, host)
  })
  rx.bind(0, host)
  await once(rx, 'listening')
  return {
    url: 'turn:127.0.0.1:' + rx.address().port + '?transport=udp',
    async block(direction, ms) {
      const prev = { incoming, outgoing }
      const start = performance.now()
      mode = direction
      await delay(ms)
      mode = 'open'
      if (failure) throw failure
      const elapsed = Math.round(performance.now() - start)
      const dropped = [incoming - prev.incoming, outgoing - prev.outgoing]
      assert.ok(dropped[0] > 0)
      assert.equal(dropped[1] > 0, direction === 'both')
      return { elapsed, dropped }
    },
    close() {
      for (const s of [rx, ...links.values()]) s.close()
    },
  }
}
async function shortLoss(p, gate) {
  await p.close()
  await p.net()
  await p.click('net:metrics')
  const [loss, result] = await Promise.all([gate.block('both', 3000), sampleEcho(p.page, 1)])
  assert.ok(result[0] >= 2750)
  assert.equal(await mark(p), 1)
  console.log('Short UDP interruption', JSON.stringify({ ...loss, echo: result[0] }))
  await p.click('net:chart')
  await p.click('find:home')
}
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
let turn, interruption, app
const initial = process.argv.includes('--initial')
const name = '0.7.4' + (initial ? '-initial' : '')
const counters = { bytes: 0, frames: 0 }
let subscriptions = 0
function countFrames(p) {
  p.page.on('websocket', (ws) =>
    ws.on('framesent', ({ payload }) => {
      counters.bytes += Buffer.byteLength(payload)
      counters.frames++
      if (JSON.parse(payload.toString())[0] === 'REQ') subscriptions++
    }),
  )
}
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
  const gated = { ...turn.profile, urls: [interruption.url] }
  await choose(a, udpLoss ? gated : local)
  const code = await a.code()
  await choose(b, udpLoss ? local : gated, code, allowBoth)
  await Promise.all([trigger(a, 'ask').waitFor(), trigger(b, 'ask').waitFor()])
  await trigger(a, 'ask').click()
  await trigger(b, 'yes').click()
  for (const p of [a, b]) {
    await p.wait('net:peer:' + (p === a ? b : a).id)
    assert.equal(await p.action('find:disable').count(), Number(allowBoth))
    assert.equal(await mark(p), typeof index === 'number' ? index : index.get(p) + 1)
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
async function disconnect(a, b, expected, allowBoth) {
  const before = subscriptions
  const observeMs = allowBoth ? 1600 : 800
  const at = performance.now()
  // The exit notice can reach the peer even when its acknowledgement
  // no longer reaches the sender. Only the UDP test can drop one direction.
  const loss = dropExitReplies && allowBoth ? interruption.block('receive', 2200) : undefined
  loss?.catch(() => {})
  await a.click('net:disconnect:' + b.id)
  // Poll both actual transports. The local graceful-close fallback can take
  // three seconds, longer than the original fixed 1.8 s WAN observation.
  const endedMs = await Promise.all(
    [a, b].map(async (p) => {
      await p.page.waitForFunction(() => window.rtc.at(-1)?.connectionState === 'closed', null, {
        // With one-sided consent there is no resume/1 goodbye. The remote
        // browser may need its normal connectivity timeout to observe exit.
        timeout: allowBoth ? 6000 : 35000,
      })
      return Math.round(performance.now() - at)
    }),
  )
  const exitLoss = await loss
  await delay(observeMs)
  assert.deepEqual(await Promise.all([mark(a), mark(b)]), expected)
  assert.equal(subscriptions, before, 'Disconnect started another signaling exchange')
  console.log('Manual disconnect', JSON.stringify({ allowBoth, endedMs, observeMs, exitLoss }))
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
  const port = Number(/:(\d+)\?/.exec(turn.profile.urls[udpLoss ? 0 : 1])[1])
  interruption = udpLoss ? await udpGate(port) : await gate(port)
  let url
  if (initial || process.argv.includes('--current')) {
    const file = 'dist/SkyOrigin-v' + name + '.zip'
    const digest = createHash('sha256')
      .update(await readFile(file))
      .digest('hex')
    assert.equal(digest, (await readFile(file + '.sha256', 'utf8')).split(/\s/)[0])
    const raw = execFileSync(
      process.platform === 'win32' ? 'tar.exe' : 'unzip',
      process.platform === 'win32' ? ['-xOf', file, 'index.html'] : ['-p', file, 'index.html'],
      { maxBuffer: 40 * 1024 * 1024, windowsHide: true },
    )
    app = await launchPreview(0, raw)
    url = app.url
    f.urls.push(url)
  }
  const a = await player('重连甲', false, url, f)
  const b = await player('重连乙', true, url, f)
  countFrames(a)
  countFrames(b)
  for (const p of [a, b]) {
    await p.click('pause')
    await p.net()
    await p.click('find:home')
  }
  await pair(a, b, 1)
  await Promise.all([verifyPath(a, 'udp'), verifyPath(b, otherTransport)])
  if (udpLoss) {
    await shortLoss(a, interruption)
    assert.equal(await mark(b), 1)
    await Promise.all([verifyPath(a, 'udp'), verifyPath(b, 'udp')])
  }
  await shipment(a, b)
  await visit(a, b)
  await readyToPay(b)
  console.log('Connected, visitor admitted, interrupting', otherTransport)
  const initialSignal = { ...counters }
  const at = performance.now()
  const receiveLoss = udpLoss ? interruption.block('receive', 13800) : interruption.cut()
  receiveLoss?.catch(() => {})
  await chooseFirst(b, 'trade:buy:')
  const pending = (await b.saved()).freight.orders[0].deal
  assert.equal(pending.taken, 1)
  assert.equal(pending.receipt, '')
  assert.equal((await a.saved()).freight.orders[0].deal.taken, null)
  assert.deepEqual(await stock(b), [14, 5])
  assert.deepEqual(await stock(a), [10, 6])
  await b.close()
  await b.net()
  const loss = await receiveLoss
  const links = new Map()
  for (const p of [a, b]) {
    await p.page.waitForFunction(
      () => window.rtc.length >= 2 && window.rtc.at(-1).connectionState === 'connected',
      null,
      { timeout: 92000 },
    )
    await p.page.waitForFunction(() => window.transcript.filter((m) => m.type === 'proof').length >= 2)
    const greetings = (await p.lines()).filter((m) => m.type === 'hello')
    assert.equal(greetings.length, 2)
    assert.notEqual(greetings[0].challenge, greetings[1].challenge)
    const count = await mark(p)
    assert.ok(count === 2 || (udpLoss && count === 3))
    assert.deepEqual(
      await p.page.evaluate(() => window.rtc.slice(0, -1).map((pc) => pc.connectionState)),
      Array(count - 1).fill('closed'),
    )
    assert.equal((await p.lines()).filter((m) => m.type === 'proof').length, 2)
    links.set(p, count)
  }
  const recoveryMs = Math.round(performance.now() - at)
  console.log('Fresh identity checks after network interruption in', recoveryMs, 'ms')
  await Promise.all([verifyPath(a, 'udp'), verifyPath(b, otherTransport)])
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
  const [freshEcho] = await sampleEcho(a.page, 1)
  console.log('Fresh echo after recovery', freshEcho, 'ms')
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
  const repeatSignal = {
    bytes: counters.bytes - initialSignal.bytes,
    frames: counters.frames - initialSignal.frames,
  }
  assert.ok(initialSignal.bytes > 0 && repeatSignal.bytes > 0)
  console.log(
    'Reconnection sample',
    JSON.stringify({
      name,
      oneWay,
      recoveryMs,
      initialSignal,
      repeatSignal,
      ...(loss ? { loss, afterRestoreMs: recoveryMs - loss.elapsed, attempts: [...links.values()] } : {}),
    }),
  )
  await a.click('net:chart')
  await visit(a, b)
  await a.click('net:back')
  if (!(await a.action('net:peer:' + b.id).count())) await a.net()
  await a.click('net:peer:' + b.id)
  await disconnect(a, b, [...links.values()], true)
  for (const p of [a, b]) {
    assert.equal(await mark(p), links.get(p))
    await p.click('find:home')
    await p.wait('find:public')
  }
  await pair(a, b, links, false)
  await a.click('net:peer:' + b.id)
  await disconnect(a, b, [links.get(a) + 1, links.get(b) + 1], false)
  assert(!JSON.stringify(events).includes(turn.profile.credential))
  console.log('Reconnect consent, route, fresh visit permission, latency check and deliberate disconnect OK')
} finally {
  try {
    await finish()
  } finally {
    await app?.close()
    await interruption?.close()
    await turn?.close()
    await relay.close()
    await f.close()
  }
}
