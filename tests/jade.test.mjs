import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createIdentity } from '../src/net/protocol.ts'
import {
  extend,
  issue,
  inspectChain,
  numberOf,
  compare,
  incomingEntry,
  packets,
  Inbox,
} from '../src/jade/proof.ts'
import { JadeDesk } from '../src/jade/wallet.ts'
import { shareReceipt, verifyReceipt } from '../src/jade/receipts.ts'
import { fresh, restore } from '../src/state.ts'
import { project } from '../src/net/visit.ts'
const [a, b, c, d] = await Promise.all(['a', 'b', 'c', 'd'].map(createIdentity))
const members = new Map([a, b, c, d].map((m) => [m.islandId, m]))
test('T14 单笔签收证明绑定好友，隐藏承诺、经手人和求助，附文只能是签收对应的原文', async () => {
  let chain = await issue(a, b.key, '私下约定', 4)
  for (const [me, op, text, offer] of [
    [b, 'accept'],
    [b, 'pass', '', c.key],
    [c, 'accept'],
    [c, 'ask', '请尽快送达'],
    [a, 'challenge'],
    [c, 'request'],
    [a, 'start'],
    [a, 'deliver', '新鲜面包四个'],
    [c, 'receipt'],
  ])
    chain = await extend(chain, me, op, text, offer)
  await assert.rejects(shareReceipt({ chain }, a, d.key))
  chain = await extend(chain, a, 'done')
  const share = await shareReceipt({ chain }, c, d.key)
  assert.equal(await verifyReceipt(share, c.key, d.key), true)
  assert.equal(await verifyReceipt(share, c.key, b.key), false)
  assert.equal(await verifyReceipt(share, a.key, d.key), false)
  await assert.rejects(shareReceipt({ chain }, b, d.key))
  await assert.rejects(shareReceipt({ chain, conflict: chain }, a, d.key))
  assert.doesNotMatch(JSON.stringify(share), /私下约定|请尽快送达|新鲜面包/)
  assert.equal(JSON.stringify(share).includes(b.key), false)
  const full = await shareReceipt({ chain }, a, d.key, true)
  assert.equal(await verifyReceipt(full, a.key, d.key), true)
  assert.equal(await verifyReceipt({ ...share, delivery: full.delivery }, c.key, d.key), false)
  for (const change of [
    { receipt: { ...full.receipt, from: b.key } },
    { done: { ...full.done, op: 'accept' } },
    { delivery: { ...full.delivery, text: '偷改交付' } },
    { delivery: { ...full.delivery, amount: 5 } },
    { number: share.receipt.id },
    { extra: true },
    { worldId: 'other-world' },
    { from: c.key },
    { delivery: null },
  ])
    assert.equal(await verifyReceipt({ ...full, ...change }, a.key, d.key), false)
})
const desk = (home, me, save = () => true) => new JadeDesk(home, me, members, new Map(), save, () => {})
async function copy(to, chain, from) {
  const peer = { other: from }
  for (const m of packets(chain)) await to.receive(peer, m)
}
async function exchange(two, aWallet, bWallet, count = 3) {
  const id = await aWallet.give(b.key, '烤面包', count)
  const send = async () => copy(bWallet, aWallet.get(id).chain, a)
  const back = async () => copy(aWallet, bWallet.get(id).chain, b)
  await send()
  assert.equal(bWallet.get(id).chain.steps.at(-1).op, 'accept')
  await back()
  await bWallet.step(id, 'ask', '想取货')
  await back()
  assert.equal(aWallet.get(id).chain.steps.at(-1).op, 'challenge')
  await send()
  assert.equal(bWallet.get(id).chain.steps.at(-1).op, 'request')
  await back()
  await aWallet.step(id, 'start')
  if (two) await send()
  return { id, send, back }
}
test('L06-L07/T05/T13 收牌不核销，断线重传原件与回执，不重复发货', async () => {
  for (const split of [true, false]) {
    const home = fresh(),
      away = fresh(),
      seller = desk(home, a),
      buyer = desk(away, b)
    const { id, send, back } = await exchange(split, seller, buyer)
    await assert.rejects(buyer.step(id, 'receipt'))
    await seller.step(id, 'deliver', '三只面包，清晨出炉')
    assert.equal(home.stock.bread, 0)
    await assert.rejects(seller.step(id, 'deliver', '重复发货'))
    await send()
    await send()
    assert.equal(away.stock.bread, 6)
    await buyer.step(id, 'receipt')
    const old = restore(JSON.stringify(away))
    const loaded = desk(old, b)
    await loaded.load()
    await copy(loaded, seller.get(id).chain, a)
    assert.equal(old.stock.bread, 6)
    await back()
    await back()
    await send()
    assert.equal(buyer.get(id).chain.steps.at(-1).op, 'done')
    assert.deepEqual(seller.get(id), buyer.get(id))
    assert.doesNotMatch(JSON.stringify(project(home)), /清晨出炉|玉牌|wallet/)
    assert.equal(home.stock.bread, 0)
    assert.equal(away.stock.bread, 6)
  }
})
test('T02/T08 允许拒收和跨两手转让，原签发人只向末端持有人兑现', async () => {
  let chain = await issue(a, b.key, '接亲人')
  chain = await extend(chain, b, 'accept')
  chain = await extend(chain, b, 'pass', '', c.key)
  chain = await extend(chain, c, 'refuse')
  assert.equal((await inspectChain(chain)).holder, b.key)
  chain = await extend(chain, b, 'pass', '', c.key)
  chain = await extend(chain, c, 'accept')
  chain = await extend(chain, c, 'pass', '', d.key)
  chain = await extend(chain, d, 'accept')
  assert.equal((await inspectChain(chain)).holder, d.key)
  await assert.rejects(extend(chain, b, 'ask', '我还想用'))
  const request = await extend(chain, d, 'ask', '明天下午')
  const challenged = (await incomingEntry(undefined, request, a, d.key)).entry
  assert.equal(challenged.chain.steps.at(-1).op, 'challenge')
  const inbox = new Inbox()
  const wire = packets(request)
  for (const m of wire.slice(0, -1)) assert.equal(inbox.add(m), undefined)
  assert.deepEqual(inbox.add(wire.at(-1)), request)
  assert.throws(() => new Inbox().add(wire[1]))
})
test('T03/T04/T09/T10/T15 不同签发人分开记，原件或转让分叉时保留证据并暂停', async () => {
  const first = await issue(a, b.key, '修桥')
  const alt = await issue(a, c.key, '另开原件', 0, first.number)
  const other = await issue(c, b.key, '修桥', 0, first.number)
  assert.notEqual(numberOf(first), numberOf(other))
  const accepted = await extend(first, b, 'accept')
  const left = await extend(
    await extend(await extend(accepted, b, 'pass', '', c.key), c, 'accept'),
    c,
    'ask',
    '我来求助',
  )
  const right = await extend(
    await extend(await extend(accepted, b, 'pass', '', d.key), d, 'accept'),
    d,
    'ask',
    '我的请求',
  )
  assert.equal(compare(first, alt), 'conflict')
  assert.equal(compare(left, right), 'conflict')
  const store = desk(fresh(), a)
  await copy(store, left, c)
  await copy(store, right, d)
  assert.deepEqual(store.get(numberOf(first)).conflict, right)
  await assert.rejects(store.step(numberOf(first), 'deliver', '先到先得'))
  const broken = structuredClone(left)
  broken.steps.splice(2, 1)
  await assert.rejects(inspectChain(broken))
  const changed = structuredClone(left)
  changed.steps[0].text = '改写原话'
  await assert.rejects(inspectChain(changed))
  await assert.rejects(incomingEntry(undefined, left, a, b.key))
})
test('T07/T11/T12 缺货不扣、错签拒绝，异议和补充说明保留历史', async () => {
  const home = fresh(),
    away = fresh(),
    seller = desk(home, a),
    buyer = desk(away, b)
  const { id, send, back } = await exchange(true, seller, buyer, 4)
  await assert.rejects(seller.step(id, 'deliver', '缺货'))
  assert.equal(home.stock.bread, 3)
  home.stock.bread++
  await seller.step(id, 'deliver', '四个')
  await send()
  const last = buyer.get(id).chain
  await assert.rejects(extend(last, c, 'receipt'))
  const fake = structuredClone(await extend(last, b, 'receipt'))
  fake.steps.at(-1).signature = fake.steps.find((s) => s.op === 'request').signature
  await assert.rejects(inspectChain(fake))
  await buyer.step(id, 'dispute', '请说明口味')
  await back()
  await seller.step(id, 'correct', '两个原味，两个红豆')
  await send()
  assert.equal(away.stock.bread, 7)
  await buyer.step(id, 'receipt')
  await back()
  assert.equal(seller.get(id).chain.steps.at(-1).op, 'done')
  assert.equal(home.stock.bread, 0)
})
test('写入失败时回滚库存与凭证，恢复后可重试', async () => {
  let ok = true
  const home = fresh(),
    seller = desk(home, a, () => ok),
    buyer = desk(fresh(), b)
  const { id } = await exchange(true, seller, buyer, 2)
  ok = false
  await assert.rejects(seller.step(id, 'deliver', '面包'))
  assert.equal(home.stock.bread, 3)
  assert.equal(seller.get(id).chain.steps.at(-1).op, 'start')
  ok = true
  await seller.step(id, 'deliver', '面包')
  assert.equal(home.stock.bread, 1)
})
