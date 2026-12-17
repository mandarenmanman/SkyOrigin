import assert from 'node:assert/strict'
import { player, finish } from './peers.mjs'
import { fixture } from './relay-fixture.mjs'

const f = await fixture()
const busy = await f.start({ capacity: 1 })
const main = await f.start()
const favorite = await f.start()
const spare = await f.start()
const sockets = []
const actors = []
import {
  credentials,
  enroll,
  on,
  favoriteNode,
  listen,
  share,
  collect,
  dial,
  check,
} from './relay-actions.mjs'
try {
  const h = await player('听雨岛', false, undefined, f)
  const g = await player('归雁岛', true, undefined, f)
  actors.push(h, g)
  for (const p of actors)
    p.page.on('websocket', (ws) => {
      const socket = { url: ws.url(), from: p.id, sent: [] }
      sockets.push(socket)
      ws.on('framesent', ({ payload }) => {
        const { op } = JSON.parse(payload)
        assert.ok(
          [
            'probe',
            'login',
            'listen',
            'stop',
            'knock',
            'accept',
            'decline',
            'cancel',
            'offer',
            'answer',
          ].includes(op),
        )
        socket.sent.push(op)
      })
    })
  const [a, b] = await Promise.all(actors.map(credentials))
  await Promise.all([enroll(h, b), enroll(g, a)])
  const visitor = JSON.parse(b).key
  await h.publish()
  await Promise.all(actors.map((p) => p.click('relay:home')))
  await on(h)
  for (const node of [busy, main, spare]) await listen(h, node)
  const sharing = await share(h, 'public', [busy, main, spare])
  const pub = JSON.parse(sharing)
  assert.equal(pub.entry.audience, 'public')
  assert.equal(pub.card.name, '听雨岛')
  await collect(g, sharing)
  await g.click('relay:pick:' + pub.entry.signature)
  assert.equal(await g.action('relay:contact:' + pub.entry.signature).count(), 0)
  await g.click('relay:home')
  assert.equal(sockets.filter((s) => s.from === g.id).length, 0)
  assert.deepEqual(await g.page.evaluate(() => window.rtc.length), 0)
  await g.click('net:chart')
  // Force the browser's local offer API to fail once. Strict mode must not probe a fallback.
  await g.page.evaluate(() => {
    const rtc = RTCPeerConnection.prototype,
      original = rtc.createOffer
    rtc.createOffer = async function () {
      rtc.createOffer = original
      throw new DOMException('test-only offer failure', 'OperationError')
    }
  })
  await g.click('net:offer')
  await g.$('.error').waitFor()
  await g.click('net:metrics')
  const snap = JSON.parse(decodeURIComponent((await g.$('#diagnostics').getAttribute('href')).split(',')[1]))
  assert.equal(snap.direct[0].stage, 'failed')
  assert.equal(snap.mode, 'strict')
  assert.ok(Object.values(snap.signal).every((n) => n === 0))
  assert.equal(sockets.filter((s) => s.from === g.id).length, 0)
  await g.click('net:chart')
  await g.click('relay:home')
  await on(g)
  await favoriteNode(g, { id: spare.id, url: favorite.url })
  await g.click('relay:listen:' + spare.id)
  await g.page
    .getByText(/节点公钥不符/)
    .first()
    .waitFor()
  assert.deepEqual(sockets.find((s) => s.from === g.id).sent, ['probe'])
  await g.click('relay:node:' + spare.id)
  await g.click('relay:remove:' + spare.id)
  await favoriteNode(g, favorite)
  await g.click('relay:home')
  await dial(g, sharing, [busy, main, spare])
  await h.$('[data-do^="relay:no:"]').waitFor()
  assert.equal(busy.stats().full, 1)
  assert.equal(main.stats().requests, 1)
  assert.equal(main.stats().offers, 0)
  assert.deepEqual(await g.page.evaluate(() => window.rtc.length), 1)
  await h.capture('relay-consent')
  await h.$('[data-do^="relay:no:"]').click()
  await g.page
    .getByText(/岛主未同意联系/)
    .first()
    .waitFor()
  assert.equal(spare.stats().requests, 0)
  assert.equal(await g.action('relay:node:' + favorite.id).count(), 1)
  assert.equal(await g.action('relay:node:' + main.id).count(), 0)
  assert.equal(favorite.stats().active, 0)
  await h.click('net:chart')
  await h.click('net:settings')
  await h.click('net:mode:quiet')
  await check(() => [busy, main, spare].every((n) => n.stats().active === 0), 'public listeners still active')
  await h.click('net:chart')
  await h.click('relay:home')
  await h.click('relay:out:public')
  const revoked = await h.code()
  assert.deepEqual(JSON.parse(revoked).entry.relays, [])
  await h.click('relay:home')
  await collect(g, revoked)
  await collect(g, sharing)
  assert.equal(await g.action('relay:pick:' + pub.entry.signature).count(), 0)
  await h.click('relay:node:' + main.id)
  await h.click('relay:listen:' + main.id)
  await h.wait('relay:share')
  const privateFile = await share(h, visitor, [main])
  const named = JSON.parse(privateFile)
  assert.equal(named.card, null)
  assert.equal(named.entry.audience, visitor)
  await collect(g, privateFile)
  await dial(g, privateFile, [main])
  await h.$('[data-do^="relay:yes:"]').click()
  await check(() => main.stats().answers === 1, 'SDP did not complete')
  await Promise.all(
    actors.map((p) =>
      p.page
        .getByText(/已建立玩家直连/)
        .first()
        .waitFor(),
    ),
  )
  assert.equal(main.stats().offers, 1)
  for (const p of actors) {
    assert.deepEqual(
      (await p.lines()).slice(0, 2).map((m) => m.type),
      ['hello', 'proof'],
    )
    assert.equal((await p.lines()).filter((m) => m.type === 'visit/1').length, 0)
    assert.equal(await p.page.evaluate(() => window.servers.every((v) => v.length === 0)), true)
    await p.click('net:chart')
    await p.page.getByText(/1 座直连/).waitFor()
    await p.click('net:metrics')
    const uri = await p.$('#diagnostics').getAttribute('href')
    const report = JSON.parse(decodeURIComponent(uri.split(',')[1]))
    assert.ok(report.signal.sentBytes > 0 && report.signal.receivedBytes > 0)
    assert.equal(report.direct[0].route, 'signal')
    assert.equal(report.direct[0].stage, 'connected')
    assert.ok(!JSON.stringify(report).includes(main.id))
    assert.doesNotMatch(JSON.stringify(report), /127\.0\.0\.1|wss:|归雁|听雨|fingerprint/)
    await p.click('net:chart')
  }
  await main.close()
  await g.click('net:peer:' + h.id)
  await g.click('net:request:' + h.id)
  await h.click('net:allow:' + g.id)
  await g.wait('net:enter:' + h.id)
  await g.click('net:enter:' + h.id)
  await g.wait('net:back')
  await g.capture('relay-direct')
  await g.click('net:back')
  await h.click('net:settings')
  await h.click('net:mode:closed')
  await h.click('net:chart')
  await h.click('relay:home')
  assert.equal(await h.action('relay:share').count(), 0)
  await g.net()
  await g.click('relay:home')
  assert.equal(await g.action('relay:node:' + favorite.id).count(), 1)
  await g.click('relay:off')
  await g.page.reload()
  await g.settle()
  await g.net()
  await g.click('relay:home')
  await g.wait('relay:help')
  await collect(g, sharing)
  assert.equal(await g.action('relay:pick:' + pub.entry.signature).count(), 0)
  assert.equal(await g.action('relay:node:' + favorite.id).count(), 1)
  assert.equal(favorite.stats().accepted, 1)
  // Simulate a second window switching off and terminating immediately before
  // the IndexedDB update. The live listener must stop on the storage event.
  await on(g)
  await g.click('relay:node:' + favorite.id)
  await g.click('relay:auto:' + favorite.id)
  await g.$('[data-do="relay:auto:' + favorite.id + '"][aria-checked="true"]').waitFor()
  await g.click('relay:listen:' + favorite.id)
  await g.wait('relay:share')
  assert.equal(favorite.stats().active, 1)
  const admitted = favorite.stats().accepted
  const twin = await g.page.context().newPage()
  await twin.addInitScript(() => {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('skyorigin.relay.'))
    if (keys.length === 1) localStorage.removeItem(keys[0])
  })
  await twin.goto(g.page.url(), { waitUntil: 'domcontentloaded' })
  await twin.close()
  await g.wait('relay:help')
  await check(() => favorite.stats().active === 0, 'signal registration survived cross-window opt out')
  await g.page.reload()
  await g.settle()
  await g.net()
  await g.click('relay:home')
  await g.wait('relay:help')
  assert.equal(favorite.stats().accepted, admitted)
  await on(g)
  await g.click('relay:node:' + favorite.id)
  assert.equal(await g.action('relay:auto:' + favorite.id).getAttribute('aria-checked'), 'false')
  await g.click('relay:home')
  await g.click('relay:off')
  await g.wait('relay:help')
  console.log(
    'R01–R08 本机双浏览器，严格模式、节点验身、满载切换、拒绝即止、撤回防重放、私发、独立登岛、节点停机后直连、收藏和跨窗口关停通过。',
  )
} catch (e) {
  for (const p of actors) console.error((await p.text().catch(() => '')).slice(0, 440))
  console.error(sockets.map(({ url, sent }) => ({ url, sent })))
  throw e
} finally {
  await f.close()
  await finish()
}
