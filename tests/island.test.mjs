import test from 'node:test'
import assert from 'node:assert/strict'
import {
  advance,
  clock,
  fresh,
  growTime,
  kinds,
  objective,
  pages,
  perform,
  place,
  remove,
  restore,
  storyStep,
  untilRipe,
} from '../src/state.ts'

function rejected(island, action) {
  const before = structuredClone(island)
  assert.equal(action(), false)
  assert.deepEqual(island, before)
}

function workingIsland() {
  const s = fresh()
  for (const job of ['field', 'repair', 'mill', 'oven']) assert.ok(perform(s, job))
  return s
}

test('新岛独立，初始物资、时钟和目标正确', () => {
  const s = fresh()
  const other = restore(null)
  assert.ok(s.id)
  assert.notEqual(other.id, s.id)
  assert.deepEqual(s.stock, { wood: 12, wheat: 6, flour: 2, bread: 3 })
  assert.deepEqual(clock(s), { hour: 8, day: 1, minutes: 480, time: '08:00' })
  assert.equal(untilRipe(s), 0)
  assert.equal(
    objective(s).some((item) => item.done),
    false,
  )
  perform(other, 'field')
  assert.equal(s.stock.wheat, 6)
  assert.deepEqual(s.log, [])
})

test('存档完整往返，拒绝损坏数据、未知版本和非法库存', () => {
  const s = workingIsland()
  advance(s, 42.5)
  place(s, 'peach', 2)
  s.notes.push({ id: '1', title: '春', text: '桥边桃花开了。', published: false })
  const saved = JSON.stringify(s)
  assert.deepEqual(restore(saved), s)
  assert.throws(() => restore(saved.slice(0, -1)))
  assert.throws(() => restore(JSON.stringify({ ...s, version: 99 })))
  for (const wood of [-1, 0.5, '1', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => restore(JSON.stringify({ ...s, stock: { ...s.stock, wood } })))
  }
})

test('小数时间步跨小时仅交付一次木材，午夜换日', () => {
  const s = fresh()
  advance(s, 59.75)
  assert.equal(clock(s).time, '08:59')
  assert.equal(s.stock.wood, 12)
  advance(s, 0.25)
  advance(s, 0)
  assert.equal(clock(s).time, '09:00')
  assert.equal(s.stock.wood, 15)
  advance(s, 899.5)
  assert.equal(clock(s).time, '23:59')
  advance(s, 0.5)
  assert.deepEqual(clock(s), { hour: 0, day: 2, minutes: 0, time: '00:00' })
  // The port supplies timber even before any resident has started a job.
  assert.deepEqual(s.stock, { wood: 60, wheat: 6, flour: 2, bread: 3 })
})

test('麦田在成熟前不能重复收割，成熟时即可手动收割', () => {
  const s = fresh()
  assert.ok(perform(s, 'field'))
  assert.equal(untilRipe(s), growTime)
  advance(s, growTime - 0.25)
  assert.equal(untilRipe(s), 0.25)
  rejected(s, () => perform(s, 'field'))
  advance(s, 0.25)
  assert.ok(perform(s, 'field'))
  assert.equal(s.stock.wheat, 18)
})

test('修磨坊只付一次木料，磨粉和烘焙按配方结算，缺料不扣款', () => {
  const s = fresh()
  rejected(s, () => perform(s, 'mill'))
  s.stock.wood = 3
  rejected(s, () => perform(s, 'repair'))
  s.stock.wood = 4
  assert.ok(perform(s, 'repair'))
  assert.equal(s.stock.wood, 0)
  rejected(s, () => perform(s, 'oven'))
  perform(s, 'gather')
  perform(s, 'gather')
  rejected(s, () => perform(s, 'repair'))
  s.stock.wheat = 1
  s.stock.flour = 0
  rejected(s, () => perform(s, 'mill'))
  rejected(s, () => perform(s, 'oven'))
  s.stock.wheat = 2
  assert.ok(perform(s, 'mill'))
  assert.deepEqual(s.stock, { wood: 6, wheat: 0, flour: 1, bread: 3 })
  assert.ok(perform(s, 'oven'))
  assert.deepEqual(s.stock, { wood: 5, wheat: 0, flour: 0, bread: 5 })
  assert.equal(s.milled, 1)
  assert.equal(s.made, 2)
})

test('示范后居民依次磨粉、烤面包、收麦，停工期间不自动生产', () => {
  const s = workingIsland()
  advance(s, 35.5)
  assert.equal(s.milled, 1)
  advance(s, 0.5)
  assert.equal(s.milled, 2)
  advance(s, 12)
  assert.equal(s.made, 4)
  advance(s, 26)
  assert.equal(s.harvestedAt, 0)
  advance(s, 1)
  assert.equal(s.harvestedAt, 75)
  s.work = { farmer: false, miller: false, baker: false }
  const before = { ...s.stock }
  advance(s, 180)
  assert.deepEqual(s.stock, { ...before, wood: before.wood + 9 })
  assert.equal(s.harvestedAt, 75)
})

test('自动生产保留木材，面粉和面包库存充足时停止', () => {
  const s = workingIsland()
  s.work.baker = false
  s.stock.flour = 11
  advance(s, 108)
  assert.equal(s.stock.flour, 12)
  assert.equal(s.milled, 2)
  const b = workingIsland()
  b.work.miller = false
  b.stock.bread = 34
  b.stock.wood = 2
  advance(b, 48)
  assert.equal(b.stock.bread, 34)
  advance(b, 48)
  assert.equal(b.stock.bread, 36)
  advance(b, 48)
  assert.equal(b.stock.flour, 1)
  assert.equal(b.stock.bread, 36)
  // The starting stock is odd. A two-loaf batch cannot fit when only one slot remains.
  b.stock.bread = 35
  advance(b, 48)
  assert.equal(b.stock.bread, 35)
  assert.equal(b.stock.flour, 1)
})

test('相同总时长分帧与整段推进一致，日志保留最近 30 条', () => {
  const s = workingIsland()
  const other = restore(JSON.stringify(s))
  advance(s, 1800)
  for (let i = 0; i < 480; i++) advance(other, 3.75)
  assert.deepEqual(other, s)
  assert.equal(s.log.length, 30)
})

test('建造消耗木材，迁移免费，收起只退款一次', () => {
  for (const [kind, { cost }] of Object.entries(kinds)) {
    const s = fresh()
    s.stock.wood = cost - 1
    rejected(s, () => place(s, kind, 0))
    s.stock.wood = cost
    for (const slot of [-1, 0.5, 6]) rejected(s, () => place(s, kind, slot))
    assert.ok(place(s, kind, 0))
    assert.equal(s.stock.wood, 0)
    assert.ok(place(s, kind, 5, 0))
    assert.deepEqual(s.decor, { 5: kind })
    assert.equal(s.stock.wood, 0)
    remove(s, 5)
    remove(s, 5)
    assert.deepEqual(s.decor, {})
    assert.equal(s.stock.wood, cost)
  }
})

test('目标地块已占用或来源不匹配时保留原建筑和库存', () => {
  const s = fresh()
  assert.ok(place(s, 'flowers', 0))
  assert.ok(place(s, 'pavilion', 1))
  rejected(s, () => place(s, 'peach', 1))
  rejected(s, () => place(s, 'flowers', 1, 0))
  rejected(s, () => place(s, 'lantern', 2, 0))
  rejected(s, () => place(s, 'flowers', 2, 3))
})

test('访客只见公开书页，撤回后再次读取为空', () => {
  const s = fresh()
  const recipe = { id: 'recipe', title: '葱油面', text: '先烫碗。', published: true }
  const diary = { id: 'diary', title: '家书', text: '只留给自己。', published: false }
  s.notes.push(diary, recipe)
  assert.deepEqual(pages(s, false), [diary, recipe])
  assert.deepEqual(pages(s, true), [recipe])
  recipe.published = false
  assert.deepEqual(pages(restore(JSON.stringify(s)), true), [])
  assert.equal(pages(s, false).length, 2)
  const malformed = { ...diary, published: 'false' }
  assert.deepEqual(pages({ ...s, notes: [malformed] }, true), [])
})

test('《两只碗》按序签发和签收，草稿重载后仍可继续，不能重复兑现', () => {
  let s = fresh()
  rejected(s, () => storyStep(s, 2, '小禾'))
  assert.ok(storyStep(s, 0))
  assert.ok(storyStep(s, 1))
  rejected(s, () => storyStep(s, 2, '  '))
  assert.ok(storyStep(s, 2, ' 小禾 '))
  assert.equal(s.signature, '小禾')
  rejected(s, () => storyStep(s, 2, '别人'))
  assert.ok(storyStep(s, 3))
  s.draft = ' 愿你们岁岁相伴。 '
  s = restore(JSON.stringify(s))
  rejected(s, () => storyStep(s, 4, ' '))
  assert.equal(s.blessing, '')
  assert.ok(storyStep(s, 4, s.draft))
  assert.equal(s.prologue, 5)
  assert.equal(s.blessing, '愿你们岁岁相伴。')
  assert.equal(s.draft, '')
  assert.ok(objective(s).find((item) => item.target === 'story').done)
  s = restore(JSON.stringify(s))
  rejected(s, () => storyStep(s, 4, '第二封'))
  rejected(s, () => storyStep(s, 5))
  assert.equal(s.log.length, 1)
})
