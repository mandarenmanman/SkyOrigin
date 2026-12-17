import { advance, clock, log, roles, resources, type Island, type Role, type Resource } from '../state.ts'
import { exact } from '../net/protocol.ts'

export const spans = [60, 180, 420, 1440]
export type Schedule = { minutes: number; team: Record<Role, boolean>; serve: boolean; keep: number }
export type Stock = Record<Resource, number>
export type Flow = {
  before: Stock
  after: Stock
  gained: Stock
  spent: Stock
  from: number
  to: number
  reserve: number
  freight: number
  meals: number
  missing: number
  dry: boolean
}
export function validPlan(value: unknown): value is Schedule {
  if (!exact(value, 'minutes team serve keep') || !exact(value.team, 'farmer miller baker')) return false
  const o = value as Schedule
  return (
    spans.includes(o.minutes) &&
    roles.every((r) => typeof o.team[r] === 'boolean') &&
    typeof o.serve === 'boolean' &&
    Number.isInteger(o.keep) &&
    o.keep >= 0 &&
    o.keep <= 999
  )
}
export function trained(s: Island, role: Role) {
  return role === 'farmer' ? s.harvestedAt >= 0 : role === 'miller' ? s.repaired && s.milled > 0 : s.made > 0
}
// An unverified or disputed wallet may never reduce the protection for promised goods.
export function promised(s: Island, owner: string) {
  let count = 0
  for (const entry of Object.values(s.wallet ?? {})) {
    const c = entry?.chain
    if (!c || !Array.isArray(c.steps) || entry.conflict) return Number.MAX_SAFE_INTEGER
    if (c.issuer !== owner || c.steps.some((t) => t?.op === 'deliver')) continue
    const n = c.steps[0]?.amount
    if (!Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(count + n)) return Number.MAX_SAFE_INTEGER
    count += n
  }
  return count
}
const stock = (): Stock => ({ wood: 0, wheat: 0, flour: 0, bread: 0 })
export function projectShift(s: Island, plan: Schedule, owner: string) {
  if (!validPlan(plan) || !Number.isSafeInteger(Math.floor(s.seconds + plan.minutes)))
    throw new Error('值守时间或人员安排不符。')
  const { team, minutes, serve, keep } = plan
  const next: Island = {
    ...s,
    log: [...s.log],
    stock: { ...s.stock },
    dispatch: s.dispatch ? { ...s.dispatch } : null,
    delivered: { ...s.delivered },
    work: { ...team },
  }
  for (const role of roles) if (!trained(s, role)) next.work[role] = false
  const hands = roles.filter((r) => next.work[r]).length
  const from = s.seconds,
    to = from + minutes,
    reserve = Math.max(keep, promised(s, owner))
  const gained = stock(),
    spent = stock()
  let meals = 0,
    missing = 0
  // Use the same minute boundaries, work order and freight reservations as foreground play.
  for (let t = Math.floor(from) + 1; t <= to; t++) {
    advance(next, t - next.seconds)
    const time = (t + 480) % 1440
    if (serve && hands && (time === 480 || time === 720 || time === 1080)) {
      const n = Math.min(hands, Math.max(0, next.stock.bread - reserve))
      next.stock.bread -= n
      meals += n
      missing += hands - n
      if (n) log(next, '值守的居民从饭桌上取用了 ' + n + ' 个面包。')
      if (n < hands) log(next, '保留约定的面包，这一餐少了 ' + (hands - n) + ' 份。')
    }
  }
  next.seconds = to
  next.work = { ...s.work }
  const mills = next.milled - s.milled,
    ovens = (next.made - s.made) / 2
  spent.wood = ovens
  spent.wheat = mills * 2
  spent.flour = ovens
  spent.bread = meals
  const before = { ...s.stock },
    after = { ...next.stock }
  for (const key of Object.keys(resources) as Resource[]) {
    gained[key] = after[key] - before[key] + spent[key]
    if (![after[key], spent[key], gained[key]].every((n) => Number.isSafeInteger(n) && n >= 0))
      throw new Error('库存无法核对，已暂停入账。')
  }
  const freight = gained.bread - ovens * 2
  if (
    gained.flour !== mills ||
    freight < 0 ||
    ![next.made, next.milled, next.delivered.market, next.delivered.canal].every(Number.isSafeInteger)
  )
    throw new Error('生产记录不一致。')
  const flow: Flow = {
    from,
    to,
    before,
    after,
    gained,
    spent,
    reserve,
    meals,
    missing,
    freight,
    dry: s.drySince !== null,
  }
  return { next, flow }
}
export function when(t: number) {
  const { day, time } = clock({ seconds: t })
  return '第 ' + day + ' 日 ' + time
}
