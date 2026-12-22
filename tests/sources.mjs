import assert from 'node:assert/strict'
import { player, pair, finish, failures } from './peers.mjs'
const action = (p, id) => p.$('#dialog [data-do^="' + id + '"]:visible').first()
const press = (p, id) => action(p, id).click()
const waitText = (p, s) => p.page.locator('#dialog .pane').getByText(s).first().waitFor()
async function welcome(host, guest) {
  await guest.click('net:peer:' + host.id)
  await guest.click('net:request:' + host.id)
  await host.click('net:allow:' + guest.id)
  await guest.wait('net:books:' + host.id)
  await guest.click('net:books:' + host.id)
}
let a, b, c
try {
  a = await player('竹林岛')
  b = await player('青岚渡')
  c = await player('观潮岛', true)
  await a.book('茶香饭', '用山泉煮茶，静置片刻。', true)
  const original = (await a.saved()).notes[0].id
  for (const p of [a, b, c]) await p.net()
  await b.publish()
  await c.publish()
  await pair(a, b)
  await welcome(a, b)
  await b.click('net:article:' + a.id + ':' + original)
  await b.click('net:collect:' + a.id + ':' + original)
  await b.close()
  await b.click('library')
  await b.page.getByText('茶香饭', { exact: true }).click()
  await b.$('#blurb').fill('晚饭前，且慢翻一页。')
  await b.$('#public').check()
  await b.$('[data-do^="saveCollection:"]').click()
  await b.close()
  await b.net()
  await pair(b, c)
  await welcome(b, c)
  await press(c, 'net:reference:')
  await waitText(c, /晚饭前/)
  assert.doesNotMatch(await c.text(), /竹林岛|山泉|茶香饭/)
  await press(c, 'net:clip:')
  await waitText(c, /已夹入/)
  await press(c, 'net:source:')
  await b.page.waitForFunction(() =>
    window.transcript.some((m) => m.type === 'source/1' && m.op === 'source'),
  )
  assert.equal(await action(c, 'atlas:locate:').count(), 0)
  await c.capture('reference-missing')
  // The author chooses to publish a card; the recommender can now supply a signed clue.
  await a.close()
  await a.net()
  await a.publish()
  await waitText(b, /竹林岛/)
  await press(c, 'net:source:')
  await action(c, 'atlas:locate:').waitFor()
  assert.doesNotMatch(await c.text(), /竹林岛|山泉|茶香饭/)
  await press(c, 'atlas:locate:')
  await press(c, 'port:card:')
  await waitText(c, /书页出处/)
  await c.capture('reference-pin')
  await c.close()
  await c.page.reload()
  await c.settle()
  await c.click('journal')
  await c.click('dock')
  await c.click('port:references')
  await waitText(c, /待核对作者/)
  assert.doesNotMatch(await c.text(), /山泉|茶香饭|晚饭前/)
  await c.capture('references')
  await c.close()
  await c.net()
  await pair(a, c)
  await welcome(a, c)
  await c.close()
  await c.click('journal')
  await c.click('dock')
  await c.click('port:references')
  await c.click('net:article:' + a.id + ':' + original)
  assert.match(await c.text(), /山泉煮茶/)
  await a.close()
  await a.click('library')
  await a.click('note:' + original)
  await a.$('#public').uncheck()
  await a.click('saveNote:' + original)
  await c.page.waitForFunction(() => !document.querySelector('#dialog').innerText.includes('山泉煮茶'))
  await c.close()
  await c.click('journal')
  await c.click('dock')
  await c.click('port:references')
  await waitText(c, /已不在/)
  await press(c, 'port:unclip:')
  await waitText(c, /打开一条推荐/)
  console.log(
    'Quiet author → local reference without text → signed source clue → permission and current edition → withdrawal. Verified after reload.',
  )
} catch (e) {
  for (const [i, p] of [a, b, c].entries())
    if (p) {
      await p.capture('source-failed-' + i).catch(() => {})
      console.error(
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
