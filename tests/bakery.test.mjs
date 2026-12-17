import test from 'node:test'
import assert from 'node:assert/strict'
import { advanceBakery, setup, replay, reconcile } from '../src/bakery/ledger.ts'
const first = await setup()
async function play(game, ...actions) {
  let current = game
  for (const op of actions) current = { ...current, log: await advanceBakery(current, op) }
  return current
}
const lunch = await play(first, 'bake2', 'B01', 'signB', 'lunch')
const dock = await play(lunch, 'C01')
const settled = await play(dock, 'signC', 'bake3', 'supper', 'home')
test('T01 八张麦穗印，重传 B01 和 C01 的交付、回执，10:30 的快照接续与完整重放一致', async () => {
  const { state, history } = await replay(settled.log)
  assert.deepEqual(
    history.map((s) => [s.at, s.bread, s.reserved, s.pending, s.settled]),
    [
      [480, 100, 80, 0, 0],
      [510, 120, 80, 0, 0],
      [540, 90, 50, 3, 0],
      [541, 90, 50, 0, 3],
      [570, 80, 50, 0, 3],
      [600, 30, 0, 5, 3],
      [605, 30, 0, 0, 8],
      [630, 60, 0, 0, 8],
      [660, 40, 0, 0, 8],
      [900, 40, 0, 0, 8],
    ],
  )
  assert.deepEqual(await reconcile(settled.log), state)
  assert.equal(state.flour, 0)
  assert.equal(state.wood, 0)
  assert.equal(state.made, 50)
  assert.equal(state.delivered, 80)
  assert.equal(state.eaten, 30)
  assert.equal((await replay(settled.log, true)).history.length, 3)
  const repeated = settled.log.entries.flatMap((e) => [e, e, e])
  assert.deepEqual((await replay({ ...settled.log, entries: repeated })).state, state)
})
test('T05/T06/T12 失联、少货争议、留言未取货三种结果，留存责任和实物分开计算', async () => {
  for (const [game, op, expected] of [
    [dock, 'wait', [40, 0, 5, 0, 3]],
    [dock, 'dispute', [40, 0, 0, 5, 3]],
    [lunch, 'note', [90, 50, 0, 0, 3]],
  ]) {
    const { log } = await play(game, op, 'bake3', 'supper', 'home')
    const s = await reconcile(log)
    assert.deepEqual([s.bread, s.reserved, s.pending, s.disputed, s.settled], expected)
    assert.equal(s.bread - s.reserved - 20, 20)
  }
  await assert.rejects(advanceBakery(dock, 'C01'))
  await assert.rejects(advanceBakery(lunch, 'signC'))
  await assert.rejects(advanceBakery({ ...dock, cast: { ...dock.cast, boat: dock.cast.baker } }, 'signC'))
})
test('T09–T11 批次清单、数量、转赠、哈希和模拟时刻不可替换，篡改交接快照被拒', async () => {
  for (const corrupt of [
    (log) => (log.story.tokens[3][2] = ''),
    (log) => (log.entries[4].tickets[0] = 3),
    (log) => (log.entries[5].quantity = 60),
    (log) => (log.entries[5].signature = log.entries[2].signature),
    (log) => (log.entries[3].prev = log.entries[0].prev),
    (log) => log.entries[3].at++,
    (log) => log.entries.splice(1, 1),
    (log) => log.entries.push({ ...log.entries[4], quantity: 49 }),
    (log) => log.checkpoint.state.bread++,
    (log) => (log.checkpoint.state.settled = 0),
  ]) {
    const log = structuredClone(settled.log)
    corrupt(log)
    await assert.rejects(replay(log))
    await assert.rejects(replay(log, true))
  }
})
