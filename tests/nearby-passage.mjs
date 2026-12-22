import assert from 'node:assert/strict'
import { preview } from 'vite'
import { nearbyPath } from '../scripts/nearby.mjs'
import { player, finish, failures } from './peers.mjs'

// Three ordinary players start from the local button. Nobody closes discovery
// before opening the map. Only A–B and B–C contact each other in discovery.
const app = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const url = 'http://127.0.0.1:' + app.httpServer.address().port + '/'
const allowed = { urls: [url, url.replace('http:', 'ws:').slice(0, -1) + nearbyPath] }
const friends = []
const press = (p, prefix) =>
  p
    .$('#dialog [data-do^="' + prefix + '"]:visible')
    .first()
    .click()
async function join(name, small = false) {
  const p = await player(name, small, url, allowed)
  friends.push(p)
  await p.net()
  await p.publish()
  await p.close()
  await p.click('journal')
  await p.click('dock')
  await p.click('find:home')
  await p.click('find:local')
  await p.page.getByText('节点已确认发布', { exact: false }).first().waitFor()
  return p
}
async function link(p, q) {
  await p
    .$('[data-do^="find:ask:"]:visible')
    .filter({ hasText: q.id.slice(0, 6) })
    .click()
  await q
    .$('.knock')
    .filter({ hasText: p.id.slice(0, 6) })
    .locator('[data-do^="find:yes:"]')
    .click()
  await Promise.all([p.wait('net:peer:' + q.id), q.wait('net:peer:' + p.id)])
}
async function introduce(c, a) {
  await c.click('dock')
  await c.click('atlas:home')
  await c.$('.sky-unknown').click()
  await press(c, 'port:card:')
  await press(c, 'port:bridge:')
  await press(c, 'port:call:')
  await a.click('port:intro')
  assert.equal(await a.page.evaluate(() => window.rtc.length), 1)
  assert.equal(await c.page.evaluate(() => window.rtc.length), 1)
}
try {
  const a = await join('春溪岛')
  const b = await join('林间港')
  await link(b, a)
  await b.page
    .getByText(/春溪岛/)
    .first()
    .waitFor()
  const c = await join('樱桃岛', true)
  await link(b, c)
  for (const p of [a, b, c]) await p.wait('find:stop')
  await introduce(c, a)
  await press(a, 'port:decline:')
  await c.page
    .getByText(/对方婉拒/)
    .first()
    .waitFor()
  await a.click('find:home')
  await a.wait('find:stop')
  await introduce(c, a)
  await press(a, 'port:accept:')
  for (const [p, q] of [
    [a, c],
    [c, a],
  ]) {
    await p.wait('net:peer:' + q.id)
    await p.wait('net:peer:' + b.id)
    await p.wait('find:local')
    assert.equal(await p.page.evaluate(() => window.rtc.length), 2)
    assert.ok((await p.lines()).every((m) => m.type !== 'visit/1'))
  }
  await b.wait('find:stop')
  for (const p of [a, c]) await b.wait('net:peer:' + p.id)
  console.log(
    'Local discovery stayed open for the introducer. Approval switched both endpoints, rejection kept listening, links survived and no landing was granted.',
  )
} catch (e) {
  for (const [i, p] of friends.entries()) await p.capture('nearby-meet-failed-' + i).catch(() => {})
  throw e
} finally {
  try {
    await finish()
  } finally {
    await app.close()
  }
}
assert.deepEqual(failures, [])
