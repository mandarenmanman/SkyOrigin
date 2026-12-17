import type { Island } from './state.ts'

export const cities = { market: '长安坊市', canal: '墨西哥谷地湖城' } as const
export type City = keyof typeof cities
export const plans = {
  detour: {
    city: 'market',
    name: '绕湖赶集',
    cost: 0,
    trip: 25,
    detail: '绕行南岸，市门开到 09:00。误时的车次次日再进城。',
  },
  causeway: {
    city: 'market',
    name: '筑堤直达',
    cost: 3,
    trip: 14,
    detail: '车走湖心堤，三车都能在闭市前抵达。',
  },
  fair: {
    city: 'market',
    name: '对岸设市',
    cost: 2,
    trip: 18,
    detail: '磨坊旁开早市，外岛商人要多走一段岸路。',
  },
  low: {
    city: 'canal',
    name: '低桥直航',
    cost: 0,
    trip: 12,
    detail: '一船两捆，满载时船篷高过桥洞。先试航，再想办法。',
  },
  bridge: {
    city: 'canal',
    name: '改建高桥',
    cost: 4,
    trip: 12,
    detail: '抬高桥面，满载的三船都能穿桥直达磨坊。',
  },
  depot: {
    city: 'canal',
    name: '桥边转运',
    cost: 1,
    trip: 19,
    detail: '桥边卸粮，改由挑夫接力。少用木材，多花些时间。',
  },
} as const
export type Plan = keyof typeof plans
export type Dispatch = { plan: Plan; start: number; baked: number }
export const shipment = { wheat: 6, wood: 3, batches: 3 }
export const validPlan = (key: string): key is Plan => Object.hasOwn(plans, key)

// One fixed lake and the same three loads for every trial. Times are minutes from departure.
export function trial(key: Plan) {
  const route = plans[key]
  const arrivals: number[] = []
  for (let i = 1; i <= shipment.batches; i++) {
    if (key === 'low') break
    const at = route.trip * i
    arrivals.push(route.city === 'market' && at > 60 ? 1440 + at - 60 : at)
  }
  const baked = arrivals.map((t) => t + 8) // 5 min at the mill, 3 min in the oven
  return { arrivals, baked, duration: baked.at(-1) ?? 0, today: baked.filter((t) => t < 1440).length * 2 }
}
export function freightProblem(s: Island, key: Plan): string {
  if (s.dispatch) return '已有一批粮食在途'
  if (!s.repaired) return '请先修复水磨坊'
  if (s.drySince !== null) return '水渠缺水，先修复水渠'
  if (trial(key).today !== 6) return '请先解决运输瓶颈'
  if (s.stock.wheat < shipment.wheat) return '还需要 ' + (shipment.wheat - s.stock.wheat) + ' 捆小麦'
  const wood = shipment.wood + (s.roads.includes(key) ? 0 : plans[key].cost)
  if (s.stock.wood < wood) return '还需要 ' + (wood - s.stock.wood) + ' 份木材'
  return ''
}
export function dispatch(s: Island, key: Plan) {
  if (!validPlan(key) || freightProblem(s, key)) return false
  if (!s.roads.includes(key)) {
    s.stock.wood -= plans[key].cost
    s.roads.push(key)
  }
  s.stock.wood -= shipment.wood
  s.stock.wheat -= shipment.wheat
  s.dispatch = { plan: key, start: s.seconds, baked: 0 }
  return true
}
export function settleFreight(s: Island) {
  const run = s.dispatch
  if (!run || s.drySince !== null) return 0
  const due = trial(run.plan).baked.filter((t) => s.seconds - run.start >= t).length
  const count = due - run.baked
  if (count <= 0) return 0
  s.stock.bread += count * 2
  run.baked = due
  if (due === shipment.batches) {
    s.delivered[plans[run.plan].city] += 1
    s.dispatch = null
  }
  return count * 2
}
