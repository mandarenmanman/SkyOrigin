type Point = [number, number]
// World-space footpath junctions. Keep visitors off cliffs and use the bridge over the stream.
export const paths: Point[] = [
  [448, 610],
  [523, 561],
  [570, 545],
  [697, 518],
  [762, 469],
  [820, 421],
  [856, 366],
  [862, 313],
  [724, 445],
  [617, 438],
  [513, 403],
  [463, 519],
  [914, 424],
  [1004, 445],
  [1104, 480],
  [1162, 494],
  [1217, 465],
  [1258, 433],
  [1300, 404],
  [807, 548],
  [922, 532],
  [1030, 506],
  [678, 360],
  [596, 343],
  [1007, 387],
  [580, 598],
  [386, 649],
  [332, 680],
  [350, 393],
]
const links = [
  [0, 1, 2, 3, 4, 5, 6, 7],
  [4, 8, 9, 10, 28],
  [11, 2],
  [9, 8, 5],
  [5, 12, 13, 14, 15, 16, 17, 18],
  [3, 19, 20, 21, 14],
  [8, 22, 23],
  [12, 24],
  [1, 25],
  [0, 26, 27],
]
const edges = paths.map(() => new Set<number>())
for (const line of links)
  for (let i = 1; i < line.length; i++) {
    edges[line[i - 1]].add(line[i])
    edges[line[i]].add(line[i - 1])
  }
const distance = ([x, y]: Point, [u, v]: Point) => Math.hypot(u - x, 1.52 * (v - y))
function closest(p: Point) {
  return paths.reduce((best, q, i) => (distance(p, q) < distance(p, paths[best]) ? i : best), 0)
}
export function nearest(x: number, y: number) {
  return paths[closest([x, y])]
}
function route(v: Visitor, end: number) {
  const from: Point = [v.x, v.y]
  const nextStop = v.path?.[0]
  const choices = v.last !== undefined && nextStop !== undefined ? [v.last, nextStop] : [closest(from)]
  const cost = paths.map(() => Infinity)
  const prev = paths.map(() => -1)
  const queue = new Set(paths.map((_, i) => i))
  // A new click mid-step may use either end of this road, never a neighboring road.
  for (const i of choices) cost[i] = distance(from, paths[i])
  while (queue.size) {
    const u = [...queue].reduce((a, b) => (cost[a] < cost[b] ? a : b))
    if (u === end) break
    queue.delete(u)
    for (const v of edges[u]) {
      const next = cost[u] + distance(paths[u], paths[v])
      if (next < cost[v]) {
        cost[v] = next
        prev[v] = u
      }
    }
  }
  const result: number[] = []
  for (let at = end; at >= 0; at = prev[at]) result.unshift(at)
  if (choices.length === 2 && result[0] === v.last) v.last = nextStop
  return result
}

export type Visitor = {
  x: number
  y: number
  name: string
  path?: number[]
  last?: number
  direction?: 1 | -1
  back?: boolean
  time?: number
}
export function walk(v: Visitor, x: number, y: number) {
  v.path = route(v, closest([x, y]))
}
export function tickWalk(v: Visitor, dt: number) {
  let remaining = dt * 110
  while (v.path?.length && remaining > 0) {
    const [tx, ty] = paths[v.path[0]]
    const d = distance([v.x, v.y], [tx, ty])
    if (d < 0.001) {
      v.x = tx
      v.y = ty
      v.last = v.path.shift()
      continue
    }
    const step = Math.min(d, remaining)
    v.direction = tx >= v.x ? 1 : -1
    v.back = ty < v.y && Math.abs(ty - v.y) * 1.3 > Math.abs(tx - v.x)
    v.time = (v.time ?? 0) + step / 33
    v.x += ((tx - v.x) * step) / d
    v.y += ((ty - v.y) * step) / d
    remaining -= step
    if (d === step) {
      v.x = tx
      v.y = ty
      v.last = v.path.shift()
    }
  }
}
