import assert from 'node:assert/strict'
import { createServer } from 'node:https'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { verifyEvent } from 'nostr-tools/pure'
import { fixture } from './relay-fixture.mjs'
import { player, finish } from './peers.mjs'
import { createCode } from '../src/discovery/wire.ts'
import { eventKind } from '../src/discovery/mode.ts'

// Independent local TLS test servers. This test never posts to third-party nodes.
const f = await fixture()
const relays = []
const events = []
let subscriptions = 0
async function node() {
  const server = createServer(f.tls)
  const wss = new WebSocketServer({ server })
  const clients = new Map()
  wss.on('connection', (ws, req) => {
    ws.on('error', () => ws.terminate())
    ws.on('close', () => clients.delete(ws))
    const send = (msg) => ws.send(JSON.stringify(msg))
    ws.on('message', (bytes) => {
      const [op, id, t, p] = JSON.parse(bytes.toString())
      if (op === 'CLOSE') return clients.delete(ws)
      if (op === 'REQ') {
        assert.deepEqual(t.kinds, [eventKind])
        assert.deepEqual(p.kinds, [eventKind])
        assert.equal(t.limit, 0)
        assert.equal(p.limit, 0)
        assert.equal(p['#p'].length, 1)
        assert.ok(t['#t'].length > 0 && t['#t'].length <= 8)
        subscriptions++
        if (req.url === '/reject') return send(['CLOSED', id, 'restricted: disabled'])
        clients.set(ws, { id, t: t['#t'], p: p['#p'] })
        send(['EOSE', id])
        return
      }
      assert.equal(op, 'EVENT')
      const event = id
      assert.ok(verifyEvent(event))
      assert.equal(event.kind, eventKind)
      events.push(event)
      send(['OK', event.id, true, ''])
      const [[field, key]] = event.tags
      for (const [peer, sub] of clients) {
        if (!sub[field].includes(key)) continue
        // Inject a corrupted event first, then deliver the same good event twice.
        for (const e of [{ ...event, sig: '0'.repeat(128) }, event, event])
          peer.send(JSON.stringify(['EVENT', sub.id, e]))
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'wss://127.0.0.1:' + server.address().port + '/'
  f.urls.push(url, url + 'reject')
  const relay = {
    url,
    clients,
    close: async () => {
      for (const s of wss.clients) s.terminate()
      wss.close()
      await new Promise((r) => server.close(r))
    },
  }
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
  await start(a, 'new')
  const code = await a.code()
  assert.equal(code.length, 43)
  privateFields.push(code)
  await wait(a, '收发正常')
  await start(b, 'join', createCode())
  await wait(b, '收发正常')
  assert.equal(await action(a, 'ask').count(), 0)
  assert.equal(await action(b, 'ask').count(), 0)
  await b.click('find:stop')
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
    events
      .slice(first)
      .some((e) => e.tags[0][0] === 't' && e.content.includes('proof') && !pubs.has(e.pubkey)),
  )
  await a.click('find:stop')
  await b.click('find:stop')
  for (const value of privateFields)
    assert.ok(!JSON.stringify(events).includes(value), 'Private value leaked to a relay')
  console.log(
    'NIP-01 TLS relays · malformed/replayed frames, refusal, invite isolation, no address before consent, two-node failover, returning friends and encrypted signaling OK',
  )
} catch (e) {
  for (const p of [a, b])
    if (p) console.log((await p.text().catch(() => '')).replace(/[\w-]{43}/g, '[redacted]').slice(0, 280))
  throw e
} finally {
  try {
    await finish()
  } finally {
    await Promise.all(relays.map((r) => r.close()))
    await f.close()
  }
}
