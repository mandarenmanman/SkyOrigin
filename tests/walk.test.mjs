import test from 'node:test'
import assert from 'node:assert/strict'
import { nearest, walk, tickWalk, paths } from '../src/walk.ts'

function guest([x, y]) {
  return { name: '访客', x, y }
}
test('所有道路节点之间都能到达，终点不漂移', () => {
  for (const start of paths)
    for (const end of paths) {
      const v = guest(start)
      walk(v, ...end)
      assert.equal(v.path[0], paths.indexOf(start))
      assert.equal(new Set(v.path).size, v.path.length)
      tickWalk(v, 0)
      assert.deepEqual([v.x, v.y], start)
      tickWalk(v, 60)
      assert.equal(v.path.length, 0)
      assert.deepEqual([v.x, v.y], end)
      tickWalk(v, 1)
      assert.deepEqual([v.x, v.y], end)
    }
})
test('中途改道只从当前路段的两端离开，跨岸仍要经过桥头', () => {
  const v = guest(paths[0])
  walk(v, ...paths[18])
  assert.ok(v.path.includes(12) || v.path.includes(20))
  tickWalk(v, 0.25)
  assert.equal(v.path[0], 1)
  const distance = Math.hypot(v.x - paths[0][0], 1.52 * (v.y - paths[0][1]))
  assert.ok(Math.abs(distance - 27.5) < 1e-6)
  for (const end of paths) {
    walk(v, ...end)
    assert.ok([0, 1].includes(v.path[0]))
  }
  walk(v, ...paths[0])
  tickWalk(v, 1)
  assert.deepEqual([v.x, v.y], paths[0])
  assert.ok(paths.includes(nearest(-1000, -1000)))
})
