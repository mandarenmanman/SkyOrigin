import { player, pair, finish } from './peers.mjs'
import assert from 'node:assert/strict'
const all = []
async function ledger(p) {
  await p.click('world:export')
  const result = await p.$('#ledger').inputValue()
  await p.click('world:detail')
  return result
}
async function importBook(p, raw) {
  await p.click('world:import')
  await p.$('#council-input').fill(raw)
  await p.click('world:check')
  await p.click('world:adopt')
  await p.wait('world:export')
}
async function desk(p) {
  await p.click('journal')
  await p.click('dock')
  await p.click('world:home')
}
async function change(p, enter = true) {
  await p.click(enter ? 'world:enter' : 'world:practice')
  await Promise.all([
    p.page.waitForEvent('domcontentloaded'),
    p.click(enter ? 'world:switch' : 'world:switchBack'),
  ])
  await p.settle()
}
async function stockShop(p) {
  await p.click('shop:home')
  await p.click('shop:about')
  await p.click('shop:create')
  await p.click('shop:deposit')
  await p.page.getByText(/架上有 1 个/).waitFor()
  await p.click('shop:home')
  await p.click('shop:open')
  await p.wait('shop:issue')
}
async function shift(p) {
  await p.click('journal')
  await p.click('duty:home')
  await p.$('#duty-duration').selectOption('60')
  await p.click('duty:preview')
  await p.click('duty:leave')
  await p.click('duty:return')
  await p.click('duty:settle')
  await p.page.getByText('值守已入账', { exact: true }).waitFor()
  await p.close()
}
try {
  for (const name of ['开山岛', '风岛', '雨岛', '云岛', '晚来岛']) {
    const p = await player(name, all.length === 1)
    all.push(p)
    if (all.length === 1) await p.book('练习私藏', '不能进入新世界', false)
    await p.net()
  }
  const [a, b, c, d, e] = all
  if (process.env.SKY_WORLD_RTC === '1') {
    await pair(a, b)
    await a.click('net:peer:' + b.id)
    await a.click('jade:issue:' + b.id)
    await a.$('#jadeText').fill('练习岛私下的约定')
    await a.click('jade:send:' + b.id)
    await a.page.waitForFunction(() =>
      Object.values(JSON.parse(localStorage.getItem('skyorigin.home.pq1')).wallet ?? {}).some(
        (r) => r.chain.steps.at(-1).op === 'accept',
      ),
    )
    await a.close()
    await a.net()
    await a.click('net:peer:' + b.id)
    await a.click('net:disconnect:' + b.id)
    await b.action('net:peer:' + a.id).waitFor({ state: 'detached' })
  }
  const creds = []
  for (const p of [b, c, d, e]) {
    await p.click('net:members')
    await p.click('net:credential')
    const code = await p.code()
    creds.push(JSON.parse(code))
    await p.close()
    await desk(p)
    await a.click('net:members')
    await a.click('net:register')
    await a.$('#incoming').fill(code)
    await a.click('net:enroll')
  }
  await a.click('relay:home')
  await a.click('relay:add')
  await a.$('#relay-url').fill('wss://sample.invalid/relay')
  await a.$('#relay-id').fill(creds[0].key)
  await a.click('relay:addNode')
  await a.wait('relay:remove:' + creds[0].key)
  await a.close()
  await a.net()
  await stockShop(a)
  await a.close()
  await shift(a)
  await a.click('journal')
  await a.click('dock')
  await a.click('port:book')
  await a.click('port:card:' + creds[0].key)
  await a.click('port:favorite:' + creds[0].key)
  await a.click('port:write:' + creds[0].key)
  await a.$('#post-note').fill('留在练习岛的信')
  await a.click('port:send:' + creds[0].key)
  await a.close()
  await a.click('journal')
  await a.click('dock')
  await a.click('trade:home')
  await a.click('trade:new')
  await a.$('#buyer').selectOption(b.id)
  await a.click('trade:add')
  await a.close()
  const practice = await a.saved()
  assert.equal(practice.freight.lines.length, 1)
  await desk(a)
  await a.click('world:new')
  await a.click('world:create')
  const first = await ledger(a)
  assert.equal(JSON.parse(first).genesis.seals.length, 1)
  for (const p of [b, c, d]) {
    await importBook(p, first)
    await p.click('world:sign')
    await importBook(a, await ledger(p))
  }
  await a.wait('world:enter')
  await a.capture('genesis')
  assert.equal(await a.$('.berth.lit').count(), 3)
  const full = await ledger(a)
  for (const p of [b, c, d]) await importBook(p, full)
  assert.equal(await b.$('.berth.lit').count(), 0)
  await b.capture('berths')
  await a.click('world:invite:6')
  assert.equal(await a.$('#applicant').inputValue(), creds[3].key)
  await a.click('world:send:6')
  const invite = await ledger(a)
  await importBook(e, invite)
  assert.equal(await e.action('world:enter').count(), 0)
  await e.click('world:sign')
  const claim = await ledger(e)
  for (const p of [a, b, c]) {
    await importBook(p, claim)
    await p.click('world:sign')
  }
  await importBook(a, await ledger(b))
  assert.match(await a.text(), /已见证 2 \/ 3/)
  await importBook(e, await ledger(a))
  assert.equal(await e.action('world:enter').count(), 0)
  await importBook(a, await ledger(c))
  const granted = await ledger(a)
  assert.equal(JSON.parse(granted).log.length, 1)
  assert.equal(await a.$('.berth.lit').count(), 4)
  await importBook(e, granted)
  await importBook(e, granted)
  await e.wait('world:enter')
  await e.capture('admitted')
  console.log(
    'Five identities. Genesis, independent signatures, one claim, two votes waiting and quorum admission passed.',
  )
  const member = JSON.parse(granted).genesis
  await a.close()
  await a.click('journal')
  await a.click('dock')
  await a.click('port:book')
  await a.click('port:card:' + creds[1].key)
  await a.click('port:block:' + creds[1].key)
  await a.click('port:stop:' + creds[1].key)
  await a.wait('port:unblock:' + creds[1].key)
  await a.close()
  await desk(a)
  await a.click('world:choose:' + member.world)
  await change(a)
  assert.equal(await a.$('#name').textContent(), '栖云岛')
  await a.click('library')
  assert.doesNotMatch(await a.text(), /练习私藏/)
  await a.close()
  await a.net()
  await a.click('net:members')
  assert.equal(await a.action('net:register').count(), 0)
  assert.match(await a.text(), /已核对 4/)
  await a.click('net:chart')
  await change(e)
  await e.net()
  a.id = 'i-' + member.world + '-' + member.founders[0]
  e.id = 'i-' + member.world + '-' + creds[3].key
  const newHome = await a.page.evaluate(
    (id) => JSON.parse(localStorage.getItem('skyorigin.home.pq1.' + id)),
    a.id,
  )
  assert.equal(newHome.id, a.id)
  assert.equal(Object.keys(newHome.wallet ?? {}).length, 0)
  assert.equal(newHome.duty, undefined)
  assert.equal(newHome.stall, undefined)
  assert.equal(newHome.freight, undefined)
  await a.click('dock')
  assert.equal(await a.$('.moorings i').count(), 6)
  assert.equal(await a.$('.moorings i.busy').count(), 4)
  await a.click('port:mail')
  assert.equal(await a.$('[data-do^="port:letter:"]').count(), 0)
  await a.click('port:safety')
  assert.equal(await a.$('[data-do^="port:unblock:"]').count(), 0)
  await a.click('dock')
  await a.click('atlas:home')
  await a.click('atlas:layer:favorite')
  assert.equal(await a.$('.sky-pin').count(), 1)
  await a.click('dock')
  await a.click('net:chart')
  assert.equal(newHome.stock.bread, 3)
  await a.click('relay:home')
  await a.wait('relay:add')
  assert.equal(await a.action('relay:node:' + creds[0].key).count(), 0)
  await a.click('net:chart')
  assert.doesNotMatch(JSON.stringify(newHome), /练习岛私下的约定|练习私藏/)
  if (process.env.SKY_WORLD_RTC === '1') {
    await pair(a, e)
    await stockShop(a)
    await a.click('shop:issue')
    await a.click('shop:grant')
    await e.click('shop:home')
    await e.$('[data-do^="shop:ticket:"]').first().waitFor()
    console.log('Attested world WebRTC handshake accepted the invited fifth player.')
  }
  await a.close()
  await shift(a)
  const invited = await a.page.evaluate(
    (id) => JSON.parse(localStorage.getItem('skyorigin.home.pq1.' + id)),
    a.id,
  )
  assert.equal(invited.duty.seq, 1)
  assert.notEqual(invited.duty.head, practice.duty.head)
  if (process.env.SKY_WORLD_RTC === '1') {
    assert.notEqual(invited.stall.license.baker, practice.stall.license.baker)
    assert.equal(invited.stall.license.worldId, member.world)
  }
  await desk(a)
  await change(a, false)
  assert.equal(await a.$('#name').textContent(), '开山岛')
  assert.deepEqual((await a.saved()).duty, practice.duty)
  assert.deepEqual((await a.saved()).stall, practice.stall)
  assert.deepEqual((await a.saved()).freight, practice.freight)
  await a.click('journal')
  await a.click('dock')
  await a.click('port:safety')
  await a.wait('port:unblock:' + creds[1].key)
  await a.click('dock')
  await a.click('port:mail')
  await a.$('[data-do^="port:letter:"]').click()
  assert.match(await a.text(), /留在练习岛的信/)
  await a.close()
  await a.click('journal')
  await a.click('dock')
  await a.click('atlas:home')
  await a.click('atlas:layer:favorite')
  assert.equal(await a.$('.sky-pin').count(), 2)
  await a.close()
  console.log(
    'Map stars, mail outbox, public-key blocks and shipping lines remain scoped to one world. Four of six invitation berths occupied.',
  )
  await a.net()
  await a.click('relay:home')
  await a.wait('relay:node:' + creds[0].key)
  await a.close()
  if (process.env.SKY_WORLD_RTC === '1')
    assert.match(JSON.stringify((await a.saved()).wallet), /练习岛私下的约定/)
  await a.click('library')
  assert.match(await a.text(), /练习私藏/)
  console.log(
    'World isolation verified for private shelves, personal wallet, workers, stall signatures, shift ledger and relay favorites.',
  )
} catch (error) {
  for (const p of all) {
    const snippet = await p.text().catch(() => '')
    console.error(snippet.replace(/[A-Za-z0-9_-]{20,}/g, '…').slice(0, 130))
  }
  throw error
} finally {
  await finish()
}
