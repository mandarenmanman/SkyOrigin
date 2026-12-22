import assert from 'node:assert/strict'

// Use the same counters and game echo as a player. Check that each displayed
// value belongs to a new exchange even if consecutive values are identical.
export async function report(p) {
  const uri = await p.locator('#diagnostics').getAttribute('href')
  return JSON.parse(decodeURIComponent(uri.split(',')[1]))
}
export async function sampleEcho(p, count, secure = true) {
  const rtt = []
  const btn = p.locator('[data-do="net:measure"]:visible').last()
  if (secure)
    await p
      .getByText(/后量子混合加密 · 双签名已核验/)
      .first()
      .waitFor()
  let prior = (await report(p)).direct[0]
  assert.equal(prior.stage, 'connected')
  for (let i = 0; i < count; i++) {
    if (i) await p.waitForTimeout(275)
    await btn.evaluate((el) => el.click())
    const result = await p.waitForFunction(
      ({ sent, received }) => {
        // History includes the previous connection's last RTT. Only the
        // newest connected attempt can prove that a fresh echo arrived.
        const attempt = [...document.querySelectorAll('.pane article')].find((row) =>
          row.querySelector('b')?.textContent?.includes('已互认'),
        )
        const m = attempt?.innerText.match(/消息往返 · (\d+) ms/)
        const href = document.querySelector('#diagnostics')?.getAttribute('href')
        if (!m || !href) return false
        const current = JSON.parse(decodeURIComponent(href.split(',')[1])).direct[0]
        return current.sent > sent && current.received > received && { current, ms: Number(m[1]) }
      },
      { sent: prior.sent, received: prior.received },
      { timeout: 12000 },
    )
    const { current, ms } = await result.jsonValue()
    await result.dispose()
    assert.equal(current.stage, 'connected')
    assert.ok(ms >= 1)
    rtt.push(ms)
    prior = current
  }
  return rtt
}
export const quantile = (x, p) => x.slice().sort((a, b) => a - b)[Math.ceil(p * x.length) - 1]
