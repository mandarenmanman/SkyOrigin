import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fresh,
  restore,
  perform,
  advance,
  place,
  remove,
  pages,
  expand,
  canal,
  untilRipe,
} from '../src/state.ts'
import { trial, dispatch, plans } from '../src/routes.ts'

const load = (s) => restore(JSON.stringify(s))
test('G02 断流暂停麦田、研磨，居民拾柴，修复后从原进度继续', () => {
  const s = fresh()
  for (const job of ['field', 'repair', 'mill']) assert.ok(perform(s, job))
  advance(s, 10.5)
  assert.ok(canal(s, false))
  const left = untilRipe(s)
  const before = { ...s.stock }
  assert.equal(canal(s, false), false)
  advance(s, 120)
  assert.equal(untilRipe(s), left)
  assert.equal(perform(s, 'field'), false)
  assert.equal(perform(s, 'mill'), false)
  assert.deepEqual(s.stock, { ...before, wood: before.wood + 8 })
  const resumed = load(s)
  assert.ok(canal(resumed, true))
  assert.equal(canal(resumed, true), false)
  assert.equal(untilRipe(resumed), left)
  advance(resumed, left)
  assert.ok(perform(resumed, 'field'))
  assert.equal(resumed.stock.wood, before.wood + 7)
})
test('G03 世界树可以先开不同地块，产出与可用空地独立', () => {
  for (const direction of ['ridge', 'lake']) {
    const s = fresh()
    assert.ok(expand(s, direction))
    assert.equal(expand(s, direction), false)
    assert.equal(place(s, 'red', 6), direction === 'ridge')
    assert.equal(place(s, 'red', 7), direction === 'lake')
    perform(s, 'field')
    advance(s, 60)
    assert.equal(s.stock.wood, direction === 'ridge' ? 10 : 9)
    assert.equal(s.stock.wheat, direction === 'lake' ? 14 : 12)
    assert.deepEqual(load(s), s)
  }
})
test('G04 同岛三车与三船试算，各自的瓶颈与解决方案', () => {
  assert.deepEqual(trial('detour').arrivals, [25, 50, 1455])
  assert.equal(trial('detour').today, 4)
  assert.equal(trial('low').today, 0)
  for (const plan of ['causeway', 'fair', 'bridge', 'depot']) {
    const s = fresh()
    perform(s, 'repair')
    const start = structuredClone(s)
    for (const failed of ['low', 'detour', 'missing']) assert.equal(dispatch(s, failed), false)
    assert.deepEqual(s, start)
    assert.equal(trial(plan).today, 6)
    assert.ok(dispatch(s, plan))
    assert.equal(dispatch(s, plan), false)
    assert.equal(s.stock.wood, start.stock.wood - 3 - plans[plan].cost)
    assert.equal(s.stock.wheat, 0)
    advance(s, trial(plan).baked[0])
    assert.equal(s.stock.bread, start.stock.bread + 2)
    assert.ok(canal(s, false))
    advance(s, 200)
    assert.equal(s.dispatch.baked, 1)
    const other = load(s)
    assert.ok(canal(other, true))
    advance(other, trial(plan).duration)
    assert.equal(other.stock.bread, start.stock.bread + 6)
    assert.equal(other.delivered[plans[plan].city], 1)
    assert.equal(other.dispatch, null)
    const repeat = load(other)
    advance(repeat, 120)
    assert.equal(repeat.stock.bread, other.stock.bread)
    perform(repeat, 'field')
    const wood = repeat.stock.wood
    assert.ok(dispatch(repeat, plan))
    assert.equal(repeat.stock.wood, wood - 3)
  }
})
test('L01 旧书架补建一次，搬迁保留身份，未指定去向不能拆掉有书的阁楼', () => {
  const original = fresh()
  for (const k of ['lofts', 'roots', 'drySince', 'roads', 'dispatch', 'delivered']) delete original[k]
  original.notes.push({ id: 'old', title: '信', text: '未公开', published: false })
  const s = load(load(original))
  assert.equal(s.lofts.length, 1)
  assert.equal(pages(s, false, 'home').length, 1)
  assert.ok(place(s, 'loft', 1))
  assert.ok(place(s, 'loft', 2))
  const [, a, b] = s.lofts
  s.notes.push(
    { id: 'one', loft: a.id, title: '一', text: '一', published: true },
    { id: 'two', loft: b.id, title: '二', text: '二', published: false },
  )
  assert.ok(place(s, 'loft', 4, 1))
  assert.equal(a.slot, 4)
  assert.equal(pages(s, true, a.id).length, 1)
  assert.equal(pages(s, true, b.id).length, 0)
  assert.equal(remove(s, 4), false)
  assert.equal(remove(s, 4, a.id), false)
  assert.equal(remove(s, 4, 'unknown'), false)
  assert.ok(remove(s, 4, b.id))
  assert.equal(remove(s, 4, b.id), false)
  assert.equal(s.lofts.length, 2)
  assert.equal(pages(load(s), false, b.id).length, 2)
  assert.deepEqual(
    pages(load(s), true, b.id).map((p) => p.id),
    ['one'],
  )
  assert.throws(() => load({ ...s, lofts: [...s.lofts, b] }))
  assert.throws(() => load({ ...s, lofts: [s.lofts[0]] }))
  assert.throws(() => load({ ...s, notes: [{ ...s.notes[0], id: '" onclick="bad' }] }))
})
