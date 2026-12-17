import { player, pair, finish } from './peers.mjs'
import assert from 'node:assert/strict'
const actors = []
async function accept(p) {
  await p.$('[data-do^="talk:accept:"]').click()
}
async function send(p, button, text) {
  await p.$('#message').fill(text)
  await p.click(button)
}
try {
  for (const title of ['风城', '归鸟', '小桥', '笛声']) {
    const p = await player(title, title === '归鸟')
    await p.net()
    actors.push(p)
  }
  const [a, b, c, d] = actors
  for (const p of [b, c, d]) await pair(a, p)
  await a.click('talk:home')
  await b.click('talk:home')
  await a.click('talk:invite:' + b.id)
  await accept(b)
  await a.click('talk:dm:' + b.id)
  await b.$('#message').fill('写到一半')
  await send(a, 'talk:send:' + b.id, '今晚一起吃茶香饭吗？')
  await b.page.getByText('今晚一起吃茶香饭吗？', { exact: true }).waitFor()
  assert.equal(await b.$('#message').inputValue(), '写到一半')
  await b.capture('private')
  await b.click('talk:bye:' + a.id)
  await a.wait('talk:new')
  await a.click('talk:new')
  await a.click('talk:create')
  const id = (
    await a.$('[data-do^="talk:manage:"],[data-do^="talk:room:"]').first().getAttribute('data-do')
  ).split(':')[2]
  for (const p of [b, c, d]) {
    if (p !== b) await p.click('talk:home')
    await a.click('talk:add:' + id + ':' + p.id)
    await accept(p)
    await p.wait('talk:room:' + id)
    await p.click('net:chart')
  }
  await a.page.close()
  for (const p of [b, c, d]) await p.page.getByText(/0 座直连/).waitFor()
  await pair(b, c)
  await pair(c, d)
  await b.click('talk:home')
  await d.click('talk:home')
  await b.click('talk:room:' + id)
  await d.click('talk:room:' + id)
  await send(b, 'talk:speak:' + id, '群主离线后的茶香饭')
  await d.page.getByText('群主离线后的茶香饭', { exact: true }).waitFor()
  assert.equal(await d.page.getByText('群主离线后的茶香饭', { exact: true }).count(), 1)
  assert.equal((await c.lines()).filter((m) => m.type === 'group/1' && m.op === 'text').length, 1)
  for (const p of [b, c, d]) assert.doesNotMatch(JSON.stringify(await p.saved()), /茶香饭|写到一半/)
  await d.capture('group')
  console.log(
    'Direct chat consent and draft preservation verified. Four real clients, owner offline, message relayed over B–C–D exactly once.',
  )
} catch (error) {
  for (const p of actors)
    if (!p.page.isClosed()) console.error((await p.text()).replace(/[A-Za-z0-9_-]{25,}/g, '…').slice(0, 180))
  throw error
} finally {
  await finish()
}
