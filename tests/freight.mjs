import assert from 'node:assert/strict'
import { player, pair, finish, failures } from './peers.mjs'
const at = (p, prefix) => p.$('#dialog [data-do^="' + prefix + '"]:visible').first()
const press = (p, prefix) => at(p, prefix).click()
const text = async (p, matcher) => p.page.locator('#dialog .pane').getByText(matcher).first().waitFor()
async function member(p) {
  await p.click('net:members')
  await p.click('net:credential')
  const proof = await p.code()
  await p.click('net:members')
  await p.click('net:chart')
  return proof
}
async function add(p, proof) {
  await p.click('net:members')
  await p.click('net:register')
  await p.$('#incoming').fill(proof)
  await p.click('net:enroll')
}
async function reload(p) {
  await p.page.reload()
  await p.settle()
  await p.click('pause')
  await p.net()
}
const stock = async (p) => {
  const { wood, wheat } = (await p.saved()).stock
  return [wood, wheat]
}
const waitStage = async (p, n) =>
  p.page.waitForFunction((n) => {
    const d = JSON.parse(localStorage.getItem('skyorigin.home.pq1')).freight?.orders[0]?.deal
    return d && (d.receipt ? 2 : d.decision ? 1 : 0) === n
  }, n)
let a, b, c
try {
  a = await player('松木岛')
  b = await player('鸥鹭港')
  c = await player('金穗岛', true)
  await a.book('归船', '星灯在港口起落。', true)
  await a.book('仅在本岛', '私人货架。', false)
  for (const p of [a, b, c]) {
    await p.click('pause')
    await p.net()
    await p.publish()
  }
  const aProof = await member(a),
    cProof = await member(c)
  await add(a, cProof)
  await add(b, cProof)
  await add(c, aProof)
  await pair(a, b)
  await b.click('net:peer:' + a.id)
  await b.click('net:request:' + a.id)
  await a.click('net:allow:' + b.id)
  await b.wait('net:books:' + a.id)
  await a.click('net:peer:' + b.id)
  await a.click('net:assign:' + b.id)
  await a.$('#reader').selectOption(c.id)
  await a.$('#lease-tour').selectOption('8')
  await a.click('net:grant:' + b.id)
  await at(a, 'net:revoke:').waitFor()
  await b.click('net:chart')
  await b.click('net:copies')
  await text(b, /漫游至/)
  await a.close()
  await a.click('journal')
  await a.click('dock')
  await a.click('port:safety')
  await a.$('#words').fill('桂花')
  await a.$('#post-policy').selectOption('known')
  await a.click('port:policy')
  await a.click('trade:yard')
  await a.capture('port-yard')
  await a.click('trade:build:1')
  assert.deepEqual(await stock(a), [8, 4])
  await a.click('trade:home')
  await a.click('trade:new')
  await a.$('#buyer').selectOption(c.id)
  await a.$('#keeper').selectOption(b.id)
  await a.$('#lots').selectOption('2')
  await a.capture('freight-draft')
  await a.click('trade:add')
  await a.capture('freight-route')
  await press(a, 'trade:send:')
  await waitStage(b, 0)
  assert.deepEqual(await stock(a), [4, 4])
  await a.close()
  await a.click('journal')
  await a.click('dock')
  await a.click('atlas:home')
  assert.equal(await a.$('.sky-pin').count(), 3)
  await a.capture('freight-map')
  await a.page.goto('about:blank')
  await b.close()
  await reload(b)
  await pair(b, c)
  await c.click('net:copies')
  await press(c, 'net:fetch:')
  await press(c, 'net:edition:')
  await text(c, /接待至/)
  await c.capture('tour-offer')
  await press(c, 'net:tour:')
  await c.wait('net:back')
  await c.capture('tour-scene')
  await c.$('#temp [data-do^="net:edition:"]').click()
  await c.page.getByText('归船', { exact: true }).click()
  assert.match(await c.text(), /星灯/)
  assert.doesNotMatch(await c.text(), /私人货架|仅在本岛/)
  await press(c, 'port:write:')
  await c.$('#post-note').fill('桂花到港时，星灯很美。')
  await press(c, 'port:send:')
  await text(c, /待双方重连/)
  await c.capture('tour-note')
  assert.equal(
    (await c.lines()).some((m) => m.type === 'mail/1'),
    false,
  )
  await c.close()
  await c.click('net:back')
  console.log(
    'Offline signed island walk and public library delivered by a reloaded keeper. Private journal stayed local.',
  )
  await b.click('dock')
  await b.click('trade:ledger')
  await press(b, 'trade:order:')
  await b.capture('freight-keeper')
  assert.equal((await c.saved()).freight, undefined)
  await press(b, 'trade:carry:')
  await waitStage(c, 0)
  await c.click('journal')
  await c.click('dock')
  await c.click('trade:ledger')
  await press(c, 'trade:order:')
  await c.$('#take').selectOption('1')
  await c.capture('freight-check')
  await press(c, 'trade:take:')
  await c.capture('freight-confirm')
  await press(c, 'trade:buy:')
  await waitStage(b, 1)
  assert.deepEqual(await stock(c), [14, 5])
  assert.deepEqual(await stock(b), [12, 6])
  await c.page.goto('about:blank')
  await reload(b)
  await a.nav()
  await a.click('pause')
  await a.net()
  await pair(a, b)
  await waitStage(a, 2)
  await waitStage(b, 2)
  assert.deepEqual(await stock(a), [6, 5])
  await a.click('dock')
  await a.click('trade:ledger')
  await press(a, 'trade:order:')
  await a.capture('freight-receipt')
  await press(a, 'trade:retry:')
  await press(a, 'trade:retry:')
  assert.deepEqual(await stock(a), [6, 5])
  await a.page.goto('about:blank')
  await reload(b)
  await c.nav()
  await c.click('pause')
  await c.net()
  await pair(b, c)
  await waitStage(c, 2)
  assert.deepEqual(await stock(b), [12, 6])
  assert.deepEqual(await stock(c), [14, 5])
  assert.deepEqual((await c.saved()).freight.orders[0].deal, (await b.saved()).freight.orders[0].deal)
  console.log(
    'Three-way offline route OK. One of two lots accepted. Returned goods and payment posted once, no keeper stock changes.',
  )
  assert.equal(
    (await c.lines()).some((m) => m.type === 'mail/1'),
    false,
  )
  await a.nav()
  await a.click('pause')
  await a.net()
  await pair(a, c)
  await c.page.waitForFunction(() => window.transcript.some((m) => m.type === 'mail/1' && m.op === 'note'))
  await a.click('dock')
  await a.click('port:mail')
  await press(a, 'port:letter:')
  await text(a, /自定义过滤词/)
  assert.doesNotMatch(await a.text(), /桂花/)
  await a.$('.content-stop summary').click()
  assert.match(await a.text(), /星灯很美/)
  await a.capture('post-open')
  await c.click('dock')
  await c.click('port:mail')
  await text(c, /已送达/)
  assert.equal(
    (await b.lines()).some((m) => m.type === 'mail/1'),
    false,
  )
  console.log(
    'Offline visitor note survived reboot, filtered by the owner on receipt. No mail frame went to the keeper.',
  )
  // Only the visitor's browser clock advances. Keep the underlying connection up.
  await c.page.clock.install()
  await reload(c)
  await b.close()
  await b.net()
  await pair(b, c)
  await c.click('net:copies')
  await press(c, 'net:fetch:')
  await press(c, 'net:edition:')
  await press(c, 'net:tour:')
  await c.wait('net:back')
  await c.page.clock.fastForward(8 * 60 * 60 * 1000 + 2000)
  await c.action('net:back').waitFor({ state: 'detached' })
  await c.net()
  await c.wait('net:peer:' + b.id)
  await c.click('net:copies')
  assert.equal(await at(c, 'net:fetch:').count(), 0)
  assert.equal(await at(c, 'net:edition:').count(), 0)
  assert.deepEqual(await stock(c), [14, 5])
  console.log(
    'Simulated the eight-hour expiry in the visitor browser. Tour ended and the keeper connection remained up.',
  )
} catch (e) {
  for (const [i, p] of [a, b, c].entries())
    if (p && p.page.url() !== 'about:blank') {
      await p.capture('freight-failed-' + i).catch(() => {})
      console.error(
        'player',
        i,
        await p.page
          .locator('#dialog')
          .getAttribute('data-view')
          .catch(() => ''),
        await p.$('.error').allInnerTexts(),
      )
    }
  console.error(failures)
  throw e
} finally {
  await finish()
}
