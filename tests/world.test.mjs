import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createIdentity } from '../src/net/protocol.ts'
import { audit, berth, canSign, endorse, found, merge, propose } from '../src/world/rules.ts'

const [a, b, c, d, e, f, g, h, i] = await Promise.all(Array.from('abcdefghi', (id) => createIdentity(id)))
const witnesses = [a, b, c, d]
function locks() {
  const disk = new Map()
  return (me) => async (height, digest) => {
    const k = me.key + ':' + height
    if (disk.has(k) && disk.get(k) !== digest) throw new Error('已见证其他结果')
    disk.set(k, digest)
  }
}
const setup = async () => {
  const lock = locks()
  let book = await found(a, '山海之间', [b.key, c.key, d.key])
  for (const me of [b, c, d]) book = await endorse(book, me, lock(me))
  return { book, lock }
}
async function send(book, from, to, slot, lock) {
  const offered = await propose(book, from, 'join', to.key, slot)
  return endorse(offered, to, lock(to))
}
async function approve(input, lock) {
  let book = input
  for (const voter of witnesses.slice(0, 3)) book = await endorse(book, voter, lock(voter))
  return book
}
test('I04 四份创世签署合并，创世玩家占三席，来航不占出航，重放不增员', async () => {
  const lock = locks()
  const origin = await found(a, '山海之间', [b.key, c.key, d.key])
  let book = origin
  assert.equal((await audit(book)).citizens.size, 0)
  await assert.rejects(endorse(book, e, lock(e)))
  for (const me of [d, b, c]) {
    const signature = await endorse(origin, me, lock(me))
    book = await merge(book, signature)
    book = await merge(book, signature)
  }
  const state = await audit(book)
  assert.equal(state.citizens.size, 4)
  assert.equal(berth(state, a.key, 3).key, d.key)
  assert.equal(berth(state, a.key, 4), undefined)
  for (let n = 1; n <= 6; n++) assert.equal(berth(state, b.key, n), undefined)
  await assert.rejects(found(a, '重复人选', [a.key, b.key, d.key]))
  await assert.rejects(propose(book, e, 'join', f.key, 1))
  const broken = structuredClone(book)
  broken.genesis.founders.reverse()
  await assert.rejects(audit(broken))
})
test('N02 少于三名见证人时等待，分开带回的签名合并后生效，重复票不计', async () => {
  const { book, lock } = await setup()
  const waiting = await propose(book, a, 'join', e.key, 4)
  assert.equal(canSign(waiting, a.key), '')
  await assert.rejects(endorse(waiting, b, lock(b)))
  const claim = await endorse(waiting, e, lock(e))
  const votes = await Promise.all(witnesses.map((me) => endorse(claim, me, lock(me))))
  let first = await merge(votes[0], votes[1])
  first = await merge(first, votes[0])
  assert.equal(first.proposal.votes.length, 2)
  assert.equal((await audit(first)).citizens.has(e.key), false)
  const double = structuredClone(first)
  double.proposal.votes.push(double.proposal.votes[0])
  await assert.rejects(audit(double))
  const ok = await merge(first, votes[2])
  const alt = await merge(first, votes[3])
  assert.equal((await audit(ok)).head, (await audit(alt)).head)
  assert.deepEqual(await merge(ok, alt), ok)
  assert.equal((await audit(ok)).citizens.size, 5)
  await assert.rejects(merge(ok, first))
  const forgery = structuredClone(ok)
  forgery.log[0].slot = 5
  await assert.rejects(audit(forgery))
})
test('I01 第六名额双花，交叉见证拒绝重复签署，旧记录不能覆盖', async () => {
  const { book, lock } = await setup()
  const one = await send(book, a, e, 6, lock)
  const two = await send(book, a, f, 6, lock)
  const result = await approve(one, lock)
  await assert.rejects(endorse(two, b, lock(b)))
  await assert.rejects(endorse(two, c, lock(c)))
  const minority = await endorse(two, d, lock(d))
  const latest = await merge(minority, result)
  const state = await audit(latest)
  assert.equal(berth(state, a.key, 6).key, e.key)
  assert.equal(state.citizens.has(f.key), false)
  await assert.rejects(propose(latest, a, 'join', f.key, 6))
  await assert.rejects(propose(latest, a, 'join', g.key, 7))
})
test('I02 同一位申请人被两位岛主邀请，只消耗实际入会的一席', async () => {
  const { book, lock } = await setup()
  const fromB = await send(book, b, e, 1, lock)
  const fromC = await send(book, c, e, 5, lock)
  const chosen = await approve(fromC, lock)
  const state = await audit(await merge(fromB, chosen))
  assert.equal(state.citizens.get(e.key).inviter, c.key)
  assert.equal(berth(state, b.key, 1), undefined)
  assert.equal(berth(state, c.key, 5).key, e.key)
  await assert.rejects(propose(chosen, b, 'join', e.key, 1))
  await assert.rejects(propose(chosen, e, 'join', a.key, 1))
})
test('I03 退出不返还名额，旧备份和伪造历史不能恢复名额', async () => {
  const { book, lock } = await setup()
  let current = book
  for (const [to, slot] of [
    [e, 4],
    [f, 5],
    [g, 6],
  ])
    current = await approve(await send(current, a, to, slot, lock), lock)
  const left = await approve(await propose(current, g, 'exit', g.key, 0), lock)
  assert.equal((await audit(left)).citizens.get(g.key).active, false)
  for (let i = 1; i <= 6; i++) await assert.rejects(propose(left, a, 'join', h.key, i))
  await assert.rejects(propose(left, g, 'join', i.key, 1))
  await assert.rejects(merge(left, book))
  const replay = await send(book, a, h, 4, lock)
  await assert.rejects(endorse(replay, a, lock(a)))
  const skipped = structuredClone(left)
  skipped.log.splice(1, 1)
  await assert.rejects(audit(skipped))
})
test('撤销须共同见证后再发新版本，旧认领无法套用', async () => {
  const { book, lock } = await setup()
  const offered = await propose(book, b, 'join', f.key, 1)
  const cancel = await propose(offered, b, 'cancel', f.key, 1)
  const released = await approve(cancel, lock)
  const newer = await propose(released, b, 'join', h.key, 1)
  assert.equal(newer.proposal.version, 2)
  await assert.rejects(audit({ ...newer, proposal: offered.proposal }))
  await assert.rejects(merge(newer, offered))
})
