import test from 'node:test'
import assert from 'node:assert/strict'
import { fresh, restore, perform, advance, expand, canal } from '../src/state.ts'
import { dispatch } from '../src/routes.ts'
import { createIdentity } from '../src/net/protocol.ts'
import { issue } from '../src/jade/proof.ts'
import { projectShift, spans } from '../src/duty/shift.ts'
import { append, arrange, decide, inspect, reconcile } from '../src/duty/ledger.ts'
import { project } from '../src/net/visit.ts'

const me = await createIdentity('farm')
const guest = await createIdentity('friend')
const trained = () => {
  const s = { ...fresh(), id: me.islandId, seconds: 12.375 }
  for (const job of ['field', 'repair', 'mill', 'oven']) assert.ok(perform(s, job))
  return s
}
const plan = { minutes: 420, team: { farmer: true, miller: true, baker: true }, keep: 3, serve: false }
const clone = (s) => restore(JSON.stringify(s))
const leave = async (s, options = plan, at = 1) => {
  const order = await arrange(s, me, options, at)
  s.duty = { seq: order.seq - 1, head: order.previous, pending: order }
  return order
}
test('S01 四种时长，所有分工和断流、扩地、在途粮食，与前台逐分钟运行等价', () => {
  for (const minutes of spans)
    for (let mask = 0; mask < 8; mask++)
      for (const dry of [true, false]) {
        const s = trained()
        s.stock.wood = 50
        expand(s, 'ridge')
        expand(s, 'lake')
        assert.ok(dispatch(s, 'bridge'))
        advance(s, 21.2)
        if (dry) canal(s, false)
        const team = { farmer: !!(mask & 1), miller: !!(mask & 2), baker: !!(mask & 4) }
        const old = structuredClone(s)
        const { next, flow } = projectShift(s, { ...plan, minutes, team }, me.key)
        assert.deepEqual(s, old)
        const expected = clone(s)
        expected.work = team
        advance(expected, minutes)
        expected.work = s.work
        assert.deepEqual(next, expected)
        assert.equal(flow.freight, dry ? 0 : 4)
        for (const k of Object.keys(flow.before)) {
          assert.equal(flow.before[k] + flow.gained[k] - flow.spent[k], flow.after[k])
        }
      }
})
test('S01 值守人员已养成才能作业，可选用餐保护未交付承诺，有争议则停止取餐', async () => {
  const s = trained()
  const c = await issue(me, guest.key, '只在当事人本机保存', 4)
  s.wallet = { promise: { chain: c } }
  const options = { ...plan, minutes: 1440, serve: true, team: { ...plan.team, baker: false } }
  const { flow, next } = projectShift(s, options, me.key)
  assert.equal(flow.meals, 1)
  assert.equal(flow.missing, 5)
  assert.equal(next.stock.bread, 4)
  assert.deepEqual(next.wallet, s.wallet)
  assert.equal(projectShift(s, { ...options, keep: 7 }, me.key).flow.meals, 0)
  s.wallet.promise.conflict = c
  assert.equal(projectShift(s, options, me.key).flow.meals, 0)
  const freshResult = projectShift(fresh(), options, me.key)
  assert.equal(freshResult.flow.meals, 0)
  assert.deepEqual(freshResult.flow.gained, { wood: 72, wheat: 0, flour: 0, bread: 0 })
})
test('S01/S03 在回执与家园写入之间中断时精确恢复，重复打开不发货，其他岛无法确认', async () => {
  const s = trained()
  await leave(s, { ...plan, serve: true })
  const expected = projectShift(s, s.duty.pending.plan, me.key)
  const a = clone(s),
    b = clone(s)
  const first = await decide(a, me, 'settle')
  const second = await decide(b, me, 'settle')
  const book = append([], first)
  assert.equal(append(book, second), book)
  assert.throws(() => append(book, { ...first, signature: 'conflict' }))
  const cancel = await decide(b, me, 'cancel')
  assert.throws(() => append(book, cancel))
  await assert.rejects(decide(s, guest, 'settle'))
  const next = await reconcile(a, me, book)
  assert.deepEqual(next, await reconcile(b, me, book))
  assert.equal(next.seconds, s.seconds + 420)
  assert.deepEqual(next.stock, expected.next.stock)
  assert.equal(next.duty.pending, undefined)
  assert.equal(next.duty.seq, 1)
  assert.equal(await reconcile(next, me, book), next)
  await assert.rejects(decide(next, me, 'settle'))
  assert.deepEqual(project(s), project(next))
  await leave(next)
  const no = await decide(next, me, 'cancel')
  const history = append(book, no)
  const cancelled = await reconcile(next, me, history)
  assert.equal(cancelled.seconds, next.seconds)
  assert.deepEqual(cancelled.stock, next.stock)
  assert.equal(cancelled.duty.seq, 2)
  await assert.rejects(reconcile(a, me, history))
  await assert.rejects(reconcile(cancelled, me, book))
})
test('S02 本机时间只作附注，拒绝改排班、旧进度、改库存、错世界与篡改回执', async () => {
  const s = trained()
  const t = clone(s)
  const a = await leave(s, plan, 1)
  const b = await leave(t, plan, 8000000000000000)
  assert.deepEqual((await inspect(s, me, a)).flow, (await inspect(t, me, b)).flow)
  for (const patch of [
    { at: 999 },
    { previous: 'unknown' },
    { rule: 'unknown' },
    { world: 'foreign' },
    { plan: { ...a.plan, minutes: 1440 } },
    { owner: guest.key },
  ]) {
    await assert.rejects(inspect(s, me, { ...a, ...patch }))
  }
  for (const minutes of [0, 1, -1, NaN, Infinity, 3.5, 1441, 10000000])
    assert.throws(() => projectShift(s, { ...plan, minutes }, me.key))
  const bad = clone(s)
  bad.stock.bread++
  await assert.rejects(decide(bad, me, 'settle'))
  const r = await decide(s, me, 'settle')
  await assert.rejects(reconcile(s, me, [{ ...r, flow: { ...r.flow, meals: 999 } }]))
  await assert.rejects(reconcile(s, me, [{ ...r, decision: 'cancel', flow: null }]))
  await assert.rejects(reconcile(t, me, [r]))
})
test('S03 连续多班保留最近三十封来信和已确认序号，缺失或颠倒历史不再入账', async () => {
  let s = trained(),
    book = []
  for (let n = 1; n <= 32; n++) {
    await leave(s, { ...plan, minutes: 60 })
    book = append(book, await decide(s, me, 'settle'))
    s = await reconcile(s, me, book)
  }
  assert.equal(book.length, 30)
  assert.equal(s.duty.seq, 32)
  assert.equal(book[0].order.seq, 3)
  await assert.rejects(
    reconcile(
      s,
      me,
      book.filter((_, i) => i !== 5),
    ),
  )
  await assert.rejects(reconcile(s, me, [...book].reverse()))
})
