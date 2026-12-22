import { player, pair, finish } from './peers.mjs'
import assert from 'node:assert/strict'

async function waitStep(p, step) {
  await p.page.waitForFunction(
    (op) =>
      Object.values(JSON.parse(localStorage.getItem('skyorigin.home.pq1')).wallet ?? {}).some(
        (e) => e.chain.steps.at(-1).op === op,
      ),
    step,
  )
}
async function act(p, id, op, text) {
  await p.click('jade:form:' + id + ':' + op)
  if (text) await p.$('#jadeText').fill(text)
  await p.click('jade:submit:' + id + ':' + op)
}
let a, b, c
try {
  a = await player('稻香岛')
  b = await player('平湖岛', true)
  await Promise.all([a.net(), b.net()])
  await pair(a, b)
  await a.click('net:peer:' + b.id)
  await a.click('jade:issue:' + b.id)
  await a.$('#jadeText').fill('来取两个刚出炉的面包。')
  await a.$('#loaves').fill('2')
  await a.click('jade:send:' + b.id)
  await waitStep(a, 'accept')
  const [id] = Object.keys((await a.saved()).wallet)
  await b.click('jade:list')
  await b.click('jade:entry:' + id)
  await b.capture('jade')
  await act(b, id, 'ask', '今天下午来取。')
  await waitStep(a, 'request')
  await act(a, id, 'start')
  await waitStep(b, 'start')
  await act(a, id, 'deliver', '芝麻面包两只。')
  await waitStep(b, 'deliver')
  assert.equal((await a.saved()).stock.bread, 1)
  assert.equal((await b.saved()).stock.bread, 5)
  await b.capture('delivery')
  await a.close()
  await a.net()
  await a.click('net:peer:' + b.id)
  await a.click('net:disconnect:' + b.id)
  await b.page.reload()
  await b.settle()
  await b.click('journal')
  await b.click('dock')
  await b.click('jade:list')
  await b.click('jade:entry:' + id)
  await act(b, id, 'receipt')
  await waitStep(b, 'receipt')
  await b.close()
  await b.net()
  await pair(a, b)
  await waitStep(a, 'done')
  await waitStep(b, 'done')
  assert.equal((await a.saved()).stock.bread, 1)
  assert.equal((await b.saved()).stock.bread, 5)
  assert.deepEqual((await a.saved()).wallet, (await b.saved()).wallet)
  await a.click('jade:list')
  await a.click('jade:entry:' + id)
  assert.match(await a.text(), /已兑现/)
  await a.capture('settled')
  assert.equal((await a.saved()).notes.length, 0)
  assert.equal((await b.saved()).notes.length, 0)
  await a.click('manuscript:' + id)
  assert.equal(await a.$('#body').inputValue(), '芝麻面包两只。')
  assert.equal(await a.$('#public').isChecked(), false)
  await a.$('#title').fill('家乡芝麻面包')
  await a.click('saveNote:')
  assert.equal((await a.saved()).notes[0].published, false)
  console.log(
    'Jade transferred 2 bread once. Receipt signed offline after reload, then acknowledged by original issuer on reconnect.',
  )
  await a.close()
  await a.net()
  c = await player('归舟岛', true)
  await c.net()
  await pair(a, c)
  await a.click('jade:list')
  await a.click('jade:entry:' + id)
  await a.click('jade:share:' + id)
  await a.click('jade:preview:' + id + ':' + c.id)
  assert.doesNotMatch(await a.text(), /芝麻面包|下午来取|刚出炉/)
  await a.click('jade:preview:' + id + ':' + c.id + ':full')
  assert.match(await a.text(), /芝麻面包/)
  await a.click('jade:preview:' + id + ':' + c.id)
  await a.capture('receipt-preview')
  await c.click('jade:list')
  await c.click('jade:inbox')
  await a.click('jade:post:' + id + ':' + c.id)
  await c.$('[data-do^="jade:proof:"]').click()
  await c.capture('receipt')
  assert.doesNotMatch(await c.text(), /芝麻面包|下午来取|刚出炉/)
  assert.equal(Object.keys((await c.saved()).wallet ?? {}).length, 0)
  assert.equal((await c.saved()).stock.bread, 3)
  assert.equal((await a.lines()).filter((x) => x.type === 'receipt/1').length, 1)
  await c.page.reload()
  await c.settle()
  await c.net()
  await c.click('jade:list')
  await c.click('jade:inbox')
  await c.$('[data-do^="jade:proof:"]').click()
  await c.$('[data-do^="jade:ignore:"]').click()
  await c.page.getByText('暂无好友分享。', { exact: true }).waitFor()
  console.log('Selective sharing: recipient verified only both signatures. No text or inventory transferred.')
} catch (error) {
  for (const p of [a, b, c])
    if (p) {
      console.error((await p.text()).replace(/[A-Za-z0-9_-]{25,}/g, '…').slice(0, 220))
      console.error((await p.lines()).slice(-4).map((l) => [l.type, l.op]))
    }
  throw error
} finally {
  await finish()
}
