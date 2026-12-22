import { player, pair, finish } from './peers.mjs'
import assert from 'node:assert/strict'
const actors = []
const till = (p, party, op, n) =>
  p.page.waitForFunction(
    ([party, op, n]) => {
      const s = JSON.parse(localStorage.getItem('skyorigin.home.pq1'))
      const store = party === 'shop' ? s.stall?.orders : s.stamps
      return (
        Object.values(store ?? {}).filter((r) => (r.entry ?? r).chain.steps.at(-1).op === op).length === n
      )
    },
    [party, op, n],
  )
async function key(p) {
  await p.click('net:members')
  const k = await p.$('.fingerprint').innerText()
  await p.click('net:chart')
  return k
}
async function step(p, id, op, extra) {
  await p.click('shop:form:' + id + ':' + op)
  if (op === 'pass') await p.$('#shop-client').selectOption(extra)
  if (op === 'dispute') await p.$('#shop-detail').fill(extra)
  await p.click('shop:confirm:' + id + ':' + op)
}
const button = (p, prefix) => p.$('[data-do^="' + prefix + '"]:visible').last()
async function select(p, n) {
  await button(p, 'shop:pick:').click()
  assert.equal(await p.$('input[name="collect"]').count(), n)
  await p.click('shop:check')
  await p.$('.error').waitFor()
  for (const box of await p.$('input[name="collect"]').all()) await box.check()
  await p.click('shop:check')
  await p.page.getByText('共 ' + n + ' 张 · ' + n * 10 + ' 个面包', { exact: true }).waitFor()
  await p.capture('basket-' + n)
  const ui = await button(p, 'shop:collect:').getAttribute('data-do')
  await p.click(ui)
  return ui.split(':')[2].split(',')[0]
}
try {
  const host = await player('桂花岛')
  const wood = await player('木匠岛', true)
  const boat = await player('船夫岛', true)
  actors.push(host, wood, boat)
  // A test-only initial endowment. The separate eight-seal story simulates production/meals.
  await host.page.evaluate(() => {
    const key = 'skyorigin.home.pq1'
    const s = JSON.parse(localStorage.getItem(key))
    s.stock.bread = 120
    localStorage.setItem(key, JSON.stringify(s))
  })
  await host.page.reload()
  await host.settle()
  await Promise.all(actors.map((p) => p.net()))
  const [, worker, ship] = await Promise.all(actors.map((p) => key(p)))
  await pair(host, wood)
  await pair(host, boat)
  await pair(wood, boat)
  await host.click('shop:home')
  await host.click('shop:about')
  await host.click('shop:create')
  await host.$('#store-count').fill('120')
  await host.click('shop:deposit')
  await host.page.getByText(/架上有 120 个/).waitFor()
  await host.$('#store-keep').fill('20')
  await host.click('shop:keep')
  await host.page.getByText(/居民留粮 20/).waitFor()
  await host.click('shop:home')
  await host.click('shop:open')
  await host.click('shop:issue')
  await host.$('#shop-client').selectOption(worker)
  await host.$('#shop-quantity').fill('8')
  await host.$('#shop-amount').fill('13')
  await host.click('shop:grant')
  await host.$('.error').waitFor()
  assert.deepEqual((await host.saved()).stall.orders, {})
  await host.$('#shop-amount').fill('10')
  await host.click('shop:grant')
  await host.page.getByText(/共预留 80 个面包/).waitFor()
  assert.deepEqual((await host.saved()).stall.orders, {})
  await button(host, 'shop:issueMany:').click()
  await till(host, 'shop', 'accept', 8)
  const ids = Object.keys((await host.saved()).stall.orders)
  await host.click('shop:home')
  await host.click('shop:leave')
  await host.click('shop:watch')
  await host.wait('shop:back')
  await wood.click('shop:home')
  await boat.click('shop:home')
  for (const [i, id] of ids.slice(3).entries()) {
    await wood.click('shop:ticket:' + id)
    await step(wood, id, 'pass', ship)
    await boat.click('shop:ticket:' + id)
    await step(boat, id, 'accept')
    await till(wood, 'bag', 'accept', 8)
    await till(boat, 'bag', 'accept', i + 1)
    await wood.click('shop:home')
    await boat.click('shop:home')
  }
  const first = await select(wood, 3)
  await till(wood, 'bag', 'deliver', 3)
  assert.equal((await wood.saved()).stock.bread, 33)
  assert.equal((await host.saved()).stall.stock, 90)
  await step(wood, first, 'receipt')
  await till(wood, 'bag', 'done', 3)
  await host.page.getByText(/已核销 30/).waitFor()
  await wood.page.close()
  // Keep the second response's final fragment in memory to observe the exact boundary.
  await host.page.evaluate(() => {
    let seq = 0
    const send = RTCDataChannel.prototype.send
    RTCDataChannel.prototype.send = function (text) {
      const m = window.lastAppPacket
      if (m.type === 'shop/1' && m.op === 'basket') {
        if (m.offset === 0) seq++
        if (seq === 2) {
          window.heldParts = (window.heldParts ?? 0) + 1
          if (m.offset + 12288 >= m.size) {
            window.releaseLast = () => send.call(this, text)
            return
          }
        }
      }
      return send.call(this, text)
    }
  })
  await select(boat, 5)
  await host.page.waitForFunction(() => window.releaseLast != null)
  assert.ok(await host.page.evaluate(() => window.heldParts > 1))
  assert.equal((await host.saved()).stall.stock, 40)
  assert.equal((await boat.saved()).stock.bread, 3)
  await host.page.evaluate(() => window.releaseLast())
  await till(boat, 'bag', 'deliver', 5)
  assert.equal((await boat.saved()).stock.bread, 53)
  // A transport record is single-use. A new authenticated connection
  // resends the saved delivery using fresh keys and fresh sequence numbers.
  await host.click('shop:back')
  await host.close()
  await host.net()
  const count = await host.page.evaluate(() => window.transcript.filter((m) => m.op === 'basket').length)
  await boat.page.reload()
  await boat.settle()
  await boat.net()
  await host.page.getByText(/0 座直连/).waitFor()
  await pair(host, boat)
  await host.page.waitForFunction((n) => window.transcript.filter((m) => m.op === 'basket').length > n, count)
  await host.click('shop:home')
  await host.click('shop:leave')
  await host.click('shop:watch')
  await boat.click('shop:home')
  // The batch is indexed by its first canonical ticket on reload. The UI
  // selection order before signing can differ from this canonical order.
  const batch = boat.$('[data-do^="shop:ticket:"]:visible').filter({ hasText: '5 张合领' })
  await batch.waitFor()
  assert.equal(await batch.count(), 1)
  const second = (await batch.getAttribute('data-do')).slice('shop:ticket:'.length)
  const listed = Object.keys((await boat.saved()).stamps)
  assert.equal(listed.length, 5)
  assert.ok(listed.includes(second))
  await batch.click()
  assert.equal((await boat.saved()).stock.bread, 53)
  await host.page.getByText(/待签收 50/).waitFor()
  await host.page.getByText(/待签收 5 张 · 已核销 3 张/).waitFor()
  await host.capture('basket-watch')
  await step(boat, second, 'dispute', '请核实 <五篮> 的装货清单。')
  await till(host, 'shop', 'dispute', 5)
  await host.click('shop:back')
  await host.click('shop:book')
  await host.$('[data-do^="shop:record:"]').filter({ hasText: '有争议' }).click()
  await host.page.getByText(/请核实 <五篮>/).waitFor()
  await host.$('#shop-detail').fill('每篮 10 个，共 50 个。已按清单装货。')
  await button(host, 'shop:explain:').click()
  await till(boat, 'bag', 'correct', 5)
  await boat.page.getByText(/每篮 10 个/).waitFor()
  await boat.capture('basket-correct')
  assert.equal((await host.saved()).stall.stock, 40)
  assert.equal((await boat.saved()).stock.bread, 53)
  // Lose the signed receipt on the wire. Only the saved original may be replayed.
  await boat.page.evaluate(() => {
    const send = RTCDataChannel.prototype.send
    RTCDataChannel.prototype.send = function (text) {
      if (window.lastAppPacket?.op === 'basket') return
      return send.call(this, text)
    }
  })
  await step(boat, second, 'receipt')
  await till(boat, 'bag', 'receipt', 5)
  await till(host, 'shop', 'correct', 5)
  await boat.page.reload()
  await boat.settle()
  await boat.net()
  await host.close()
  await host.net()
  await host.page.getByText(/0 座直连/).waitFor()
  await pair(host, boat)
  await till(host, 'shop', 'done', 8)
  await till(boat, 'bag', 'done', 5)
  const result = (await host.saved()).stall
  assert.equal(result.stock, 40)
  const buyer = await boat.saved()
  assert.equal(buyer.stock.bread, 53)
  for (const id of ids.slice(3)) assert.deepEqual(buyer.stamps[id].entry, result.orders[id])
  await host.page.reload()
  await host.settle()
  await host.net()
  await host.click('shop:home')
  await host.page.getByText(/履约预留 0 · 待签收 0 · 已核销 80/).waitFor()
  await host.page.getByText(/待签收 0 张 · 已核销 8 张/).waitFor()
  await host.click('shop:book')
  await host.capture('basket-done')
  assert.equal((await host.saved()).stall.stock, 40)
  console.log(
    '三端八印 · 3 张和 5 张合领，末块延迟、重复交付、差异复核、回执丢失后重连，余 40 个，核销 8 张，库存守恒。',
  )
} catch (e) {
  for (const p of actors)
    if (!p.page.isClosed()) console.error((await p.text().catch(() => '')).slice(0, 530))
  throw e
} finally {
  await finish()
}
