import assert from 'node:assert/strict'
import { player, pair, finish } from './peers.mjs'
import { fixture } from './relay-fixture.mjs'
import { credentials, enroll, on, listen, share, collect, dial, check } from './relay-actions.mjs'

const f = await fixture()
const first = await f.start()
const second = await f.start()
const renew = await f.start({ ttl: 8 })
const actors = []
const consent = (p) => p.$('[data-do^="relay:yes:"]').click()
const accept = (p) => p.$('[data-do^="talk:accept:"]').click()
const chart = async (p) => {
  await p.close()
  await p.net()
}
const ready = async (p) =>
  p.page
    .getByText(/已建立玩家直连/)
    .first()
    .waitFor()
const one = async (p) => p.page.getByText(/1 座直连/).waitFor()
try {
  const h = await player('松柏岛', false, undefined, f)
  const g = await player('二月岛', true, undefined, f)
  const side = await player('过客岛', false, undefined, f)
  actors.push(h, g, side)
  const [owner, visitor] = await Promise.all([credentials(h), credentials(g), credentials(side)])
  await Promise.all([enroll(h, visitor), enroll(g, owner), enroll(side, owner)])
  await h.publish()
  await Promise.all(
    [h, g].map(async (p) => {
      await p.click('relay:home')
      await on(p)
    }),
  )
  for (const n of [first, second, renew]) await listen(h, n)
  const file = await share(h, 'public', [first, second])
  const priv = await share(h, JSON.parse(visitor).key, [second])
  await collect(g, file)
  await collect(g, priv)
  await dial(g, file, [first])
  await consent(h)
  await Promise.all([ready(h), ready(g)])
  await Promise.all([h, g].map((p) => p.click('net:chart')))
  await h.click('talk:home')
  await g.click('talk:home')
  await h.click('talk:new')
  await h.click('talk:create')
  const room = (
    await h.$('[data-do^="talk:manage:"],[data-do^="talk:room:"]').first().getAttribute('data-do')
  ).split(':')[2]
  await h.click('talk:add:' + room + ':' + g.id)
  await accept(g)
  await g.wait('talk:room:' + room)
  await Promise.all([chart(h), chart(g)])
  await h.click('talk:home')
  await g.click('talk:home')
  await h.click('talk:invite:' + g.id)
  await accept(g)
  await h.wait('talk:dm:' + g.id)
  await Promise.all([chart(h), chart(g)])
  await h.click('net:peer:' + g.id)
  await h.click('net:disconnect:' + g.id)
  await g.page.getByText(/0 座直连/).waitFor()
  await first.close()
  await check(() => renew.stats().registrations > 1, 'registration failed to renew')
  await pair(g, side)
  const pub = JSON.parse(file).entry
  await side.click('relay:home')
  await side.wait('relay:pick:' + pub.signature)
  assert.equal(await side.action('relay:pick:' + JSON.parse(priv).entry.signature).count(), 0)
  const forwarded = (await g.lines()).filter((m) => m.type === 'relay/1')
  assert.deepEqual(
    forwarded.map((m) => m.scope),
    ['public'],
  )
  await g.click('net:peer:' + side.id)
  await g.click('net:disconnect:' + side.id)
  await g.page.getByText(/0 座直连/).waitFor()
  await Promise.all([h, g].map((p) => p.click('relay:home')))
  await dial(g, file, [first, second])
  await consent(h)
  await Promise.all([ready(h), ready(g)])
  await Promise.all([h, g].map((p) => p.click('net:chart')))
  await Promise.all([one(h), one(g)])
  assert.equal(second.stats().answers, 1)
  for (const p of [h, g]) {
    const transcript = await p.lines()
    const challenges = transcript.filter((m) => m.type === 'hello').map((m) => m.challenge)
    const proofs = transcript.filter((m) => m.type === 'proof').map((m) => m.proof)
    assert.ok(proofs.length >= 2)
    assert.equal(new Set(challenges).size, challenges.length)
    assert.equal(new Set(proofs).size, proofs.length)
    await p.click('talk:home')
    const other = p === h ? g : h
    assert.equal(await p.action('talk:dm:' + other.id).count(), 0)
    await p.click('talk:room:' + room)
  }
  await g.$('#message').fill('换一条航线，回到老茶桌')
  await g.click('talk:speak:' + room)
  await h.page.getByText('换一条航线，回到老茶桌', { exact: true }).waitFor()
  assert.equal(await h.page.getByText('换一条航线，回到老茶桌', { exact: true }).count(), 1)
  await Promise.all([chart(h), chart(g)])
  await h.click('net:peer:' + g.id)
  await h.click('net:disconnect:' + g.id)
  await g.page.getByText(/0 座直连/).waitFor()
  await h.click('relay:home')
  await h.click('relay:node:' + second.id)
  await h.click('relay:auto:' + second.id)
  await h.$('[data-do="relay:auto:' + second.id + '"][aria-checked=true]').waitFor()
  await h.page.reload()
  await h.settle()
  await check(() => second.stats().active === 0, 'page close did not unlisten')
  await h.net()
  await h.click('relay:home')
  await check(() => second.stats().active === 1, 'opted-in node not registered')
  assert.equal(renew.stats().active, 0)
  await g.click('relay:home')
  await dial(g, priv, [second])
  await g.page
    .getByText(/岛主未同意联系/)
    .first()
    .waitFor()
  assert.equal(await h.$('[data-do^="relay:yes:"]').count(), 0)
  assert.equal(second.stats().offers, 1)
  console.log(
    'R03/R04/R06/R08 真实三端验证，公开入口转发、私发隔离、续期、换路互认、私聊结束和原群恢复、自动登记不沿用旧授权通过。',
  )
} catch (e) {
  for (const p of actors)
    console.error(
      (
        await p
          .$('.pane')
          .textContent({ timeout: 900 })
          .catch(() => '')
      ).slice(0, 280),
    )
  throw e
} finally {
  await f.close()
  await finish()
}
