import assert from 'node:assert/strict'
import { player, finish } from './peers.mjs'
import { projectShift } from '../src/duty/shift.ts'
const storageKey = 'skyorigin.home.pq1'
let actor
const start = async (p, minutes = 420) => {
  await p.click('journal')
  await p.click('duty:home')
  await p.$('#duty-duration').selectOption(String(minutes))
  await p.$('#duty-serve').check()
  await p.capture('duty-team')
  await p.click('duty:preview')
  await p.wait('duty:leave')
  await p.capture('duty-preview')
  const base = await p.saved()
  await p.click('duty:leave')
  await p.wait('duty:return')
  const scheduled = await p.saved()
  assert.equal(scheduled.duty.pending.plan.minutes, minutes)
  assert.equal(scheduled.seconds, base.seconds)
  assert.deepEqual(scheduled.stock, base.stock)
  return scheduled
}
try {
  for (const mobile of [false, true]) {
    const p = (actor = await player('泊云岛', mobile))
    await p.click('field')
    await p.click('job:field')
    for (const job of ['repair', 'mill', 'oven']) {
      await p.click('goal')
      await p.click('job:' + job)
    }
    const order = await start(p)
    const { plan, owner } = order.duty.pending
    const { next } = projectShift(order, plan, owner)
    await p.page.addInitScript(() => {
      Date.now = () => 8000000000000000
    })
    await p.page.reload()
    await p.settle()
    await p.wait('duty:settle')
    await p.capture('duty-review-' + (mobile ? 'portrait' : 'desktop'))
    assert.deepEqual((await p.saved()).stock, order.stock)
    await p.page.keyboard.press('Escape')
    await p.wait('duty:settle')
    if (mobile) {
      // Test the exact interruption between the durable receipt and the local island write.
      await p.page.evaluate(() => {
        const write = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
          if (key === 'skyorigin.home.pq1' && JSON.parse(value).duty?.seq === 1)
            throw new DOMException('test', 'QuotaExceededError')
          return write.call(this, key, value)
        }
      })
      await p.click('duty:settle')
      await p.$('.error').waitFor()
      assert.equal((await p.saved()).duty.seq, 0)
      await p.page.reload()
      await p.settle()
    } else {
      const twin = await p.page.context().newPage()
      await twin.goto(p.page.url())
      await twin.locator('[data-do="duty:settle"]').waitFor()
      await Promise.all([
        p.click('duty:settle'),
        twin
          .locator('[data-do="duty:settle"]')
          .click({ timeout: 3500 })
          .catch(() => {}),
      ])
      await p.page.waitForFunction(
        () => JSON.parse(localStorage.getItem('skyorigin.home.pq1')).duty.seq === 1,
      )
      await p.page.reload()
      await p.settle()
      await twin.close()
      await p.click('journal')
      await p.click('duty:home')
      await p.click('duty:history')
      await p.click('duty:read:1')
    }
    await p.page.getByText('值守已入账', { exact: true }).waitFor()
    await p.capture('duty-settled-' + (mobile ? 'portrait' : 'desktop'))
    const saved = await p.saved()
    assert.deepEqual(saved.stock, next.stock)
    assert.ok(saved.seconds >= next.seconds && saved.seconds < next.seconds + 10)
    assert.equal(saved.duty.seq, 1)
    assert.equal(saved.duty.pending, undefined)
    await p.click('duty:history')
    await p.wait('duty:read:1')
    assert.equal(await p.$('[data-do^="duty:read:"]').count(), 1)
    await p.click('duty:read:1')
    await p.wait('duty:history')
    await p.click('close')
    const cancellation = await start(p, 60)
    await p.click('duty:return')
    await p.click('duty:cancel')
    await p.page.getByText('已原样回岛', { exact: true }).waitFor()
    assert.equal((await p.saved()).seconds, cancellation.seconds)
    assert.deepEqual((await p.saved()).stock, cancellation.stock)
    assert.equal((await p.saved()).duty.seq, 2)
    await p.click('close')
    const old = await start(p, 180)
    await p.page.evaluate((key) => {
      const s = JSON.parse(localStorage.getItem(key))
      s.stock.bread += 10
      localStorage.setItem(key, JSON.stringify(s))
    }, storageKey)
    await p.page.reload()
    await p.settle()
    await p.page.getByText('值守记录待核对', { exact: true }).waitFor()
    assert.equal(await p.action('duty:settle').count(), 0)
    assert.equal((await p.saved()).duty.pending.signature, old.duty.pending.signature)
    const stale = await p.page.evaluate((key) => {
      const s = JSON.parse(localStorage.getItem(key))
      delete s.duty
      const raw = JSON.stringify(s)
      localStorage.setItem(key, raw)
      return raw
    }, storageKey)
    await p.page.reload()
    await p.settle()
    await p.page.getByText('值守记录待核对', { exact: true }).waitFor()
    assert.equal(await p.action('duty:settle').count(), 0)
    assert.equal(await p.page.evaluate((key) => localStorage.getItem(key), storageKey), stale)
    assert.equal(await p.page.evaluate(() => window.rtc.length), 0)
  }
  console.log(
    '离岛值守 · 电脑和手机竖屏通过，日期跳变、重开、双窗口、回执断点恢复、取消、拒绝异常库存和缺少进度的旧档均符合预期。',
  )
} catch (e) {
  console.error(await actor?.text().catch(() => ''))
  throw e
} finally {
  await finish()
}
