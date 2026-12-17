import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { compareReports } from '../scripts/check-route.mjs'
import { player, pair, finish } from './peers.mjs'
import { credentials, enroll } from './relay-actions.mjs'

const players = []
const report = async (p) => {
  await p.click('net:metrics')
  const url = await p.$('#diagnostics').getAttribute('href')
  const raw = decodeURIComponent(url.split(',')[1])
  assert.doesNotMatch(raw, /云岫|甲岸|乙岸|远岛|v=0|candidate|\d+\.\d+\.\d+\.\d+|signature|[\w-]{40,}/)
  const data = JSON.parse(raw)
  assert.equal(data.mode, 'strict')
  assert.ok(Object.values(data.signal).every((n) => n === 0))
  return data
}
const digest = async (p) => {
  const lines = await p.lines()
  assert.ok(lines.every((m) => ['hello', 'proof', 'card'].includes(m.type)))
  return lines.filter((m) => m.type === 'card').map((m) => m.card)
}
try {
  for (const name of ['云岫', '甲岸', '乙岸', '远岛']) players.push(await player(name, name === '远岛'))
  const [a, b, c, d] = players
  const [original, second] = await Promise.all(players.map(credentials))
  await Promise.all([enroll(a, second), enroll(b, original), enroll(c, original), d.click('net:chart')])
  await a.publish()
  for (const p of players) assert.deepEqual(await p.lines(), [])
  await pair(a, b)
  await b.page.getByText('云岫', { exact: true }).waitFor()
  const [seal] = await digest(a)
  assert.ok(seal)
  const aStats = await report(a)
  await a.page.close()
  await b.page.getByText(/0 座直连/).waitFor()
  await pair(b, c)
  await c.page.getByText('云岫', { exact: true }).waitFor()
  assert.deepEqual(await digest(b), [seal])
  await b.click('net:peer:' + c.id)
  await b.click('net:disconnect:' + c.id)
  await c.page.getByText(/0 座直连/).waitFor()
  const bStats = await report(b)
  assert.equal(bStats.cards.accepted, 1)
  assert.equal(bStats.direct.filter((l) => l.cardsIn === 1).length, 1)
  assert.equal(bStats.direct.filter((l) => l.cardsOut === 1).length, 1)
  await b.capture('route-metrics')
  await b.page.close()
  await pair(c, d)
  await d.page.getByText(/等待补证/).waitFor()
  assert.equal(await d.action('net:peer:' + a.id).count(), 0)
  assert.deepEqual(await digest(c), [seal])
  assert.deepEqual(await digest(d), [])
  const cStats = await report(c)
  const stats = await report(d)
  assert.equal(stats.cards.missing, 1)
  assert.equal(stats.direct[0].cardsIn, 1)
  assert.equal(stats.direct[0].stage, 'connected')
  assert.ok(stats.direct[0].receivedBytes > 0 && stats.direct[0].sentBytes > 0)
  const reports = [aStats, bStats, cStats, stats]
  assert.deepEqual(compareReports(reports), [])
  await mkdir('.cache/route-check', { recursive: true })
  for (const [i, report] of reports.entries())
    await writeFile('.cache/route-check/' + 'ABCD'[i] + '.json', JSON.stringify(report, null, 2))
  await d.click('net:chart')
  await d.click('net:members')
  await enroll(d, original)
  await d.wait('net:peer:' + a.id)
  assert.equal(await d.action('net:peer:' + a.id).count(), 1)
  await d.click('net:peer:' + a.id)
  assert.match(await d.text(), /已发现/)
  assert.equal(await d.action('net:request:' + a.id).count(), 0)
  await d.click('net:chart')
  await d.click('net:metrics')
  await d.click('net:resetMetrics')
  const reset = JSON.parse(decodeURIComponent((await d.$('#diagnostics').getAttribute('href')).split(',')[1]))
  assert.equal(reset.direct[0].receivedBytes, 0)
  assert.equal(reset.cards.missing, 0)
  assert.deepEqual(await digest(d), [])
  console.log(
    '四个隔离浏览器 A→B→C→D，离线后同一名片逐站保真，未补证不展示，补证后单一标记，无访问权，零信令。诊断导出与清空通过。',
  )
} catch (e) {
  for (const p of players)
    if (!p.page.isClosed())
      console.error(
        (
          await p
            .$('.pane')
            .textContent({ timeout: 1000 })
            .catch(() => '')
        ).slice(0, 220),
      )
  throw e
} finally {
  await finish()
}
