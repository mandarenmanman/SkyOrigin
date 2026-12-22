import assert from 'node:assert/strict'
import { player, pair, finish, reviewImage } from './peers.mjs'

// Compare the painted roof and lantern in the actual canvas at one common
// viewport. Keep the island in local coordinates when the mobile view resizes.
const painted = async (p) =>
  p.page.evaluate(async () => {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const canvas = document.querySelector('#world')
    const ctx = canvas.getContext('2d')
    const [home, loft] = document.querySelectorAll('#pins button')
    const scale =
      (parseFloat(loft.style.top) - parseFloat(home.style.top)) / (+loft.dataset.y - +home.dataset.y)
    const px = (x, y, w, h) =>
      Array.from(
        ctx.getImageData(
          Math.round(parseFloat(home.style.left) + (x - home.dataset.x) * scale - w / 2),
          Math.round(parseFloat(home.style.top) + (y - home.dataset.y) * scale - h / 2),
          w,
          h,
        ).data,
      )
    const reds = (data) =>
      data.filter((r, i) => i % 4 === 0 && r >= 175 && r - data[i + 1] > 75 && r - data[i + 2] > 70).length
    return {
      roof: px(838, 510, 34, 18),
      bridge: reds(px(1153, 460, 15, 15)),
      previous: reds(px(1030, 341, 15, 15)),
    }
  })

let a, b
try {
  a = await player('云岫岛')
  b = await player('汀兰岛', true)
  await a.book('茶香饭', '山泉煮茶，取茶汤焖饭。', true)
  await a.book('私人日记', '不外传的秘方', false)
  await a.click('speed')
  await a.click('speed')
  await a.click('journal')
  await a.click('tree')
  await a.click('expand:lake')
  await a.close()
  await a.click('build')
  await a.click('place:red')
  await a.click('at:2')
  await a.click('build')
  await a.click('decor:2')
  await a.click('move:2')
  await a.click('at:7')
  await a.click('build')
  await a.click('place:loft')
  await a.click('at:1')
  // Wait for a real shipment of timber. This is the normal production clock.
  await a.page.waitForFunction(() => Number(document.querySelector('#n-wood').textContent) >= 3, null, {
    timeout: 45000,
  })
  await a.click('pause')
  await a.click('build')
  await a.click('place:gallery')
  await a.click('at:4')
  const publicId = (await a.saved()).notes.find((n) => n.published).id
  const layout = (p) =>
    p.page
      .locator('#pins button')
      .evaluateAll((rows) => rows.map((b) => [b.textContent, b.dataset.x, b.dataset.y]))
  await a.click('profile')
  await a.click('preview:tour')
  const expected = await layout(a)
  assert.equal(expected.length, 2)
  await a.capture('preview')
  const local = await painted(a)
  await a.click('preview:books:' + a.id)
  assert.doesNotMatch(await a.text(), /私人日记|秘方/)
  await a.click('preview:article:' + a.id + ':' + publicId)
  assert.match(await a.text(), /山泉煮茶/)
  assert.equal(await a.$('#collection').count(), 0)
  await a.close()
  await a.click('net:back')
  assert.deepEqual(await a.lines(), [])
  const photo = async (title, pub, cover) => {
    await a.click('camera')
    await a.click('shoot')
    await a.$('#title').fill(title)
    if (pub) await a.$(cover ? '#cover' : '#public').check()
    await a.$('[data-do^="savePhoto:"]').click()
    await a.wait('gallery')
    await a.close()
    await a.click('plus')
  }
  await photo('第一张封面', true, true)
  await photo('私人照片', false, false)
  await photo('桥上风景', true, false)
  await a.net()
  await b.net()
  await a.publish()
  await b.publish()
  await a.click('net:settings')
  await a.click('net:photos')
  await a.click('net:chart')
  await pair(a, b)
  await a.page.getByText('汀兰岛', { exact: true }).waitFor()
  await b.page.getByText('云岫岛', { exact: true }).waitFor()
  await a.capture('friends')
  assert.deepEqual(
    (await a.lines()).map((l) => l.type),
    ['hello', 'proof', 'card'],
  )
  assert.deepEqual((await a.lines())[2].fields, [
    'islandId',
    'name',
    'owner',
    'protocol',
    'rev',
    'services',
    'signature',
    'type',
    'worldId',
  ])
  console.log('Authenticated in two independent browser processes. Discovery sent only hello/proof/card.')
  await b.click('net:peer:' + a.id)
  await b.click('net:list:' + a.id)
  await b.$('.guard-photo').waitFor()
  assert.equal((await a.lines()).filter((m) => m.type === 'postcard/1' && m.op === 'chunk').length, 0)
  await b.capture('image-review')
  await reviewImage(b, true)
  await b.$('.fullphoto').waitFor()
  await b.capture('postcard')
  const first = (await a.lines()).filter((l) => l.type === 'postcard/1')
  assert.deepEqual(first[0].titles.sort(), ['桥上风景', '第一张封面'].sort())
  assert.equal(first.filter((l) => l.op === 'chunk' && l.offset === 0).length, 1)
  assert.match(await b.text(), /第一张封面/)
  await b.page.getByText('第 1 张', { exact: true }).click()
  await reviewImage(b, true)
  await b.$('.fullphoto').waitFor()
  assert.match(await b.text(), /桥上风景/)
  const settings = async (level) => {
    await b.close()
    await b.click('journal')
    await b.click('dock')
    await b.click('port:safety')
    await b.$('#guard').selectOption(level)
    await b.click('port:policy')
    await b.click('net:chart')
    await b.click('net:peer:' + a.id)
    await b.click('net:list:' + a.id)
    await b.page.waitForFunction(
      () =>
        !document.querySelector('.pane').innerText.includes('正在取图') &&
        document.querySelector('.page-title')?.innerText.includes('第一张封面'),
    )
  }
  await settings('strict')
  await reviewImage(b)
  assert.equal(await b.$('[data-do$=":keep"]').count(), 0)
  await b.page.getByText('第 1 张', { exact: true }).click()
  await b.$('.guard-photo').waitFor()
  await b.page.getByText('第 2 张', { exact: true }).click()
  await b.$('.guard-photo').waitFor()
  assert.match(await b.text(), /第一张封面/)
  await b.$('[data-do^="net:review:"][data-do$=":hide"]').click()
  await b.page.getByText(/已隐藏此图/).waitFor()
  await settings('standard')
  await b.page.getByText(/已隐藏此图/).waitFor()
  assert.equal(await b.$('.fullphoto').count(), 0)
  const beforeReset = (await b.lines()).filter((m) => m.op === 'get').length
  await b.$('[data-do^="net:review:"][data-do$=":reset"]').click()
  await reviewImage(b, true)
  assert.equal(
    (await b.lines()).filter((m) => m.op === 'get').length,
    beforeReset + 1,
    'hidden cache was evicted',
  )
  console.log('Strict one-image permission, hide across policy changes and verified cache eviction OK.')
  await a.close()
  await a.click('profile')
  await a.click('album')
  const before = (await a.lines()).filter((x) => x.op === 'albumChanged').length
  await a.page.getByText('私人照片', { exact: true }).click()
  await a.$('#body').fill('私照不得触发通知')
  await a.$('[data-do^="savePhoto:"]').click()
  await a.page.getByText('私人照片', { exact: true }).click()
  await a.$('[data-do^="deletePhoto:"]').click()
  await a.$('[data-do^="dropPhoto:"]').click()
  await a.wait('order')
  assert.equal((await a.lines()).filter((x) => x.op === 'albumChanged').length, before)
  await a.click('order')
  await a.$('[data-do^="later:"]').first().click()
  await b.page.getByText('第 1 张', { exact: true }).waitFor()
  await b.page.waitForFunction(() => window.transcript.filter((x) => x.op === 'list').length >= 2)
  await b.page.getByText(/第一张封面/).waitFor()
  await a.close()
  await a.net()
  await b.click('net:peer:' + a.id)
  await b.click('net:request:' + a.id)
  await a.wait('net:deny:' + b.id)
  await a.click('net:deny:' + b.id)
  await b.wait('net:request:' + a.id)
  assert.ok(!(await a.lines()).some((l) => l.book))
  console.log('Photos fetched lazily, private image omitted, declined visits contain no books.')
  await b.click('net:request:' + a.id)
  await a.wait('net:allow:' + b.id)
  await a.capture('approval')
  await a.click('net:allow:' + b.id)
  await b.wait('net:enter:' + a.id)
  await b.capture('access')
  const copy = (await a.lines())
    .filter((l) => l.book)
    .map((l) => l.book)
    .join('')
  assert.doesNotMatch(copy, /私人|秘方|stock|blessing|harvestedAt|prologue|draft|log"/)
  assert.match(copy, /茶香饭/)
  assert.match(copy, /听溪阁/)
  assert.match(copy, /gallery/)
  const snapshot = JSON.parse(copy)
  assert.deepEqual(snapshot.decor, [
    [1, 'loft'],
    [4, 'gallery'],
    [7, 'red'],
  ])
  await b.click('net:enter:' + a.id)
  assert.deepEqual(await layout(b), expected)
  await b.capture('visit')
  await b.page.setViewportSize({ width: 1280, height: 720 })
  await b.capture('bridge')
  const remote = await painted(b)
  for (const frame of [local, remote]) {
    assert.ok(frame.bridge > 110, 'Missing red lantern at the bridge: ' + frame.bridge)
    assert.ok(frame.previous < 50, 'Red lantern remained at its old position: ' + frame.previous)
  }
  const difference = remote.roof.reduce((d, v, i) => d + Math.abs(v - local.roof[i]), 0) / remote.roof.length
  assert.ok(difference < 8, 'Loft appearance differs between the two clients: ' + difference)
  console.log('G05: bridge lantern, empty former site and painted loft verified in both canvases.')
  await b.page.setViewportSize({ width: 390, height: 844 })
  await b.page.mouse.click(180, 430)
  await a.page.waitForTimeout(180)
  assert.ok((await b.lines()).filter((l) => l.op === 'move').length >= 2)
  await b.click('net:books:' + a.id)
  await b.page.getByText('听溪阁', { exact: true }).last().click()
  assert.match(await b.text(), /没有公开的书页/)
  await b.page.getByText('家园阁', { exact: true }).last().click()
  await b.click('net:article:' + a.id + ':' + publicId)
  assert.match(await b.text(), /山泉煮茶/)
  await b.click('net:collect:' + a.id + ':' + publicId)
  assert.equal((await b.saved()).notes[0].published, false)
  await b.close()
  await b.click('net:back')
  await b.click('library')
  await b.page.getByText('茶香饭', { exact: true }).click()
  await b.$('#blurb').fill('请试试这道茶饭。')
  await b.$('#public').check()
  await b.$('[data-do^="saveCollection:"]').click()
  await b.close()
  await b.net()
  await b.click('net:peer:' + a.id)
  await b.click('net:request:' + a.id)
  await a.click('net:allow:' + b.id)
  await b.wait('net:books:' + a.id)
  await a.close()
  await a.click('library')
  await a.click('note:' + publicId)
  await a.$('#public').uncheck()
  await a.click('saveNote:' + publicId)
  await b.page.waitForFunction(
    () => JSON.parse(localStorage.getItem('skyorigin.home.pq1')).notes[0].source.withdrawn,
  )
  assert.equal((await b.saved()).notes[0].text, '')
  await b.click('net:books:' + a.id)
  assert.doesNotMatch(await b.text(), /茶香饭/)
  await a.close()
  await a.click('profile')
  await a.click('album')
  await a.page.getByText('第一张封面', { exact: true }).click()
  await a.$('#public').uncheck()
  await a.$('[data-do^="savePhoto:"]').click()
  await b.page.waitForFunction(() => window.transcript.filter((x) => x.op === 'list').length >= 3)
  await a.page.waitForFunction(() => window.transcript.some((x) => x.op === 'index' && x.titles.length === 1))
  console.log('Read-only visit, matching layout, pickup, recommendations and live withdrawal OK.')
  await b.close()
  await b.net()
  await b.click('net:peer:' + a.id)
  await b.click('net:disconnect:' + a.id)
  await b.page.getByText(/在线状态未知/).waitFor()
  await b.page.reload()
  await b.settle()
  await b.net()
  await b.click('net:peer:' + a.id)
  await b.click('net:cache:' + a.id)
  await b.$('.fullphoto').waitFor()
  assert.doesNotMatch(await b.text(), /第一张封面|私人照片/)
  await b.click('net:clear:' + a.id)
  await b.$('.fullphoto').waitFor({ state: 'detached' })
  assert.match(await b.text(), /没有缓存/)
  console.log('Chart and synchronized image cache survive disconnect and reload. Cache cleared.')
} catch (error) {
  for (const p of [a, b])
    if (p) {
      const content = await p.text().catch(() => '')
      console.error(content.replace(/[A-Za-z0-9_-]{25,}/g, '[redacted]').slice(0, 300))
      console.error((await p.lines()).slice(-6).map((m) => [m.type, m.op]))
    }
  throw error
} finally {
  await finish()
}
