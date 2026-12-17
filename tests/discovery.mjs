import assert from 'node:assert/strict'
import { player, pair, finish } from './peers.mjs'

// A and C never have an open connection. C is given A's credential separately.
try {
  const a = await player('雾凇岛')
  const b = await player('中转岛')
  const c = await player('闻溪岛')
  await Promise.all([a.net(), b.net(), c.net()])
  await Promise.all([a.publish(), b.publish()])
  await a.click('net:members')
  await a.click('net:credential')
  const credential = await a.code()
  await a.click('net:members')
  await a.click('net:chart')
  await pair(a, b)
  await b.page.getByText('雾凇岛', { exact: true }).waitFor()
  await a.click('net:peer:' + b.id)
  await a.click('net:disconnect:' + b.id)
  await b.page.getByText(/在线状态未知/).waitFor()
  await a.page.close()

  await pair(b, c)
  await c.page.getByText(/等待补证/).waitFor()
  assert.doesNotMatch(await c.text(), /雾凇岛/)
  assert.equal(
    (await c.lines()).filter((l) => l.type === 'card').length,
    0,
    'quiet island cannot send its own card',
  )
  await c.click('net:members')
  await c.click('net:register')
  await c.$('#incoming').fill(credential)
  await c.click('net:enroll')
  await c.page.getByText('雾凇岛', { exact: true }).waitFor()
  assert.equal(await c.page.getByText('雾凇岛', { exact: true }).count(), 1)
  await c.capture('discovery')
  await c.click('net:peer:' + a.id)
  assert.match(await c.text(), /在线状态未知/)
  assert.equal(await c.action('net:request:' + a.id).count(), 0)
  assert.ok((await b.lines()).every((x) => ['hello', 'proof', 'card'].includes(x.type)))
  await c.click('net:chart')
  await c.click('net:settings')
  await c.click('net:mode:closed')
  await c.click('net:chart')
  assert.equal(await c.action('net:offer').count(), 0)
  await b.page.getByText(/0 座直连/).waitFor()
  console.log(
    'Three isolated Chrome processes OK. Offline signed card forwarded once, held until trusted membership, no automatic visit or download.',
  )
} finally {
  await finish()
}
