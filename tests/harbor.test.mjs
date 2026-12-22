import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chart, createIdentity, head, makeCard, nonce } from '../src/net/protocol.ts'
import { leaseFor, checkLease, current, canServe } from '../src/net/copies.ts'
import { arc, position, zoomAt, visible } from '../src/port/chart.ts'
import { Logbook } from '../src/port/log.ts'
import { Finder } from '../src/discovery/finder.ts'
import { clean, wordList, checkPublic, classify, label, Breakwater } from '../src/port/content.ts'

test('Idle discovery can receive an introduction without displacing calls, pairings or reconnects', async () => {
  const h = { mode: 'open', relay: { contact: {} }, shop: {} }
  const f = new Finder(h, () => {})
  assert.equal(f.canIntroduce, true)
  for (const scope of ['local', 'friends']) {
    f.room = { scope }
    assert.equal(f.canIntroduce, true)
  }
  const listener = f.room
  for (const [owner, field, value] of [
    [f, 'current', { phase: 'incoming' }],
    [f, 'plan', { dialing: true }],
    [h, 'pending', {}],
    [h, 'candidate', {}],
    [h.relay.contact, 'current', {}],
    [h.shop, 'watching', true],
    [h, 'mode', 'closed'],
    [listener, 'passage', {}],
    [listener, 'scope', 'invite'],
  ]) {
    const old = owner[field]
    owner[field] = value
    assert.equal(f.canIntroduce, false, field)
    await assert.rejects(f.through({}, false), /牵线已失效/)
    assert.equal(f.room, listener)
    assert.equal(owner[field], value)
    owner[field] = old
  }
  assert.equal(f.canIntroduce, true)
})

test('Content rules apply to presentation, fold punctuation and case, and keep ordinary language', () => {
  const policy = { level: 'standard', words: wordList('红 茶,苹果、ZeBra\n苹果') }
  assert.equal(policy.words.length, 3)
  for (const sample of ['红 · 茶', 'ＺｅｂｒＡ', '苹_果'])
    assert.equal(classify(sample, policy), '自定义过滤词')
  assert.equal(clean('灯\u202E火\u200B通明'), '灯火通明')
  assert.equal(classify('灯\u202E火'), '隐藏或异常字符')
  assert.equal(classify('冰冻三尺，非一日之寒。'), '')
  assert.equal(classify('买一块面包 23.5 克。'), '')
  for (const link of [
    '点开https://example.com',
    'example . org',
    'ＦＩＬＥ：///tmp',
    'www.test.cn',
    'ｈｔｔｐｓ：／／example.test',
    '127.0.0.1:80',
  ])
    assert.equal(classify(link), '外部地址', link)
  assert.equal(classify('1 3 8-0 0 0 0-0 0 0 0'), '引流或联系方式')
  assert.equal(classify('赌·博'), '敏感用语')
  assert.equal(classify('恐怖故事'), '')
  assert.equal(classify('恐怖故事', { level: 'strict', words: [] }), '谨慎模式')
  assert.equal(label('月 光 校 场'), '月 光 校 场')
  assert.equal(label('x.com', policy), '已隐藏名称')
  assert.throws(() => checkPublic('暗\u200b号', '岛名', 16))
  assert.throws(() => wordList('长'.repeat(25)))
  assert.throws(() => wordList('***'))
  assert.throws(() => wordList(Array.from({ length: 41 }, (_, n) => n).join(',')))
})

test('Public card delivery is bounded per sender. Settlements and another peer retain their own budgets', () => {
  const gate = new Breakwater()
  for (let n = 0; n < 16; n++) assert.ok(gate.allow('b', 'card', 500))
  assert.equal(gate.allow('b', 'card', 500), false)
  assert.equal(gate.allow('b', 'card', 499), false)
  assert.equal(gate.allow('c', 'card', 500), true)
  assert.equal(gate.allow('b', 'order', 500), true)
  assert.equal(gate.allow('b', 'card', 4250), true)
  assert.equal(gate.dropped, 2)
})

test('Map pins have stable unique slots, focus zoom preserves a chosen anchor and home is always present', () => {
  const slots = new Set()
  for (let n = 0; n <= 20000; n++) slots.add(JSON.stringify(position(n)))
  assert.equal(slots.size, 20001)
  assert.deepEqual(position(0), { x: 0, y: 0 })
  const home = position(0),
    target = position(3)
  assert.deepEqual(arc(home, target, 0), home)
  assert.deepEqual(arc(home, target, 1), target)
  assert.ok(arc(home, target, 0.5).y < target.y / 2)
  const screen = { x: 115, y: 48 }
  const z = zoomAt(target, screen, 0.7, 1.3)
  for (const k of ['x', 'y'])
    assert.ok(Math.abs(target[k] + screen[k] / 0.7 - (z[k] + screen[k] / 1.3)) < 1e-8)
  for (const layer of ['favorite', 'trade', 'visit', 'all']) assert.ok(visible({ state: 'home' }, layer))
})

test('Unverified cards stay out of gossip, conflicting claims and duplicate versions do not flood the log', async () => {
  const chart = new Chart(),
    log = new Logbook()
  const [a, b] = await Promise.all(['aa', 'bb'].map(createIdentity))
  const card = await makeCard(a, '飞鸟岛', 1)
  assert.equal(await chart.accept(card), 'missing')
  assert.equal(await chart.accept(card), 'duplicate')
  assert.equal(await chart.accept({ ...card, name: '冒名' }), 'invalid')
  assert.equal(await chart.accept(await makeCard({ ...a, islandId: 'zz' }, '冒名', 2)), 'invalid')
  const pin = log.card(card, b)
  assert.equal(log.unread, 1)
  assert.equal(pin.via, b.key)
  assert.equal(log.card(card, b).slot, pin.slot)
  assert.equal(log.takeNews(), 1)
  assert.equal(log.takeNews(), 0)
  assert.equal(chart.sample([], new Set(), 10).length, 0)
  await chart.confirm(a)
  assert.equal(chart.sample([], new Set(), 10).length, 1)
  assert.equal(await chart.accept(await makeCard(a, '别名岛', 1)), 'conflict')
  assert.equal(chart.sample([], new Set(), 10).length, 0)
  await log.mark(a.key)
  assert.equal(log.unread, 0)
})

async function guests() {
  const [a, b] = await Promise.all(['aa', 'bb'].map(createIdentity))
  for (const p of [a, b]) {
    const other = p === a ? b : a
    p.log = new Logbook()
    p.log.see(other, 'met')
    p.out = []
    p.peer = { other, link: { features: ['friend/1'], send: (m) => p.out.push(m) } }
    p.change = (yes) => p.log.change(other, yes, p.peer)
    p.take = () => p.log.receive(p.peer, other.out.shift(), true)
    p.state = () => p.log.state(other.key)
  }
  return { a, b }
}
test('Crossed requests require acceptance, stale requests cannot undo a withdrawal', async () => {
  const { a, b } = await guests()
  await a.change(true)
  await b.change(true)
  const first = a.out[0]
  await a.take()
  await b.take()
  assert.equal(a.state(), 'incoming')
  assert.equal(b.state(), 'incoming')
  await b.change(true)
  await a.take()
  assert.equal(a.state(), 'friends')
  assert.equal(b.state(), 'friends')
  await a.change(false)
  await b.take()
  await a.take()
  assert.equal(a.state(), 'none')
  assert.equal(b.state(), 'none')
  await b.log.receive(b.peer, first, true)
  assert.equal(b.state(), 'none')
})

test('Block clears local marks, history and photo decisions, and unblocking requires fresh consent', async () => {
  const { a, b } = await guests()
  const hash = b.key
  await a.change(true)
  await b.take()
  await b.change(true)
  await a.take()
  assert.equal(a.log.media(b.key, hash), 'visible')
  a.log.policy.level = 'manual'
  assert.equal(a.log.media(b.key, hash), 'review')
  await a.log.review(b.key, hash, 'keep')
  assert.equal(a.log.media(b.key, hash), 'visible')
  a.log.policy.level = 'strict'
  a.log.glance.clear()
  assert.equal(a.log.media(b.key, hash), 'review')
  await a.log.review(b.key, hash, 'peek')
  assert.equal(a.log.media(b.key, hash), 'visible')
  a.log.glance.clear()
  assert.equal(a.log.media(b.key, hash), 'review')
  a.log.policy.level = 'manual'
  assert.equal(a.log.media(b.key, hash), 'visible', 'one-time viewing cannot remove a prior explicit keep')
  await a.log.review(b.key, hash, 'hide')
  assert.equal(a.log.media(b.key, hash), 'hidden')
  for (let i = 0; i < 90; i++) a.log.visit(b, 'copy')
  assert.equal(a.log.visits.length, 80)
  a.log.pins.get(b.key).favorite = true
  await a.log.block(b.key)
  assert.equal(a.log.visits.length + a.log.pins.size + a.log.kept.size + a.log.hidden.size, 0)
  assert.equal(a.log.see(b, 'met'), undefined)
  assert.equal(a.log.media(b.key, hash), 'hidden')
  assert.equal(a.state(), 'none')
  await a.log.block(b.key, false)
  a.log.see(b, 'met')
  a.log.connected(a.peer)
  await b.take()
  await a.take()
  assert.equal(b.state(), 'none')
  await a.change(true)
  await b.take()
  assert.equal(b.state(), 'incoming')
  assert.equal(a.state(), 'waiting')
})

test('Profile privacy, unsolicited updates and authenticated display decisions are independent', async () => {
  const { a, b } = await guests()
  const msg = { ...head('friend/1'), op: 'about', nickname: '危险\u200b字符', bio: 'example.com' }
  await a.log.receive(a.peer, msg, true)
  assert.equal(a.log.pins.get(b.key).nickname, undefined)
  a.peer.askedProfile = true
  await a.log.receive(a.peer, msg, true)
  assert.equal(a.log.name(a.log.pins.get(b.key).nickname), '已隐藏名称')
  assert.equal(a.log.reason(a.log.pins.get(b.key).bio), '外部地址')
  await a.log.receive(a.peer, { ...head('friend/1'), op: 'ask' }, false)
  assert.deepEqual(a.out, [{ ...head('friend/1'), op: 'private' }])
})

test('Signed offline tour is time-bounded and tied to one owner, keeper, reader and edition', async () => {
  const [a, b, c, d] = await Promise.all(['a', 'b', 'c', 'd'].map(createIdentity))
  const edition = (await makeCard(a, '第一版', 1)).signature
  const loan = await leaseFor(a, b.key, c.key, edition, 1, undefined, 8)
  const held = { lease: loan, view: { signature: edition } }
  assert.ok(await checkLease(loan, a, a.key, b.key))
  assert.ok(await checkLease(loan, a, b.key, c.key))
  assert.equal(await checkLease(loan, a, b.key, d.key), false)
  assert.ok(canServe(held, c.key, loan.signature))
  assert.equal(canServe(held, d.key, loan.signature), false)
  assert.equal(current(loan, loan.tourUntil - 1), true)
  assert.equal(current(loan, loan.tourUntil), false)
  assert.equal(current(loan, loan.at - 300001), false)
  for (const bad of [
    { ...loan, tourUntil: loan.at + 24 * 3600000 },
    { ...loan, reader: d.key },
    { ...loan, edition: '' },
    { ...loan, keeper: d.key },
    { ...loan, tourUntil: 0 },
  ]) {
    assert.equal(await checkLease(bad, a, a.key, b.key), false)
  }
  const old = await leaseFor(a, b.key, c.key, edition, 2)
  assert.ok(await checkLease(old, a, a.key, b.key))
  assert.equal(old.tourUntil, undefined)
  assert.equal(await checkLease({ ...old, tourUntil: old.at + 3600000 }, a, a.key, b.key), false)
  const revoke = await leaseFor(a, b.key, c.key, '', 3)
  assert.ok(await checkLease(revoke, a, a.key, c.key))
  assert.equal(current(revoke), false)
})
