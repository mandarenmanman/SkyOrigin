import assert from 'node:assert/strict'
import { preview } from 'vite'
import { WebSocket } from 'ws'
import { player, finish } from './peers.mjs'
import { nearbyPath } from '../scripts/nearby.mjs'

const configured = process.env.SKY_TEST_PREVIEW
if (configured && !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(configured))
  throw new Error('Expected local preview URL')
const app = configured ? null : await preview({ preview: { host: '127.0.0.1', port: 0 } })
const url = configured ?? 'http://127.0.0.1:' + app.httpServer.address().port + '/'
const socket = url.replace('http:', 'ws:').slice(0, -1) + nearbyPath
const allowed = { urls: [url, socket] }
const action = (p, id) => {
  const items = p.$('[data-do^="find:' + id + ':"]:visible')
  const other = p === a ? b : a
  if (id === 'ask') return items.filter({ hasText: other.id.slice(0, 6) })
  if (id === 'yes' || id === 'no')
    return p
      .$('.knock')
      .filter({ hasText: other.id.slice(0, 6) })
      .locator('[data-do^="find:' + id + ':"]')
  return items.first()
}
const none = async (p) => assert.equal(await p.page.evaluate(() => window.servers.length), 0)
const settle = (p, text) => p.page.getByText(text, { exact: false }).first().waitFor()
async function blocked(origin) {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(socket, { origin, handshakeTimeout: 2000 })
    ws.once('open', () => {
      ws.close()
      reject(Error('Foreign origin was accepted'))
    })
    ws.once('error', () => resolve())
  })
}
let a, b
try {
  await blocked('https://unrelated.invalid')
  await blocked('null')
  a = await player('松石湾', false, url, allowed)
  b = await player('白鹭滩', true, url, allowed)
  assert.notEqual(a.id, b.id)
  const sockets = []
  for (const p of [a, b]) {
    p.page.on('websocket', (ws) => sockets.push(ws.url()))
    await p.click('journal')
    await p.click('dock')
    await p.click('find:home')
    await p.wait('find:local')
  }
  assert.deepEqual(sockets, [])
  await a.capture('nearby-home')
  await a.click('find:local')
  await settle(a, '节点已确认发布')
  await b.click('find:local')
  await Promise.all([action(a, 'ask').waitFor(), action(b, 'ask').waitFor()])
  assert.deepEqual(sockets, [socket, socket])
  await b.capture('nearby-list')
  await action(a, 'ask').click()
  await action(b, 'yes').waitFor()
  await none(a)
  await none(b)
  await b.capture('nearby-incoming')
  await action(b, 'no').click()
  await settle(a, '对方正忙或婉拒')
  await none(a)
  await none(b)
  await action(a, 'ask').click()
  await action(b, 'yes').waitFor()
  await action(a, 'cancel').click()
  await settle(b, '对方取消了')
  await none(a)
  await none(b)
  await action(a, 'ask').click()
  await action(b, 'yes').click()
  await Promise.all([a.wait('net:peer:' + b.id), b.wait('net:peer:' + a.id)])
  for (const p of [a, b]) {
    assert.deepEqual(await p.page.evaluate(() => window.servers), [[]])
    assert.deepEqual(
      (await p.lines()).slice(0, 2).map((x) => x.type),
      ['hello', 'proof'],
    )
    assert.ok(!(await p.lines()).some((x) => x.type === 'visit/1' || x.type === 'card'))
  }
  await a.capture('nearby-connected')
  await a.click('find:stop')
  await b.click('find:stop')
  await a.click('net:chart')
  await a.click('net:metrics')
  await settle(a, '本机发现 · 已互认')
  await settle(a, '建连路径')
  await a.click('net:chart')
  await a.click('net:peer:' + b.id)
  await a.click('net:request:' + b.id)
  await settle(b, '有人申请登岛')
  await b.click('net:peer:' + a.id)
  await b.click('net:allow:' + a.id)
  await a.click('net:enter:' + b.id)
  await a.wait('net:back')
  await a.click('net:back')
  await b.click('net:peer:' + a.id)
  await b.click('net:disconnect:' + a.id)
  await b.click('find:home')
  await b.click('find:local')
  await settle(b, '节点已确认发布')
  await b.click('net:chart')
  await b.click('net:settings')
  await b.click('net:mode:closed')
  await b.click('net:chart')
  assert.equal(await b.action('find:home').count(), 0)
  await b.nav()
  await b.net()
  await b.click('net:settings')
  await b.click('net:mode:quiet')
  await b.click('net:chart')
  await b.click('find:home')
  await b.wait('find:local')
  assert.deepEqual(sockets, [socket, socket, socket])
  console.log(
    'Local discovery on',
    url,
    '· origins, two browsers, reject/cancel, identity, visit after discovery closed, privacy and reload OK',
  )
} catch (error) {
  for (const p of [a, b]) if (p) console.log((await p.text().catch(() => '')).slice(0, 320))
  throw error
} finally {
  try {
    await finish()
  } finally {
    if (app) await app.close()
  }
}
