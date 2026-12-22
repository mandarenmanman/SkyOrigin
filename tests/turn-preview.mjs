import assert from 'node:assert/strict'
import { launchPreview } from '../scripts/turn-preview.mjs'
import { player, finish } from './peers.mjs'
import { reviewImage } from './peers.mjs'

const live = process.env.SKY_TURN_PREVIEW
if (live) assert.match(live, /^http:\/\/127\.0\.0\.1:\d+\/\?turn=1$/)
const app = live ? { url: live, close: async () => {} } : await launchPreview(0)
async function path(player) {
  const summary = await player.page.evaluate(async () => {
    const pc = window.rtc[0],
      stats = await pc.getStats()
    const pair = stats.get([...stats.values()].find((v) => v.type === 'transport').selectedCandidatePairId)
    const local = stats.get(pair.localCandidateId),
      remote = stats.get(pair.remoteCandidateId)
    return {
      types: [local.candidateType, remote.candidateType],
      protocol: local.relayProtocol,
      sent: pair.bytesSent,
      received: pair.bytesReceived,
    }
  })
  assert.deepEqual(summary.types, ['relay', 'relay'])
  assert.equal(summary.protocol, 'udp')
  assert.ok(summary.sent > 0 && summary.received > 0)
  return summary
}
try {
  const url = app.url,
    root = new URL(url).origin
  const credentials = root + '/__skyorigin/turn'
  const foreign = await fetch(credentials, {
    method: 'POST',
    headers: { Origin: 'https://unrelated.invalid', 'X-SkyOrigin': 'local-turn' },
  })
  assert.equal(foreign.status, 403)
  assert.equal((await fetch(credentials)).status, 403)
  assert.equal((await fetch(credentials, { method: 'POST', headers: { Origin: root } })).status, 403)
  assert.equal(await app.stats?.(), undefined)
  const allowed = { urls: [url, credentials, root.replace('http:', 'ws:') + '/__skyorigin/nearby'] }
  const a = await player('归帆', false, url, allowed),
    b = await player('春芽', true, url, allowed)
  // The isolated run also exercises a real image in multiple data-channel chunks.
  if (!live) {
    for (const title of ['寄给朋友', '只留本机']) {
      await a.click('camera')
      await a.click('shoot')
      await a.$('#title').fill(title)
      if (title === '寄给朋友') await a.$('#cover').check()
      await a.$('[data-do^="savePhoto:"]').click()
      await a.wait('gallery')
      await a.close()
      await a.click('plus')
    }
  }
  for (const p of [a, b]) {
    if (!live && p === a) {
      await p.net()
      await p.click('net:settings')
      await p.click('net:photos')
      await p.close()
    }
    await p.click('journal')
    await p.click('dock')
    await p.click('find:home')
    await p.wait('find:demo')
  }
  await b.capture('turn-demo')
  await a.click('find:demo')
  await a.page.getByText('也点「本机 TURN 联测」', { exact: false }).first().waitFor()
  await b.click('find:demo')
  const button = (p, id) => p.$('[data-do^="find:' + id + ':"]:visible')
  await Promise.all([button(a, 'ask').waitFor(), button(b, 'ask').waitFor()])
  await button(a, 'ask').click()
  await button(b, 'yes').waitFor()
  if (!live) assert.equal((await app.stats()).created, 0)
  for (const p of [a, b]) assert.equal(await p.page.evaluate(() => window.rtc.length), 0)
  await button(b, 'yes').click()
  await Promise.all([a.wait('net:peer:' + b.id), b.wait('net:peer:' + a.id)])
  const paired = await app.stats?.()
  if (!live) assert.equal(paired.active, 2)
  const before = await Promise.all([path(a), path(b)])
  for (const p of [a, b]) {
    await p.page.getByText('已连接 · TURN 中转', { exact: false }).first().waitFor()
    assert.equal(await p.page.evaluate(() => window.rtc[0].getConfiguration().iceTransportPolicy), 'relay')
    await p.click('find:stop')
  }
  await a.click('net:peer:' + b.id)
  await a.click('net:request:' + b.id)
  await b.page.getByText('有人申请登岛', { exact: false }).first().waitFor()
  await b.click('net:peer:' + a.id)
  await b.click('net:deny:' + a.id)
  await a.wait('net:request:' + b.id)
  assert.equal(await a.action('net:enter:' + b.id).count(), 0)
  assert.ok(!(await b.lines()).some((m) => m.op === 'part'))
  await a.click('net:request:' + b.id)
  await b.click('net:allow:' + a.id)
  await a.click('net:enter:' + b.id)
  await a.wait('net:back')
  await a.click('net:back')
  const visited = await app.stats?.()
  if (!live) assert.ok(visited.bytes > paired.bytes)
  const after = await Promise.all([path(a), path(b)])
  assert.ok(after.every((s, i) => s.sent > before[i].sent && s.received > before[i].received))
  assert.ok((await a.lines()).some((m) => m.op === 'leave') && (await b.lines()).some((m) => m.op === 'part'))
  if (!live) {
    await b.click('net:peer:' + a.id)
    await b.click('net:list:' + a.id)
    await reviewImage(b)
    await b.$('.fullphoto').waitFor()
    await b.$('.fullphoto').evaluate((el) => el.decode())
    assert.match(await b.text(), /寄给朋友/)
    assert.doesNotMatch(await b.text(), /只留本机/)
    const photos = (await a.lines()).filter((m) => m.type === 'postcard/1')
    assert.deepEqual(photos.find((m) => m.op === 'index').titles, ['寄给朋友'])
    const chunks = photos.filter((m) => m.op === 'chunk').length
    const bytes = (await app.stats()).bytes - visited.bytes
    assert.ok(chunks > 1 && bytes > 16000)
    console.log('Public image decoded after relaying, private image excluded.', { chunks, bytes })
    await b.close()
    await b.net()
  }
  await b.click('net:metrics')
  await b.page.getByText('中转地址 → 中转地址', { exact: false }).first().waitFor()
  await b.capture('turn-demo-report')
  console.log(
    'Local TURN preview: same-origin POST, no allocation before approval, relay-only visit and return.',
    visited ?? after,
  )
} finally {
  try {
    await finish()
  } finally {
    await app.close()
  }
}
