import { sampleEcho } from './latency.mjs'
import assert from 'node:assert/strict'

// Only called by the temporary, unrouted Linux lab. Exercise the same buttons as a player.
export async function isolatedHarbor(p, op, target) {
  const button = (id) => p.locator('[data-do=' + JSON.stringify(id) + ']:visible').last()
  const click = (id) => button(id).click()
  const first = (prefix) => p.locator('#dialog [data-do^="' + prefix + '"]:visible').first()
  const dock = async () => {
    if (await p.locator('#dialog[open]').count()) await click('close')
    await click('journal')
    await click('dock')
  }
  const stock = () =>
    p.evaluate(() => {
      const { wood, wheat } = JSON.parse(localStorage.getItem('skyorigin.home.pq1')).stock
      return [wood, wheat]
    })
  switch (op) {
    case 'harbor-latency':
      await dock()
      await click('net:chart')
      await click('net:metrics')
      return sampleEcho(p, 12)
    case 'harbor-chart':
      if (await p.locator('#dialog[open]').count()) await click('close')
      await click('pause')
      await dock()
      await click('atlas:home')
      await p.locator('[data-marker="1"]').click()
      await first('port:card:').click()
      assert.equal(await first('port:yes:').count(), 1)
      return stock()
    case 'harbor-ask':
      await first('port:yes:').click()
      return true
    case 'harbor-friend':
      await first('port:yes:').filter({ hasText: '同意友书' }).click()
      await p.getByText('解除好友关系', { exact: true }).waitFor()
      return true
    case 'harbor-load':
      await p.getByText('解除好友关系', { exact: true }).waitFor()
      await click('trade:new:' + target)
      assert.equal(await p.locator('#buyer').inputValue(), target)
      await click('trade:add')
      await first('trade:send:').click()
      return true
    case 'harbor-take':
      await p.waitForFunction(
        () => !!JSON.parse(localStorage.getItem('skyorigin.home.pq1')).freight?.orders?.length,
      )
      await dock()
      await click('trade:ledger')
      await first('trade:order:').click()
      await first('trade:take:').click()
      await first('trade:buy:').click()
      return true
    case 'harbor-paid':
      await p.waitForFunction(
        () => !!JSON.parse(localStorage.getItem('skyorigin.home.pq1')).freight?.orders?.[0]?.deal.receipt,
      )
      await dock()
      await click('atlas:home')
      await click('atlas:layer:trade')
      await p.locator('[data-marker="1"]').waitFor()
      const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('skyorigin.home.pq1')).freight)
      assert.equal(saved.orders.length, 1)
      assert.equal(saved.orders[0].deal.taken, 1)
      return { stock: await stock(), receipt: saved.orders[0].deal.receipt }
    default:
      throw Error('Unsupported isolated harbor check')
  }
}
